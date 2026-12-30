from __future__ import annotations

import html as html_lib
import json
import os
import re
import threading
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

try:
    import requests
except Exception:  # pragma: no cover
    requests = None  # type: ignore[assignment]

KWORB_WEEKLY_URL = "https://kworb.net/spotify/country/es_weekly.html"
KWORB_DAILY_URL = "https://kworb.net/spotify/country/es_daily.html"
DEFAULT_CACHE_TTL_SEC = 14 * 3600  # 14 h (within 12-18 h window + local date check)
_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

_TABLE_RE = re.compile(r"<table[^>]*>(.*?)</table>", re.IGNORECASE | re.DOTALL)
_ROW_RE = re.compile(r"<tr[^>]*>(.*?)</tr>", re.IGNORECASE | re.DOTALL)
_TH_RE = re.compile(r"<th[^>]*>(.*?)</th>", re.IGNORECASE | re.DOTALL)
_TD_RE = re.compile(r"<td[^>]*>(.*?)</td>", re.IGNORECASE | re.DOTALL)
_TAG_RE = re.compile(r"<[^>]+>")
_LINK_RE = re.compile(r'<a[^>]+href="([^"]*)"[^>]*>(.*?)</a>', re.IGNORECASE | re.DOTALL)
_INT_DIGITS_RE = re.compile(r"[^\d]")
_DELTA_INT_RE = re.compile(r"^([+-]?\d+)$")
_RESIZE_THUMB_RE = re.compile(r"=w\d+-h\d+")


def _default_cache_path() -> Path:
    appdata = os.environ.get("APPDATA", "").strip()
    base = Path(appdata) / "Aether" if appdata else (Path.home() / ".aether")
    return base / "spain-charts-cache.json"


def _norm_key(text: str) -> str:
    raw = str(text or "").strip().lower()
    if not raw:
        return ""
    decomposed = unicodedata.normalize("NFKD", raw)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    cleaned = re.sub(r"[^a-z0-9\s]", " ", stripped)
    return " ".join(cleaned.split())


def _strip_tags(raw: str) -> str:
    return " ".join(html_lib.unescape(_TAG_RE.sub(" ", raw or "")).split()).strip()


def clean_chart_title(raw: str) -> str:
    """Decode HTML entities and collapse whitespace while preserving intentional punctuation like ';)', ':)', '(fav)'."""
    text = html_lib.unescape(_TAG_RE.sub(" ", str(raw or "")))
    return " ".join(text.split()).strip()


def _parse_int(raw: str) -> int:
    digits = _INT_DIGITS_RE.sub("", str(raw or ""))
    if not digits:
        return 0
    try:
        return int(digits)
    except ValueError:
        return 0


def _parse_play_count(raw: Any) -> int:
    if isinstance(raw, (int, float)):
        return max(0, int(raw))
    text = str(raw or "").strip().upper().replace(",", "")
    if not text:
        return 0
    m = re.search(r"(\d+(?:\.\d+)?)\s*([KMB])?", text)
    if not m:
        return 0
    val = float(m.group(1))
    suffix = m.group(2) or ""
    mult = 1_000_000_000 if suffix == "B" else 1_000_000 if suffix == "M" else 1_000 if suffix == "K" else 1
    return max(0, int(val * mult))


def format_compact_count(count: int) -> str:
    n = max(0, int(count or 0))
    if n >= 1_000_000_000:
        v = n / 1_000_000_000
        return f"{v:.1f}B" if v < 10 else f"{v:.0f}B"
    if n >= 1_000_000:
        v = n / 1_000_000
        return f"{v:.1f}M" if v < 100 else f"{v:.0f}M"
    if n >= 1_000:
        v = n / 1_000
        return f"{v:.1f}K" if v < 10 else f"{v:.0f}K"
    return str(n)


def _upgrade_top1_avatar(url: str, is_top1: bool) -> str:
    clean = str(url or "").strip()
    if not clean:
        return ""
    if is_top1 and ("googleusercontent.com" in clean or "ggpht.com" in clean):
        return _RESIZE_THUMB_RE.sub("=w720-h720", clean)
    return clean


