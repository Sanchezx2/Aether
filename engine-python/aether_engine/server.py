from __future__ import annotations

import hashlib
import hmac
import json
import os
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import OrderedDict
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

try:
    import requests  # type: ignore
    from requests.adapters import HTTPAdapter  # type: ignore
except Exception:
    requests = None  # type: ignore
    HTTPAdapter = None  # type: ignore

from . import __version__
from .remote_provider import HybridRemoteProvider, validate_thumbnail_url, validate_video_id
from .updater import UpdaterCoordinator


def _build_ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


_SSL_CONTEXT = _build_ssl_context()


def _default_thumb_cache_dir() -> Path:
    local_app_data = os.environ.get("LOCALAPPDATA", "").strip()
    base = Path(local_app_data) / "Aether" if local_app_data else (Path.home() / ".aether")
    return base / "thumb-cache"


class _ThumbnailCache:
    """Thread-safe 2-tier (RAM LRU + disk) cache for proxied remote thumbnails."""

    DISK_TTL_SEC = 30 * 24 * 3600
    DISK_MAX_ENTRIES = 600

    def __init__(self, max_entries: int = 240, max_bytes_per_entry: int = 5 * 1024 * 1024) -> None:
        self._lock = threading.Lock()
        self._entries: OrderedDict[str, tuple[str, bytes]] = OrderedDict()
        self._max_entries = max_entries
        self._max_bytes = max_bytes_per_entry
        self._disk_dir = _default_thumb_cache_dir()
        self._disk_writes = 0

    @staticmethod
    def _key_hash(url: str) -> str:
        return hashlib.sha256(url.encode("utf-8")).hexdigest()

    def _put_memory(self, url: str, content_type: str, data: bytes) -> None:
        self._entries[url] = (content_type, data)
        self._entries.move_to_end(url)
        while len(self._entries) > self._max_entries:
            self._entries.popitem(last=False)

    def _prune_disk_if_needed(self) -> None:
        try:
            bins = list(self._disk_dir.glob("*.bin"))
            if len(bins) <= self.DISK_MAX_ENTRIES:
                return
            bins.sort(key=lambda p: p.stat().st_mtime, reverse=True)
            for old_bin in bins[480:]:
                old_ct = old_bin.with_suffix(".ct")
                old_bin.unlink(missing_ok=True)
                old_ct.unlink(missing_ok=True)
        except Exception:
            pass

    def get(self, url: str, allow_stale: bool = False) -> tuple[str, bytes] | None:
        with self._lock:
            item = self._entries.get(url)
            if item is not None:
                self._entries.move_to_end(url)
                return item

        digest = self._key_hash(url)
        bin_path = self._disk_dir / f"{digest}.bin"
        ct_path = self._disk_dir / f"{digest}.ct"
        try:
            if not bin_path.is_file():
                return None
            stat = bin_path.stat()
            if not allow_stale and (time.time() - stat.st_mtime) > self.DISK_TTL_SEC:
                # Keep stale entry on disk as offline / stale-if-error fallback
                return None
            data = bin_path.read_bytes()
            if not data or len(data) > self._max_bytes:
                return None
            ctype = "image/jpeg"
            if ct_path.is_file():
                raw_ct = ct_path.read_text(encoding="utf-8").strip()
                if raw_ct:
                    ctype = raw_ct
            with self._lock:
                self._put_memory(url, ctype, data)
            return ctype, data
        except Exception:
            return None

    def put(self, url: str, content_type: str, data: bytes) -> None:
        if not data or len(data) > self._max_bytes:
            return
        with self._lock:
            self._put_memory(url, content_type, data)

        digest = self._key_hash(url)
        try:
            self._disk_dir.mkdir(parents=True, exist_ok=True)
            bin_path = self._disk_dir / f"{digest}.bin"
            ct_path = self._disk_dir / f"{digest}.ct"
            tmp_bin = self._disk_dir / f"{digest}.bin.tmp"
            tmp_ct = self._disk_dir / f"{digest}.ct.tmp"
            tmp_bin.write_bytes(data)
            tmp_bin.replace(bin_path)
            tmp_ct.write_text(content_type or "image/jpeg", encoding="utf-8")
            tmp_ct.replace(ct_path)
            self._disk_writes += 1
            if self._disk_writes % 24 == 0:
                self._prune_disk_if_needed()
        except Exception:
            pass


