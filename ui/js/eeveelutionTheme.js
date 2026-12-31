/**
 * Dynamic Eeveelution selector for Aether's 5 dynamic glassmorphism presets.
 * Maps dominant cover-art color (perceptual RGB redmean + circular HSL,
 * with luminance/saturation rules for blacks, whites, grays, and pastels)
 * to sleeping transparent sprites inside `.player-right`.
 *
 * Umbra (`umbra`) keeps its fixed Umbreon slot (`#umbra-player-sleep-slot`).
 * Clásico (`classic-shelf`) keeps its walnut console player without sprites.
 */

import { AETHER_SUBTHEMES, normalizeAetherThemeId } from "./aetherSubthemes.js";

export const EEVEELUTION_COLOR_TABLE = Object.freeze({
  umbreon: Object.freeze({
    id: "umbreon",
    label: "Umbreon",
    asset: "/assets/eeveelutions/umbreon/sleep.gif",
    available: true,
    rgb: Object.freeze([22, 24, 32]),
    hsl: Object.freeze([228, 0.18, 0.11]),
    role: "dark",
  }),
  sylveon: Object.freeze({
    id: "sylveon",
    label: "Sylveon",
    asset: "/assets/eeveelutions/sylveon/sleep.webp",
    available: true,
    rgb: Object.freeze([242, 224, 232]),
    hsl: Object.freeze([333, 0.42, 0.91]),
    role: "light-pastel",
  }),
  espeon: Object.freeze({
    id: "espeon",
    label: "Espeon",
    asset: "/assets/eeveelutions/espeon/sleep.webp",
    available: true,
    rgb: Object.freeze([182, 134, 218]),
    hsl: Object.freeze([274, 0.54, 0.69]),
    role: "chromatic",
  }),
  flareon: Object.freeze({
    id: "flareon",
    label: "Flareon",
    asset: "/assets/eeveelutions/flareon/sleep.webp",
    available: true,
    rgb: Object.freeze([232, 92, 46]),
    hsl: Object.freeze([15, 0.80, 0.55]),
    role: "chromatic",
  }),
  jolteon: Object.freeze({
    id: "jolteon",
    label: "Jolteon",
    asset: "/assets/eeveelutions/jolteon/sleep.webp",
    available: true,
    rgb: Object.freeze([244, 206, 58]),
    hsl: Object.freeze([48, 0.89, 0.59]),
    role: "chromatic",
  }),
  leafeon: Object.freeze({
    id: "leafeon",
    label: "Leafeon",
    asset: "/assets/eeveelutions/leafeon/sleep.webp",
    available: true,
    rgb: Object.freeze([82, 186, 108]),
    hsl: Object.freeze([135, 0.45, 0.53]),
    role: "chromatic",
  }),
  vaporeon: Object.freeze({
    id: "vaporeon",
    label: "Vaporeon",
    asset: "/assets/eeveelutions/vaporeon/sleep.webp",
    available: true,
    rgb: Object.freeze([64, 152, 224]),
    hsl: Object.freeze([207, 0.72, 0.56]),
    role: "chromatic",
  }),
  glaceon: Object.freeze({
    id: "glaceon",
    label: "Glaceon",
    asset: "/assets/eeveelutions/glaceon/sleep.webp",
    available: true,
    rgb: Object.freeze([136, 224, 236]),
    hsl: Object.freeze([187, 0.72, 0.73]),
    role: "ice-cyan",
  }),
  eevee: Object.freeze({
    id: "eevee",
    label: "Eevee",
    asset: "/assets/eeveelutions/eevee/sleep.webp",
    available: true,
    rgb: Object.freeze([214, 160, 110]),
    hsl: Object.freeze([29, 0.56, 0.64]),
    role: "warm-neutral",
  }),
});

export const MISSING_EEVEELUTION_ASSETS = Object.freeze(
  Object.values(EEVEELUTION_COLOR_TABLE)
    .filter((entry) => !entry.available)
    .map((entry) => entry.id)
);

