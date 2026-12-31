import { AETHER_SUBTHEMES } from "./aetherSubthemes.js";
import { APP_BRAND } from "./brand.js";

const EXPLORE_LAST_COVERS_KEY = "aether_explore_last_covers_v1";
const LAST_SEEN_CHANGELOG_KEY = "aether.lastSeenChangelogVersion";
const UMBRA_1_6_DEFAULT_MIGRATION_KEY = "aether.umbra_1_6_default_applied";
const SEARCH_HISTORY_KEY = "aether.searchHistory.v1";
const STARTUP_MODE_KEY = "aether.startupMode.v1";
const MAX_SEARCH_HISTORY = 10;

let searchHistoryPersister = null;

export function setSearchHistoryPersister(fn) {
  searchHistoryPersister = typeof fn === "function" ? fn : null;
}

function normalizeSearchHistoryList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const q = String(item || "").trim();
    const key = q.toLowerCase();
    if (!q || q.length < 2 || q.length > 120 || seen.has(key)) continue;
    seen.add(key);
    out.push(q);
    if (out.length >= MAX_SEARCH_HISTORY) break;
  }
  return out;
}

export function loadUmbra16DefaultApplied() {
  try {
    return localStorage.getItem(UMBRA_1_6_DEFAULT_MIGRATION_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveUmbra16DefaultApplied(applied) {
  try {
    if (applied) {
      localStorage.setItem(UMBRA_1_6_DEFAULT_MIGRATION_KEY, "1");
    } else {
      localStorage.removeItem(UMBRA_1_6_DEFAULT_MIGRATION_KEY);
    }
  } catch {
    // Ignore storage failures
  }
}

export function loadStartupMode() {
  try {
    return localStorage.getItem(STARTUP_MODE_KEY) === "fast" ? "fast" : "full";
  } catch {
    return "full";
  }
}

export function saveStartupMode(mode) {
  const valid = mode === "fast" ? "fast" : "full";
  try {
    localStorage.setItem(STARTUP_MODE_KEY, valid);
  } catch {
    // Ignore storage failures
  }
  return valid;
}

export function loadSearchHistory() {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return normalizeSearchHistoryList(parsed);
  } catch {
    return [];
  }
}

function saveSearchHistory(list, syncNative = true) {
  const capped = normalizeSearchHistoryList(list);
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage failures
  }
  if (syncNative && typeof searchHistoryPersister === "function") {
    try {
      searchHistoryPersister(capped);
    } catch {
      // Ignore native persistence failures
    }
  }
  return capped;
}

export function hydrateSearchHistoryFromConfig(configList) {
  const fromCfg = normalizeSearchHistoryList(configList);
  if (fromCfg.length > 0) {
    state.searchHistory = fromCfg;
    saveSearchHistory(fromCfg, false);
    return fromCfg;
  }
  const local = normalizeSearchHistoryList(state.searchHistory);
  if (local.length > 0) {
    state.searchHistory = local;
    saveSearchHistory(local, true);
    return local;
  }
  state.searchHistory = [];
  return [];
}

export function recordSearchQuery(query) {
  const clean = String(query || "").trim();
  if (clean.length < 2) return state.searchHistory;
  const key = clean.toLowerCase();
  const next = [clean, ...(state.searchHistory || []).filter((x) => String(x || "").toLowerCase() !== key)].slice(
    0,
    MAX_SEARCH_HISTORY
  );
  state.searchHistory = next;
  saveSearchHistory(next, true);
  return next;
}

export function removeSearchQuery(query) {
  const key = String(query || "").trim().toLowerCase();
  const next = (state.searchHistory || []).filter((x) => String(x || "").toLowerCase() !== key);
  state.searchHistory = next;
  saveSearchHistory(next, true);
  return next;
}

export function clearSearchHistory() {
  state.searchHistory = [];
  saveSearchHistory([], true);
  return [];
}

export function loadLastSeenChangelogVersion() {
  try {
    return String(localStorage.getItem(LAST_SEEN_CHANGELOG_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function saveLastSeenChangelogVersion(version) {
  try {
    const clean = String(version || "").trim();
    if (clean) {
      localStorage.setItem(LAST_SEEN_CHANGELOG_KEY, clean);
    } else {
      localStorage.removeItem(LAST_SEEN_CHANGELOG_KEY);
    }
  } catch {
    // Ignore quota or storage errors
  }
}

function loadExploreLastCovers() {
  const map = new Map();
  try {
    const raw = localStorage.getItem(EXPLORE_LAST_COVERS_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return map;
    for (const [k, v] of Object.entries(parsed).slice(0, 64)) {
      const key = String(k || "").trim();
      const val = String(v || "").trim();
      if (key && val) map.set(key, val);
    }
  } catch {
    // Ignore unavailable or corrupted localStorage
  }
  return map;
}

function saveExploreLastCovers(map) {
  try {
    const obj = {};
    let count = 0;
    for (const [k, v] of map.entries()) {
      const key = String(k || "").trim();
      const val = String(v || "").trim();
      if (!key || !val) continue;
      obj[key] = val;
      count += 1;
      if (count >= 64) break;
    }
    localStorage.setItem(EXPLORE_LAST_COVERS_KEY, JSON.stringify(obj));
  } catch {
    // Ignore quota or storage errors
  }
}

export const DEFAULT_SEED_ARTISTS = [
  "The Weeknd",
  "NF",
  "Imagine Dragons",
  "Tate McRae",
  "Teddy Swims",
  "Charlie Puth",
  "Dua Lipa",
  "Meduza",
  "Blackpink",
  "Coldplay",
  "Billie Eilish",
  "OneRepublic",
  "Sabrina Carpenter",
  "Post Malone",
  "Linkin Park",
  "David Guetta",
  "Daft Punk",
  "Lady Gaga",
];

export const DEFAULT_RECOMMENDATIONS = [
  {
    id: "classical",
    title: "Música Clásica",
    subtitle: "Violín, piano y obras maestras",
    query: "Classical Violin & Symphony",
  },
  {
    id: "classic-rock",
    title: "Clásicos Rock",
    subtitle: "Himnos atemporales del rock",
    query: "Classic Rock Greatest Hits",
  },
  {
    id: "pop-hits",
    title: "Pop Internacional",
    subtitle: "Éxitos globales del momento",
    query: "Global Pop Hits",
  },
  {
    id: "electronic-house",
    title: "Electrónica y House",
    subtitle: "Ritmos nocturnos y synth",
    query: "Melodic House Electronic",
  },
  {
    id: "hiphop-rnb",
    title: "Hip-Hop y R&B",
    subtitle: "Beats modernos y R&B actual",
    query: "Modern R&B Hip Hop",
  },
  {
    id: "indie-alt",
    title: "Indie y Alternativo",
    subtitle: "Guitarras modernas y escenas indie",
    query: "Indie Alternative Essential",
  },
  {
    id: "soundtracks",
    title: "Bandas Sonoras",
    subtitle: "Temas épicos de cine",
    query: "Epic Film Scores Orchestra",
  },
  {
    id: "latin-urban",
    title: "Latino y Urbano",
    subtitle: "Ritmos latinos y éxitos urbanos",
    query: "Latin Pop Urban Hits",
  },
  {
    id: "synthwave",
    title: "Synthwave y Retro",
    subtitle: "Sintetizadores ochenteros y neón",
    query: "80s Synthwave Retrowave",
  },
  {
    id: "acoustic-folk",
    title: "Acústico y Folk",
    subtitle: "Guitarras cálidas y sesiones íntimas",
    query: "Acoustic Folk Unplugged",
  },
  {
    id: "soul-jazz",
    title: "Soul y Jazz Moderno",
    subtitle: "Groove suave, saxo y neo-soul",
    query: "Neo Soul Modern Jazz",
  },
  {
    id: "metal-rock",
    title: "Metal y Hard Rock",
    subtitle: "Riffs potentes y guitarras pesadas",
    query: "Modern Hard Rock Metal",
  },
];

// Reserved for v1.6 release
export const UMBRA_THEME_ENABLED = true;

export const THEME_PRESETS = [
  ...AETHER_SUBTHEMES.map((sub) => ({
    id: sub.id,
    label: sub.label,
    swatch: sub.swatch,
    pokemon: sub.pokemon,
  })),
  { id: "classic-shelf", label: "Clásico", swatch: "#c59356" },
  ...(UMBRA_THEME_ENABLED ? [{ id: "umbra", label: "Umbra", swatch: "#E5A93B" }] : []),
];

export function isClassicShelfTheme() {
  return state.theme === "classic-shelf";
}

export function isUmbraTheme() {
  return UMBRA_THEME_ENABLED && state.theme === "umbra";
}

export function usesEditorialViews() {
  return !isClassicShelfTheme();
}

export const state = {
  appInfo: null,
  tracks: [],
  tracksById: new Map(),
  playlists: [],

  activeView: "home", // home | now-playing | remote | library | playlists | playlist-detail | favorites | artist | settings
  activePlaylistId: null,
  navHistory: [{ view: "home", playlistId: null }],
  navHistoryIndex: 0,

  nowPlayingTab: "upnext", // upnext | lyrics | similar
  queueContextTitle: "Cola de reproducción",
  autoplay: true,

  filterQuery: "",
  searchSuggestions: [],
  searchSongPreviews: [],
  searchHistory: loadSearchHistory(),
  suggestionActiveIndex: -1,
  suggestionsOpen: false,
  suggestionsLoading: false,

  remoteQuery: "",
  remoteResolvedQuery: "",
  remoteTopArtist: null,
  remoteResults: [],
  remoteAlbums: [],
  remotePlaylists: [],
  remoteIntent: null,
  remoteSearchTab: "all", // all | songs | albums | playlists
  remoteProvider: "",
  remoteLoading: false,
  remoteError: "",
  remoteSearchSlow: false,
  remoteResultsJustLoaded: false,

  exploreMoods: [],
  exploreGenres: [],
  explorePlaylists: [],
  exploreActiveParams: "",
  exploreActiveTitle: "",
  exploreLoading: false,
  exploreLoaded: false,
  exploreSlow: false,
  exploreJustLoaded: false,
  exploreLastCoverByKey: loadExploreLastCovers(),

  activeArtistProfile: null,
  artistProfilePreview: null,
  artistProfileLoading: false,
  artistProfileSlow: false,
  artistProfileJustLoaded: false,
  artistProfileError: "",
  artistProfileKey: "",
  artistProfilesByKey: new Map(),

  activeAlbum: null,
  albumPreview: null,
  albumLoading: false,
  albumError: "",
  albumKey: "",
  albumsByKey: new Map(),

  recommendations: DEFAULT_RECOMMENDATIONS.map((r) => ({ ...r, playlistId: "", thumbnailUrl: "" })),
  loadingRecommendationId: "",
  loadingAlbumId: "",

  lyricsByKey: new Map(),
  lyricsLoading: false,
  relatedByKey: new Map(),
  relatedLoading: false,

  downloads: new Map(), // videoId -> DownloadJob
  savedVideoIds: new Set(),
  favorites: [],
  favoriteKeys: new Set(),

  recentArtists: [],
  followedArtists: [],
  dismissedArtists: [],
  dismissedCards: [],
  artistSpotlights: new Map(), // lowerName -> { name, query, thumbnailUrl }
  durationByVideoId: new Map(),
  homeArtistsLoading: false,
  homeArtistsFetched: false,
  homeRecsFetched: false,
  homeFollowedPage: 0,
  homeRecArtistsPage: 0,
  homeSessionSeed: Math.floor(Date.now() / 1000) % 100000,
  followedReleases: [],
  homeRevalidating: false,
  homeCacheHydrated: false,
  loadingArtistName: "",
  launchAtStartup: false,

  theme: "aether-violet",
  startupMode: loadStartupMode(),
  downloadPauseSec: 5,
  miniMode: false,
  miniExpanded: false,
  miniPosition: "top",
  immersiveMode: false,
  offlineMode: false,
  offlineReason: "",
  reconnecting: false,
  sidebarArtistsCollapsed: false,
  sidebarPlaylistsCollapsed: false,

  queue: [],
  queueIndex: -1,
  isPlaying: false,
  isBuffering: false,
  shuffle: false,
  repeatMode: "off", // off | all | one
  volume: 0.85,
  muted: false,

  updater: {
    status: "pending",
    message: "Iniciando comprobación...",
  },

  appUpdate: {
    status: "idle", // idle | checking | up_to_date | available | downloading | installing | cancelled | error
    currentVersion: APP_BRAND.version,
    latestVersion: "",
    tagName: "",
    releaseUrl: "",
    assetName: "",
    assetUrl: "",
    updateMode: "",
    autoApplyBlocked: false,
    attempt: 0,
    maxAttempts: 3,
    progress: 0,
    message: "Listo para comprobar actualizaciones.",
    manual: false,
  },

  lastSeenChangelogVersion: loadLastSeenChangelogVersion(),
  onboardingCompletedVersion: "",
  skipIntro: false,

  _subs: new Set(),
};

export function subscribe(fn) {
  state._subs.add(fn);
  return () => state._subs.delete(fn);
}

export function notify(reason = "update") {
  for (const fn of state._subs) {
    try {
      fn(state, reason);
    } catch (err) {
      console.error("[State] Subscriber error:", err);
    }
  }
}

export function setTracks(tracks, folder) {
  state.tracks = Array.isArray(tracks) ? tracks : [];
  state.tracksById = new Map(state.tracks.map((t) => [t.id, t]));
  if (folder !== undefined && state.appInfo?.config) {
    state.appInfo.config.musicFolder = folder;
  }
  notify("library");
}

export function setPlaylists(playlists) {
  state.playlists = Array.isArray(playlists) ? playlists : [];
  notify("playlists");
}

export function setFavorites(items) {
  state.favorites = Array.isArray(items) ? items : [];
  state.favoriteKeys = new Set(state.favorites.map((item) => getTrackKey(item)).filter(Boolean));
  notify("favorites");
}

export function isTrackFavorite(track) {
  const key = getTrackKey(track);
  return Boolean(key && state.favoriteKeys.has(key));
}

export function setFollowedArtists(items, shouldNotify = true) {
  const cleaned = [];
  const seen = new Set();
  for (const raw of Array.isArray(items) ? items : []) {
    if (!raw || typeof raw !== "object") continue;
    const name = String(raw.name || "").trim();
    if (!name || name.length > 80) continue;
    const browseId = String(raw.browseId || "").trim();
    const thumbnailUrl = String(raw.thumbnailUrl || "").trim();
    const dedup = browseId ? `id:${browseId.toLowerCase()}` : `name:${name.toLowerCase()}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    cleaned.push({ name, browseId, thumbnailUrl });
    if (cleaned.length >= 32) break;
  }
  state.followedArtists = cleaned;
  if (shouldNotify) {
    notify("followed-artists");
  }
}

export function isArtistFollowed(artist) {
  if (!artist) return false;
  const bid = String(artist.browseId || "").trim().toLowerCase();
  const name = String(artist.name || "").trim().toLowerCase();
  return state.followedArtists.some((item) => {
    const ib = String(item.browseId || "").trim().toLowerCase();
    const iname = String(item.name || "").trim().toLowerCase();
    if (bid && ib) return bid === ib;
    return Boolean(name && iname === name);
  });
}

export function serializeTrackItem(track) {
  if (!track) return null;
  if (track.isRemote && track.videoId) {
    return {
      id: track.id || `yt-${track.videoId}`,
      videoId: track.videoId,
      title: track.title || track.videoId,
      artist: track.artist || "Artista desconocido",
      album: track.album || "YouTube Music",
      durationSec: Number(track.durationSec || 0),
      thumbnailUrl: track.thumbnailUrl || "",
      source: track.source || "ytmusic",
      isRemote: true,
    };
  }
  return {
    id: track.id,
    title: track.title || track.fileName || track.id,
    artist: track.artist || "Artista desconocido",
    album: track.album || "Biblioteca local",
    format: track.format || "",
    durationSec: Number(track.durationSec || 0),
    isRemote: false,
  };
}

export function resolvePlaylistTracks(pl) {
  if (!pl) return [];
  if (Array.isArray(pl.items) && pl.items.length > 0) {
    return pl.items
      .map((item) => {
        if (!item) return null;
        if (item.isRemote && item.videoId) {
          return {
            ...item,
            id: item.id || `yt-${item.videoId}`,
            isRemote: true,
          };
        }
        return state.tracksById.get(item.id) || {
          ...item,
          unavailable: !state.tracksById.has(item.id),
        };
      })
      .filter(Boolean);
  }
  if (Array.isArray(pl.trackIds)) {
    return pl.trackIds
      .map((id) => state.tracksById.get(id))
      .filter(Boolean);
  }
  return [];
}

export function getTrackKey(track) {
  if (!track) return "";
  if (track.isRemote && track.videoId) return `yt:${track.videoId}`;
  return `loc:${track.id || track.title || ""}`;
}

export function getFilteredTracks(sourceTracks = state.tracks) {
  const q = state.filterQuery.trim().toLowerCase();
  if (!q) return sourceTracks;
  return sourceTracks.filter(
    (t) =>
      (t.title || "").toLowerCase().includes(q) ||
      (t.artist || "").toLowerCase().includes(q) ||
      (t.album || "").toLowerCase().includes(q) ||
      (t.format || "").toLowerCase().includes(q)
  );
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function getEffectiveDuration(track) {
  if (!track) return 0;
  const raw = Number(track.durationSec);
  if (Number.isFinite(raw) && raw > 0) return raw;
  if (track.videoId) {
    const cached = state.durationByVideoId.get(track.videoId);
    if (Number.isFinite(cached) && cached > 0) return cached;
  }
  return 0;
}

export function formatTrackDuration(track) {
  const sec = getEffectiveDuration(track);
  return sec > 0 ? formatTime(sec) : "--:--";
}

export function rememberTrackDuration(track, seconds) {
  const dur = Number(seconds);
  if (!track || !Number.isFinite(dur) || dur <= 0) return;
  track.durationSec = dur;
  const stored = state.tracksById.get(track.id);
  if (stored) stored.durationSec = dur;
  if (track.videoId) {
    state.durationByVideoId.set(track.videoId, dur);
    for (const pool of [
      state.queue,
      state.favorites,
      state.remoteResults,
      state.activeArtistProfile?.songs,
    ]) {
      if (!Array.isArray(pool)) continue;
      for (const item of pool) {
        if (item && item.videoId === track.videoId && (!item.durationSec || item.durationSec <= 0)) {
          item.durationSec = dur;
        }
      }
    }
  }
}

export function getCurrentTrack() {
  if (state.queueIndex < 0 || state.queueIndex >= state.queue.length) {
    return null;
  }
  return state.queue[state.queueIndex] || null;
}

export function buildMediaUrl(track, cacheBuster = "") {
  if (!track || !state.appInfo) return "";
  const base = state.appInfo.mediaBaseUrl || "";
  const token = encodeURIComponent(state.appInfo.sessionToken || "");
  const suffix = cacheBuster ? `&${cacheBuster}` : "";
  if (track.isRemote && track.videoId) {
    return `${base}/media/remote/stream/${encodeURIComponent(track.videoId)}?token=${token}${suffix}`;
  }
  return `${base}/media/track/${encodeURIComponent(track.id)}?token=${token}${suffix}`;
}

export function buildThumbUrl(thumbnailUrl) {
  if (!thumbnailUrl || !state.appInfo) return "";
  const base = state.appInfo.mediaBaseUrl || "";
  const token = encodeURIComponent(state.appInfo.sessionToken || "");
  return `${base}/media/remote/thumb?url=${encodeURIComponent(thumbnailUrl)}&token=${token}`;
}

const MAX_CONCURRENT_IMAGES = 8;
const IMG_LOAD_TIMEOUT_MS = 8000;
const MAX_LOADED_THUMB_URLS = 500;
const THUMB_CACHE_INDEX_KEY = "aether.thumbCacheIndex.v1";
const MAX_PERSISTED_THUMB_KEYS = 300;
const THUMB_CACHE_FLUSH_MS = 1200;

let _imgInFlight = 0;
const _imgHighQueue = [];
const _imgQueue = [];
const _imgQueuedSet = new WeakSet();
const _lazyObservedSet = new WeakSet();
const _inFlightEntries = new Set();
const _failedRemoteImgs = new Set();
const _loadedThumbUrls = new Set();
const _artistRefreshDispatched = new Set();
let _persistedThumbKeys = null;
let _persistedThumbSaveTimer = null;
let _lazyImgObserver = null;
let _lazyImgObserverRoot = null;

function _normalizeThumbCacheKey(url) {
  const raw = String(url || "").trim();
  if (!raw || raw.startsWith("data:")) return raw;
  if (raw.includes("/media/remote/thumb")) {
    try {
      const parsed = new URL(raw, "http://localhost");
      const inner = parsed.searchParams.get("url");
      if (inner) return inner;
    } catch {
      const m = raw.match(/[?&]url=([^&]+)/);
      if (m && m[1]) {
        try {
          return decodeURIComponent(m[1]);
        } catch {
          return m[1];
        }
      }
    }
  }
  return raw
    .replace(/([?&])(?:_r|token)=[^&]*(&?)/g, (_, lead, trail) => (trail ? lead : ""))
    .replace(/[?&]$/, "");
}

function _ensurePersistedThumbKeys() {
  if (_persistedThumbKeys !== null) return _persistedThumbKeys;
  const set = new Set();
  try {
    const raw = localStorage.getItem(THUMB_CACHE_INDEX_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        for (const item of arr) {
          const clean = String(item || "").trim();
          if (clean) set.add(clean);
          if (set.size >= MAX_PERSISTED_THUMB_KEYS) break;
        }
      }
    }
  } catch {
    // Ignore storage failures
  }
  _persistedThumbKeys = set;
  return set;
}

function _schedulePersistedThumbFlush() {
  if (_persistedThumbSaveTimer !== null) return;
  _persistedThumbSaveTimer = setTimeout(() => {
    _persistedThumbSaveTimer = null;
    try {
      const set = _ensurePersistedThumbKeys();
      localStorage.setItem(THUMB_CACHE_INDEX_KEY, JSON.stringify([...set].slice(-MAX_PERSISTED_THUMB_KEYS)));
    } catch {
      // Ignore quota or storage errors
    }
  }, THUMB_CACHE_FLUSH_MS);
}

function _rememberLoadedThumb(url) {
  if (!url || url.startsWith("data:") || url.includes("/assets/aether-icon.svg")) return;
  const key = _normalizeThumbCacheKey(url);
  if (!key) return;
  if (_loadedThumbUrls.has(key)) {
    _loadedThumbUrls.delete(key);
  }
  _loadedThumbUrls.add(key);
  while (_loadedThumbUrls.size > MAX_LOADED_THUMB_URLS) {
    const oldest = _loadedThumbUrls.values().next().value;
    if (oldest === undefined) break;
    _loadedThumbUrls.delete(oldest);
  }
  const persisted = _ensurePersistedThumbKeys();
  const existed = persisted.has(key);
  if (existed) persisted.delete(key);
  persisted.add(key);
  while (persisted.size > MAX_PERSISTED_THUMB_KEYS) {
    const oldest = persisted.values().next().value;
    if (oldest === undefined) break;
    persisted.delete(oldest);
  }
  if (!existed) {
    _schedulePersistedThumbFlush();
  }
}

export function isThumbLoaded(url) {
  const key = _normalizeThumbCacheKey(url);
  return Boolean(key && _loadedThumbUrls.has(key));
}

export function markThumbLoaded(url) {
  _rememberLoadedThumb(url);
}

function _isImgInFlight(img) {
  for (const entry of _inFlightEntries) {
    if (entry.img === img) return true;
  }
  return false;
}

function _getLazyImgObserver() {
  if (typeof IntersectionObserver === "undefined") return null;
  const rootEl = document.getElementById("view-container") || null;
  if (_lazyImgObserver && _lazyImgObserverRoot === rootEl) {
    return _lazyImgObserver;
  }
  if (_lazyImgObserver) {
    _lazyImgObserver.disconnect();
    _lazyImgObserver = null;
  }
  _lazyImgObserverRoot = rootEl;
  _lazyImgObserver = new IntersectionObserver(
    (entries) => {
      let queuedAny = false;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const img = entry.target;
        _lazyImgObserver?.unobserve(img);
        _lazyObservedSet.delete(img);
        if (!img || !img.isConnected) continue;
        img.decoding = "async";
        img.loading = "eager";
        _enqueueImage(img, false);
        queuedAny = true;
      }
      if (queuedAny) {
        _pumpImageQueue();
      }
    },
    { root: rootEl, rootMargin: "320px 0px" }
  );
  return _lazyImgObserver;
}

function _applyMonogramFallback(img, box) {
  const initials = String(img.dataset.fallbackInitials || "").trim().slice(0, 2);
  if (!initials) return false;
  const wrap = img.parentElement || box;
  if (!wrap) return false;
  wrap.classList.remove("is-skeleton");
  wrap.classList.add("is-monogram", "is-loaded");
  if (box && box !== wrap) {
    box.classList.remove("is-skeleton");
    box.classList.add("is-monogram", "is-loaded");
  }
  let monoClass = "umbra-quick-monogram";
  if (wrap.classList.contains("umbra-rank-spotlight-media")) {
    monoClass = "umbra-rank-spotlight-mono";
  } else if (wrap.classList.contains("rank-thumb") || wrap.classList.contains("umbra-pulse-artist-avatar")) {
    monoClass = "rank-monogram";
  } else if (wrap.classList.contains("artist-avatar")) {
    monoClass = "artist-avatar-monogram";
  }
  const span = document.createElement("span");
  span.className = monoClass;
  span.setAttribute("aria-hidden", "true");
  span.textContent = initials;
  img.replaceWith(span);
  return true;
}

function _appendCacheBuster(url, tag) {
  if (!url || url.startsWith("data:")) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}_r=${encodeURIComponent(String(tag))}`;
}

function _reapDetachedInFlight() {
  for (const entry of [..._inFlightEntries]) {
    if (!entry.img || !entry.img.isConnected) {
      entry.release();
    }
  }
}

function _enqueueImage(img, highPriority = false) {
  if (!img || !img.isConnected || _imgQueuedSet.has(img)) return;
  _imgQueuedSet.add(img);
  if (highPriority) {
    _imgHighQueue.push(img);
  } else {
    _imgQueue.push(img);
  }
}

function _pumpImageQueue() {
  _reapDetachedInFlight();
  while (_imgInFlight < MAX_CONCURRENT_IMAGES && (_imgHighQueue.length > 0 || _imgQueue.length > 0)) {
    const img = _imgHighQueue.length > 0 ? _imgHighQueue.shift() : _imgQueue.shift();
    if (img) _imgQueuedSet.delete(img);
    if (!img || !img.isConnected) continue;
    const baseSrc = img.dataset.baseSrc || img.dataset.src || img.getAttribute("src") || "";
    if (!baseSrc) continue;
    const normKey = _normalizeThumbCacheKey(baseSrc);
    const attempt = Number(img.dataset.retryCount || 0);
    const loadSrc = attempt > 0 ? _appendCacheBuster(baseSrc, `${attempt}-${Date.now() % 10000}`) : baseSrc;

    _imgInFlight += 1;
    let settled = false;
    let watchdog = null;
    const entry = { img, release: () => {} };

    const finish = () => {
      if (settled) return;
      settled = true;
      if (watchdog !== null) {
        clearTimeout(watchdog);
        watchdog = null;
      }
      img.removeEventListener("load", onLoad);
      img.removeEventListener("error", onError);
      _inFlightEntries.delete(entry);
      _imgInFlight = Math.max(0, _imgInFlight - 1);
      _pumpImageQueue();
    };
    entry.release = finish;
    _inFlightEntries.add(entry);

    const box = img.closest(".remote-img-box");
    const onLoad = () => {
      _failedRemoteImgs.delete(img);
      _rememberLoadedThumb(baseSrc);
      img.dataset.retryCount = "0";
      img.classList.remove("aether-fallback-mark", "is-pending");
      img.dataset.remoteImg = "1";
      if (box) {
        box.classList.remove("is-skeleton", "is-fallback");
        box.classList.add("is-loaded");
      }
      finish();
    };

    const onError = () => {
      finish();
      if (!img.isConnected) return;

      const curAttempt = Number(img.dataset.retryCount || 0);
      if (curAttempt < 2) {
        const nextAttempt = curAttempt + 1;
        img.dataset.retryCount = String(nextAttempt);
        const delayMs = nextAttempt === 1 ? 450 : 1100;
        setTimeout(() => {
          if (img.isConnected && img.dataset.baseSrc) {
            _enqueueImage(img, true);
            _pumpImageQueue();
          }
        }, delayMs);
        return;
      }

      _loadedThumbUrls.delete(normKey);

      const retryArtist = String(img.dataset.artistRetry || "").trim();
      if (retryArtist) {
        const artistKey = retryArtist.toLowerCase();
        if (!_artistRefreshDispatched.has(artistKey)) {
          _artistRefreshDispatched.add(artistKey);
          try {
            window.dispatchEvent(new CustomEvent("aether:artist-thumb-failed", { detail: { name: retryArtist } }));
          } catch {
            // Ignore dispatch failures
          }
        }
      }

      if (img.dataset.fallbackInitials && _applyMonogramFallback(img, box)) {
        return;
      }

      _failedRemoteImgs.add(img);
      if (box) {
        box.classList.remove("is-skeleton");
        box.classList.add("is-fallback", "is-loaded");
      }
      if (!img.dataset.fallbackApplied) {
        img.dataset.fallbackApplied = "1";
        img.classList.add("aether-fallback-mark");
        img.removeAttribute("data-remote-img");
        img.src = "/assets/aether-icon.svg";
      }
    };

    watchdog = setTimeout(() => {
      if (!settled) onError();
    }, IMG_LOAD_TIMEOUT_MS);

    img.addEventListener("load", onLoad, { once: true });
    img.addEventListener("error", onError, { once: true });

    if (img.getAttribute("src") === loadSrc && img.complete && img.naturalWidth > 0) {
      onLoad();
      continue;
    }
    img.loading = "eager";
    img.src = loadSrc;
  }
}

export function bindRemoteImages(root, { eager = false } = {}) {
  if (!root) return;
  _reapDetachedInFlight();
  const persisted = _ensurePersistedThumbKeys();
  const vc = document.getElementById("view-container");
  const vcRect = vc ? vc.getBoundingClientRect() : null;
  root.querySelectorAll("img[data-remote-img]").forEach((img) => {
    if (!img.decoding) {
      img.decoding = "async";
    }
    const baseSrc = img.dataset.baseSrc || img.dataset.src || img.getAttribute("src") || "";
    if (!baseSrc) return;
    img.dataset.baseSrc = baseSrc;
    const normKey = _normalizeThumbCacheKey(baseSrc);
    const box = img.closest(".remote-img-box");

    if (img.dataset.imgBound === "1") {
      if (eager && _lazyObservedSet.has(img)) {
        _lazyImgObserver?.unobserve(img);
        _lazyObservedSet.delete(img);
        img.decoding = "async";
        img.loading = "eager";
        _enqueueImage(img, true);
        return;
      }
      const needsHeal =
        !img.dataset.fallbackApplied &&
        !_lazyObservedSet.has(img) &&
        !_imgQueuedSet.has(img) &&
        !_isImgInFlight(img) &&
        (!img.getAttribute("src") || (img.complete && img.naturalWidth === 0));
      if (needsHeal) {
        img.decoding = "async";
        img.loading = "eager";
        _enqueueImage(img, true);
      }
      return;
    }
    img.dataset.imgBound = "1";

    if (img.getAttribute("src") === baseSrc && img.complete && img.naturalWidth > 0) {
      _rememberLoadedThumb(baseSrc);
      if (box) {
        box.classList.remove("is-skeleton", "is-fallback");
        box.classList.add("is-loaded");
      }
      img.classList.remove("is-pending");
      return;
    }

    if (_loadedThumbUrls.has(normKey)) {
      img.decoding = "async";
      img.loading = "eager";
      img.src = baseSrc;
      if (img.complete && img.naturalWidth > 0) {
        if (box) {
          box.classList.remove("is-skeleton", "is-fallback");
          box.classList.add("is-loaded");
        }
        img.classList.remove("is-pending");
        return;
      }
      img.addEventListener(
        "load",
        () => {
          _rememberLoadedThumb(baseSrc);
          if (box) {
            box.classList.remove("is-skeleton", "is-fallback");
            box.classList.add("is-loaded");
          }
          img.classList.remove("is-pending");
        },
        { once: true }
      );
      img.addEventListener(
        "error",
        () => {
          _loadedThumbUrls.delete(normKey);
          if (img.isConnected) {
            _enqueueImage(img, true);
            _pumpImageQueue();
          }
        },
        { once: true }
      );
      return;
    }

    const canDefer =
      !eager &&
      img.dataset.lazyCover === "1" &&
      !persisted.has(normKey) &&
      typeof IntersectionObserver !== "undefined" &&
      Boolean(vc && img.closest("#view-container"));

    if (canDefer) {
      let nearViewport = false;
      if (vcRect) {
        const r = img.getBoundingClientRect();
        if ((r.width > 0 || r.height > 0) && r.top <= vcRect.bottom + 360 && r.bottom >= vcRect.top - 360) {
          nearViewport = true;
        }
      }
      if (!nearViewport) {
        img.loading = "lazy";
        const observer = _getLazyImgObserver();
        if (observer) {
          _lazyObservedSet.add(img);
          observer.observe(img);
          return;
        }
      }
    }

    img.loading = "eager";
    _enqueueImage(img, true);
  });
  _pumpImageQueue();
}

export function promoteVisibleImages(root = document.getElementById("view-container"), { forceAll = false } = {}) {
  if (!root) return;
  _reapDetachedInFlight();
  const vc = document.getElementById("view-container");
  const vcRect = vc ? vc.getBoundingClientRect() : null;
  let queuedAny = false;
  root.querySelectorAll("img[data-remote-img]").forEach((img) => {
    if (!img || !img.isConnected || img.dataset.fallbackApplied === "1") return;
    const baseSrc = img.dataset.baseSrc || img.dataset.src || img.getAttribute("src") || "";
    if (!baseSrc) return;
    if (!img.dataset.baseSrc) img.dataset.baseSrc = baseSrc;
    if (!forceAll && vcRect) {
      const r = img.getBoundingClientRect();
      const hasBox = r.width > 0 || r.height > 0;
      if (hasBox && (r.top > vcRect.bottom + 420 || r.bottom < vcRect.top - 420)) {
        return;
      }
    }
    const isLazy = _lazyObservedSet.has(img);
    const missingOrBroken = !img.getAttribute("src") || (img.complete && img.naturalWidth === 0);
    if (!isLazy && !missingOrBroken) return;
    if (_isImgInFlight(img) || _imgQueuedSet.has(img)) return;
    if (isLazy) {
      _lazyImgObserver?.unobserve(img);
      _lazyObservedSet.delete(img);
    }
    img.decoding = "async";
    img.loading = "eager";
    if (!img.dataset.retryCount) img.dataset.retryCount = "0";
    _enqueueImage(img, true);
    queuedAny = true;
  });
  if (queuedAny) {
    _pumpImageQueue();
  }
}

export function retryFailedRemoteImages() {
  for (const img of [..._failedRemoteImgs]) {
    _failedRemoteImgs.delete(img);
    if (!img || !img.isConnected || !img.dataset.baseSrc) continue;
    const box = img.closest(".remote-img-box");
    if (box) {
      box.classList.remove("is-fallback", "is-loaded");
      box.classList.add("is-skeleton");
    }
    delete img.dataset.fallbackApplied;
    img.classList.remove("aether-fallback-mark");
    img.dataset.remoteImg = "1";
    img.dataset.retryCount = "1";
    _enqueueImage(img);
  }
  _pumpImageQueue();
}

const GENERIC_ARTIST_CHANNEL_RE =
  /(?:relajante|tranquil[oa]|\bsuave\b|\bchill(?:out)?\b|\blofi\b|\blo-fi\b|\bcoffee\b|\bcafe\b|\bcafeteria\b|\brainy\b|\brain\b|\bsleep\b|\bdormir\b|\bstudy\b|\bestudiar\b|\bambient\b|\bmeditation\b|\bmeditacion\b|\byoga\b|\bspa\b|\bmusic zone\b|\bjazz club\b|\bsmooth jazz\b|\bbossa\b|\blounge\b|\bwhite noise\b|\bnature sounds\b|\bbackground music\b|\bpiano music\b|\binstrumental\b|\bgreatest hits\b|\btop hits\b|\bbest of\b|\bcompilation\b|\bplaylist\b|\bradio\b|\bsoundscapes?\b|\bsoothing\b|\bcalm music\b|\bpeaceful\b|\bmusica\b|\bcanciones\b|\bsonidos\b|\bkaraoke\b|\btribute\b|\bcover band\b|\bnightcore\b|\bslowed\b|\b8d audio\b|\bbgm\b|\bsounds of\b|\bbeats to\b|^artista\s|^music\s|^relaxing\s|^jazz\s|^piano\s)/i;

export function isRealArtistName(raw) {
  const s = String(raw || "").trim();
  if (s.length < 2 || s.length > 44) return false;
  if (s.split(/\s+/).length > 5) return false;
  const asciiLower = s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (
    asciiLower === "artista desconocido" ||
    asciiLower === "unknown artist" ||
    asciiLower === "various artists" ||
    asciiLower === "varios artistas" ||
    asciiLower === "top music" ||
    asciiLower === "topic" ||
    asciiLower === "soundtrack"
  ) {
    return false;
  }
  return !GENERIC_ARTIST_CHANNEL_RE.test(asciiLower);
}

const CLEAN_VERSION_RE =
  /(?:[\(\[\-]\s*(?:clean|edited|censored|radio\s*edit)\s*[\)\]]?|\b(?:clean\s+(?:version|edit|radio|mix|ver\.?)|edited\s+version|radio\s+edit|censored(?:\s+version)?|version\s+(?:limpia|censurada)|edicion\s+limpia|sin\s+groserias)\b)/i;

export function isCleanTrackVersion(track) {
  if (!track || typeof track !== "object") return false;
  for (const part of [track.title, track.album]) {
    const norm = String(part || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
    if (norm && CLEAN_VERSION_RE.test(norm)) {
      return true;
    }
  }
  return false;
}

export function setDismissedItems(artists, cards, shouldNotify = true) {
  const norm = (arr) => [
    ...new Set(
      (Array.isArray(arr) ? arr : [])
        .map((v) => String(v || "").trim().toLowerCase())
        .filter((v) => v && v.length <= 80)
    ),
  ].slice(0, 128);
  state.dismissedArtists = norm(artists);
  state.dismissedCards = norm(cards);
  if (shouldNotify) {
    notify("dismissed");
  }
}

export function isArtistDismissed(name) {
  const key = String(name || "").trim().toLowerCase();
  return Boolean(key && state.dismissedArtists.includes(key));
}

export function isCardDismissed(cardId) {
  const key = String(cardId || "").trim().toLowerCase();
  return Boolean(key && state.dismissedCards.includes(key));
}

export function extractPrimaryArtist(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|;|\bx\b)\s*/i)[0]?.trim() || "";
  return isRealArtistName(s) ? s : "";
}

export function getHomeFollowedArtists() {
  return (state.followedArtists || [])
    .map((item) => {
      const name = String(item?.name || "").trim();
      if (!name) return null;
      const meta = state.artistSpotlights.get(name.toLowerCase());
      return {
        name: meta?.name || name,
        query: name,
        browseId: item.browseId || meta?.browseId || "",
        thumbnailUrl: item.thumbnailUrl || meta?.thumbnailUrl || "",
      };
    })
    .filter(Boolean);
}

export function getHomeRecommendedArtists(limit = 18) {
  const followedNames = new Set(
    (state.followedArtists || []).map((a) => String(a?.name || "").trim().toLowerCase()).filter(Boolean)
  );
  const followedIds = new Set(
    (state.followedArtists || []).map((a) => String(a?.browseId || "").trim().toLowerCase()).filter(Boolean)
  );

  const result = [];
  const seen = new Set();
  const candidates = [...(state.recentArtists || []), ...DEFAULT_SEED_ARTISTS];
  for (const raw of candidates) {
    const name = String(raw || "").trim();
    if (!name || !isRealArtistName(name) || isArtistDismissed(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key) || followedNames.has(key)) continue;
    seen.add(key);
    const meta = state.artistSpotlights.get(key);
    const bid = String(meta?.browseId || "").trim();
    if (bid && followedIds.has(bid.toLowerCase())) continue;
    const resolvedName = meta?.name || name;
    if (!isRealArtistName(resolvedName) || isArtistDismissed(resolvedName)) continue;
    result.push({
      name: resolvedName,
      query: name,
      browseId: bid,
      thumbnailUrl: meta?.thumbnailUrl || "",
    });
    if (result.length >= limit) break;
  }
  return result;
}

export function getRecommendedArtists(limit = 18) {
  const result = [];
  const seen = new Set();
  for (const item of [...getHomeFollowedArtists(), ...getHomeRecommendedArtists(limit)]) {
    const key = item.query.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= limit) break;
  }
  return result;
}

const HOME_CACHE_STORAGE_KEY = "aether.homeCache.v1";

export function hydrateHomeCache() {
  if (state.homeCacheHydrated) return;
  state.homeCacheHydrated = true;
  try {
    const raw = localStorage.getItem(HOME_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;

    if (Array.isArray(parsed.artistSpotlights) && parsed.artistSpotlights.length > 0) {
      for (const entry of parsed.artistSpotlights) {
        if (!entry || typeof entry !== "object" || !entry.name) continue;
        const clean = {
          name: String(entry.name),
          query: String(entry.query || entry.name),
          browseId: String(entry.browseId || ""),
          thumbnailUrl: String(entry.thumbnailUrl || ""),
        };
        if (clean.query) state.artistSpotlights.set(clean.query.toLowerCase(), clean);
        state.artistSpotlights.set(clean.name.toLowerCase(), clean);
      }
      state.homeArtistsFetched = true;
    }

    if (Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0) {
      const hitMap = new Map(
        parsed.recommendations.filter((r) => r && r.id).map((r) => [r.id, r])
      );
      state.recommendations = state.recommendations.map((base) => {
        const hit = hitMap.get(base.id);
        if (!hit) return base;
        return {
          ...base,
          playlistId: hit.playlistId || base.playlistId || "",
          thumbnailUrl: hit.thumbnailUrl || base.thumbnailUrl || "",
        };
      });
      if (state.recommendations.some((r) => Boolean(r.thumbnailUrl))) {
        state.homeRecsFetched = true;
      }
    }

    if (Array.isArray(parsed.followedReleases) && parsed.followedReleases.length > 0) {
      state.followedReleases = parsed.followedReleases
        .filter((r) => r && r.browseId && r.title)
        .slice(0, 12);
    }
  } catch {
    // Ignore corrupted or unavailable localStorage
  }
}

export function saveHomeCache() {
  try {
    const spotlights = [];
    const seen = new Set();
    for (const entry of state.artistSpotlights.values()) {
      if (!entry?.name || !entry?.thumbnailUrl) continue;
      const key = String(entry.query || entry.name).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      spotlights.push({
        name: entry.name,
        query: entry.query || entry.name,
        browseId: entry.browseId || "",
        thumbnailUrl: entry.thumbnailUrl,
      });
      if (spotlights.length >= 40) break;
    }

    const recommendations = (state.recommendations || [])
      .filter((r) => r?.id && (r.thumbnailUrl || r.playlistId))
      .map((r) => ({
        id: r.id,
        playlistId: r.playlistId || "",
        thumbnailUrl: r.thumbnailUrl || "",
      }));

    const payload = {
      updatedAt: Date.now(),
      artistSpotlights: spotlights,
      recommendations,
      followedReleases: (state.followedReleases || []).slice(0, 12),
    };
    localStorage.setItem(HOME_CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota or storage errors
  }
}

export function pickNextExploreCover(pool, lastUrl = "", rng = Math.random) {
  const unique = [];
  const seen = new Set();
  if (Array.isArray(pool)) {
    for (const raw of pool) {
      const url = String(raw || "").trim();
      if (url && !seen.has(url)) {
        seen.add(url);
        unique.push(url);
      }
    }
  }
  if (unique.length === 0) return "";
  if (unique.length === 1) return unique[0];
  const prev = String(lastUrl || "").trim();
  const candidates = prev ? unique.filter((u) => u !== prev) : unique;
  const source = candidates.length > 0 ? candidates : unique;
  const idx = Math.floor(rng() * source.length);
  return source[Math.max(0, Math.min(source.length - 1, idx))];
}

export function rotateExploreCategoryCovers(categories = null) {
  const list = Array.isArray(categories)
    ? categories
    : [...(state.exploreMoods || []), ...(state.exploreGenres || [])];
  if (list.length === 0) return;

  let changed = false;
  for (const cat of list) {
    if (!cat || typeof cat !== "object") continue;
    const pool = [];
    const seen = new Set();
    if (Array.isArray(cat.thumbnailUrls)) {
      for (const raw of cat.thumbnailUrls) {
        const u = String(raw || "").trim();
        if (u && !seen.has(u)) {
          seen.add(u);
          pool.push(u);
        }
      }
    }
    const cur = String(cat.thumbnailUrl || "").trim();
    if (cur && !seen.has(cur)) {
      seen.add(cur);
      pool.push(cur);
    }
    if (pool.length === 0) continue;

    const key = String(cat.params || cat.title || "").trim();
    const prev = (key && state.exploreLastCoverByKey.get(key)) || cur;
    const next = pickNextExploreCover(pool, prev);
    cat.thumbnailUrls = pool;
    cat.thumbnailUrl = next;
    if (key && next) {
      state.exploreLastCoverByKey.set(key, next);
      changed = true;
    }
  }

  if (changed) {
    saveExploreLastCovers(state.exploreLastCoverByKey);
  }
}

export function mergeExploreCategoryCovers(params, title, urls) {
  if (!Array.isArray(urls) || urls.length === 0) return;
  const targetParams = String(params || "").trim();
  const targetTitle = String(title || "").trim().toLowerCase();
  const all = [...(state.exploreMoods || []), ...(state.exploreGenres || [])];
  const cat = all.find(
    (c) =>
      c &&
      ((targetParams && String(c.params || "").trim() === targetParams) ||
        (targetTitle && String(c.title || "").trim().toLowerCase() === targetTitle))
  );
  if (!cat) return;

  const pool = [];
  const seen = new Set();
  const push = (raw) => {
    const u = String(raw || "").trim();
    if (u && !seen.has(u) && pool.length < 16) {
      seen.add(u);
      pool.push(u);
    }
  };
  if (Array.isArray(cat.thumbnailUrls)) {
    cat.thumbnailUrls.forEach(push);
  }
  push(cat.thumbnailUrl);
  urls.forEach(push);
  if (pool.length > 0) {
    cat.thumbnailUrls = pool;
    if (!cat.thumbnailUrl) {
      cat.thumbnailUrl = pool[0];
    }
  }
}

const OBVIOUS_COVER_RE = /\b(cover|tribute|karaoke|instrumental|piano version|guitar cover|drum cover|vocal cover|violin cover|lullaby|8d audio|nightcore|sped up|slowed|reverb)\b/i;

export function normalizeTrackCoreTitle(rawTitle) {
  let s = String(rawTitle ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  // Strip bracketed/parenthesized tags: (Acoustic), [Live], (Official Video), etc.
  s = s.replace(/\s*[\(\[\{][^\)\]\}]*[\)\]\}]\s*/g, " ");
  // Strip trailing feat./ft.
  s = s.replace(/\s+\b(?:feat|ft|featuring)\b\.?.*$/i, " ");
  // Strip trailing version/cover descriptor after -, /, or |
  s = s.replace(/\s*[-–—/|]\s*(?:cover|acoustic|acustico|acústico|live|en vivo|remix|remaster(?:ed)?|radio edit|edit|version|versión|karaoke|instrumental|tribute|demo|unplugged|session|slowed|sped up|nightcore).*$/i, " ");
  return s.replace(/[^a-z0-9]+/g, " ").trim();
}

export function isObviousCoverTrack(title, album = "") {
  const joined = `${String(title || "")} ${String(album || "")}`;
  return OBVIOUS_COVER_RE.test(joined);
}

export function isSameSongOrCover(seedTitle, candTitle, candAlbum = "") {
  const seedCore = normalizeTrackCoreTitle(seedTitle);
  const candCore = normalizeTrackCoreTitle(candTitle);
  if (!seedCore || !candCore) return false;
  if (seedCore === candCore) return true;
  if (seedCore.length >= 6 && (candCore.includes(seedCore) || seedCore.includes(candCore))) {
    return true;
  }
  const seedTokens = [...new Set(seedCore.split(" ").filter((w) => w.length >= 3))];
  if (seedTokens.length >= 3) {
    const candSet = new Set(candCore.split(" ").filter((w) => w.length >= 3));
    let shared = 0;
    for (const tok of seedTokens) {
      if (candSet.has(tok)) shared += 1;
    }
    if (shared / seedTokens.length >= 0.8) return true;
  }
  if (isObviousCoverTrack(candTitle, candAlbum)) return true;
  return false;
}

function getPrimaryArtistKey(artist) {
  return String(artist || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b)\s*/i)[0]
    .trim();
}

export function filterDiverseRelatedTracks(candidates, seedTrack = null, existingTracks = [], maxCount = 12) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length === 0) return [];

  const seedId = seedTrack ? (seedTrack.isRemote ? seedTrack.videoId : seedTrack.id) : "";
  const seedTitle = String(seedTrack?.title || "");
  const seedArtistKey = getPrimaryArtistKey(seedTrack?.artist || "");

  const existingIds = new Set();
  const existingTitles = new Set();
  for (const t of Array.isArray(existingTracks) ? existingTracks : []) {
    if (!t) continue;
    const tid = t.isRemote ? t.videoId : t.id;
    if (tid) existingIds.add(tid);
    const core = normalizeTrackCoreTitle(t.title);
    if (core) existingTitles.add(core);
  }
  if (seedId) existingIds.add(seedId);
  const seedCore = normalizeTrackCoreTitle(seedTitle);
  if (seedCore) existingTitles.add(seedCore);

  const pool = [];
  const seenTitles = new Set();
  const seenIds = new Set();
  for (const tr of list) {
    if (!tr) continue;
    const cid = tr.videoId || tr.id || "";
    if (!cid || existingIds.has(cid) || seenIds.has(cid)) continue;
    if (isObviousCoverTrack(tr.title, tr.album)) continue;
    if (seedTitle && isSameSongOrCover(seedTitle, tr.title, tr.album)) continue;
    const core = normalizeTrackCoreTitle(tr.title);
    if (!core || existingTitles.has(core) || seenTitles.has(core)) continue;
    seenIds.add(cid);
    seenTitles.add(core);
    pool.push(tr);
  }

  // Cap per-artist occurrences and greedily interleave so consecutive tracks vary artist
  const artistCounts = new Map();
  const remaining = [...pool];
  const result = [];
  let prevArtist = seedArtistKey;

  while (remaining.length > 0 && result.length < maxCount) {
    let pickIdx = remaining.findIndex((tr) => {
      const ak = getPrimaryArtistKey(tr.artist);
      const cap = ak && ak === seedArtistKey ? 2 : 3;
      const used = artistCounts.get(ak) || 0;
      return used < cap && (!prevArtist || ak !== prevArtist);
    });
    if (pickIdx < 0) {
      pickIdx = remaining.findIndex((tr) => {
        const ak = getPrimaryArtistKey(tr.artist);
        const cap = ak && ak === seedArtistKey ? 2 : 3;
        return (artistCounts.get(ak) || 0) < cap;
      });
    }
    if (pickIdx < 0) break;
    const [picked] = remaining.splice(pickIdx, 1);
    const ak = getPrimaryArtistKey(picked.artist);
    artistCounts.set(ak, (artistCounts.get(ak) || 0) + 1);
    prevArtist = ak;
    result.push(picked);
  }

  return result;
}

function escapeAttrHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const UNKNOWN_ARTIST_NAMES = new Set([
  "artista desconocido",
  "unknown artist",
  "unknown",
  "desconocido",
  "various artists",
  "varios artistas",
]);

const ARTIST_SPLIT_RE = /(\s*,\s*|\s*;\s*|\s+&\s+|\s+(?:feat\.?|ft\.?|featuring)\s+|\s+[x×]\s+)/i;

export function parseArtistSegments(rawArtist) {
  const raw = String(rawArtist ?? "").trim();
  if (!raw) return [];
  const parts = raw.split(ARTIST_SPLIT_RE);
  const segments = [];
  for (let i = 0; i < parts.length; i += 1) {
    const text = parts[i];
    if (!text) continue;
    if (i % 2 === 1) {
      segments.push({ type: "sep", text });
    } else {
      const cleaned = text.trim();
      const lower = cleaned.toLowerCase();
      const clickable =
        cleaned.length > 0 &&
        !UNKNOWN_ARTIST_NAMES.has(lower) &&
        (typeof isRealArtistName === "function" ? isRealArtistName(cleaned) : true);
      if (clickable) {
        segments.push({ type: "artist", text });
      } else {
        segments.push({ type: "sep", text });
      }
    }
  }
  return segments;
}

export function renderArtistLinksHtml(rawArtist) {
  const segments = parseArtistSegments(rawArtist);
  if (segments.length === 0) {
    return escapeAttrHtml(String(rawArtist ?? ""));
  }
  return segments
    .map((seg) => {
      if (seg.type !== "artist") {
        return escapeAttrHtml(seg.text);
      }
      const trimmed = seg.text.trim();
      const leading = seg.text.slice(0, seg.text.indexOf(trimmed));
      const trailing = seg.text.slice(seg.text.indexOf(trimmed) + trimmed.length);
      return `${escapeAttrHtml(leading)}<button type="button" class="artist-inline-link" data-open-artist="${escapeAttrHtml(trimmed)}">${escapeAttrHtml(trimmed)}</button>${escapeAttrHtml(trailing)}`;
    })
    .join("");
}

export function extractReleaseArtistName(item, fallback = "") {
  const clean = (val) => {
    const s = String(val ?? "").trim();
    if (!s || s.toLowerCase() === "undefined" || s.toLowerCase() === "null") return "";
    return s;
  };
  if (item && typeof item === "object") {
    if (typeof item.artist === "string") {
      const s = clean(item.artist);
      if (s) return s;
    } else if (item.artist && typeof item.artist === "object") {
      const s = clean(item.artist.name);
      if (s) return s;
    }
    const byName = clean(item.artistName) || clean(item.albumArtist);
    if (byName) return byName;
    if (Array.isArray(item.artists) && item.artists.length > 0) {
      const joined = item.artists
        .map((a) => (typeof a === "string" ? clean(a) : clean(a?.name)))
        .filter(Boolean)
        .join(", ");
      if (joined) return joined;
    }
    const byAuthor =
      typeof item.author === "string" ? clean(item.author) : clean(item.author?.name);
    if (byAuthor) return byAuthor;
    const byOwner =
      typeof item.owner === "string" ? clean(item.owner) : clean(item.owner?.name);
    if (byOwner) return byOwner;
    if (Array.isArray(item.tracks) && item.tracks.length > 0) {
      const fromTrack = extractReleaseArtistName(item.tracks[0], "");
      if (fromTrack) return fromTrack;
    }
    const byChannel = clean(item.channel) || clean(item.uploader);
    if (byChannel) return byChannel;
  }
  return clean(fallback);
}

export function normalizeReleaseType(rawType, trackCount = 0) {
  const count = Math.max(0, Math.floor(Number(trackCount) || 0));
  if (count === 1) return "single";
  if (count >= 2) return "album";
  const s = String(rawType || "").trim().toLowerCase();
  if (s.includes("album") || s.includes("álbum") || s === "ep" || /\bep\b/.test(s)) {
    return "album";
  }
  if (s.includes("single") || s.includes("sencillo")) return "single";
  return "single";
}

export function formatReleaseTypeLabel(rawType, trackCount = 0) {
  return normalizeReleaseType(rawType, trackCount) === "album" ? "Álbum" : "Single";
}

export function formatReleaseTrackCount(trackCount, rawType = "") {
  const n = Math.max(0, Math.floor(Number(trackCount) || 0));
  if (n <= 1 || normalizeReleaseType(rawType, n) === "single") return "";
  return `${n} canciones`;
}

export function formatSongCountLabel(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return `${n} ${n === 1 ? "canción" : "canciones"}`;
}

const UMBRA_EXCLUDED_SCRIPT_RE =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F\u0D80-\u0DFF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const UMBRA_EXCLUDED_KEYWORD_RE =
  /\b(?:bollywood|punjabi|bhojpuri|hindi|haryanvi|rajasthani|gujarati|marathi|tamil|telugu|kannada|malayalam|bengali|desi|t-series|t series|zee music|saregama|tips official|yrf|yash raj|speed records|white hill music|arabic|arab pop|nasheed|qawwali|bhajan|kirtan|devotional|aarti|mantra|chalisa|ghazal|lollywood|khaleeji)\b/i;

export function isAllowedUmbraCatalogItem(item) {
  if (!item) return false;
  const fields = [
    item.title,
    item.artist,
    item.artistName,
    item.album,
    item.subtitle,
    item.description,
    item.author,
  ];
  const haystack = fields.filter(Boolean).join(" ").trim();
  if (!haystack) return true;
  if (UMBRA_EXCLUDED_SCRIPT_RE.test(haystack)) return false;
  if (UMBRA_EXCLUDED_KEYWORD_RE.test(haystack)) return false;
  return true;
}

const OFFICIAL_GENERIC_AUTHOR_RE =
  /^(?:various\s+artists?|varios\s+artistas?|youtube\s+music|spotify|apple\s+music|top\s+music|playlist|mix|radio|dj\s+mix|compilation|recopilaci[oó]n|selecci[oó]n(?:\s+curada)?|artista\s+desconocido|unknown\s+artist|soundtrack|topic|charts?|hits?|beats?|sessions?)$/i;

const OFFICIAL_SPAM_SYNTAX_RE = /\|\||[【】《》]/;

const OFFICIAL_SEO_TITLE_RE =
  /(?:new\s+k-?pop\s+songs?|korean\s+new\s+songs?|20\d{2}\s*k-?pop|k-?pop\s*20\d{2}|\btop\s+albums?\b|\bhello\s+20\d{2}\b|\bgoodbye\s+20\d{2}\b|\bnew\s+year(?:'s)?\b|\byear[\s-]?end\b|\belectronic\s+flamenco\b|\bflamenco\s+chill\b|\bdance\s+songs?\b|\bchill\s+pop\b|\byabanc[iı]\b|\bm[uü]zik\b|\bofficial\s+album\b|\bdrama\s+ost\b|\br&b\s+songs?\b|\b(?:new|latest|best|top)\s+(?:pop|rock|latin|hip[\s-]?hop|rap|k-?pop|r&b|dance|edm|chill|korean|spanish|english)\s+(?:songs?|music|tracks?|albums?|hits?)\b|\b20\d{2}\s+(?:pop|rock|latin|hip[\s-]?hop|rap|r&b|dance|edm|chill|music|songs?|hits?|releases?|albums?)\b|\b(?:pop|rock|latin|hip[\s-]?hop|rap|r&b|dance|edm|chill|music|songs?|hits?|releases?|albums?)\s+20\d{2}\b)/i;

const OFFICIAL_SPAM_AUTHOR_RE =
  /(?:toktokmusic|\bvivo\s+music\b|\bwow\s+music\b|\btwinsight\s+music\b|\bfifa\s+sound\b|\bsounds?\b|\bmusic\s+channel\b|\brecords?\s+official\b|\bofficial\s+music\b|\bplaylist\b|\bcharts?\b|\bhits?\b|\bmix\b|\bmuzik\b|\bm[uü]zik\b|\blofi\b|\bchill\b|\brelax\b|\bbeats?\b|\bradio\b|\bsessions?\b|(?:music|beats|records|sounds)$)/i;

const OFFICIAL_NON_RELEASE_TITLE_RE =
  /\b(?:mix|megamix|dj\s*mix|nonstop|non[\s-]?stop|mashup|top\s*\d+|top\s+albums?|charts?|billboard|greatest\s+hits|top\s+hits|pop\s+hits|summer\s+hits|radio\s+hits|\bhits\s+20\d{2}\b|\bhits?\b|best\s+of|lo\s+mejor\s+de|exitos|éxitos|compilation|recopilaci[oó]n|anthology|sessions?|vol\.?\s*\d*|volume\s*\d*|beats?|radio|chill(?:\s+out)?|lofi|lo[\s-]?fi|lounge|ibiza|deep\s+house|tech\s+house|ambient|instrumental|background|relaxing|spa|yoga|acoustic\s+covers?|piano\s+covers?|cafe\s+del\s+mar|electronic\s+flamenco|flamenco\s+chill|hello\s+20\d{2}|goodbye\s+20\d{2}|new\s+year|year[\s-]?end|workout|gym|fitness|running|cardio|party|fiesta|preparty|study\s+music|sleep\s+music|focus\s+music|christmas|navidad|xmas|halloween|valentine|playlist|various\s+artists?|varios\s+artistas?|karaoke|tribute|lullaby|meditation|sped\s+up|slowed|mega\s*bass|chartbusters|vocals?\s*collection)\b/i;

const OFFICIAL_STRICT_NON_RELEASE_RE =
  /\b(?:playlist|megamix|dj\s*mix|nonstop|non[\s-]?stop|top\s*\d+|top\s+albums?|charts?|karaoke|tribute|various\s+artists?|varios\s+artistas?|best\s+of|greatest\s+hits|compilation|recopilaci[oó]n|hello\s+20\d{2}|goodbye\s+20\d{2})\b/i;

const OFFICIAL_NON_RELEASE_TYPES = new Set([
  "playlist",
  "mix",
  "radio",
  "compilation",
  "recopilación",
  "recopilacion",
  "selección",
  "seleccion",
]);

function hasOfficialSpamTitleSyntax(title) {
  const t = String(title || "");
  if (OFFICIAL_SPAM_SYNTAX_RE.test(t)) return true;
  if ((t.match(/\|/g) || []).length > 1) return true;
  if ((t.match(/\//g) || []).length > 1) return true;
  const years = t.match(/\b20\d{2}\b/g);
  if (years && new Set(years).size >= 2) return true;
  return false;
}

export function isOfficialArtistReleaseItem(item, { followedNameSet = null, allowTracks = true } = {}) {
  if (!item || !item.title || !isAllowedUmbraCatalogItem(item)) return false;
  if (item.kind === "playlist" || item.kind === "rec") return false;
  if (item.bucket === "playlist" || item.bucket === "mix") return false;
  const typeLower = String(item.type || "").trim().toLowerCase();
  if (OFFICIAL_NON_RELEASE_TYPES.has(typeLower)) return false;
  if (item.playlistId && !item.browseId && !item.videoId) return false;

  const title = String(item.title || "").trim();
  if (hasOfficialSpamTitleSyntax(title)) return false;

  const rawArtist = extractReleaseArtistName(item);
  if (!rawArtist || OFFICIAL_GENERIC_AUTHOR_RE.test(rawArtist)) return false;
  const primaryArtist =
    extractPrimaryArtist(rawArtist) ||
    rawArtist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|;)\s*/i)[0].trim();
  const followedSet =
    followedNameSet ||
    new Set(
      (Array.isArray(state?.followedArtists) ? state.followedArtists : [])
        .map((a) => String(a?.name || "").trim().toLowerCase())
        .filter(Boolean)
    );
  const isFollowed = Boolean(
    followedSet.has(rawArtist.toLowerCase()) ||
      (primaryArtist && followedSet.has(primaryArtist.toLowerCase()))
  );
  if (!isFollowed) {
    if (
      OFFICIAL_SPAM_AUTHOR_RE.test(rawArtist) ||
      (primaryArtist && OFFICIAL_SPAM_AUTHOR_RE.test(primaryArtist))
    ) {
      return false;
    }
    if (!isRealArtistName(primaryArtist) && !(primaryArtist.length === 1 && item.browseId)) {
      return false;
    }
  }

  if (isFollowed && (item.browseId || item.videoId)) {
    if (OFFICIAL_STRICT_NON_RELEASE_RE.test(title)) return false;
  } else {
    if (OFFICIAL_SEO_TITLE_RE.test(title)) return false;
    if (OFFICIAL_NON_RELEASE_TITLE_RE.test(title)) return false;
  }

  if (!allowTracks) {
    if (typeLower === "single" || typeLower === "canción" || typeLower === "cancion") return false;
    if (!item.browseId && typeLower !== "álbum" && typeLower !== "album") return false;
  }
  return true;
}