def _build_thumb_session() -> Any:
    if requests is None:
        return None
    session = requests.Session()
    session.headers.update({"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Aether/0.2"})
    if HTTPAdapter is not None:
        adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16)
        session.mount("https://", adapter)
        session.mount("http://", adapter)
    return session


class EngineHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        token: str,
        updater: UpdaterCoordinator,
    ) -> None:
        self.token = token
        self.updater = updater
        self.remote_provider = HybridRemoteProvider()
        self.thumb_cache = _ThumbnailCache()
        self._thumb_thread_local = threading.local()
        super().__init__(server_address, EngineRequestHandler)

    def get_thumb_session(self) -> Any:
        session = getattr(self._thumb_thread_local, "session", None)
        if session is None:
            session = _build_thumb_session()
            self._thumb_thread_local.session = session
        return session


class EngineRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _is_authorized(self) -> bool:
        expected = self.server.token  # type: ignore[attr-defined]
        if not expected:
            return True
        provided = self.headers.get("X-Aether-Token", "")
        return hmac.compare_digest(provided, expected)

    def _send_json(self, status: HTTPStatus, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(int(status))
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def _send_bytes(
        self,
        status: HTTPStatus,
        content_type: str,
        data: bytes,
        cache_control: str = "no-store",
        head_only: bool = False,
    ) -> None:
        self.send_response(int(status))
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache_control)
        self.send_header("Connection", "close")
        self.end_headers()
        if not head_only and data:
            self.wfile.write(data)

    def _read_json_body(self) -> dict[str, Any]:
        length_header = self.headers.get("Content-Length", "0")
        try:
            length = max(0, min(int(length_header), 1024 * 1024))
        except ValueError:
            return {}
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        if not raw:
            return {}
        try:
            parsed = json.loads(raw.decode("utf-8"))
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}

    def _handle_stream_proxy(self, video_id_raw: str, head_only: bool) -> None:
        provider: HybridRemoteProvider = self.server.remote_provider  # type: ignore[attr-defined]
        try:
            vid = validate_video_id(video_id_raw)
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_video_id", "message": str(exc)})
            return

        range_hdr = self.headers.get("Range")
        for attempt in range(2):
            try:
                stream = provider.resolve_stream(vid, force_refresh=(attempt == 1))
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "stream_resolve_failed", "message": str(exc)})
                return

            req_headers = dict(stream.http_headers)
            if range_hdr:
                req_headers["Range"] = range_hdr
            req = urllib.request.Request(
                stream.stream_url,
                headers=req_headers,
                method="HEAD" if head_only else "GET",
            )

            try:
                with urllib.request.urlopen(req, timeout=20.0, context=_SSL_CONTEXT) as upstream:
                    status_code = getattr(upstream, "status", 200) or 200
                    content_type = upstream.headers.get("Content-Type") or stream.mime_type
                    content_length = upstream.headers.get("Content-Length")
                    content_range = upstream.headers.get("Content-Range")
                    accept_ranges = upstream.headers.get("Accept-Ranges") or "bytes"

                    self.send_response(int(status_code))
                    self.send_header("Content-Type", content_type)
                    self.send_header("Accept-Ranges", accept_ranges)
                    if content_length:
                        self.send_header("Content-Length", content_length)
                    if content_range:
                        self.send_header("Content-Range", content_range)
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("Connection", "close")
                    self.end_headers()

                    if not head_only:
                        while True:
                            chunk = upstream.read(64 * 1024)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                    return
            except urllib.error.HTTPError as http_err:
                if http_err.code in (403, 404, 410, 416) and attempt == 0:
                    continue
                self._send_json(
                    HTTPStatus(http_err.code) if 400 <= http_err.code < 600 else HTTPStatus.BAD_GATEWAY,
                    {"ok": False, "error": "upstream_http_error", "message": f"Upstream HTTP {http_err.code}"},
                )
                return
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                return
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "stream_proxy_failed", "message": str(exc)})
                return

    def _handle_thumbnail_proxy(self, query_str: str) -> None:
        params = parse_qs(query_str)
        target_url = (params.get("url") or [""])[0]
        if not validate_thumbnail_url(target_url):
            self._send_json(
                HTTPStatus.FORBIDDEN,
                {"ok": False, "error": "forbidden_thumbnail_host", "message": "URL de carátula no permitida."},
            )
            return

        cache: _ThumbnailCache = self.server.thumb_cache  # type: ignore[attr-defined]
        cached = cache.get(target_url)
        if cached is not None:
            self._send_bytes(HTTPStatus.OK, cached[0], cached[1], cache_control="public, max-age=3600")
            return

        thumb_session = self.server.get_thumb_session()  # type: ignore[attr-defined]
        try:
            if thumb_session is not None:
                with thumb_session.get(target_url, timeout=(3.0, 6.0)) as resp:
                    resp.raise_for_status()
                    data = resp.content
                    if len(data) > 5 * 1024 * 1024:
                        self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "thumbnail_too_large"})
                        return
                    ctype = resp.headers.get("Content-Type") or "image/jpeg"
                    cache.put(target_url, ctype, data)
                    self._send_bytes(HTTPStatus.OK, ctype, data, cache_control="public, max-age=3600")
                    return

            req = urllib.request.Request(
                target_url,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Aether/0.2"},
            )
            with urllib.request.urlopen(req, timeout=6.0, context=_SSL_CONTEXT) as resp:
                data = resp.read(5 * 1024 * 1024 + 1)
                if len(data) > 5 * 1024 * 1024:
                    self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "thumbnail_too_large"})
                    return
                ctype = resp.headers.get("Content-Type") or "image/jpeg"
                cache.put(target_url, ctype, data)
                self._send_bytes(HTTPStatus.OK, ctype, data, cache_control="public, max-age=3600")
        except Exception as exc:
            stale = cache.get(target_url, allow_stale=True)
            if stale is not None:
                self._send_bytes(HTTPStatus.OK, stale[0], stale[1], cache_control="public, max-age=3600")
                return
            self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "thumbnail_fetch_failed", "message": str(exc)})

    def do_HEAD(self) -> None:  # noqa: N802
        if not self._is_authorized():
            self._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "unauthorized"})
            return
        path = urlparse(self.path).path
        prefix = "/remote/stream/proxy/"
        if path.startswith(prefix):
            self._handle_stream_proxy(path[len(prefix):], head_only=True)
            return
        self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not_found", "path": path})

    def do_GET(self) -> None:  # noqa: N802
        if not self._is_authorized():
            self._send_json(
                HTTPStatus.UNAUTHORIZED,
                {"ok": False, "error": "unauthorized", "message": "Invalid X-Aether-Token"},
            )
            return

        parsed = urlparse(self.path)
        path = parsed.path
        updater: UpdaterCoordinator = self.server.updater  # type: ignore[attr-defined]
        provider: HybridRemoteProvider = self.server.remote_provider  # type: ignore[attr-defined]

        if path == "/health":
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "service": "aether-engine",
                    "version": __version__,
                    "pid": os.getpid(),
                    "python": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
                    "updater": updater.get_state(),
                    "capabilities": {
                        "remoteSearch": True,
                        "ytmusicapi": provider.has_ytmusicapi,
                        "ytDlp": bool(provider.yt_dlp_path),
                        "streamProxy": True,
                        "download": True,
                        "suggestions": True,
                        "lyrics": True,
                        "related": True,
                    },
                },
            )
            return

        if path == "/updater/status":
            self._send_json(HTTPStatus.OK, {"ok": True, "updater": updater.get_state()})
            return

        if path == "/remote/suggestions":
            qs = parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0]
            limit_raw = (qs.get("limit") or ["5"])[0]
            try:
                limit = int(limit_raw)
            except ValueError:
                limit = 5
            try:
                data = provider.get_suggestions(q, limit=limit)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "suggestions_failed", "message": str(exc)})
            return

        if path == "/remote/lyrics":
            qs = parse_qs(parsed.query)
            video_id = (qs.get("videoId") or [""])[0]
            title = (qs.get("title") or [""])[0]
            artist = (qs.get("artist") or [""])[0]
            try:
                data = provider.get_lyrics(video_id=video_id, title=title, artist=artist)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "lyrics_failed", "message": str(exc)})
            return

        if path == "/remote/related":
            qs = parse_qs(parsed.query)
            video_id = (qs.get("videoId") or [""])[0]
            title = (qs.get("title") or [""])[0]
            artist = (qs.get("artist") or [""])[0]
            limit_raw = (qs.get("limit") or ["15"])[0]
            try:
                limit = int(limit_raw)
            except ValueError:
                limit = 15
            try:
                data = provider.get_related(video_id=video_id, title=title, artist=artist, limit=limit)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "related_failed", "message": str(exc)})
            return

        if path == "/remote/artist":
            qs = parse_qs(parsed.query)
            browse_id = (qs.get("browseId") or [""])[0]
            name = (qs.get("name") or [""])[0]
            try:
                data = provider.get_artist_profile(browse_id=browse_id, name=name)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except ValueError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_artist_params", "message": str(exc)})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "artist_profile_failed", "message": str(exc)})
            return

        if path == "/remote/album":
            qs = parse_qs(parsed.query)
            browse_id = (qs.get("browseId") or [""])[0]
            try:
                data = provider.get_album_tracks(browse_id=browse_id)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except ValueError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_album_params", "message": str(exc)})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "album_failed", "message": str(exc)})
            return

        if path == "/remote/explore":
            try:
                qs = parse_qs(parsed.query)
                force_flag = (qs.get("force") or [""])[0].strip().lower() in ("1", "true", "yes") or (
                    (qs.get("nocache") or [""])[0].strip().lower() in ("1", "true", "yes")
                )
                data = provider.get_explore_discovery(force=force_flag)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "explore_failed", "message": str(exc)})
            return

        if path == "/remote/mood-playlists":
            qs = parse_qs(parsed.query)
            mood_params = (qs.get("params") or [""])[0]
            mood_title = (qs.get("title") or [""])[0]
            limit_raw = (qs.get("limit") or ["12"])[0]
            try:
                limit = int(limit_raw)
            except ValueError:
                limit = 12
            try:
                data = provider.get_mood_playlists(params=mood_params, title=mood_title, limit=limit)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "mood_playlists_failed", "message": str(exc)})
            return

        if path == "/remote/playlist":
            qs = parse_qs(parsed.query)
            playlist_id = (qs.get("playlistId") or [""])[0]
            query = (qs.get("query") or [""])[0]
            limit_raw = (qs.get("limit") or ["25"])[0]
            try:
                limit = int(limit_raw)
            except ValueError:
                limit = 25
            try:
                data = provider.get_playlist_tracks(playlist_id=playlist_id, query=query, limit=limit)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "playlist_failed", "message": str(exc)})
            return

        if path == "/remote/search":
            qs = parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0]
            limit_raw = (qs.get("limit") or ["20"])[0]
            try:
                limit = int(limit_raw)
            except ValueError:
                limit = 20
            try:
                data = provider.search(q, limit=limit)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except ValueError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_query", "message": str(exc)})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "search_failed", "message": str(exc)})
            return

        stream_prefix = "/remote/stream/proxy/"
        if path.startswith(stream_prefix):
            self._handle_stream_proxy(path[len(stream_prefix):], head_only=False)
            return

        if path == "/remote/thumbnail":
            self._handle_thumbnail_proxy(parsed.query)
            return

        if path == "/remote/downloads":
            self._send_json(HTTPStatus.OK, {"ok": True, "downloads": provider.list_downloads()})
            return

        dl_prefix = "/remote/download/"
        if path.startswith(dl_prefix):
            job_id = path[len(dl_prefix):]
            job = provider.get_download(job_id)
            if not job:
                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "job_not_found", "jobId": job_id})
                return
            self._send_json(HTTPStatus.OK, {"ok": True, "job": job.to_dict()})
            return

        self._send_json(
            HTTPStatus.NOT_FOUND,
            {"ok": False, "error": "not_found", "path": path},
        )

    def do_POST(self) -> None:  # noqa: N802
        if not self._is_authorized():
            self._send_json(
                HTTPStatus.UNAUTHORIZED,
                {"ok": False, "error": "unauthorized", "message": "Invalid X-Aether-Token"},
            )
            return

        path = urlparse(self.path).path
        updater: UpdaterCoordinator = self.server.updater  # type: ignore[attr-defined]
        provider: HybridRemoteProvider = self.server.remote_provider  # type: ignore[attr-defined]

        if path == "/updater/check":
            body = self._read_json_body()
            timeout = body.get("timeoutSec")
            timeout_val = float(timeout) if isinstance(timeout, (int, float)) and timeout > 0 else None
            force = bool(body.get("force", True))
            started = updater.start_async(timeout_sec=timeout_val, force=force)
            self._send_json(
                HTTPStatus.ACCEPTED if started else HTTPStatus.OK,
                {"ok": True, "started": started, "updater": updater.get_state()},
            )
            return

        if path == "/remote/artists":
            body = self._read_json_body()
            raw_names = body.get("names")
            names = [n for n in raw_names if isinstance(n, str)] if isinstance(raw_names, list) else []
            try:
                data = provider.get_artists_spotlight(names)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "artists_failed", "message": str(exc)})
            return

        if path == "/remote/recommendations":
            body = self._read_json_body()
            raw_items = body.get("items")
            items = [i for i in raw_items if isinstance(i, dict)] if isinstance(raw_items, list) else []
            try:
                data = provider.get_thematic_recommendations(items)
                self._send_json(HTTPStatus.OK, {"ok": True, **data})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "recommendations_failed", "message": str(exc)})
            return

        if path == "/remote/stream":
            body = self._read_json_body()
            video_id = str(body.get("videoId") or "")
            force_refresh = bool(body.get("forceRefresh", False))
            try:
                stream = provider.resolve_stream(video_id, force_refresh=force_refresh)
                self._send_json(HTTPStatus.OK, {"ok": True, "stream": stream.to_metadata_dict()})
            except ValueError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_video_id", "message": str(exc)})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "stream_failed", "message": str(exc)})
            return

        if path == "/remote/download":
            body = self._read_json_body()
            video_id = str(body.get("videoId") or "")
            target_dir = str(body.get("targetDir") or "")
            title = str(body.get("title") or "")
            artist = str(body.get("artist") or "")
            raw_pause = body.get("pauseSec", 5)
            pause_sec = int(raw_pause) if isinstance(raw_pause, (int, float)) else 5
            if not target_dir:
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"ok": False, "error": "missing_target_dir", "message": "Falta la carpeta de destino local."},
                )
                return
            try:
                job = provider.start_download(
                    video_id=video_id,
                    target_dir=target_dir,
                    title=title,
                    artist=artist,
                    pause_sec=pause_sec,
                )
                self._send_json(HTTPStatus.ACCEPTED, {"ok": True, "job": job.to_dict()})
            except ValueError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_video_id", "message": str(exc)})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "download_failed", "message": str(exc)})
            return

        self._send_json(
            HTTPStatus.NOT_FOUND,
            {"ok": False, "error": "not_found", "path": path},
        )


