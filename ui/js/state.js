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

export const THEME_PRESETS = [
  { id: "aether-violet", label: "Violeta Aether", swatch: "#a78bfa" },
  { id: "midnight-blue", label: "Azul Medianoche", swatch: "#60a5fa" },
  { id: "emerald-noir", label: "Esmeralda Nocturna", swatch: "#34d399" },
  { id: "crimson-dusk", label: "Carmesí", swatch: "#fb7185" },
  { id: "obsidian-mono", label: "Obsidiana", swatch: "#e2e8f0" },
];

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
  suggestionsOpen: false,
  suggestionsLoading: false,

  remoteQuery: "",
  remoteResolvedQuery: "",
  remoteTopArtist: null,
  remoteResults: [],
  remoteProvider: "",
  remoteLoading: false,
  remoteError: "",

  exploreMoods: [],
  exploreGenres: [],
  explorePlaylists: [],
  exploreActiveParams: "",
  exploreActiveTitle: "",
  exploreLoading: false,
  exploreLoaded: false,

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
  loadingArtistName: "",
  launchAtStartup: false,

  theme: "aether-violet",
  downloadPauseSec: 5,
  miniMode: false,
  miniExpanded: false,
  miniPosition: "top",
  immersiveMode: false,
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