const PRESET_EEVEELUTION_MAP = Object.freeze(
  Object.fromEntries(
    AETHER_SUBTHEMES.flatMap((sub) => [
      [sub.id, sub.pokemon],
      ...(sub.legacyIds || []).map((oldId) => [oldId, sub.pokemon]),
    ])
  )
);

const MAX_TRACK_CACHE_SIZE = 200;
const trackSelectionCache = new Map();
let lastResolvedId = "";
let lastAlbumKey = "";
let swapSeq = 0;
let swapTimer = null;

function resolveEntry(matchedId) {
  const entry = EEVEELUTION_COLOR_TABLE[matchedId] || EEVEELUTION_COLOR_TABLE.espeon;
  const fallbackUsed = !entry.available;
  const resolvedEntry = fallbackUsed
    ? (EEVEELUTION_COLOR_TABLE[entry.fallbackId] || EEVEELUTION_COLOR_TABLE.espeon)
    : entry;
  return {
    matchedId: entry.id,
    resolvedId: resolvedEntry.id,
    label: resolvedEntry.label,
    asset: resolvedEntry.asset,
    fallbackUsed,
  };
}

function circularHueDelta(h1, h2) {
  const diff = Math.abs((((h1 - h2) % 360) + 360) % 360);
  return Math.min(diff, 360 - diff) / 180; // [0..1]
}

function redmeanRgbDistance(rgbA, rgbB) {
  const rMean = (rgbA[0] + rgbB[0]) / 2;
  const dr = rgbA[0] - rgbB[0];
  const dg = rgbA[1] - rgbB[1];
  const db = rgbA[2] - rgbB[2];
  const dist = Math.sqrt(
    (2 + rMean / 256) * dr * dr +
    4 * dg * dg +
    (2 + (255 - rMean) / 256) * db * db
  );
  return dist / 765; // ~[0..1]
}

function computeChromaticScore(rawRgb, rawHsl, entry) {
  const [h, s, l] = rawHsl;
  const [eh, es, el] = entry.hsl;

  const rgbDist = redmeanRgbDistance(rawRgb, entry.rgb);
  const hDist = circularHueDelta(h, eh);
  const sDist = Math.abs(s - es);
  const lDist = Math.abs(l - el);

  // Hue dominates chromatic matching; lightness separates ice-cyan (glaceon) from deeper blue (vaporeon)
  const hueWeight = 0.45 + 0.35 * Math.min(1, s * 1.4);
  let score = rgbDist * 0.42 + hDist * hueWeight + sDist * 0.14 + lDist * 0.22;

  // Bias corrections for intuitive Eeveelution perception
  if (entry.id === "umbreon") {
    // Only win via chromatic scoring if the color is actually very dark
    score += l > 0.22 ? 0.34 : 0;
  } else if (entry.id === "sylveon") {
    // Bright pinks/pastels favor Sylveon
    const isSoftPink = (h >= 305 || h <= 10) && l >= 0.62;
    if (isSoftPink) score -= 0.12;
    else if (l < 0.68) score += 0.26;
  } else if (entry.id === "glaceon") {
    // Light icy cyan / turquoise favors Glaceon (falls back cleanly to Vaporeon if unavailable)
    const isIceCyan = h >= 165 && h <= 202 && l >= 0.60;
    if (isIceCyan) score -= 0.11;
    else if (l < 0.56) score += 0.16;
  } else if (entry.id === "flareon") {
    // Warm reds and oranges (including crimson/deep red) favor Flareon
    const isWarmRedOrange = h <= 34 || h >= 336;
    if (isWarmRedOrange && l >= 0.18 && l <= 0.68 && s >= 0.28) score -= 0.08;
  } else if (entry.id === "jolteon") {
    // Crisp yellows/amber-golds favor Jolteon
    const isYellow = h > 34 && h <= 70 && s >= 0.32 && l >= 0.35;
    if (isYellow) score -= 0.09;
  } else if (entry.id === "leafeon") {
    // Greens/leaf tones favor Leafeon
    const isGreen = h >= 76 && h <= 162 && s >= 0.20;
    if (isGreen) score -= 0.08;
  } else if (entry.id === "espeon") {
    // Violets/purples/lavenders/magentas favor Espeon
    const isPurpleLavender = h >= 248 && h <= 316 && s >= 0.18 && l >= 0.22;
    if (isPurpleLavender) score -= 0.08;
  } else if (entry.id === "vaporeon") {
    // Classic blues & deeper cyans favor Vaporeon
    const isBlue = h >= 186 && h < 248 && s >= 0.22 && l >= 0.18;
    if (isBlue) score -= 0.07;
  }

  return score;
}

