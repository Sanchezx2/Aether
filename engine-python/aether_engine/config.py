from __future__ import annotations

import os
import shutil
import sys
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class EnginePaths:
    appdata_dir: Path
    localappdata_dir: Path
    venv_dir: Path
    bin_dir: Path
    bundled_bin_dir: Path | None
    cache_dir: Path
    logs_dir: Path


def _resolve_bundled_bin_dir() -> Path | None:
    env_bin = os.environ.get("AETHER_BIN_DIR", "").strip()
    if env_bin:
        candidate = Path(env_bin)
        if candidate.is_dir():
            return candidate
    env_install = os.environ.get("AETHER_INSTALL_DIR", "").strip()
    if env_install:
        candidate = Path(env_install) / "bin"
        if candidate.is_dir():
            return candidate
    project_bin = Path(__file__).resolve().parents[2] / "bin"
    if project_bin.is_dir():
        return project_bin
    return None


def resolve_engine_paths() -> EnginePaths:
    """Resolve user-scoped Aether directories without hardcoding personal paths."""
    home = Path.home()
    appdata_root = Path(os.environ.get("APPDATA") or (home / "AppData" / "Roaming"))
    local_root = Path(os.environ.get("LOCALAPPDATA") or (home / "AppData" / "Local"))

    appdata_dir = appdata_root / "Aether"
    localappdata_dir = local_root / "Aether"
    venv_dir = localappdata_dir / "venv"
    bin_dir = localappdata_dir / "bin"
    bundled_bin_dir = _resolve_bundled_bin_dir()
    cache_dir = localappdata_dir / "cache"
    logs_dir = localappdata_dir / "logs"

    for directory in (appdata_dir, localappdata_dir, bin_dir, cache_dir, logs_dir):
        directory.mkdir(parents=True, exist_ok=True)

    return EnginePaths(
        appdata_dir=appdata_dir,
        localappdata_dir=localappdata_dir,
        venv_dir=venv_dir,
        bin_dir=bin_dir,
        bundled_bin_dir=bundled_bin_dir,
        cache_dir=cache_dir,
        logs_dir=logs_dir,
    )


def find_yt_dlp(explicit_path: str | None = None) -> str | None:
    """Find standalone yt-dlp binary.

    Priority:
      1. explicit_path override
      2. %LOCALAPPDATA%\\Aether\\bin\\yt-dlp.exe (user-writable self-updated copy)
      3. Bundled <install_dir>\\bin\\yt-dlp.exe (via AETHER_BIN_DIR / AETHER_INSTALL_DIR)
      4. Legacy venv Scripts\\yt-dlp.exe
      5. Interpreter directory
      6. System PATH
    """
    if explicit_path:
        candidate = Path(explicit_path)
        if candidate.is_file():
            return str(candidate)
        return shutil.which(explicit_path)

    paths = resolve_engine_paths()
    for name in ("yt-dlp.exe", "yt-dlp"):
        local_bin = paths.bin_dir / name
        if local_bin.is_file():
            return str(local_bin)

    if paths.bundled_bin_dir is not None:
        for name in ("yt-dlp.exe", "yt-dlp"):
            bundled = paths.bundled_bin_dir / name
            if bundled.is_file():
                return str(bundled)

    for name in ("yt-dlp.exe", "yt-dlp"):
        venv_bin = paths.venv_dir / "Scripts" / name
        if venv_bin.is_file():
            return str(venv_bin)

    try:
        interp_dir = Path(sys.executable).resolve().parent
        for name in ("yt-dlp.exe", "yt-dlp"):
            sibling = interp_dir / name
            if sibling.is_file():
                return str(sibling)
    except Exception:
        pass

    return shutil.which("yt-dlp")