def _parse_delta_to_trend(delta_raw: str) -> tuple[str, int | None]:
    txt = str(delta_raw or "").strip().upper()
    if txt in ("", "=", "-"):
        return "neutral", None
    if txt in ("NEW", "RE"):
        return "up", None
    m = _DELTA_INT_RE.fullmatch(txt)
    if m:
        val = int(m.group(1))
        if val > 0:
            return "up", val
        if val < 0:
            return "down", val
    return "neutral", None


def parse_kworb_chart_html(html_text: str) -> list[dict[str, Any]]:
    if not html_text or "<table" not in html_text.lower():
        return []
    table_match = _TABLE_RE.search(html_text)
    if not table_match:
        return []
    rows = _ROW_RE.findall(table_match.group(1))
    if len(rows) < 2:
        return []

    headers = [_strip_tags(h).lower() for h in _TH_RE.findall(rows[0])]
    streams_col = 6
    if headers:
        for idx, h in enumerate(headers):
            if h == "streams":
                streams_col = idx
                break

    parsed: list[dict[str, Any]] = []
    for row_html in rows[1:]:
        cells = _TD_RE.findall(row_html)
        if len(cells) <= max(2, streams_col):
            continue
        pos = _parse_int(_strip_tags(cells[0]))
        delta_raw = _strip_tags(cells[1])
        streams = _parse_int(_strip_tags(cells[streams_col]))
        if pos <= 0 or streams <= 0:
            continue

        title_cell = cells[2]
        links = _LINK_RE.findall(title_cell)
        artists: list[str] = []
        track_title = ""
        for href, label in links:
            href_l = str(href or "").lower()
            clean_label = _strip_tags(label)
            if not clean_label:
                continue
            if "/artist/" in href_l:
                if clean_label not in artists:
                    artists.append(clean_label)
            elif "/track/" in href_l and not track_title:
                track_title = clean_chart_title(label)

        if not artists or not track_title:
            plain = _strip_tags(title_cell)
            if " - " in plain:
                left, right = plain.split(" - ", 1)
                if not artists and left.strip():
                    artists.append(left.strip())
                if not track_title and right.strip():
                    track_title = clean_chart_title(
                        re.sub(r"\s*\(w/.*?\)\s*$", "", right.strip(), flags=re.IGNORECASE).strip()
                    )

        if not artists or not track_title:
            continue

        parsed.append(
            {
                "pos": pos,
                "deltaRaw": delta_raw,
                "artists": artists,
                "primaryArtist": artists[0],
                "title": track_title,
                "streams": streams,
            }
        )

    return parsed


def build_kworb_traction(rows: list[dict[str, Any]], period: str = "weekly") -> dict[str, Any]:
    """Build compact artist & track stream lookup maps from already-fetched Kworb rows."""
    artist_totals: dict[str, int] = {}
    track_streams: dict[str, int] = {}

    for row in rows or []:
        streams = int(row.get("streams") or 0)
        if streams <= 0:
            continue
        raw_title = clean_chart_title(row.get("title") or "")
        core_title = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", raw_title)
        core_key = _norm_key(core_title) or _norm_key(raw_title)
        for artist_name in row.get("artists") or []:
            ak = _norm_key(str(artist_name or ""))
            if not ak:
                continue
            artist_totals[ak] = artist_totals.get(ak, 0) + streams
            if core_key:
                tk = f"{ak}::{core_key}"
                if streams > track_streams.get(tk, 0):
                    track_streams[tk] = streams

    top_artists = dict(sorted(artist_totals.items(), key=lambda kv: -kv[1])[:80])
    top_tracks = dict(sorted(track_streams.items(), key=lambda kv: -kv[1])[:150])
    return {
        "period": "daily" if str(period or "").strip().lower() == "daily" else "weekly",
        "artistStreams": top_artists,
        "trackStreams": top_tracks,
    }