def _log_engine(message: str) -> None:
    try:
        local_app_data = os.environ.get("LOCALAPPDATA", "").strip()
        base = Path(local_app_data) / "Aether" if local_app_data else (Path.home() / ".aether")
        logs_dir = base / "logs"
        logs_dir.mkdir(parents=True, exist_ok=True)
        ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        with (logs_dir / "engine.log").open("a", encoding="utf-8") as fh:
            fh.write(f"[{ts}] [server.py] {message}\n")
    except Exception:
        pass


def run_server(
    port: int,
    token: str,
    updater: UpdaterCoordinator,
    port_file: str | None = None,
) -> None:
    _log_engine(
        f"Starting pid={os.getpid()} python={sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro} exe={sys.executable}"
    )
    try:
        server = EngineHTTPServer(("127.0.0.1", port), token=token, updater=updater)
    except Exception as exc:
        _log_engine(f"FATAL: Failed to initialize EngineHTTPServer: {exc!r}")
        raise

    actual_port = int(server.server_address[1])

    if port_file:
        target = Path(port_file)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = target.with_suffix(target.suffix + ".tmp")
        tmp_path.write_text(str(actual_port), encoding="utf-8")
        tmp_path.replace(target)

    provider: HybridRemoteProvider = server.remote_provider  # type: ignore[attr-defined]
    _log_engine(
        f"Listening port={actual_port} ytmusicapi={provider.has_ytmusicapi} yt_dlp={provider.yt_dlp_path or 'none'}"
    )
    print(f"AETHER_ENGINE_READY port={actual_port}", flush=True)
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
