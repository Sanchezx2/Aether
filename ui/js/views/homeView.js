import { bridge } from "../bridge.js";
import {
  formatPulseDuration,
  getPulseSnapshot,
  resetSessionPulse,
  subscribeSessionPulse,
} from "../sessionPulse.js";
import {
  DEFAULT_SEED_ARTISTS,
  bindRemoteImages,
  buildThumbUrl,
  extractPrimaryArtist,
  extractReleaseArtistName,
  formatReleaseTrackCount,
  formatReleaseTypeLabel,
  formatSongCountLabel,
  getHomeFollowedArtists,
  getHomeRecommendedArtists,
  isAllowedUmbraCatalogItem,
  isArtistDismissed,
  isArtistFollowed,
  isCardDismissed,
  isClassicShelfTheme,
  isOfficialArtistReleaseItem,
  isRealArtistName,
  isThumbLoaded,
  usesEditorialViews,
  markThumbLoaded,
  normalizeReleaseType,
  resolvePlaylistTracks,
  state,
} from "../state.js";

const UMBRA_TOP_RELEASE_CACHE_KEY = "aether.umbraTopReleaseHero.v6";
const UMBRA_RANKED_RELEASES_CACHE_KEY = "aether.umbraRankedReleases.v10";
const UMBRA_RANKED_RELEASES_LEGACY_CACHE_KEYS = [
  "aether.umbraRankedReleases.v5",
  "aether.umbraRankedReleases.v6",
  "aether.umbraRankedReleases.v7",
  "aether.umbraRankedReleases.v8",
  "aether.umbraRankedReleases.v9",
];
const UMBRA_HERO_DAILY_HISTORY_KEY = "aether.umbraHeroDailyHistory.v1";
const UMBRA_TOP_RELEASE_LEGACY_CACHE_KEYS = [
  "aether.umbraTopReleaseHero.v1",
  "aether.umbraTopReleaseHero.v2",
  "aether.umbraTopReleaseHero.v3",
  "aether.umbraTopReleaseHero.v4",
  "aether.umbraTopReleaseHero.v5",
];
const UMBRA_LIVE_FEED_SEEN_KEY = "aether.umbraLiveReleasesSeen.v1";
const UMBRA_LOCAL_CHART_CACHE_KEY = "aether.umbraLocalChartEs.v5";
const UMBRA_LOCAL_CHART_LEGACY_CACHE_KEYS = [
  "aether.umbraLocalChartEs.v1",
  "aether.umbraLocalChartEs.v2",
  "aether.umbraLocalChartEs.v3",
  "aether.umbraLocalChartEs.v4",
];
const UMBRA_LOCAL_CHART_SNAPSHOT_KEY = "aether.umbraLocalChartEsPrev.v2";
const UMBRA_LOCAL_CHART_CURRENT_KEY = "aether.umbraLocalChartEsCurr.v2";
const UMBRA_LOCAL_CHART_MIN_SUBS = 250000;
const DAY_MS = 24 * 60 * 60 * 1000;
const UMBRA_LIVE_FEED_TTL_MS = 14 * DAY_MS;
const UMBRA_HERO_CACHE_TTL_MS = 14 * 60 * 60 * 1000;
const UMBRA_RANKED_CACHE_TTL_MS = 14 * 60 * 60 * 1000;
const UMBRA_HERO_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
const UMBRA_RETRY_BACKOFF_MS = [1500, 3000, 5000, 8000, 12000];

