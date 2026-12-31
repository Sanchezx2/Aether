import { AETHER_SUBTHEMES, normalizeAetherThemeId } from "./aetherSubthemes.js";
import {
  hslToRgb,
  selectEeveelutionForCover,
  selectEeveelutionForPreset,
  syncAetherPlayerEeveelution,
} from "./eeveelutionTheme.js";
import { buildThumbUrl } from "./state.js";

const DEFAULT_BASE = "#10111a";
const DEFAULT_HALO = "rgba(139, 92, 246, 0.30)";
const DEFAULT_C1 = "rgba(124, 58, 237, 0.22)";
const DEFAULT_C2 = "rgba(99, 102, 241, 0.20)";
const DEFAULT_DISC_SVG = `
  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8">
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="2.5" />
  </svg>
`;

/**
 * Declarative theme registry used by palette sync and future theme additions.
 * Geometry stays anchored to canonical CSS tokens in ui/styles/tokens.css.
 */
export const THEME_REGISTRY = Object.freeze({
  ...Object.fromEntries(
    AETHER_SUBTHEMES.map((sub) => [
      sub.id,
      Object.freeze({
        id: sub.id,
        label: sub.label,
        group: "aether",
        pokemon: sub.pokemon,
        supportsAccentPicker: true,
        playerStyle: "glass",
        hsl: sub.hsl,
      }),
    ])
  ),
  "classic-shelf": Object.freeze({
    id: "classic-shelf",
    label: "Clásico",
    group: "classic",
    supportsAccentPicker: false,
    playerStyle: "console-walnut",
    hsl: { hue: 34, hue2: 26, sat: 46 },
  }),
  "umbra": Object.freeze({
    id: "umbra",
    label: "Umbra",
    group: "umbra",
    supportsAccentPicker: false,
    playerStyle: "umbra-dock",
    hsl: { hue: 39, hue2: 34, sat: 76 },
  }),
});

const THEME_PALETTE_HSL = Object.fromEntries(
  Object.entries(THEME_REGISTRY).map(([id, meta]) => [id, meta.hsl])
);

let activeRequestId = 0;
let activePaletteState = { ...THEME_PALETTE_HSL["aether-violet"], isDynamic: false };
const paletteListeners = new Set();

function notifyPaletteListeners() {
  const snap = { ...activePaletteState };
  for (const fn of paletteListeners) {
    try {
      fn(snap);
    } catch {
      // Ignore listener failures
    }
  }
}

export function getCurrentPalette() {
  return { ...activePaletteState };
}

export function subscribePalette(fn) {
  paletteListeners.add(fn);
  try {
    fn({ ...activePaletteState });
  } catch {
    // Ignore initial invocation error
  }
  return () => paletteListeners.delete(fn);
}

export function syncStartupThemePalette(themeId) {
  const normalized = normalizeAetherThemeId(themeId);
  const base = THEME_PALETTE_HSL[normalized] || THEME_PALETTE_HSL[themeId] || THEME_PALETTE_HSL["aether-violet"];
  if (!activePaletteState.isDynamic) {
    activePaletteState = { ...base, isDynamic: false };
    notifyPaletteListeners();
    if (normalized !== "classic-shelf" && normalized !== "umbra") {
      syncAetherPlayerEeveelution(selectEeveelutionForPreset(normalized));
    }
  }
}

export function getTrackCoverUrl(track) {
  if (!track || !track.thumbnailUrl) return "";
  return buildThumbUrl(track.thumbnailUrl);
}

const DYNAMIC_CSS_PROPS = [
  "--ambient-base",
  "--ambient-halo",
  "--ambient-c1",
  "--ambient-c2",
  "--ambient-opacity",
  "--accent",
  "--accent-hover",
  "--accent-soft",
  "--accent-glow",
  "--surface-1",
  "--surface-2",
  "--surface-3",
  "--bg-hover",
  "--bg-active",
  "--border-subtle",
  "--border-strong",
  "--capsule-bg",
  "--glass-bg",
  "--glass-bg-top",
  "--glass-border",
  "--player-glass-top",
  "--player-glass-bg",
  "--cover-accent",
  "--cover-accent-fg",
  "--cover-surface",
  "--cover-border",
  "--cover-soft",
  "--cover-glow",
];