def aggregate_kworb_artists(
    rows: list[dict[str, Any]],
    prev_ranks_by_key: dict[str, int] | None = None,
    limit: int = 10,
    period: str = "weekly",
) -> list[dict[str, Any]]:
    if not rows:
        return []
    prev_map = prev_ranks_by_key or {}
    buckets: dict[str, dict[str, Any]] = {}
    is_daily = str(period or "").strip().lower() == "daily"
    chart_window = "daily_top200" if is_daily else "weekly_top200"
    ranking_basis = "kworb_artist_daily" if is_daily else "kworb_artist_weekly"
    unit_suffix = "/ 24h" if is_daily else "/ sem."

    for row in rows:
        streams = int(row.get("streams") or 0)
        pos = int(row.get("pos") or 999)
        title = clean_chart_title(row.get("title") or "")
        artists = list(row.get("artists") or [])
        if streams <= 0 or not title or not artists:
            continue

        for idx, artist_name in enumerate(artists):
            a_name = str(artist_name or "").strip()
            key = _norm_key(a_name)
            if not key:
                continue
            is_primary = idx == 0
            rec = buckets.get(key)
            if rec is None:
                rec = {
                    "key": key,
                    "name": a_name,
                    "streams": 0,
                    "bestPos": pos,
                    "trackCount": 0,
                    "seenTracks": set(),
                    "primaryBestTrack": None,
                    "anyBestTrack": None,
                }
                buckets[key] = rec

            t_key = _norm_key(title)
            if t_key in rec["seenTracks"]:
                continue
            rec["seenTracks"].add(t_key)
            rec["streams"] += streams
            rec["trackCount"] += 1
            if pos < rec["bestPos"]:
                rec["bestPos"] = pos

            cand = (streams, -pos, title)
            if is_primary:
                if rec["primaryBestTrack"] is None or cand > rec["primaryBestTrack"]:
                    rec["primaryBestTrack"] = cand
            if rec["anyBestTrack"] is None or cand > rec["anyBestTrack"]:
                rec["anyBestTrack"] = cand

    ranked = sorted(
        buckets.values(),
        key=lambda r: (-int(r["streams"]), int(r["bestPos"]), str(r["name"]).lower()),
    )[:limit]

    out: list[dict[str, Any]] = []
    for idx, rec in enumerate(ranked):
        rank = idx + 1
        top_track = rec["primaryBestTrack"] or rec["anyBestTrack"]
        featured_title = clean_chart_title(str(top_track[2])) if top_track else ""
        top_track_streams = int(top_track[0]) if top_track else 0
        # Never inherit a single song's P+ onto an aggregated artist ranking.
        # Compute deltas strictly against the previous snapshot of the same rankingBasis.
        prev_rank = prev_map.get(rec["key"])
        if isinstance(prev_rank, int) and prev_rank > 0:
            delta_val: int | None = prev_rank - rank
            trend = "up" if delta_val > 0 else "down" if delta_val < 0 else "neutral"
        else:
            delta_val = None
            trend = "neutral"

        streams = int(rec["streams"])
        streams_fmt = format_compact_count(streams)
        top_track_fmt = format_compact_count(top_track_streams) if top_track_streams > 0 else ""
        out.append(
            {
                "rank": rank,
                "name": rec["name"],
                "browseId": "",
                "thumbnailUrl": "",
                "streams": streams,
                "streamsFormatted": streams_fmt,
                "topTrackStreams": top_track_streams,
                "topTrackStreamsFormatted": top_track_fmt,
                "chartWindow": chart_window,
                "rankingBasis": ranking_basis,
                "metricKind": "streams",
                "metricText": f"{streams_fmt} {unit_suffix}",
                "trackCount": int(rec["trackCount"]),
                "bestPos": int(rec["bestPos"]),
                "trend": trend,
                "rankDelta": delta_val,
                "featuredTitle": featured_title,
                "featuredVideoId": "",
                "featuredAlbumBrowseId": "",
                "featuredAlbumName": "",
                "featuredType": "TENDENCIA",
                "featuredThumb": "",
            }
        )
    return out