function loadUmbraLiveFeedSeen(nowMs = Date.now()) {
  try {
    const raw = localStorage.getItem(UMBRA_LIVE_FEED_SEEN_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Map();
    const out = new Map();
    for (const item of parsed) {
      if (!item?.browseId || !item?.title || !item?.artist) continue;
      const firstSeenTs = Number(item.firstSeenTs) || 0;
      if (firstSeenTs <= 0 || nowMs - firstSeenTs > UMBRA_LIVE_FEED_TTL_MS) continue;
      out.set(String(item.browseId).trim(), {
        ...item,
        firstSeenTs,
      });
    }
    return out;
  } catch {
    return new Map();
  }
}

function saveUmbraLiveFeedSeen(seenMap, nowMs = Date.now()) {
  try {
    const list = [...seenMap.values()]
      .filter((item) => {
        const ts = Number(item?.firstSeenTs) || 0;
        return item?.browseId && item?.title && item?.artist && ts > 0 && nowMs - ts <= UMBRA_LIVE_FEED_TTL_MS;
      })
      .sort((a, b) => Number(b.firstSeenTs) - Number(a.firstSeenTs))
      .slice(0, 24);
    localStorage.setItem(UMBRA_LIVE_FEED_SEEN_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

const UMBRA_HERO_RECENT_KEY = "aether.umbraHeroRecent.v1";
const UMBRA_HERO_RECENT_MAX = 8;

function loadUmbraHeroRecent() {
  try {
    if (typeof sessionStorage === "undefined") return { ids: [], artists: [] };
    const raw = sessionStorage.getItem(UMBRA_HERO_RECENT_KEY);
    if (!raw) return { ids: [], artists: [] };
    const parsed = JSON.parse(raw);
    return {
      ids: Array.isArray(parsed?.ids) ? parsed.ids.filter(Boolean).slice(-UMBRA_HERO_RECENT_MAX) : [],
      artists: Array.isArray(parsed?.artists) ? parsed.artists.filter(Boolean).slice(-UMBRA_HERO_RECENT_MAX) : [],
    };
  } catch {
    return { ids: [], artists: [] };
  }
}

function saveUmbraHeroRecent(recent) {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(
      UMBRA_HERO_RECENT_KEY,
      JSON.stringify({
        ids: (recent?.ids || []).slice(-UMBRA_HERO_RECENT_MAX),
        artists: (recent?.artists || []).slice(-UMBRA_HERO_RECENT_MAX),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function recordUmbraHeroSeen(hero) {
  if (!hero) return;
  const id = String(hero.browseId || "").trim().toLowerCase();
  const artKey = getArtistDedupKey(hero);
  if (id) {
    umbraHeroRecent.ids = [...umbraHeroRecent.ids.filter((x) => x !== id), id].slice(-UMBRA_HERO_RECENT_MAX);
  }
  if (artKey && artKey !== "n:") {
    umbraHeroRecent.artists = [...umbraHeroRecent.artists.filter((x) => x !== artKey), artKey].slice(-UMBRA_HERO_RECENT_MAX);
  }
  saveUmbraHeroRecent(umbraHeroRecent);
}

function resetUmbraHeroRecent(keepHero = null) {
  umbraHeroRecent = { ids: [], artists: [] };
  if (keepHero) {
    recordUmbraHeroSeen(keepHero);
  } else {
    saveUmbraHeroRecent(umbraHeroRecent);
  }
}

const GENERIC_MIX_TITLE_RE =
  /\b(feels|2\s*am|chill|hits?|best\s*of|lo\s+mejor\s+de|exitos|recopilacion|compilation|greatest|anthology|top\s*albums?|top\s*\d+|sessions?|vol(?:ume)?\b|beats?|radio|lofi|lo\s*fi|remix|hindi|mix|megamix|mega\s*bass|playlist|various\s*artists?|varios\s*artistas?|karaoke|tribute|sped\s*up|slowed|chartbusters|vocals?\s*collection|non\s*stop|dj\s*mix)\b/i;

function normalizeArtistMatchKey(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isGenericMixOrCompilationTitle(title, artistName = "") {
  const normArtist = normalizeArtistMatchKey(artistName);
  if (normArtist === "various artists" || normArtist === "varios artistas") {
    return true;
  }
  const normTitle = normalizeArtistMatchKey(title);
  if (!normTitle) return true;
  return GENERIC_MIX_TITLE_RE.test(normTitle);
}

function normalizeReleaseCoreTitle(rawTitle) {
  let s = String(rawTitle || "");
  s = s.replace(/\([^)]*\)|\[[^\]]*\]/g, " ");
  s = s.replace(/\s*[-–—:]\s*(deluxe|expanded|special|collector'?s?|edition|version|remastered|ep|single|bonus).*$/i, "");
  return normalizeArtistMatchKey(s);
}

function getArtistDedupKey(item) {
  const bid = String(item?.artistBrowseId || "").trim().toLowerCase();
  if (bid) return `id:${bid}`;
  return `n:${normalizeArtistMatchKey(item?.artistName || item?.artist || "")}`;
}

function parseReleaseYearInt(raw) {
  const m = String(raw || "").match(/(?:19|20)\d{2}/);
  return m ? Number.parseInt(m[0], 10) : 0;
}

function isCurrentYearNovelty(rel, nowMs = Date.now()) {
  const curYear = new Date(nowMs).getUTCFullYear();
  const y = parseReleaseYearInt(rel?.year || rel?.releaseDate);
  if (y > 0) {
    return y >= curYear;
  }
  const ts = Number(rel?.releaseTimestamp) || 0;
  return ts > 0 && nowMs - ts <= 30 * DAY_MS;
}

const UMBRA_DISCOVER_LIMIT = 15;
const UMBRA_DISCOVER_ROW_SIZE = 5;

const GARISH_CHART_BANNER_RE =
  /\b(top\s*(?:10|20|25|40|50|100)|charts?|billboard|global\s*hits|top\s*hits|viral\s*50|exits?\s*50)\b/i;

const UMBRA_TIME_SLOT_RECS = {
  morning: ["acoustic-folk", "indie-alt", "soul-jazz", "pop-hits", "classical"],
  afternoon: ["pop-hits", "latin-urban", "hiphop-rnb", "indie-alt", "classic-rock"],
  night: ["electronic-house", "synthwave", "hiphop-rnb", "soul-jazz", "indie-alt"],
  late: ["classical", "soundtracks", "acoustic-folk", "soul-jazz", "synthwave"],
};

const UMBRA_REC_AFFINITY_KEYWORDS = {
  "latin-urban": /\b(reggaeton|urbano|urban|latin[oa]?|trap|bad bunny|feid|rauw|karol g|myke towers|anuel|duki|bizarrap|quevedo|j balvin|ozuna|maluma|daddy yankee|rosalia|mora|saiko|tainy|peso pluma)\b/i,
  "hiphop-rnb": /\b(hip[\s-]?hop|rap|r&b|rnb|drake|kendrick|travis|kanye|nf|post malone|the weeknd|sza|frank ocean|khalid|21 savage|metro boomin|j\.?\s*cole|eminem|future|juice wrld|tyler|don toliver|playboi carti|bryson tiller|partynextdoor)\b/i,
  "pop-hits": /\b(pop|dua lipa|taylor swift|billie eilish|ariana|sabrina carpenter|tate mcrae|charlie puth|olivia rodrigo|harry styles|ed sheeran|bruno mars|lady gaga|miley|katy perry|justin bieber|teddy swims|chappell roan|gracie abrams|doja cat)\b/i,
  "indie-alt": /\b(indie|alternativ|alt|dream pop|arctic monkeys|tame impala|the neighbourhood|cigarettes after sex|lana del rey|clairo|mac demarco|gorillaz|radiohead|strokes|cage the elephant|halsey|lorde|phoebe bridgers|glass animals|wallows|coldplay)\b/i,
  "electronic-house": /\b(electro|electronic|house|techno|edm|dance|club|meduza|david guetta|calvin harris|fred again|disclosure|rufus du sol|avicii|tiesto|martin garrix|skrillex|daft punk|kaytranada|peggy gou|john summit|fisher|kygo|alan walker)\b/i,
  "synthwave": /\b(synth|synthwave|retrowave|80s|retro|neon|night|drive|kavinsky|timecop|the midnight|gunship|perturbator|carpenter brut|m83|chromatics|lazerhawk|vaporwave)\b/i,
  "classic-rock": /\b(classic rock|rock|queen|pink floyd|led zeppelin|beatles|fleetwood mac|ac\/dc|nirvana|guns n|oasis|u2|rolling stones|rhcp|red hot|foo fighters|pearl jam|soundgarden|onerepublic|imagine dragons)\b/i,
  "metal-rock": /\b(metal|hard rock|punk|grunge|nu[\s-]?metal|linkin park|metallica|iron maiden|system of a down|slipknot|deftones|bring me the horizon|bmth|bad omens|sleep token|avenged|green day|blink|paramore|evanescence)\b/i,
  "acoustic-folk": /\b(acoustic|acustico|folk|unplugged|singer|songwriter|noah kahan|hozier|bon iver|lumineers|mumford|john mayer|vance joy|zach bryan|fleet foxes|sufjan|ben howard|jack johnson|guitarra)\b/i,
  "soul-jazz": /\b(soul|neo[\s-]?soul|jazz|groove|funk|sax|amy winehouse|erykah|d'angelo|daniel caesar|anderson paak|steve lacy|thundercat|kamasi|robert glasper|marvin gaye|stevie wonder|sampha|leon bridges|lofi|lo[\s-]?fi)\b/i,
  "classical": /\b(classic|clasica|piano|violin|symphon|orquesta|orchestra|mozart|beethoven|chopin|bach|vivaldi|debussy|satie|einaudi|richter|tchaikovsky|opera|cello)\b/i,
  "soundtracks": /\b(soundtrack|banda sonora|ost|score|film|cine|movie|hans zimmer|john williams|ludwig goransson|ramin djawadi|joe hisaishi|howard shore|max richter|epic|interstellar|dune)\b/i,
};

function getUmbraTimeSlot(now = new Date()) {
  const hour = now.getHours();
  if (hour >= 7 && hour < 13) return "morning";
  if (hour >= 13 && hour < 20) return "afternoon";
  if (hour >= 20 || hour < 2) return "night";
  return "late";
}

function isGarishChartBanner(item) {
  const text = `${String(item?.title || "")} ${String(item?.subtitle || "")} ${String(item?.query || "")} ${String(item?.thumbnailUrl || "")}`;
  return GARISH_CHART_BANNER_RE.test(text);
}

function getReleaseFormatOrder(type) {
  return normalizeReleaseType(type) === "album" ? 0 : 1;
}

function buildUmbraAffinityProfile({ pulseSnap, followedArtists, favorites }) {
  const tokens = [];
  for (const a of pulseSnap?.topArtists || []) {
    if (a?.name) tokens.push(`${a.name} ${a.name}`);
  }
  for (const t of pulseSnap?.topTracks || []) {
    if (t?.artist) tokens.push(t.artist);
    if (t?.title) tokens.push(t.title);
  }
  for (const fa of followedArtists || []) {
    if (fa?.name) tokens.push(`${fa.name} ${fa.name}`);
  }
  for (const fav of (favorites || []).slice(0, 60)) {
    if (fav?.artist) tokens.push(fav.artist);
    if (fav?.album) tokens.push(fav.album);
  }
  for (const name of (state.recentArtists || []).slice(0, 20)) {
    if (name) tokens.push(name);
  }
  for (const pl of (state.playlists || []).slice(0, 12)) {
    if (pl?.name) tokens.push(pl.name);
  }

  const corpus = tokens.join(" ");
  const scores = {};
  let hasAnySignal = false;
  for (const [recId, re] of Object.entries(UMBRA_REC_AFFINITY_KEYWORDS)) {
    const matches = corpus.match(new RegExp(re.source, "gi"));
    const count = matches ? matches.length : 0;
    scores[recId] = count;
    if (count > 0) hasAnySignal = true;
  }
  return { scores, hasAnySignal };
}

function buildUmbraDiscoverItems({
  favorites,
  followedArtists,
  recommendedArtists = [],
  upperArtistsSet,
  seed,
  timeSlot = getUmbraTimeSlot(),
}) {
  const pulseSnap = getPulseSnapshot();
  const out = [];
  const seenIds = new Set();
  const seenTitles = new Set();
  const seenMixArtistKeys = new Set();
  const seenPlaylistIds = new Set();

  const tryAdd = (item, maxTotal = UMBRA_DISCOVER_LIMIT) => {
    if (out.length >= maxTotal) return false;
    if (!item || !item.id || isCardDismissed(item.id)) return false;
    const idKey = String(item.id).trim().toLowerCase();
    const titleKey = normalizeArtistMatchKey(item.title);
    if (seenIds.has(idKey) || (titleKey && seenTitles.has(titleKey))) return false;

    if (item.kind === "artist-mix" && item.artistQuery) {
      const aKey = normalizeArtistMatchKey(item.artistQuery);
      if (aKey && (seenMixArtistKeys.has(aKey) || upperArtistsSet?.has(aKey))) return false;
      if (aKey) seenMixArtistKeys.add(aKey);
    }
    if (item.kind === "rec") {
      const pid = String(item.rec?.playlistId || "").trim().toLowerCase();
      if (pid && seenPlaylistIds.has(pid)) return false;
      if (pid) seenPlaylistIds.add(pid);
    }

    seenIds.add(idKey);
    if (titleKey) seenTitles.add(titleKey);
    out.push(item);
    return true;
  };

  const resolveSoberArtistThumb = (rawName, fallbackThumb = "") => {
    const spotThumb = state.artistSpotlights?.get?.(String(rawName || "").toLowerCase())?.thumbnailUrl || "";
    const candidates = [spotThumb, fallbackThumb].filter(Boolean);
    const sober = candidates.find((u) => !GARISH_CHART_BANNER_RE.test(u));
    return sober || candidates[0] || "";
  };

  const makeArtistMixCard = (rawName, subtitle, fallbackThumb = "") => {
    const clean = extractPrimaryArtist(rawName) || (isRealArtistName(rawName) ? String(rawName).trim() : "");
    if (!clean || isArtistDismissed(clean)) return null;
    const normKey = normalizeArtistMatchKey(clean);
    if (!normKey || upperArtistsSet?.has(normKey)) return null;
    const spot = state.artistSpotlights?.get?.(clean.toLowerCase());
    const name = spot?.name || clean;
    return {
      kind: "artist-mix",
      id: `mix-${normKey}`,
      title: `Mix de ${name}`,
      subtitle,
      thumbnailUrl: resolveSoberArtistThumb(clean, fallbackThumb),
      artistQuery: clean,
      loading: Boolean(state.loadingArtistName && state.loadingArtistName.toLowerCase() === clean.toLowerCase()),
    };
  };

  const makeRecCard = (rec, subtitleOverride = "") => {
    if (!rec?.id) return null;
    return {
      kind: "rec",
      id: rec.id,
      title: rec.title,
      subtitle: subtitleOverride || rec.subtitle,
      thumbnailUrl: rec.thumbnailUrl || "",
      loading: state.loadingRecommendationId === rec.id,
      rec,
    };
  };

  // --- Fila 1: Tu núcleo (5 tarjetas) ---
  if (Array.isArray(favorites) && favorites.length >= 2) {
    const soberFav = favorites.find((t) => t?.thumbnailUrl && !isGarishChartBanner(t));
    const fallbackFav = favorites.find((t) => t?.thumbnailUrl) || favorites[0];
    tryAdd(
      {
        kind: "fav-radio",
        id: "fav-radio",
        title: "Mix de tus Favoritos",
        subtitle: `${favorites.length} canciones que te gustan`,
        thumbnailUrl: soberFav?.thumbnailUrl || fallbackFav?.thumbnailUrl || "",
        loading: false,
      },
      UMBRA_DISCOVER_ROW_SIZE
    );
  }

  const coreCandidates = [];
  for (const pa of pulseSnap?.topArtists || []) {
    coreCandidates.push({
      name: pa?.name,
      sub: "En tu Pulso total",
      thumb: pa?.thumbnailUrl || "",
      priority: 3,
    });
  }
  for (const fa of followedArtists || []) {
    coreCandidates.push({
      name: fa?.name,
      sub: "Radio de artista seguido",
      thumb: fa?.thumbnailUrl || "",
      priority: 2,
    });
  }
  for (const fav of favorites || []) {
    coreCandidates.push({
      name: fav?.artist,
      sub: "Basado en tus Me gusta",
      thumb: fav?.thumbnailUrl || "",
      priority: 1,
    });
  }
  for (const recArt of state.recentArtists || []) {
    coreCandidates.push({
      name: recArt,
      sub: "Basado en tus escuchas",
      thumb: "",
      priority: 0,
    });
  }

  const sortedCore = coreCandidates
    .map((c) => ({ ...c, card: makeArtistMixCard(c.name, c.sub, c.thumb) }))
    .filter((c) => c.card)
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      const aSober = a.card.thumbnailUrl && !isGarishChartBanner(a.card) ? 1 : 0;
      const bSober = b.card.thumbnailUrl && !isGarishChartBanner(b.card) ? 1 : 0;
      return bSober - aSober;
    });

  for (const entry of sortedCore) {
    if (out.length >= UMBRA_DISCOVER_ROW_SIZE) break;
    tryAdd(entry.card, UMBRA_DISCOVER_ROW_SIZE);
  }

  // --- Fila 2: Momento del día (5 tarjetas) ---
  const recsList = Array.isArray(state.recommendations) ? state.recommendations : [];
  const recsById = new Map(recsList.map((r) => [r.id, r]));
  const slotIds = UMBRA_TIME_SLOT_RECS[timeSlot] || UMBRA_TIME_SLOT_RECS.afternoon;
  const slotLabel =
    timeSlot === "morning"
      ? "Para tu mañana"
      : timeSlot === "afternoon"
        ? "Para tu tarde"
        : timeSlot === "night"
          ? "Para la noche"
          : "Para la madrugada";

  const slotCandidates = slotIds
    .map((id) => recsById.get(id))
    .filter(Boolean)
    .sort((a, b) => {
      const aGarish = isGarishChartBanner(a) ? 1 : 0;
      const bGarish = isGarishChartBanner(b) ? 1 : 0;
      return aGarish - bGarish;
    });

  const row2Target = Math.min(UMBRA_DISCOVER_LIMIT, out.length + UMBRA_DISCOVER_ROW_SIZE);
  for (const rec of slotCandidates) {
    if (out.length >= row2Target) break;
    tryAdd(makeRecCard(rec, `${slotLabel} · ${rec.subtitle}`), row2Target);
  }
  if (out.length < row2Target) {
    const moodPool = (Array.isArray(state.exploreMoods) ? state.exploreMoods : [])
      .filter((m) => m?.title && (m.params || m.playlistId))
      .sort((a, b) => (isGarishChartBanner(a) ? 1 : 0) - (isGarishChartBanner(b) ? 1 : 0));
    for (const m of moodPool) {
      if (out.length >= row2Target) break;
      tryAdd(
        makeRecCard(
          {
            id: `mood-${normalizeArtistMatchKey(m.title)}`,
            title: m.title,
            subtitle: slotLabel,
            query: m.title,
            playlistId: m.playlistId || "",
            thumbnailUrl: m.thumbnailUrl || "",
          },
          slotLabel
        ),
        row2Target
      );
    }
  }
  if (out.length < row2Target) {
    for (const rec of recsList) {
      if (out.length >= row2Target) break;
      tryAdd(makeRecCard(rec), row2Target);
    }
  }

  // --- Fila 3: Tu órbita (5 tarjetas) ---
  const affinity = buildUmbraAffinityProfile({ pulseSnap, followedArtists, favorites });
  const unusedRecs = recsList
    .filter((rec) => !seenIds.has(String(rec.id).trim().toLowerCase()))
    .map((rec, idx) => ({
      rec,
      affinityScore: Number(affinity.scores[rec.id]) || 0,
      garishPenalty: isGarishChartBanner(rec) ? -3 : 0,
      hasThumb: rec.thumbnailUrl ? 1 : 0,
      tie: (idx + seed) % 7,
    }))
    .sort((a, b) => {
      const sa = a.affinityScore + a.garishPenalty;
      const sb = b.affinityScore + b.garishPenalty;
      if (sb !== sa) return sb - sa;
      if (b.hasThumb !== a.hasThumb) return b.hasThumb - a.hasThumb;
      return a.tie - b.tie;
    });

  // Prefer affine collections (score > 0) first; pair with orbit artist radios instead of disconnected fillers.
  const affineRecs = unusedRecs.filter((x) => x.affinityScore > 0);
  const orbitRecs = affinity.hasAnySignal ? affineRecs : unusedRecs;
  for (const entry of orbitRecs.slice(0, 3)) {
    if (out.length >= UMBRA_DISCOVER_LIMIT) break;
    tryAdd(makeRecCard(entry.rec), UMBRA_DISCOVER_LIMIT);
  }

  const orbitArtistPool = [];
  for (const art of recommendedArtists || []) {
    orbitArtistPool.push({ name: art?.name || art?.query, thumb: art?.thumbnailUrl || "", sub: "En tu órbita" });
  }
  for (const fa of followedArtists || []) {
    orbitArtistPool.push({ name: fa?.name, thumb: fa?.thumbnailUrl || "", sub: "Radio de artista seguido" });
  }
  for (const recArt of state.recentArtists || []) {
    orbitArtistPool.push({ name: recArt, thumb: "", sub: "Basado en tus escuchas" });
  }
  for (const fav of favorites || []) {
    orbitArtistPool.push({ name: fav?.artist, thumb: fav?.thumbnailUrl || "", sub: "Basado en tus Me gusta" });
  }

  const sortedOrbitArtists = seededShuffle(orbitArtistPool, seed + 19)
    .map((c) => ({ ...c, card: makeArtistMixCard(c.name, c.sub, c.thumb) }))
    .filter((c) => c.card)
    .sort((a, b) => {
      const aHas = a.card.thumbnailUrl && !isGarishChartBanner(a.card) ? 1 : 0;
      const bHas = b.card.thumbnailUrl && !isGarishChartBanner(b.card) ? 1 : 0;
      return bHas - aHas;
    });

  for (const entry of sortedOrbitArtists) {
    if (out.length >= UMBRA_DISCOVER_LIMIT) break;
    tryAdd(entry.card, UMBRA_DISCOVER_LIMIT);
  }

  // Clean fallback only if dismissals/pool still leave fewer than 15 cards to keep the 3x5 grid symmetric.
  if (out.length < UMBRA_DISCOVER_LIMIT) {
    for (const entry of unusedRecs) {
      if (out.length >= UMBRA_DISCOVER_LIMIT) break;
      tryAdd(makeRecCard(entry.rec), UMBRA_DISCOVER_LIMIT);
    }
  }

  return out;
}

function hydrateUmbraDiscoverSnapshot(snapshotItems, favorites) {
  if (!Array.isArray(snapshotItems)) return [];
  const recsById = new Map((state.recommendations || []).map((r) => [r.id, r]));
  const favThumb = (Array.isArray(favorites) && favorites.find((t) => t?.thumbnailUrl)?.thumbnailUrl) || "";
  const out = [];
  for (const item of snapshotItems) {
    if (!item || isCardDismissed(item.id)) continue;
    if (item.kind === "rec") {
      const freshRec = recsById.get(item.id) || item.rec;
      out.push({
        ...item,
        thumbnailUrl: freshRec?.thumbnailUrl || item.thumbnailUrl || "",
        loading: state.loadingRecommendationId === item.id,
        rec: freshRec,
      });
    } else if (item.kind === "artist-mix") {
      const spot = state.artistSpotlights.get(String(item.artistQuery || "").toLowerCase());
      out.push({
        ...item,
        thumbnailUrl: spot?.thumbnailUrl || item.thumbnailUrl || "",
        loading: Boolean(
          state.loadingArtistName &&
            state.loadingArtistName.toLowerCase() === String(item.artistQuery || "").toLowerCase()
        ),
      });
    } else if (item.kind === "fav-radio") {
      out.push({
        ...item,
        subtitle: `${(favorites || []).length} canciones que te gustan`,
        thumbnailUrl: favThumb || item.thumbnailUrl || "",
      });
    } else {
      out.push(item);
    }
  }
  return out;
}

/**
 * Builds the "01 // ÍNDICE DE ROTACIÓN" shelf:
 * - Current-cycle novelty filter (2026+)
 * - Excludes active Hero release/artist
 * - Strict max 1 release per artist + edition/variant grouping
 * - Soft market saturation cap (max 2 per market block while strong alternatives exist)
 * - Final presentation order: Album -> EP -> Single (then score desc within format)
 */
function selectDiverseShelfReleases(scoredCandidates, maxItems = 6, nowMs = Date.now(), excludeHero = null) {
  const bestByArtist = new Map();
  const seenVariants = new Set();

  for (const cand of scoredCandidates || []) {
    if (!cand?.browseId || !cand?.title) continue;
    if (excludeHero && (isSameReleaseAsHero(cand, excludeHero) || isSameArtistAsHero(cand, excludeHero))) continue;
    const artistName = String(cand.artist || cand.artistName || "").trim();
    if (!artistName) continue;
    if (!isCurrentYearNovelty(cand, nowMs)) continue;
    if (isGenericMixOrCompilationTitle(cand.title, artistName)) continue;
    if (!isOfficialArtistReleaseItem(cand, { allowTracks: true })) continue;

    const artistKey = getArtistDedupKey(cand);
    const coreKey = `${artistKey}::${normalizeReleaseCoreTitle(cand.title)}`;
    if (seenVariants.has(coreKey) || bestByArtist.has(artistKey)) continue;
    seenVariants.add(coreKey);
    bestByArtist.set(artistKey, cand);
  }

  const pool = [...bestByArtist.values()];
  if (pool.length <= 1) return pool.slice(0, maxItems);

  const SOFT_MARKET_CAP = 2;
  const QUALITY_DELTA = 2.5;
  const marketCounts = new Map();
  const selected = [];
  const deferred = [];

  const isSaturated = (cand) => {
    if (cand.isFollowedArtist) return false;
    const markets = Array.isArray(cand.markets) ? cand.markets.filter(Boolean) : [];
    if (markets.length === 0) return false;
    return markets.every((m) => (marketCounts.get(m) || 0) >= SOFT_MARKET_CAP);
  };

  const recordMarkets = (cand) => {
    const markets = Array.isArray(cand.markets) ? cand.markets.filter(Boolean) : [];
    for (const m of markets) {
      marketCounts.set(m, (marketCounts.get(m) || 0) + 1);
    }
  };

  for (let i = 0; i < pool.length; i += 1) {
    const cand = pool[i];
    if (selected.length >= maxItems) break;

    if (!isSaturated(cand)) {
      selected.push(cand);
      recordMarkets(cand);
      continue;
    }

    const hasStrongAlternative = pool
      .slice(i + 1)
      .some((alt) => !isSaturated(alt) && Number(alt.score || 0) >= Number(cand.score || 0) - QUALITY_DELTA);

    if (hasStrongAlternative) {
      deferred.push(cand);
    } else {
      selected.push(cand);
      recordMarkets(cand);
    }
  }

  for (const cand of deferred) {
    if (selected.length >= maxItems) break;
    selected.push(cand);
    recordMarkets(cand);
  }

  selected.sort((a, b) => {
    const fmtDiff = getReleaseFormatOrder(a.type) - getReleaseFormatOrder(b.type);
    if (fmtDiff !== 0) return fmtDiff;
    if (b.score !== a.score) return b.score - a.score;
    const kwA = Math.max(Number(a.kworbTrackStreams) || 0, Number(a.kworbArtistStreams) || 0);
    const kwB = Math.max(Number(b.kworbTrackStreams) || 0, Number(b.kworbArtistStreams) || 0);
    if (kwB !== kwA) return kwB - kwA;
    if (b.releaseTimestamp !== a.releaseTimestamp) return b.releaseTimestamp - a.releaseTimestamp;
    if (b.marketCount !== a.marketCount) return b.marketCount - a.marketCount;
    if (a.bestRank !== b.bestRank) return a.bestRank - b.bestRank;
    if (a.discogIndex !== b.discogIndex) return a.discogIndex - b.discogIndex;
    return String(a.browseId || "").localeCompare(String(b.browseId || ""));
  });

  return selected.slice(0, maxItems);
}

function preloadImageWithDecode(url, timeoutMs = 2200) {
  if (!url || isThumbLoaded(url)) return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    img.onload = () => {
      markThumbLoaded(url);
      if (typeof img.decode === "function") {
        img.decode().then(finish, finish);
      } else {
        finish();
      }
    };
    img.onerror = finish;
    img.src = url;
    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === "function") {
        img.decode().then(finish, finish);
      } else {
        finish();
      }
    }
  });
}

let activeHomeResizeObserver = null;
let umbraHeroWinner = loadUmbraHeroCache();
let umbraHeroRecent = loadUmbraHeroRecent();
if (umbraHeroWinner) {
  recordUmbraHeroSeen(umbraHeroWinner);
}
let umbraRankedCacheMeta = { cacheDate: "", savedAt: 0, source: "" };
let umbraRankedReleases = loadUmbraRankedReleasesCache();
let umbraHeroLoading = false;
let isRefreshingHero = false;
let umbraHeroError = "";
let umbraHeroInFlight = null;
let lastUmbraMount = null;
const UMBRA_HERO_AUTOROTATE_MS = 30000;
let umbraRetryCount = 0;
let umbraRetryTimer = null;
let umbraLongCooldownUntil = 0;
let umbraEngineReady = false;
let umbraHeroContenders = [];
let umbraHeroTransitionSeq = 0;
let umbraLocalChartEs = loadUmbraLocalChartCache();
let umbraPulseUnsub = null;
let umbraDiscoverMountSnapshot = null;
let umbraDiscoverSnapshotTimeSlot = "";
let umbraReleasesOffset = 0;
let umbraReleasesCols = 6;
let umbraReleasesResizeObserver = null;
let umbraReleasesObservedEl = null;
let umbraReleasesExtra = [];
let umbraReleasesLoadingMore = false;
let umbraReleasesExhausted = false;
let umbraReleasesPrefetchScheduled = false;
let umbraReleasesQueue = null;
let umbraReleasesQueueIdx = 0;

function computeUmbraReleasesCols(slotEl) {
  const w =
    slotEl?.clientWidth ||
    lastUmbraMount?.container?.clientWidth ||
    Math.max(360, (typeof window !== "undefined" ? window.innerWidth : 1280) - 280);
  return Math.max(2, Math.min(7, Math.floor((w + 16) / (180 + 16))));
}

function ensureUmbraReleasesResizeObserver(slotEl) {
  if (typeof ResizeObserver === "undefined" || !slotEl) return;
  if (umbraReleasesObservedEl === slotEl && umbraReleasesResizeObserver) return;
  umbraReleasesResizeObserver?.disconnect();
  umbraReleasesObservedEl = slotEl;
  umbraReleasesResizeObserver = new ResizeObserver(() => {
    if (!slotEl.isConnected) {
      umbraReleasesResizeObserver?.disconnect();
      umbraReleasesResizeObserver = null;
      umbraReleasesObservedEl = null;
      return;
    }
    const nextCols = computeUmbraReleasesCols(slotEl);
    if (nextCols !== umbraReleasesCols) {
      umbraReleasesCols = nextCols;
      const shelfItems = getUmbraShelfReleases(state.followedReleases || []);
      const maxOffset = Math.max(0, shelfItems.length - umbraReleasesCols);
      if (umbraReleasesOffset > maxOffset) {
        umbraReleasesOffset = maxOffset;
      }
      patchUmbraReleasesSlotOnly();
    }
  });
  umbraReleasesResizeObserver.observe(slotEl);
}

function buildUmbraReleasesExtraQueue() {
  const queue = [];
  const seenArtists = new Set();
  const pushArtist = (art) => {
    const name = extractReleaseArtistName(art) || String(art?.name || "").trim();
    if (!name || !isRealArtistName(name) || isGenericMixOrCompilationTitle(name, name)) return;
    const key = normalizeArtistMatchKey(name);
    if (!key || seenArtists.has(key)) return;
    seenArtists.add(key);
    queue.push({ kind: "artist", name, browseId: String(art?.browseId || "").trim() });
  };
  for (const fa of Array.isArray(state.followedArtists) ? state.followedArtists : []) {
    pushArtist(fa);
  }
  for (const ca of Array.isArray(umbraLocalChartEs?.artists) ? umbraLocalChartEs.artists : []) {
    pushArtist(ca);
  }
  for (const ra of Array.isArray(state.recentArtists) ? state.recentArtists : []) {
    pushArtist({ name: ra });
  }
  for (const rec of getHomeRecommendedArtists(24)) {
    pushArtist(rec);
  }
  if (state.artistSpotlights && typeof state.artistSpotlights.values === "function") {
    for (const sp of state.artistSpotlights.values()) {
      pushArtist(sp);
    }
  }
  return queue;
}

function synthesizeUmbraHeroFromCaches() {
  const fromRanked = (umbraRankedReleases || []).find(
    (r) => r && r.browseId && r.title && (r.artistName || r.artist)
  );
  if (fromRanked) {
    return {
      browseId: fromRanked.browseId,
      albumBrowseId: fromRanked.albumBrowseId || "",
      videoId: fromRanked.videoId || "",
      title: fromRanked.title,
      artist: fromRanked.artistName || fromRanked.artist || "",
      artistBrowseId: fromRanked.artistBrowseId || "",
      year: fromRanked.year || "",
      type: fromRanked.type || "Álbum",
      trackCount: Number(fromRanked.trackCount) || 0,
      duration: fromRanked.duration || "",
      artistAvatarUrl: fromRanked.artistAvatarUrl || fromRanked.thumbnailUrl || "",
      thumbnailUrl: fromRanked.thumbnailUrl || fromRanked.artistAvatarUrl || "",
      cacheDate: "",
      lastChecked: 0,
      isSynthesizedCache: true,
    };
  }
  const fromFollowed = (state.followedReleases || []).find(
    (r) => r && r.browseId && r.title && (r.artistName || r.artist)
  );
  if (fromFollowed) {
    return {
      browseId: fromFollowed.browseId,
      albumBrowseId: fromFollowed.albumBrowseId || "",
      videoId: fromFollowed.videoId || "",
      title: fromFollowed.title,
      artist: fromFollowed.artistName || fromFollowed.artist || "",
      artistBrowseId: fromFollowed.artistBrowseId || "",
      year: fromFollowed.year || "",
      type: fromFollowed.type || "Álbum",
      trackCount: Number(fromFollowed.trackCount) || 0,
      duration: fromFollowed.duration || "",
      artistAvatarUrl: fromFollowed.artistAvatarUrl || fromFollowed.thumbnailUrl || "",
      thumbnailUrl: fromFollowed.thumbnailUrl || fromFollowed.artistAvatarUrl || "",
      cacheDate: "",
      lastChecked: 0,
      isSynthesizedCache: true,
    };
  }
  const topChart = (umbraLocalChartEs?.artists || []).find(
    (a) => a && a.name && a.featuredAlbumBrowseId && a.featuredTitle
  );
  if (topChart) {
    return {
      browseId: topChart.featuredAlbumBrowseId,
      albumBrowseId: topChart.featuredAlbumBrowseId,
      videoId: "",
      title: topChart.featuredTitle,
      artist: topChart.name,
      artistBrowseId: topChart.browseId || "",
      year: String(new Date().getFullYear()),
      type: topChart.featuredType || "Álbum",
      trackCount: 0,
      duration: "",
      artistAvatarUrl: topChart.thumbnailUrl || topChart.featuredThumb || "",
      thumbnailUrl: topChart.featuredThumb || topChart.thumbnailUrl || "",
      cacheDate: "",
      lastChecked: 0,
      isSynthesizedCache: true,
    };
  }
  return null;
}

function ensureCachedUmbraHeroWinner() {
  if (umbraHeroWinner) return umbraHeroWinner;
  const fallback = synthesizeUmbraHeroFromCaches();
  if (fallback) {
    umbraHeroWinner = fallback;
    recordUmbraHeroSeen(fallback);
  }
  return umbraHeroWinner;
}

ensureCachedUmbraHeroWinner();

function stopUmbraPulseSubscription() {
  if (umbraPulseUnsub) {
    try {
      umbraPulseUnsub();
    } catch {
      // Ignore cleanup errors
    }
    umbraPulseUnsub = null;
  }
}

function getPulseListsRenderKey(snap) {
  const aKey = (snap.topArtists || [])
    .map((a) => `${a.name}:${a.seconds}:${a.thumbnailUrl || ""}`)
    .join(",");
  const tKey = (snap.topTracks || [])
    .map((t) => `${t.key}:${t.plays}:${t.seconds}`)
    .join(",");
  return `${snap.mode}|${aKey}|${tKey}`;
}

function buildUmbraPulseListsHtml(snap) {
  const topArtists = Array.isArray(snap?.topArtists) ? snap.topArtists : [];
  const topTracks = Array.isArray(snap?.topTracks) ? snap.topTracks : [];
  const maxPlays = Math.max(1, ...topTracks.map((t) => Number(t.plays) || 0));

  const artistsHtml = topArtists.length > 0
    ? topArtists.map((art, idx) => {
        const initials = getArtistInitials(art.name);
        const spotThumb = state.artistSpotlights?.get?.(art.name.toLowerCase())?.thumbnailUrl || "";
        const rawThumb = spotThumb || art.thumbnailUrl || "";
        const thumbUrl = rawThumb ? buildThumbUrl(rawThumb) : "";
        return `
          <button class="umbra-pulse-artist-row" type="button" data-pulse-artist-idx="${idx}">
            <span class="umbra-pulse-artist-avatar ${thumbUrl ? "remote-img-box is-skeleton" : "is-monogram is-loaded"}">
              ${
                thumbUrl
                  ? `<img decoding="async" width="28" height="28" data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" data-artist-retry="${escapeHtml(art.name)}" data-fallback-initials="${escapeHtml(initials)}" alt="${escapeHtml(art.name)}" />`
                  : `<span class="rank-monogram" aria-hidden="true">${escapeHtml(initials)}</span>`
              }
            </span>
            <span class="umbra-pulse-artist-name">${escapeHtml(art.name)}</span>
            <span class="umbra-pulse-artist-time">${escapeHtml(formatPulseDuration(art.seconds))}</span>
          </button>
        `;
      }).join("")
    : `<div class="umbra-pulse-empty">Reproduce música para ver tus artistas</div>`;

  const tracksHtml = topTracks.length > 0
    ? topTracks.map((tr, idx) => {
        const num = String(idx + 1).padStart(2, "0");
        const count = Number(tr.plays) || 0;
        const pct = Math.max(8, Math.round((count / maxPlays) * 100));
        const playable = Boolean(tr.videoId || (tr.id && state.tracksById?.has?.(tr.id)));
        return `
          <div class="umbra-pulse-track-row${playable ? " is-playable" : ""}" role="${playable ? "button" : "listitem"}" tabindex="${playable ? "0" : "-1"}" data-pulse-track-idx="${idx}">
            <span class="umbra-pulse-track-num">${num}</span>
            <span class="umbra-pulse-track-meta">
              <span class="umbra-pulse-track-title">${escapeHtml(tr.title)}</span>
              <span class="umbra-pulse-track-sub">${escapeHtml(tr.artist)}</span>
              <span class="umbra-pulse-bar" aria-hidden="true"><span class="umbra-pulse-bar-fill" style="width:${pct}%;"></span></span>
            </span>
            <span class="umbra-pulse-track-count">${count > 0 ? `${count}×` : escapeHtml(formatPulseDuration(tr.seconds))}</span>
          </div>
        `;
      }).join("")
    : `<div class="umbra-pulse-empty">Aún no hay canciones registradas</div>`;

  return `
    <div class="umbra-pulse-group">
      <div class="umbra-pulse-group-label">Top artistas</div>
      <div class="umbra-pulse-artists">${artistsHtml}</div>
    </div>
    <div class="umbra-pulse-group">
      <div class="umbra-pulse-group-label">Top 5 canciones</div>
      <div class="umbra-pulse-tracks">${tracksHtml}</div>
    </div>
  `;
}

function buildUmbraPulseCardHtml() {
  const snap = getPulseSnapshot();
  const listKey = getPulseListsRenderKey(snap);
  return `
    <aside class="umbra-pulse-card" aria-label="Actividad">
      <div class="umbra-pulse-head">
        <div class="home-section-label">ACTIVIDAD</div>
        <button id="btn-umbra-pulse-reset" class="umbra-pulse-reset-btn" type="button" title="Reiniciar estadísticas de actividad" aria-label="Reiniciar estadísticas de actividad">Reiniciar</button>
      </div>

      <div class="umbra-pulse-metrics">
        <div class="umbra-pulse-metric">
          <span class="umbra-pulse-metric-label">Tiempo de escucha</span>
          <span id="umbra-pulse-listen-val" class="umbra-pulse-metric-val">${escapeHtml(formatPulseDuration(snap.listeningSec))}</span>
        </div>
        <div class="umbra-pulse-metric">
          <span class="umbra-pulse-metric-label">Tiempo en la app</span>
          <span id="umbra-pulse-app-val" class="umbra-pulse-metric-val">${escapeHtml(formatPulseDuration(snap.appActiveSec))}</span>
        </div>
      </div>

      <div id="umbra-pulse-lists" class="umbra-pulse-lists" data-pulse-list-key="${escapeHtml(listKey)}">
        ${buildUmbraPulseListsHtml(snap)}
      </div>
    </aside>
  `;
}

function wireUmbraPulseListEvents(listsEl, snap, actions) {
  if (!listsEl) return;
  const topArtists = Array.isArray(snap?.topArtists) ? snap.topArtists : [];
  const topTracks = Array.isArray(snap?.topTracks) ? snap.topTracks : [];

  listsEl.querySelectorAll("[data-pulse-artist-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const art = topArtists[Number(btn.dataset.pulseArtistIdx)];
      if (!art?.name) return;
      actions.openArtistProfile({
        name: art.name,
        browseId: "",
        thumbnailUrl: art.thumbnailUrl || "",
      });
    });
  });

  listsEl.querySelectorAll(".umbra-pulse-track-row.is-playable").forEach((row) => {
    const activate = () => {
      const tr = topTracks[Number(row.dataset.pulseTrackIdx)];
      if (!tr) return;
      if (tr.isRemote && tr.videoId) {
        actions.playSearchTrack(
          {
            id: tr.id || `yt-${tr.videoId}`,
            videoId: tr.videoId,
            isRemote: true,
            source: "ytmusic",
            title: tr.title,
            artist: tr.artist,
            album: tr.album || tr.title,
            thumbnailUrl: tr.thumbnailUrl || "",
            durationSec: tr.durationSec || 0,
          },
          `${tr.artist} ${tr.title}`
        );
      } else if (tr.id && state.tracksById?.has?.(tr.id)) {
        const localTrack = state.tracksById.get(tr.id);
        if (localTrack) actions.playList([localTrack], 0, "Pulso de sesión");
      }
    };
    row.addEventListener("click", activate);
    row.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        activate();
      }
    });
  });
}

function updateUmbraPulseCardDom(pulseSlot, actions, forceLists = false) {
  if (!pulseSlot || !pulseSlot.isConnected) return;
  const snap = getPulseSnapshot();

  const listenEl = pulseSlot.querySelector("#umbra-pulse-listen-val");
  if (listenEl) {
    const nextListen = formatPulseDuration(snap.listeningSec);
    if (listenEl.textContent !== nextListen) listenEl.textContent = nextListen;
  }
  const appEl = pulseSlot.querySelector("#umbra-pulse-app-val");
  if (appEl) {
    const nextApp = formatPulseDuration(snap.appActiveSec);
    if (appEl.textContent !== nextApp) appEl.textContent = nextApp;
  }

  const listsEl = pulseSlot.querySelector("#umbra-pulse-lists");
  if (listsEl) {
    const nextKey = getPulseListsRenderKey(snap);
    if (forceLists || listsEl.dataset.pulseListKey !== nextKey) {
      listsEl.dataset.pulseListKey = nextKey;
      listsEl.innerHTML = buildUmbraPulseListsHtml(snap);
      bindRemoteImages(listsEl);
      wireUmbraAvatarFallbacks(listsEl);
      wireUmbraPulseListEvents(listsEl, snap, actions);
    }
  }
}

function wireUmbraPulseEvents(pulseSlot, actions) {
  if (!pulseSlot) return;
  const snap = getPulseSnapshot();
  wireUmbraPulseListEvents(pulseSlot.querySelector("#umbra-pulse-lists"), snap, actions);

  const resetBtn = pulseSlot.querySelector("#btn-umbra-pulse-reset");
  if (resetBtn) {
    let confirmTimer = null;
    const restoreBtn = () => {
      clearTimeout(confirmTimer);
      confirmTimer = null;
      resetBtn.dataset.confirming = "0";
      resetBtn.classList.remove("is-confirming");
      resetBtn.textContent = "Reiniciar";
    };
    resetBtn.addEventListener("click", async () => {
      if (resetBtn.dataset.confirming !== "1") {
        resetBtn.dataset.confirming = "1";
        resetBtn.classList.add("is-confirming");
        resetBtn.textContent = "¿Confirmar?";
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(restoreBtn, 4000);
        return;
      }
      restoreBtn();
      resetBtn.disabled = true;
      try {
        await resetSessionPulse();
        updateUmbraPulseCardDom(pulseSlot, actions, true);
      } finally {
        resetBtn.disabled = false;
      }
    });
  }

  stopUmbraPulseSubscription();
  umbraPulseUnsub = subscribeSessionPulse(() => {
    if (!pulseSlot.isConnected || !usesEditorialViews() || state.activeView !== "home") {
      stopUmbraPulseSubscription();
      return;
    }
    updateUmbraPulseCardDom(pulseSlot, actions, false);
  });
}

function parseSubscribersCount(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  const clean = String(raw || "").trim().toUpperCase().replace(/,/g, "").split(" ")[0];
  if (!clean) return 0;
  let mult = 1;
  let numStr = clean;
  if (numStr.endsWith("K")) {
    mult = 1000;
    numStr = numStr.slice(0, -1);
  } else if (numStr.endsWith("M")) {
    mult = 1000000;
    numStr = numStr.slice(0, -1);
  } else if (numStr.endsWith("B")) {
    mult = 1000000000;
    numStr = numStr.slice(0, -1);
  }
  const n = Number.parseFloat(numStr);
  return Number.isFinite(n) ? Math.max(0, Math.round(n * mult)) : 0;
}

function resolveRankArtistAvatar(item) {
  let raw = String(item?.thumbnailUrl || "").trim();
  if (!raw && state.artistSpotlights?.get) {
    const nameKey = String(item?.name || "").trim().toLowerCase();
    const normKey = normalizeArtistMatchKey(item?.name);
    const spot = state.artistSpotlights.get(nameKey) || state.artistSpotlights.get(normKey);
    if (spot?.thumbnailUrl) raw = String(spot.thumbnailUrl).trim();
  }
  return raw;
}

function getArtistInitials(name) {
  const clean = String(name || "").trim();
  if (!clean) return "AE";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    const word = parts[0].replace(/[^a-zA-Z0-9À-ÿ]/g, "");
    return (word.slice(0, 2) || clean.slice(0, 2)).toUpperCase();
  }
  const first = parts[0].replace(/[^a-zA-Z0-9À-ÿ]/g, "")[0] || parts[0][0] || "";
  const second = parts[1].replace(/[^a-zA-Z0-9À-ÿ]/g, "")[0] || parts[1][0] || "";
  return `${first}${second}`.toUpperCase() || "AE";
}

function getLocalChartItemKey(item) {
  const bid = String(item?.browseId || "").trim().toLowerCase();
  if (bid) return `id:${bid}`;
  return `n:${normalizeArtistMatchKey(item?.name || item?.artistName || "")}`;
}

function loadUmbraLocalChartCache() {
  try {
    for (const legacyKey of UMBRA_LOCAL_CHART_LEGACY_CACHE_KEYS) {
      localStorage.removeItem(legacyKey);
    }
    const raw = localStorage.getItem(UMBRA_LOCAL_CHART_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.artists)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveUmbraLocalChartCache(payload) {
  try {
    localStorage.setItem(UMBRA_LOCAL_CHART_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function loadChartSnapshot(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.ranksByKey || typeof parsed.ranksByKey !== "object") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveChartSnapshot(key, snap) {
  try {
    localStorage.setItem(key, JSON.stringify(snap));
  } catch {
    // Ignore storage quota errors
  }
}

function computeAndPersistUmbraChartDeltas(artists, dateKey, rankingBasis = "") {
  const basis = String(rankingBasis || "").trim();
  const ranksByKey = {};
  for (const item of artists) {
    const k = getLocalChartItemKey(item);
    const r = Number(item.rank) || 0;
    if (k && r > 0) ranksByKey[k] = r;
  }

  const prevCurrRaw = loadChartSnapshot(UMBRA_LOCAL_CHART_CURRENT_KEY);
  const prevSnapRaw = loadChartSnapshot(UMBRA_LOCAL_CHART_SNAPSHOT_KEY);
  const prevCurr = prevCurrRaw && (!basis || !prevCurrRaw.basis || prevCurrRaw.basis === basis) ? prevCurrRaw : null;
  let prevSnap = prevSnapRaw && (!basis || !prevSnapRaw.basis || prevSnapRaw.basis === basis) ? prevSnapRaw : null;

  if (!prevCurr) {
    prevSnap = null;
    saveChartSnapshot(UMBRA_LOCAL_CHART_CURRENT_KEY, { date: dateKey, basis, ranksByKey });
  } else {
    const orderChanged = JSON.stringify(prevCurr.ranksByKey) !== JSON.stringify(ranksByKey);
    if (prevCurr.date !== dateKey || orderChanged) {
      prevSnap = prevCurr;
      saveChartSnapshot(UMBRA_LOCAL_CHART_SNAPSHOT_KEY, prevCurr);
      saveChartSnapshot(UMBRA_LOCAL_CHART_CURRENT_KEY, { date: dateKey, basis, ranksByKey });
    }
  }

  return artists.map((item) => {
    const k = getLocalChartItemKey(item);
    const curRank = Number(item.rank) || 0;
    const prevRank = prevSnap && Object.prototype.hasOwnProperty.call(prevSnap.ranksByKey, k)
      ? Number(prevSnap.ranksByKey[k])
      : null;
    const rankDelta = prevRank && curRank > 0 ? prevRank - curRank : null;
    return {
      ...item,
      rankDelta: Number.isFinite(rankDelta) ? rankDelta : null,
    };
  });
}

function formatCompactStreams(count) {
  const n = Math.max(0, Math.round(Number(count) || 0));
  if (n <= 0) return "";
  if (n >= 1_000_000_000) {
    const v = n / 1_000_000_000;
    return `${v < 10 ? v.toFixed(1) : Math.round(v)}B`;
  }
  if (n >= 1_000_000) {
    const v = n / 1_000_000;
    return `${v < 100 ? v.toFixed(1) : Math.round(v)}M`;
  }
  if (n >= 1_000) {
    const v = n / 1_000;
    return `${v < 10 ? v.toFixed(1) : Math.round(v)}K`;
  }
  return String(n);
}

function formatLocalChartMetric(item, isTop1 = false) {
  if (!item) return isTop1 ? "Top 1 en España" : "—";
  const streamsNum = Number(item.streams) || 0;
  const streamsFmt = String(item.streamsFormatted || "").trim() || (streamsNum > 0 ? formatCompactStreams(streamsNum) : "");
  const chartWindow = String(item.chartWindow || "").trim().toLowerCase();
  const trackCount = Math.max(0, Number(item.trackCount) || 0);
  const kind = String(item.metricKind || "").trim().toLowerCase();
  const metricText = String(item.metricText || "").trim();

  if (chartWindow === "weekly_top200" && streamsFmt) {
    return isTop1
      ? `${streamsFmt} streams/sem. (Top 200 ES${trackCount > 1 ? ` · ${trackCount} temas` : ""})`
      : `${streamsFmt} / sem.`;
  }
  if (chartWindow === "daily_top200" && streamsFmt) {
    return isTop1
      ? `${streamsFmt} streams/24h (Top 200 ES${trackCount > 1 ? ` · ${trackCount} temas` : ""})`
      : `${streamsFmt} / 24h`;
  }
  if (kind === "streams" && streamsFmt) {
    return isTop1 ? `${streamsFmt} streams (Top 200 ES)` : `${streamsFmt} streams`;
  }
  if (kind === "plays" && metricText) {
    return isTop1 ? `${metricText} (chart)` : metricText;
  }
  if (kind === "plays" && streamsFmt) {
    return `${streamsFmt} reprod.`;
  }
  if (metricText && !/oyentes|suscript|diarios?\s+oficial/i.test(metricText)) {
    return metricText;
  }
  if (trackCount > 0) {
    return trackCount === 1 ? "1 tema en lista" : `${trackCount} temas en lista`;
  }
  return isTop1 ? "Top 1 en España" : "—";
}

function updateUmbraLocalChartFromExplore(exploreRes, nowMs = Date.now()) {
  const dateKey = getLocalDateKey(nowMs);
  const realArtists = Array.isArray(exploreRes?.localChartsEs?.artists)
    ? exploreRes.localChartsEs.artists.filter((a) => a && a.name)
    : [];
  const realTracks = Array.isArray(exploreRes?.localChartsEs?.trendingTracks)
    ? exploreRes.localChartsEs.trendingTracks
    : [];

  let artists = [];
  let dataSource = String(exploreRes?.localChartsEs?.dataSource || "kworb_spotify_es");
  const rankingBasis = String(exploreRes?.localChartsEs?.rankingBasis || dataSource);
  const chartWindow = String(exploreRes?.localChartsEs?.chartWindow || "");
  let updatedAt = String(exploreRes?.localChartsEs?.updatedAt || dateKey);

  if (realArtists.length > 0) {
    artists = realArtists.slice(0, 10).map((a, idx) => ({
      rank: Number(a.rank) || idx + 1,
      name: String(a.name || "").trim(),
      browseId: String(a.browseId || "").trim(),
      thumbnailUrl: String(a.thumbnailUrl || "").trim(),
      streams: Math.max(0, Number(a.streams) || 0),
      streamsFormatted: String(a.streamsFormatted || "").trim(),
      topTrackStreams: Math.max(0, Number(a.topTrackStreams) || 0),
      topTrackStreamsFormatted: String(a.topTrackStreamsFormatted || "").trim(),
      chartWindow: String(a.chartWindow || chartWindow).trim(),
      rankingBasis: String(a.rankingBasis || rankingBasis).trim(),
      metricKind: String(a.metricKind || "").trim(),
      metricText: String(a.metricText || "").trim(),
      trackCount: Math.max(0, Number(a.trackCount) || 0),
      bestPos: Math.max(0, Number(a.bestPos) || 0),
      trend: String(a.trend || "neutral").trim().toLowerCase(),
      rankDelta: typeof a.rankDelta === "number" && Number.isFinite(a.rankDelta) ? a.rankDelta : null,
      featuredTitle: String(a.featuredTitle || "").trim(),
      featuredVideoId: String(a.featuredVideoId || "").trim(),
      featuredAlbumBrowseId: String(a.featuredAlbumBrowseId || "").trim(),
      featuredAlbumName: String(a.featuredAlbumName || "").trim(),
      featuredType: String(a.featuredType || "").trim(),
      featuredThumb: String(a.featuredThumb || "").trim(),
    }));
  } else {
    dataSource = "fallback";
    updatedAt = dateKey;
    const globalList = Array.isArray(exploreRes?.globalTopArtists) ? exploreRes.globalTopArtists : [];
    const esFiltered = globalList.filter((a) => Array.isArray(a?.markets) && a.markets.includes("ES"));
    const pool = esFiltered.length > 0 ? esFiltered : umbraRankedReleases;
    const seen = new Set();
    for (const entry of pool) {
      const name = String(entry?.name || entry?.artistName || "").trim();
      if (!name) continue;
      const key = normalizeArtistMatchKey(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      artists.push({
        rank: artists.length + 1,
        name,
        browseId: String(entry?.browseId || entry?.artistBrowseId || "").trim(),
        thumbnailUrl: String(entry?.thumbnailUrl || "").trim(),
        streams: 0,
        streamsFormatted: "",
        topTrackStreams: 0,
        topTrackStreamsFormatted: "",
        chartWindow: "",
        rankingBasis: "fallback",
        metricKind: "",
        metricText: "",
        trackCount: 0,
        trend: "neutral",
        rankDelta: null,
        featuredTitle: String(entry?.title || "").trim(),
        featuredVideoId: String(entry?.videoId || "").trim(),
        featuredAlbumBrowseId: String(entry?.albumBrowseId || "").trim(),
        featuredType: entry?.title ? formatReleaseTypeLabel(entry?.type).toUpperCase() : "",
        featuredThumb: String(entry?.thumbnailUrl || "").trim(),
      });
      if (artists.length >= 10) break;
    }
  }

  if (artists.length === 0) return;

  const computedWithDeltas = computeAndPersistUmbraChartDeltas(artists, dateKey, rankingBasis);
  const artistsWithDeltas = computedWithDeltas.map((item, idx) => {
    const backendDelta =
      typeof artists[idx]?.rankDelta === "number" && Number.isFinite(artists[idx].rankDelta)
        ? artists[idx].rankDelta
        : null;
    const finalDelta = backendDelta !== null ? backendDelta : item.rankDelta;
    const finalTrend =
      finalDelta !== null
        ? finalDelta > 0
          ? "up"
          : finalDelta < 0
            ? "down"
            : "neutral"
        : "neutral";
    return {
      ...item,
      rankDelta: finalDelta,
      trend: finalTrend,
    };
  });
  const payload = {
    market: "ES",
    updatedAt,
    cacheDate: dateKey,
    dataSource,
    rankingBasis,
    chartWindow,
    artists: artistsWithDeltas,
    trendingTracks: realTracks.slice(0, 15),
  };
  umbraLocalChartEs = payload;
  saveUmbraLocalChartCache(payload);
}

function getUmbraLocalRankItems() {
  if (umbraLocalChartEs && Array.isArray(umbraLocalChartEs.artists) && umbraLocalChartEs.artists.length > 0) {
    return {
      items: umbraLocalChartEs.artists,
      dataSource: umbraLocalChartEs.dataSource || "ytmusic_charts_es",
      updatedAt: umbraLocalChartEs.updatedAt || "",
    };
  }
  const seen = new Set();
  const fallback = [];
  for (const rel of umbraRankedReleases || []) {
    const name = String(rel?.artistName || "").trim();
    if (!name) continue;
    const key = normalizeArtistMatchKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    fallback.push({
      rank: fallback.length + 1,
      name,
      browseId: String(rel?.artistBrowseId || "").trim(),
      thumbnailUrl: String(rel?.thumbnailUrl || "").trim(),
      subscribers: "",
      trend: "neutral",
      rankDelta: null,
      featuredTitle: String(rel?.title || "").trim(),
      featuredVideoId: String(rel?.videoId || "").trim(),
      featuredAlbumBrowseId: String(rel?.albumBrowseId || (String(rel?.browseId || "").startsWith("MPREb_") ? rel.browseId : "")).trim(),
      featuredType: rel?.title ? formatReleaseTypeLabel(rel?.type).toUpperCase() : "",
      featuredThumb: String(rel?.thumbnailUrl || "").trim(),
    });
    if (fallback.length >= 6) break;
  }
  return {
    items: fallback,
    dataSource: fallback.length > 0 ? "fallback" : "loading",
    updatedAt: "",
  };
}

function resolveRankReleaseTag(item) {
  const ft = String(item?.featuredType || "").trim().toUpperCase();
  if (ft === "NUEVO ÁLBUM" || ft === "ÁLBUM" || ft === "ALBUM" || ft === "NUEVO EP" || ft === "EP") return "ÁLBUM";
  if (ft === "NUEVO SINGLE" || ft === "SINGLE") return "SINGLE";
  return "";
}

function resolveRankStatusBadge(item) {
  if (typeof item?.rankDelta === "number" && item.rankDelta > 0) {
    return {
      label: `▲ +${item.rankDelta}`,
      cls: "is-up",
      title: item.rankDelta === 1 ? "Subió 1 posición" : `Subió ${item.rankDelta} posiciones`,
    };
  }
  if (typeof item?.rankDelta === "number" && item.rankDelta < 0) {
    const abs = Math.abs(item.rankDelta);
    return {
      label: `▼ ${item.rankDelta}`,
      cls: "is-down",
      title: abs === 1 ? "Bajó 1 posición" : `Bajó ${abs} posiciones`,
    };
  }
  const tr = String(item?.trend || "neutral").trim().toLowerCase();
  if (tr === "up") {
    return { label: "▲", cls: "is-up", title: "En alza" };
  }
  if (tr === "down") {
    return { label: "▼", cls: "is-down", title: "A la baja" };
  }
  return { label: "—", cls: "is-stable", title: "Sin cambios" };
}

function wireUmbraAvatarFallbacks(root) {
  if (!root) return;
  root.querySelectorAll("img[data-fallback-initials]").forEach((img) => {
    if (img.dataset.umbraFallbackBound === "1") return;
    img.dataset.umbraFallbackBound = "1";
    const swapToMonogram = () => {
      const initials = String(img.dataset.fallbackInitials || "AE").slice(0, 2);
      const wrap = img.parentElement;
      if (!wrap) return;
      wrap.classList.remove("is-skeleton");
      wrap.classList.add("is-monogram", "is-loaded");
      const monoClass = wrap.classList.contains("umbra-rank-spotlight-media")
        ? "umbra-rank-spotlight-mono"
        : wrap.classList.contains("rank-thumb") || wrap.classList.contains("umbra-pulse-artist-avatar")
          ? "rank-monogram"
          : wrap.classList.contains("artist-avatar")
            ? "artist-avatar-monogram"
            : "umbra-quick-monogram";
      img.replaceWith(Object.assign(document.createElement("span"), {
        className: monoClass,
        textContent: initials,
      }));
    };
    // Remote images managed by state.js go through 2 controlled retries before monogram fallback.
    if (img.dataset.remoteImg !== "1") {
      img.addEventListener("error", swapToMonogram, { once: true });
    }
    if (img.complete && img.naturalWidth === 0 && img.getAttribute("src")) {
      swapToMonogram();
    }
  });
}
let umbraLastShelfScored = [];
let umbraPreloadedNext = null;
let umbraPreloadSeq = 0;
let umbraAutoRotateTimer = null;
let umbraHeroHovered = false;
let umbraTransitionInFlight = false;
let umbraHeroTransitionTimer = null;

function stopUmbraAutoRotate() {
  if (umbraAutoRotateTimer !== null) {
    clearTimeout(umbraAutoRotateTimer);
    umbraAutoRotateTimer = null;
  }
}

function resetUmbraAutoRotate() {
  stopUmbraAutoRotate();
  if (typeof document !== "undefined" && document.hidden) return;
  if (!usesEditorialViews() || state.activeView !== "home" || state.offlineMode) return;
  if (umbraHeroHovered || umbraHeroContenders.length < 2) return;
  umbraAutoRotateTimer = setTimeout(() => {
    umbraAutoRotateTimer = null;
    advanceUmbraHeroAuto();
  }, UMBRA_HERO_AUTOROTATE_MS);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopUmbraAutoRotate();
    } else if (usesEditorialViews() && state.activeView === "home") {
      resetUmbraAutoRotate();
    }
  });
}

function prefersReducedMotion() {
  try {
    return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function buildUmbraContenders(heroScored) {
  if (!Array.isArray(heroScored) || heroScored.length === 0) return [];
  const topScore = Number(heroScored[0]?.score || 0);
  const minScore = topScore >= 14 ? topScore - 4 : topScore - 2;
  const contenders = [];
  const seenContenderArtists = new Set();
  const pushIfValid = (cand) => {
    if (!cand?.browseId || !cand?.title) return false;
    const artKey = getArtistDedupKey(cand);
    if (!artKey || artKey === "n:" || seenContenderArtists.has(artKey)) return false;
    seenContenderArtists.add(artKey);
    contenders.push({ cand, artKey, id: String(cand.browseId).trim().toLowerCase() });
    return true;
  };
  for (const cand of heroScored) {
    if (Number(cand.score || 0) < minScore) break;
    pushIfValid(cand);
    if (contenders.length >= 8) break;
  }
  if (contenders.length < 6) {
    const nowMs = Date.now();
    for (const cand of heroScored) {
      if (!isCurrentYearNovelty(cand, nowMs)) continue;
      pushIfValid(cand);
      if (contenders.length >= 8) break;
    }
  }
  if (contenders.length < 6) {
    for (const cand of heroScored) {
      pushIfValid(cand);
      if (contenders.length >= 8) break;
    }
  }
  return contenders;
}

function pickNextCircularContender(contenders, prev, recent) {
  if (!Array.isArray(contenders) || contenders.length === 0) return null;
  if (!prev) return { entry: contenders[0], cycleReset: false };
  const prevArtistKey = getArtistDedupKey(prev);
  const chosen = contenders.find(
    (c) =>
      !isSameReleaseAsHero(c.cand, prev) &&
      c.artKey !== prevArtistKey &&
      !recent.artists.includes(c.artKey) &&
      !recent.ids.includes(c.id)
  );
  if (chosen) {
    return { entry: chosen, cycleReset: false };
  }
  if (contenders.length > 1) {
    const wrapped = contenders.find(
      (c) => !isSameReleaseAsHero(c.cand, prev) && c.artKey !== prevArtistKey
    );
    if (wrapped) {
      return { entry: wrapped, cycleReset: true };
    }
  }
  return null;
}

function scheduleNextUmbraHeroPreload() {
  if (state.offlineMode || !umbraHeroWinner || umbraHeroContenders.length < 2) return;
  const nextPick = pickNextCircularContender(umbraHeroContenders, umbraHeroWinner, umbraHeroRecent);
  if (!nextPick) return;
  if (umbraPreloadedNext?.winner?.browseId === nextPick.entry.cand.browseId) return;
  const seq = ++umbraPreloadSeq;
  enrichUmbraHeroCandidate(nextPick.entry.cand, Date.now())
    .then((winner) => {
      if (seq !== umbraPreloadSeq || !winner) return;
      umbraPreloadedNext = { winner, cycleReset: nextPick.cycleReset };
    })
    .catch(() => {});
}

function clearUmbraRetryTimer() {
  if (umbraRetryTimer !== null) {
    clearTimeout(umbraRetryTimer);
    umbraRetryTimer = null;
  }
}

export function notifyUmbraEngineReady() {
  umbraEngineReady = true;
  if (!usesEditorialViews() || state.offlineMode || umbraHeroWinner) return;
  if (isRefreshingHero || umbraHeroInFlight) return;
  clearUmbraRetryTimer();
  umbraRetryCount = 0;
  umbraLongCooldownUntil = 0;
  resolveTopReleaseHero({ forceRefresh: false });
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    if (!usesEditorialViews() || state.offlineMode || umbraHeroWinner) return;
    if (!umbraEngineReady || isRefreshingHero || umbraHeroInFlight) return;
    clearUmbraRetryTimer();
    umbraRetryCount = 0;
    umbraLongCooldownUntil = 0;
    resolveTopReleaseHero({ forceRefresh: true, isAutoRetry: true });
  });
}

function scheduleUmbraSilentRetry() {
  if (state.offlineMode || umbraHeroWinner) return;
  clearUmbraRetryTimer();
  if (umbraRetryCount >= UMBRA_RETRY_BACKOFF_MS.length) {
    // Only apply the 5-minute cooldown after all automatic retries are exhausted
    umbraLongCooldownUntil = Date.now() + UMBRA_HERO_RETRY_COOLDOWN_MS;
    return;
  }
  const delayMs = UMBRA_RETRY_BACKOFF_MS[umbraRetryCount];
  umbraRetryCount += 1;
  umbraRetryTimer = setTimeout(() => {
    umbraRetryTimer = null;
    if (state.offlineMode || umbraHeroWinner) return;
    if (isRefreshingHero || umbraHeroInFlight) return;
    resolveTopReleaseHero({ forceRefresh: true, isAutoRetry: true });
  }, delayMs);
  if (!umbraHeroWinner) {
    patchUmbraHeroDom();
  }
}

function splitTrackArtistNames(rawArtist) {
  const s = String(rawArtist || "").trim();
  if (!s) return [];
  const parts = s
    .split(/\s*(?:,|&|;|\bfeat\.?|\bft\.?|\bwith\b|\s+x\s+)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    if (!isRealArtistName(part)) continue;
    if (isGenericMixOrCompilationTitle(part, part)) continue;
    const key = normalizeArtistMatchKey(part);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out;
}

/**
 * Dedicated Umbra "Vuelve a escuchar" builder.
 * Prioritizes recently played artists with real recurrence (>= 2 local tracks)
 * or followed status, filtering out one-off noise clicks and generic mixes.
 * Playlists and Favorites are only used as a last-resort fallback if fewer than 6 cards remain.
 */
function buildUmbraQuickItems(favorites = [], followedArtists = []) {
  const stats = new Map();
  const ensure = (rawName) => {
    const clean = String(rawName || "").trim();
    const key = normalizeArtistMatchKey(clean);
    if (!key) return null;
    let entry = stats.get(key);
    if (!entry) {
      entry = {
        key,
        name: clean,
        query: clean,
        browseId: "",
        thumbnailUrl: "",
        isFollowed: false,
        followedIdx: 999,
        recentIdx: -1,
        favCount: 0,
        playlistTrackCount: 0,
        libraryTrackCount: 0,
      };
      stats.set(key, entry);
    }
    return entry;
  };

  for (const tr of Array.isArray(favorites) ? favorites : []) {
    const thumb = String(tr?.thumbnailUrl || "").trim();
    for (const artName of splitTrackArtistNames(tr?.artist)) {
      const e = ensure(artName);
      if (!e) continue;
      e.favCount += 1;
      if (!e.thumbnailUrl && thumb) e.thumbnailUrl = thumb;
    }
  }

  for (const pl of Array.isArray(state.playlists) ? state.playlists : []) {
    const resolvedTracks = resolvePlaylistTracks(pl);
    for (const tr of resolvedTracks) {
      const thumb = String(tr?.thumbnailUrl || "").trim();
      for (const artName of splitTrackArtistNames(tr?.artist)) {
        const e = ensure(artName);
        if (!e) continue;
        e.playlistTrackCount += 1;
        if (!e.thumbnailUrl && thumb) e.thumbnailUrl = thumb;
      }
    }
  }

  for (const tr of Array.isArray(state.tracks) ? state.tracks : []) {
    for (const artName of splitTrackArtistNames(tr?.artist)) {
      const e = ensure(artName);
      if (e) e.libraryTrackCount += 1;
    }
  }

  (Array.isArray(followedArtists) ? followedArtists : []).forEach((art, idx) => {
    if (!art?.name || !isRealArtistName(art.name) || isArtistDismissed(art.name)) return;
    const e = ensure(art.name);
    if (!e) return;
    e.isFollowed = true;
    e.followedIdx = Math.min(e.followedIdx, idx);
    e.name = art.name;
    e.query = art.query || art.name;
    if (art.browseId) e.browseId = art.browseId;
    if (art.thumbnailUrl) e.thumbnailUrl = art.thumbnailUrl;
  });

  (Array.isArray(state.recentArtists) ? state.recentArtists : []).forEach((rawName, idx) => {
    const clean = String(rawName || "").trim();
    if (!clean || !isRealArtistName(clean) || isArtistDismissed(clean)) return;
    if (isGenericMixOrCompilationTitle(clean, clean)) return;
    const e = ensure(clean);
    if (!e) return;
    if (e.recentIdx < 0) e.recentIdx = idx;
    const meta = state.artistSpotlights?.get?.(clean.toLowerCase());
    if (meta) {
      if (!e.isFollowed && meta.name) e.name = meta.name;
      if (!e.browseId && meta.browseId) e.browseId = meta.browseId;
      if (!e.thumbnailUrl && meta.thumbnailUrl) e.thumbnailUrl = meta.thumbnailUrl;
    }
  });

  const getRecurrence = (e) => e.favCount + e.playlistTrackCount + e.libraryTrackCount;
  const toArtistCard = (e, subtitle) => {
    let rawThumb = e.thumbnailUrl || "";
    if (!rawThumb && state.artistSpotlights?.get) {
      const spot = state.artistSpotlights.get(e.name.toLowerCase()) || state.artistSpotlights.get(e.key);
      if (spot?.thumbnailUrl) rawThumb = spot.thumbnailUrl;
    }
    if (!rawThumb && Array.isArray(followedArtists)) {
      const match = followedArtists.find(
        (fa) => fa?.thumbnailUrl && normalizeArtistMatchKey(fa.name) === e.key
      );
      if (match?.thumbnailUrl) rawThumb = match.thumbnailUrl;
    }
    if (!rawThumb && state.artistProfilesByKey && typeof state.artistProfilesByKey.values === "function") {
      for (const prof of state.artistProfilesByKey.values()) {
        if (prof?.artist?.thumbnailUrl && normalizeArtistMatchKey(prof.artist.name) === e.key) {
          rawThumb = prof.artist.thumbnailUrl;
          break;
        }
      }
    }
    if (!rawThumb && Array.isArray(umbraLocalChartEs?.artists)) {
      const chartMatch = umbraLocalChartEs.artists.find(
        (ca) => ca?.thumbnailUrl && normalizeArtistMatchKey(ca.name) === e.key
      );
      if (chartMatch?.thumbnailUrl) rawThumb = chartMatch.thumbnailUrl;
    }
    return {
      kind: "artist",
      title: e.name,
      subtitle,
      coverUrl: rawThumb ? buildThumbUrl(rawThumb) : "",
      initials: getArtistInitials(e.name),
      isData: false,
      artistQuery: e.query || e.name,
    };
  };

  const pickedKeys = new Set();
  const items = [];

  // Tier 1: Recently played artists with real recurrence (>= 2 local tracks) or followed status
  const tier1 = [...stats.values()]
    .filter((e) => e.recentIdx >= 0 && (e.isFollowed || getRecurrence(e) >= 2))
    .map((e) => {
      const rec = getRecurrence(e);
      const score = Math.max(1, 12 - e.recentIdx) + Math.min(12, rec * 2.5) + (e.isFollowed ? 4 : 0);
      return { e, rec, score };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.rec !== a.rec) return b.rec - a.rec;
      return a.e.recentIdx - b.e.recentIdx;
    });

  const UMBRA_QUICK_LIMIT = 6;

  for (const { e, rec } of tier1) {
    if (items.length >= UMBRA_QUICK_LIMIT) break;
    if (pickedKeys.has(e.key)) continue;
    pickedKeys.add(e.key);
    const sub =
      e.isFollowed && rec >= 2
        ? "En tu rotación"
        : e.isFollowed
          ? "Escuchado recientemente"
          : `En tu rotación · ${e.favCount >= 2 ? `${e.favCount} favoritas` : formatSongCountLabel(rec)}`;
    items.push(toArtistCard(e, sub));
  }

  // Tier 2a: Remaining followed artists ordered by local affinity/activity
  if (items.length < UMBRA_QUICK_LIMIT) {
    const tier2a = [...stats.values()]
      .filter((e) => e.isFollowed && !pickedKeys.has(e.key))
      .sort((a, b) => {
        const diff = getRecurrence(b) - getRecurrence(a);
        if (diff !== 0) return diff;
        return a.followedIdx - b.followedIdx;
      });
    for (const e of tier2a) {
      if (items.length >= UMBRA_QUICK_LIMIT) break;
      pickedKeys.add(e.key);
      items.push(toArtistCard(e, "Artista seguido"));
    }
  }

  // Tier 2b: Other recurrent artists from favorites/playlists/library
  if (items.length < UMBRA_QUICK_LIMIT) {
    const tier2b = [...stats.values()]
      .filter((e) => !pickedKeys.has(e.key) && getRecurrence(e) >= 2 && !isArtistDismissed(e.name))
      .sort((a, b) => getRecurrence(b) - getRecurrence(a));
    for (const e of tier2b) {
      if (items.length >= UMBRA_QUICK_LIMIT) break;
      pickedKeys.add(e.key);
      items.push(toArtistCard(e, "En tu biblioteca"));
    }
  }

  // Tier 3: Last-resort fallback only if still fewer than 8 items
  if (items.length < UMBRA_QUICK_LIMIT) {
    const playlistsWithMeta = (Array.isArray(state.playlists) ? state.playlists : [])
      .map((pl) => ({
        pl,
        tracks: resolvePlaylistTracks(pl),
        ts: Date.parse(pl?.lastPlayedAt || "") || 0,
      }))
      .sort((a, b) => b.ts - a.ts);

    const makePlaylistCard = ({ pl, tracks }) => {
      let coverUrl = "";
      let isData = false;
      if (pl.coverImage) {
        if (pl.coverImage.startsWith("data:")) {
          coverUrl = pl.coverImage;
          isData = true;
        } else {
          coverUrl = buildThumbUrl(pl.coverImage);
        }
      } else {
        const firstThumb = tracks.find((t) => t?.thumbnailUrl)?.thumbnailUrl || "";
        if (firstThumb) coverUrl = buildThumbUrl(firstThumb);
      }
      return {
        kind: "playlist",
        title: pl.name,
        subtitle: formatSongCountLabel(tracks.length),
        coverUrl,
        initials: getArtistInitials(pl.name),
        isData,
        pl,
        tracks,
      };
    };

    for (const entry of playlistsWithMeta.filter((p) => p.tracks.length > 0)) {
      if (items.length >= UMBRA_QUICK_LIMIT) break;
      items.push(makePlaylistCard(entry));
    }
    if (items.length < UMBRA_QUICK_LIMIT && favorites.length >= 2) {
      const latestThumb = favorites.find((t) => t?.thumbnailUrl)?.thumbnailUrl || "";
      items.push({
        kind: "fav-radio",
        title: "Tus Favoritos",
        subtitle: formatSongCountLabel(favorites.length),
        coverUrl: latestThumb ? buildThumbUrl(latestThumb) : "",
        initials: "FV",
        isData: false,
      });
    }
    for (const entry of playlistsWithMeta.filter((p) => p.tracks.length === 0)) {
      if (items.length >= UMBRA_QUICK_LIMIT) break;
      items.push(makePlaylistCard(entry));
    }
  }

  // Tier 3b: Pad with top local chart & recommended artists if still sparse (< 6)
  if (items.length < 6) {
    const pushExtraArtist = (art, subLabel) => {
      if (items.length >= UMBRA_QUICK_LIMIT) return;
      const name = String(art?.name || "").trim();
      if (!name || !isRealArtistName(name) || isArtistDismissed(name)) return;
      const key = normalizeArtistMatchKey(name);
      if (!key || pickedKeys.has(key)) return;
      pickedKeys.add(key);
      const rawThumb = String(art?.thumbnailUrl || "").trim();
      items.push({
        kind: "artist",
        title: name,
        subtitle: subLabel,
        coverUrl: rawThumb ? buildThumbUrl(rawThumb) : "",
        initials: getArtistInitials(name),
        isData: false,
        artistQuery: art.query || name,
      });
    };
    for (const ca of Array.isArray(umbraLocalChartEs?.artists) ? umbraLocalChartEs.artists : []) {
      pushExtraArtist(ca, "Tendencia en España");
    }
    for (const ra of getHomeRecommendedArtists(16)) {
      pushExtraArtist(ra, "Sugerido para ti");
    }
  }

  return items.slice(0, UMBRA_QUICK_LIMIT);
}

function collectUmbraQuickCoverUrls() {
  const favorites = Array.isArray(state.favorites) ? state.favorites : [];
  return buildUmbraQuickItems(favorites, getHomeFollowedArtists())
    .filter((item) => item?.coverUrl && !item.isData)
    .map((item) => item.coverUrl);
}

/**
 * Collect deduplicated cover/avatar thumbnail URLs currently shown in Umbra Principal
 * (Hero, Recientes, 01 // ESTRENOS, and 02 // TOP ESPAÑA rows 1-10).
 */
export function collectUmbraVisibleCoverUrls() {
  const urls = [];
  if (umbraHeroWinner?.artistAvatarUrl) {
    urls.push(buildThumbUrl(umbraHeroWinner.artistAvatarUrl));
  }
  if (umbraHeroWinner?.thumbnailUrl) {
    urls.push(buildThumbUrl(umbraHeroWinner.thumbnailUrl));
  }
  urls.push(...collectUmbraQuickCoverUrls());
  for (const rel of (umbraRankedReleases || []).slice(0, 8)) {
    const raw = String(rel?.thumbnailUrl || rel?.artistAvatarUrl || "").trim();
    if (raw) urls.push(buildThumbUrl(raw));
  }
  const localChart = getUmbraLocalRankItems();
  for (const item of (localChart?.items || []).slice(0, 10)) {
    const avatar = resolveRankArtistAvatar(item);
    if (avatar) urls.push(buildThumbUrl(avatar));
  }
  return [...new Set(urls.filter(Boolean))];
}

/**
 * Returns true when any core Umbra Principal section still lacks data.
 */
export function isUmbraHomeIncomplete() {
  return (
    !umbraHeroWinner ||
    !Array.isArray(umbraRankedReleases) ||
    umbraRankedReleases.length === 0 ||
    (getUmbraLocalRankItems()?.items || []).length === 0
  );
}

/**
 * Bounded startup preload for Umbra Principal so the Hero portrait and initial
 * visible row covers are resolved and decoded before dismissing the boot splash.
 */
export async function preloadUmbraHome({ maxWaitMs = 45000 } = {}) {
  if (!usesEditorialViews() || state.offlineMode) return;
  umbraEngineReady = true;
  const deadline = Date.now() + maxWaitMs;
  const work = (async () => {
    await resolveTopReleaseHero({ forceRefresh: false });
    if (!umbraHeroWinner && !state.offlineMode && deadline - Date.now() > 6000) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (!umbraHeroWinner && !state.offlineMode) {
        await resolveTopReleaseHero({ forceRefresh: true, isAutoRetry: true });
      }
    }
    const uniqueUrls = collectUmbraVisibleCoverUrls().slice(0, 36);
    if (uniqueUrls.length > 0) {
      const perImageTimeoutMs = Math.max(1500, Math.min(8000, deadline - Date.now()));
      await Promise.allSettled(
        uniqueUrls.map((u) => preloadImageWithDecode(u, perImageTimeoutMs))
      );
    }
    patchUmbraHeroDom();
  })();

  await Promise.race([
    work,
    new Promise((resolve) => setTimeout(resolve, maxWaitMs)),
  ]);
}

function computeClassicQuickLayout(total, width) {
  if (total <= 0) return { cols: 1, visible: 0 };
  if (total === 1 || width < 500) return { cols: 1, visible: total };
  if (total === 2) return { cols: 2, visible: 2 };
  if (total === 3) return width >= 680 ? { cols: 3, visible: 3 } : { cols: 2, visible: 2 };
  if (total === 4) return width >= 900 ? { cols: 4, visible: 4 } : { cols: 2, visible: 4 };
  if (total === 5) return width >= 960 ? { cols: 5, visible: 5 } : { cols: 2, visible: 4 };
  return width >= 820 ? { cols: 3, visible: 6 } : { cols: 2, visible: 6 };
}

function computeClassicDiscoverLayout(total, width) {
  const maxCols = width >= 1120 ? 5 : width >= 860 ? 4 : width >= 620 ? 3 : 2;
  if (total <= 0) return { mode: "grid", cols: maxCols, visible: 0 };
  if (total === 1) return { mode: "grid", cols: Math.min(3, maxCols), visible: 1 };
  if (total <= maxCols) return { mode: "grid", cols: total, visible: total };
  if (total % maxCols === 0) return { mode: "grid", cols: maxCols, visible: total };
  if (maxCols - 1 >= 3 && total % (maxCols - 1) === 0) {
    return { mode: "grid", cols: maxCols - 1, visible: total };
  }
  return { mode: "grid", cols: maxCols, visible: Math.floor(total / maxCols) * maxCols };
}

function applyClassicHomeBalance(homeStream) {
  const w = homeStream.clientWidth || Math.max(360, window.innerWidth - 316);

  const quickGrid = homeStream.querySelector(".home-quick-grid");
  if (quickGrid) {
    const cards = Array.from(quickGrid.querySelectorAll(".home-quick-card"));
    const layout = computeClassicQuickLayout(cards.length, w);
    quickGrid.classList.remove("is-classic-rail");
    quickGrid.style.setProperty("--home-quick-cols", String(layout.cols));
    cards.forEach((card, idx) => {
      card.classList.toggle("is-classic-hidden", idx >= layout.visible);
    });
  }

  for (const selector of [".home-discover-grid", ".home-releases-grid"]) {
    homeStream.querySelectorAll(selector).forEach((grid) => {
      const cards = Array.from(grid.querySelectorAll(".discover-card"));
      const layout = computeClassicDiscoverLayout(cards.length, w);
      grid.style.setProperty("--home-discover-cols", String(layout.cols));
      cards.forEach((card, idx) => {
        card.classList.toggle("is-classic-hidden", idx >= layout.visible);
      });
    });
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour >= 6 && hour < 13) return "Buenos días";
  if (hour >= 13 && hour < 21) return "Buenas tardes";
  return "Buenas noches";
}

function seededShuffle(items, seed) {
  const arr = [...(items || [])];
  let s = (Math.abs(Number(seed) || 1) + 0x6d2b79f5) >>> 0;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const rand = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    const j = Math.floor(rand * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getRotatingSubtitle(seed) {
  const options = [
    "Tu música, descubrimientos y artistas al alcance",
    "Nuevas mezclas listas para esta sesión",
    "Retoma tus playlists o descubre algo diferente hoy",
    "Selección dinámica adaptada a lo que escuchas",
  ];
  return options[Math.abs(Number(seed) || 0) % options.length];
}

function computeArtistPageSize(container) {
  const width = container?.clientWidth || window.innerWidth - 280;
  return Math.max(4, Math.min(7, Math.floor((Math.max(480, width) - 48) / 146)));
}

function loadUmbraHeroCache() {
  try {
    // Purge legacy v1..v4 caches when upgrading to split recency-first v5 ranking
    for (const legacyKey of UMBRA_TOP_RELEASE_LEGACY_CACHE_KEYS) {
      localStorage.removeItem(legacyKey);
    }
    const raw = localStorage.getItem(UMBRA_TOP_RELEASE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.browseId || !parsed.title || !parsed.artist) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function getLocalDateKey(ms = Date.now()) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isUmbraHeroCacheFresh(winner, nowMs = Date.now()) {
  if (!winner?.lastChecked) return false;
  if (nowMs - Number(winner.lastChecked) >= UMBRA_HERO_CACHE_TTL_MS) return false;
  return String(winner.cacheDate || "") === getLocalDateKey(nowMs);
}

function saveUmbraHeroCache(winner) {
  if (!winner || !winner.browseId) return;
  try {
    localStorage.setItem(UMBRA_TOP_RELEASE_CACHE_KEY, JSON.stringify(winner));
  } catch {
    // Ignore storage quota errors
  }
}

function loadUmbraHeroDailyHistory() {
  try {
    const raw = localStorage.getItem(UMBRA_HERO_DAILY_HISTORY_KEY);
    if (!raw) return { lastDate: "", recentIds: [], recentArtists: [] };
    const parsed = JSON.parse(raw);
    return {
      lastDate: String(parsed?.lastDate || ""),
      recentIds: Array.isArray(parsed?.recentIds) ? parsed.recentIds.filter(Boolean).slice(-5) : [],
      recentArtists: Array.isArray(parsed?.recentArtists) ? parsed.recentArtists.filter(Boolean).slice(-5) : [],
    };
  } catch {
    return { lastDate: "", recentIds: [], recentArtists: [] };
  }
}

function recordUmbraHeroDailyWinner(winner, dateKey) {
  if (!winner) return;
  try {
    const prev = loadUmbraHeroDailyHistory();
    const id = String(winner.browseId || "").trim().toLowerCase();
    const artKey = getArtistDedupKey(winner);
    const recentIds = id
      ? [...prev.recentIds.filter((x) => x !== id), id].slice(-5)
      : prev.recentIds.slice(-5);
    const recentArtists =
      artKey && artKey !== "n:"
        ? [...prev.recentArtists.filter((x) => x !== artKey), artKey].slice(-5)
        : prev.recentArtists.slice(-5);
    localStorage.setItem(
      UMBRA_HERO_DAILY_HISTORY_KEY,
      JSON.stringify({ lastDate: dateKey, recentIds, recentArtists })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function loadUmbraRankedReleasesCache() {
  try {
    for (const legacyKey of UMBRA_RANKED_RELEASES_LEGACY_CACHE_KEYS) {
      localStorage.removeItem(legacyKey);
    }
    const raw = localStorage.getItem(UMBRA_RANKED_RELEASES_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      umbraRankedCacheMeta = { cacheDate: "", savedAt: 0, source: "legacy" };
      return parsed.filter((r) => r && r.browseId && r.title && isOfficialArtistReleaseItem(r, { allowTracks: true }));
    }
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.items)) {
      umbraRankedCacheMeta = {
        cacheDate: String(parsed.cacheDate || ""),
        savedAt: Number(parsed.savedAt) || 0,
        source: String(parsed.source || ""),
      };
      return parsed.items.filter((r) => r && r.browseId && r.title && isOfficialArtistReleaseItem(r, { allowTracks: true }));
    }
    return [];
  } catch {
    return [];
  }
}

function isUmbraRankedCacheFresh(meta, nowMs = Date.now()) {
  if (!meta?.savedAt) return false;
  if (nowMs - Number(meta.savedAt) >= UMBRA_RANKED_CACHE_TTL_MS) return false;
  return String(meta.cacheDate || "") === getLocalDateKey(nowMs);
}

function saveUmbraRankedReleasesCache(list, meta = {}) {
  if (!Array.isArray(list)) return;
  const nowMs = Date.now();
  const cacheDate = String(meta.cacheDate || getLocalDateKey(nowMs));
  const source = String(meta.source || "");
  umbraRankedCacheMeta = { cacheDate, savedAt: nowMs, source };
  try {
    localStorage.setItem(
      UMBRA_RANKED_RELEASES_CACHE_KEY,
      JSON.stringify({
        cacheDate,
        savedAt: nowMs,
        source,
        items: list.slice(0, 10),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function isUmbraDevDiagnostics() {
  try {
    const pySrc = String(state.appInfo?.engine?.pythonSource || "").toLowerCase();
    if (pySrc === "workspace" || pySrc === "venv") return true;
    return typeof window !== "undefined" && /[?&]dev(=|&|$)/i.test(String(window.location?.search || ""));
  } catch {
    return false;
  }
}

function computeKworbBonus(cand, maxBonus = 5) {
  const trackStreams = Math.max(0, Number(cand?.kworbTrackStreams) || 0);
  const artistStreams = Math.max(0, Number(cand?.kworbArtistStreams) || 0);
  const isDaily = String(cand?.kworbPeriod || "").toLowerCase() === "daily";
  const scale = isDaily ? 1 / 7 : 1;

  if (trackStreams > 0) {
    if (trackStreams >= 1_800_000 * scale) return maxBonus;
    if (trackStreams >= 1_000_000 * scale) return Math.round(maxBonus * 0.8 * 10) / 10;
    if (trackStreams >= 500_000 * scale) return Math.round(maxBonus * 0.6 * 10) / 10;
    return Math.round(maxBonus * 0.4 * 10) / 10;
  }
  if (artistStreams > 0) {
    if (artistStreams >= 8_000_000 * scale) return Math.round(maxBonus * 0.6 * 10) / 10;
    if (artistStreams >= 3_000_000 * scale) return Math.round(maxBonus * 0.4 * 10) / 10;
    if (artistStreams >= 800_000 * scale) return Math.round(maxBonus * 0.2 * 10) / 10;
  }
  return 0;
}

/**
 * Hero scoring: prioritizes very recent releases regardless of format (single, EP, album),
 * strongly weighting global reach/popularity and real Kworb Spain streams.
 */
function scoreHeroReleaseCandidate(cand, nowMs = Date.now()) {
  const dateInfo = resolveCandidateDateInfo(cand, nowMs);
  const hasRealDate = dateInfo.dateSource === "exact" || dateInfo.dateSource === "first_seen";
  const ageDays = Number.isFinite(dateInfo.ageDays) ? dateInfo.ageDays : Infinity;

  let recencyScore = 0;
  if (hasRealDate) {
    if (ageDays <= 2) recencyScore = 12;
    else if (ageDays <= 7) recencyScore = 9;
    else if (ageDays <= 14) recencyScore = 5;
    else if (ageDays <= 30) recencyScore = 2;
  }

  const isGlobal = Boolean(cand.isGlobalArtist);
  const isFollowed = Boolean(cand.isFollowedArtist);
  const marketCount = Number(cand.marketCount) || 0;
  const bestRank = Number(cand.bestRank) || 999;
  const kworbBonus = computeKworbBonus(cand, 5);

  const baseArtistScore =
    Math.max(isFollowed ? 4 : 0, isGlobal ? 4 : 0) + (isFollowed && isGlobal ? 1 : 0);
  const crossMarketBonus = marketCount >= 3 ? 5 : marketCount === 2 ? 3 : marketCount === 1 ? 1 : 0;
  const leadershipBonus =
    isGlobal || marketCount > 0
      ? bestRank > 0 && bestRank <= 3
        ? 3
        : bestRank <= 10
          ? 2
          : bestRank <= 25
            ? 1
            : 0
      : 0;
  const unknownPenalty = !isGlobal && !isFollowed && marketCount === 0 && kworbBonus === 0 ? -6 : 0;

  // Format-neutral in the Hero: singles, EPs, and albums compete equally.
  const typeScore = 0;
  const freshFormatBonus = 0;

  return {
    baseArtistScore,
    crossMarketBonus,
    leadershipBonus,
    kworbBonus,
    typeScore,
    recencyScore,
    freshFormatBonus,
    unknownPenalty,
    ageDays: hasRealDate && Number.isFinite(ageDays) ? Number(ageDays.toFixed(2)) : null,
    dateSource: dateInfo.dateSource,
    score: Number(
      (
        baseArtistScore +
        crossMarketBonus +
        leadershipBonus +
        kworbBonus +
        recencyScore +
        unknownPenalty
      ).toFixed(2)
    ),
  };
}

/**
 * Lower shelf scoring ("01 // ÍNDICE DE ROTACIÓN"):
 * - Current-cycle novelty (2026+); strongly penalizes 2025 or older releases.
 * - Capped reach + real Kworb ES traction * age decay curve so big earlier-in-cycle
 *   releases can compete without locking out strong new drops.
 * - Slight format preference (Album > EP > Single) paired with final format sort.
 */
function scoreShelfReleaseCandidate(cand, nowMs = Date.now()) {
  const curYear = new Date(nowMs).getUTCFullYear();
  const relYear = parseReleaseYearInt(cand.year || cand.releaseDate);
  const isCurrentCycle = relYear > 0 ? relYear >= curYear : isCurrentYearNovelty(cand, nowMs);
  const cyclePenalty = !isCurrentCycle ? -15 : 0;

  const baseArtistScore = Math.max(cand.isFollowedArtist ? 3.5 : 0, cand.isGlobalArtist ? 3 : 0);
  const marketCount = Number(cand.marketCount) || 0;
  const crossMarketBonus = marketCount >= 3 ? 2.5 : marketCount === 2 ? 1.75 : marketCount === 1 ? 0.75 : 0;
  const bestRank = Number(cand.bestRank) || 999;
  const leadershipBonus =
    bestRank > 0 && bestRank <= 3 ? 1.5 : bestRank <= 10 ? 1.0 : bestRank <= 25 ? 0.5 : 0;
  const cappedReach = Math.min(7, baseArtistScore + crossMarketBonus + leadershipBonus);
  const kworbTractionScore = computeKworbBonus(cand, 4.5);

  const dateInfo = resolveCandidateDateInfo(cand, nowMs);
  const hasRealDate = dateInfo.dateSource === "exact" || dateInfo.dateSource === "first_seen";
  const ageDays = Number.isFinite(dateInfo.ageDays) ? dateInfo.ageDays : Infinity;
  const decay = hasRealDate ? Math.max(0.55, 1 / (1 + ageDays / 90)) : 0.72;

  let recencyScore = 0;
  if (hasRealDate) {
    if (ageDays <= 7) recencyScore = 4.0;
    else if (ageDays <= 21) recencyScore = 2.5;
    else if (ageDays <= 45) recencyScore = 1.2;
    else if (ageDays <= 90) recencyScore = 0.5;
  }

  const normType = normalizeReleaseType(cand.type);
  const typeScore = normType === "album" ? 1.5 : 0;

  return {
    baseArtistScore,
    crossMarketBonus,
    leadershipBonus,
    kworbTractionScore,
    cappedReach: Number(cappedReach.toFixed(2)),
    decay: Number(decay.toFixed(2)),
    typeScore,
    recencyScore,
    cyclePenalty,
    isCurrentCycle,
    score: Number(((cappedReach + kworbTractionScore) * decay + recencyScore + typeScore + cyclePenalty).toFixed(2)),
  };
}

function isSameReleaseAsHero(rel, hero = umbraHeroWinner) {
  if (!rel || !hero) return false;
  const relId = String(rel.browseId || "").trim().toLowerCase();
  const heroId = String(hero.browseId || "").trim().toLowerCase();
  if (relId && heroId && relId === heroId) return true;

  const relAlbId = String(rel.albumBrowseId || "").trim().toLowerCase();
  const heroAlbId = String(hero.albumBrowseId || "").trim().toLowerCase();
  if (relAlbId && heroAlbId && relAlbId === heroAlbId) return true;

  const relVid = String(rel.videoId || "").trim().toLowerCase();
  const heroVid = String(hero.videoId || "").trim().toLowerCase();
  if (relVid && heroVid && relVid === heroVid) return true;

  const relTitle = normalizeReleaseCoreTitle(rel.title);
  const heroTitle = normalizeReleaseCoreTitle(hero.title);
  if (!relTitle || !heroTitle || relTitle !== heroTitle) return false;

  const relArtist = normalizeArtistMatchKey(rel.artistName || rel.artist);
  const heroArtist = normalizeArtistMatchKey(hero.artist || hero.artistName);
  if (relArtist && heroArtist && relArtist === heroArtist) return true;

  const relArtistId = String(rel.artistBrowseId || "").trim().toLowerCase();
  const heroArtistId = String(hero.artistBrowseId || "").trim().toLowerCase();
  return Boolean(relArtistId && heroArtistId && relArtistId === heroArtistId);
}

function isSameArtistAsHero(rel, hero = umbraHeroWinner) {
  if (!rel || !hero) return false;
  const relKey = getArtistDedupKey(rel);
  const heroKey = getArtistDedupKey(hero);
  if (relKey && heroKey && relKey !== "n:" && heroKey !== "n:" && relKey === heroKey) return true;
  const relName = normalizeArtistMatchKey(rel.artistName || rel.artist);
  const heroName = normalizeArtistMatchKey(hero.artist || hero.artistName);
  return Boolean(relName && heroName && relName === heroName);
}

function getUmbraShelfReleases(fallbackReleases = [], maxItems = 36) {
  const nowMs = Date.now();
  const pool = [
    ...(umbraRankedReleases || []),
    ...(Array.isArray(umbraLastShelfScored) ? umbraLastShelfScored : []),
    ...(fallbackReleases || []),
    ...(umbraReleasesExtra || []),
  ];
  const out = [];
  const seenIds = new Set();
  const seenArtists = new Set();
  const seenVariants = new Set();

  const tryPush = (rel, requireCurrentYear) => {
    if (!rel?.browseId || !rel?.title || seenIds.has(rel.browseId)) return;
    if (umbraHeroWinner && (isSameReleaseAsHero(rel, umbraHeroWinner) || isSameArtistAsHero(rel, umbraHeroWinner))) {
      return;
    }
    const artistName = extractReleaseArtistName(rel);
    if (!artistName) return;
    if (requireCurrentYear && !isCurrentYearNovelty(rel, nowMs)) return;
    if (isGenericMixOrCompilationTitle(rel.title, artistName)) return;
    if (!isOfficialArtistReleaseItem({ ...rel, artistName }, { allowTracks: true })) return;

    const artistKey = getArtistDedupKey({ artistBrowseId: rel.artistBrowseId, artistName });
    const coreKey = `${artistKey}::${normalizeReleaseCoreTitle(rel.title)}`;
    if (seenArtists.has(artistKey) || seenVariants.has(coreKey)) return;

    seenIds.add(rel.browseId);
    seenArtists.add(artistKey);
    seenVariants.add(coreKey);
    out.push({
      browseId: rel.browseId,
      albumBrowseId: rel.albumBrowseId || "",
      videoId: rel.videoId || "",
      title: rel.title,
      artistName,
      artistBrowseId: rel.artistBrowseId || "",
      year: rel.year || "",
      type: formatReleaseTypeLabel(rel.type, rel.trackCount),
      trackCount: Number(rel.trackCount) || 0,
      score: Number(rel.score) || 0,
      thumbnailUrl: rel.thumbnailUrl || "",
    });
  };

  // Pass 1: Current-cycle (2026+) unique-artist releases, excluding active Hero
  for (const rel of pool) {
    if (out.length >= maxItems) break;
    tryPush(rel, true);
  }
  // Last-resort fallback only if zero current-cycle releases exist
  if (out.length === 0) {
    for (const rel of pool) {
      if (out.length >= maxItems) break;
      tryPush(rel, false);
    }
  }
  out.sort((a, b) => {
    const fmtDiff = getReleaseFormatOrder(a.type) - getReleaseFormatOrder(b.type);
    if (fmtDiff !== 0) return fmtDiff;
    return (Number(b.score) || 0) - (Number(a.score) || 0);
  });
  return out;
}

function patchUmbraReleasesSlotOnly({ eagerImages = false } = {}) {
  if (!lastUmbraMount?.container) return;
  const relSlot = lastUmbraMount.container.querySelector("#umbra-releases-slot");
  if (!relSlot) return;
  umbraReleasesCols = computeUmbraReleasesCols(relSlot);
  const shelfItems = getUmbraShelfReleases(state.followedReleases || []);
  const maxOffset = Math.max(0, shelfItems.length - umbraReleasesCols);
  if (umbraReleasesOffset > maxOffset) {
    umbraReleasesOffset = maxOffset;
  }
  const relKey = getUmbraReleasesRenderKey(shelfItems);
  relSlot.dataset.umbraRenderKey = relKey;
  relSlot.innerHTML = buildUmbraReleasesHtml(shelfItems, umbraReleasesCols);
  bindRemoteImages(relSlot, { eager: eagerImages });
  wireUmbraReleasesEvents(relSlot, shelfItems, lastUmbraMount.actions);
}

function getUmbraReleasesVisibleSig(items, cols = umbraReleasesCols) {
  const safeCols = Math.max(2, Math.min(7, Number(cols) || 6));
  const maxOffset = Math.max(0, items.length - safeCols);
  const safeOffset = Math.max(0, Math.min(umbraReleasesOffset, maxOffset));
  const sliceIds = items.slice(safeOffset, safeOffset + safeCols).map((r) => r?.browseId || "").join(",");
  const canGoPrev = safeOffset > 0 ? 1 : 0;
  const canGoNext = safeOffset + safeCols < items.length || (!umbraReleasesExhausted && !state.offlineMode) ? 1 : 0;
  return `${safeCols}|${safeOffset}|${canGoPrev}|${canGoNext}|${sliceIds}`;
}

async function fetchMoreUmbraReleasesBatch({ onDemand = false, targetNeeded = umbraReleasesCols } = {}) {
  if (state.offlineMode || umbraReleasesLoadingMore || umbraReleasesExhausted) return false;
  umbraReleasesLoadingMore = true;
  const prevVisibleSig = getUmbraReleasesVisibleSig(getUmbraShelfReleases(state.followedReleases || []));
  if (onDemand) {
    patchUmbraReleasesSlotOnly({ eagerImages: true });
  }

  let added = 0;
  const needed = Math.max(1, targetNeeded || umbraReleasesCols);
  try {
    if (!umbraReleasesQueue) {
      umbraReleasesQueue = buildUmbraReleasesExtraQueue();
      umbraReleasesQueueIdx = 0;
    }
    const knownIds = new Set();
    const knownArtists = new Set();
    const knownVariants = new Set();
    for (const rel of [
      ...(umbraRankedReleases || []),
      ...(Array.isArray(umbraLastShelfScored) ? umbraLastShelfScored : []),
      ...(state.followedReleases || []),
      ...umbraReleasesExtra,
    ]) {
      if (rel?.browseId) knownIds.add(rel.browseId);
      const art = extractReleaseArtistName(rel);
      if (art) {
        const ak = getArtistDedupKey({ artistBrowseId: rel.artistBrowseId, artistName: art });
        knownArtists.add(ak);
        knownVariants.add(`${ak}::${normalizeReleaseCoreTitle(rel.title)}`);
      }
    }
    if (umbraHeroWinner?.browseId) knownIds.add(umbraHeroWinner.browseId);
    const heroArt = extractReleaseArtistName(umbraHeroWinner);
    if (heroArt) {
      knownArtists.add(getArtistDedupKey({ artistBrowseId: umbraHeroWinner?.artistBrowseId, artistName: heroArt }));
    }

    const curYear = Math.max(2026, new Date().getFullYear());
    const tryAddCandidate = (raw, fallbackArtist = "", fallbackArtistBid = "") => {
      if (!raw?.browseId || !raw?.title || knownIds.has(raw.browseId)) return false;
      const artistName = extractReleaseArtistName(raw, fallbackArtist);
      if (!artistName) return false;
      const candidate = {
        browseId: raw.browseId,
        albumBrowseId: raw.albumBrowseId || raw.browseId,
        videoId: raw.videoId || "",
        title: raw.title,
        artistName,
        artist: artistName,
        artistBrowseId: raw.artistBrowseId || fallbackArtistBid || "",
        year: String(raw.year || curYear),
        type: formatReleaseTypeLabel(raw.type, raw.trackCount),
        trackCount: Number(raw.trackCount) || 0,
        score: fallbackArtist ? 2 : 1,
        thumbnailUrl: raw.thumbnailUrl || "",
      };
      const yearNum = Number.parseInt(candidate.year, 10) || 0;
      if (yearNum > 0 && yearNum < curYear) return false;
      if (!isAllowedUmbraCatalogItem(candidate)) return false;
      if (isGenericMixOrCompilationTitle(candidate.title, artistName)) return false;
      if (!isOfficialArtistReleaseItem(candidate, { allowTracks: true })) return false;
      const artKey = getArtistDedupKey({ artistBrowseId: candidate.artistBrowseId, artistName });
      const coreKey = `${artKey}::${normalizeReleaseCoreTitle(candidate.title)}`;
      if (knownArtists.has(artKey) || knownVariants.has(coreKey)) return false;
      knownIds.add(candidate.browseId);
      knownArtists.add(artKey);
      knownVariants.add(coreKey);
      umbraReleasesExtra.push(candidate);
      added += 1;
      return true;
    };

    const absorbArtistResult = (res, task) => {
      const albums = Array.isArray(res?.albums) ? res.albums : [];
      const canonicalName = String(res?.artist?.name || task.name).trim();
      const canonicalBid = String(res?.artist?.browseId || task.browseId || "").trim();
      for (const alb of albums.slice(0, 6)) {
        if (tryAddCandidate(alb, canonicalName, canonicalBid)) break;
      }
    };

    while (added < needed && umbraReleasesQueueIdx < umbraReleasesQueue.length) {
      const roundTasks = [];
      while (roundTasks.length < 3 && umbraReleasesQueueIdx < umbraReleasesQueue.length) {
        const task = umbraReleasesQueue[umbraReleasesQueueIdx];
        umbraReleasesQueueIdx += 1;
        const cached =
          state.artistProfilesByKey?.get?.(task.browseId) ||
          state.artistProfilesByKey?.get?.(task.name.toLowerCase());
        if (cached) {
          absorbArtistResult(cached, task);
          if (added >= needed) break;
        } else {
          roundTasks.push(task);
        }
      }
      if (added >= needed || roundTasks.length === 0) break;
      const settled = await Promise.allSettled(
        roundTasks.map((task) =>
          requestWithTimeout(
            "remote.artist",
            { browseId: task.browseId || "", name: task.name },
            8000
          )
        )
      );
      settled.forEach((outcome, i) => {
        if (outcome.status === "fulfilled" && outcome.value) {
          absorbArtistResult(outcome.value, roundTasks[i]);
        }
      });
    }
    if (umbraReleasesQueueIdx >= umbraReleasesQueue.length) {
      umbraReleasesExhausted = true;
    }
  } finally {
    umbraReleasesLoadingMore = false;
    const nextItems = getUmbraShelfReleases(state.followedReleases || []);
    if (onDemand && added > 0) {
      const maxOffset = Math.max(0, nextItems.length - umbraReleasesCols);
      umbraReleasesOffset = Math.min(maxOffset, umbraReleasesOffset + umbraReleasesCols);
    }
    const nextVisibleSig = getUmbraReleasesVisibleSig(nextItems);
    if (onDemand || nextVisibleSig !== prevVisibleSig) {
      patchUmbraReleasesSlotOnly({ eagerImages: onDemand });
    }
  }
  return added > 0;
}

function scheduleUmbraReleasesPrefetch() {
  if (
    umbraReleasesPrefetchScheduled ||
    umbraReleasesExhausted ||
    state.offlineMode ||
    !(umbraEngineReady || Boolean(state.appInfo?.engine?.ready)) ||
    !(Array.isArray(umbraRankedReleases) && umbraRankedReleases.length > 0)
  ) {
    return;
  }
  umbraReleasesPrefetchScheduled = true;
  const run = () => {
    if (state.offlineMode || !usesEditorialViews()) return;
    fetchMoreUmbraReleasesBatch({ onDemand: false, targetNeeded: Math.max(6, umbraReleasesCols) }).catch(() => {});
  };
  setTimeout(() => {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(run, { timeout: 2500 });
    } else {
      run();
    }
  }, 1800);
}

function buildUmbraReleasesHtml(items, cols = umbraReleasesCols) {
  const safeCols = Math.max(2, Math.min(7, Number(cols) || umbraReleasesCols || 6));
  if (!Array.isArray(items) || items.length === 0) {
    const busy = getUmbraHeroBusyState();
    const bodyHtml = busy
      ? `<div class="home-releases-grid" style="--umbra-releases-cols:${safeCols};" aria-busy="true">${Array.from(
          { length: safeCols },
          () => `
            <div class="umbra-release-skel-card" aria-hidden="true">
              <div class="umbra-release-skel-cover"></div>
              <div class="umbra-release-skel-line is-title"></div>
              <div class="umbra-release-skel-line is-sub"></div>
            </div>`
        ).join("")}</div>`
      : `<div class="umbra-section-retry-box">
          <span>${state.offlineMode ? "Sin conexión para cargar estrenos recientes." : "No se pudieron cargar los estrenos recientes todavía."}</span>
          <button id="umbra-releases-retry-btn" class="umbra-section-retry-btn" type="button">Reintentar</button>
        </div>`;
    return `
      <section class="home-section umbra-releases-section">
        <div class="home-row-head">
          <div class="home-section-label umbra-indexed-label"><span class="umbra-section-index">01 //</span><span>ESTRENOS</span></div>
          <button class="umbra-row-action" type="button" data-umbra-view-all="remote" data-umbra-subview="featured-releases">Ver más</button>
        </div>
        ${bodyHtml}
      </section>
    `;
  }
  const maxOffset = Math.max(0, items.length - safeCols);
  const safeOffset = Math.max(0, Math.min(umbraReleasesOffset, maxOffset));
  const pageItems = items.slice(safeOffset, safeOffset + safeCols);
  const canGoPrev = safeOffset > 0;
  const canGoNext = safeOffset + safeCols < items.length || (!umbraReleasesExhausted && !state.offlineMode);
  const nextIcon = umbraReleasesLoadingMore
    ? `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>`
    : `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>`;

  return `
    <section class="home-section umbra-releases-section">
      <div class="home-row-head">
        <div class="home-section-label umbra-indexed-label"><span class="umbra-section-index">01 //</span><span>ESTRENOS</span></div>
        <div class="umbra-releases-head-actions">
          <div class="carousel-pager">
            <button class="pager-btn" type="button" data-releases-dir="-1" ${canGoPrev ? "" : "disabled"} aria-label="Anterior tanda de estrenos">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
            </button>
            <button class="pager-btn${umbraReleasesLoadingMore ? " is-loading" : ""}" type="button" data-releases-dir="1" ${canGoNext && !umbraReleasesLoadingMore ? "" : "disabled"} aria-label="Siguiente tanda de estrenos">
              ${nextIcon}
            </button>
          </div>
          <button class="umbra-row-action" type="button" data-umbra-view-all="remote" data-umbra-subview="featured-releases">Ver más</button>
        </div>
      </div>
      <div class="home-releases-grid" style="--umbra-releases-cols:${safeCols};">
        ${pageItems
          .map((rel, idx) => {
            const absIdx = safeOffset + idx;
            const thumbUrl = rel.thumbnailUrl ? buildThumbUrl(rel.thumbnailUrl) : "";
            const sub = [
              extractReleaseArtistName(rel),
              rel.year,
              formatReleaseTypeLabel(rel.type, rel.trackCount),
              formatReleaseTrackCount(rel.trackCount, rel.type),
            ].filter(Boolean).join(" · ");
            return `
              <div class="discover-card release-card" role="button" tabindex="0" data-release-idx="${absIdx}">
                <div class="discover-cover-wrap">
                  <div class="discover-cover remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                    ${
                      thumbUrl
                        ? `<img decoding="async" data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(rel.title)}" />`
                        : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
                    }
                  </div>
                  <span class="rec-play-pill" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </span>
                </div>
                <div class="discover-meta">
                  <div class="discover-title">${escapeHtml(rel.title)}</div>
                  <div class="discover-sub">${escapeHtml(sub)}</div>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

function wireUmbraReleasesEvents(slot, items, actions) {
  if (!slot) return;
  ensureUmbraReleasesResizeObserver(slot);
  slot.querySelector("#umbra-releases-retry-btn")?.addEventListener("click", () => {
    resetUmbraAutoRotate();
    resolveTopReleaseHero({ forceRefresh: true });
  });
  slot.querySelectorAll("[data-releases-dir]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dir = Number(btn.dataset.releasesDir || 0);
      if (dir < 0) {
        if (umbraReleasesOffset > 0) {
          umbraReleasesOffset = Math.max(0, umbraReleasesOffset - umbraReleasesCols);
          patchUmbraReleasesSlotOnly({ eagerImages: true });
        }
      } else if (dir > 0) {
        const nextOffset = umbraReleasesOffset + umbraReleasesCols;
        if (nextOffset + umbraReleasesCols <= items.length) {
          umbraReleasesOffset = nextOffset;
          patchUmbraReleasesSlotOnly({ eagerImages: true });
          if (items.length - (nextOffset + umbraReleasesCols) <= umbraReleasesCols && !umbraReleasesExhausted && !state.offlineMode) {
            fetchMoreUmbraReleasesBatch({ onDemand: false, targetNeeded: umbraReleasesCols }).catch(() => {});
          }
        } else if (!umbraReleasesExhausted && !state.offlineMode) {
          fetchMoreUmbraReleasesBatch({ onDemand: true, targetNeeded: umbraReleasesCols }).catch(() => {});
        } else if (nextOffset < items.length) {
          umbraReleasesOffset = Math.max(0, items.length - umbraReleasesCols);
          patchUmbraReleasesSlotOnly({ eagerImages: true });
        }
      }
    });
  });
  slot.querySelectorAll("[data-umbra-view-all]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const subView = btn.dataset.umbraSubview || "";
      if (subView && typeof actions.openExploreSubView === "function") {
        actions.openExploreSubView(subView);
      } else {
        actions.navigate(btn.dataset.umbraViewAll || "remote");
      }
    });
  });
  slot.querySelectorAll(".release-card").forEach((card) => {
    const activate = () => {
      const rel = items[Number(card.dataset.releaseIdx)];
      if (!rel) return;
      const albId = String(rel.albumBrowseId || (String(rel.browseId || "").startsWith("MPREb_") ? rel.browseId : "")).trim();
      if (albId) {
        actions.playAlbum(
          { browseId: albId, title: rel.title },
          { name: rel.artistName, browseId: rel.artistBrowseId }
        );
      } else if (rel.videoId) {
        actions.playSearchTrack(
          {
            id: `yt-${rel.videoId}`,
            videoId: rel.videoId,
            isRemote: true,
            source: "ytmusic",
            title: rel.title,
            artist: rel.artistName,
            album: rel.title,
            thumbnailUrl: rel.thumbnailUrl || "",
            durationSec: 0,
          },
          `${rel.artistName} ${rel.title}`
        );
      } else {
        actions.playArtist(rel.artistName);
      }
    };
    card.addEventListener("click", activate);
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        activate();
      }
    });
  });
}

