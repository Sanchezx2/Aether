from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

_VENDOR_DIR = Path(__file__).resolve().parent / "vendor"
if _VENDOR_DIR.is_dir() and str(_VENDOR_DIR) not in sys.path:
    # Append so packages installed/upgraded in %LOCALAPPDATA%\Aether\venv take precedence
    sys.path.append(str(_VENDOR_DIR))

from aether_engine.server import run_server
from aether_engine.updater import UpdaterCoordinator, check_and_update_yt_dlp


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="run_engine.py",
        description="Aether Python Engine (smart updater + local HTTP loopback service).",
    )
    parser.add_argument(
        "--mode",
        choices=("server", "update"),
        default="server",
        help="Run persistent loopback HTTP server or one-shot yt-dlp update check.",
    )
    parser.add_argument("--port", type=int, default=0, help="Port to bind on 127.0.0.1 (0 = ephemeral).")
    parser.add_argument("--port-file", type=str, default=None, help="File where bound port is written.")
    parser.add_argument(
        "--update-on-start",
        action="store_true",
        help="Start non-blocking yt-dlp update check when server boots.",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=6.0,
        help="Strict timeout in seconds for yt-dlp -U check.",
    )
    parser.add_argument(
        "--yt-dlp-path",
        type=str,
        default=None,
        help="Optional explicit path to yt-dlp executable (useful for testing).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.mode == "update":
        result = check_and_update_yt_dlp(
            timeout_sec=args.timeout,
            yt_dlp_path=args.yt_dlp_path,
        )
        print(json.dumps(result.to_dict(), ensure_ascii=False, indent=2))
        return 0

    token = os.environ.get("AETHER_ENGINE_TOKEN", "")
    updater = UpdaterCoordinator(
        timeout_sec=args.timeout,
        yt_dlp_path=args.yt_dlp_path,
    )
    if args.update_on_start:
        updater.start_async()
    else:
        updater.mark_skipped("Auto-actualización desactivada (--no-update).")

    run_server(
        port=args.port,
        token=token,
        updater=updater,
        port_file=args.port_file,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