function setAmbientCss(pal, coverUrl = "") {
  const root = document.documentElement.style;
  if (!pal) {
    for (const prop of DYNAMIC_CSS_PROPS) {
      root.removeProperty(prop);
    }
    const themeId = document.documentElement.dataset.theme || "aether-violet";
    const preset = THEME_PALETTE_HSL[themeId] || THEME_PALETTE_HSL["aether-violet"];
    activePaletteState = { ...preset, isDynamic: false };
  } else {
    root.setProperty("--ambient-base", pal.base);
    root.setProperty("--ambient-halo", pal.halo);
    root.setProperty("--ambient-c1", pal.c1);
    root.setProperty("--ambient-c2", pal.c2);
    root.setProperty("--ambient-opacity", coverUrl ? "0.86" : "0");
    if (pal.accent) root.setProperty("--accent", pal.accent);
    if (pal.accentHover) root.setProperty("--accent-hover", pal.accentHover);
    if (pal.accentSoft) root.setProperty("--accent-soft", pal.accentSoft);
    if (pal.accentGlow) root.setProperty("--accent-glow", pal.accentGlow);
    if (pal.surface1) root.setProperty("--surface-1", pal.surface1);
    if (pal.surface2) {
      root.setProperty("--surface-2", pal.surface2);
      root.setProperty("--bg-hover", pal.surface2);
    }
    if (pal.surface3) {
      root.setProperty("--surface-3", pal.surface3);
      root.setProperty("--bg-active", pal.surface3);
    }
    if (pal.borderSubtle) root.setProperty("--border-subtle", pal.borderSubtle);
    if (pal.borderStrong) root.setProperty("--border-strong", pal.borderStrong);
    if (pal.coverSurface) root.setProperty("--capsule-bg", pal.coverSurface);
    if (pal.glassBg) root.setProperty("--glass-bg", pal.glassBg);
    if (pal.glassBgTop) root.setProperty("--glass-bg-top", pal.glassBgTop);
    if (pal.glassBorder) root.setProperty("--glass-border", pal.glassBorder);
    if (pal.playerGlassTop) root.setProperty("--player-glass-top", pal.playerGlassTop);
    if (pal.playerGlassBg) root.setProperty("--player-glass-bg", pal.playerGlassBg);
    if (pal.coverAccent) root.setProperty("--cover-accent", pal.coverAccent);
    if (pal.coverAccentFg) root.setProperty("--cover-accent-fg", pal.coverAccentFg);
    if (pal.coverSurface) root.setProperty("--cover-surface", pal.coverSurface);
    if (pal.coverBorder) root.setProperty("--cover-border", pal.coverBorder);
    if (pal.coverSoft) root.setProperty("--cover-soft", pal.coverSoft);
    if (pal.coverGlow) root.setProperty("--cover-glow", pal.coverGlow);
    activePaletteState = {
      hue: Number.isFinite(pal.lilyHue) ? pal.lilyHue : 266,
      hue2: Number.isFinite(pal.lilyHue2) ? pal.lilyHue2 : 248,
      sat: Number.isFinite(pal.lilySat) ? pal.lilySat : 76,
      isDynamic: true,
    };
  }
  notifyPaletteListeners();

  const coverEl = document.getElementById("ambient-cover");
  if (coverEl) {
    coverEl.style.backgroundImage = coverUrl ? `url("${coverUrl}")` : "none";
  }
}