export function selectEeveelutionForPreset(themeId = "aether-violet") {
  const normalized = normalizeAetherThemeId(themeId);
  const id = PRESET_EEVEELUTION_MAP[normalized] || PRESET_EEVEELUTION_MAP[themeId] || "espeon";
  const resolved = resolveEntry(id);
  lastResolvedId = resolved.resolvedId;
  lastAlbumKey = "";
  return {
    ...resolved,
    reason: `preset:${themeId}`,
    score: 0,
  };
}

export function hslToRgb(h, s, l) {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(hn + 1 / 3) * 255),
    Math.round(hue2rgb(hn) * 255),
    Math.round(hue2rgb(hn - 1 / 3) * 255),
  ];
}

export function resetEeveelutionCache() {
  trackSelectionCache.clear();
  lastResolvedId = "";
  lastAlbumKey = "";
}

export function selectEeveelutionForCover(
  coverStats,
  { trackKey = "", albumKey = "", themeId = "aether-violet", bypassCache = false } = {}
) {
  if (!coverStats) {
    return selectEeveelutionForPreset(themeId);
  }

  const normTrackKey = String(trackKey || "").trim().toLowerCase();
  const normAlbumKey = String(albumKey || "").trim().toLowerCase();
  if (!bypassCache && normTrackKey && trackSelectionCache.has(normTrackKey)) {
    const cached = trackSelectionCache.get(normTrackKey);
    lastResolvedId = cached.resolvedId;
    lastAlbumKey = normAlbumKey || lastAlbumKey;
    return { ...cached, cached: true };
  }

  const avgLuma = Number.isFinite(coverStats.avgLuma) ? coverStats.avgLuma : 120;
  const darkRatio = Number.isFinite(coverStats.darkRatio) ? coverStats.darkRatio : 0;
  const lightRatio = Number.isFinite(coverStats.lightRatio) ? coverStats.lightRatio : 0;
  const avgSat = Number.isFinite(coverStats.avgSat) ? coverStats.avgSat : 0.35;
  const rawRgb = Array.isArray(coverStats.rawRgb) ? coverStats.rawRgb : [128, 128, 128];
  const rawHsl = Array.isArray(coverStats.rawHsl) ? coverStats.rawHsl : [0, 0, 0.5];
  const [, rawS, rawL] = rawHsl;

  let matchedId = "";
  let reason = "";
  let bestScore = 0;
  const scoreMap = {};

  // 1. Achromatic / luminance-first classification (blacks, whites, soft pastels, neutral grays)
  if ((darkRatio >= 0.72 && avgLuma < 56) || avgLuma < 36 || (rawL < 0.16 && avgSat < 0.30)) {
    matchedId = "umbreon";
    reason = "dark-cover";
  } else if (
    (lightRatio >= 0.60 && avgLuma > 186) ||
    (avgLuma > 176 && avgSat < 0.24) ||
    (rawL > 0.76 && rawS < 0.42)
  ) {
    matchedId = "sylveon";
    reason = "light-pastel-cover";
  } else if (avgSat < 0.13 && rawS < 0.18) {
    matchedId = avgLuma < 112 ? "umbreon" : "sylveon";
    reason = avgLuma < 112 ? "neutral-dark-gray" : "neutral-light-gray";
  } else {
    // 2. Perceptual distance scoring across all 8 Eeveelutions
    bestScore = Infinity;
    for (const entry of Object.values(EEVEELUTION_COLOR_TABLE)) {
      const s = computeChromaticScore(rawRgb, rawHsl, entry);
      scoreMap[entry.id] = Number(s.toFixed(4));
      if (s < bestScore) {
        bestScore = s;
        matchedId = entry.id;
      }
    }
    reason = "perceptual-distance";

    // 3. Hysteresis guard against oscillation within the same album or close borders
    if (lastResolvedId && scoreMap[lastResolvedId] !== undefined) {
      const prevScore = scoreMap[lastResolvedId];
      const sameAlbum = Boolean(normAlbumKey && lastAlbumKey && normAlbumKey === lastAlbumKey);
      const keepSameAlbum = sameAlbum && prevScore <= bestScore * 1.18;
      const keepCloseBorder = prevScore - bestScore < 0.045;
      if (keepSameAlbum || keepCloseBorder) {
        matchedId = lastResolvedId;
        reason = keepSameAlbum ? "hysteresis-album" : "hysteresis-border";
      }
    }
  }

  const resolved = resolveEntry(matchedId);
  const result = {
    ...resolved,
    reason,
    score: Number(bestScore.toFixed(4)),
    rawRgb,
    rawHsl: rawHsl.map((v, i) => (i === 0 ? Math.round(v) : Number(v.toFixed(3)))),
    avgLuma: Math.round(avgLuma),
    cached: false,
  };

  lastResolvedId = result.resolvedId;
  lastAlbumKey = normAlbumKey;

  if (normTrackKey) {
    if (trackSelectionCache.size >= MAX_TRACK_CACHE_SIZE) {
      const oldestKey = trackSelectionCache.keys().next().value;
      if (oldestKey !== undefined) trackSelectionCache.delete(oldestKey);
    }
    trackSelectionCache.set(normTrackKey, result);
  }

  return result;
}