def aggregate_ytmusic_fallback(
    ytm_songs: list[dict[str, Any]] | None,
    trending_tracks: list[dict[str, Any]] | None,
    prev_ranks_by_key: dict[str, int] | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    prev_map = prev_ranks_by_key or {}
    buckets: dict[str, dict[str, Any]] = {}

    combined: list[tuple[int, dict[str, Any]]] = []
    for idx, tr in enumerate(ytm_songs or []):
        if isinstance(tr, dict):
            combined.append((idx + 1, tr))
    if not combined:
        for idx, tr in enumerate(trending_tracks or []):
            if isinstance(tr, dict):
                combined.append((idx + 1, tr))

    for pos, tr in combined:
        artist_name = str(tr.get("artistName") or "").strip()
        artist_bid = str(tr.get("artistBrowseId") or "").strip()
        if not artist_name:
            artists = tr.get("artists") or []
            if isinstance(artists, list) and artists:
                first = artists[0]
                if isinstance(first, dict):
                    artist_name = str(first.get("name") or "").strip()
                    if not artist_bid:
                        artist_bid = str(first.get("id") or "").strip()
                elif isinstance(first, str):
                    artist_name = first.strip()
        title = clean_chart_title(tr.get("title") or "")
        if not artist_name or not title:
            continue
        key = _norm_key(artist_name)
        if not key:
            continue

        vid = str(tr.get("videoId") or "").strip()
        thumb = str(tr.get("thumbnailUrl") or "").strip()
        views = _parse_play_count(tr.get("views"))
        t_key = _norm_key(title)

        rec = buckets.get(key)
        if rec is None:
            rec = {
                "key": key,
                "name": artist_name,
                "browseId": artist_bid,
                "score": 0,
                "views": 0,
                "bestPos": pos,
                "trackCount": 0,
                "seenTracks": set(),
                "bestTrack": None,
            }
            buckets[key] = rec
        elif not rec["browseId"] and artist_bid:
            rec["browseId"] = artist_bid

        if t_key in rec["seenTracks"]:
            continue
        rec["seenTracks"].add(t_key)
        rec["trackCount"] += 1
        rec["views"] += views
        rec["score"] += max(1, 101 - pos)
        if pos < rec["bestPos"]:
            rec["bestPos"] = pos

        cand = (-pos, views, title, vid, thumb)
        if rec["bestTrack"] is None or cand > rec["bestTrack"]:
            rec["bestTrack"] = cand

    ranked = sorted(
        buckets.values(),
        key=lambda r: (-int(r["trackCount"]), -int(r["score"]), -int(r["views"]), int(r["bestPos"])),
    )[:limit]

    out: list[dict[str, Any]] = []
    for idx, rec in enumerate(ranked):
        rank = idx + 1
        bt = rec["bestTrack"]
        featured_title = str(bt[2]) if bt else ""
        featured_vid = str(bt[3]) if bt else ""
        featured_thumb = str(bt[4]) if bt else ""
        prev_rank = prev_map.get(rec["key"])
        if isinstance(prev_rank, int) and prev_rank > 0:
            delta_val: int | None = prev_rank - rank
            trend = "up" if delta_val > 0 else "down" if delta_val < 0 else "neutral"
        else:
            delta_val = None
            trend = "neutral"

        views = int(rec["views"])
        track_count = int(rec["trackCount"])
        if views > 0:
            metric_kind = "plays"
            metric_text = f"{format_compact_count(views)} reprod."
        else:
            metric_kind = "chart_rank"
            metric_text = f"#{rec['bestPos']} · {track_count} temas" if track_count > 1 else f"#{rec['bestPos']} en lista"

        out.append(
            {
                "rank": rank,
                "name": rec["name"],
                "browseId": rec["browseId"],
                "thumbnailUrl": "",
                "streams": views if views > 0 else 0,
                "streamsFormatted": format_compact_count(views) if views > 0 else "",
                "topTrackStreams": 0,
                "topTrackStreamsFormatted": "",
                "chartWindow": "ytmusic_chart",
                "rankingBasis": "ytmusic_top_songs_es",
                "metricKind": metric_kind,
                "metricText": metric_text,
                "trackCount": track_count,
                "bestPos": int(rec["bestPos"]),
                "trend": trend,
                "rankDelta": delta_val,
                "featuredTitle": featured_title,
                "featuredVideoId": featured_vid,
                "featuredAlbumBrowseId": "",
                "featuredAlbumName": "",
                "featuredType": "TENDENCIA",
                "featuredThumb": featured_thumb,
            }
        )
    return out


class SpainChartsProvider:
    def __init__(
        self,
        cache_path: Path | None = None,
        ttl_sec: int = DEFAULT_CACHE_TTL_SEC,
    ) -> None:
        self._cache_path = cache_path or _default_cache_path()
        self._ttl_sec = max(3600, int(ttl_sec))
        self._lock = threading.Lock()
        self._disk_cache: dict[str, Any] | None = None

    def _load_cache(self) -> dict[str, Any] | None:
        with self._lock:
            if self._disk_cache is not None:
                return dict(self._disk_cache)
        try:
            if not self._cache_path.is_file():
                return None
            raw = json.loads(self._cache_path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return None
            with self._lock:
                self._disk_cache = raw
            return dict(raw)
        except Exception:
            return None

    def _save_cache(
        self,
        payload: dict[str, Any],
        prev_ranks_by_key: dict[str, int],
        ranking_basis: str,
        cache_date: str = "",
    ) -> None:
        record = {
            "cacheVersion": 3,
            "cacheDate": cache_date or datetime.now().strftime("%Y-%m-%d"),
            "savedAt": time.time(),
            "rankingBasis": ranking_basis,
            "prevRanksByKey": prev_ranks_by_key,
            "data": payload,
        }
        try:
            self._cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._cache_path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self._cache_path)
        except Exception:
            pass
        with self._lock:
            self._disk_cache = record

    def _fetch_kworb_rows(self) -> tuple[list[dict[str, Any]], str]:
        if requests is None:
            return [], ""
        headers = {"User-Agent": _USER_AGENT, "Accept-Language": "es-ES,es;q=0.9,en;q=0.8"}
        for url, period in ((KWORB_WEEKLY_URL, "weekly"), (KWORB_DAILY_URL, "daily")):
            try:
                resp = requests.get(url, headers=headers, timeout=8)
                if resp.status_code != 200:
                    continue
                resp.encoding = "utf-8"
                rows = parse_kworb_chart_html(resp.text)
                if len(rows) >= 10:
                    return rows, period
            except Exception:
                continue
        return [], ""

    def _enrich_with_ytmusic(
        self,
        artists: list[dict[str, Any]],
        known_artists: list[dict[str, Any]] | None,
        trending_tracks: list[dict[str, Any]] | None,
        resolve_artist_fn: Callable[[str], dict[str, Any]] | None,
        resolve_song_fn: Callable[[str, str], dict[str, Any] | None] | None,
    ) -> list[dict[str, Any]]:
        if not artists:
            return []

        known_by_name: dict[str, dict[str, Any]] = {}
        for entry in known_artists or []:
            if not isinstance(entry, dict):
                continue
            nk = _norm_key(str(entry.get("name") or ""))
            if nk and nk not in known_by_name and entry.get("thumbnailUrl"):
                known_by_name[nk] = entry

        tr_by_pair: dict[tuple[str, str], dict[str, Any]] = {}
        tr_by_artist: dict[str, dict[str, Any]] = {}
        for tr in trending_tracks or []:
            if not isinstance(tr, dict):
                continue
            ak = _norm_key(str(tr.get("artistName") or ""))
            tk = _norm_key(str(tr.get("title") or ""))
            if ak and tk and (ak, tk) not in tr_by_pair:
                tr_by_pair[(ak, tk)] = tr
            if ak and ak not in tr_by_artist:
                tr_by_artist[ak] = tr

        pending_artists: list[dict[str, Any]] = []
        pending_songs: list[dict[str, Any]] = []

        for idx, item in enumerate(artists):
            ak = _norm_key(str(item.get("name") or ""))
            tk = _norm_key(str(item.get("featuredTitle") or ""))
            known = known_by_name.get(ak)
            if known:
                if not item.get("browseId") and known.get("browseId"):
                    item["browseId"] = str(known["browseId"])
                if not item.get("thumbnailUrl") and known.get("thumbnailUrl"):
                    item["thumbnailUrl"] = _upgrade_top1_avatar(str(known["thumbnailUrl"]), idx == 0)

            matched_tr = tr_by_pair.get((ak, tk)) or tr_by_artist.get(ak)
            if matched_tr and not item.get("featuredVideoId") and matched_tr.get("videoId"):
                if (ak, tk) in tr_by_pair:
                    item["featuredVideoId"] = str(matched_tr["videoId"])
                    if not item.get("featuredThumb") and matched_tr.get("thumbnailUrl"):
                        item["featuredThumb"] = str(matched_tr["thumbnailUrl"])

            if not item.get("thumbnailUrl") and resolve_artist_fn is not None:
                pending_artists.append(item)
            if item.get("featuredTitle") and not item.get("featuredVideoId") and resolve_song_fn is not None:
                pending_songs.append(item)

        if pending_artists or pending_songs:
            pool = ThreadPoolExecutor(max_workers=4)
            try:
                futs: dict[Any, tuple[str, int, dict[str, Any]]] = {}
                for item in pending_artists:
                    pos_idx = int(item.get("rank") or 2) - 1
                    futs[pool.submit(resolve_artist_fn, str(item["name"]))] = ("artist", pos_idx, item)
                for item in pending_songs:
                    pos_idx = int(item.get("rank") or 2) - 1
                    futs[pool.submit(resolve_song_fn, str(item["featuredTitle"]), str(item["name"]))] = (
                        "song",
                        pos_idx,
                        item,
                    )
                done, _ = wait(futs.keys(), timeout=5.0)
                for fut in done:
                    kind, pos_idx, target = futs[fut]
                    try:
                        res = fut.result()
                        if not res or not isinstance(res, dict):
                            continue
                        if kind == "artist":
                            if not target.get("browseId") and res.get("browseId"):
                                target["browseId"] = str(res["browseId"])
                            if not target.get("thumbnailUrl") and res.get("thumbnailUrl"):
                                target["thumbnailUrl"] = _upgrade_top1_avatar(
                                    str(res["thumbnailUrl"]), pos_idx == 0
                                )
                        else:
                            if res.get("videoId"):
                                target["featuredVideoId"] = str(res["videoId"])
                            if res.get("thumbnailUrl"):
                                target["featuredThumb"] = str(res["thumbnailUrl"])
                            if res.get("albumName"):
                                target["featuredAlbumName"] = str(res["albumName"])
                            if res.get("albumBrowseId"):
                                target["featuredAlbumBrowseId"] = str(res["albumBrowseId"])
                    except Exception:
                        pass
            finally:
                pool.shutdown(wait=False, cancel_futures=True)

        # Final upgrade safety for #1 avatar
        if artists and artists[0].get("thumbnailUrl"):
            artists[0]["thumbnailUrl"] = _upgrade_top1_avatar(str(artists[0]["thumbnailUrl"]), True)
        return artists

    def get_top_artists_es(
        self,
        *,
        force: bool = False,
        ytm_es_songs: list[dict[str, Any]] | None = None,
        es_trending_tracks: list[dict[str, Any]] | None = None,
        es_known_artists: list[dict[str, Any]] | None = None,
        resolve_artist_fn: Callable[[str], dict[str, Any]] | None = None,
        resolve_song_fn: Callable[[str, str], dict[str, Any] | None] | None = None,
    ) -> dict[str, Any]:
        today_str = datetime.now().strftime("%Y-%m-%d")
        now_wall = time.time()
        cached = self._load_cache()
        cache_ver_ok = isinstance(cached, dict) and int(cached.get("cacheVersion") or 0) >= 3
        cached_data = (
            cached.get("data")
            if cache_ver_ok and isinstance(cached.get("data"), dict)
            else None
        )
        cached_date = str(cached.get("cacheDate") or "") if cache_ver_ok else ""
        cached_age = (now_wall - float(cached.get("savedAt") or 0)) if cache_ver_ok else float("inf")
        cached_basis = str(cached.get("rankingBasis") or "") if cache_ver_ok else ""
        raw_prev_ranks = (
            dict(cached.get("prevRanksByKey"))
            if cache_ver_ok and isinstance(cached.get("prevRanksByKey"), dict)
            else {}
        )

        # 1) Serve fresh cache ONLY if local date matches YYYY-MM-DD and age < TTL (14 h)
        if (
            not force
            and cached_data
            and cached_data.get("artists")
            and cached_date == today_str
            and 0 <= cached_age < self._ttl_sec
        ):
            out = dict(cached_data)
            if es_trending_tracks and not out.get("trendingTracks"):
                out["trendingTracks"] = list(es_trending_tracks)[:15]
            return out

        # 2) Primary: Kworb Spotify Spain (weekly, then daily)
        kworb_rows, period = self._fetch_kworb_rows()
        if kworb_rows:
            ranking_basis = "kworb_artist_daily" if period == "daily" else "kworb_artist_weekly"
            chart_window = "daily_top200" if period == "daily" else "weekly_top200"
            prev_ranks = raw_prev_ranks if cached_basis == ranking_basis else {}
            artists = aggregate_kworb_artists(
                kworb_rows,
                prev_ranks_by_key=prev_ranks,
                limit=10,
                period=period,
            )
            if artists:
                self._enrich_with_ytmusic(
                    artists,
                    known_artists=es_known_artists,
                    trending_tracks=es_trending_tracks,
                    resolve_artist_fn=resolve_artist_fn,
                    resolve_song_fn=resolve_song_fn,
                )
                kworb_traction = build_kworb_traction(kworb_rows, period=period)
                next_ranks = {_norm_key(a["name"]): int(a["rank"]) for a in artists if _norm_key(a.get("name", ""))}
                payload = {
                    "market": "ES",
                    "updatedAt": today_str,
                    "cacheDate": today_str,
                    "dataSource": f"kworb_spotify_es_{period}",
                    "rankingBasis": ranking_basis,
                    "chartWindow": chart_window,
                    "period": period,
                    "artists": artists,
                    "kworbTraction": kworb_traction,
                    "trendingTracks": list(es_trending_tracks or [])[:15],
                }
                self._save_cache(payload, next_ranks, ranking_basis, cache_date=today_str)
                return payload

        # 3) Fallback: ytmusicapi Top Songs Spain (or Trending ES), NEVER subscribers
        fb_prev_ranks = raw_prev_ranks if cached_basis == "ytmusic_top_songs_es" else {}
        fb_artists = aggregate_ytmusic_fallback(
            ytm_songs=ytm_es_songs,
            trending_tracks=es_trending_tracks,
            prev_ranks_by_key=fb_prev_ranks,
            limit=10,
        )
        if fb_artists:
            self._enrich_with_ytmusic(
                fb_artists,
                known_artists=es_known_artists,
                trending_tracks=es_trending_tracks,
                resolve_artist_fn=resolve_artist_fn,
                resolve_song_fn=resolve_song_fn,
            )
            return {
                "market": "ES",
                "updatedAt": today_str,
                "dataSource": "ytmusic_top_songs_es",
                "rankingBasis": "ytmusic_top_songs_es",
                "chartWindow": "ytmusic_chart",
                "period": "chart",
                "artists": fb_artists,
                "trendingTracks": list(es_trending_tracks or [])[:15],
            }

        # 4) Offline stale disk cache fallback (never crashes)
        if cached_data and cached_data.get("artists"):
            stale = dict(cached_data)
            stale["dataSource"] = "kworb_spotify_es_stale"
            return stale

        return {
            "market": "ES",
            "updatedAt": today_str,
            "dataSource": "offline_empty",
            "period": "",
            "artists": [],
            "trendingTracks": list(es_trending_tracks or [])[:15],
        }