export function clearDynamicSongTheme() {
  activeRequestId += 1;
  setAmbientCss(null, "");
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function harmonizeRgb(r, g, b, targetLightness, alpha, maxSat = 0.68, minSat = 0.24) {
  let [h, s] = rgbToHsl(r, g, b);
  s = Math.max(minSat, Math.min(maxSat, s));
  const lPct = Math.round(targetLightness * 100);
  const sPct = Math.round(s * 100);
  const hue = Math.round(((h % 360) + 360) % 360);
  if (alpha >= 1) {
    return `hsl(${hue}, ${sPct}%, ${lPct}%)`;
  }
  return `hsla(${hue}, ${sPct}%, ${lPct}%, ${alpha})`;
}

function hashPalette(seedText) {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hue1 = 232 + (Math.abs(h) % 76);
  const hue2 = 225 + ((hue1 + 34) % 80);
  const accent = `hsl(${hue1}, 76%, 72%)`;
  return {
    base: `hsl(${hue1}, 30%, 11%)`,
    halo: `hsla(${hue1}, 56%, 52%, 0.34)`,
    c1: `hsla(${hue1}, 50%, 48%, 0.28)`,
    c2: `hsla(${hue2}, 46%, 44%, 0.24)`,
    accent,
    accentHover: `hsl(${hue1}, 80%, 80%)`,
    accentSoft: `hsla(${hue1}, 65%, 64%, 0.20)`,
    accentGlow: `hsla(${hue1}, 72%, 62%, 0.40)`,
    surface1: `hsla(${hue1}, 42%, 64%, 0.08)`,
    surface2: `hsla(${hue1}, 42%, 64%, 0.14)`,
    surface3: `hsla(${hue1}, 46%, 64%, 0.22)`,
    borderSubtle: `hsla(${hue1}, 48%, 74%, 0.14)`,
    borderStrong: `hsla(${hue1}, 54%, 74%, 0.28)`,
    coverAccent: accent,
    coverAccentFg: "#090b12",
    coverSurface: `hsla(${hue1}, 34%, 13%, 0.86)`,
    glassBg: `hsla(${hue1}, 30%, 10%, 0.28)`,
    glassBgTop: `hsla(${hue1}, 36%, 18%, 0.36)`,
    glassBorder: `hsla(${hue1}, 62%, 76%, 0.21)`,
    playerGlassTop: `hsla(${hue1}, 34%, 17%, 0.22)`,
    playerGlassBg: `hsla(${hue1}, 30%, 9%, 0.30)`,
    coverBorder: `hsla(${hue1}, 70%, 72%, 0.34)`,
    coverSoft: `hsla(${hue1}, 65%, 64%, 0.20)`,
    coverGlow: `hsla(${hue1}, 72%, 62%, 0.40)`,
    lilyHue: hue1,
    lilyHue2: hue2,
    lilySat: 76,
  };
}

function extractDominantPalette(img) {
  const canvas = document.createElement("canvas");
  canvas.width = 24;
  canvas.height = 24;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, 24, 24);
  const { data } = ctx.getImageData(0, 0, 24, 24);
  const buckets = new Map();
  let totalPixels = 0;
  let lumaSum = 0;
  let satSum = 0;
  let darkCount = 0;
  let lightCount = 0;
  let allRSum = 0;
  let allGSum = 0;
  let allBSum = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = max === 0 ? 0 : (max - min) / max;

    totalPixels += 1;
    lumaSum += luma;
    satSum += sat;
    allRSum += r;
    allGSum += g;
    allBSum += b;
    if (luma < 44) darkCount += 1;
    if (luma > 205) lightCount += 1;

    if (luma < 22 || luma > 230) continue;

    const weight = 1 + sat * 3.2;

    const qr = Math.round(r / 32) * 32;
    const qg = Math.round(g / 32) * 32;
    const qb = Math.round(b / 32) * 32;
    const key = `${qr},${qg},${qb}`;
    const entry = buckets.get(key) || { rSum: 0, gSum: 0, bSum: 0, count: 0, score: 0 };
    entry.rSum += r;
    entry.gSum += g;
    entry.bSum += b;
    entry.count += 1;
    entry.score += weight;
    buckets.set(key, entry);
  }

  const avgRgbAll = totalPixels > 0
    ? [
        Math.round(allRSum / totalPixels),
        Math.round(allGSum / totalPixels),
        Math.round(allBSum / totalPixels),
      ]
    : [128, 128, 128];
  const avgHslAll = rgbToHsl(avgRgbAll[0], avgRgbAll[1], avgRgbAll[2]);
  const baseCoverStats = {
    avgLuma: totalPixels > 0 ? lumaSum / totalPixels : 120,
    darkRatio: totalPixels > 0 ? darkCount / totalPixels : 0,
    lightRatio: totalPixels > 0 ? lightCount / totalPixels : 0,
    avgSat: totalPixels > 0 ? satSum / totalPixels : 0,
    rawRgb: avgRgbAll,
    rawHsl: avgHslAll,
  };

  if (buckets.size === 0) {
    return { __coverStatsOnly: true, coverStats: baseCoverStats };
  }
  const sorted = [...buckets.values()].sort((a, b) => b.score - a.score);

  const avgRgb = (entry) => [
    Math.min(255, Math.round(entry.rSum / entry.count)),
    Math.min(255, Math.round(entry.gSum / entry.count)),
    Math.min(255, Math.round(entry.bSum / entry.count)),
  ];

  const [r1, g1, b1] = avgRgb(sorted[0]);
  const [r2, g2, b2] = sorted.length > 1 ? avgRgb(sorted[1]) : [r1, g1, b1];
  const [rawH1, rawS1, rawL1] = rgbToHsl(r1, g1, b1);
  const [rawH2] = rgbToHsl(r2, g2, b2);
  const lilyHue = Math.round(((rawH1 % 360) + 360) % 360);
  const lilyHue2 = Math.round(((rawH2 % 360) + 360) % 360);
  const lilySat = Math.round(Math.max(0.34, Math.min(0.84, rawS1)) * 100);
  const accent = harmonizeRgb(r1, g1, b1, 0.72, 1, 0.72, 0.26);

  return {
    base: harmonizeRgb(r1, g1, b1, 0.11, 1, 0.48, 0.16),
    halo: harmonizeRgb(r1, g1, b1, 0.46, 0.40, 0.64, 0.20),
    c1: harmonizeRgb(r1, g1, b1, 0.42, 0.32, 0.60, 0.18),
    c2: harmonizeRgb(r2, g2, b2, 0.40, 0.28, 0.58, 0.18),
    accent,
    accentHover: harmonizeRgb(r1, g1, b1, 0.81, 1, 0.74, 0.26),
    accentSoft: harmonizeRgb(r1, g1, b1, 0.66, 0.19, 0.64, 0.22),
    accentGlow: harmonizeRgb(r1, g1, b1, 0.62, 0.38, 0.68, 0.24),
    surface1: harmonizeRgb(r1, g1, b1, 0.64, 0.08, 0.44, 0.16),
    surface2: harmonizeRgb(r1, g1, b1, 0.64, 0.14, 0.44, 0.16),
    surface3: harmonizeRgb(r1, g1, b1, 0.64, 0.22, 0.46, 0.18),
    borderSubtle: harmonizeRgb(r1, g1, b1, 0.74, 0.14, 0.46, 0.16),
    borderStrong: harmonizeRgb(r1, g1, b1, 0.74, 0.28, 0.52, 0.18),
    coverAccent: accent,
    coverAccentFg: "#090b12",
    coverSurface: harmonizeRgb(r1, g1, b1, 0.13, 0.84, 0.38, 0.14),
    glassBg: harmonizeRgb(r1, g1, b1, 0.10, 0.28, 0.42, 0.14),
    glassBgTop: harmonizeRgb(r1, g1, b1, 0.18, 0.36, 0.46, 0.16),
    glassBorder: harmonizeRgb(r1, g1, b1, 0.76, 0.22, 0.56, 0.18),
    playerGlassTop: harmonizeRgb(r1, g1, b1, 0.16, 0.22, 0.44, 0.14),
    playerGlassBg: harmonizeRgb(r1, g1, b1, 0.09, 0.30, 0.40, 0.12),
    coverBorder: harmonizeRgb(r1, g1, b1, 0.68, 0.34, 0.58, 0.18),
    coverSoft: harmonizeRgb(r1, g1, b1, 0.64, 0.20, 0.60, 0.20),
    coverGlow: harmonizeRgb(r1, g1, b1, 0.64, 0.40, 0.66, 0.22),
    lilyHue,
    lilyHue2,
    lilySat,
    coverStats: {
      ...baseCoverStats,
      rawRgb: [r1, g1, b1],
      rawHsl: [rawH1, rawS1, rawL1],
    },
  };
}

