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
];

export const DEFAULT_RECOMMENDATIONS = [
  {
    id: "classical",
    title: "Música Clásica",
    subtitle: "Violín, piano y obras maestras",
    query: "Classical Violin",
  },
  {
    id: "classic-rock",
    title: "Clásicos Rock",
    subtitle: "Himnos atemporales del rock",
    query: "Classic Rock Greatest Hits",
  },
];

export const state = {
  appInfo: null,
  tracks: [],
  tracksById: new Map(),
  playlists: [],

  activeView: "now-playing", // now-playing | remote | library | playlists | playlist-detail
  activePlaylistId: null,
  navHistory: [{ view: "now-playing", playlistId: null }],
  navHistoryIndex: 0,

  nowPlayingTab: "upnext", // upnext | lyrics | similar
  queueContextTitle: "Cola de reproducción",
  autoplay: true,

  filterQuery: "",
  searchSuggestions: [],
  searchSongPreviews: [],
  suggestionsOpen: false,
  suggestionsLoading: false,

  remoteQuery: "",
  remoteResolvedQuery: "",
  remoteTopArtist: null,
  remoteResults: [],
  remoteProvider: "",
  remoteLoading: false,
  remoteError: "",

  activeArtistProfile: null,
  artistProfileLoading: false,
  artistProfileError: "",
  artistProfileKey: "",
  artistProfilesByKey: new Map(),

  recommendations: DEFAULT_RECOMMENDATIONS.map((r) => ({ ...r, playlistId: "", thumbnailUrl: "" })),
  loadingRecommendationId: "",

  lyricsByKey: new Map(),
  lyricsLoading: false,
  relatedByKey: new Map(),
  relatedLoading: false,

  downloads: new Map(), // videoId -> DownloadJob
  savedVideoIds: new Set(),

  recentArtists: [],
  artistSpotlights: new Map(), // lowerName -> { name, query, thumbnailUrl }
  homeArtistsLoading: false,
  homeArtistsFetched: false,
  homeRecsFetched: false,
  loadingArtistName: "",
  launchAtStartup: false,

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

export function getCurrentTrack() {
  if (state.queueIndex < 0 || state.queueIndex >= state.queue.length) {
    return null;
  }
  return state.queue[state.queueIndex] || null;
}

export function buildMediaUrl(track) {
  if (!track || !state.appInfo) return "";
  const base = state.appInfo.mediaBaseUrl || "";
  const token = encodeURIComponent(state.appInfo.sessionToken || "");
  if (track.isRemote && track.videoId) {
    return `${base}/media/remote/stream/${encodeURIComponent(track.videoId)}?token=${token}`;
  }
  return `${base}/media/track/${encodeURIComponent(track.id)}?token=${token}`;
}

export function buildThumbUrl(thumbnailUrl) {
  if (!thumbnailUrl || !state.appInfo) return "";
  const base = state.appInfo.mediaBaseUrl || "";
  const token = encodeURIComponent(state.appInfo.sessionToken || "");
  return `${base}/media/remote/thumb?url=${encodeURIComponent(thumbnailUrl)}&token=${token}`;
}

export function bindRemoteImages(root) {
  if (!root) return;
  root.querySelectorAll("img[data-remote-img]").forEach((img) => {
    const box = img.closest(".remote-img-box");
    const onLoaded = () => {
      if (box) {
        box.classList.remove("is-skeleton");
        box.classList.add("is-loaded");
      }
      img.classList.remove("is-pending");
    };
    const onError = () => {
      if (box) {
        box.classList.remove("is-skeleton");
        box.classList.add("is-fallback", "is-loaded");
      }
      if (!img.dataset.fallbackApplied) {
        img.dataset.fallbackApplied = "1";
        img.className = "aether-fallback-mark";
        img.removeAttribute("data-remote-img");
        img.src = "/assets/aether-icon.svg";
      }
    };

    if (img.complete) {
      if (img.naturalWidth > 0) {
        onLoaded();
      } else {
        onError();
      }
      return;
    }

    img.addEventListener("load", onLoaded, { once: true });
    img.addEventListener("error", onError, { once: true });
  });
}

export function extractPrimaryArtist(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|;|\bx\b)\s*/i)[0]?.trim() || "";
  if (s.length < 2 || s.length > 60) return "";
  const lower = s.toLowerCase();
  if (
    lower === "artista desconocido" ||
    lower === "unknown artist" ||
    lower === "various artists" ||
    lower === "varios artistas"
  ) {
    return "";
  }
  return s;
}

export function getRecommendedArtists(limit = 9) {
  const result = [];
  const seen = new Set();
  const candidates = [...(state.recentArtists || []), ...DEFAULT_SEED_ARTISTS];
  for (const raw of candidates) {
    const name = String(raw || "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = state.artistSpotlights.get(key);
    result.push({
      name: meta?.name || name,
      query: name,
      browseId: meta?.browseId || "",
      thumbnailUrl: meta?.thumbnailUrl || "",
    });
    if (result.length >= limit) break;
  }
  return result;
}
