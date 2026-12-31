// Local instant & typo-tolerant fuzzy matcher for global search typeahead.

const POPULAR_SEARCH_SEED = [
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
];

export function normalizeSearchText(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function levenshteinDistance(a, b, maxDist = 3) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let s = a;
  let t = b;
  let ls = la;
  let lt = lb;
  if (ls > lt) {
    s = b;
    t = a;
    ls = lb;
    lt = la;
  }

  let prev = new Array(ls + 1);
  for (let i = 0; i <= ls; i += 1) prev[i] = i;

  for (let j = 1; j <= lt; j += 1) {
    const curr = new Array(ls + 1);
    curr[0] = j;
    let rowMin = j;
    const tj = t.charCodeAt(j - 1);
    for (let i = 1; i <= ls; i += 1) {
      const cost = s.charCodeAt(i - 1) === tj ? 0 : 1;
      const val = Math.min(prev[i] + 1, curr[i - 1] + 1, prev[i - 1] + cost);
      curr[i] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[ls];
}

function isOrderedSubsequence(needle, haystack) {
  if (!needle || needle.length > haystack.length) return false;
  let idx = 0;
  for (let i = 0; i < haystack.length && idx < needle.length; i += 1) {
    if (haystack.charCodeAt(i) === needle.charCodeAt(idx)) {
      idx += 1;
    }
  }
  return idx === needle.length;
}

export function fuzzyScoreCandidate(query, candidate) {
  const qn = normalizeSearchText(query);
  const cn = normalizeSearchText(candidate);
  if (!qn || !cn) return 0;

  if (cn === qn) return 110;
  if (cn.startsWith(qn)) return 100;

  const words = cn.split(" ");
  if (words.some((w) => w.startsWith(qn))) return 88;
  if (cn.includes(qn)) return 76;

  const qCompact = qn.replace(/\s+/g, "");
  const qLen = qCompact.length;
  if (qLen < 3) return 0;

  const maxDist = qLen <= 5 ? 1 : 2;
  let best = 0;

  for (const w of words) {
    if (!w) continue;
    const dFull = levenshteinDistance(qCompact, w, maxDist);
    if (dFull <= maxDist) {
      const score = 72 - dFull * 10;
      if (score > best) best = score;
    }
    if (w.length > qLen) {
      const dPref = levenshteinDistance(qCompact, w.slice(0, qLen), maxDist);
      if (dPref <= maxDist) {
        const score = 68 - dPref * 10;
        if (score > best) best = score;
      }
    }
  }

  if (best > 0) return best;

  const cCompact = cn.replace(/\s+/g, "");
  if (qCompact[0] === cCompact[0] && isOrderedSubsequence(qCompact, cCompact)) {
    return 52;
  }

  return 0;
}

function addCandidate(poolMap, rawValue, boost = 0) {
  const text = String(rawValue || "").trim();
  if (!text || text.length > 80) return;
  const key = normalizeSearchText(text);
  if (!key) return;
  const prev = poolMap.get(key);
  if (!prev || boost > prev.boost) {
    poolMap.set(key, { text, boost });
  }
}

export function collectLocalFuzzyMatches(query, sources = {}, options = {}) {
  const maxRecents = options.maxRecents ?? 6;
  const maxSuggestions = options.maxSuggestions ?? 6;
  const qn = normalizeSearchText(query);

  const history = Array.isArray(sources.history) ? sources.history : [];
  if (!qn) {
    return {
      recents: history.slice(0, 10),
      fuzzySuggestions: [],
    };
  }

  // Recents: exact/substring or fuzzy match against search history
  const scoredRecents = [];
  for (let i = 0; i < history.length; i += 1) {
    const item = String(history[i] || "").trim();
    if (!item) continue;
    const s = fuzzyScoreCandidate(qn, item);
    if (s > 0) {
      scoredRecents.push({ text: item, score: s, order: i });
    }
  }
  scoredRecents.sort((a, b) => b.score - a.score || a.order - b.order);
  const recents = scoredRecents.slice(0, maxRecents).map((r) => r.text);
  const recentKeys = new Set(recents.map((x) => normalizeSearchText(x)));

  // Candidate pool with subtle priority boosts for user's library/followed artists
  const pool = new Map();

  for (const a of Array.isArray(sources.followedArtists) ? sources.followedArtists : []) {
    addCandidate(pool, a?.name, 14);
  }
  for (const name of Array.isArray(sources.recentArtists) ? sources.recentArtists : []) {
    addCandidate(pool, name, 12);
  }
  if (sources.artistSpotlights instanceof Map) {
    for (const meta of sources.artistSpotlights.values()) {
      addCandidate(pool, meta?.name, 10);
    }
  }
  for (const pl of Array.isArray(sources.playlists) ? sources.playlists : []) {
    addCandidate(pool, pl?.name || pl?.title, 9);
  }
  for (const t of Array.isArray(sources.favorites) ? sources.favorites : []) {
    addCandidate(pool, t?.artist, 8);
    addCandidate(pool, t?.title, 5);
  }
  for (const t of Array.isArray(sources.tracks) ? sources.tracks : []) {
    addCandidate(pool, t?.artist, 7);
    addCandidate(pool, t?.title, 4);
  }
  for (const name of Array.isArray(sources.seedArtists) ? sources.seedArtists : []) {
    addCandidate(pool, name, 3);
  }
  for (const name of POPULAR_SEARCH_SEED) {
    addCandidate(pool, name, 2);
  }

  const scored = [];
  for (const [key, entry] of pool.entries()) {
    if (recentKeys.has(key)) continue;
    const baseScore = fuzzyScoreCandidate(qn, entry.text);
    if (baseScore <= 0) continue;
    // Do not let low-confidence fuzzy boost override exact prefix matches
    scored.push({
      text: entry.text,
      score: baseScore + entry.boost * 0.25,
      baseScore,
    });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.baseScore - a.baseScore ||
      a.text.length - b.text.length ||
      a.text.localeCompare(b.text)
  );

  return {
    recents,
    fuzzySuggestions: scored.slice(0, maxSuggestions).map((x) => x.text),
  };
}