export function applyTrackBackdrop(track) {
  const reqId = ++activeRequestId;
  const artEl = document.getElementById("player-art");
  const themeId = document.documentElement.dataset.theme || "aether-violet";
  const isStaticPaletteTheme = themeId === "classic-shelf" || themeId === "umbra";

  if (!track) {
    if (artEl) artEl.innerHTML = DEFAULT_DISC_SVG;
    setAmbientCss(null, "");
    if (!isStaticPaletteTheme) {
      syncAetherPlayerEeveelution(selectEeveelutionForPreset(themeId));
    }
    return;
  }

  const proxiedThumb = getTrackCoverUrl(track);
  const trackKey = String(
    track.videoId || track.id || track.filePath || `${track.artist || ""}|${track.title || ""}`
  ).trim().toLowerCase();
  const albumKey = String(track.albumBrowseId || track.album || track.artist || "")
    .trim()
    .toLowerCase();

  const syncFromHashPalette = (pal, overrideStats = null) => {
    const h = Number.isFinite(pal?.lilyHue) ? pal.lilyHue : 266;
    const s = Number.isFinite(pal?.lilySat) ? pal.lilySat / 100 : 0.72;
    const fallbackStats = overrideStats || {
      avgLuma: 120,
      darkRatio: 0,
      lightRatio: 0,
      avgSat: s,
      rawRgb: hslToRgb(h, s, 0.56),
      rawHsl: [h, s, 0.56],
    };
    syncAetherPlayerEeveelution(
      selectEeveelutionForCover(fallbackStats, { trackKey, albumKey, themeId })
    );
  };

  if (!proxiedThumb) {
    if (artEl) artEl.innerHTML = DEFAULT_DISC_SVG;
    if (isStaticPaletteTheme) {
      setAmbientCss(null, "");
      return;
    }
    const pal = hashPalette(`${track.artist || ""}|${track.album || ""}|${track.title || ""}`);
    setAmbientCss(pal, "");
    syncFromHashPalette(pal);
    return;
  }

  if (artEl) {
    const existingImg = artEl.querySelector("img");
    const sameLoaded =
      existingImg &&
      existingImg.dataset.baseSrc === proxiedThumb &&
      existingImg.complete &&
      existingImg.naturalWidth > 0;
    if (!sameLoaded) {
      artEl.innerHTML = "";
      const imgThumb = document.createElement("img");
      imgThumb.alt = track.title || "Carátula";
      imgThumb.loading = "eager";
      imgThumb.decoding = "async";
      imgThumb.dataset.baseSrc = proxiedThumb;
      let retryCount = 0;
      const attachHandlers = () => {
        imgThumb.onerror = () => {
          if (reqId !== activeRequestId || !artEl.isConnected) return;
          if (retryCount < 2) {
            retryCount += 1;
            const delayMs = retryCount === 1 ? 450 : 1100;
            setTimeout(() => {
              if (reqId !== activeRequestId || !artEl.isConnected || !imgThumb.isConnected) return;
              const sep = proxiedThumb.includes("?") ? "&" : "?";
              imgThumb.src = `${proxiedThumb}${sep}_r=${retryCount}-${Date.now() % 10000}`;
            }, delayMs);
            return;
          }
          artEl.innerHTML = DEFAULT_DISC_SVG;
        };
      };
      attachHandlers();
      imgThumb.src = proxiedThumb;
      artEl.appendChild(imgThumb);
    }
  }

  if (isStaticPaletteTheme) {
    setAmbientCss(null, "");
    return;
  }

  const probe = new Image();
  probe.onload = () => {
    if (reqId !== activeRequestId) return;
    try {
      const extracted = extractDominantPalette(probe);
      if (extracted && !extracted.__coverStatsOnly) {
        setAmbientCss(extracted, proxiedThumb);
        syncAetherPlayerEeveelution(
          selectEeveelutionForCover(extracted.coverStats, { trackKey, albumKey, themeId })
        );
      } else {
        const pal = hashPalette(`${track.artist || ""}|${track.title || ""}`);
        setAmbientCss(pal, proxiedThumb);
        syncFromHashPalette(pal, extracted?.coverStats || null);
      }
    } catch {
      const pal = hashPalette(`${track.artist || ""}|${track.title || ""}`);
      setAmbientCss(pal, proxiedThumb);
      syncFromHashPalette(pal);
    }
  };
  probe.onerror = () => {
    if (reqId !== activeRequestId) return;
    const pal = hashPalette(`${track.artist || ""}|${track.title || ""}`);
    setAmbientCss(pal, "");
    syncFromHashPalette(pal);
  };
  probe.src = proxiedThumb;
}
