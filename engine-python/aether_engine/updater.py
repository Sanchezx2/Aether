from __future__ import annotations

import os
import subprocess
import threading
import time
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import find_yt_dlp


@dataclass
class UpdaterResult:
    status: str  # pending | running | updated | up_to_date | managed_externally | timeout | offline | not_found | skipped | error
    message: str
    binary_path: str | None = None
    version_before: str | None = None
    version_after: str | None = None
    duration_ms: int = 0
    checked_at: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _creation_flags() -> int:
    if os.name == "nt":
        return getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    return 0


def _read_version(binary_path: str, timeout_sec: float = 2.0) -> str | None:
    try:
        proc = subprocess.run(
            [binary_path, "--version"],
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            creationflags=_creation_flags(),
            encoding="utf-8",
            errors="replace",
        )
        if proc.returncode == 0:
            line = (proc.stdout or "").strip().splitlines()
            return line[0].strip() if line else None
    except Exception:
        return None
    return None


def _classify_output(returncode: int, combined_output: str) -> tuple[str, str]:
    text = combined_output.lower()

    if "pip" in text:
        return (
            "managed_externally",
            "yt-dlp está gestionado en el entorno Python (pip).",
        )

    if (
        "winget" in text
        or "chocolatey" in text
        or "scoop" in text
        or "brew" in text
        or "package manager" in text
        or "installed yt-dlp with" in text
        or "please use that to update" in text
    ):
        return (
            "managed_externally",
            "yt-dlp está gestionado por un gestor de paquetes externo (p. ej. WinGet).",
        )

    if "is up to date" in text or "up-to-date" in text:
        return ("up_to_date", "yt-dlp ya está actualizado.")

    if "updated yt-dlp to" in text or "updating to" in text:
        return ("updated", "yt-dlp se ha actualizado correctamente.")

    network_markers = (
        "unable to download",
        "urlopen error",
        "getaddrinfo failed",
        "name resolution",
        "temporary failure in name resolution",
        "network is unreachable",
        "connection refused",
        "timed out",
        "ssl:",
        "dns",
    )
    if any(marker in text for marker in network_markers):
        return (
            "offline",
            "Sin conexión o fallo de red al comprobar actualizaciones; modo local listo.",
        )

    if returncode == 0:
        return ("up_to_date", "Comprobación de yt-dlp completada.")

    snippet = combined_output.strip().splitlines()
    last_line = snippet[-1][:180] if snippet else f"exit code {returncode}"
    return ("error", f"No se pudo actualizar yt-dlp ({last_line}).")


def check_and_update_yt_dlp(
    timeout_sec: float = 6.0,
    yt_dlp_path: str | None = None,
) -> UpdaterResult:
    """Run `yt-dlp -U` with a strict wall-clock timeout and safe process termination."""
    started = time.monotonic()
    resolved = find_yt_dlp(yt_dlp_path)

    if not resolved or not Path(resolved).is_file():
        return UpdaterResult(
            status="not_found",
            message="yt-dlp no encontrado; modo local disponible sin restricciones.",
            binary_path=yt_dlp_path,
            duration_ms=int((time.monotonic() - started) * 1000),
            checked_at=_utc_now_iso(),
        )

    version_before = _read_version(resolved, timeout_sec=min(2.0, max(0.5, timeout_sec / 3)))
    remaining = max(0.5, timeout_sec - (time.monotonic() - started))

    proc: subprocess.Popen[str] | None = None
    try:
        proc = subprocess.Popen(
            [resolved, "-U"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=_creation_flags(),
        )
        stdout, stderr = proc.communicate(timeout=remaining)
        combined = "\n".join(part for part in (stdout, stderr) if part).strip()
        status, message = _classify_output(proc.returncode or 0, combined)

        version_after = version_before
        if status == "updated":
            version_after = _read_version(resolved, timeout_sec=2.0) or version_before

        return UpdaterResult(
            status=status,
            message=message,
            binary_path=resolved,
            version_before=version_before,
            version_after=version_after,
            duration_ms=int((time.monotonic() - started) * 1000),
            checked_at=_utc_now_iso(),
        )
    except subprocess.TimeoutExpired:
        if proc is not None:
            try:
                proc.kill()
            except Exception:
                pass
            try:
                proc.communicate(timeout=1.0)
            except Exception:
                pass
        return UpdaterResult(
            status="timeout",
            message=f"Comprobación de yt-dlp abortada tras {timeout_sec:.1f}s; arranque local inmediato.",
            binary_path=resolved,
            version_before=version_before,
            version_after=version_before,
            duration_ms=int((time.monotonic() - started) * 1000),
            checked_at=_utc_now_iso(),
        )
    except Exception as exc:
        return UpdaterResult(
            status="error",
            message=f"Error al comprobar yt-dlp: {exc}",
            binary_path=resolved,
            version_before=version_before,
            version_after=version_before,
            duration_ms=int((time.monotonic() - started) * 1000),
            checked_at=_utc_now_iso(),
        )


class UpdaterCoordinator:
    """Thread-safe non-blocking coordinator for background yt-dlp update checks."""

    def __init__(self, timeout_sec: float = 6.0, yt_dlp_path: str | None = None) -> None:
        self._timeout_sec = timeout_sec
        self._yt_dlp_path = yt_dlp_path
        self._lock = threading.Lock()
        self._running = False
        self._state = UpdaterResult(
            status="pending",
            message="Comprobación de yt-dlp pendiente.",
            checked_at=_utc_now_iso(),
        )

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            return self._state.to_dict()

    def mark_skipped(self, reason: str = "Auto-actualización omitida por configuración.") -> dict[str, Any]:
        with self._lock:
            self._running = False
            self._state = UpdaterResult(
                status="skipped",
                message=reason,
                binary_path=find_yt_dlp(self._yt_dlp_path),
                checked_at=_utc_now_iso(),
            )
            return self._state.to_dict()

    def start_async(self, timeout_sec: float | None = None) -> bool:
        with self._lock:
            if self._running:
                return False
            self._running = True
            self._state = UpdaterResult(
                status="running",
                message="Comprobando actualización de yt-dlp en segundo plano...",
                binary_path=find_yt_dlp(self._yt_dlp_path),
                checked_at=_utc_now_iso(),
            )

        effective_timeout = self._timeout_sec if timeout_sec is None else timeout_sec
        thread = threading.Thread(
            target=self._run_worker,
            args=(effective_timeout,),
            name="aether-ytdlp-updater",
            daemon=True,
        )
        thread.start()
        return True

    def _run_worker(self, timeout_sec: float) -> None:
        result = check_and_update_yt_dlp(
            timeout_sec=timeout_sec,
            yt_dlp_path=self._yt_dlp_path,
        )
        with self._lock:
            self._state = result
            self._running = False
