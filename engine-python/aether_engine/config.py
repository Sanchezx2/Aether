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
    cache_dir: Path
    logs_dir: Path


def resolve_engine_paths() -> EnginePaths:
    """Resolve user-scoped Aether directories without hardcoding personal paths."""
    home = Path.home()
    appdata_root = Path(os.environ.get("APPDATA") or (home / "AppData" / "Roaming"))
    local_root = Path(os.environ.get("LOCALAPPDATA") or (home / "AppData" / "Local"))

    appdata_dir = appdata_root / "Aether"
    localappdata_dir = local_root / "Aether"
    venv_dir = localappdata_dir / "venv"
    bin_dir = localappdata_dir / "bin"
    cache_dir = localappdata_dir / "cache"
    logs_dir = localappdata_dir / "logs"

    for directory in (appdata_dir, localappdata_dir, bin_dir, cache_dir, logs_dir):
        directory.mkdir(parents=True, exist_ok=True)

    return EnginePaths(
        appdata_dir=appdata_dir,
        localappdata_dir=localappdata_dir,
        venv_dir=venv_dir,
        bin_dir=bin_dir,
        cache_dir=cache_dir,
        logs_dir=logs_dir,
    )


def find_yt_dlp(explicit_path: str | None = None) -> str | None:
    """Find yt-dlp binary from override, %LOCALAPPDATA%\\Aether\\bin, Aether venv, interpreter dir, or PATH."""
    if explicit_path:
        candidate = Path(explicit_path)
        if candidate.is_file():
            return str(candidate)
        resolved = shutil.which(explicit_path)
        return resolved

    paths = resolve_engine_paths()
    for name in ("yt-dlp.exe", "yt-dlp"):
        local_bin = paths.bin_dir / name
        if local_bin.is_file():
            return str(local_bin)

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