export function syncAetherPlayerEeveelution(selection) {
  if (typeof document === "undefined" || !selection?.asset) return;
  const themeId = document.documentElement.dataset.theme || "aether-violet";
  if (themeId === "classic-shelf" || themeId === "umbra") return;

  const slot = document.getElementById("aether-player-eevee-slot");
  const img = document.getElementById("aether-player-eevee-img");
  if (!slot || !img) return;

  try {
    window.__aetherEeveelutionDebug = {
      ...selection,
      themeId,
      missingAssets: MISSING_EEVEELUTION_ASSETS,
    };
  } catch {
    // Ignore global debug write failure
  }

  const currentSrc = img.dataset.activeAsset || img.getAttribute("src") || "";
  if (currentSrc === selection.asset) {
    slot.dataset.eeveelution = selection.resolvedId;
    return;
  }

  const seq = ++swapSeq;
  if (swapTimer) {
    clearTimeout(swapTimer);
    swapTimer = null;
  }

  const applySwap = () => {
    if (seq !== swapSeq || !img.isConnected) return;
    img.classList.add("is-swapping");
    swapTimer = setTimeout(() => {
      swapTimer = null;
      if (seq !== swapSeq || !img.isConnected) return;
      img.dataset.activeAsset = selection.asset;
      img.src = selection.asset;
      slot.dataset.eeveelution = selection.resolvedId;
      requestAnimationFrame(() => {
        if (seq === swapSeq && img.isConnected) {
          img.classList.remove("is-swapping");
        }
      });
    }, 150);
  };

  const preloader = new Image();
  preloader.onload = applySwap;
  preloader.onerror = () => {
    if (seq !== swapSeq) return;
    // Fallback to Espeon if target asset fails to load
    if (selection.asset !== EEVEELUTION_COLOR_TABLE.espeon.asset) {
      img.dataset.activeAsset = EEVEELUTION_COLOR_TABLE.espeon.asset;
      img.src = EEVEELUTION_COLOR_TABLE.espeon.asset;
      slot.dataset.eeveelution = "espeon";
    }
  };
  preloader.src = selection.asset;
}
