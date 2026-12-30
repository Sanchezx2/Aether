from __future__ import annotations

import hashlib
import json
import math
import os
import re
import subprocess
import threading
import time
import unicodedata
import uuid
from collections import deque
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from dataclasses import asdict, dataclass, field, replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

try:
    import requests
except Exception:  # pragma: no cover
    requests = None  # type: ignore[assignment]

from .config import find_yt_dlp
from .spain_charts import SpainChartsProvider

_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,20}$")
_PROGRESS_RE = re.compile(
    r"\[download\]\s+(\d+(?:\.\d+)?)%(?:.*?at\s+([^\s]+))?(?:.*?ETA\s+([^\s]+))?"
)
_CLEAN_VERSION_RE = re.compile(
    r"(?:[\(\[\-]\s*(?:clean|edited|censored|radio\s*edit)\s*[\)\]]?"
    r"|\b(?:clean\s+(?:version|edit|radio|mix|ver\.?)|edited\s+version|radio\s+edit|"
    r"censored(?:\s+version)?|version\s+(?:limpia|censurada)|edicion\s+limpia|sin\s+groserias)\b)"
)
_STRIP_BRACKETS_RE = re.compile(r"\s*[\(\[].*?[\)\]]")
_ALLOWED_THUMB_DOMAINS = (
    "googleusercontent.com",
    "ggpht.com",
    "ytimg.com",
    "music.youtube.com",
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _creation_flags() -> int:
    if os.name == "nt":
        return getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    return 0


def validate_video_id(video_id: str) -> str:
    cleaned = (video_id or "").strip()
    if not _VIDEO_ID_RE.fullmatch(cleaned):
        raise ValueError("Identificador de pista remota inválido.")
    return cleaned


def validate_thumbnail_url(url: str) -> bool:
    if not url:
        return False
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return any(host == d or host.endswith("." + d) for d in _ALLOWED_THUMB_DOMAINS)


def _upgrade_thumbnail_url(url: str | None) -> str | None:
    if not url or not isinstance(url, str):
        return None
    cleaned = url.strip()
    if not cleaned:
        return None
    if cleaned.startswith("//"):
        cleaned = "https:" + cleaned
    elif cleaned.startswith("http://"):
        cleaned = "https://" + cleaned[7:]
    if "googleusercontent.com" in cleaned or "ggpht.com" in cleaned:
        return re.sub(r"=w\d+-h\d+", "=w544-h544", cleaned)
    return cleaned


def _best_thumbnail_url(thumbs: Any, prefer_square: bool = True) -> str | None:
    if not thumbs:
        return None
    if isinstance(thumbs, str):
        return _upgrade_thumbnail_url(thumbs)
    if isinstance(thumbs, dict):
        return _upgrade_thumbnail_url(thumbs.get("url"))
    if isinstance(thumbs, list):
        candidates = [
            (idx, t)
            for idx, t in enumerate(thumbs)
            if isinstance(t, dict) and t.get("url")
        ]
        if not candidates:
            return None

        def _score(pair: tuple[int, dict[str, Any]]) -> tuple[int, int, int]:
            idx, item = pair
            url = str(item.get("url") or "").lower()
            try:
                w = int(item.get("width") or 0)
                h = int(item.get("height") or 0)
            except (TypeError, ValueError):
                w, h = 0, 0
            area = w * h
            is_cover_host = ("googleusercontent.com" in url or "ggpht.com" in url) and "ytimg.com" not in url
            is_square = False
            if w > 0 and h > 0:
                ratio = w / h
                is_square = 0.85 <= ratio <= 1.18
            square_rank = 1 if (prefer_square and (is_square or is_cover_host)) else 0
            return (square_rank, area, idx)

        _, best = max(candidates, key=_score)
        return _upgrade_thumbnail_url(str(best.get("url")))
    return None


def _best_panoramic_thumbnail_url(thumbs: Any) -> str | None:
    """Return highest-resolution panoramic URL without forcing square =w544-h544 cropping."""
    if not thumbs:
        return None
    if isinstance(thumbs, str):
        cleaned = thumbs.strip()
        return ("https://" + cleaned[7:]) if cleaned.startswith("http://") else (cleaned or None)
    if isinstance(thumbs, dict):
        return _best_panoramic_thumbnail_url(thumbs.get("url"))
    if isinstance(thumbs, list):
        candidates: list[tuple[int, int, int, str]] = []
        for idx, t in enumerate(thumbs):
            if not isinstance(t, dict) or not t.get("url"):
                continue
            url = str(t["url"]).strip()
            if url.startswith("http://"):
                url = "https://" + url[7:]
            try:
                w = int(t.get("width") or 0)
                h = int(t.get("height") or 0)
            except (TypeError, ValueError):
                w, h = 0, 0
            is_wide = 1 if (w > 0 and h > 0 and (w / h) >= 1.25) else 0
            candidates.append((is_wide, w * h, idx, url))
        if not candidates:
            return None
        candidates.sort(reverse=True)
        return candidates[0][3]
    return None


_EN_BIO_STOPWORDS_RE = re.compile(
    r"\b(the|and|with|from|known|singer|songwriter|producer|released|album|albums|band|born|american|british|canadian|australian|his|her|their|was|were|has|have|which|that|for|into|after|before|including|became|music)\b",
    re.IGNORECASE,
)
_ES_BIO_STOPWORDS_RE = re.compile(
    r"\b(el|la|los|las|del|una|uno|con|por|para|como|conocido|conocida|cantante|compositor|productor|lanzó|álbum|banda|nacido|nacida|argentino|español|canadiense|estadounidense|fue|son|está|desde|hasta|entre|también|más|sus|este|esta)\b",
    re.IGNORECASE,
)
_QUOTED_TITLE_RE = re.compile(r'(["“”«»\']([^"“”«»\']{2,70})["“”«»\'])')


def _bio_cache_path() -> Path:
    appdata = os.environ.get("APPDATA", "").strip()
    base = Path(appdata) / "Aether" if appdata else (Path.home() / ".aether")
    return base / "artist-bio-es-cache.json"


def _looks_like_english_bio(text: str) -> bool:
    sample = str(text or "").strip()
    if len(sample) < 40:
        return False
    en_hits = len(_EN_BIO_STOPWORDS_RE.findall(sample))
    es_hits = len(_ES_BIO_STOPWORDS_RE.findall(sample))
    return en_hits >= 4 and en_hits > (es_hits * 1.6)


def _clean_metric_number(raw: Any, strip_words_re: re.Pattern[str]) -> str:
    txt = str(raw or "").replace("\xa0", " ").strip()
    if not txt:
        return ""
    txt = strip_words_re.sub("", txt).strip(" ·,-")
    return " ".join(txt.split())


_SUBS_SUFFIX_RE = re.compile(r"\b(suscriptores|subscribers?)\b", re.IGNORECASE)
_MONTHLY_SUFFIX_RE = re.compile(
    r"\b(usuarios?\s+mensuales?|oyentes?\s+mensuales?|monthly\s+audience|monthly\s+listeners?)\b",
    re.IGNORECASE,
)


def _default_disk_cache_path() -> Path:
    local_app_data = os.environ.get("LOCALAPPDATA", "").strip()
    base = Path(local_app_data) / "Aether" if local_app_data else (Path.home() / ".aether")
    return base / "remote-cache.json"


def _strip_accents_lower(text: str) -> str:
    norm = unicodedata.normalize("NFD", text or "")
    return "".join(ch for ch in norm if unicodedata.category(ch) != "Mn").lower().strip()


def _normalize_for_match(text: str) -> str:
    """Lowercase, strip accents/diacritics, replace punctuation with spaces, and collapse whitespace."""
    norm = unicodedata.normalize("NFKD", str(text or ""))
    ascii_ish = "".join(ch for ch in norm if unicodedata.category(ch) != "Mn").lower()
    cleaned = re.sub(r"[^a-z0-9\s]", " ", ascii_ish)
    return re.sub(r"\s+", " ", cleaned).strip()


def _levenshtein_distance(a: str, b: str, max_dist: int = 3) -> int:
    """Bounded Levenshtein edit distance; returns max_dist + 1 if distance exceeds max_dist."""
    if a == b:
        return 0
    la, lb = len(a), len(b)
    if abs(la - lb) > max_dist:
        return max_dist + 1
    if la == 0:
        return lb
    if lb == 0:
        return la
    if la > lb:
        a, b = b, a
        la, lb = lb, la
    prev = list(range(la + 1))
    for j in range(1, lb + 1):
        curr = [j] + [0] * la
        bj = b[j - 1]
        row_min = curr[0]
        for i in range(1, la + 1):
            cost = 0 if a[i - 1] == bj else 1
            val = min(prev[i] + 1, curr[i - 1] + 1, prev[i - 1] + cost)
            curr[i] = val
            if val < row_min:
                row_min = val
        if row_min > max_dist:
            return max_dist + 1
        prev = curr
    return prev[la]


def _is_ordered_subsequence(needle: str, haystack: str) -> bool:
    if not needle or len(needle) > len(haystack):
        return False
    it = iter(haystack)
    return all(ch in it for ch in needle)


_POPULAR_SUGGESTION_POOL: tuple[str, ...] = (
    "Travis Scott",
    "The Weeknd",
    "Taylor Swift",
    "Bad Bunny",
    "Drake",
    "Kendrick Lamar",
    "Billie Eilish",
    "Dua Lipa",
    "Coldplay",
    "Imagine Dragons",
    "Linkin Park",
    "Daft Punk",
    "Post Malone",
    "Sabrina Carpenter",
    "Tate McRae",
    "Teddy Swims",
    "Charlie Puth",
    "OneRepublic",
    "Lady Gaga",
    "Blackpink",
    "Meduza",
    "David Guetta",
    "NF",
    "Nirvana",
    "Soundgarden",
    "Queen",
    "Arctic Monkeys",
    "Tame Impala",
    "Radiohead",
    "Kanye West",
    "Playboi Carti",
    "Future",
    "Metro Boomin",
    "SZA",
    "Frank Ocean",
    "Tyler, The Creator",
    "Rosalía",
    "Karol G",
    "Feid",
    "Rauw Alejandro",
    "EDM Gaming",
    "Lo-Fi Study Beats",
    "Workout Gym Mix",
    "Chill Relax",
    "Party Hits",
    "Night Drive",
)


def _fuzzy_suggest_terms(query: str, limit: int = 6) -> list[str]:
    qn = _normalize_for_match(query)
    if not qn:
        return []
    q_compact = qn.replace(" ", "")
    q_len = len(q_compact)
    max_dist = 1 if q_len <= 5 else 2

    scored: list[tuple[int, str]] = []
    for candidate in _POPULAR_SUGGESTION_POOL:
        cn = _normalize_for_match(candidate)
        if not cn:
            continue
        score = 0
        if cn.startswith(qn):
            score = 100
        else:
            words = cn.split(" ")
            if any(w.startswith(qn) for w in words):
                score = 88
            elif qn in cn:
                score = 76
            elif q_len >= 3:
                best_word_score = 0
                for w in words:
                    if not w:
                        continue
                    d_full = _levenshtein_distance(q_compact, w, max_dist)
                    if d_full <= max_dist:
                        cand_s = 72 - d_full * 10
                        if cand_s > best_word_score:
                            best_word_score = cand_s
                    if len(w) > q_len:
                        prefix = w[:q_len]
                        d_pref = _levenshtein_distance(q_compact, prefix, max_dist)
                        if d_pref <= max_dist:
                            cand_s = 68 - d_pref * 10
                            if cand_s > best_word_score:
                                best_word_score = cand_s
                if best_word_score > 0:
                    score = best_word_score
                elif len(q_compact) >= 3 and _is_ordered_subsequence(q_compact, cn.replace(" ", "")):
                    # Require first letter match to avoid noisy subsequences
                    if q_compact[0] == cn[0]:
                        score = 52
        if score > 0:
            # Slight tie-break favoring shorter, cleaner matches
            scored.append((score, candidate))

    scored.sort(key=lambda item: (-item[0], len(item[1]), item[1].lower()))
    return [name for _, name in scored[:limit]]


_EXCLUDED_EXPLORE_TERMS = (
    "sleep",
    "dormir",
    "commute",
    "trayecto",
    "podcast",
    "podcasts",
    "kids",
    "ninos",
    "niños",
    "family",
    "familia",
    "audiobook",
    "audiobooks",
    "audio books",
    "audiolibro",
    "hanukkah",
    "christmas",
    "navidad",
    "ramadan",
    "diwali",
    "autumn",
    "winter",
    "summer",
    "spring",
    "pride",
    "kwanzaa",
    "black history",
)

_EXPLORE_MOOD_PRIORITY = {
    "chill": 0,
    "relajado": 0,
    "energize": 1,
    "energia": 1,
    "feel good": 2,
    "buen rollo": 2,
    "focus": 3,
    "concentracion": 3,
    "workout": 4,
    "entrenamiento": 4,
    "party": 5,
    "fiesta": 5,
    "romance": 6,
    "sad": 7,
    "melancolia": 7,
    "gaming": 8,
}

_EXPLORE_GENRE_PRIORITY = {
    "pop": 0,
    "rock": 1,
    "hip-hop": 2,
    "hip hop": 2,
    "latin": 3,
    "latino": 3,
    "dance & electronic": 4,
    "electronic": 4,
    "electronica": 4,
    "indie & alternative": 5,
    "indie": 5,
    "r&b & soul": 6,
    "r&b": 6,
    "jazz": 7,
    "classical": 8,
    "clasica": 8,
    "metal": 9,
    "folk & acoustic": 10,
    "blues": 11,
    "decades": 12,
    "reggae": 13,
    "soundtracks & musicals": 14,
}

_EXPLORE_LABEL_ES = {
    "chill": "Relajado",
    "energize": "Energía",
    "feel good": "Buen rollo",
    "focus": "Concentración",
    "workout": "Entrenamiento",
    "party": "Fiesta",
    "romance": "Romance",
    "sad": "Melancolía",
    "gaming": "Gaming",
    "pop": "Pop",
    "rock": "Rock",
    "hip-hop": "Hip-Hop",
    "hip hop": "Hip-Hop",
    "latin": "Latino",
    "dance & electronic": "Electrónica",
    "electronic": "Electrónica",
    "indie & alternative": "Indie y Alternativo",
    "r&b & soul": "R&B y Soul",
    "jazz": "Jazz",
    "classical": "Clásica",
    "metal": "Metal",
    "folk & acoustic": "Folk y Acústico",
    "blues": "Blues",
    "decades": "Décadas",
    "reggae": "Reggae",
    "soundtracks & musicals": "Bandas Sonoras",
}


def _is_excluded_explore_category(title: str) -> bool:
    norm = _strip_accents_lower(title)
    if not norm:
        return True
    return any(term in norm for term in _EXCLUDED_EXPLORE_TERMS)


def _is_clean_or_censored_track(title: str, album: str = "") -> bool:
    for part in (title, album):
        s = _strip_accents_lower(part)
        if s and _CLEAN_VERSION_RE.search(s):
            return True
    return False


_OBVIOUS_COVER_RE = re.compile(
    r"\b(cover|tribute|karaoke|instrumental|piano version|guitar cover|drum cover|vocal cover|violin cover|lullaby|8d audio|nightcore|sped up|slowed|reverb)\b",
    re.IGNORECASE,
)

_TRAILING_VERSION_RE = re.compile(
    r"\s*[-–—/|]\s*(?:cover|acoustic|acustico|live|en vivo|remix|remaster(?:ed)?|radio edit|edit|version|karaoke|instrumental|tribute|demo|unplugged|session|slowed|sped up|nightcore).*$",
    re.IGNORECASE,
)


def _normalize_core_title(raw_title: str) -> str:
    s = _strip_accents_lower(raw_title)
    s = _STRIP_BRACKETS_RE.sub(" ", s)
    s = re.sub(r"\s+\b(?:feat|ft|featuring)\b\.?.*$", " ", s, flags=re.IGNORECASE)
    s = _TRAILING_VERSION_RE.sub(" ", s)
    return " ".join(re.sub(r"[^a-z0-9]+", " ", s).split())


def _is_obvious_cover_track(title: str, album: str = "") -> bool:
    joined = f"{title or ''} {album or ''}"
    return bool(_OBVIOUS_COVER_RE.search(_strip_accents_lower(joined)))


def _is_same_song_or_cover(seed_title: str, cand_title: str, cand_album: str = "") -> bool:
    seed_core = _normalize_core_title(seed_title)
    cand_core = _normalize_core_title(cand_title)
    if not seed_core or not cand_core:
        return False
    if seed_core == cand_core:
        return True
    if len(seed_core) >= 6 and (seed_core in cand_core or cand_core in seed_core):
        return True
    seed_tokens = {w for w in seed_core.split() if len(w) >= 3}
    if len(seed_tokens) >= 3:
        cand_tokens = {w for w in cand_core.split() if len(w) >= 3}
        if cand_tokens and (len(seed_tokens & cand_tokens) / len(seed_tokens)) >= 0.8:
            return True
    if _is_obvious_cover_track(cand_title, cand_album):
        return True
    return False


def _primary_artist_key(artist: str) -> str:
    norm = _strip_accents_lower(artist or "")
    return re.split(r"\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b)\s*", norm, maxsplit=1)[0].strip()


def _diversify_related_tracks(
    tracks: list[Any],
    seed_title: str,
    seed_artist: str,
    limit: int,
) -> list[Any]:
    if not tracks:
        return []
    seed_core = _normalize_core_title(seed_title)
    seed_artist_key = _primary_artist_key(seed_artist)

    pool: list[Any] = []
    seen_titles: set[str] = {seed_core} if seed_core else set()
    seen_vids: set[str] = set()
    for tr in tracks:
        if tr.video_id in seen_vids:
            continue
        if _is_clean_or_censored_track(tr.title, tr.album):
            continue
        if _is_obvious_cover_track(tr.title, tr.album):
            continue
        if seed_title and _is_same_song_or_cover(seed_title, tr.title, tr.album):
            continue
        core = _normalize_core_title(tr.title)
        if not core or core in seen_titles:
            continue
        seen_vids.add(tr.video_id)
        seen_titles.add(core)
        pool.append(tr)

    artist_counts: dict[str, int] = {}
    remaining = list(pool)
    result: list[Any] = []
    prev_artist = seed_artist_key

    while remaining and len(result) < limit:
        pick_idx = -1
        for i, tr in enumerate(remaining):
            ak = _primary_artist_key(tr.artist)
            cap = 2 if (ak and ak == seed_artist_key) else 3
            if artist_counts.get(ak, 0) < cap and (not prev_artist or ak != prev_artist):
                pick_idx = i
                break
        if pick_idx < 0:
            for i, tr in enumerate(remaining):
                ak = _primary_artist_key(tr.artist)
                cap = 2 if (ak and ak == seed_artist_key) else 3
                if artist_counts.get(ak, 0) < cap:
                    pick_idx = i
                    break
        if pick_idx < 0:
            break
        picked = remaining.pop(pick_idx)
        ak = _primary_artist_key(picked.artist)
        artist_counts[ak] = artist_counts.get(ak, 0) + 1
        prev_artist = ak
        result.append(picked)

    return result


def _dedupe_tracks_prefer_explicit(tracks: list[Any]) -> list[Any]:
    if not tracks:
        return []
    filtered = [t for t in tracks if not _is_clean_or_censored_track(t.title, t.album)]
    pool = filtered if filtered else list(tracks)

    deduped: list[Any] = []
    index_by_key: dict[tuple[str, str], int] = {}
    seen_vids: set[str] = set()
    for tr in pool:
        if tr.video_id in seen_vids:
            continue
        seen_vids.add(tr.video_id)
        base_title = _strip_accents_lower(_STRIP_BRACKETS_RE.sub("", tr.title))
        base_artist = _strip_accents_lower(tr.artist).split(",")[0].strip()
        key = (base_title, base_artist)
        if base_title and key in index_by_key:
            prev_idx = index_by_key[key]
            if tr.is_explicit and not deduped[prev_idx].is_explicit:
                deduped[prev_idx] = tr
            continue
        index_by_key[key] = len(deduped)
        deduped.append(tr)
    return deduped


def _parse_duration_seconds(raw: Any) -> int:
    if isinstance(raw, (int, float)) and raw >= 0:
        return int(raw)
    if not isinstance(raw, str):
        return 0
    cleaned = raw.strip()
    if not cleaned:
        return 0
    if ":" not in cleaned:
        try:
            return max(0, int(float(cleaned)))
        except ValueError:
            return 0
    parts = [p.strip() for p in cleaned.split(":") if p.strip().isdigit()]
    if not parts:
        return 0
    total = 0
    for part in parts:
        total = total * 60 + int(part)
    return total


def _mime_for_ext(ext: str | None) -> str:
    normalized = (ext or "").lower().lstrip(".")
    if normalized in ("m4a", "mp4", "aac"):
        return "audio/mp4"
    if normalized in ("webm", "opus"):
        return "audio/webm"
    if normalized == "mp3":
        return "audio/mpeg"
    if normalized in ("ogg", "oga"):
        return "audio/ogg"
    return "audio/mp4"


@dataclass(frozen=True)
class RemoteTrack:
    id: str
    video_id: str
    title: str
    artist: str
    album: str
    duration_sec: int
    thumbnail_url: str | None = None
    source: str = "ytmusic"
    is_remote: bool = True
    is_explicit: bool = False
    views: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "videoId": self.video_id,
            "title": self.title,
            "artist": self.artist,
            "album": self.album,
            "durationSec": self.duration_sec,
            "thumbnailUrl": self.thumbnail_url,
            "source": self.source,
            "isRemote": self.is_remote,
            "isExplicit": self.is_explicit,
            "views": self.views,
        }