/**
 * Unified defensive date resolver for Umbra Hero candidates.
 * Distinguishes:
 *   - "exact": validated calendar YYYY-MM-DD (not synthetic YYYY-01-01 year fallback)
 *   - "first_seen": live feed detection timestamp (new_releases / trending / cached seen)
 *   - "year_only": 4-digit year fallback or missing/invalid date
 * Clamps small negative timezone skew (future within 2 days) to ageDays = 0.
 */
function resolveCandidateDateInfo(raw, nowMs = Date.now()) {
  const rawDate = String(raw?.releaseDate || "").trim();
  const rawYear = String(raw?.year || "").trim();
  const rawDateSource = String(raw?.dateSource || "").trim().toLowerCase();
  const explicitYearOnly = Boolean(raw?.isYearOnlyDate) || rawDateSource === "year_only";
  const firstSeenTs = Number(raw?.firstSeenTs) || 0;
  const rawTs = Number(raw?.releaseTimestamp) || 0;

  // 1) Exact calendar date YYYY-MM-DD (excluding explicit year_only / first_seen synthetic fallback)
  const ymdMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymdMatch && !explicitYearOnly && rawDateSource !== "first_seen") {
    const y = Number.parseInt(ymdMatch[1], 10);
    const m = Number.parseInt(ymdMatch[2], 10);
    const d = Number.parseInt(ymdMatch[3], 10);
    if (y >= 1950 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const parsed = Date.UTC(y, m - 1, d);
      const check = new Date(parsed);
      const validCal =
        check.getUTCFullYear() === y &&
        check.getUTCMonth() === m - 1 &&
        check.getUTCDate() === d;
      const isSyntheticJan1 = m === 1 && d === 1 && rawDateSource !== "exact";
      if (validCal && !isSyntheticJan1) {
        let ageDays = (nowMs - parsed) / DAY_MS;
        if (ageDays < 0 && ageDays >= -2) ageDays = 0;
        else if (ageDays < 0) ageDays = 0;
        return {
          releaseDate: `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
          releaseTimestamp: parsed,
          ageDays,
          dateSource: "exact",
          isYearOnlyDate: false,
          isValid: true,
        };
      }
    }
  }

  // 2) Live first_seen timestamp
  const seenCandidateTs =
    firstSeenTs > 0
      ? firstSeenTs
      : rawDateSource === "first_seen" && rawTs > 0
        ? rawTs
        : !explicitYearOnly && rawTs > 0
          ? rawTs
          : 0;
  if (seenCandidateTs > 0 && Number.isFinite(seenCandidateTs)) {
    const rawAge = (nowMs - seenCandidateTs) / DAY_MS;
    const ageDays = rawAge < 0 ? 0 : rawAge;
    const iso = ymdMatch
      ? rawDate
      : new Date(seenCandidateTs).toISOString().slice(0, 10);
    return {
      releaseDate: iso,
      releaseTimestamp: seenCandidateTs,
      ageDays,
      dateSource: "first_seen",
      isYearOnlyDate: false,
      isValid: true,
    };
  }

  // 3) Year-only fallback
  const fallback = parseReleaseYearTimestamp(rawYear || rawDate, nowMs);
  if (fallback.ts > 0) {
    return {
      releaseDate: fallback.iso,
      releaseTimestamp: fallback.ts,
      ageDays: null,
      dateSource: "year_only",
      isYearOnlyDate: true,
      isValid: true,
    };
  }

  return {
    releaseDate: "",
    releaseTimestamp: 0,
    ageDays: null,
    dateSource: "year_only",
    isYearOnlyDate: true,
    isValid: false,
  };
}

function parseReleaseYearTimestamp(yearRaw, nowMs) {
  const y = Number.parseInt(String(yearRaw || "").trim(), 10);
  if (!Number.isFinite(y) || y < 1950 || y > 2100) return { ts: 0, iso: "" };
  const nowYear = new Date(nowMs).getUTCFullYear();
  if (y > nowYear) {
    return { ts: Date.UTC(nowYear, 0, 1), iso: `${nowYear}-01-01` };
  }
  return { ts: Date.UTC(y, 0, 1), iso: `${y}-01-01` };
}

async function requestWithTimeout(method, params, timeoutMs = 10000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timerId = null;
  try {
    const reqPromise =
      controller !== null
        ? bridge.request(method, params, { signal: controller.signal })
        : bridge.request(method, params);
    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        if (controller) {
          try {
            controller.abort();
          } catch {
            // Ignore abort errors
          }
        }
        reject(new Error(`Timeout al consultar ${method}`));
      }, timeoutMs);
    });
    return await Promise.race([reqPromise, timeoutPromise]);
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

function buildUmbraHeroMediaInnerHtml(artistAvatar, artistName, useDirectSrc = false) {
  if (!artistAvatar) return "";
  const srcAttr = useDirectSrc
    ? `src="${escapeHtml(artistAvatar)}"`
    : `data-remote-img="1" data-src="${escapeHtml(artistAvatar)}"`;
  return `
    <img class="umbra-hero-bg-blur" decoding="async" ${srcAttr} alt="" />
    <div class="umbra-hero-fg-wrap">
      <img class="umbra-hero-fg-img" decoding="async" ${srcAttr} alt="${escapeHtml(artistName)}" />
    </div>
  `;
}

function buildUmbraHeroContentInnerHtml(winner, greetingUpper, busy, emptySub = "") {
  if (!winner) {
    return `
      <div class="umbra-hero-eyebrow">NUEVO LANZAMIENTO // NOVEDAD</div>
      <div class="umbra-hero-greeting">${escapeHtml(greetingUpper)}</div>
      <h1 class="umbra-hero-title">${busy ? "Buscando último lanzamiento..." : "Sin novedades disponibles"}</h1>
      <p class="umbra-hero-sub">${escapeHtml(emptySub)}</p>
      <div class="umbra-hero-actions" aria-hidden="true">
        ${busy ? `<span class="umbra-hero-skel-pill"></span><span class="umbra-hero-skel-pill is-sec"></span>` : ""}
      </div>
    `;
  }
  const metaParts = [
    formatReleaseTypeLabel(winner.type, winner.trackCount),
    winner.year,
    formatReleaseTrackCount(winner.trackCount, winner.type),
    winner.duration,
  ].filter(Boolean);
  const isSaved = isArtistFollowed({
    name: winner.artist,
    browseId: winner.artistBrowseId,
  });
  return `
    <div class="umbra-hero-eyebrow">NUEVO LANZAMIENTO // ${escapeHtml(winner.artist.toUpperCase())}</div>
    <div class="umbra-hero-greeting">${escapeHtml(greetingUpper)}</div>
    <h1 class="umbra-hero-title">
      <button id="umbra-hero-open-album" class="umbra-hero-title-btn" type="button">${escapeHtml(winner.title)}</button>
    </h1>
    <p class="umbra-hero-sub">${metaParts.length > 0 ? escapeHtml(metaParts.join(" · ")) : "&nbsp;"}</p>
    <div class="umbra-hero-actions">
      <button id="umbra-hero-primary" class="umbra-hero-btn umbra-hero-btn-primary" type="button">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
        <span>Escuchar ahora</span>
      </button>
      <button
        id="umbra-hero-secondary"
        class="umbra-hero-btn umbra-hero-btn-secondary ${isSaved ? "is-saved" : ""}"
        type="button"
        aria-pressed="${isSaved ? "true" : "false"}"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="${isSaved ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M12 20.5s-7-4.5-9.2-8.4C1 9 2.7 5 6.6 5c2.2 0 3.9 1.1 5.4 3 1.5-1.9 3.2-3 5.4-3C21.3 5 23 9 21.2 12.1 19 16 12 20.5 12 20.5z" />
        </svg>
        <span>${isSaved ? "Guardado" : "Guardar"}</span>
      </button>
    </div>
  `;
}

function getUmbraHeroBusyState() {
  const retryPending = umbraRetryTimer !== null;
  const awaitingBoot = !umbraEngineReady && !state.offlineMode && !umbraHeroError;
  return isRefreshingHero || umbraHeroLoading || awaitingBoot || (!umbraHeroWinner && retryPending);
}

function buildUmbraHeroHtml({ entering = false } = {}) {
  const greetingUpper = getTimeGreeting().toUpperCase();
  const winner = umbraHeroWinner;
  const retryPending = umbraRetryTimer !== null;
  const busy = getUmbraHeroBusyState();
  const refreshBtnHtml = `
    <button
      id="umbra-hero-refresh-btn"
      class="umbra-hero-refresh-pill ${busy ? "is-loading" : ""}"
      type="button"
      aria-label="Actualizar"
      ${busy ? "disabled" : ""}
    >
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
        <path d="M3 3v5h5" />
        <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
        <path d="M16 16h5v5" />
      </svg>
    </button>
  `;

  if (!winner) {
    const emptySub =
      retryPending && !isRefreshingHero && !umbraHeroLoading
        ? "Reintentando conexión con el catálogo de lanzamientos..."
        : umbraHeroError ||
          (state.offlineMode
            ? "Sin conexión. Conecta a internet y pulsa Actualizar."
            : "Consultando lanzamientos recientes de artistas globales y seguidos.");
    return `
      <section class="umbra-hero is-minimal is-loading-state">
        <div class="umbra-hero-skel-bg" aria-hidden="true"></div>
        <div class="umbra-hero-scrim" aria-hidden="true"></div>
        ${refreshBtnHtml}
        <div class="umbra-hero-content">
          ${buildUmbraHeroContentInnerHtml(null, greetingUpper, busy, emptySub)}
        </div>
      </section>
    `;
  }

  const artistAvatar = winner.artistAvatarUrl ? buildThumbUrl(winner.artistAvatarUrl) : "";
  const mediaInnerHtml = buildUmbraHeroMediaInnerHtml(artistAvatar, winner.artist, false);

  return `
    <section class="umbra-hero ${artistAvatar ? "has-media" : "is-minimal"}">
      <div class="umbra-hero-media ${entering ? "is-entering" : ""}" aria-hidden="true">
        ${mediaInnerHtml}
      </div>
      <div class="umbra-hero-scrim" aria-hidden="true"></div>
      ${refreshBtnHtml}
      <div class="umbra-hero-content ${entering ? "is-entering" : ""}">
        ${buildUmbraHeroContentInnerHtml(winner, greetingUpper, busy)}
      </div>
    </section>
  `;
}

function wireUmbraHeroContentEvents(contentRoot, actions) {
  if (!contentRoot) return;
  contentRoot.querySelector("#umbra-hero-open-album")?.addEventListener("click", () => {
    const winner = umbraHeroWinner;
    if (!winner) return;
    const albId = String(winner.albumBrowseId || (String(winner.browseId || "").startsWith("MPREb_") ? winner.browseId : "")).trim();
    if (albId) {
      actions.openAlbum(
        {
          browseId: albId,
          title: winner.title,
          year: winner.year,
          artist: winner.artist,
        },
        { name: winner.artist, browseId: winner.artistBrowseId }
      );
    } else {
      actions.openArtistProfile({
        name: winner.artist,
        browseId: winner.artistBrowseId || "",
        thumbnailUrl: winner.artistAvatarUrl || "",
      });
    }
  });
  contentRoot.querySelector("#umbra-hero-primary")?.addEventListener("click", () => {
    const winner = umbraHeroWinner;
    if (!winner) return;
    const albId = String(winner.albumBrowseId || (String(winner.browseId || "").startsWith("MPREb_") ? winner.browseId : "")).trim();
    if (albId) {
      actions.playAlbum(
        { browseId: albId, title: winner.title },
        { name: winner.artist, browseId: winner.artistBrowseId }
      );
    } else if (winner.videoId) {
      actions.playSearchTrack(
        {
          id: `yt-${winner.videoId}`,
          videoId: winner.videoId,
          isRemote: true,
          source: "ytmusic",
          title: winner.title,
          artist: winner.artist,
          album: winner.title,
          thumbnailUrl: winner.thumbnailUrl || winner.artistAvatarUrl || "",
          durationSec: 0,
        },
        `${winner.artist} ${winner.title}`
      );
    } else {
      actions.playArtist(winner.artist);
    }
  });
  contentRoot.querySelector("#umbra-hero-secondary")?.addEventListener("click", () => {
    const winner = umbraHeroWinner;
    if (!winner) return;
    actions.toggleFollowArtist?.({
      name: winner.artist,
      browseId: winner.artistBrowseId || "",
      thumbnailUrl: winner.artistAvatarUrl || "",
    });
  });
}

function wireUmbraHeroEvents(heroRoot, actions) {
  if (!heroRoot) return;
  const heroCard = heroRoot.querySelector(".umbra-hero");
  heroCard?.addEventListener("mouseenter", () => {
    umbraHeroHovered = true;
    stopUmbraAutoRotate();
  });
  heroCard?.addEventListener("mouseleave", () => {
    umbraHeroHovered = false;
    resetUmbraAutoRotate();
  });
  heroRoot.querySelector("#umbra-hero-refresh-btn")?.addEventListener("click", () => {
    resetUmbraAutoRotate();
    resolveTopReleaseHero({ forceRefresh: true });
  });
  wireUmbraHeroContentEvents(heroRoot.querySelector(".umbra-hero-content"), actions);
}

function buildUmbraLocalRankHtml(rankData) {
  const allItems = Array.isArray(rankData?.items) ? rankData.items : [];
  if (allItems.length === 0) {
    const busy = getUmbraHeroBusyState();
    const emptyBody = busy
      ? `<div class="umbra-rank-skel-grid" aria-busy="true">
          <div class="umbra-rank-skel-spot"></div>
          <div class="umbra-rank-skel-list">
            ${Array.from({ length: 5 }, () => `<div class="umbra-rank-skel-row"></div>`).join("")}
          </div>
        </div>`
      : `<div class="umbra-section-retry-box">
          <span>${state.offlineMode ? "Sin conexión para cargar tendencias locales." : "No se pudo cargar el Top España todavía."}</span>
          <button id="umbra-rank-retry-btn" class="umbra-section-retry-btn" type="button">Reintentar</button>
        </div>`;
    return `
      <section class="home-section umbra-rank-section">
        <div class="home-row-head umbra-rank-head">
          <div class="home-section-label umbra-indexed-label"><span class="umbra-section-index">02 //</span><span>TOP ESPAÑA</span></div>
          <div class="umbra-rank-head-right">
            <span class="umbra-local-indicator"><span class="umbra-local-dot" aria-hidden="true"></span>LOCAL // ES</span>
          </div>
        </div>
        ${emptyBody}
      </section>
    `;
  }

  const top1 = allItems[0];
  const top1Initials = getArtistInitials(top1.name);
  const top1AvatarRaw = resolveRankArtistAvatar(top1);
  const top1Avatar = top1AvatarRaw ? buildThumbUrl(top1AvatarRaw) : "";
  const top1Metric = formatLocalChartMetric(top1, true);
  const top1SubLine = top1.featuredTitle ? `${top1.featuredTitle} · ${top1Metric}` : top1Metric;
  const top1ReleaseTag = resolveRankReleaseTag(top1);
  const rows = allItems.slice(1, 10);

  const devRefreshTag = isUmbraDevDiagnostics()
    ? `<span class="umbra-local-indicator" style="opacity:0.62;">ACT. ${escapeHtml(rankData?.updatedAt || getLocalDateKey())} · ${escapeHtml(String(rankData?.dataSource || "").includes("kworb") ? "KWORB" : "CHART")}</span>`
    : "";

  return `
    <section class="home-section umbra-rank-section">
      <div class="home-row-head umbra-rank-head">
        <div class="home-section-label umbra-indexed-label"><span class="umbra-section-index">02 //</span><span>TOP ESPAÑA</span></div>
        <div class="umbra-rank-head-right">
          ${devRefreshTag}
          <span class="umbra-local-indicator"><span class="umbra-local-dot" aria-hidden="true"></span>LOCAL // ES</span>
        </div>
      </div>

      <div class="umbra-rank-grid">
        <article class="umbra-rank-spotlight" data-rank-artist="${escapeHtml(top1.name)}" data-rank-artist-id="${escapeHtml(top1.browseId || "")}" data-rank-thumb="${escapeHtml(top1AvatarRaw)}">
          <div class="umbra-rank-spotlight-media ${top1Avatar ? "remote-img-box is-skeleton" : "is-monogram is-loaded"}" aria-hidden="true">
            ${
              top1Avatar
                ? `<img decoding="async" data-remote-img="1" data-src="${escapeHtml(top1Avatar)}" data-fallback-initials="${escapeHtml(top1Initials)}" alt="${escapeHtml(top1.name)}" />`
                : `<span class="umbra-rank-spotlight-mono">${escapeHtml(top1Initials)}</span>`
            }
          </div>
          <div class="umbra-rank-spotlight-scrim" aria-hidden="true"></div>
          <div class="umbra-rank-spotlight-body">
            <span class="umbra-rank-spotlight-tag">TENDENCIA DESTACADA${top1ReleaseTag ? ` · ${escapeHtml(top1ReleaseTag)}` : ""}</span>
            <h3 class="umbra-rank-spotlight-title">
              <button id="umbra-rank-open-top1" class="umbra-rank-spotlight-title-btn" type="button">#1 // ${escapeHtml(top1.name.toUpperCase())}</button>
            </h3>
            <p class="umbra-rank-spotlight-meta">${escapeHtml(top1SubLine)}</p>
            <button id="umbra-rank-play-top1" class="umbra-rank-play-btn" type="button">
              <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
              <span>REPRODUCIR SELECCIÓN</span>
            </button>
          </div>
        </article>

        <div class="umbra-rank-list" role="list">
          ${rows
            .map((item, idx) => {
              const rankNum = String(item.rank || idx + 2).padStart(2, "0");
              const initials = getArtistInitials(item.name);
              const rawAvatar = resolveRankArtistAvatar(item);
              const thumbUrl = rawAvatar ? buildThumbUrl(rawAvatar) : "";
              const releaseTag = resolveRankReleaseTag(item);
              const statusBadge = resolveRankStatusBadge(item);
              const subText =
                item.featuredTitle ||
                (Number(item.trackCount) > 1 ? `${item.trackCount} canciones en lista` : "En tendencia");
              const metricText = formatLocalChartMetric(item, false);
              return `
                <div class="rank-row" role="listitem" tabindex="0" data-rank-idx="${idx + 1}">
                  <span class="rank-num">${rankNum}</span>
                  <span class="rank-thumb ${thumbUrl ? "remote-img-box is-skeleton" : "is-monogram is-loaded"}">
                    ${
                      thumbUrl
                        ? `<img decoding="async" width="34" height="34" data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" data-fallback-initials="${escapeHtml(initials)}" alt="${escapeHtml(item.name)}" />`
                        : `<span class="rank-monogram" aria-hidden="true">${escapeHtml(initials)}</span>`
                    }
                  </span>
                  <span class="rank-meta">
                    <span class="rank-name-line">
                      <button class="rank-artist" type="button" data-open-rank-artist="${idx + 1}">${escapeHtml(item.name)}</button>
                      ${releaseTag ? `<span class="rank-release-tag">${escapeHtml(releaseTag)}</span>` : ""}
                    </span>
                    <span class="rank-sub">${escapeHtml(subText)}</span>
                  </span>
                  <span class="rank-badge ${statusBadge.cls}" aria-label="${escapeHtml(statusBadge.title || statusBadge.label)}">${escapeHtml(statusBadge.label)}</span>
                  <span class="rank-metric">${escapeHtml(metricText)}</span>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    </section>
  `;
}

function playUmbraRankEntry(item, actions) {
  if (!item) return;
  const ft = String(item.featuredType || "").trim().toUpperCase();
  const isAlbumRelease = ft === "NUEVO ÁLBUM" || ft === "NUEVO EP" || ft === "ÁLBUM" || ft === "EP";
  const albId = String(item.featuredAlbumBrowseId || "").trim();
  if (item.featuredVideoId && !isAlbumRelease) {
    actions.playSearchTrack(
      {
        id: `yt-${item.featuredVideoId}`,
        videoId: item.featuredVideoId,
        isRemote: true,
        source: "ytmusic",
        title: item.featuredTitle || item.name,
        artist: item.name,
        album: item.featuredAlbumName || item.featuredTitle || item.name,
        thumbnailUrl: item.featuredThumb || item.thumbnailUrl || "",
        durationSec: 0,
      },
      `${item.name} ${item.featuredTitle || ""}`.trim()
    );
  } else if (albId) {
    actions.playAlbum(
      { browseId: albId, title: item.featuredTitle || item.name },
      { name: item.name, browseId: item.browseId || "" }
    );
  } else if (item.featuredVideoId) {
    actions.playSearchTrack(
      {
        id: `yt-${item.featuredVideoId}`,
        videoId: item.featuredVideoId,
        isRemote: true,
        source: "ytmusic",
        title: item.featuredTitle || item.name,
        artist: item.name,
        album: item.featuredAlbumName || item.featuredTitle || item.name,
        thumbnailUrl: item.featuredThumb || item.thumbnailUrl || "",
        durationSec: 0,
      },
      `${item.name} ${item.featuredTitle || ""}`.trim()
    );
  } else {
    actions.playArtist(item.name);
  }
}

function wireUmbraLocalRankEvents(slot, rankData, actions) {
  if (!slot) return;
  slot.querySelector("#umbra-rank-retry-btn")?.addEventListener("click", () => {
    resetUmbraAutoRotate();
    resolveTopReleaseHero({ forceRefresh: true });
  });
  const allItems = Array.isArray(rankData?.items) ? rankData.items : [];
  const top1 = allItems[0];
  slot.querySelector("#umbra-rank-play-top1")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    playUmbraRankEntry(top1, actions);
  });
  slot.querySelector("#umbra-rank-open-top1")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (!top1) return;
    actions.openArtistProfile({
      name: top1.name,
      browseId: top1.browseId || "",
      thumbnailUrl: top1.thumbnailUrl || "",
    });
  });

  slot.querySelectorAll("[data-open-rank-artist]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const item = allItems[Number(btn.dataset.openRankArtist)];
      if (!item) return;
      actions.openArtistProfile({
        name: item.name,
        browseId: item.browseId || "",
        thumbnailUrl: item.thumbnailUrl || "",
      });
    });
  });

  slot.querySelectorAll(".rank-row").forEach((row) => {
    const activate = () => {
      const item = allItems[Number(row.dataset.rankIdx)];
      playUmbraRankEntry(item, actions);
    };
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-open-rank-artist]")) return;
      activate();
    });
    row.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        activate();
      }
    });
  });
}

function getUmbraReleasesRenderKey(items) {
  return (
    `c=${umbraReleasesCols}|off=${umbraReleasesOffset}|ex=${umbraReleasesExtra.length}|ld=${umbraReleasesLoadingMore ? 1 : 0}|oh=${umbraReleasesExhausted ? 1 : 0}|` +
    (Array.isArray(items) ? items : [])
      .map((r) => `${r.browseId}|${r.thumbnailUrl || ""}`)
      .join(";")
  );
}

function getUmbraRankRenderKey(rankData) {
  return (Array.isArray(rankData?.items) ? rankData.items : [])
    .map(
      (it) =>
        `${it.rank}:${it.browseId || it.name}:${it.rankingBasis || ""}:${it.chartWindow || ""}:${it.rankDelta ?? ""}:${it.trend || ""}:${it.streams || 0}:${it.metricText || ""}:${it.featuredType || ""}:${it.featuredTitle || ""}:${it.thumbnailUrl || ""}`
    )
    .join(";");
}

function syncUmbraRefreshButtonUi(container) {
  if (!container) return;
  const refreshBtn = container.querySelector("#umbra-hero-refresh-btn");
  if (!refreshBtn) return;
  const busy = getUmbraHeroBusyState();
  refreshBtn.disabled = busy;
  refreshBtn.classList.toggle("is-loading", busy);
}

function patchUmbraSecondarySlots(container, actions) {
  const relSlot = container.querySelector("#umbra-releases-slot");
  if (relSlot) {
    const shelfItems = getUmbraShelfReleases(state.followedReleases || []);
    const relKey = getUmbraReleasesRenderKey(shelfItems);
    if (relSlot.dataset.umbraRenderKey !== relKey) {
      relSlot.dataset.umbraRenderKey = relKey;
      relSlot.innerHTML = buildUmbraReleasesHtml(shelfItems);
      bindRemoteImages(relSlot);
      wireUmbraReleasesEvents(relSlot, shelfItems, actions);
    }
  }
  const rankSlot = container.querySelector("#umbra-rank-slot");
  if (rankSlot) {
    const rankData = getUmbraLocalRankItems();
    const rankKey = getUmbraRankRenderKey(rankData);
    if (rankSlot.dataset.umbraRenderKey !== rankKey) {
      rankSlot.dataset.umbraRenderKey = rankKey;
      rankSlot.innerHTML = buildUmbraLocalRankHtml(rankData);
      bindRemoteImages(rankSlot);
      wireUmbraAvatarFallbacks(rankSlot);
      wireUmbraLocalRankEvents(rankSlot, rankData, actions);
    }
  }
}

function patchUmbraHeroDom() {
  if (!lastUmbraMount) return;
  const { container, actions } = lastUmbraMount;
  if (!container || !container.isConnected) return;
  if (!usesEditorialViews() || state.activeView !== "home") return;
  const slot = container.querySelector("#umbra-hero-slot");
  if (slot) {
    slot.innerHTML = buildUmbraHeroHtml();
    bindRemoteImages(slot);
    wireUmbraHeroEvents(slot, actions);
  }
  patchUmbraSecondarySlots(container, actions);
}

async function transitionUmbraHeroDom(prevWinnerId = "") {
  if (!lastUmbraMount) return;
  const { container, actions } = lastUmbraMount;
  if (!container || !container.isConnected) return;
  if (!usesEditorialViews() || state.activeView !== "home") return;

  const slot = container.querySelector("#umbra-hero-slot");
  const winner = umbraHeroWinner;
  const curId = String(winner?.browseId || "");
  if (!slot || prefersReducedMotion() || !prevWinnerId || !curId || prevWinnerId === curId || !winner) {
    patchUmbraHeroDom();
    return;
  }

  const heroEl = slot.querySelector(".umbra-hero");
  const scrimEl = heroEl?.querySelector(".umbra-hero-scrim");
  const contentEl = heroEl?.querySelector(".umbra-hero-content");
  if (!heroEl || !scrimEl || !contentEl) {
    patchUmbraHeroDom();
    return;
  }

  const seq = ++umbraHeroTransitionSeq;
  umbraTransitionInFlight = true;
  if (umbraHeroTransitionTimer !== null) {
    clearTimeout(umbraHeroTransitionTimer);
    umbraHeroTransitionTimer = null;
  }

  const nextAvatar = winner.artistAvatarUrl ? buildThumbUrl(winner.artistAvatarUrl) : "";
  if (nextAvatar) {
    await preloadImageWithDecode(nextAvatar, 2500);
  }

  if (
    seq !== umbraHeroTransitionSeq ||
    !heroEl.isConnected ||
    !usesEditorialViews() ||
    state.activeView !== "home"
  ) {
    if (seq === umbraHeroTransitionSeq) umbraTransitionInFlight = false;
    return;
  }

  heroEl.querySelectorAll(".umbra-hero-media-prev").forEach((el) => el.remove());

  const prevMediaEl = heroEl.querySelector(".umbra-hero-media");
  if (prevMediaEl) {
    prevMediaEl.classList.remove("umbra-hero-media", "is-entering");
    prevMediaEl.classList.add("umbra-hero-media-prev");
    prevMediaEl.setAttribute("aria-hidden", "true");
  }

  const incomingMediaEl = document.createElement("div");
  incomingMediaEl.className = "umbra-hero-media is-entering";
  incomingMediaEl.setAttribute("aria-hidden", "true");
  incomingMediaEl.innerHTML = buildUmbraHeroMediaInnerHtml(nextAvatar, winner.artist, true);
  heroEl.insertBefore(incomingMediaEl, scrimEl);

  heroEl.classList.toggle("has-media", Boolean(nextAvatar));
  heroEl.classList.toggle("is-minimal", !nextAvatar);
  heroEl.classList.remove("is-loading-state");

  const busy = getUmbraHeroBusyState();
  const refreshBtn = heroEl.querySelector("#umbra-hero-refresh-btn");
  if (refreshBtn) {
    refreshBtn.disabled = busy;
    refreshBtn.classList.toggle("is-loading", busy);
  }

  contentEl.classList.remove("is-entering");
  contentEl.classList.add("is-exiting");

  await new Promise((resolve) => setTimeout(resolve, 160));

  if (
    seq !== umbraHeroTransitionSeq ||
    !heroEl.isConnected ||
    !usesEditorialViews() ||
    state.activeView !== "home"
  ) {
    if (seq === umbraHeroTransitionSeq) umbraTransitionInFlight = false;
    return;
  }

  const greetingUpper = getTimeGreeting().toUpperCase();
  contentEl.innerHTML = buildUmbraHeroContentInnerHtml(winner, greetingUpper, busy);
  void contentEl.offsetWidth;
  contentEl.classList.remove("is-exiting");
  contentEl.classList.add("is-entering");
  wireUmbraHeroContentEvents(contentEl, actions);

  umbraHeroTransitionTimer = setTimeout(() => {
    umbraHeroTransitionTimer = null;
    if (seq !== umbraHeroTransitionSeq) return;
    heroEl.querySelectorAll(".umbra-hero-media-prev").forEach((el) => el.remove());
    incomingMediaEl.classList.remove("is-entering");
    contentEl.classList.remove("is-entering");
    umbraTransitionInFlight = false;
  }, 460);
}

async function enrichUmbraHeroCandidate(best, checkNow = Date.now()) {
  const currentYearStr = String(new Date(checkNow).getUTCFullYear());
  let artistAvatarUrl = best.artistAvatarUrl || "";
  let artistName = best.artist;
  let artistBrowseId = best.artistBrowseId;
  try {
    const artRes = await requestWithTimeout(
      "remote.artist",
      {
        browseId: artistBrowseId || "",
        name: artistName || "",
      },
      9000
    );
    if (artRes?.artist) {
      artistName = String(artRes.artist.name || artistName).trim();
      artistBrowseId = String(artRes.artist.browseId || artistBrowseId).trim();
      artistAvatarUrl = String(
        artRes.artist.bannerUrl || artRes.artist.thumbnailUrl || artistAvatarUrl
      ).trim();
    }
  } catch {
    // Keep already resolved official avatar if available
  }

  const targetAlbumId = String(
    best.albumBrowseId || (String(best.browseId || "").startsWith("MPREb_") ? best.browseId : "")
  ).trim();
  let trackCount = best.trackCount || 0;
  let duration = best.duration || "";
  let year = best.year || currentYearStr;
  let type = best.type;
  if (targetAlbumId) {
    try {
      const albRes = await requestWithTimeout("remote.album", { browseId: targetAlbumId }, 8000);
      const albInfo = albRes?.album || albRes;
      if (albInfo) {
        const tracksLen = Array.isArray(albRes?.tracks) ? albRes.tracks.length : 0;
        trackCount = Number(albInfo.trackCount || tracksLen || trackCount || 0);
        duration = String(albInfo.duration || duration || "").trim();
        year = String(albInfo.year || year || "").trim();
        if (albInfo.type) type = normalizeReleaseType(albInfo.type);
      }
    } catch {
      // Optional metadata enrichment failed silently
    }
  } else if (best.videoId) {
    trackCount = 1;
    type = "single";
  }

  const winner = {
    browseId: best.browseId,
    albumBrowseId: targetAlbumId,
    videoId: best.videoId || "",
    releaseDate: best.releaseDate || "",
    releaseTimestamp: Number(best.releaseTimestamp) || 0,
    dateSource: best.dateSource || (best.isYearOnlyDate ? "year_only" : "first_seen"),
    source: best.source || "artist_profile",
    isYearOnlyDate: Boolean(best.isYearOnlyDate),
    score: best.score,
    baseArtistScore: best.baseArtistScore,
    crossMarketBonus: best.crossMarketBonus,
    leadershipBonus: best.leadershipBonus,
    typeScore: best.typeScore,
    recencyScore: best.recencyScore,
    freshFormatBonus: Number(best.freshFormatBonus) || 0,
    isGlobalArtist: best.isGlobalArtist,
    isFollowedArtist: best.isFollowedArtist,
    markets: best.markets || [],
    marketCount: Number(best.marketCount) || 0,
    bestRank: Number(best.bestRank) || 999,
    artist: artistName,
    artistBrowseId,
    title: best.title,
    type,
    year,
    trackCount,
    duration,
    artistAvatarUrl,
    thumbnailUrl: best.thumbnailUrl || "",
    cacheDate: getLocalDateKey(checkNow),
    lastChecked: checkNow,
  };
  if (winner.artistAvatarUrl) {
    await preloadImageWithDecode(buildThumbUrl(winner.artistAvatarUrl), 2200);
  }
  return winner;
}

async function advanceUmbraHeroAuto() {
  if (
    !usesEditorialViews() ||
    state.activeView !== "home" ||
    state.offlineMode ||
    isRefreshingHero ||
    umbraHeroInFlight ||
    umbraTransitionInFlight ||
    umbraHeroHovered ||
    (typeof document !== "undefined" && document.hidden)
  ) {
    return;
  }
  if (umbraHeroContenders.length < 2) return;

  const prev = umbraHeroWinner;
  const prevId = String(prev?.browseId || "");
  let nextWinner = null;
  let cycleReset = false;

  if (umbraPreloadedNext?.winner && !isSameReleaseAsHero(umbraPreloadedNext.winner, prev)) {
    nextWinner = umbraPreloadedNext.winner;
    cycleReset = Boolean(umbraPreloadedNext.cycleReset);
    umbraPreloadedNext = null;
  } else {
    const nextPick = pickNextCircularContender(umbraHeroContenders, prev, umbraHeroRecent);
    if (!nextPick) return;
    cycleReset = nextPick.cycleReset;
    nextWinner = await enrichUmbraHeroCandidate(nextPick.entry.cand, Date.now());
  }

  if (!nextWinner || !usesEditorialViews() || state.activeView !== "home" || umbraHeroHovered) {
    return;
  }

  if (cycleReset) {
    resetUmbraHeroRecent(prev);
  } else if (prev) {
    recordUmbraHeroSeen(prev);
  }
  const nowMs = Date.now();
  nextWinner.cacheDate = getLocalDateKey(nowMs);
  nextWinner.lastChecked = nowMs;
  umbraHeroWinner = nextWinner;
  recordUmbraHeroSeen(nextWinner);
  saveUmbraHeroCache(nextWinner);

  await transitionUmbraHeroDom(prevId);
  scheduleNextUmbraHeroPreload();
  resetUmbraAutoRotate();
}

/**
 * Deterministic top-release resolver for the Umbra Hero.
 * Evaluates ONLY real recent releases from global/top artists and followed artists.
 * Never falls back to playlists, favorites, or currentTrack, and never rotates on refresh.
 * Uses synchronous in-flight locking (`isRefreshingHero`) and scoped DOM patching (`patchUmbraHeroDom`)
 * so render recursion and duplicate concurrent fetches cannot occur.
 */
async function resolveTopReleaseHero({ forceRefresh = false, isAutoRetry = false } = {}) {
  const isManualRefresh = Boolean(forceRefresh && !isAutoRetry);
  const nowMs = Date.now();
  if (isManualRefresh) {
    clearUmbraRetryTimer();
    umbraRetryCount = 0;
    umbraLongCooldownUntil = 0;
  }

  const isDailyRollover = Boolean(
    umbraHeroWinner && String(umbraHeroWinner.cacheDate || "") !== getLocalDateKey(nowMs)
  );
  const rankedFresh = isUmbraRankedCacheFresh(umbraRankedCacheMeta, nowMs);
  if (!forceRefresh && isUmbraHeroCacheFresh(umbraHeroWinner, nowMs) && rankedFresh) {
    return umbraHeroWinner;
  }

  if (state.offlineMode) {
    return umbraHeroWinner;
  }

  if (!umbraEngineReady && !forceRefresh && !umbraHeroWinner && !state.appInfo?.engine?.ready) {
    return umbraHeroWinner;
  }

  if (isRefreshingHero || umbraHeroInFlight) {
    return umbraHeroInFlight || umbraHeroWinner;
  }

  // Acquire synchronous lock BEFORE any DOM update or async await
  isRefreshingHero = true;
  umbraHeroLoading = true;
  umbraHeroError = "";
  if (umbraHeroWinner && lastUmbraMount?.container?.querySelector?.("#umbra-hero-slot .umbra-hero")) {
    syncUmbraRefreshButtonUi(lastUmbraMount.container);
  } else {
    patchUmbraHeroDom();
  }

  let resolvedOk = false;
  let swappedWinner = false;
  let prevWinnerId = String(umbraHeroWinner?.browseId || "");
  const initialPrevTitle = String(umbraHeroWinner?.title || "");
  const initialPrevAvatar = String(umbraHeroWinner?.artistAvatarUrl || "");
  const run = (async () => {
    try {
      const checkNow = Date.now();
      const followedList = Array.isArray(state.followedArtists) ? state.followedArtists : [];
      const followedNameSet = new Set(
        followedList.map((a) => normalizeArtistMatchKey(a?.name)).filter(Boolean)
      );
      const followedIdSet = new Set(
        followedList.map((a) => String(a?.browseId || "").trim().toLowerCase()).filter(Boolean)
      );

      // 1. Live global new releases + daily trending singles + global top chart artists from YouTube Music
      // Bypass Python's in-memory explore cache on manual "Actualizar" or calendar-day rollover.
      let exploreRes = null;
      const shouldForceExplore = isManualRefresh || isDailyRollover;
      try {
        exploreRes = await requestWithTimeout(
          "remote.explore",
          shouldForceExplore ? { force: true } : undefined,
          shouldForceExplore ? 15000 : 12000
        );
      } catch {
        exploreRes = null;
      }

      const globalNewReleases = Array.isArray(exploreRes?.newReleases) ? exploreRes.newReleases : [];
      const trendingReleases = Array.isArray(exploreRes?.trendingReleases) ? exploreRes.trendingReleases : [];
      const globalTopArtists = Array.isArray(exploreRes?.globalTopArtists) ? exploreRes.globalTopArtists : [];
      const kworbTraction = exploreRes?.localChartsEs?.kworbTraction || {};
      const kworbArtistStreams = kworbTraction?.artistStreams && typeof kworbTraction.artistStreams === "object" ? kworbTraction.artistStreams : {};
      const kworbTrackStreams = kworbTraction?.trackStreams && typeof kworbTraction.trackStreams === "object" ? kworbTraction.trackStreams : {};
      const kworbPeriod = String(kworbTraction?.period || exploreRes?.localChartsEs?.period || "weekly").toLowerCase();
      const kworbTopArtists = Array.isArray(exploreRes?.localChartsEs?.artists) ? exploreRes.localChartsEs.artists : [];
      let kworbMatchedCount = 0;

      const lookupKworbTraction = (artistName, title) => {
        const ak = normalizeArtistMatchKey(artistName);
        if (!ak) return { kworbTrackStreams: 0, kworbArtistStreams: 0, kworbPeriod };
        const coreTitle = normalizeReleaseCoreTitle(title);
        const tk = coreTitle ? `${ak}::${coreTitle}` : "";
        const ts = tk ? Math.max(0, Number(kworbTrackStreams[tk]) || 0) : 0;
        const as = Math.max(0, Number(kworbArtistStreams[ak]) || 0);
        if (ts > 0 || as > 0) kworbMatchedCount += 1;
        return { kworbTrackStreams: ts, kworbArtistStreams: as, kworbPeriod };
      };
      if (exploreRes) {
        updateUmbraLocalChartFromExplore(exploreRes, checkNow);
      }

      const globalNameSet = new Set();
      const globalIdSet = new Set();
      const globalMetaById = new Map();
      const globalMetaByName = new Map();

      if (globalTopArtists.length > 0) {
        for (const art of globalTopArtists) {
          const normName = normalizeArtistMatchKey(art?.name);
          const lowerBid = String(art?.browseId || "").trim().toLowerCase();
          const markets = Array.isArray(art?.markets) ? art.markets.filter(Boolean) : [];
          const marketCount = Number(art?.marketCount || markets.length || 0);
          const bestRank = Number.isFinite(Number(art?.bestRank || art?.rank))
            ? Number(art.bestRank || art.rank)
            : 999;
          const meta = { markets, marketCount, bestRank };

          if (normName) {
            globalNameSet.add(normName);
            const prev = globalMetaByName.get(normName);
            if (!prev || marketCount > prev.marketCount || (marketCount === prev.marketCount && bestRank < prev.bestRank)) {
              globalMetaByName.set(normName, meta);
            }
          }
          if (lowerBid) {
            globalIdSet.add(lowerBid);
            const prev = globalMetaById.get(lowerBid);
            if (!prev || marketCount > prev.marketCount || (marketCount === prev.marketCount && bestRank < prev.bestRank)) {
              globalMetaById.set(lowerBid, meta);
            }
          }
        }
      } else if (Array.isArray(DEFAULT_SEED_ARTISTS)) {
        DEFAULT_SEED_ARTISTS.forEach((n, idx) => {
          const normName = normalizeArtistMatchKey(n);
          if (normName) {
            globalNameSet.add(normName);
            globalMetaByName.set(normName, { markets: [], marketCount: 0, bestRank: 100 + idx });
          }
        });
      }

      const lookupGlobalMeta = (name, browseId) => {
        const lowerBid = String(browseId || "").trim().toLowerCase();
        const normName = normalizeArtistMatchKey(name);
        if (lowerBid && globalMetaById.has(lowerBid)) {
          return globalMetaById.get(lowerBid);
        }
        if (normName && globalMetaByName.has(normName)) {
          return globalMetaByName.get(normName);
        }
        return { markets: [], marketCount: 0, bestRank: 999 };
      };

      const mergeMarketLists = (a, b) => {
        const out = [];
        for (const m of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
          if (m && !out.includes(m)) out.push(m);
        }
        return out;
      };

      const DATE_SOURCE_RANK = { exact: 3, first_seen: 2, year_only: 1 };
      const SOURCE_RANK = { trending: 3, explore: 2, artist_profile: 1 };
      const droppedByReason = {
        old_year: 0,
        no_whitelist: 0,
        missing_id: 0,
        invalid_date: 0,
        generic_mix: 0,
      };
      const droppedExamples = [];
      const recordDrop = (reason, meta = {}) => {
        if (Object.prototype.hasOwnProperty.call(droppedByReason, reason)) {
          droppedByReason[reason] += 1;
        }
        if (droppedExamples.length < 5) {
          droppedExamples.push({
            reason,
            artist: String(meta.artist || "").trim(),
            title: String(meta.title || "").trim(),
            source: String(meta.source || "").trim(),
            detail: String(meta.detail || "").trim(),
          });
        }
      };

      const candidateMap = new Map();
      const upsertCandidate = (cand) => {
        if (!cand || !cand.browseId || !cand.title || !cand.artist) {
          recordDrop("missing_id", { artist: cand?.artist, title: cand?.title, source: cand?.source, detail: "missing browseId/title/artist" });
          return;
        }
        const key = String(cand.browseId).trim();
        const prev = candidateMap.get(key);
        const mergedMarkets = mergeMarketLists(prev?.markets, cand.markets);
        const mergedMarketCount = Math.max(
          mergedMarkets.length,
          Number(cand.marketCount) || 0,
          Number(prev?.marketCount) || 0
        );
        const mergedBestRank = Math.min(
          Number.isFinite(Number(cand.bestRank)) ? Number(cand.bestRank) : 999,
          Number.isFinite(Number(prev?.bestRank)) ? Number(prev.bestRank) : 999
        );

        const prevDs = String(prev?.dateSource || (prev?.isYearOnlyDate ? "year_only" : "first_seen"));
        const candDs = String(cand.dateSource || (cand.isYearOnlyDate ? "year_only" : "first_seen"));
        const pickCandDate =
          !prev ||
          (DATE_SOURCE_RANK[candDs] || 0) > (DATE_SOURCE_RANK[prevDs] || 0) ||
          ((DATE_SOURCE_RANK[candDs] || 0) === (DATE_SOURCE_RANK[prevDs] || 0) &&
            (Number(cand.releaseTimestamp) || 0) >= (Number(prev.releaseTimestamp) || 0));
        const chosenDateSource = pickCandDate ? candDs : prevDs;

        const prevSrc = String(prev?.source || "artist_profile");
        const candSrc = String(cand.source || "artist_profile");
        const chosenSource =
          !prev || (SOURCE_RANK[candSrc] || 0) >= (SOURCE_RANK[prevSrc] || 0) ? candSrc : prevSrc;

        const kw = lookupKworbTraction(cand.artist, cand.title);
        const merged = {
          browseId: key,
          albumBrowseId: String(cand.albumBrowseId || prev?.albumBrowseId || (key.startsWith("MPREb_") ? key : "")).trim(),
          videoId: String(cand.videoId || prev?.videoId || "").trim(),
          title: String(cand.title).trim(),
          artist: String(cand.artist).trim(),
          artistBrowseId: String(cand.artistBrowseId || prev?.artistBrowseId || "").trim(),
          type: normalizeReleaseType(cand.type || prev?.type),
          year: String(cand.year || prev?.year || "").trim(),
          trackCount: Number(cand.trackCount || prev?.trackCount || 0),
          duration: String(cand.duration || prev?.duration || "").trim(),
          isGlobalArtist: Boolean(cand.isGlobalArtist || prev?.isGlobalArtist),
          isFollowedArtist: Boolean(cand.isFollowedArtist || prev?.isFollowedArtist),
          kworbTrackStreams: Math.max(kw.kworbTrackStreams, Number(cand.kworbTrackStreams) || 0, Number(prev?.kworbTrackStreams) || 0),
          kworbArtistStreams: Math.max(kw.kworbArtistStreams, Number(cand.kworbArtistStreams) || 0, Number(prev?.kworbArtistStreams) || 0),
          kworbPeriod: kw.kworbPeriod || cand.kworbPeriod || prev?.kworbPeriod || kworbPeriod,
          markets: mergedMarkets,
          marketCount: mergedMarketCount,
          bestRank: mergedBestRank,
          discogIndex: Math.min(
            Number.isFinite(Number(cand.discogIndex)) ? Number(cand.discogIndex) : 999,
            Number.isFinite(Number(prev?.discogIndex)) ? Number(prev.discogIndex) : 999
          ),
          releaseTimestamp: pickCandDate ? Number(cand.releaseTimestamp) || 0 : Number(prev.releaseTimestamp) || 0,
          releaseDate: pickCandDate ? String(cand.releaseDate || "") : String(prev.releaseDate || ""),
          dateSource: chosenDateSource,
          source: chosenSource,
          isYearOnlyDate: chosenDateSource === "year_only",
          thumbnailUrl: String(cand.thumbnailUrl || prev?.thumbnailUrl || "").trim(),
          artistAvatarUrl: String(cand.artistAvatarUrl || prev?.artistAvatarUrl || "").trim(),
        };
        candidateMap.set(key, merged);
      };

      const liveReleaseIds = new Map();
      const liveFeedSeen = loadUmbraLiveFeedSeen(checkNow);
      let liveFeedDirty = false;
      const currentYearStr = String(new Date(checkNow).getUTCFullYear());

      const feedItems = [
        ...globalNewReleases.map((item) => ({ ...item, _feedSource: "explore" })),
        ...trendingReleases.map((item) => ({ ...item, _feedSource: "trending" })),
      ];
      for (const rel of feedItems) {
        const feedSource = String(rel?.source === "trending" ? "trending" : rel?._feedSource || "explore");
        if (!rel?.browseId || !rel?.title) {
          recordDrop("missing_id", { artist: rel?.artistName, title: rel?.title, source: feedSource, detail: "missing browseId or title" });
          continue;
        }
        const artistName = String(rel.artistName || "").trim();
        if (!artistName) {
          recordDrop("missing_id", { title: rel?.title, source: feedSource, detail: "missing artistName" });
          continue;
        }
        const artistBid = String(rel.artistBrowseId || "").trim();
        const rankIdx = Number.isFinite(Number(rel.rankIndex)) ? Number(rel.rankIndex) : 0;
        const prevSeen = liveFeedSeen.get(rel.browseId);
        const pyFirstSeen = Number(rel.firstSeenTs) || 0;
        const liveTs = prevSeen?.firstSeenTs || pyFirstSeen || checkNow - rankIdx * 3600 * 1000;
        const dateInfo = resolveCandidateDateInfo(
          {
            releaseDate: rel.releaseDate,
            year: rel.year || currentYearStr,
            dateSource: rel.dateSource || "first_seen",
            firstSeenTs: liveTs,
            releaseTimestamp: liveTs,
          },
          checkNow
        );
        if (!dateInfo.isValid) {
          recordDrop("invalid_date", { artist: artistName, title: rel.title, source: feedSource, detail: String(rel.releaseDate || rel.year || "") });
          continue;
        }
        liveReleaseIds.set(rel.browseId, {
          ts: dateInfo.releaseTimestamp,
          iso: dateInfo.releaseDate,
          dateSource: dateInfo.dateSource,
          source: feedSource,
        });

        const normName = normalizeArtistMatchKey(artistName);
        const lowerBid = artistBid.toLowerCase();
        const isGlobal =
          (Boolean(lowerBid) && globalIdSet.has(lowerBid)) || globalNameSet.has(normName);
        const isFollowed =
          (Boolean(lowerBid) && followedIdSet.has(lowerBid)) || followedNameSet.has(normName);

        // STRICT FILTER: feed items CANNOT enter unless artist is globalTop or followed
        if (!isGlobal && !isFollowed) {
          recordDrop("no_whitelist", { artist: artistName, title: rel.title, source: feedSource, detail: "not global/followed" });
          continue;
        }
        if (isGenericMixOrCompilationTitle(rel.title, artistName)) {
          recordDrop("generic_mix", { artist: artistName, title: rel.title, source: feedSource, detail: "mix/compilation title" });
          continue;
        }

        const gMeta = lookupGlobalMeta(artistName, artistBid);
        const relMarkets = mergeMarketLists(rel.markets, gMeta.markets);
        const entry = {
          browseId: rel.browseId,
          albumBrowseId: String(rel.albumBrowseId || (String(rel.browseId).startsWith("MPREb_") ? rel.browseId : "")).trim(),
          videoId: String(rel.videoId || "").trim(),
          title: rel.title,
          artist: artistName,
          artistBrowseId: artistBid,
          type: rel.type || "single",
          year: rel.year || currentYearStr,
          isGlobalArtist: isGlobal,
          isFollowedArtist: isFollowed,
          markets: relMarkets,
          marketCount: Math.max(relMarkets.length, gMeta.marketCount),
          bestRank: gMeta.bestRank,
          discogIndex: rankIdx,
          releaseTimestamp: dateInfo.releaseTimestamp,
          releaseDate: dateInfo.releaseDate,
          dateSource: dateInfo.dateSource,
          source: feedSource,
          isYearOnlyDate: dateInfo.isYearOnlyDate,
          thumbnailUrl: rel.thumbnailUrl || "",
        };
        upsertCandidate(entry);
        liveFeedSeen.set(rel.browseId, {
          browseId: entry.browseId,
          albumBrowseId: entry.albumBrowseId,
          videoId: entry.videoId,
          title: entry.title,
          artist: entry.artist,
          artistBrowseId: entry.artistBrowseId,
          type: entry.type,
          year: entry.year,
          markets: entry.markets,
          marketCount: entry.marketCount,
          bestRank: entry.bestRank,
          thumbnailUrl: entry.thumbnailUrl,
          source: feedSource,
          dateSource: entry.dateSource,
          firstSeenTs: dateInfo.releaseTimestamp,
        });
        liveFeedDirty = true;
      }

      // Restore still-fresh (<= 14d) live releases from previous runs even if YT Music rotated them out of the slice
      for (const seen of liveFeedSeen.values()) {
        if (!seen?.browseId || liveReleaseIds.has(seen.browseId)) continue;
        const seenSource = seen.source === "trending" ? "trending" : "explore";
        const normName = normalizeArtistMatchKey(seen.artist);
        const lowerBid = String(seen.artistBrowseId || "").trim().toLowerCase();
        const isGlobal =
          (Boolean(lowerBid) && globalIdSet.has(lowerBid)) || globalNameSet.has(normName);
        const isFollowed =
          (Boolean(lowerBid) && followedIdSet.has(lowerBid)) || followedNameSet.has(normName);
        if (!isGlobal && !isFollowed) {
          recordDrop("no_whitelist", { artist: seen.artist, title: seen.title, source: seenSource, detail: "cached seen not global/followed" });
          continue;
        }
        if (isGenericMixOrCompilationTitle(seen.title, seen.artist)) {
          recordDrop("generic_mix", { artist: seen.artist, title: seen.title, source: seenSource, detail: "cached seen mix" });
          continue;
        }

        const dateInfo = resolveCandidateDateInfo(
          {
            releaseDate: seen.releaseDate || "",
            year: seen.year || currentYearStr,
            dateSource: seen.dateSource || "first_seen",
            firstSeenTs: Number(seen.firstSeenTs) || 0,
            releaseTimestamp: Number(seen.firstSeenTs) || 0,
          },
          checkNow
        );
        if (!dateInfo.isValid) {
          recordDrop("invalid_date", { artist: seen.artist, title: seen.title, source: seenSource, detail: "cached invalid date" });
          continue;
        }
        liveReleaseIds.set(seen.browseId, {
          ts: dateInfo.releaseTimestamp,
          iso: dateInfo.releaseDate,
          dateSource: dateInfo.dateSource,
          source: seenSource,
        });
        const gMeta = lookupGlobalMeta(seen.artist, seen.artistBrowseId);
        upsertCandidate({
          browseId: seen.browseId,
          albumBrowseId: seen.albumBrowseId || "",
          videoId: seen.videoId || "",
          title: seen.title,
          artist: seen.artist,
          artistBrowseId: seen.artistBrowseId || "",
          type: seen.type || "single",
          year: seen.year || currentYearStr,
          isGlobalArtist: isGlobal,
          isFollowedArtist: isFollowed,
          markets: mergeMarketLists(seen.markets, gMeta.markets),
          marketCount: Math.max(Number(seen.marketCount) || 0, gMeta.marketCount),
          bestRank: Math.min(Number(seen.bestRank) || 999, gMeta.bestRank),
          discogIndex: 0,
          releaseTimestamp: dateInfo.releaseTimestamp,
          releaseDate: dateInfo.releaseDate,
          dateSource: dateInfo.dateSource,
          source: seenSource,
          isYearOnlyDate: dateInfo.isYearOnlyDate,
          thumbnailUrl: seen.thumbnailUrl || "",
        });
      }

      if (liveFeedDirty) {
        saveUmbraLiveFeedSeen(liveFeedSeen, checkNow);
      }

      // 2. Score/rank-first artist sampling (up to 18 artists in sequential batches of 3)
      // Uses a soft cap of 3 artists per market in Pass 1 (NO mandatory country quotas).
      const MAX_ARTIST_QUERIES = 18;
      const artistQueries = [];
      const seenArtistKeys = new Set();
      const pushArtistQuery = (name, browseId, isGlobalHint, isFollowedHint, metaHint = null) => {
        if (artistQueries.length >= MAX_ARTIST_QUERIES) return;
        const cleanName = String(name || "").trim();
        const cleanBid = String(browseId || "").trim();
        const key = (cleanBid || normalizeArtistMatchKey(cleanName)).toLowerCase();
        if (!key || seenArtistKeys.has(key)) return;
        seenArtistKeys.add(key);
        artistQueries.push({
          name: cleanName,
          browseId: cleanBid,
          isGlobalHint,
          isFollowedHint,
          metaHint: metaHint || { markets: [], marketCount: 0, bestRank: 999 },
        });
      };

      const pushGlobalArtist = (art) => {
        if (!art) return;
        const normName = normalizeArtistMatchKey(art?.name);
        const lowerBid = String(art?.browseId || "").trim().toLowerCase();
        const markets = Array.isArray(art?.markets) ? art.markets.filter(Boolean) : [];
        pushArtistQuery(
          art.name,
          art.browseId,
          true,
          (Boolean(lowerBid) && followedIdSet.has(lowerBid)) || followedNameSet.has(normName),
          {
            markets,
            marketCount: Number(art?.marketCount || markets.length || 0),
            bestRank: Number.isFinite(Number(art?.bestRank || art?.rank)) ? Number(art.bestRank || art.rank) : 999,
          }
        );
      };

      // First: up to 4 followed artists
      for (const art of followedList.slice(0, 4)) {
        const normName = normalizeArtistMatchKey(art?.name);
        const lowerBid = String(art?.browseId || "").trim().toLowerCase();
        pushArtistQuery(
          art.name,
          art.browseId,
          (Boolean(lowerBid) && globalIdSet.has(lowerBid)) || globalNameSet.has(normName),
          true,
          lookupGlobalMeta(art.name, art.browseId)
        );
      }
      // Also sample up to 4 artists from Kworb Spain Top 10 so their 2026 drops enter the pool
      for (const art of kworbTopArtists.slice(0, 4)) {
        if (!art?.name) continue;
        const normName = normalizeArtistMatchKey(art.name);
        const lowerBid = String(art.browseId || "").trim().toLowerCase();
        pushArtistQuery(
          art.name,
          art.browseId || "",
          true,
          (Boolean(lowerBid) && followedIdSet.has(lowerBid)) || followedNameSet.has(normName),
          lookupGlobalMeta(art.name, art.browseId)
        );
      }
      // Second: natural rank order from globalTopArtists with a soft cap of 3 per market
      const sampleMarketCounts = new Map();
      const deferredGlobal = [];
      for (const art of globalTopArtists) {
        if (artistQueries.length >= MAX_ARTIST_QUERIES) break;
        const markets = Array.isArray(art?.markets) ? art.markets.filter(Boolean) : [];
        const saturated =
          markets.length > 0 && markets.every((m) => (sampleMarketCounts.get(m) || 0) >= 3);
        if (saturated) {
          deferredGlobal.push(art);
          continue;
        }
        pushGlobalArtist(art);
        for (const m of markets) {
          sampleMarketCounts.set(m, (sampleMarketCounts.get(m) || 0) + 1);
        }
      }
      for (const art of deferredGlobal) {
        if (artistQueries.length >= MAX_ARTIST_QUERIES) break;
        pushGlobalArtist(art);
      }
      if (globalTopArtists.length === 0) {
        (DEFAULT_SEED_ARTISTS || []).slice(0, 4).forEach((seedName, idx) => {
          const normName = normalizeArtistMatchKey(seedName);
          pushArtistQuery(seedName, "", true, followedNameSet.has(normName), {
            markets: [],
            marketCount: 0,
            bestRank: 100 + idx,
          });
        });
      }

      // Bounded concurrency: process artists in sequential batches of 3 with timeout
      const BATCH_SIZE = 3;
      for (let i = 0; i < artistQueries.length; i += BATCH_SIZE) {
        const batch = artistQueries.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(
          batch.map(async (aq) => {
            const res = await requestWithTimeout(
              "remote.artist",
              {
                browseId: aq.browseId || "",
                name: aq.name || "",
              },
              8000
            );
            const canonicalName = String(res?.artist?.name || aq.name || "").trim();
            const canonicalBid = String(res?.artist?.browseId || aq.browseId || "").trim();
            const officialAvatar = String(res?.artist?.bannerUrl || res?.artist?.thumbnailUrl || "").trim();
            const normName = normalizeArtistMatchKey(canonicalName);
            const lowerBid = canonicalBid.toLowerCase();
            const isGlobal =
              aq.isGlobalHint ||
              (Boolean(lowerBid) && globalIdSet.has(lowerBid)) ||
              globalNameSet.has(normName);
            const isFollowed =
              aq.isFollowedHint ||
              (Boolean(lowerBid) && followedIdSet.has(lowerBid)) ||
              followedNameSet.has(normName);

            if (!isGlobal && !isFollowed) return;
            const gMeta = lookupGlobalMeta(canonicalName, canonicalBid);
            const markets = mergeMarketLists(aq.metaHint?.markets, gMeta.markets);
            const marketCount = Math.max(markets.length, Number(aq.metaHint?.marketCount) || 0, Number(gMeta.marketCount) || 0);
            const bestRank = Math.min(Number(aq.metaHint?.bestRank) || 999, Number(gMeta.bestRank) || 999);

            const albums = Array.isArray(res?.albums) ? res.albums : [];
            for (let discogIdx = 0; discogIdx < Math.min(6, albums.length); discogIdx += 1) {
              const alb = albums[discogIdx];
              if (!alb?.browseId || !alb?.title) {
                recordDrop("missing_id", { artist: canonicalName, title: alb?.title, source: "artist_profile", detail: "album missing browseId/title" });
                continue;
              }
              if (isGenericMixOrCompilationTitle(alb.title, canonicalName)) {
                recordDrop("generic_mix", { artist: canonicalName, title: alb.title, source: "artist_profile", detail: "mix/compilation album" });
                continue;
              }
              const liveMeta = liveReleaseIds.get(alb.browseId);
              const dateInfo = resolveCandidateDateInfo(
                liveMeta
                  ? {
                      releaseDate: liveMeta.iso,
                      year: alb.year || currentYearStr,
                      dateSource: liveMeta.dateSource || "first_seen",
                      firstSeenTs: liveMeta.ts,
                      releaseTimestamp: liveMeta.ts,
                    }
                  : {
                      releaseDate: alb.releaseDate || "",
                      year: alb.year || "",
                      dateSource: alb.dateSource || "year_only",
                    },
                checkNow
              );
              if (!dateInfo.isValid) {
                recordDrop("invalid_date", { artist: canonicalName, title: alb.title, source: "artist_profile", detail: String(alb.year || "") });
                continue;
              }
              upsertCandidate({
                browseId: alb.browseId,
                title: alb.title,
                artist: canonicalName,
                artistBrowseId: canonicalBid,
                type: alb.type || "single",
                year: alb.year || "",
                isGlobalArtist: isGlobal,
                isFollowedArtist: isFollowed,
                markets,
                marketCount,
                bestRank,
                discogIndex: discogIdx,
                releaseTimestamp: dateInfo.releaseTimestamp,
                releaseDate: dateInfo.releaseDate,
                dateSource: dateInfo.dateSource,
                source: liveMeta ? liveMeta.source : "artist_profile",
                isYearOnlyDate: dateInfo.isYearOnlyDate,
                thumbnailUrl: alb.thumbnailUrl || "",
                artistAvatarUrl: officialAvatar,
              });
            }
          })
        );
        // Smart early-stop once we sampled >= 10 artists and already have >= 8 unique current-year artists
        if (i + BATCH_SIZE >= 10) {
          const curArtists = new Set();
          for (const c of candidateMap.values()) {
            if (!isCurrentYearNovelty(c, checkNow)) continue;
            if (isGenericMixOrCompilationTitle(c.title, c.artist)) continue;
            curArtists.add(getArtistDedupKey(c));
          }
          if (curArtists.size >= 8) break;
        }
      }

      const sortByScoreDesc = (a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.releaseTimestamp !== a.releaseTimestamp) return b.releaseTimestamp - a.releaseTimestamp;
        if (b.marketCount !== a.marketCount) return b.marketCount - a.marketCount;
        if (a.bestRank !== b.bestRank) return a.bestRank - b.bestRank;
        if (a.discogIndex !== b.discogIndex) return a.discogIndex - b.discogIndex;
        return a.browseId.localeCompare(b.browseId);
      };

      // Dual deterministic ranking:
      // 1) Lower shelf keeps major multi-market monthly albums visible
      const shelfScored = [];
      // 2) Hero prioritizes current-year releases from relevant/followed artists;
      //    older releases are strictly a last-resort fallback if zero current-year candidates exist.
      const heroCurrentYear = [];
      const heroLegacyFallback = [];
      for (const cand of candidateMap.values()) {
        shelfScored.push({ ...cand, ...scoreShelfReleaseCandidate(cand, checkNow) });
        if (isCurrentYearNovelty(cand, checkNow)) {
          heroCurrentYear.push(cand);
        } else {
          heroLegacyFallback.push(cand);
          recordDrop("old_year", {
            artist: cand.artist,
            title: cand.title,
            source: cand.source,
            detail: `year=${cand.year || cand.releaseDate || "?"}`,
          });
        }
      }
      const heroPool = heroCurrentYear.length > 0 ? heroCurrentYear : heroLegacyFallback;
      const heroScored = heroPool
        .map((cand) => ({ ...cand, ...scoreHeroReleaseCandidate(cand, checkNow) }))
        .sort(sortByScoreDesc);
      shelfScored.sort(sortByScoreDesc);

      // Build diagnostic & safety audit snapshot
      const auditCounts = {
        totalPool: heroScored.length,
        exactDate: 0,
        firstSeen: 0,
        yearOnly: 0,
        fromDailyFeed: 0,
        fromExplore: 0,
        fromArtistProfile: 0,
      };
      for (const c of heroScored) {
        if (c.dateSource === "exact") auditCounts.exactDate += 1;
        else if (c.dateSource === "first_seen") auditCounts.firstSeen += 1;
        else auditCounts.yearOnly += 1;

        if (c.source === "trending") auditCounts.fromDailyFeed += 1;
        else if (c.source === "explore") auditCounts.fromExplore += 1;
        else auditCounts.fromArtistProfile += 1;
      }

      const top10 = heroScored.slice(0, 10).map((c) => ({
        artist: c.artist,
        title: c.title,
        type: c.type,
        releaseDate: c.releaseDate || "",
        ageDays: c.ageDays,
        dateSource: c.dateSource || "year_only",
        source: c.source || "artist_profile",
        scoreBreakdown: {
          base: c.baseArtistScore,
          recency: c.recencyScore,
          kworb: Number(c.kworbBonus) || 0,
          type: c.typeScore,
          crossMarket: c.crossMarketBonus,
          leadership: c.leadershipBonus,
        },
        total: c.score,
      }));

      const heroAudit = {
        timestamp: checkNow,
        iso: new Date(checkNow).toISOString(),
        counts: auditCounts,
        dropped: {
          byReason: droppedByReason,
          examples: droppedExamples,
        },
        top10,
      };
      if (typeof window !== "undefined") {
        window.__umbraHeroAudit = heroAudit;
        window.__umbraHeroDebug = top10.slice(0, 3);
      }
      console.info("[Umbra Hero Audit]", auditCounts, top10.slice(0, 3));
      if (auditCounts.totalPool === 0 || auditCounts.exactDate + auditCounts.firstSeen === 0) {
        console.warn("[Umbra Hero Audit] Sin fechas reales en el pool", {
          counts: auditCounts,
          dropped: heroAudit.dropped,
        });
      }

      umbraLastShelfScored = shelfScored;
      umbraHeroContenders = buildUmbraContenders(heroScored);
      let best = heroScored[0] || null;

      // Determine final Hero winner BEFORE building the lower shelf so the winner
      // is excluded before slicing to 6 cards (never leaving holes).
      const prev = umbraHeroWinner;
      prevWinnerId = String(prev?.browseId || "");
      swappedWinner = false;
      let shouldReplace = Boolean(best) && !prev;
      if (best && prev) {
        const prevScoreObj = scoreHeroReleaseCandidate(prev, checkNow);
        const prevIsCurrent = isCurrentYearNovelty(prev, checkNow);
        const bestIsCurrent = isCurrentYearNovelty(best, checkNow);

        if (isManualRefresh) {
          recordUmbraHeroSeen(prev);
          const top = heroScored[0];
          const topId = String(top?.browseId || "").trim().toLowerCase();
          const topArtKey = top ? getArtistDedupKey(top) : "";

          // 1) Strictly higher-scoring unseen new release always wins
          if (
            top &&
            !isSameReleaseAsHero(top, prev) &&
            Number(top.score || 0) > prevScoreObj.score &&
            !umbraHeroRecent.ids.includes(topId) &&
            !umbraHeroRecent.artists.includes(topArtKey)
          ) {
            best = top;
            shouldReplace = true;
          } else {
            // 2) Next unseen eligible artist via unified circular selector
            const pick = pickNextCircularContender(umbraHeroContenders, prev, umbraHeroRecent);
            if (pick) {
              if (pick.cycleReset) {
                resetUmbraHeroRecent(prev);
              }
              best = pick.entry.cand;
              shouldReplace = true;
            }
          }
        } else if (!prevIsCurrent && bestIsCurrent) {
          shouldReplace = true;
        } else if (best.browseId === prev.browseId) {
          shouldReplace = true;
        } else if (best.score > prevScoreObj.score) {
          shouldReplace = true;
        } else if (
          best.score === prevScoreObj.score &&
          Number(best.releaseTimestamp || 0) > Number(prev.releaseTimestamp || 0)
        ) {
          shouldReplace = true;
        }
      }

      const dailyHistory = loadUmbraHeroDailyHistory();
      const todayKey = getLocalDateKey(checkNow);
      const isNewCalendarDay = Boolean(dailyHistory.lastDate && dailyHistory.lastDate !== todayKey);

      // Apply daily/session rotation among top contenders so the same banner doesn't repeat several days in a row.
      if (!isManualRefresh && (isDailyRollover || isNewCalendarDay) && umbraHeroContenders.length > 1) {
        const top = heroScored[0];
        const topId = String(top?.browseId || "").trim().toLowerCase();
        const topArtKey = top ? getArtistDedupKey(top) : "";
        const topAge = Number.isFinite(top?.ageDays) ? top.ageDays : Infinity;
        const topSeenRecently =
          dailyHistory.recentIds.includes(topId) || dailyHistory.recentArtists.includes(topArtKey);
        const isFreshBreakingDrop = top && topAge <= 2 && !topSeenRecently;
        if (!isFreshBreakingDrop && topSeenRecently) {
          const dailyPick = pickNextCircularContender(umbraHeroContenders, prev || top, {
            ids: dailyHistory.recentIds,
            artists: dailyHistory.recentArtists,
          });
          if (dailyPick?.entry?.cand) {
            best = dailyPick.entry.cand;
            shouldReplace = true;
          }
        }
      }

      const rankedSourceTag = String(exploreRes?.localChartsEs?.dataSource || "explore");
      umbraRankedReleases = selectDiverseShelfReleases(shelfScored, 10, checkNow, best || prev).map((item) => ({
        browseId: item.browseId,
        albumBrowseId: item.albumBrowseId || "",
        videoId: item.videoId || "",
        title: item.title,
        artistName: item.artist,
        artistBrowseId: item.artistBrowseId,
        year: item.year,
        releaseDate: item.releaseDate || "",
        releaseTimestamp: Number(item.releaseTimestamp) || 0,
        type: item.type,
        thumbnailUrl: item.thumbnailUrl || item.artistAvatarUrl || "",
        markets: item.markets || [],
        marketCount: Number(item.marketCount) || 0,
        bestRank: Number(item.bestRank) || 999,
        kworbStreams: Math.max(Number(item.kworbTrackStreams) || 0, Number(item.kworbArtistStreams) || 0),
        score: item.score,
      }));
      saveUmbraRankedReleasesCache(umbraRankedReleases, { cacheDate: todayKey, source: rankedSourceTag });

      const freshnessPayload = {
        cacheDate: todayKey,
        refreshedAt: new Date(checkNow).toISOString(),
        heroSource: best?.source || "",
        chartSource: rankedSourceTag,
        chartWindow: String(exploreRes?.localChartsEs?.chartWindow || ""),
        kworbMatchedCount,
      };
      if (typeof window !== "undefined") {
        window.__umbraFreshness = freshnessPayload;
      }
      console.info("[Umbra Refresh]", freshnessPayload);

      if (!best) {
        if (!umbraHeroWinner) {
          umbraHeroError = "No se encontraron lanzamientos recientes.";
        }
        return umbraHeroWinner;
      }

      if (prev && !shouldReplace) {
        // Keep existing winner and refresh lastChecked + calendar date
        const prevScoreObj = scoreHeroReleaseCandidate(prev, checkNow);
        const kept = {
          ...prev,
          score: prevScoreObj.score,
          baseArtistScore: prevScoreObj.baseArtistScore,
          crossMarketBonus: prevScoreObj.crossMarketBonus,
          leadershipBonus: prevScoreObj.leadershipBonus,
          typeScore: prevScoreObj.typeScore,
          cacheDate: getLocalDateKey(checkNow),
          lastChecked: checkNow,
        };
        umbraHeroWinner = kept;
        recordUmbraHeroSeen(kept);
        recordUmbraHeroDailyWinner(kept, todayKey);
        saveUmbraHeroCache(kept);
        resolvedOk = true;
        clearUmbraRetryTimer();
        umbraRetryCount = 0;
        umbraLongCooldownUntil = 0;
        return kept;
      }

      if (shouldReplace) {
        let winner = null;
        if (umbraPreloadedNext?.winner && umbraPreloadedNext.winner.browseId === best.browseId) {
          winner = {
            ...umbraPreloadedNext.winner,
            cacheDate: getLocalDateKey(checkNow),
            lastChecked: checkNow,
          };
          umbraPreloadedNext = null;
        } else {
          winner = await enrichUmbraHeroCandidate(best, checkNow);
        }
        swappedWinner = Boolean(prevWinnerId && prevWinnerId !== String(winner.browseId || ""));
        umbraHeroWinner = winner;
        recordUmbraHeroSeen(winner);
        recordUmbraHeroDailyWinner(winner, todayKey);
        saveUmbraHeroCache(winner);
        // Rebuild lower shelf against the finalized canonical Hero winner before patching DOM
        umbraRankedReleases = selectDiverseShelfReleases(shelfScored, 10, checkNow, winner).map((item) => ({
          browseId: item.browseId,
          albumBrowseId: item.albumBrowseId || "",
          videoId: item.videoId || "",
          title: item.title,
          artistName: item.artist,
          artistBrowseId: item.artistBrowseId,
          year: item.year,
          releaseDate: item.releaseDate || "",
          releaseTimestamp: Number(item.releaseTimestamp) || 0,
          type: item.type,
          thumbnailUrl: item.thumbnailUrl || item.artistAvatarUrl || "",
          markets: item.markets || [],
          marketCount: Number(item.marketCount) || 0,
          bestRank: Number(item.bestRank) || 999,
          kworbStreams: Math.max(Number(item.kworbTrackStreams) || 0, Number(item.kworbArtistStreams) || 0),
          score: item.score,
        }));
        saveUmbraRankedReleasesCache(umbraRankedReleases, { cacheDate: todayKey, source: rankedSourceTag });
        resolvedOk = true;
        clearUmbraRetryTimer();
        umbraRetryCount = 0;
        umbraLongCooldownUntil = 0;
        return winner;
      }

      if (umbraHeroWinner) {
        resolvedOk = true;
      }
      return umbraHeroWinner;
    } catch (err) {
      if (!umbraHeroWinner) {
        umbraHeroError = err?.message || "No se pudo consultar el lanzamiento destacado.";
      }
      return umbraHeroWinner;
    } finally {
      isRefreshingHero = false;
      umbraHeroLoading = false;
      umbraHeroInFlight = null;
      if (!resolvedOk && !umbraHeroWinner && !state.offlineMode) {
        scheduleUmbraSilentRetry();
      }
      if (swappedWinner) {
        transitionUmbraHeroDom(prevWinnerId);
      } else {
        const curHeroEl = lastUmbraMount?.container?.querySelector?.("#umbra-hero-slot .umbra-hero");
        const sameRenderedWinner =
          Boolean(umbraHeroWinner) &&
          Boolean(curHeroEl && !curHeroEl.classList.contains("is-loading-state")) &&
          prevWinnerId === String(umbraHeroWinner.browseId || "") &&
          initialPrevTitle === String(umbraHeroWinner.title || "") &&
          initialPrevAvatar === String(umbraHeroWinner.artistAvatarUrl || "");
        if (sameRenderedWinner) {
          syncUmbraRefreshButtonUi(lastUmbraMount.container);
          patchUmbraSecondarySlots(lastUmbraMount.container, lastUmbraMount.actions);
        } else {
          patchUmbraHeroDom();
        }
      }
      if (resolvedOk) {
        scheduleNextUmbraHeroPreload();
        resetUmbraAutoRotate();
      }
    }
  })();

  umbraHeroInFlight = run;
  return run;
}

function renderArtistCardHtml(artist, allowDismiss = false) {
  const thumbUrl = artist.thumbnailUrl ? buildThumbUrl(artist.thumbnailUrl) : "";
  const isLoading =
    state.loadingArtistName &&
    state.loadingArtistName.toLowerCase() === artist.query.toLowerCase();
  let mediaHtml = "";
  let boxState = "is-skeleton";
  if (thumbUrl) {
    mediaHtml = `<img decoding="async" data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" data-artist-retry="${escapeHtml(artist.query)}" alt="${escapeHtml(artist.name)}" />`;
  } else if (state.homeArtistsFetched) {
    boxState = "is-fallback is-loaded";
    mediaHtml = `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`;
  }
  const dismissHtml = allowDismiss
    ? `<button class="card-dismiss-btn" type="button" data-dismiss-artist="${escapeHtml(artist.query)}" aria-label="Ocultar a ${escapeHtml(artist.name)}">&times;</button>`
    : "";
  return `
    <div
      class="artist-card ${isLoading ? "is-loading" : ""}"
      role="button"
      tabindex="0"
      data-artist-name="${escapeHtml(artist.query)}"
      data-artist-id="${escapeHtml(artist.browseId || "")}"
      data-artist-thumb="${escapeHtml(artist.thumbnailUrl || "")}"
    >
      ${dismissHtml}
      <div class="artist-avatar-wrap">
        <div class="artist-avatar remote-img-box ${boxState}">
          ${mediaHtml}
        </div>
        <button
          class="artist-play-badge"
          type="button"
          data-play-artist="${escapeHtml(artist.query)}"
          aria-label="Reproducir ${escapeHtml(artist.name)}"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
            <path d="M8 5v14l11-7z" />
          </svg>
        </button>
      </div>
      <span class="artist-name">${escapeHtml(artist.name)}</span>
    </div>
  `;
}

function renderPaginatedArtistSection({ title, indexPrefix = "", artists, page, pagerKey, pageSize, allowDismiss = false }) {
  if (!artists || artists.length === 0) return "";
  const totalPages = Math.max(1, Math.ceil(artists.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const visible = artists.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const labelHtml = indexPrefix
    ? `<div class="home-section-label umbra-indexed-label"><span class="umbra-section-index">${escapeHtml(indexPrefix)}</span><span>${escapeHtml(title)}</span></div>`
    : `<div class="home-section-label">${escapeHtml(title)}</div>`;

  const pagerHtml =
    totalPages > 1
      ? `
      <div class="carousel-pager">
        <button class="pager-btn" type="button" data-pager="${pagerKey}" data-dir="-1" ${safePage <= 0 ? "disabled" : ""} aria-label="Anterior tanda de artistas">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <button class="pager-btn" type="button" data-pager="${pagerKey}" data-dir="1" ${safePage >= totalPages - 1 ? "disabled" : ""} aria-label="Siguiente tanda de artistas">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>
    `
      : "";

  return `
    <section class="home-section">
      <div class="home-row-head">
        ${labelHtml}
        ${pagerHtml}
      </div>
      <div class="artist-carousel-grid" style="--artist-cols:${pageSize};">
        ${visible.map((artist) => renderArtistCardHtml(artist, allowDismiss)).join("")}
      </div>
    </section>
  `;
}

export function renderHomeView(container, actions) {
  if (activeHomeResizeObserver) {
    activeHomeResizeObserver.disconnect();
    activeHomeResizeObserver = null;
  }
  const seed = Number(state.homeSessionSeed) || 1;
  const pageSize = computeArtistPageSize(container);
  const followedArtists = getHomeFollowedArtists();
  const baseRecommended = getHomeRecommendedArtists(18);
  const recentSet = new Set((state.recentArtists || []).map((n) => String(n || "").toLowerCase()));
  const recentRecs = baseRecommended.filter((a) => recentSet.has(a.query.toLowerCase()));
  const otherRecs = baseRecommended.filter((a) => !recentSet.has(a.query.toLowerCase()));
  const recommendedArtists = [...recentRecs, ...seededShuffle(otherRecs, seed + 11)];

  const followedTotalPages = Math.max(1, Math.ceil(followedArtists.length / pageSize));
  if (state.homeFollowedPage >= followedTotalPages) {
    state.homeFollowedPage = Math.max(0, followedTotalPages - 1);
  }

  const recTotalPages = Math.max(1, Math.ceil(recommendedArtists.length / pageSize));
  if (state.homeRecArtistsPage >= recTotalPages) {
    state.homeRecArtistsPage = Math.max(0, recTotalPages - 1);
  }

  const favorites = Array.isArray(state.favorites) ? state.favorites : [];

  // Quick-resume shelf ("Vuelve a escuchar")
  const quickItems = [];
  for (const pl of (state.playlists || []).slice(0, 3)) {
    const resolvedTracks = resolvePlaylistTracks(pl);
    let coverUrl = "";
    let isData = false;
    if (pl.coverImage) {
      if (pl.coverImage.startsWith("data:")) {
        coverUrl = pl.coverImage;
        isData = true;
      } else {
        coverUrl = buildThumbUrl(pl.coverImage);
      }
    } else {
      const firstThumb = resolvedTracks.find((t) => t?.thumbnailUrl)?.thumbnailUrl || "";
      if (firstThumb) coverUrl = buildThumbUrl(firstThumb);
    }
    quickItems.push({
      kind: "playlist",
      title: pl.name,
      subtitle: formatSongCountLabel(resolvedTracks.length),
      coverUrl,
      isData,
      pl,
      tracks: resolvedTracks,
    });
  }
  if (favorites.length >= 2) {
    const latestThumb = favorites.find((t) => t?.thumbnailUrl)?.thumbnailUrl || "";
    quickItems.push({
      kind: "fav-radio",
      title: "Tus Favoritos",
      subtitle: `${favorites.length} canciones`,
      coverUrl: latestThumb ? buildThumbUrl(latestThumb) : "",
      isData: false,
    });
  }
  for (const art of followedArtists.slice(0, Math.max(0, 6 - quickItems.length))) {
    quickItems.push({
      kind: "artist",
      title: art.name,
      subtitle: "Artista seguido",
      coverUrl: art.thumbnailUrl ? buildThumbUrl(art.thumbnailUrl) : "",
      isData: false,
      artistQuery: art.query,
    });
  }

  const quickSection = quickItems.length > 0 ? `
    <section class="home-section">
      <div class="home-row-head">
        <div class="home-section-label">Vuelve a escuchar</div>
      </div>
      <div class="home-quick-grid">
        ${quickItems.slice(0, 6).map((q, idx) => {
          const boxClass = q.coverUrl && !q.isData ? "remote-img-box is-skeleton" : "";
          const imgHtml = q.coverUrl
            ? (q.isData
                ? `<img src="${escapeHtml(q.coverUrl)}" alt="${escapeHtml(q.title)}" />`
                : `<img data-remote-img="1" data-src="${escapeHtml(q.coverUrl)}" alt="${escapeHtml(q.title)}" />`)
            : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`;
          return `
            <button class="home-quick-card" type="button" data-quick-idx="${idx}">
              <span class="home-quick-cover ${boxClass}">${imgHtml}</span>
              <span class="home-quick-meta">
                <span class="home-quick-title">${escapeHtml(q.title)}</span>
                <span class="home-quick-sub">${escapeHtml(q.subtitle)}</span>
              </span>
              <span class="home-quick-play" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              </span>
            </button>
          `;
        }).join("")}
      </div>
    </section>
  ` : "";

  const followedSection = renderPaginatedArtistSection({
    title: "Tus artistas seguidos",
    artists: followedArtists,
    page: state.homeFollowedPage,
    pagerKey: "followed",
    pageSize,
  });

  const recommendedSection = renderPaginatedArtistSection({
    title: "Artistas para ti",
    artists: recommendedArtists,
    page: state.homeRecArtistsPage,
    pagerKey: "recommended",
    pageSize,
    allowDismiss: true,
  });

  // Followed artist releases ("Novedades de tus artistas")
  const releases = seededShuffle(state.followedReleases || [], seed + 29).slice(0, 6);
  const releasesSection = releases.length > 0 ? `
    <section class="home-section">
      <div class="home-row-head">
        <div class="home-section-label">Novedades de tus artistas</div>
      </div>
      <div class="home-releases-grid">
        ${releases.map((rel, idx) => {
          const thumbUrl = rel.thumbnailUrl ? buildThumbUrl(rel.thumbnailUrl) : "";
          const sub = [
            extractReleaseArtistName(rel),
            rel.year,
            formatReleaseTypeLabel(rel.type, rel.trackCount),
            formatReleaseTrackCount(rel.trackCount, rel.type),
          ].filter(Boolean).join(" · ");
          return `
            <div class="discover-card release-card" role="button" tabindex="0" data-release-idx="${idx}">
              <div class="discover-cover-wrap">
                <div class="discover-cover remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                  ${
                    thumbUrl
                      ? `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(rel.title)}" />`
                      : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
                  }
                </div>
                <span class="rec-play-pill" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </span>
              </div>
              <div class="discover-meta">
                <div class="discover-title">${escapeHtml(rel.title)}</div>
                <div class="discover-sub">${escapeHtml(sub)}</div>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    </section>
  ` : "";

  // Adaptive mixes + dynamically rotated recommendations
  const adaptiveCards = [];
  if (favorites.length >= 2) {
    const latestWithThumb = favorites.find((t) => t?.thumbnailUrl) || favorites[0];
    adaptiveCards.push({
      kind: "fav-radio",
      id: "fav-radio",
      title: "Mix de tus Favoritos",
      subtitle: `${favorites.length} canciones que te gustan`,
      thumbnailUrl: latestWithThumb?.thumbnailUrl || "",
      loading: false,
    });
  }

  const followedNamesAbove = new Set(
    followedArtists.map((a) => String(a?.name || "").trim().toLowerCase()).filter(Boolean)
  );
  const visibleRecommendedSlice = recommendedArtists.slice(
    state.homeRecArtistsPage * pageSize,
    state.homeRecArtistsPage * pageSize + pageSize
  );
  const visibleRecNamesAbove = new Set(
    visibleRecommendedSlice.map((a) => String(a?.name || a?.query || "").trim().toLowerCase()).filter(Boolean)
  );

  const adaptiveArtistPool = [];
  const seenMixArtists = new Set();
  const pushMixCandidate = (rawName, reason, fallbackThumb = "") => {
    const clean = extractPrimaryArtist(rawName) || (isRealArtistName(rawName) ? String(rawName).trim() : "");
    if (!clean || isArtistDismissed(clean)) return;
    const key = clean.toLowerCase();
    if (seenMixArtists.has(key) || followedNamesAbove.has(key) || visibleRecNamesAbove.has(key)) return;
    seenMixArtists.add(key);
    const spot = state.artistSpotlights.get(key);
    adaptiveArtistPool.push({
      name: spot?.name || clean,
      query: clean,
      reason,
      thumbnailUrl: spot?.thumbnailUrl || fallbackThumb || "",
    });
  };

  for (const fav of favorites) {
    pushMixCandidate(fav?.artist, "Basado en tus Me gusta", fav?.thumbnailUrl || "");
  }
  for (const fol of followedArtists) {
    pushMixCandidate(fol?.name, `Porque sigues a ${fol.name}`, fol?.thumbnailUrl || "");
  }
  for (const recArt of state.recentArtists || []) {
    pushMixCandidate(recArt, "Basado en tus escuchas recientes", "");
  }

  for (const mix of seededShuffle(adaptiveArtistPool, seed + 5).slice(0, 2)) {
    adaptiveCards.push({
      kind: "artist-mix",
      id: `mix-${mix.query.toLowerCase()}`,
      title: `Mix de ${mix.name}`,
      subtitle: mix.reason,
      thumbnailUrl: mix.thumbnailUrl,
      artistQuery: mix.query,
      loading: state.loadingArtistName && state.loadingArtistName.toLowerCase() === mix.query.toLowerCase(),
    });
  }

  const curatedRecs = seededShuffle(
    (state.recommendations || []).map((rec) => ({
      kind: "rec",
      id: rec.id,
      title: rec.title,
      subtitle: rec.subtitle,
      thumbnailUrl: rec.thumbnailUrl || "",
      loading: state.loadingRecommendationId === rec.id,
      rec,
    })),
    seed + 17
  );

  const discoverItems = [...adaptiveCards, ...curatedRecs].filter((item) => !isCardDismissed(item.id));
  const discoverCardsHtml = discoverItems
    .map((item, idx) => {
      const thumbUrl = item.thumbnailUrl ? buildThumbUrl(item.thumbnailUrl) : "";
      let mediaHtml = "";
      let boxState = "is-skeleton";
      if (thumbUrl) {
        mediaHtml = `<img loading="lazy" decoding="async" data-lazy-cover="1" data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.title)}" />`;
      } else if (state.homeRecsFetched || item.kind !== "rec") {
        boxState = "is-fallback is-loaded";
        mediaHtml = `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`;
      }
      return `
        <div
          class="discover-card ${item.loading ? "is-loading" : ""}"
          role="button"
          tabindex="0"
          data-discover-idx="${idx}"
        >
          <button
            class="card-dismiss-btn"
            type="button"
            data-dismiss-card="${escapeHtml(item.id)}"
            aria-label="Ocultar ${escapeHtml(item.title)}"
          >&times;</button>
          <div class="discover-cover-wrap">
            <div class="discover-cover remote-img-box ${boxState}">
              ${mediaHtml}
            </div>
            <span class="rec-play-pill" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
          </div>
          <div class="discover-meta">
            <div class="discover-title">${escapeHtml(item.title)}</div>
            <div class="discover-sub">${escapeHtml(item.subtitle)}</div>
          </div>
        </div>
      `;
    })
    .join("");

  const isUmbra = usesEditorialViews();
  if (isUmbra) {
    ensureCachedUmbraHeroWinner();
  }
  const sectionOrder = seed % 3;
  const middleSections =
    sectionOrder === 0
      ? [followedSection, releasesSection, recommendedSection]
      : sectionOrder === 1
        ? [releasesSection, followedSection, recommendedSection]
        : [recommendedSection, followedSection, releasesSection];

  const umbraHeroHtml = isUmbra
    ? `<div id="umbra-hero-slot" class="umbra-hero-slot">${buildUmbraHeroHtml()}</div>`
    : "";
  const umbraQuickItems = isUmbra ? buildUmbraQuickItems(favorites, followedArtists) : [];

  if (isUmbra) {
    umbraReleasesCols = computeUmbraReleasesCols(container.querySelector("#umbra-releases-slot") || container);
    const visibleQuickItems = umbraQuickItems.slice(0, 6);
    const umbraQuickInnerHtml = visibleQuickItems.length > 0 ? `
      <section class="home-section umbra-quick-section" style="--umbra-quick-cols:${visibleQuickItems.length};">
        <div class="home-row-head">
          <div class="home-section-label">RECIENTES</div>
        </div>
        <div class="home-quick-grid">
          ${visibleQuickItems.map((q, idx) => {
            const initials = q.initials || getArtistInitials(q.title);
            const hasCover = Boolean(q.coverUrl);
            const boxClass = hasCover
              ? (q.isData ? "" : "remote-img-box is-skeleton")
              : "is-monogram is-loaded";
            const imgHtml = hasCover
              ? (q.isData
                  ? `<img decoding="async" width="44" height="44" src="${escapeHtml(q.coverUrl)}" data-fallback-initials="${escapeHtml(initials)}" alt="${escapeHtml(q.title)}" />`
                  : `<img decoding="async" width="44" height="44" data-remote-img="1" data-src="${escapeHtml(q.coverUrl)}" data-fallback-initials="${escapeHtml(initials)}" alt="${escapeHtml(q.title)}" />`)
              : `<span class="umbra-quick-monogram" aria-hidden="true">${escapeHtml(initials)}</span>`;
            return `
              <button class="home-quick-card" type="button" data-quick-idx="${idx}">
                <span class="home-quick-cover ${boxClass}">${imgHtml}</span>
                <span class="home-quick-meta">
                  <span class="home-quick-title">${escapeHtml(q.title)}</span>
                  <span class="home-quick-sub">${escapeHtml(q.subtitle)}</span>
                </span>
              </button>
            `;
          }).join("")}
        </div>
      </section>
    ` : "";

    const umbraShelfItems = getUmbraShelfReleases(releases);
    const upperArtistsSet = new Set();
    if (umbraHeroWinner?.artist) {
      upperArtistsSet.add(normalizeArtistMatchKey(umbraHeroWinner.artist));
    }
    for (const sRel of umbraShelfItems) {
      if (sRel?.artistName) upperArtistsSet.add(normalizeArtistMatchKey(sRel.artistName));
    }

    const umbraArtistPageSize = Math.max(4, Math.min(6, Math.floor(pageSize * 0.72) || 5));
    const umbraFollowedTotalPages = Math.max(1, Math.ceil(followedArtists.length / umbraArtistPageSize));
    const safeUmbraFollowedPage = Math.max(0, Math.min(state.homeFollowedPage, umbraFollowedTotalPages - 1));
    const umbraFollowedSection = renderPaginatedArtistSection({
      title: "SIGUIENDO",
      indexPrefix: "03 //",
      artists: followedArtists,
      page: safeUmbraFollowedPage,
      pagerKey: "followed",
      pageSize: umbraArtistPageSize,
    });

    const dedupRecPool = recommendedArtists.filter(
      (a) => !upperArtistsSet.has(normalizeArtistMatchKey(a?.name || a?.query))
    );
    const umbraRecArtists = dedupRecPool.length >= umbraArtistPageSize ? dedupRecPool : recommendedArtists;
    const umbraRecTotalPages = Math.max(1, Math.ceil(umbraRecArtists.length / umbraArtistPageSize));
    const safeUmbraRecPage = Math.max(0, Math.min(state.homeRecArtistsPage, umbraRecTotalPages - 1));
    const umbraRecommendedSection = renderPaginatedArtistSection({
      title: "PARA TI",
      indexPrefix: "04 //",
      artists: umbraRecArtists,
      page: safeUmbraRecPage,
      pagerKey: "recommended",
      pageSize: umbraArtistPageSize,
      allowDismiss: true,
    });

    const existingUmbraStream = container.querySelector('.umbra-home-stream[data-umbra-mounted="1"]');
    const currentTimeSlot = getUmbraTimeSlot();
    const shouldRebuildDiscover =
      !existingUmbraStream ||
      !umbraDiscoverMountSnapshot ||
      umbraDiscoverSnapshotTimeSlot !== currentTimeSlot;
    const umbraDiscoverItems = shouldRebuildDiscover
      ? buildUmbraDiscoverItems({
          favorites,
          followedArtists,
          recommendedArtists,
          upperArtistsSet,
          seed,
          timeSlot: currentTimeSlot,
        })
      : hydrateUmbraDiscoverSnapshot(umbraDiscoverMountSnapshot, favorites);
    if (shouldRebuildDiscover) {
      umbraDiscoverMountSnapshot = umbraDiscoverItems;
      umbraDiscoverSnapshotTimeSlot = currentTimeSlot;
    }
    const umbraDiscoverStripHtml = umbraDiscoverItems
      .map((item, idx) => {
        const thumbUrl = item.thumbnailUrl ? buildThumbUrl(item.thumbnailUrl) : "";
        let mediaHtml = "";
        let boxState = "is-skeleton";
        if (thumbUrl) {
          mediaHtml = `<img loading="lazy" decoding="async" data-lazy-cover="1" data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.title)}" />`;
        } else if (state.homeRecsFetched || item.kind !== "rec") {
          boxState = "is-fallback is-loaded";
          mediaHtml = `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`;
        }
        return `
          <div
            class="discover-card ${item.loading ? "is-loading" : ""}"
            role="button"
            tabindex="0"
            data-discover-idx="${idx}"
          >
            <button
              class="card-dismiss-btn"
              type="button"
              data-dismiss-card="${escapeHtml(item.id)}"
              aria-label="Ocultar ${escapeHtml(item.title)}"
            >&times;</button>
            <div class="discover-cover-wrap">
              <div class="discover-cover remote-img-box ${boxState}">
                ${mediaHtml}
              </div>
            </div>
            <div class="discover-meta">
              <div class="discover-title">${escapeHtml(item.title)}</div>
              <div class="discover-sub">${escapeHtml(item.subtitle)}</div>
            </div>
          </div>
        `;
      })
      .join("");

    const quickRenderKey = visibleQuickItems.map((q) => `${q.kind}:${q.title}:${q.subtitle}:${q.coverUrl || ""}`).join(";");
    const relRenderKey = getUmbraReleasesRenderKey(umbraShelfItems);
    const umbraLocalRankData = getUmbraLocalRankItems();
    const rankRenderKey = getUmbraRankRenderKey(umbraLocalRankData);
    const followedKey = `${safeUmbraFollowedPage}:${umbraArtistPageSize}:${state.homeArtistsFetched ? 1 : 0}:${followedArtists.map((a) => `${a.name}:${a.thumbnailUrl || ""}`).join(",")}`;
    const recKey = `${safeUmbraRecPage}:${umbraArtistPageSize}:${state.homeArtistsFetched ? 1 : 0}:${umbraRecArtists.slice(safeUmbraRecPage * umbraArtistPageSize, (safeUmbraRecPage + 1) * umbraArtistPageSize).map((a) => `${a.name}:${a.thumbnailUrl || ""}`).join(",")}`;
    const discoverKey = `${state.homeRecsFetched ? 1 : 0}:${umbraDiscoverItems.map((d) => `${d.id}:${d.thumbnailUrl || ""}:${d.loading ? 1 : 0}`).join(",")}`;

    const umbraDiscoverInnerHtml = `
      <section class="home-section umbra-discover-section">
        <div class="home-row-head">
          <div class="home-section-label umbra-indexed-label"><span class="umbra-section-index">05 //</span><span>SELECCIÓN</span></div>
          <button class="umbra-row-action" type="button" data-umbra-view-all="remote">Ver todo</button>
        </div>
        <div class="umbra-discover-strip">
          ${umbraDiscoverStripHtml}
        </div>
      </section>
    `;

    const bindQuickCards = (root) => {
      root?.querySelectorAll(".home-quick-card").forEach((card) => {
        card.addEventListener("click", () => {
          const q = umbraQuickItems[Number(card.dataset.quickIdx)];
          if (!q) return;
          if (q.kind === "playlist") {
            if (q.tracks && q.tracks.length > 0) actions.playPlaylist(q.pl, q.tracks, 0);
            else actions.openPlaylist(q.pl.id);
          } else if (q.kind === "fav-radio") {
            const shuffled = [...favorites].sort(() => Math.random() - 0.5);
            if (shuffled.length > 0) actions.playList(shuffled, 0, "Mix de tus Favoritos");
          } else if (q.kind === "artist") {
            actions.playArtist(q.artistQuery);
          }
        });
      });
    };

    const updateArtistSlotOnly = (key) => {
      const isFollowed = key === "followed";
      const slotId = isFollowed ? "umbra-followed-slot" : "umbra-recommended-slot";
      const slotEl = container.querySelector(`#${slotId}`);
      if (!slotEl) return;

      const list = isFollowed ? followedArtists : umbraRecArtists;
      const totalPages = Math.max(1, Math.ceil(list.length / umbraArtistPageSize));
      const nextPage = Math.max(0, Math.min(isFollowed ? state.homeFollowedPage : state.homeRecArtistsPage, totalPages - 1));
      if (isFollowed) {
        state.homeFollowedPage = nextPage;
      } else {
        state.homeRecArtistsPage = nextPage;
        const nextSlice = list.slice(nextPage * umbraArtistPageSize, (nextPage + 1) * umbraArtistPageSize);
        if (nextSlice.some((a) => !a?.thumbnailUrl)) {
          actions.loadHomeArtists();
        }
      }

      const sectionHtml = renderPaginatedArtistSection({
        title: isFollowed ? "SIGUIENDO" : "PARA TI",
        indexPrefix: isFollowed ? "03 //" : "04 //",
        artists: list,
        page: nextPage,
        pagerKey: key,
        pageSize: umbraArtistPageSize,
        allowDismiss: !isFollowed,
      });
      const sliceKey = list
        .slice(nextPage * umbraArtistPageSize, (nextPage + 1) * umbraArtistPageSize)
        .map((a) => `${a.name}:${a.thumbnailUrl || ""}`)
        .join(",");
      slotEl.dataset.umbraRenderKey = `${nextPage}:${umbraArtistPageSize}:${state.homeArtistsFetched ? 1 : 0}:${sliceKey}`;
      slotEl.innerHTML = sectionHtml;
      bindRemoteImages(slotEl);
      wireUmbraAvatarFallbacks(slotEl);
      bindArtistSection(slotEl);
    };

    const bindArtistSection = (root) => {
      if (!root) return;
      root.querySelectorAll(".pager-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const key = btn.dataset.pager;
          const dir = Number(btn.dataset.dir || 0);
          if (key === "followed") {
            state.homeFollowedPage = Math.max(0, Math.min(umbraFollowedTotalPages - 1, state.homeFollowedPage + dir));
            updateArtistSlotOnly("followed");
          } else if (key === "recommended") {
            state.homeRecArtistsPage = Math.max(0, Math.min(umbraRecTotalPages - 1, state.homeRecArtistsPage + dir));
            updateArtistSlotOnly("recommended");
          }
        });
      });
      root.querySelectorAll(".artist-play-badge").forEach((playBtn) => {
        playBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const name = playBtn.dataset.playArtist;
          if (name) actions.playArtist(name);
        });
      });
      root.querySelectorAll("[data-dismiss-artist]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const name = btn.dataset.dismissArtist;
          if (name) actions.dismissArtist(name);
        });
      });
      root.querySelectorAll(".artist-card").forEach((card) => {
        const open = () => {
          const name = card.dataset.artistName;
          const browseId = card.dataset.artistId || "";
          const thumbnailUrl = card.dataset.artistThumb || "";
          if (name) actions.openArtistProfile({ name, browseId, thumbnailUrl });
        };
        card.addEventListener("click", (ev) => {
          if (ev.target.closest(".artist-play-badge, .card-dismiss-btn")) return;
          open();
        });
        card.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            open();
          }
        });
      });
    };

    const bindDiscoverSection = (root) => {
      if (!root) return;
      root.querySelectorAll("[data-umbra-view-all]").forEach((btn) => {
        btn.addEventListener("click", () => {
          actions.navigate(btn.dataset.umbraViewAll || "remote");
        });
      });
      root.querySelectorAll("[data-dismiss-card]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const id = btn.dataset.dismissCard;
          if (id) actions.dismissCard(id);
        });
      });
      root.querySelectorAll(".discover-card:not(.release-card)").forEach((card) => {
        const activate = () => {
          const item = umbraDiscoverItems[Number(card.dataset.discoverIdx)];
          if (!item) return;
          if (item.kind === "fav-radio") {
            const shuffled = [...favorites].sort(() => Math.random() - 0.5);
            if (shuffled.length > 0) actions.playList(shuffled, 0, "Mix de tus Favoritos");
          } else if (item.kind === "artist-mix") {
            actions.playArtist(item.artistQuery);
          } else {
            actions.playRecommendation(item.rec);
          }
        };
        card.addEventListener("click", (ev) => {
          if (ev.target.closest(".card-dismiss-btn")) return;
          activate();
        });
        card.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            activate();
          }
        });
      });
    };

    if (existingUmbraStream) {
      lastUmbraMount = { container, actions };
      const heroSecBtn = existingUmbraStream.querySelector("#umbra-hero-secondary");
      if (heroSecBtn && umbraHeroWinner) {
        const isSaved = isArtistFollowed({
          name: umbraHeroWinner.artist,
          browseId: umbraHeroWinner.artistBrowseId,
        });
        heroSecBtn.classList.toggle("is-saved", isSaved);
        heroSecBtn.setAttribute("aria-pressed", isSaved ? "true" : "false");
        const label = heroSecBtn.querySelector("span");
        if (label) label.textContent = isSaved ? "Guardado" : "Guardar";
        const svg = heroSecBtn.querySelector("svg");
        if (svg) svg.setAttribute("fill", isSaved ? "currentColor" : "none");
      }
      syncUmbraRefreshButtonUi(existingUmbraStream);

      const patchSlot = (id, key, html, wireFn) => {
        const el = existingUmbraStream.querySelector(`#${id}`);
        if (!el || el.dataset.umbraRenderKey === key) return;
        el.dataset.umbraRenderKey = key;
        el.innerHTML = html;
        bindRemoteImages(el);
        wireUmbraAvatarFallbacks(el);
        wireFn(el);
      };

      patchSlot("umbra-quick-slot", quickRenderKey, umbraQuickInnerHtml, bindQuickCards);
      patchSlot("umbra-releases-slot", relRenderKey, buildUmbraReleasesHtml(umbraShelfItems), (el) => wireUmbraReleasesEvents(el, umbraShelfItems, actions));
      patchSlot("umbra-rank-slot", rankRenderKey, buildUmbraLocalRankHtml(umbraLocalRankData), (el) => wireUmbraLocalRankEvents(el, umbraLocalRankData, actions));
      patchSlot("umbra-followed-slot", followedKey, umbraFollowedSection, bindArtistSection);
      patchSlot("umbra-recommended-slot", recKey, umbraRecommendedSection, bindArtistSection);
      patchSlot("umbra-discover-slot", discoverKey, umbraDiscoverInnerHtml, bindDiscoverSection);
      updateUmbraPulseCardDom(existingUmbraStream.querySelector("#umbra-pulse-slot"), actions, false);

      const nowMs = Date.now();
      const engineReady = umbraEngineReady || Boolean(state.appInfo?.engine?.ready);
      const hasFreshCache =
        isUmbraHeroCacheFresh(umbraHeroWinner, nowMs) &&
        isUmbraRankedCacheFresh(umbraRankedCacheMeta, nowMs);
      const cooldownElapsed = nowMs >= umbraLongCooldownUntil;
      if (engineReady && !hasFreshCache && cooldownElapsed && !isRefreshingHero && !umbraHeroInFlight && !umbraRetryTimer && !state.offlineMode) {
        queueMicrotask(() => {
          if (!usesEditorialViews() || state.activeView !== "home") return;
          resolveTopReleaseHero({ forceRefresh: false });
        });
      } else if (hasFreshCache && umbraHeroContenders.length > 1) {
        scheduleNextUmbraHeroPreload();
        resetUmbraAutoRotate();
      }
      if (umbraShelfItems.length > 0) {
        scheduleUmbraReleasesPrefetch();
      }
      return;
    }

    container.innerHTML = `
      <div class="home-stream umbra-home-stream" data-umbra-mounted="1">
        ${umbraHeroHtml}
        <div id="umbra-quick-slot" class="umbra-quick-slot-wrap" data-umbra-render-key="${escapeHtml(quickRenderKey)}">${umbraQuickInnerHtml}</div>
        <div id="umbra-releases-slot" class="umbra-releases-slot" data-umbra-render-key="${escapeHtml(relRenderKey)}">${buildUmbraReleasesHtml(umbraShelfItems)}</div>
        <div id="umbra-rank-slot" class="umbra-rank-slot" data-umbra-render-key="${escapeHtml(rankRenderKey)}">${buildUmbraLocalRankHtml(umbraLocalRankData)}</div>
        <div class="umbra-lower-grid">
          <div class="umbra-lower-main">
            <div id="umbra-followed-slot" data-umbra-render-key="${escapeHtml(followedKey)}">${umbraFollowedSection}</div>
            <div id="umbra-recommended-slot" data-umbra-render-key="${escapeHtml(recKey)}">${umbraRecommendedSection}</div>
            <div id="umbra-discover-slot" data-umbra-render-key="${escapeHtml(discoverKey)}">${umbraDiscoverInnerHtml}</div>
          </div>
          <div id="umbra-pulse-slot" class="umbra-lower-aside">${buildUmbraPulseCardHtml()}</div>
        </div>
      </div>
    `;

    bindRemoteImages(container);
    lastUmbraMount = { container, actions };
    wireUmbraAvatarFallbacks(container);
    wireUmbraHeroEvents(container.querySelector("#umbra-hero-slot"), actions);
    bindQuickCards(container.querySelector("#umbra-quick-slot"));
    wireUmbraReleasesEvents(container.querySelector("#umbra-releases-slot"), umbraShelfItems, actions);
    wireUmbraLocalRankEvents(container.querySelector("#umbra-rank-slot"), umbraLocalRankData, actions);
    bindArtistSection(container.querySelector("#umbra-followed-slot"));
    bindArtistSection(container.querySelector("#umbra-recommended-slot"));
    bindDiscoverSection(container.querySelector("#umbra-discover-slot"));
    wireUmbraPulseEvents(container.querySelector("#umbra-pulse-slot"), actions);

    const nowMs = Date.now();
    const engineReady = umbraEngineReady || Boolean(state.appInfo?.engine?.ready);
    const hasFreshCache =
      isUmbraHeroCacheFresh(umbraHeroWinner, nowMs) &&
      isUmbraRankedCacheFresh(umbraRankedCacheMeta, nowMs);
    const cooldownElapsed = nowMs >= umbraLongCooldownUntil;
    if (engineReady && !hasFreshCache && cooldownElapsed && !isRefreshingHero && !umbraHeroInFlight && !umbraRetryTimer && !state.offlineMode) {
      queueMicrotask(() => {
        if (!usesEditorialViews() || state.activeView !== "home") return;
        resolveTopReleaseHero({ forceRefresh: false });
      });
    } else if (hasFreshCache && umbraHeroContenders.length > 1) {
      scheduleNextUmbraHeroPreload();
      resetUmbraAutoRotate();
    }
    if (umbraShelfItems.length > 0) {
      scheduleUmbraReleasesPrefetch();
    }
    return;
  } else {
    container.innerHTML = `
      <div class="home-stream" data-home-theme="${isClassicShelfTheme() ? "classic" : "aether"}">
        <header class="home-welcome-row">
          <div class="home-welcome">
            <h1 class="home-greeting">${getTimeGreeting()}</h1>
            <p class="home-welcome-sub">${escapeHtml(getRotatingSubtitle(seed))}</p>
          </div>
          <button id="home-shuffle-btn" class="home-refresh-btn" type="button" title="Renovar secciones y sugerencias">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
            <span>Renovar vista</span>
          </button>
        </header>

        ${quickSection}
        ${middleSections.join("")}

        <section class="home-section">
          <div class="home-row-head">
            <div class="home-section-label">Géneros y recomendaciones</div>
          </div>
          <div class="home-discover-grid">
            ${discoverCardsHtml}
          </div>
        </section>
      </div>
    `;
  }

  bindRemoteImages(container);

  if (isClassicShelfTheme()) {
    const homeStream = container.querySelector(".home-stream");
    if (homeStream) {
      applyClassicHomeBalance(homeStream);
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => {
          if (!homeStream.isConnected) {
            ro.disconnect();
            if (activeHomeResizeObserver === ro) activeHomeResizeObserver = null;
            return;
          }
          applyClassicHomeBalance(homeStream);
        });
        ro.observe(homeStream);
        activeHomeResizeObserver = ro;
      }
    }
  }

  stopUmbraAutoRotate();
  stopUmbraPulseSubscription();
  umbraDiscoverMountSnapshot = null;
  umbraDiscoverSnapshotTimeSlot = "";
  lastUmbraMount = null;

  container.querySelector("#home-shuffle-btn")?.addEventListener("click", () => {
    actions.refreshHomeMix?.();
  });

  if (!isUmbra) {
    container.querySelectorAll("[data-umbra-view-all]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.umbraViewAll || "remote";
        actions.navigate(target);
      });
    });
  } else {
    container.querySelectorAll(".umbra-discover-section [data-umbra-view-all]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.umbraViewAll || "remote";
        actions.navigate(target);
      });
    });
  }

  container.querySelectorAll(".home-quick-card").forEach((card) => {
    card.addEventListener("click", () => {
      const activeQuickItems = isUmbra ? umbraQuickItems : quickItems;
      const q = activeQuickItems[Number(card.dataset.quickIdx)];
      if (!q) return;
      if (q.kind === "playlist") {
        if (q.tracks && q.tracks.length > 0) {
          actions.playPlaylist(q.pl, q.tracks, 0);
        } else {
          actions.openPlaylist(q.pl.id);
        }
      } else if (q.kind === "fav-radio") {
        const shuffled = [...favorites].sort(() => Math.random() - 0.5);
        if (shuffled.length > 0) actions.playList(shuffled, 0, "Mix de tus Favoritos");
      } else if (q.kind === "artist") {
        actions.playArtist(q.artistQuery);
      }
    });
  });

  if (!isUmbra) {
    container.querySelectorAll(".release-card").forEach((card) => {
      const activate = () => {
        const rel = releases[Number(card.dataset.releaseIdx)];
        if (rel) {
          actions.playAlbum(
            { browseId: rel.browseId, title: rel.title },
            { name: rel.artistName, browseId: rel.artistBrowseId }
          );
        }
      };
      card.addEventListener("click", activate);
      card.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          activate();
        }
      });
    });
  }

  container.querySelectorAll(".pager-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.pager;
      const dir = Number(btn.dataset.dir || 0);
      if (key === "followed") {
        state.homeFollowedPage = Math.max(0, Math.min(followedTotalPages - 1, state.homeFollowedPage + dir));
        renderHomeView(container, actions);
      } else if (key === "recommended") {
        state.homeRecArtistsPage = Math.max(0, Math.min(recTotalPages - 1, state.homeRecArtistsPage + dir));
        actions.loadHomeArtists();
        renderHomeView(container, actions);
      }
    });
  });

  container.querySelectorAll(".artist-play-badge").forEach((playBtn) => {
    playBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const name = playBtn.dataset.playArtist;
      if (name) actions.playArtist(name);
    });
  });

  container.querySelectorAll("[data-dismiss-artist]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const name = btn.dataset.dismissArtist;
      if (name) actions.dismissArtist(name);
    });
  });

  container.querySelectorAll("[data-dismiss-card]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = btn.dataset.dismissCard;
      if (id) actions.dismissCard(id);
    });
  });

  container.querySelectorAll(".artist-card").forEach((card) => {
    const open = () => {
      const name = card.dataset.artistName;
      const browseId = card.dataset.artistId || "";
      const thumbnailUrl = card.dataset.artistThumb || "";
      if (name) actions.openArtistProfile({ name, browseId, thumbnailUrl });
    };
    card.addEventListener("click", (ev) => {
      if (ev.target.closest(".artist-play-badge, .card-dismiss-btn")) return;
      open();
    });
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        open();
      }
    });
  });

  container.querySelectorAll(".discover-card:not(.release-card)").forEach((card) => {
    const activate = () => {
      const item = discoverItems[Number(card.dataset.discoverIdx)];
      if (!item) return;
      if (item.kind === "fav-radio") {
        const shuffled = [...favorites].sort(() => Math.random() - 0.5);
        if (shuffled.length > 0) actions.playList(shuffled, 0, "Mix de tus Favoritos");
      } else if (item.kind === "artist-mix") {
        actions.playArtist(item.artistQuery);
      } else {
        actions.playRecommendation(item.rec);
      }
    };
    card.addEventListener("click", (ev) => {
      if (ev.target.closest(".card-dismiss-btn")) return;
      activate();
    });
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        activate();
      }
    });
  });
}