@dataclass(frozen=True)
class StreamInfo:
    video_id: str
    stream_url: str
    mime_type: str
    bitrate_kbps: int
    duration_sec: int
    title: str
    artist: str
    thumbnail_url: str | None = None
    http_headers: dict[str, str] = field(default_factory=dict)
    created_at_monotonic: float = field(default_factory=time.monotonic)
    resolved_at_epoch: float = field(default_factory=time.time)

    def to_metadata_dict(self) -> dict[str, Any]:
        return {
            "videoId": self.video_id,
            "mimeType": self.mime_type,
            "bitrateKbps": self.bitrate_kbps,
            "durationSec": self.duration_sec,
            "title": self.title,
            "artist": self.artist,
            "thumbnailUrl": self.thumbnail_url,
            "resolvedAtMs": int(self.resolved_at_epoch * 1000),
            "ttlSec": HybridRemoteProvider.STREAM_TTL_SEC,
        }


@dataclass
class DownloadJob:
    job_id: str
    video_id: str
    title: str
    artist: str
    target_dir: str
    status: str = "queued"  # queued | downloading | processing | completed | error
    progress: float = 0.0
    speed: str = ""
    eta: str = ""
    file_path: str | None = None
    error: str | None = None
    created_at: str = field(default_factory=_utc_now_iso)
    updated_at: str = field(default_factory=_utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        return {
            "jobId": data["job_id"],
            "videoId": data["video_id"],
            "title": data["title"],
            "artist": data["artist"],
            "targetDir": data["target_dir"],
            "status": data["status"],
            "progress": round(float(data["progress"]), 1),
            "speed": data["speed"],
            "eta": data["eta"],
            "filePath": data["file_path"],
            "error": data["error"],
            "createdAt": data["created_at"],
            "updatedAt": data["updated_at"],
        }


class HybridRemoteProvider:
    """Phase 2+3 remote search, suggestions, lyrics, related, stream extractor & downloader."""

    STREAM_TTL_SEC = 15 * 60
    SEARCH_TTL_SEC = 3 * 60
    SUGGESTIONS_TTL_SEC = 5 * 60
    LYRICS_TTL_SEC = 60 * 60
    RELATED_TTL_SEC = 30 * 60
    ARTIST_TTL_SEC = 6 * 60 * 60
    PROFILE_TTL_SEC = 30 * 60
    SONG_VIEWS_TTL_SEC = 30 * 60
    ALBUM_TTL_SEC = 30 * 60
    RECOMMENDATIONS_TTL_SEC = 6 * 60 * 60
    EXPLORE_TTL_SEC = 12 * 60 * 60
    DISK_CACHE_TTL_SEC = 24 * 60 * 60

    _NOISY_EXPANSION_WORDS = (
        "lyrics",
        "letra",
        "karaoke",
        "live",
        "setlist",
        "remix",
        "slowed",
        "reverb",
        "8d",
        "instrumental",
        "cover",
        "reaction",
        "mashup",
        "tutorial",
    )
    _NOISY_TITLE_MARKERS = (
        "karaoke",
        "sheet music",
        "piano solo",
        "audiobook",
        "fairy tales",
        "treasury of",
        "8d audio",
        "slowed",
        "tribute",
        "manky xmas",
    )

    def __init__(self, yt_dlp_path: str | None = None) -> None:
        self._explicit_yt_dlp = yt_dlp_path
        self._stream_cache_lock = threading.Lock()
        self._stream_cache: dict[str, StreamInfo] = {}
        self._stream_inflight_locks: dict[str, threading.Lock] = {}
        self._meta_cache_lock = threading.Lock()
        self._search_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._suggestions_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._lyrics_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._song_match_cache: dict[str, tuple[float, dict[str, Any] | None]] = {}
        self._duration_cache: dict[str, int] = {}
        self._song_views_cache: dict[str, tuple[float, str]] = {}
        self._related_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._artist_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._artist_profile_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._album_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._recommendations_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._explore_cache: tuple[float, dict[str, Any]] | None = None
        self._daily_seen_releases: dict[str, dict[str, Any]] = {}
        self._explore_fetch_lock = threading.Lock()
        self._spain_charts = SpainChartsProvider()
        self._bio_cache_lock = threading.Lock()
        self._bio_cache_path = _bio_cache_path()
        self._bio_cache: dict[str, str] | None = None
        self._mood_playlists_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._disk_cache_path = _default_disk_cache_path()
        self._jobs_lock = threading.Lock()
        self._jobs: dict[str, DownloadJob] = {}
        self._dl_queue: deque[tuple[str, str, int]] = deque()
        self._dl_cond = threading.Condition()
        self._dl_worker_started = False
        self._last_dl_finished_mono = 0.0
        self._ytmusic_cls: Any = None
        self._has_ytmusicapi = False
        self._thread_local = threading.local()
        try:
            from ytmusicapi import YTMusic  # type: ignore

            self._ytmusic_cls = YTMusic
            self._has_ytmusicapi = True
        except Exception:
            self._has_ytmusicapi = False
        self._load_disk_cache()

    def _get_ytmusic(self) -> Any:
        ytm = getattr(self._thread_local, "ytm", None)
        if ytm is None and self._ytmusic_cls is not None:
            ytm = self._ytmusic_cls()
            self._thread_local.ytm = ytm
        return ytm

    def _load_disk_cache(self) -> None:
        try:
            if not self._disk_cache_path.is_file():
                return
            raw = json.loads(self._disk_cache_path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return
            saved_at = float(raw.get("savedAt") or 0)
            now_wall = time.time()
            now_mono = time.monotonic()
            if saved_at <= 0 or (now_wall - saved_at) > self.DISK_CACHE_TTL_SEC:
                return
            with self._meta_cache_lock:
                raw_daily = raw.get("dailySeen")
                if isinstance(raw_daily, dict):
                    cutoff = now_wall - (14 * 86400)
                    for rkey, entry in list(raw_daily.items())[:160]:
                        if not isinstance(rkey, str) or not isinstance(entry, dict):
                            continue
                        ts = float(entry.get("firstSeenTs") or 0)
                        if ts >= cutoff:
                            self._daily_seen_releases[rkey] = dict(entry)
                for key, entry in (raw.get("artists") or {}).items():
                    if isinstance(key, str) and isinstance(entry, dict) and entry.get("thumbnailUrl"):
                        norm = _upgrade_thumbnail_url(entry.get("thumbnailUrl"))
                        if norm:
                            item = dict(entry)
                            item["thumbnailUrl"] = norm
                            self._artist_cache[key] = (now_mono, item)
                for key, entry in (raw.get("recommendations") or {}).items():
                    if isinstance(key, str) and isinstance(entry, dict) and entry.get("thumbnailUrl"):
                        norm = _upgrade_thumbnail_url(entry.get("thumbnailUrl"))
                        if norm:
                            item = dict(entry)
                            item["thumbnailUrl"] = norm
                            self._recommendations_cache[key] = (now_mono, item)
                explore_raw = raw.get("explore")
                if (
                    isinstance(explore_raw, dict)
                    and explore_raw.get("version") == 3
                    and (explore_raw.get("moods") or explore_raw.get("genres"))
                ):
                    def _clean_cached_cats(raw_list: Any) -> list[dict[str, Any]]:
                        cleaned: list[dict[str, Any]] = []
                        if not isinstance(raw_list, list):
                            return cleaned
                        for it in raw_list:
                            if not isinstance(it, dict):
                                continue
                            t = str(it.get("title") or "").strip()
                            p = str(it.get("params") or "").strip()
                            sq = str(it.get("searchQuery") or t).strip()
                            if not t or not p or _is_excluded_explore_category(sq) or _is_excluded_explore_category(t):
                                continue
                            urls: list[str] = []
                            seen_urls: set[str] = set()
                            raw_urls = it.get("thumbnailUrls")
                            if isinstance(raw_urls, list):
                                for u in raw_urls:
                                    norm_u = _upgrade_thumbnail_url(u)
                                    if norm_u and norm_u not in seen_urls:
                                        seen_urls.add(norm_u)
                                        urls.append(norm_u)
                                        if len(urls) >= 12:
                                            break
                            single_thumb = _upgrade_thumbnail_url(it.get("thumbnailUrl"))
                            if single_thumb and single_thumb not in seen_urls:
                                urls.insert(0, single_thumb)
                                urls = urls[:12]
                            thumb = urls[0] if urls else None
                            cleaned.append(
                                {
                                    "title": t,
                                    "params": p,
                                    "searchQuery": sq,
                                    "thumbnailUrl": thumb,
                                    "thumbnailUrls": urls,
                                }
                            )
                        return cleaned

                    moods_cached = _clean_cached_cats(explore_raw.get("moods"))[:8]
                    genres_cached = _clean_cached_cats(explore_raw.get("genres"))[:12]
                    all_cached = moods_cached + genres_cached
                    has_covers = any(bool(it.get("thumbnailUrl")) for it in all_cached)
                    if all_cached and has_covers:
                        self._explore_cache = (
                            now_mono,
                            {
                                "version": 3,
                                "moods": moods_cached,
                                "genres": genres_cached,
                                "activeParams": "",
                                "activeTitle": "",
                                "playlists": [],
                            },
                        )
        except Exception:
            pass

    def _save_disk_cache(self) -> None:
        try:
            with self._meta_cache_lock:
                artists_dump = {k: v[1] for k, v in list(self._artist_cache.items())[:128]}
                recs_dump = {k: v[1] for k, v in list(self._recommendations_cache.items())[:64]}
                explore_dump = self._explore_cache[1] if self._explore_cache else None
                cutoff = time.time() - (14 * 86400)
                daily_dump = {
                    k: v
                    for k, v in sorted(
                        self._daily_seen_releases.items(),
                        key=lambda kv: float(kv[1].get("firstSeenTs") or 0),
                        reverse=True,
                    )
                    if float(v.get("firstSeenTs") or 0) >= cutoff
                }
                daily_dump = dict(list(daily_dump.items())[:120])
            payload = {
                "savedAt": time.time(),
                "artists": artists_dump,
                "recommendations": recs_dump,
                "explore": explore_dump,
                "dailySeen": daily_dump,
            }
            self._disk_cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._disk_cache_path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self._disk_cache_path)
        except Exception:
            pass

    @property
    def has_ytmusicapi(self) -> bool:
        return self._has_ytmusicapi

    @property
    def yt_dlp_path(self) -> str | None:
        return find_yt_dlp(self._explicit_yt_dlp)

    @staticmethod
    def _parse_play_count(raw: Any) -> int:
        if isinstance(raw, (int, float)):
            return max(0, int(raw))
        if not isinstance(raw, str):
            return 0
        s = raw.strip().upper().replace(",", "").split(" ")[0]
        if not s:
            return 0
        mult = 1
        if s.endswith("K"):
            mult = 1_000
            s = s[:-1]
        elif s.endswith("M"):
            mult = 1_000_000
            s = s[:-1]
        elif s.endswith("B"):
            mult = 1_000_000_000
            s = s[:-1]
        try:
            return max(0, int(float(s) * mult))
        except ValueError:
            return 0

    @classmethod
    def _is_clean_prefix_expansion(cls, query: str, suggestion: str) -> bool:
        q = query.strip().lower()
        s = suggestion.strip().lower()
        if not q or not s or len(s) <= len(q) or not s.startswith(q):
            return False
        tail = s[len(q):]
        for word in cls._NOISY_EXPANSION_WORDS:
            if word not in q and re.search(rf"\b{re.escape(word)}\b", tail):
                return False
        return True

    @classmethod
    def _score_track(
        cls,
        track: RemoteTrack,
        play_count: int,
        orig_rank: int,
        query_lower: str,
        resolved_lower: str,
        from_resolved: bool,
    ) -> float:
        artist_l = track.artist.lower()
        title_l = track.title.lower()
        score = 0.0

        # Artist / title prefix & word relevance
        if artist_l.startswith(resolved_lower) or artist_l.startswith(query_lower):
            score += 520.0
        elif resolved_lower in artist_l or query_lower in artist_l:
            score += 240.0

        if title_l.startswith(resolved_lower) or title_l.startswith(query_lower):
            score += 420.0
        elif resolved_lower in title_l or query_lower in title_l:
            score += 180.0

        # Popularity (play count) strongly lifts canonical hits above obscure tracks
        if play_count > 0:
            score += math.log10(max(1, play_count)) * 58.0

        # Tie-breaker for primary resolved search order
        if from_resolved:
            score += 90.0
        score += max(0.0, (30 - orig_rank) * 7.0)

        # Penalize obscure non-song noise unless user asked for it
        for marker in cls._NOISY_TITLE_MARKERS:
            if marker not in query_lower and marker in title_l:
                score -= 280.0

        # Strongly prefer square album cover art (official ATV song) over 16:9 video frames
        thumb_l = str(track.thumbnail_url or "").lower()
        if "googleusercontent.com" in thumb_l or "ggpht.com" in thumb_l:
            score += 45.0
        elif "ytimg.com" in thumb_l:
            score -= 60.0

        return score

    _SEARCH_INTENT_RULES: tuple[dict[str, Any], ...] = (
        {
            "key": "gaming",
            "label": "Gaming",
            "keywords": ("gaming", "gamer", "esports", "e-sports", "fps", "valorant", "fortnite", "league", "minecraft", "stream music", "bg gaming"),
            "expansion": "gaming music playlist mix",
        },
        {
            "key": "workout",
            "label": "Entreno",
            "keywords": ("workout", "gym", "gimnasio", "entreno", "entrenar", "entrenamiento", "fitness", "cardio", "correr", "running", "hiit", "crossfit"),
            "expansion": "workout gym motivation playlist",
        },
        {
            "key": "study",
            "label": "Estudio y concentración",
            "keywords": ("estudio", "estudiar", "study", "focus", "concentracion", "concentración", "concentrar", "trabajar", "work", "coding", "programar", "deep work", "lectura", "leer"),
            "expansion": "study focus instrumental playlist",
        },
        {
            "key": "lofi",
            "label": "Lo-Fi",
            "keywords": ("lofi", "lo-fi", "lo fi", "chillhop", "beats to study", "study beats"),
            "expansion": "lofi hip hop beats playlist",
        },
        {
            "key": "chill",
            "label": "Chill / Relax",
            "keywords": ("chill", "relax", "relajado", "relajar", "relajacion", "relajación", "calma", "tranquilo", "ambient", "dormir", "sleep", "lluvia", "rain", "meditar", "meditacion", "meditación", "spa"),
            "expansion": "chill relax ambient playlist",
        },
        {
            "key": "party",
            "label": "Fiesta",
            "keywords": ("fiesta", "party", "baile", "bailar", "club", "discoteca", "perreo", "preparty", "previa", "verano", "summer hits"),
            "expansion": "party hits dance playlist",
        },
        {
            "key": "drive",
            "label": "Para conducir",
            "keywords": ("conducir", "manejar", "coche", "carro", "roadtrip", "road trip", "carretera", "night drive", "synthwave", "retrowave"),
            "expansion": "night drive road trip playlist",
        },
    )

    @classmethod
    def _detect_search_intent(cls, query: str) -> dict[str, Any]:
        raw = str(query or "").strip()
        lower = _normalize_for_match(raw)
        if not lower:
            return {
                "detected": False,
                "key": "",
                "label": "",
                "preferredTab": "all",
                "sectionOrder": ["songs", "albums", "playlists"],
                "expandedQuery": raw,
            }
        tokens = set(re.findall(r"[a-z0-9]+", lower))
        for rule in cls._SEARCH_INTENT_RULES:
            matched = False
            for kw in rule["keywords"]:
                kw_norm = _normalize_for_match(kw)
                if " " in kw_norm:
                    if kw_norm in lower:
                        matched = True
                        break
                elif kw_norm in tokens or (len(kw_norm) >= 4 and kw_norm in lower):
                    matched = True
                    break
            if matched:
                expansion = str(rule["expansion"])
                exp_tokens = [w for w in expansion.split() if w not in tokens]
                expanded = f"{raw} {' '.join(exp_tokens[:3])}".strip() if exp_tokens else raw
                return {
                    "detected": True,
                    "key": rule["key"],
                    "label": rule["label"],
                    "preferredTab": "playlists",
                    "sectionOrder": ["playlists", "albums", "songs"],
                    "expandedQuery": expanded,
                }
        return {
            "detected": False,
            "key": "",
            "label": "",
            "preferredTab": "all",
            "sectionOrder": ["songs", "albums", "playlists"],
            "expandedQuery": raw,
        }

    @staticmethod
    def _parse_item_count(raw: Any) -> int:
        if isinstance(raw, (int, float)) and raw > 0:
            return int(raw)
        text = str(raw or "")
        m = re.search(r"(\d[\d\.,]*)", text)
        if not m:
            return 0
        digits = re.sub(r"[^\d]", "", m.group(1))
        try:
            return int(digits) if digits else 0
        except ValueError:
            return 0

    @staticmethod
    def _map_ytmusic_album_search_item(item: dict[str, Any]) -> dict[str, Any] | None:
        browse_id = str(item.get("browseId") or "").strip()
        title = str(item.get("title") or "").strip()
        if not browse_id or not title:
            return None
        artists = item.get("artists") or []
        artist_name = ""
        artist_browse_id = ""
        if isinstance(artists, list) and artists:
            names = [str(a.get("name") or "").strip() for a in artists if isinstance(a, dict) and a.get("name")]
            artist_name = ", ".join(names)
            first_id = artists[0].get("id") if isinstance(artists[0], dict) else None
            if first_id:
                artist_browse_id = str(first_id).strip()
        if not artist_name:
            artist_name = str(item.get("artist") or "Artista").strip()
        year = str(item.get("year") or "").strip()
        alb_type = str(item.get("type") or "Álbum").strip()
        thumb = _best_thumbnail_url(item.get("thumbnails"))
        return {
            "browseId": browse_id,
            "title": title,
            "artist": artist_name,
            "artistBrowseId": artist_browse_id,
            "year": year,
            "type": alb_type,
            "thumbnailUrl": thumb,
        }

    @classmethod
    def _map_ytmusic_playlist_search_item(cls, item: dict[str, Any]) -> dict[str, Any] | None:
        playlist_id = str(item.get("browseId") or item.get("playlistId") or "").strip()
        title = str(item.get("title") or "").strip()
        if not playlist_id or not title:
            return None
        if playlist_id.startswith("VL"):
            playlist_id_clean = playlist_id[2:]
        else:
            playlist_id_clean = playlist_id
        author_raw = item.get("author")
        if isinstance(author_raw, list):
            author = ", ".join(str(a.get("name") or "").strip() for a in author_raw if isinstance(a, dict) and a.get("name"))
        else:
            author = str(author_raw or "YouTube Music").strip()
        count_num = cls._parse_item_count(item.get("itemCount"))
        desc_parts = []
        if author:
            desc_parts.append(author)
        if count_num > 0:
            desc_parts.append(f"{count_num} canciones")
        thumb = _best_thumbnail_url(item.get("thumbnails"))
        return {
            "playlistId": playlist_id_clean,
            "title": title,
            "author": author or "YouTube Music",
            "trackCount": count_num,
            "description": " · ".join(desc_parts) if desc_parts else "Playlist",
            "thumbnailUrl": thumb,
        }

    def _search_albums_ytm(self, query: str, limit: int = 12) -> list[dict[str, Any]]:
        if not self._has_ytmusicapi or self._ytmusic_cls is None:
            return []
        try:
            ytm = self._ytmusic_cls()
            raw = ytm.search(query, filter="albums", limit=max(1, min(limit, 20))) or []
            seen: set[str] = set()
            albums: list[dict[str, Any]] = []
            for item in raw:
                if not isinstance(item, dict):
                    continue
                mapped = self._map_ytmusic_album_search_item(item)
                if mapped and mapped["browseId"] not in seen:
                    seen.add(mapped["browseId"])
                    albums.append(mapped)
            return albums
        except Exception:
            return []

    def _search_playlists_ytm(self, query: str, limit: int = 12) -> list[dict[str, Any]]:
        if not self._has_ytmusicapi or self._ytmusic_cls is None:
            return []
        try:
            ytm = self._ytmusic_cls()
            raw = ytm.search(query, filter="playlists", limit=max(1, min(limit, 20))) or []
            seen: set[str] = set()
            playlists: list[dict[str, Any]] = []
            for item in raw:
                if not isinstance(item, dict):
                    continue
                mapped = self._map_ytmusic_playlist_search_item(item)
                if mapped and mapped["playlistId"] not in seen:
                    seen.add(mapped["playlistId"])
                    playlists.append(mapped)
            return playlists
        except Exception:
            return []

    def search(self, query: str, limit: int = 20) -> dict[str, Any]:
        cleaned = (query or "").strip()
        if not cleaned:
            raise ValueError("Introduce un término de búsqueda.")
        bounded_limit = max(1, min(int(limit), 30))

        cache_key = f"v2:{cleaned.lower()}:{bounded_limit}"
        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._search_cache.get(cache_key)
            if cached and (now - cached[0]) < self.SEARCH_TTL_SEC:
                return cached[1]

        intent = self._detect_search_intent(cleaned)
        ytm_error: Exception | None = None
        if self._has_ytmusicapi and self._ytmusic_cls is not None:
            try:
                songs_out: list[RemoteTrack] = []
                resolved_query = cleaned
                albums_out: list[dict[str, Any]] = []
                playlists_out: list[dict[str, Any]] = []
                expanded_playlists: list[dict[str, Any]] = []
                top_artist: dict[str, Any] | None = None

                with ThreadPoolExecutor(max_workers=4) as pool:
                    fut_songs = pool.submit(self._search_ytmusic_ranked, cleaned, bounded_limit)
                    fut_albums = pool.submit(self._search_albums_ytm, cleaned, 12)
                    fut_playlists = pool.submit(self._search_playlists_ytm, cleaned, 12)
                    fut_extra_pl = None
                    fut_artist = None

                    if intent["detected"] and intent["expandedQuery"].lower() != cleaned.lower():
                        fut_extra_pl = pool.submit(self._search_playlists_ytm, intent["expandedQuery"], 10)
                    elif not intent["detected"]:
                        fut_artist = pool.submit(self._resolve_top_artist_match, cleaned, cleaned)

                    songs_out, resolved_query = fut_songs.result()
                    albums_out = fut_albums.result()
                    playlists_out = fut_playlists.result()
                    if fut_extra_pl is not None:
                        expanded_playlists = fut_extra_pl.result()
                    if fut_artist is not None:
                        top_artist = fut_artist.result()

                if not intent["detected"] and top_artist is None and resolved_query.lower() != cleaned.lower():
                    top_artist = self._resolve_top_artist_match(cleaned, resolved_query)

                # Merge & rank playlists: when mood/context intent detected, favor longer playlists first
                seen_pl: set[str] = set()
                merged_pl: list[dict[str, Any]] = []
                for pl in playlists_out + expanded_playlists:
                    pid = pl.get("playlistId")
                    if not pid or pid in seen_pl:
                        continue
                    seen_pl.add(pid)
                    merged_pl.append(pl)

                if intent["detected"]:
                    q_words = set(re.findall(r"[a-z0-9]+", _normalize_for_match(cleaned)))
                    def _pl_rank(pl: dict[str, Any]) -> tuple[int, int]:
                        title_norm = _normalize_for_match(pl.get("title") or "")
                        overlap = sum(1 for w in q_words if len(w) >= 3 and w in title_norm)
                        cnt = int(pl.get("trackCount") or 0)
                        long_bonus = 1 if cnt >= 25 else 0
                        return (overlap + long_bonus, cnt)
                    merged_pl.sort(key=_pl_rank, reverse=True)

                songs_dicts = [t.to_dict() for t in songs_out]
                payload = {
                    "provider": "ytmusicapi",
                    "query": cleaned,
                    "resolvedQuery": resolved_query,
                    "topArtist": top_artist,
                    "intent": intent,
                    "results": songs_dicts,
                    "songs": songs_dicts,
                    "albums": albums_out[:12],
                    "playlists": merged_pl[:14],
                }
                with self._meta_cache_lock:
                    if len(self._search_cache) > 128:
                        self._search_cache.clear()
                    self._search_cache[cache_key] = (now, payload)
                return payload
            except Exception as exc:
                ytm_error = exc

        try:
            results = self._search_yt_dlp(cleaned, bounded_limit)
            dicts = [t.to_dict() for t in results]
            return {
                "provider": "yt-dlp",
                "query": cleaned,
                "resolvedQuery": cleaned,
                "topArtist": None,
                "intent": intent,
                "results": dicts,
                "songs": dicts,
                "albums": [],
                "playlists": [],
            }
        except Exception as fallback_exc:
            if ytm_error is not None:
                raise RuntimeError(
                    f"No se pudo completar la búsqueda remota ({ytm_error}; fallback: {fallback_exc})"
                ) from fallback_exc
            raise

    def get_suggestions(self, query: str, limit: int = 6) -> dict[str, Any]:
        cleaned = (query or "").strip()
        if len(cleaned) < 1:
            return {"query": cleaned, "suggestions": [], "songs": []}

        bounded = max(1, min(int(limit), 8))
        song_limit = min(3, bounded)
        cache_key = f"{cleaned.lower()}:{bounded}"
        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._suggestions_cache.get(cache_key)
            if cached and (now - cached[0]) < self.SUGGESTIONS_TTL_SEC:
                return cached[1]

        suggestions: list[str] = []
        songs: list[dict[str, Any]] = []

        if self._has_ytmusicapi and self._ytmusic_cls is not None:
            def _fetch_text_sug() -> list[str]:
                try:
                    ytm = self._ytmusic_cls()
                    raw_sug = ytm.get_search_suggestions(cleaned) or []
                    out: list[str] = []
                    for item in raw_sug:
                        if isinstance(item, str) and item.strip():
                            out.append(item.strip())
                        if len(out) >= bounded:
                            break
                    return out
                except Exception:
                    return []

            if len(cleaned) == 1:
                suggestions = _fetch_text_sug()
            else:
                def _fetch_song_sug() -> list[dict[str, Any]]:
                    try:
                        song_tracks, _ = self._search_ytmusic_ranked(cleaned, song_limit)
                        return [t.to_dict() for t in song_tracks[:song_limit]]
                    except Exception:
                        return []

                with ThreadPoolExecutor(max_workers=2) as pool:
                    fs = pool.submit(_fetch_text_sug)
                    ft = pool.submit(_fetch_song_sug)
                    suggestions = fs.result()
                    songs = ft.result()

        # Merge local fuzzy suggestions for instant 1-char and typo tolerance
        fuzzy_matches = _fuzzy_suggest_terms(cleaned, bounded)
        if fuzzy_matches:
            seen_sug = {_normalize_for_match(s) for s in suggestions}
            if len(suggestions) < bounded:
                for term in fuzzy_matches:
                    key = _normalize_for_match(term)
                    if key and key not in seen_sug:
                        suggestions.append(term)
                        seen_sug.add(key)
                    if len(suggestions) >= bounded:
                        break
            elif len(cleaned) >= 3:
                # If remote didn't contain our top exact/typo match, keep it visible at the front
                top_fuzzy = fuzzy_matches[0]
                top_key = _normalize_for_match(top_fuzzy)
                if top_key and top_key not in seen_sug:
                    suggestions = [top_fuzzy, *suggestions[: max(0, bounded - 1)]]

        result = {
            "query": cleaned,
            "suggestions": suggestions,
            "songs": songs,
        }
        with self._meta_cache_lock:
            if len(self._suggestions_cache) > 128:
                self._suggestions_cache.clear()
            self._suggestions_cache[cache_key] = (now, result)
        return result

    def _resolve_official_song_match(self, title: str, artist: str) -> dict[str, Any] | None:
        clean_title = str(title or "").strip()
        clean_artist = str(artist or "").strip()
        if not clean_title and not clean_artist:
            return None
        if not self._has_ytmusicapi or self._ytmusic_cls is None:
            return None

        norm_title = _normalize_for_match(clean_title)
        norm_artist = _normalize_for_match(clean_artist)
        cache_key = f"{norm_artist}::{norm_title}"
        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._song_match_cache.get(cache_key)
            if cached and (now - cached[0]) < self.ARTIST_TTL_SEC:
                return cached[1]

        best_match: dict[str, Any] | None = None
        best_score = -1
        query = f"{clean_artist} {clean_title}".strip()
        try:
            ytm = self._ytmusic_cls()
            raw = ytm.search(query, filter="songs", limit=5) or []
            for idx, item in enumerate(raw):
                if not isinstance(item, dict):
                    continue
                vid = str(item.get("videoId") or "").strip()
                if not vid or not _VIDEO_ID_RE.fullmatch(vid):
                    continue
                cand_title = str(item.get("title") or "").strip()
                cand_artists = item.get("artists") or []
                cand_artist_names = [
                    str(a.get("name") or "").strip()
                    for a in cand_artists
                    if isinstance(a, dict) and a.get("name")
                ]
                cand_artist = ", ".join(cand_artist_names)
                cand_title_n = _normalize_for_match(cand_title)
                cand_artist_n = _normalize_for_match(cand_artist)

                score = max(0, 15 - idx * 3)
                if str(item.get("videoType") or "") == "MUSIC_VIDEO_TYPE_ATV":
                    score += 80
                if str(item.get("resultType") or "").lower() == "song":
                    score += 40

                thumb_url = _best_thumbnail_url(item.get("thumbnails") or item.get("thumbnail"), prefer_square=True) or ""
                if "googleusercontent.com" in thumb_url.lower() or "ggpht.com" in thumb_url.lower():
                    score += 50
                elif "ytimg.com" in thumb_url.lower():
                    score -= 40

                if norm_title:
                    if cand_title_n == norm_title:
                        score += 100
                    elif norm_title in cand_title_n or cand_title_n in norm_title:
                        score += 55
                    else:
                        score -= 70

                if norm_artist:
                    if norm_artist in cand_artist_n or cand_artist_n in norm_artist:
                        score += 65
                    else:
                        score -= 45

                if score > best_score and score >= 80:
                    alb_info = item.get("album")
                    alb_name = str(alb_info.get("name") or "").strip() if isinstance(alb_info, dict) else str(alb_info or "").strip()
                    alb_bid = str(alb_info.get("id") or "").strip() if isinstance(alb_info, dict) else ""
                    dur_sec = item.get("duration_seconds")
                    if not isinstance(dur_sec, int) or dur_sec <= 0:
                        dur_sec = _parse_duration_seconds(item.get("duration"))
                    best_score = score
                    best_match = {
                        "videoId": vid,
                        "title": cand_title or clean_title,
                        "artist": cand_artist or clean_artist,
                        "albumName": alb_name,
                        "albumBrowseId": alb_bid,
                        "thumbnailUrl": thumb_url,
                        "durationSec": int(dur_sec or 0),
                    }
        except Exception:
            best_match = None

        with self._meta_cache_lock:
            if len(self._song_match_cache) > 256:
                self._song_match_cache.clear()
            self._song_match_cache[cache_key] = (now, best_match)
        return best_match

    def _resolve_seed_video_id(self, video_id: str | None, title: str, artist: str) -> str | None:
        if video_id and _VIDEO_ID_RE.fullmatch(video_id.strip()):
            return video_id.strip()
        q = f"{artist} {title}".strip()
        if not q:
            return None
        if self._has_ytmusicapi and self._ytmusic_cls is not None:
            try:
                tracks = self._search_ytmusic(q, 1)
                if tracks:
                    return tracks[0].video_id
            except Exception:
                pass
        return None

    def get_lyrics(
        self,
        video_id: str | None = None,
        title: str = "",
        artist: str = "",
    ) -> dict[str, Any]:
        vid = self._resolve_seed_video_id(video_id, title, artist)
        if not vid:
            return {
                "available": False,
                "videoId": None,
                "hasTimestamps": False,
                "lines": [],
                "lyrics": "",
                "source": "",
                "message": "No se pudo identificar la pista para consultar la letra.",
            }

        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._lyrics_cache.get(vid)
            if cached and (now - cached[0]) < self.LYRICS_TTL_SEC:
                return cached[1]

        payload: dict[str, Any] = {
            "available": False,
            "videoId": vid,
            "hasTimestamps": False,
            "lines": [],
            "lyrics": "",
            "source": "",
            "message": "Esta pista no tiene letra disponible en YouTube Music.",
        }

        def _fetch_lyrics_for_vid(target_vid: str, ytm_client: Any) -> tuple[bool, dict[str, Any] | None]:
            try:
                watch = ytm_client.get_watch_playlist(videoId=target_vid, limit=5) or {}
                lyrics_id = watch.get("lyrics")
                if not lyrics_id:
                    return False, None
                timed_res: Any = None
                try:
                    timed_res = ytm_client.get_lyrics(lyrics_id, timestamps=True)
                except Exception:
                    timed_res = None

                if isinstance(timed_res, dict) and timed_res.get("hasTimestamps") and timed_res.get("lyrics"):
                    lines: list[dict[str, Any]] = []
                    for entry in timed_res["lyrics"]:
                        text_line = str(getattr(entry, "text", None) or (entry.get("text") if isinstance(entry, dict) else "") or "")
                        raw_start = getattr(entry, "start_time", None)
                        if raw_start is None and isinstance(entry, dict):
                            raw_start = entry.get("start_time")
                        raw_end = getattr(entry, "end_time", None)
                        if raw_end is None and isinstance(entry, dict):
                            raw_end = entry.get("end_time")
                        start_ms = max(0, int(raw_start or 0))
                        end_ms = max(start_ms, int(raw_end or start_ms))
                        lines.append({
                            "text": text_line,
                            "startMs": start_ms,
                            "endMs": end_ms,
                        })
                    lines.sort(key=lambda it: it["startMs"])
                    lyrics_text = "\n".join(item["text"] for item in lines).strip()
                    if lines:
                        return True, {
                            "available": True,
                            "videoId": target_vid,
                            "hasTimestamps": True,
                            "lines": lines,
                            "lyrics": lyrics_text,
                            "source": str(timed_res.get("source") or "YouTube Music"),
                            "message": "",
                        }

                lyr = ytm_client.get_lyrics(lyrics_id, timestamps=False) or {}
                raw_lyrics = lyr.get("lyrics")
                if isinstance(raw_lyrics, list):
                    text = "\n".join(str(getattr(x, "text", x)) for x in raw_lyrics).strip()
                else:
                    text = str(raw_lyrics or "").strip()
                if text:
                    return False, {
                        "available": True,
                        "videoId": target_vid,
                        "hasTimestamps": False,
                        "lines": [],
                        "lyrics": text,
                        "source": str(lyr.get("source") or "YouTube Music"),
                        "message": "",
                    }
            except Exception as exc:
                return False, {
                    "available": False,
                    "videoId": target_vid,
                    "hasTimestamps": False,
                    "lines": [],
                    "lyrics": "",
                    "source": "",
                    "message": f"No se pudo cargar la letra ({exc}).",
                }
            return False, None

        if self._has_ytmusicapi and self._ytmusic_cls is not None:
            ytm = self._ytmusic_cls()
            has_timed, first_res = _fetch_lyrics_for_vid(vid, ytm)
            if has_timed and first_res:
                payload = first_res
            else:
                if first_res and first_res.get("available"):
                    payload = first_res
                elif first_res and first_res.get("message"):
                    payload["message"] = first_res["message"]
                # Temporarily disabled during playback to isolate freeze/latency
                if False and (title or artist):
                    official = self._resolve_official_song_match(title, artist)
                    off_vid = str((official or {}).get("videoId") or "").strip()
                    if off_vid and off_vid != vid:
                        off_timed, off_res = _fetch_lyrics_for_vid(off_vid, ytm)
                        if off_timed and off_res:
                            off_res["syncDurationSec"] = int((official or {}).get("durationSec") or 0)
                            payload = off_res
                        elif not payload.get("available") and off_res and off_res.get("available"):
                            payload = off_res

        with self._meta_cache_lock:
            if len(self._lyrics_cache) > 128:
                self._lyrics_cache.clear()
            self._lyrics_cache[vid] = (now, payload)
        return payload

    def get_related(
        self,
        video_id: str | None = None,
        title: str = "",
        artist: str = "",
        limit: int = 15,
    ) -> dict[str, Any]:
        vid = self._resolve_seed_video_id(video_id, title, artist)
        if not vid:
            return {"videoId": None, "tracks": []}

        bounded = max(1, min(int(limit), 25))
        cache_key = f"{vid}:{bounded}:v2"
        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._related_cache.get(cache_key)
            if cached and (now - cached[0]) < self.RELATED_TTL_SEC:
                return cached[1]

        seed_title = str(title or "").strip()
        seed_artist = str(artist or "").strip()
        pool: list[RemoteTrack] = []
        seen: set[str] = {vid}
        similar_artist_names: list[str] = []
        seen_sim_artists: set[str] = set()

        def _append_watch_item(item: dict[str, Any]) -> None:
            cand_id = str(item.get("videoId") or "").strip()
            if not cand_id or not _VIDEO_ID_RE.fullmatch(cand_id):
                return
            artists_list = item.get("artists") or []
            artist_names = [
                str(a.get("name", "") if isinstance(a, dict) else a).strip()
                for a in artists_list
                if (isinstance(a, dict) and a.get("name")) or (isinstance(a, str) and a.strip())
            ]
            cand_artist = ", ".join(artist_names) if artist_names else "Artista desconocido"
            album_raw = item.get("album")
            cand_album = str(album_raw.get("name") if isinstance(album_raw, dict) else (album_raw or "YouTube Music")).strip()
            dur = item.get("duration_seconds")
            if not isinstance(dur, int):
                dur = _parse_duration_seconds(item.get("length") or item.get("duration"))
            thumbs = item.get("thumbnail") or item.get("thumbnails") or []
            thumb_url = _best_thumbnail_url(thumbs)
            cand_title = str(item.get("title") or "Sin título").strip()

            nonlocal seed_title, seed_artist
            if cand_id == vid:
                if not seed_title and cand_title:
                    seed_title = cand_title
                if not seed_artist and cand_artist != "Artista desconocido":
                    seed_artist = cand_artist
                return
            if cand_id in seen:
                return
            seen.add(cand_id)
            pool.append(
                RemoteTrack(
                    id=f"yt-{cand_id}",
                    video_id=cand_id,
                    title=cand_title,
                    artist=cand_artist,
                    album=cand_album,
                    duration_sec=int(dur or 0),
                    thumbnail_url=thumb_url,
                    source="ytmusic",
                    is_explicit=bool(item.get("isExplicit")),
                )
            )

        if self._has_ytmusicapi and self._ytmusic_cls is not None:
            ytm = self._get_ytmusic()
            related_bid = ""
            try:
                watch = ytm.get_watch_playlist(videoId=vid, radio=True, limit=max(25, bounded * 2)) or {}
                related_bid = str(watch.get("related") or "").strip()
                for item in watch.get("tracks") or []:
                    if isinstance(item, dict):
                        _append_watch_item(item)
            except Exception:
                pass

            if related_bid:
                try:
                    sections = ytm.get_song_related(related_bid) or []
                    if isinstance(sections, list):
                        for sec in sections:
                            if not isinstance(sec, dict):
                                continue
                            contents = sec.get("contents") or []
                            if not isinstance(contents, list):
                                continue
                            sec_title_norm = _strip_accents_lower(str(sec.get("title") or ""))
                            for entry in contents:
                                if not isinstance(entry, dict):
                                    continue
                                if entry.get("videoId"):
                                    _append_watch_item(entry)
                                elif "artist" in sec_title_norm or "artista" in sec_title_norm or (
                                    entry.get("browseId", "").startswith("UC") and entry.get("title")
                                ):
                                    art_name = str(entry.get("title") or entry.get("name") or "").strip()
                                    art_key = _primary_artist_key(art_name)
                                    if art_name and art_key and art_key not in seen_sim_artists and art_key != _primary_artist_key(seed_artist):
                                        seen_sim_artists.add(art_key)
                                        similar_artist_names.append(art_name)
                except Exception:
                    pass

            preview_diverse = _diversify_related_tracks(_dedupe_tracks_prefer_explicit(pool), seed_title, seed_artist, bounded)
            distinct_artists = {_primary_artist_key(t.artist) for t in preview_diverse if t.artist}
            if len(preview_diverse) < bounded or len(distinct_artists) < 3:
                for sim_name in similar_artist_names[:3]:
                    try:
                        extra_songs, _ = self._search_ytmusic_ranked(sim_name, 5)
                        for tr in extra_songs:
                            if tr.video_id in seen:
                                continue
                            seen.add(tr.video_id)
                            pool.append(tr)
                    except Exception:
                        continue
                if seed_artist and len(pool) < bounded:
                    try:
                        own_songs, _ = self._search_ytmusic_ranked(seed_artist, 6)
                        for tr in own_songs:
                            if tr.video_id in seen:
                                continue
                            if _primary_artist_key(tr.artist) != _primary_artist_key(seed_artist):
                                continue
                            seen.add(tr.video_id)
                            pool.append(tr)
                    except Exception:
                        pass

        tracks = _diversify_related_tracks(_dedupe_tracks_prefer_explicit(pool), seed_title, seed_artist, bounded)
        result = {
            "videoId": vid,
            "tracks": [t.to_dict() for t in tracks],
        }
        with self._meta_cache_lock:
            if len(self._related_cache) > 128:
                self._related_cache.clear()
            self._related_cache[cache_key] = (now, result)
        return result

    def _resolve_single_artist(self, name: str) -> dict[str, Any]:
        cleaned = " ".join(str(name or "").split()).strip()
        if not cleaned:
            return {"name": "", "query": "", "browseId": None, "thumbnailUrl": None}

        cache_key = cleaned.lower()
        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._artist_cache.get(cache_key)
            if cached and (now - cached[0]) < self.ARTIST_TTL_SEC:
                return dict(cached[1])

        canonical_name = cleaned
        browse_id: str | None = None
        thumb_url: str | None = None
        subscribers: str = ""

        if self._has_ytmusicapi and self._ytmusic_cls is not None:
            try:
                ytm = self._get_ytmusic()
                artist_hits = ytm.search(cleaned, filter="artists", limit=1) or []
                if artist_hits:
                    item = artist_hits[0]
                    raw_name = str(item.get("artist") or item.get("name") or "").strip()
                    if raw_name:
                        canonical_name = raw_name
                    raw_bid = item.get("browseId")
                    if raw_bid:
                        browse_id = str(raw_bid).strip()
                    subscribers = str(item.get("subscribers") or "").strip()
                    thumb_url = _best_thumbnail_url(item.get("thumbnails") or item.get("thumbnail"))

                if not thumb_url:
                    song_hits = ytm.search(cleaned, filter="songs", limit=1) or []
                    if song_hits:
                        thumb_url = _best_thumbnail_url(song_hits[0].get("thumbnails") or song_hits[0].get("thumbnail"))
            except Exception:
                pass

        entry = {
            "name": canonical_name,
            "query": cleaned,
            "browseId": browse_id,
            "subscribers": subscribers,
            "thumbnailUrl": thumb_url,
        }
        if thumb_url:
            with self._meta_cache_lock:
                if len(self._artist_cache) > 128:
                    self._artist_cache.clear()
                self._artist_cache[cache_key] = (now, entry)
        return dict(entry)

    def _resolve_top_artist_match(self, query: str, resolved_query: str) -> dict[str, Any] | None:
        q_l = " ".join(query.lower().split()).strip()
        r_l = " ".join(resolved_query.lower().split()).strip()
        if len(q_l) < 2:
            return None
        lookup = resolved_query if len(r_l) >= len(q_l) else query
        meta = self._resolve_single_artist(lookup)
        art_name = str(meta.get("name") or "").strip()
        if not art_name or not meta.get("browseId"):
            return None
        art_l = art_name.lower()
        if art_l.startswith(q_l) or art_l.startswith(r_l) or q_l == art_l or r_l == art_l:
            return meta
        return None

    def get_artists_spotlight(self, names: list[str]) -> dict[str, Any]:
        cleaned_names: list[str] = []
        seen: set[str] = set()
        for raw in names:
            if not isinstance(raw, str):
                continue
            cleaned = " ".join(raw.split()).strip()
            if not cleaned or len(cleaned) > 80:
                continue
            lower = cleaned.lower()
            if lower in seen:
                continue
            seen.add(lower)
            cleaned_names.append(cleaned)
            if len(cleaned_names) >= 20:
                break

        if not cleaned_names:
            return {"artists": []}

        resolved: list[dict[str, Any]] = [
            {"name": n, "query": n, "browseId": None, "subscribers": "", "thumbnailUrl": None}
            for n in cleaned_names
        ]
        pool = ThreadPoolExecutor(max_workers=min(10, len(cleaned_names)))
        try:
            future_to_idx = {pool.submit(self._resolve_single_artist, n): idx for idx, n in enumerate(cleaned_names)}
            done, _ = wait(future_to_idx.keys(), timeout=12.0)
            any_fresh = False
            for fut in done:
                idx = future_to_idx[fut]
                try:
                    item = fut.result()
                    if item and item.get("name"):
                        resolved[idx] = item
                        if item.get("thumbnailUrl"):
                            any_fresh = True
                except Exception:
                    pass
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

        if any_fresh:
            self._save_disk_cache()
        return {"artists": [item for item in resolved if item.get("name")]}

    def _fill_missing_durations(
        self,
        tracks: list[RemoteTrack],
        ytm: Any,
        extra_map: dict[str, int] | None = None,
    ) -> list[RemoteTrack]:
        if not tracks:
            return []
        updated: list[RemoteTrack] = []
        missing_indices: list[int] = []

        for idx, tr in enumerate(tracks):
            dur = int(tr.duration_sec or 0)
            if dur <= 0 and extra_map:
                dur = int(extra_map.get(tr.video_id) or 0)
            if dur <= 0:
                with self._meta_cache_lock:
                    dur = int(self._duration_cache.get(tr.video_id) or 0)
            if dur > 0 and dur != tr.duration_sec:
                tr = replace(tr, duration_sec=dur)
                with self._meta_cache_lock:
                    if len(self._duration_cache) > 1024:
                        self._duration_cache.clear()
                    self._duration_cache[tr.video_id] = dur
            elif dur <= 0 and tr.video_id and len(missing_indices) < 8:
                missing_indices.append(idx)
            updated.append(tr)

        if missing_indices and ytm is not None:
            def _fetch_song_duration(vid: str) -> int:
                try:
                    info = ytm.get_song(vid) or {}
                    details = info.get("videoDetails") if isinstance(info, dict) else None
                    if isinstance(details, dict):
                        return _parse_duration_seconds(details.get("lengthSeconds"))
                except Exception:
                    return 0
                return 0

            pool = ThreadPoolExecutor(max_workers=min(5, len(missing_indices)))
            try:
                fut_map = {
                    pool.submit(_fetch_song_duration, updated[idx].video_id): idx
                    for idx in missing_indices
                }
                done, _ = wait(fut_map.keys(), timeout=4.5)
                for fut in done:
                    idx = fut_map[fut]
                    try:
                        resolved_dur = int(fut.result() or 0)
                        if resolved_dur > 0:
                            tr = updated[idx]
                            updated[idx] = replace(tr, duration_sec=resolved_dur)
                            with self._meta_cache_lock:
                                self._duration_cache[tr.video_id] = resolved_dur
                    except Exception:
                        pass
            finally:
                pool.shutdown(wait=False, cancel_futures=True)

        return updated

    def _fill_missing_song_metadata(
        self,
        tracks: list[RemoteTrack],
        extra_dur_map: dict[str, int] | None = None,
    ) -> list[RemoteTrack]:
        if not tracks:
            return []
        now = time.monotonic()
        updated: list[RemoteTrack] = []
        missing_indices: list[int] = []

        for idx, tr in enumerate(tracks):
            dur = int(tr.duration_sec or 0)
            views_str = str(tr.views or "").replace("\xa0", " ").strip()
            if dur <= 0 and extra_dur_map:
                dur = int(extra_dur_map.get(tr.video_id) or 0)
            if dur <= 0 or not views_str:
                with self._meta_cache_lock:
                    if dur <= 0:
                        dur = int(self._duration_cache.get(tr.video_id) or 0)
                    if not views_str:
                        cached_views = self._song_views_cache.get(tr.video_id)
                        if cached_views and (now - cached_views[0]) < self.SONG_VIEWS_TTL_SEC:
                            views_str = cached_views[1]
            if dur > 0 and dur != tr.duration_sec:
                tr = replace(tr, duration_sec=dur)
                with self._meta_cache_lock:
                    if len(self._duration_cache) > 1024:
                        self._duration_cache.clear()
                    self._duration_cache[tr.video_id] = dur
            if views_str and views_str != tr.views:
                tr = replace(tr, views=views_str)
            if (dur <= 0 or not views_str) and tr.video_id and len(missing_indices) < 18:
                missing_indices.append(idx)
            updated.append(tr)

        if missing_indices and self._has_ytmusicapi:
            def _fetch_song_meta(vid: str) -> tuple[int, str]:
                try:
                    ytm = self._get_ytmusic()
                    if ytm is None:
                        return 0, ""
                    info = ytm.get_song(vid) or {}
                    details = info.get("videoDetails") if isinstance(info, dict) else None
                    if not isinstance(details, dict):
                        return 0, ""
                    resolved_dur = _parse_duration_seconds(details.get("lengthSeconds"))
                    raw_vc = details.get("viewCount")
                    resolved_views = ""
                    if raw_vc is not None and str(raw_vc).strip() != "":
                        try:
                            vc_int = int(str(raw_vc).replace(",", "").strip())
                            if vc_int > 0:
                                resolved_views = str(vc_int)
                        except (TypeError, ValueError):
                            resolved_views = ""
                    return resolved_dur, resolved_views
                except Exception:
                    return 0, ""

            pool = ThreadPoolExecutor(max_workers=min(6, len(missing_indices)))
            try:
                fut_map = {
                    pool.submit(_fetch_song_meta, updated[idx].video_id): idx
                    for idx in missing_indices
                }
                done, _ = wait(fut_map.keys(), timeout=4.5)
                fetched_now = time.monotonic()
                for fut in done:
                    idx = fut_map[fut]
                    try:
                        resolved_dur, resolved_views = fut.result()
                        tr = updated[idx]
                        new_dur = resolved_dur if resolved_dur > 0 else tr.duration_sec
                        new_views = resolved_views if resolved_views else tr.views
                        if new_dur != tr.duration_sec or new_views != tr.views:
                            updated[idx] = replace(tr, duration_sec=new_dur, views=new_views)
                        with self._meta_cache_lock:
                            if resolved_dur > 0:
                                if len(self._duration_cache) > 2048:
                                    self._duration_cache.clear()
                                self._duration_cache[tr.video_id] = resolved_dur
                            if resolved_views:
                                if len(self._song_views_cache) > 2048:
                                    self._song_views_cache.clear()
                                self._song_views_cache[tr.video_id] = (fetched_now, resolved_views)
                    except Exception:
                        pass
            finally:
                pool.shutdown(wait=False, cancel_futures=True)

        return updated

    def _translate_bio_en_to_es(
        self,
        browse_id: str,
        artist_name: str,
        text: str,
        protected_titles: list[str] | None = None,
    ) -> str:
        raw = str(text or "").strip()
        if not raw or not _looks_like_english_bio(raw):
            return raw

        digest = hashlib.sha1(raw.encode("utf-8", errors="ignore")).hexdigest()[:12]
        cache_key = f"{browse_id or _normalize_for_match(artist_name)}:{digest}"
        with self._bio_cache_lock:
            if self._bio_cache is None:
                try:
                    if self._bio_cache_path.is_file():
                        loaded = json.loads(self._bio_cache_path.read_text(encoding="utf-8"))
                        self._bio_cache = loaded if isinstance(loaded, dict) else {}
                    else:
                        self._bio_cache = {}
                except Exception:
                    self._bio_cache = {}
            cached = self._bio_cache.get(cache_key)
            if cached:
                return str(cached)

        if requests is None:
            return raw

        # Protect artist name, quoted titles, and known album/song names from translation.
        tokens: list[tuple[str, str]] = []
        working = raw

        def _protect_term(term: str) -> None:
            nonlocal working
            clean = str(term or "").strip()
            if len(clean) < 2 or len(tokens) >= 24:
                return
            if any(clean.lower() == orig.lower() for _, orig in tokens):
                return
            pattern = re.compile(re.escape(clean))
            if not pattern.search(working):
                return
            marker = f"[[K{len(tokens)}]]"
            working = pattern.sub(lambda _m, mk=marker: mk, working)
            tokens.append((marker, clean))

        _protect_term(artist_name)
        for m in _QUOTED_TITLE_RE.finditer(raw):
            _protect_term(m.group(2))
        for title in protected_titles or []:
            if len(str(title or "").strip()) >= 3:
                _protect_term(title)

        try:
            resp = requests.get(
                "https://translate.googleapis.com/translate_a/single",
                params={"client": "gtx", "sl": "en", "tl": "es", "dt": "t", "q": working},
                timeout=3.5,
            )
            if resp.status_code != 200:
                return raw
            data = resp.json()
            if not isinstance(data, list) or not data or not isinstance(data[0], list):
                return raw
            translated = "".join(
                str(chunk[0]) for chunk in data[0] if isinstance(chunk, list) and chunk and chunk[0]
            ).strip()
            if not translated:
                return raw
            for marker, orig in tokens:
                # Allow minor whitespace injected around placeholders by translation engine.
                idx_num = marker[3:-2]
                translated = re.sub(
                    rf"\[\[\s*K\s*{re.escape(idx_num)}\s*\]\]",
                    lambda _m, o=orig: o,
                    translated,
                    flags=re.IGNORECASE,
                )
        except Exception:
            return raw

        with self._bio_cache_lock:
            if self._bio_cache is None:
                self._bio_cache = {}
            if len(self._bio_cache) > 256:
                self._bio_cache.clear()
            self._bio_cache[cache_key] = translated
            try:
                self._bio_cache_path.parent.mkdir(parents=True, exist_ok=True)
                tmp = self._bio_cache_path.with_suffix(".json.tmp")
                tmp.write_text(json.dumps(self._bio_cache, ensure_ascii=False), encoding="utf-8")
                tmp.replace(self._bio_cache_path)
            except Exception:
                pass
        return translated

    def get_artist_profile(self, browse_id: str = "", name: str = "") -> dict[str, Any]:
        bid = str(browse_id or "").strip()
        artist_name = " ".join(str(name or "").split()).strip()
        if not bid and not artist_name:
            raise ValueError("Se requiere 'browseId' o 'name' para abrir el perfil de artista.")

        cache_key = f"{bid}:{artist_name.lower()}"
        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._artist_profile_cache.get(cache_key)
            if cached and (now - cached[0]) < self.PROFILE_TTL_SEC:
                return cached[1]

        if not self._has_ytmusicapi or self._ytmusic_cls is None:
            raise RuntimeError("ytmusicapi no está disponible en el entorno.")

        ytm_en = self._ytmusic_cls()
        try:
            ytm_es = self._ytmusic_cls(language="es")
        except Exception:
            ytm_es = ytm_en

        square_thumb: str | None = None
        if artist_name:
            spot = self._resolve_single_artist(artist_name)
            square_thumb = spot.get("thumbnailUrl")
            if not bid and spot.get("browseId"):
                bid = str(spot["browseId"])

        if not bid:
            hits = ytm_es.search(artist_name, filter="artists", limit=1) or []
            if not hits or not hits[0].get("browseId"):
                raise RuntimeError(f"No se encontró perfil para '{artist_name}'.")
            bid = str(hits[0]["browseId"])
            if not square_thumb:
                square_thumb = _best_thumbnail_url(hits[0].get("thumbnails"))

        try:
            art = ytm_es.get_artist(bid) or {}
        except Exception:
            art = ytm_en.get_artist(bid) or {}
        canonical_name = str(art.get("name") or artist_name or "Artista").strip()
        if not square_thumb:
            spot = self._resolve_single_artist(canonical_name)
            square_thumb = spot.get("thumbnailUrl")

        banner_thumb = _best_panoramic_thumbnail_url(art.get("thumbnails")) or _best_thumbnail_url(art.get("thumbnails"))

        def _track_belongs_to_artist(raw_item: dict[str, Any], allow_missing: bool = False) -> bool:
            target_norm = _normalize_for_match(canonical_name)
            artists_list = raw_item.get("artists")
            if isinstance(artists_list, list) and artists_list:
                ids: list[str] = []
                names: list[str] = []
                non_empty_count = 0
                for a_entry in artists_list:
                    if isinstance(a_entry, dict):
                        aid = str(a_entry.get("id") or "").strip()
                        aname = _normalize_for_match(str(a_entry.get("name") or ""))
                        if aid or aname:
                            non_empty_count += 1
                        if aid:
                            ids.append(aid)
                        if aname:
                            names.append(aname)
                    elif isinstance(a_entry, str):
                        aname = _normalize_for_match(a_entry)
                        if aname:
                            non_empty_count += 1
                            names.append(aname)
                if bid and ids:
                    if bid in ids:
                        return True
                    if len(ids) == non_empty_count:
                        return False
                if target_norm and names:
                    return any(n == target_norm for n in names)
                return allow_missing

            raw_artist_str = str(raw_item.get("artist") or "").strip()
            if raw_artist_str:
                if not target_norm:
                    return False
                parts = re.split(r"\s*(?:,|&|;|\bfeat\.?|\bft\.?|\bfeaturing\b|\s+[x×]\s+)\s*", raw_artist_str, flags=re.IGNORECASE)
                return any(_normalize_for_match(p) == target_norm for p in parts if p.strip())
            return allow_missing

        albums: list[dict[str, Any]] = []
        seen_albums: set[str] = set()
        for sec_key, sec_label in (("albums", "Album"), ("singles", "Single")):
            sec_results = (art.get(sec_key) or {}).get("results") or []
            for alb in sec_results:
                alb_bid = str(alb.get("browseId") or "").strip()
                if not alb_bid or alb_bid in seen_albums:
                    continue
                seen_albums.add(alb_bid)
                raw_type = str(alb.get("type") or "").strip().lower()
                if "ep" in raw_type:
                    norm_type = "EP"
                elif "single" in raw_type or "sencillo" in raw_type:
                    norm_type = "Single"
                elif "album" in raw_type or "álbum" in raw_type:
                    norm_type = "Album"
                else:
                    norm_type = sec_label
                alb_thumb = _best_thumbnail_url(alb.get("thumbnails"))
                albums.append(
                    {
                        "title": str(alb.get("title") or "Álbum").strip(),
                        "browseId": alb_bid,
                        "year": str(alb.get("year") or "").strip(),
                        "type": norm_type,
                        "artist": canonical_name,
                        "thumbnailUrl": alb_thumb or square_thumb or banner_thumb,
                    }
                )
                if len(albums) >= 12:
                    break
            if len(albums) >= 12:
                break

        songs: list[RemoteTrack] = []
        seen_vids: set[str] = set()
        extra_dur_map: dict[str, int] = {}
        raw_songs = (art.get("songs") or {}).get("results") or []
        for item in raw_songs:
            if not isinstance(item, dict) or not _track_belongs_to_artist(item, allow_missing=True):
                continue
            mapped = self._map_ytmusic_song_item(item)
            if mapped is None:
                continue
            tr = mapped[0]
            if tr.video_id in seen_vids:
                continue
            seen_vids.add(tr.video_id)
            songs.append(tr)

        # Pull additional songs from the artist's full songs playlist (up to 30 total)
        songs_bid = str((art.get("songs") or {}).get("browseId") or "").strip()
        if songs_bid.startswith("VL"):
            songs_bid = songs_bid[2:]
        if songs_bid and len(songs) < 30:
            try:
                pl = ytm_es.get_playlist(songs_bid, limit=30) or {}
                for p_item in pl.get("tracks") or []:
                    if not isinstance(p_item, dict):
                        continue
                    p_vid = str(p_item.get("videoId") or "").strip()
                    if not p_vid:
                        continue
                    p_dur = p_item.get("duration_seconds")
                    if not isinstance(p_dur, int):
                        p_dur = _parse_duration_seconds(p_dur if p_dur is not None else p_item.get("duration"))
                    if p_dur > 0:
                        extra_dur_map[p_vid] = p_dur
                    if p_vid in seen_vids or not _track_belongs_to_artist(p_item, allow_missing=False):
                        continue
                    mapped = self._map_ytmusic_song_item(p_item)
                    if mapped is None:
                        continue
                    tr = mapped[0]
                    if not tr.duration_sec and p_dur > 0:
                        tr = replace(tr, duration_sec=p_dur)
                    seen_vids.add(tr.video_id)
                    songs.append(tr)
                    if len(songs) >= 30:
                        break
            except Exception:
                pass

        # Complete sparse artist profiles strictly from their own official discography (browseId releases)
        if len(songs) < 15 and albums:
            for alb_meta in albums[:6]:
                if len(songs) >= 30:
                    break
                alb_bid = str(alb_meta.get("browseId") or "").strip()
                if not alb_bid:
                    continue
                try:
                    alb_data = ytm_es.get_album(alb_bid) or {}
                    alb_title = str(alb_data.get("title") or alb_meta.get("title") or "").strip()
                    alb_thumb = _best_thumbnail_url(alb_data.get("thumbnails")) or alb_meta.get("thumbnailUrl")
                    for t_item in alb_data.get("tracks") or []:
                        if not isinstance(t_item, dict):
                            continue
                        t_vid = str(t_item.get("videoId") or "").strip()
                        if not t_vid or t_vid in seen_vids:
                            continue
                        if not _track_belongs_to_artist(t_item, allow_missing=True):
                            continue
                        mapped = self._map_ytmusic_song_item(t_item)
                        if mapped is None:
                            continue
                        tr = mapped[0]
                        if tr.artist == "Artista desconocido":
                            tr = replace(tr, artist=canonical_name)
                        if not tr.album and alb_title:
                            tr = replace(tr, album=alb_title)
                        if not tr.thumbnail_url and alb_thumb:
                            tr = replace(tr, thumbnail_url=alb_thumb)
                        seen_vids.add(t_vid)
                        songs.append(tr)
                        if len(songs) >= 30:
                            break
                except Exception:
                    continue

        # Single English song search enriches per-track `views` ONLY for verified tracks (never injects unrelated songs)
        views_by_vid: dict[str, str] = {}
        views_by_title: dict[str, str] = {}
        try:
            en_hits = ytm_en.search(canonical_name, filter="songs", limit=30) or []
            for h in en_hits:
                if not isinstance(h, dict) or not _track_belongs_to_artist(h, allow_missing=False):
                    continue
                v_str = str(h.get("views") or "").replace("\xa0", " ").strip()
                if not v_str:
                    continue
                h_vid = str(h.get("videoId") or "").strip()
                if h_vid and h_vid not in views_by_vid:
                    views_by_vid[h_vid] = v_str
                    with self._meta_cache_lock:
                        if len(self._song_views_cache) > 2048:
                            self._song_views_cache.clear()
                        self._song_views_cache[h_vid] = (now, v_str)
                h_title = _normalize_for_match(str(h.get("title") or ""))
                if h_title and h_title not in views_by_title:
                    views_by_title[h_title] = v_str
        except Exception:
            pass

        songs = _dedupe_tracks_prefer_explicit(songs)[:30]
        if views_by_vid or views_by_title:
            enriched_songs: list[RemoteTrack] = []
            for tr in songs:
                if tr.views:
                    enriched_songs.append(tr)
                    continue
                matched_views = views_by_vid.get(tr.video_id) or views_by_title.get(_normalize_for_match(tr.title)) or ""
                enriched_songs.append(replace(tr, views=matched_views) if matched_views else tr)
            songs = enriched_songs

        if any((s.duration_sec or 0) <= 0 or not str(s.views or "").strip() for s in songs):
            songs = self._fill_missing_song_metadata(songs, extra_dur_map)

        raw_desc = str(art.get("description") or "").strip()
        protected_titles = [a["title"] for a in albums[:12] if a.get("title")] + [
            s.title for s in songs[:12] if s.title
        ]
        desc = self._translate_bio_en_to_es(bid, canonical_name, raw_desc, protected_titles)

        subs_clean = _clean_metric_number(art.get("subscribers"), _SUBS_SUFFIX_RE)
        raw_monthly = art.get("monthlyListeners") or art.get("monthlyAudience") or ""
        monthly_clean = _clean_metric_number(raw_monthly, _MONTHLY_SUFFIX_RE)
        total_views_clean = str(art.get("views") or "").replace("\xa0", " ").strip()

        payload = {
            "artist": {
                "name": canonical_name,
                "browseId": bid,
                "subscribers": subs_clean,
                "monthlyListeners": monthly_clean,
                "totalViews": total_views_clean,
                "description": desc,
                "thumbnailUrl": square_thumb or banner_thumb,
                "bannerUrl": banner_thumb or square_thumb,
            },
            "songs": [s.to_dict() for s in songs],
            "albums": albums,
        }
        with self._meta_cache_lock:
            if len(self._artist_profile_cache) > 64:
                self._artist_profile_cache.clear()
            self._artist_profile_cache[cache_key] = (now, payload)
        return payload

    def get_album_tracks(self, browse_id: str) -> dict[str, Any]:
        bid = str(browse_id or "").strip()
        if not bid:
            raise ValueError("Falta el identificador 'browseId' del álbum.")

        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._album_cache.get(bid)
            if cached and (now - cached[0]) < self.ALBUM_TTL_SEC:
                return cached[1]

        if not self._has_ytmusicapi or self._ytmusic_cls is None:
            raise RuntimeError("ytmusicapi no está disponible en el entorno.")

        ytm = self._ytmusic_cls()
        alb = ytm.get_album(bid) or {}
        alb_title = str(alb.get("title") or "Álbum").strip()
        alb_year = str(alb.get("year") or "").strip()
        alb_artists = alb.get("artists") or []
        alb_artist = ", ".join(str(a.get("name") or "").strip() for a in alb_artists if a.get("name")) or "Artista"
        alb_artist_browse_id = ""
        if isinstance(alb_artists, list) and alb_artists and isinstance(alb_artists[0], dict):
            raw_aid = alb_artists[0].get("id")
            if raw_aid:
                alb_artist_browse_id = str(raw_aid).strip()
        alb_thumb = _best_thumbnail_url(alb.get("thumbnails"))

        tracks: list[RemoteTrack] = []
        for item in alb.get("tracks") or []:
            mapped = self._map_ytmusic_song_item(item)
            if mapped is None:
                continue
            tr = mapped[0]
            tracks.append(
                RemoteTrack(
                    id=tr.id,
                    video_id=tr.video_id,
                    title=tr.title,
                    artist=tr.artist if tr.artist != "Artista desconocido" else alb_artist,
                    album=alb_title,
                    duration_sec=tr.duration_sec,
                    thumbnail_url=tr.thumbnail_url or alb_thumb,
                    source="ytmusic",
                    is_explicit=tr.is_explicit,
                )
            )

        tracks = _dedupe_tracks_prefer_explicit(tracks)
        if any((t.duration_sec or 0) <= 0 for t in tracks):
            tracks = self._fill_missing_durations(tracks, ytm)
        payload = {
            "browseId": bid,
            "title": alb_title,
            "artist": alb_artist,
            "artistBrowseId": alb_artist_browse_id,
            "year": alb_year,
            "trackCount": len(tracks),
            "thumbnailUrl": alb_thumb,
            "tracks": [t.to_dict() for t in tracks],
        }
        with self._meta_cache_lock:
            if len(self._album_cache) > 64:
                self._album_cache.clear()
            self._album_cache[bid] = (now, payload)
        return payload

    def _resolve_single_recommendation(self, spec: dict[str, Any]) -> dict[str, Any]:
        rec_id = str(spec.get("id") or "").strip()
        title = str(spec.get("title") or "").strip()
        subtitle = str(spec.get("subtitle") or "").strip()
        query = str(spec.get("query") or title).strip()
        if not title:
            return {"id": rec_id, "title": "", "subtitle": subtitle, "query": query, "playlistId": "", "thumbnailUrl": None}

        cache_key = f"{rec_id}:{query.lower()}"
        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._recommendations_cache.get(cache_key)
            if cached and (now - cached[0]) < self.RECOMMENDATIONS_TTL_SEC:
                return dict(cached[1])

        playlist_id = ""
        thumb_url: str | None = None

        if self._has_ytmusicapi and self._ytmusic_cls is not None:
            try:
                ytm = self._get_ytmusic()
                featured = ytm.search(query, filter="featured_playlists", limit=1) or []
                if featured:
                    item = featured[0]
                    raw_bid = str(item.get("browseId") or "").strip()
                    playlist_id = raw_bid[2:] if raw_bid.startswith("VL") else raw_bid
                    thumb_url = _best_thumbnail_url(item.get("thumbnails") or item.get("thumbnail"))

                if not thumb_url:
                    comm = ytm.search(query, filter="community_playlists", limit=1) or []
                    if comm:
                        item = comm[0]
                        raw_bid = str(item.get("browseId") or item.get("playlistId") or "").strip()
                        if not playlist_id and raw_bid:
                            playlist_id = raw_bid[2:] if raw_bid.startswith("VL") else raw_bid
                        thumb_url = _best_thumbnail_url(item.get("thumbnails") or item.get("thumbnail"))

                if not thumb_url:
                    albums = ytm.search(query, filter="albums", limit=1) or []
                    if albums:
                        thumb_url = _best_thumbnail_url(albums[0].get("thumbnails"))

                if not thumb_url:
                    songs = ytm.search(query, filter="songs", limit=1) or []
                    if songs:
                        thumb_url = _best_thumbnail_url(songs[0].get("thumbnails"))
            except Exception:
                pass

        entry = {
            "id": rec_id or query.lower().replace(" ", "-"),
            "title": title,
            "subtitle": subtitle,
            "query": query,
            "playlistId": playlist_id,
            "thumbnailUrl": thumb_url,
        }
        if thumb_url:
            with self._meta_cache_lock:
                if len(self._recommendations_cache) > 64:
                    self._recommendations_cache.clear()
                self._recommendations_cache[cache_key] = (now, entry)
        return dict(entry)

    def get_thematic_recommendations(self, items: list[dict[str, Any]]) -> dict[str, Any]:
        specs = [item for item in items if isinstance(item, dict) and str(item.get("title") or "").strip()][:12]
        if not specs:
            return {"recommendations": []}
        resolved: list[dict[str, Any]] = [
            {
                "id": str(spec.get("id") or "").strip(),
                "title": str(spec.get("title") or "").strip(),
                "subtitle": str(spec.get("subtitle") or "").strip(),
                "query": str(spec.get("query") or spec.get("title") or "").strip(),
                "playlistId": "",
                "thumbnailUrl": None,
            }
            for spec in specs
        ]
        pool = ThreadPoolExecutor(max_workers=min(12, len(specs)))
        try:
            future_to_idx = {pool.submit(self._resolve_single_recommendation, spec): idx for idx, spec in enumerate(specs)}
            done, _ = wait(future_to_idx.keys(), timeout=14.0)
            any_fresh = False
            for fut in done:
                idx = future_to_idx[fut]
                try:
                    item = fut.result()
                    if item and item.get("title"):
                        resolved[idx] = item
                        if item.get("thumbnailUrl"):
                            any_fresh = True
                except Exception:
                    pass
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

        if any_fresh:
            self._save_disk_cache()
        return {"recommendations": [r for r in resolved if r.get("title")]}

    def get_playlist_tracks(self, playlist_id: str = "", query: str = "", limit: int = 25) -> dict[str, Any]:
        bounded = max(1, min(int(limit), 40))
        pid = str(playlist_id or "").strip()
        if pid.startswith("VL"):
            pid = pid[2:]

        tracks: list[RemoteTrack] = []
        if pid and self._has_ytmusicapi and self._ytmusic_cls is not None:
            try:
                ytm = self._get_ytmusic()
                pl = ytm.get_playlist(pid, limit=bounded) or {}
                for item in pl.get("tracks") or []:
                    mapped = self._map_ytmusic_song_item(item)
                    if mapped is not None:
                        tracks.append(mapped[0])
                    if len(tracks) >= bounded:
                        break
            except Exception:
                tracks = []

        if not tracks and query.strip():
            search_res = self.search(query.strip(), limit=bounded)
            return {"playlistId": pid, "tracks": search_res.get("results") or []}

        tracks = _dedupe_tracks_prefer_explicit(tracks)
        return {"playlistId": pid, "tracks": [t.to_dict() for t in tracks]}

    def get_mood_playlists(self, params: str, title: str = "", limit: int = 12) -> dict[str, Any]:
        cleaned_params = str(params or "").strip()
        cleaned_title = " ".join(str(title or "").split()).strip()
        if not cleaned_params and not cleaned_title:
            return {"params": "", "playlists": []}
        bounded = max(1, min(int(limit), 24))
        cache_key = f"{cleaned_params}:{cleaned_title.lower()}:{bounded}"
        now = time.monotonic()
        with self._meta_cache_lock:
            cached = self._mood_playlists_cache.get(cache_key)
            if cached and (now - cached[0]) < self.EXPLORE_TTL_SEC:
                return cached[1]

        playlists: list[dict[str, Any]] = []
        if self._has_ytmusicapi and self._ytmusic_cls is not None:
            ytm = self._get_ytmusic()
            if cleaned_params:
                try:
                    raw_items = ytm.get_mood_playlists(cleaned_params) or []
                    for item in raw_items:
                        if not isinstance(item, dict):
                            continue
                        pid = str(item.get("playlistId") or "").strip()
                        pl_title = str(item.get("title") or "").strip()
                        if not pid or not pl_title:
                            continue
                        playlists.append(
                            {
                                "playlistId": pid[2:] if pid.startswith("VL") else pid,
                                "title": pl_title,
                                "description": str(item.get("description") or "").strip(),
                                "thumbnailUrl": _best_thumbnail_url(item.get("thumbnails") or item.get("thumbnail")),
                            }
                        )
                        if len(playlists) >= bounded:
                            break
                except Exception:
                    playlists = []

            if not playlists and cleaned_title:
                for search_filter in ("featured_playlists", "community_playlists"):
                    try:
                        found = ytm.search(cleaned_title, filter=search_filter, limit=bounded) or []
                        for item in found:
                            if not isinstance(item, dict):
                                continue
                            raw_bid = str(item.get("playlistId") or item.get("browseId") or "").strip()
                            pl_title = str(item.get("title") or "").strip()
                            if not raw_bid or not pl_title:
                                continue
                            playlists.append(
                                {
                                    "playlistId": raw_bid[2:] if raw_bid.startswith("VL") else raw_bid,
                                    "title": pl_title,
                                    "description": str(item.get("author") or cleaned_title).strip(),
                                    "thumbnailUrl": _best_thumbnail_url(item.get("thumbnails") or item.get("thumbnail")),
                                }
                            )
                            if len(playlists) >= bounded:
                                break
                        if playlists:
                            break
                    except Exception:
                        continue

        payload = {"params": cleaned_params, "playlists": playlists}
        if playlists:
            with self._meta_cache_lock:
                if len(self._mood_playlists_cache) > 64:
                    self._mood_playlists_cache.clear()
                self._mood_playlists_cache[cache_key] = (now, payload)
        return payload

    def _resolve_explore_category_cover(self, item: dict[str, Any]) -> dict[str, Any]:
        title = str(item.get("title") or "").strip()
        params = str(item.get("params") or "").strip()
        search_term = str(item.get("searchQuery") or title).strip()
        cover_pool: list[str] = []
        seen_urls: set[str] = set()

        def _push_cover(raw_url: Any) -> None:
            norm = _upgrade_thumbnail_url(raw_url)
            if norm and norm not in seen_urls and len(cover_pool) < 10:
                seen_urls.add(norm)
                cover_pool.append(norm)

        raw_existing_list = item.get("thumbnailUrls")
        if isinstance(raw_existing_list, list):
            for u in raw_existing_list:
                _push_cover(u)
        _push_cover(item.get("thumbnailUrl"))

        if len(cover_pool) < 6 and self._has_ytmusicapi and self._ytmusic_cls is not None:
            ytm = self._get_ytmusic()
            if search_term:
                for search_filter in ("albums", "songs"):
                    if len(cover_pool) >= 6:
                        break
                    try:
                        found = ytm.search(search_term, filter=search_filter, limit=8) or []
                        for row in found:
                            if isinstance(row, dict):
                                _push_cover(_best_thumbnail_url(row.get("thumbnails") or row.get("thumbnail")))
                                if len(cover_pool) >= 10:
                                    break
                    except Exception:
                        continue
            if len(cover_pool) < 4:
                try:
                    res = self.get_mood_playlists(params, title=search_term, limit=8)
                    for pl in res.get("playlists") or []:
                        if isinstance(pl, dict):
                            _push_cover(pl.get("thumbnailUrl"))
                            if len(cover_pool) >= 10:
                                break
                except Exception:
                    pass
        return {
            "title": title,
            "params": params,
            "searchQuery": search_term,
            "thumbnailUrl": cover_pool[0] if cover_pool else None,
            "thumbnailUrls": cover_pool,
        }

    @staticmethod
    def _clean_trending_title(raw_title: str, artist_name: str = "") -> str:
        title = str(raw_title or "").strip()
        if not title:
            return ""
        # Strip trailing official video/audio tags
        title = re.sub(
            r"\s*[\(\[]\s*(?:official(?:\s+(?:music\s+)?video|\s+audio|\s+visualizer|\s+lyric\s+video)?|video\s+oficial|audio\s+oficial|lyric\s+video|music\s+video|visualizer)\s*[\)\]]\s*$",
            "",
            title,
            flags=re.IGNORECASE,
        ).strip()
        if artist_name:
            prefix_re = re.compile(rf"^\s*{re.escape(artist_name)}\s*[-–—:]\s*", re.IGNORECASE)
            title = prefix_re.sub("", title).strip()
        return title

    def get_explore_discovery(self, force: bool = False) -> dict[str, Any]:
        now = time.monotonic()
        now_dt = datetime.now()
        today_str = now_dt.strftime("%Y-%m-%d")
        now_wall = time.time()
        current_year = now_dt.year
        if not force:
            with self._meta_cache_lock:
                if (
                    self._explore_cache
                    and (now - self._explore_cache[0]) < self.EXPLORE_TTL_SEC
                    and self._explore_cache[1].get("version") == 12
                    and self._explore_cache[1].get("cacheDate") == today_str
                ):
                    return self._explore_cache[1]

        # Single-flight lock so concurrent /remote/explore requests coalesce into one fetch
        with self._explore_fetch_lock:
            now = time.monotonic()
            now_dt = datetime.now()
            today_str = now_dt.strftime("%Y-%m-%d")
            now_wall = time.time()
            current_year = now_dt.year
            if not force:
                with self._meta_cache_lock:
                    if (
                        self._explore_cache
                        and (now - self._explore_cache[0]) < self.EXPLORE_TTL_SEC
                        and self._explore_cache[1].get("version") == 12
                        and self._explore_cache[1].get("cacheDate") == today_str
                    ):
                        return self._explore_cache[1]

            moods_pool: list[tuple[int, dict[str, Any]]] = []
            genres_pool: list[tuple[int, dict[str, Any]]] = []
            new_releases: list[dict[str, Any]] = []
            trending_releases: list[dict[str, Any]] = []
            global_top_artists: list[dict[str, Any]] = []
            local_charts_es: dict[str, Any] = {
                "market": "ES",
                "updatedAt": today_str,
                "artists": [],
                "trendingTracks": [],
            }
            loaded_markets: list[str] = []
            seen_titles: set[str] = set()
            chart_markets: tuple[str, ...] = ("US", "ES", "KR", "GB")

            if self._has_ytmusicapi and self._ytmusic_cls is not None:
                ytm_cls = self._ytmusic_cls

                def _fetch_moods() -> dict[str, Any]:
                    try:
                        return ytm_cls().get_mood_categories() or {}
                    except Exception:
                        return {}

                def _fetch_explore() -> dict[str, Any]:
                    try:
                        return ytm_cls().get_explore() or {}
                    except Exception:
                        return {}

                def _fetch_market_chart(market_code: str) -> tuple[str, list[dict[str, Any]], str, list[dict[str, Any]]]:
                    try:
                        ch = ytm_cls().get_charts(country=market_code) or {}
                        raw_artists = ch.get("artists")
                        if isinstance(raw_artists, dict):
                            raw_artists = raw_artists.get("items") or []
                        out: list[dict[str, Any]] = []
                        if isinstance(raw_artists, list):
                            artist_limit = 30 if market_code == "ES" else 10
                            for rank_idx, art in enumerate(raw_artists[:artist_limit]):
                                if not isinstance(art, dict):
                                    continue
                                a_name = str(art.get("title") or art.get("name") or "").strip()
                                a_bid = str(art.get("browseId") or "").strip()
                                if not a_name:
                                    continue
                                subs_str = str(art.get("subscribers") or "").strip()
                                out.append(
                                    {
                                        "name": a_name,
                                        "browseId": a_bid,
                                        "thumbnailUrl": _best_thumbnail_url(art.get("thumbnails")),
                                        "subscribers": subs_str,
                                        "subscribersCount": self._parse_play_count(subs_str),
                                        "trend": str(art.get("trend") or "neutral").strip().lower(),
                                        "rank": rank_idx + 1,
                                        "market": market_code,
                                    }
                                )
                        es_songs: list[dict[str, Any]] = []
                        if market_code == "ES":
                            raw_songs = ch.get("songs")
                            if isinstance(raw_songs, dict):
                                raw_songs = raw_songs.get("items") or []
                            if isinstance(raw_songs, list):
                                for sitem in raw_songs[:30]:
                                    if not isinstance(sitem, dict):
                                        continue
                                    s_title = str(sitem.get("title") or "").strip()
                                    if not s_title:
                                        continue
                                    s_artists = sitem.get("artists") or []
                                    s_art_name = ""
                                    s_art_bid = ""
                                    if isinstance(s_artists, list) and s_artists:
                                        first = s_artists[0]
                                        if isinstance(first, dict):
                                            s_art_name = str(first.get("name") or "").strip()
                                            s_art_bid = str(first.get("id") or "").strip()
                                        elif isinstance(first, str):
                                            s_art_name = first.strip()
                                    if not s_art_name:
                                        continue
                                    es_songs.append(
                                        {
                                            "videoId": str(sitem.get("videoId") or "").strip(),
                                            "title": self._clean_trending_title(s_title, s_art_name) or s_title,
                                            "artistName": s_art_name,
                                            "artistBrowseId": s_art_bid,
                                            "thumbnailUrl": _best_thumbnail_url(sitem.get("thumbnails")),
                                            "views": sitem.get("views"),
                                        }
                                    )
                        trending_pid = ""
                        raw_videos = ch.get("videos")
                        if isinstance(raw_videos, dict):
                            raw_videos = raw_videos.get("items") or []
                        if isinstance(raw_videos, list):
                            for vitem in raw_videos:
                                if not isinstance(vitem, dict):
                                    continue
                                vtitle = str(vitem.get("title") or "").lower()
                                pid = str(vitem.get("playlistId") or "").strip()
                                if pid and "trending" in vtitle:
                                    trending_pid = pid
                                    break
                        return market_code, out, trending_pid, es_songs
                    except Exception:
                        return market_code, [], "", []

                def _fetch_trending_playlist(market_code: str, playlist_id: str) -> tuple[str, list[dict[str, Any]]]:
                    if not playlist_id:
                        return market_code, []
                    try:
                        pl = ytm_cls().get_playlist(playlist_id, limit=15) or {}
                        tracks = pl.get("tracks") or []
                        return market_code, tracks if isinstance(tracks, list) else []
                    except Exception:
                        return market_code, []

                cats: dict[str, Any] = {}
                ex: dict[str, Any] = {}
                market_results: dict[str, list[dict[str, Any]]] = {}
                market_trending_pids: dict[str, str] = {}
                es_top_songs: list[dict[str, Any]] = []

                top_pool = ThreadPoolExecutor(max_workers=6)
                try:
                    fut_cats = top_pool.submit(_fetch_moods)
                    fut_ex = top_pool.submit(_fetch_explore)
                    market_futs = {
                        top_pool.submit(_fetch_market_chart, m): m for m in chart_markets
                    }
                    all_futs = [fut_cats, fut_ex, *market_futs.keys()]
                    done_top, _ = wait(all_futs, timeout=6.0)
                    if fut_cats in done_top:
                        try:
                            cats = fut_cats.result() or {}
                        except Exception:
                            cats = {}
                    if fut_ex in done_top:
                        try:
                            ex = fut_ex.result() or {}
                        except Exception:
                            ex = {}
                    for mf, mcode in market_futs.items():
                        if mf in done_top:
                            try:
                                code, items, t_pid, songs_list = mf.result()
                                if items:
                                    market_results[code] = items
                                if t_pid:
                                    market_trending_pids[code] = t_pid
                                if code == "ES" and songs_list:
                                    es_top_songs = songs_list
                            except Exception:
                                pass
                finally:
                    top_pool.shutdown(wait=False, cancel_futures=True)

                # Fetch per-market Trending 20 playlists in parallel for daily fresh singles
                trending_tracks_by_market: dict[str, list[dict[str, Any]]] = {}
                if market_trending_pids:
                    tr_pool = ThreadPoolExecutor(max_workers=min(4, len(market_trending_pids)))
                    try:
                        tr_futs = {
                            tr_pool.submit(_fetch_trending_playlist, m, pid): m
                            for m, pid in market_trending_pids.items()
                        }
                        done_tr, _ = wait(tr_futs.keys(), timeout=4.0)
                        for tf in done_tr:
                            try:
                                mcode, tr_items = tf.result()
                                if tr_items:
                                    trending_tracks_by_market[mcode] = tr_items
                            except Exception:
                                pass
                    finally:
                        tr_pool.shutdown(wait=False, cancel_futures=True)

                try:
                    for section_key, items in cats.items():
                        if not isinstance(items, list):
                            continue
                        is_mood = "mood" in str(section_key).lower()
                        priority_map = _EXPLORE_MOOD_PRIORITY if is_mood else _EXPLORE_GENRE_PRIORITY
                        target_pool = moods_pool if is_mood else genres_pool
                        for item in items:
                            if not isinstance(item, dict):
                                continue
                            raw_title = str(item.get("title") or "").strip()
                            p = str(item.get("params") or "").strip()
                            norm = _strip_accents_lower(raw_title)
                            if not raw_title or not p or norm in seen_titles or _is_excluded_explore_category(raw_title):
                                continue
                            seen_titles.add(norm)
                            display_title = _EXPLORE_LABEL_ES.get(norm, raw_title)
                            rank = priority_map.get(norm, 100 + len(target_pool))
                            target_pool.append(
                                (
                                    rank,
                                    {
                                        "title": display_title,
                                        "params": p,
                                        "searchQuery": raw_title,
                                        "thumbnailUrl": None,
                                    },
                                )
                            )
                except Exception:
                    pass

                # Global new releases from YouTube Music Explore (independent guard)
                try:
                    raw_nr = ex.get("new_releases") or []
                    seen_nr: set[str] = set()
                    for rank_idx, item in enumerate(raw_nr):
                        if not isinstance(item, dict):
                            continue
                        alb_bid = str(item.get("browseId") or "").strip()
                        title = str(item.get("title") or "").strip()
                        if not alb_bid or not title or alb_bid in seen_nr:
                            continue
                        seen_nr.add(alb_bid)
                        artists = item.get("artists") or []
                        artist_name = ""
                        artist_bid = ""
                        if isinstance(artists, list) and artists:
                            first = artists[0]
                            if isinstance(first, dict):
                                artist_name = str(first.get("name") or "").strip()
                                artist_bid = str(first.get("id") or "").strip()
                            elif isinstance(first, str):
                                artist_name = first.strip()
                        raw_type = str(item.get("type") or "").strip().lower()
                        if "ep" in raw_type:
                            norm_type = "EP"
                        elif "single" in raw_type or "sencillo" in raw_type:
                            norm_type = "Single"
                        else:
                            norm_type = "Album"
                        with self._meta_cache_lock:
                            prev_seen = self._daily_seen_releases.get(alb_bid)
                            first_seen_ts = float(prev_seen.get("firstSeenTs") or 0) if prev_seen else 0.0
                            if first_seen_ts <= 0:
                                first_seen_ts = now_wall - (rank_idx * 3600)
                                rel_date = today_str
                            else:
                                rel_date = str(prev_seen.get("releaseDate") or datetime.fromtimestamp(first_seen_ts).strftime("%Y-%m-%d"))
                            self._daily_seen_releases[alb_bid] = {
                                "browseId": alb_bid,
                                "firstSeenTs": first_seen_ts,
                                "releaseDate": rel_date,
                                "source": "new_releases",
                            }
                        new_releases.append(
                            {
                                "browseId": alb_bid,
                                "title": title,
                                "type": norm_type,
                                "artistName": artist_name,
                                "artistBrowseId": artist_bid,
                                "thumbnailUrl": _best_thumbnail_url(item.get("thumbnails")),
                                "year": str(item.get("year") or "").strip(),
                                "rankIndex": rank_idx,
                                "source": "explore",
                                "dateSource": "first_seen",
                                "firstSeenTs": int(first_seen_ts * 1000),
                                "releaseDate": rel_date,
                            }
                        )
                        if len(new_releases) >= 24:
                            break
                except Exception:
                    pass

                # Daily fresh singles/tracks from per-market Trending 20 + explore trending
                try:
                    trending_map: dict[str, dict[str, Any]] = {}

                    def _ingest_trending_item(item: dict[str, Any], market_code: str, rank_idx: int) -> None:
                        if not isinstance(item, dict):
                            return
                        vid = str(item.get("videoId") or "").strip()
                        alb_info = item.get("album")
                        alb_bid = ""
                        if isinstance(alb_info, dict):
                            cand_id = str(alb_info.get("id") or "").strip()
                            if cand_id.startswith("MPREb_"):
                                alb_bid = cand_id
                        key = alb_bid if alb_bid else (f"yt:{vid}" if vid else "")
                        if not key:
                            return

                        raw_year = str(item.get("year") or "").strip()
                        yr_match = re.search(r"(?:19|20)\d{2}", raw_year)
                        if yr_match and int(yr_match.group(0)) < current_year:
                            return

                        artists = item.get("artists") or []
                        artist_name = ""
                        artist_bid = ""
                        if isinstance(artists, list) and artists:
                            first = artists[0]
                            if isinstance(first, dict):
                                artist_name = str(first.get("name") or "").strip()
                                artist_bid = str(first.get("id") or "").strip()
                            elif isinstance(first, str):
                                artist_name = first.strip()
                        if not artist_name:
                            return
                        cleaned_title = self._clean_trending_title(item.get("title") or "", artist_name)
                        if not cleaned_title:
                            return

                        thumb = _best_thumbnail_url(item.get("thumbnails"))
                        existing = trending_map.get(key)
                        if existing is not None:
                            if market_code and market_code not in existing["markets"]:
                                existing["markets"].append(market_code)
                            if rank_idx < existing["rankIndex"]:
                                existing["rankIndex"] = rank_idx
                            if not existing.get("thumbnailUrl") and thumb:
                                existing["thumbnailUrl"] = thumb
                            if not existing.get("albumBrowseId") and alb_bid:
                                existing["albumBrowseId"] = alb_bid
                            return

                        with self._meta_cache_lock:
                            prev_seen = self._daily_seen_releases.get(key)
                            first_seen_ts = float(prev_seen.get("firstSeenTs") or 0) if prev_seen else 0.0
                            if first_seen_ts <= 0:
                                first_seen_ts = now_wall - (rank_idx * 1800)
                                rel_date = today_str
                            else:
                                rel_date = str(prev_seen.get("releaseDate") or datetime.fromtimestamp(first_seen_ts).strftime("%Y-%m-%d"))
                            self._daily_seen_releases[key] = {
                                "browseId": key,
                                "firstSeenTs": first_seen_ts,
                                "releaseDate": rel_date,
                                "source": "trending",
                            }

                        trending_map[key] = {
                            "browseId": key,
                            "albumBrowseId": alb_bid,
                            "videoId": vid,
                            "title": cleaned_title,
                            "type": "Single",
                            "artistName": artist_name,
                            "artistBrowseId": artist_bid,
                            "thumbnailUrl": thumb,
                            "year": raw_year or str(current_year),
                            "markets": [market_code] if market_code else [],
                            "rankIndex": rank_idx,
                            "source": "trending",
                            "dateSource": "first_seen",
                            "firstSeenTs": int(first_seen_ts * 1000),
                            "releaseDate": rel_date,
                        }

                    for mcode in chart_markets:
                        for r_idx, tr in enumerate(trending_tracks_by_market.get(mcode) or []):
                            _ingest_trending_item(tr, mcode, r_idx)

                    ex_trending = ex.get("trending")
                    ex_tr_items = ex_trending.get("items") if isinstance(ex_trending, dict) else []
                    if isinstance(ex_tr_items, list):
                        for r_idx, tr in enumerate(ex_tr_items[:15]):
                            _ingest_trending_item(tr, "", r_idx)

                    trending_releases = sorted(
                        trending_map.values(),
                        key=lambda x: (-len(x.get("markets") or []), int(x.get("rankIndex") or 999)),
                    )[:36]
                except Exception:
                    pass

                # Unify top 10 artists across balanced markets (US, ES, KR, GB)
                try:
                    unified: dict[str, dict[str, Any]] = {}
                    for mcode in chart_markets:
                        items = market_results.get(mcode) or []
                        if not items:
                            continue
                        loaded_markets.append(mcode)
                        for entry in items:
                            a_bid = str(entry.get("browseId") or "").strip()
                            a_name = str(entry.get("name") or "").strip()
                            if not a_name:
                                continue
                            key = f"id:{a_bid.lower()}" if a_bid else f"n:{_normalize_for_match(a_name)}"
                            rank_val = int(entry.get("rank") or 999)
                            existing = unified.get(key)
                            if existing is None:
                                unified[key] = {
                                    "name": a_name,
                                    "browseId": a_bid,
                                    "thumbnailUrl": entry.get("thumbnailUrl"),
                                    "markets": [mcode],
                                    "bestRank": rank_val,
                                    "marketCount": 1,
                                    "rank": rank_val,
                                }
                            else:
                                if mcode not in existing["markets"]:
                                    existing["markets"].append(mcode)
                                    existing["marketCount"] = len(existing["markets"])
                                if rank_val < existing["bestRank"]:
                                    existing["bestRank"] = rank_val
                                    existing["rank"] = rank_val
                                if not existing.get("thumbnailUrl") and entry.get("thumbnailUrl"):
                                    existing["thumbnailUrl"] = entry.get("thumbnailUrl")

                    # Also merge any entries that shared normalized name with a different/missing browseId
                    merged_by_name: dict[str, dict[str, Any]] = {}
                    for rec in unified.values():
                        nkey = _normalize_for_match(rec["name"])
                        prev = merged_by_name.get(nkey)
                        if prev is None:
                            merged_by_name[nkey] = rec
                        else:
                            for m in rec["markets"]:
                                if m not in prev["markets"]:
                                    prev["markets"].append(m)
                            prev["marketCount"] = len(prev["markets"])
                            if rec["bestRank"] < prev["bestRank"]:
                                prev["bestRank"] = rec["bestRank"]
                                prev["rank"] = rec["bestRank"]
                            if not prev.get("browseId") and rec.get("browseId"):
                                prev["browseId"] = rec["browseId"]
                            if not prev.get("thumbnailUrl") and rec.get("thumbnailUrl"):
                                prev["thumbnailUrl"] = rec["thumbnailUrl"]

                    sorted_unified = sorted(
                        merged_by_name.values(),
                        key=lambda x: (-int(x["marketCount"]), int(x["bestRank"]), str(x["name"]).lower()),
                    )
                    global_top_artists = sorted_unified[:30]
                except Exception:
                    pass

                # Build Spain local chart from real Spotify Spain streams (Kworb) with ytmusicapi Top Songs ES fallback
                try:
                    es_trending_tracks: list[dict[str, Any]] = []
                    for r_idx, tr in enumerate((trending_tracks_by_market.get("ES") or [])[:15]):
                        if not isinstance(tr, dict):
                            continue
                        vid = str(tr.get("videoId") or "").strip()
                        artists = tr.get("artists") or []
                        artist_name = ""
                        artist_bid = ""
                        if isinstance(artists, list) and artists:
                            first = artists[0]
                            if isinstance(first, dict):
                                artist_name = str(first.get("name") or "").strip()
                                artist_bid = str(first.get("id") or "").strip()
                            elif isinstance(first, str):
                                artist_name = first.strip()
                        if not artist_name:
                            continue
                        cleaned_title = self._clean_trending_title(tr.get("title") or "", artist_name)
                        if not cleaned_title:
                            continue
                        es_trending_tracks.append(
                            {
                                "rank": r_idx + 1,
                                "videoId": vid,
                                "title": cleaned_title,
                                "artistName": artist_name,
                                "artistBrowseId": artist_bid,
                                "thumbnailUrl": _best_thumbnail_url(tr.get("thumbnails")),
                                "duration": str(tr.get("duration") or "").strip(),
                                "views": tr.get("views"),
                            }
                        )

                    local_charts_es = self._spain_charts.get_top_artists_es(
                        force=force,
                        ytm_es_songs=es_top_songs,
                        es_trending_tracks=es_trending_tracks,
                        es_known_artists=[*(market_results.get("ES") or []), *global_top_artists],
                        resolve_artist_fn=self._resolve_single_artist,
                        resolve_song_fn=self._resolve_official_song_match,
                    )
                except Exception:
                    pass

            moods_pool.sort(key=lambda pair: pair[0])
            genres_pool.sort(key=lambda pair: pair[0])
            moods: list[dict[str, Any]] = [pair[1] for pair in moods_pool[:8]]
            genres: list[dict[str, Any]] = [pair[1] for pair in genres_pool[:12]]

            combined = [("mood", idx, it) for idx, it in enumerate(moods)] + [
                ("genre", idx, it) for idx, it in enumerate(genres)
            ]
            if combined:
                pool = ThreadPoolExecutor(max_workers=min(8, len(combined)))
                try:
                    future_map = {
                        pool.submit(self._resolve_explore_category_cover, entry): (group, idx)
                        for group, idx, entry in combined
                    }
                    done, _ = wait(future_map.keys(), timeout=5.5)
                    for fut in done:
                        group, idx = future_map[fut]
                        try:
                            resolved_item = fut.result()
                            if resolved_item and resolved_item.get("title"):
                                if group == "mood":
                                    moods[idx] = resolved_item
                                else:
                                    genres[idx] = resolved_item
                        except Exception:
                            pass
                finally:
                    pool.shutdown(wait=False, cancel_futures=True)

            payload = {
                "version": 12,
                "cacheDate": today_str,
                "moods": moods,
                "genres": genres,
                "newReleases": new_releases,
                "trendingReleases": trending_releases,
                "globalTopArtists": global_top_artists,
                "localChartsEs": local_charts_es,
                "chartMarkets": loaded_markets,
                "activeParams": "",
                "activeTitle": "",
                "playlists": [],
            }
            if moods or genres or new_releases or trending_releases or global_top_artists or local_charts_es.get("artists"):
                with self._meta_cache_lock:
                    self._explore_cache = (time.monotonic(), payload)
                try:
                    self._save_disk_cache()
                except Exception:
                    pass
            return payload

    def _map_ytmusic_song_item(self, item: dict[str, Any]) -> tuple[RemoteTrack, int] | None:
        video_id = item.get("videoId")
        if not video_id or not _VIDEO_ID_RE.fullmatch(str(video_id)):
            return None
        title = str(item.get("title") or "Sin título").strip()
        artists_list = item.get("artists") or []
        artist_names = [
            str(a.get("name", "") if isinstance(a, dict) else a).strip()
            for a in artists_list
            if (isinstance(a, dict) and a.get("name")) or (isinstance(a, str) and a.strip())
        ]
        artist = ", ".join(artist_names) if artist_names else "Artista desconocido"
        album_info = item.get("album")
        if isinstance(album_info, dict):
            album = str(album_info.get("name") or "YouTube Music").strip()
        elif isinstance(album_info, str) and album_info.strip():
            album = album_info.strip()
        else:
            album = "YouTube Music"
        raw_dur_sec = item.get("duration_seconds")
        duration_sec = 0
        if isinstance(raw_dur_sec, (int, float)) and raw_dur_sec > 0:
            duration_sec = int(raw_dur_sec)
        elif isinstance(raw_dur_sec, str) and raw_dur_sec.strip():
            duration_sec = _parse_duration_seconds(raw_dur_sec)
        if duration_sec <= 0:
            duration_sec = _parse_duration_seconds(item.get("duration"))
        vid_str = str(video_id)
        if duration_sec > 0:
            with self._meta_cache_lock:
                if len(self._duration_cache) > 1024:
                    self._duration_cache.clear()
                self._duration_cache[vid_str] = duration_sec
        else:
            with self._meta_cache_lock:
                duration_sec = int(self._duration_cache.get(vid_str) or 0)
        thumb_url = _best_thumbnail_url(item.get("thumbnails") or item.get("thumbnail"))
        raw_views = str(item.get("views") or "").replace("\xa0", " ").strip()
        play_count = self._parse_play_count(raw_views)
        track = RemoteTrack(
            id=f"yt-{video_id}",
            video_id=str(video_id),
            title=title,
            artist=artist,
            album=album,
            duration_sec=int(duration_sec or 0),
            thumbnail_url=thumb_url,
            source="ytmusic",
            is_explicit=bool(item.get("isExplicit")),
            views=raw_views,
        )
        return track, play_count

    def _search_ytmusic_ranked(self, query: str, limit: int) -> tuple[list[RemoteTrack], str]:
        ytm = self._get_ytmusic()
        resolved_query = query

        try:
            raw_sug = ytm.get_search_suggestions(query) or []
            for item in raw_sug:
                if isinstance(item, str) and self._is_clean_prefix_expansion(query, item):
                    resolved_query = item.strip()
                    break
        except Exception:
            resolved_query = query

        candidates: dict[str, tuple[RemoteTrack, int, int, bool]] = {}

        primary_raw = ytm.search(resolved_query, filter="songs", limit=limit) or []
        for idx, item in enumerate(primary_raw):
            mapped = self._map_ytmusic_song_item(item)
            if mapped is None:
                continue
            track, plays = mapped
            if track.video_id not in candidates:
                candidates[track.video_id] = (track, plays, idx, True)

        if resolved_query.lower() != query.lower():
            try:
                exact_raw = ytm.search(query, filter="songs", limit=min(6, limit)) or []
                for idx, item in enumerate(exact_raw):
                    mapped = self._map_ytmusic_song_item(item)
                    if mapped is None:
                        continue
                    track, plays = mapped
                    if track.video_id not in candidates:
                        candidates[track.video_id] = (track, plays, idx, False)
            except Exception:
                pass

        q_lower = query.lower()
        r_lower = resolved_query.lower()
        ranked = sorted(
            candidates.values(),
            key=lambda entry: self._score_track(entry[0], entry[1], entry[2], q_lower, r_lower, entry[3]),
            reverse=True,
        )
        deduped = _dedupe_tracks_prefer_explicit([entry[0] for entry in ranked])
        return deduped[:limit], resolved_query

    def _search_ytmusic(self, query: str, limit: int) -> list[RemoteTrack]:
        ytm = self._get_ytmusic()
        raw_items = ytm.search(query, filter="songs", limit=limit) or []
        tracks: list[RemoteTrack] = []
        for item in raw_items:
            mapped = self._map_ytmusic_song_item(item)
            if mapped is not None:
                tracks.append(mapped[0])
        return _dedupe_tracks_prefer_explicit(tracks)

    def _search_yt_dlp(self, query: str, limit: int) -> list[RemoteTrack]:
        ytdlp = self.yt_dlp_path
        if not ytdlp:
            raise RuntimeError("yt-dlp no está disponible en el sistema.")
        proc = subprocess.run(
            [
                ytdlp,
                "--dump-single-json",
                "--flat-playlist",
                "--no-warnings",
                f"ytsearch{limit}:{query}",
            ],
            capture_output=True,
            text=True,
            timeout=15.0,
            creationflags=_creation_flags(),
            encoding="utf-8",
            errors="replace",
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "error de yt-dlp").strip().splitlines()
            raise RuntimeError(err[-1][:180] if err else f"yt-dlp salió con código {proc.returncode}")

        payload = json.loads(proc.stdout or "{}")
        entries = payload.get("entries") or []
        tracks: list[RemoteTrack] = []
        for entry in entries:
            video_id = str(entry.get("id") or "")
            if not _VIDEO_ID_RE.fullmatch(video_id):
                continue
            title = str(entry.get("title") or "Sin título").strip()
            artist = str(entry.get("artist") or entry.get("uploader") or entry.get("channel") or "Artista desconocido").strip()
            album = str(entry.get("album") or "YouTube").strip()
            duration_sec = int(entry.get("duration") or 0)
            thumb = entry.get("thumbnail")
            if not thumb and entry.get("thumbnails"):
                thumb = entry["thumbnails"][-1].get("url")
            tracks.append(
                RemoteTrack(
                    id=f"yt-{video_id}",
                    video_id=video_id,
                    title=title,
                    artist=artist,
                    album=album,
                    duration_sec=duration_sec,
                    thumbnail_url=_upgrade_thumbnail_url(thumb),
                    source="ytdlp",
                )
            )
        return tracks

    def _get_stream_inflight_lock(self, vid: str) -> threading.Lock:
        with self._stream_cache_lock:
            lock = self._stream_inflight_locks.get(vid)
            if lock is None:
                lock = threading.Lock()
                self._stream_inflight_locks[vid] = lock
            return lock

    def resolve_stream(self, video_id: str, force_refresh: bool = False) -> StreamInfo:
        vid = validate_video_id(video_id)
        if not force_refresh:
            now = time.monotonic()
            with self._stream_cache_lock:
                cached = self._stream_cache.get(vid)
                if cached and (now - cached.created_at_monotonic) < self.STREAM_TTL_SEC:
                    return cached

        inflight_lock = self._get_stream_inflight_lock(vid)
        with inflight_lock:
            now = time.monotonic()
            with self._stream_cache_lock:
                if force_refresh:
                    # Drop stale/broken entry immediately so a failed refresh never reuses it.
                    self._stream_cache.pop(vid, None)
                else:
                    cached = self._stream_cache.get(vid)
                    if cached and (now - cached.created_at_monotonic) < self.STREAM_TTL_SEC:
                        return cached

            ytdlp = self.yt_dlp_path
            if not ytdlp:
                raise RuntimeError("yt-dlp no encontrado; no se puede extraer flujo remoto.")

            watch_url = f"https://music.youtube.com/watch?v={vid}"
            proc = subprocess.run(
                [
                    ytdlp,
                    "--no-playlist",
                    "--no-warnings",
                    "-f",
                    "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
                    "--dump-single-json",
                    watch_url,
                ],
                capture_output=True,
                text=True,
                timeout=20.0,
                creationflags=_creation_flags(),
                encoding="utf-8",
                errors="replace",
            )
            if proc.returncode != 0:
                err = (proc.stderr or proc.stdout or "").strip().splitlines()
                msg = err[-1][:200] if err else f"exit code {proc.returncode}"
                raise RuntimeError(f"No se pudo extraer el audio remoto: {msg}")

            info = json.loads(proc.stdout or "{}")
            stream_url = info.get("url")
            ext = info.get("ext")
            abr = info.get("abr") or info.get("tbr") or 0
            headers = dict(info.get("http_headers") or {})

            if not stream_url:
                requested = info.get("requested_formats") or info.get("formats") or []
                audio_only = [f for f in requested if f.get("acodec") not in (None, "none") and f.get("url")]
                if audio_only:
                    chosen = audio_only[-1]
                    stream_url = chosen.get("url")
                    ext = chosen.get("ext") or ext
                    abr = chosen.get("abr") or abr
                    if chosen.get("http_headers"):
                        headers = dict(chosen["http_headers"])

            if not stream_url:
                raise RuntimeError("yt-dlp no devolvió una URL de audio reproducible.")

            stream = StreamInfo(
                video_id=vid,
                stream_url=str(stream_url),
                mime_type=_mime_for_ext(ext),
                bitrate_kbps=int(abr or 0),
                duration_sec=int(info.get("duration") or 0),
                title=str(info.get("track") or info.get("title") or vid),
                artist=str(info.get("artist") or info.get("uploader") or info.get("channel") or "Artista desconocido"),
                thumbnail_url=_upgrade_thumbnail_url(info.get("thumbnail")),
                http_headers={str(k): str(v) for k, v in headers.items()},
            )

            with self._stream_cache_lock:
                self._stream_cache[vid] = stream
            return stream

    def start_download(
        self,
        video_id: str,
        target_dir: str,
        title: str = "",
        artist: str = "",
        pause_sec: int = 5,
    ) -> DownloadJob:
        vid = validate_video_id(video_id)
        ytdlp = self.yt_dlp_path
        if not ytdlp:
            raise RuntimeError("yt-dlp no encontrado; no se puede descargar la pista.")

        try:
            bounded_pause = max(0, min(int(pause_sec), 30))
        except (TypeError, ValueError):
            bounded_pause = 5

        dest = Path(target_dir)
        dest.mkdir(parents=True, exist_ok=True)

        with self._jobs_lock:
            for existing in self._jobs.values():
                if existing.video_id == vid and existing.status in ("queued", "waiting", "downloading", "processing"):
                    return existing

            job_id = f"dl-{uuid.uuid4().hex[:10]}"
            job = DownloadJob(
                job_id=job_id,
                video_id=vid,
                title=title or vid,
                artist=artist or "Artista desconocido",
                target_dir=str(dest),
                status="queued",
                progress=0.0,
            )
            self._jobs[job_id] = job

        with self._dl_cond:
            self._dl_queue.append((job_id, ytdlp, bounded_pause))
            if not self._dl_worker_started:
                self._dl_worker_started = True
                worker = threading.Thread(
                    target=self._download_queue_loop,
                    name="aether-dl-queue",
                    daemon=True,
                )
                worker.start()
            self._dl_cond.notify()
        return job

    def _download_queue_loop(self) -> None:
        while True:
            with self._dl_cond:
                while not self._dl_queue:
                    self._dl_cond.wait()
                job_id, ytdlp, pause_sec = self._dl_queue.popleft()

            if self._last_dl_finished_mono > 0 and pause_sec > 0:
                while True:
                    elapsed = time.monotonic() - self._last_dl_finished_mono
                    rem = pause_sec - elapsed
                    if rem <= 0:
                        break
                    self._update_job(job_id, status="waiting", progress=0.0, eta=f"{math.ceil(rem)}s")
                    time.sleep(min(0.5, rem))

            try:
                self._run_download_worker(job_id, ytdlp)
            finally:
                self._last_dl_finished_mono = time.monotonic()

    def get_download(self, job_id: str) -> DownloadJob | None:
        with self._jobs_lock:
            return self._jobs.get(job_id)

    def list_downloads(self) -> list[dict[str, Any]]:
        with self._jobs_lock:
            return [job.to_dict() for job in self._jobs.values()]

    def _update_job(self, job_id: str, **fields: Any) -> None:
        with self._jobs_lock:
            job = self._jobs.get(job_id)
            if not job:
                return
            for key, val in fields.items():
                setattr(job, key, val)
            job.updated_at = _utc_now_iso()

    def _run_download_worker(self, job_id: str, ytdlp: str) -> None:
        with self._jobs_lock:
            job = self._jobs.get(job_id)
            if not job:
                return
            vid = job.video_id
            target_dir = job.target_dir

        output_template = str(
            Path(target_dir) / "%(artist,uploader,channel|Artista desconocido)s - %(title)s.%(ext)s"
        )
        watch_url = f"https://music.youtube.com/watch?v={vid}"
        cmd = [
            ytdlp,
            "--no-playlist",
            "--newline",
            "--progress",
            "--no-warnings",
            "-f",
            "bestaudio[ext=m4a]/bestaudio",
            "-x",
            "--audio-format",
            "m4a",
            "--audio-quality",
            "0",
            "--embed-metadata",
            "--add-metadata",
            "--print",
            "after_move:filepath",
            "-o",
            output_template,
            watch_url,
        ]

        self._update_job(job_id, status="downloading", progress=1.0)
        final_path: str | None = None
        last_error_line = ""

        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=_creation_flags(),
            )
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = raw_line.strip()
                if not line:
                    continue

                match = _PROGRESS_RE.search(line)
                if match:
                    pct = float(match.group(1))
                    speed = match.group(2) or ""
                    eta = match.group(3) or ""
                    self._update_job(
                        job_id,
                        status="downloading",
                        progress=min(94.0, pct * 0.94),
                        speed=speed,
                        eta=eta,
                    )
                    continue

                if "[ExtractAudio]" in line or "[Metadata]" in line or "[EmbedThumbnail]" in line:
                    self._update_job(job_id, status="processing", progress=96.0, speed="", eta="")
                    continue

                if line.startswith("ERROR:"):
                    last_error_line = line
                    continue

                candidate = Path(line)
                if candidate.suffix.lower() in (".m4a", ".mp3", ".opus", ".webm", ".ogg", ".flac") and candidate.exists():
                    final_path = str(candidate)

            rc = proc.wait()
            if rc != 0:
                self._update_job(
                    job_id,
                    status="error",
                    error=last_error_line or f"yt-dlp finalizó con código {rc}",
                )
                return

            self._update_job(
                job_id,
                status="completed",
                progress=100.0,
                speed="",
                eta="",
                file_path=final_path,
                error=None,
            )
        except Exception as exc:
            self._update_job(job_id, status="error", error=str(exc))
