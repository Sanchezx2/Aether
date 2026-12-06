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

let activeRequestId = 0;

export function getTrackCoverUrl(track) {
  if (!track || !track.thumbnailUrl) return "";
  return buildThumbUrl(track.thumbnailUrl);
}

function setAmbientCss(baseColor, haloColor, c1, c2, coverUrl = "") {
  const root = document.documentElement.style;
  root.setProperty("--ambient-base", baseColor);
  root.setProperty("--ambient-halo", haloColor);
  root.setProperty("--ambient-c1", c1);
  root.setProperty("--ambient-c2", c2);
  root.setProperty("--ambient-opacity", coverUrl ? "0.86" : "0");

  const coverEl = document.getElementById("ambient-cover");
  if (coverEl) {
    coverEl.style.backgroundImage = coverUrl ? `url("${coverUrl}")` : "none";
  }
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

function harmonizeRgb(r, g, b, targetLightness, alpha) {
  let [h, s] = rgbToHsl(r, g, b);
  // Tame garish aqua/mint/cyan hues so they blend harmoniously with Aether's purple identity
  if (h >= 130 && h <= 198) {
    s = Math.min(s, 0.30);
    h = h < 164 ? h - 18 : h + 38;
  } else {
    s = Math.max(0.18, Math.min(0.56, s));
  }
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
  // Keep fallback hues within refined twilight indigo, violet, plum, and slate (232..308 deg)
  const hue1 = 232 + (Math.abs(h) % 76);
  const hue2 = 225 + ((hue1 + 34) % 80);
  return {
    base: `hsl(${hue1}, 30%, 11%)`,
    halo: `hsla(${hue1}, 56%, 52%, 0.34)`,
    c1: `hsla(${hue1}, 50%, 48%, 0.28)`,
    c2: `hsla(${hue2}, 46%, 44%, 0.24)`,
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

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luma < 22 || luma > 230) continue;

    const sat = max === 0 ? 0 : (max - min) / max;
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

  if (buckets.size === 0) return null;
  const sorted = [...buckets.values()].sort((a, b) => b.score - a.score);

  const avgRgb = (entry) => [
    Math.min(255, Math.round(entry.rSum / entry.count)),
    Math.min(255, Math.round(entry.gSum / entry.count)),
    Math.min(255, Math.round(entry.bSum / entry.count)),
  ];

  const [r1, g1, b1] = avgRgb(sorted[0]);
  const [r2, g2, b2] = sorted.length > 1 ? avgRgb(sorted[1]) : [r1, g1, b1];

  return {
    base: harmonizeRgb(r1, g1, b1, 0.11, 1),
    halo: harmonizeRgb(r1, g1, b1, 0.46, 0.42),
    c1: harmonizeRgb(r1, g1, b1, 0.42, 0.34),
    c2: harmonizeRgb(r2, g2, b2, 0.40, 0.28),
  };
}

export function applyTrackBackdrop(track) {
  const reqId = ++activeRequestId;
  const artEl = document.getElementById("player-art");

  if (!track) {
    if (artEl) artEl.innerHTML = DEFAULT_DISC_SVG;
    setAmbientCss(DEFAULT_BASE, DEFAULT_HALO, DEFAULT_C1, DEFAULT_C2, "");
    return;
  }

  const proxiedThumb = getTrackCoverUrl(track);
  if (!proxiedThumb) {
    if (artEl) artEl.innerHTML = DEFAULT_DISC_SVG;
    const pal = hashPalette(`${track.artist || ""}|${track.album || ""}|${track.title || ""}`);
    setAmbientCss(pal.base, pal.halo, pal.c1, pal.c2, "");
    return;
  }

  if (artEl) {
    artEl.innerHTML = "";
    const imgThumb = document.createElement("img");
    imgThumb.alt = track.title || "Carátula";
    imgThumb.src = proxiedThumb;
    imgThumb.onerror = () => {
      if (reqId === activeRequestId && artEl) {
        artEl.innerHTML = DEFAULT_DISC_SVG;
      }
    };
    artEl.appendChild(imgThumb);
  }

  const probe = new Image();
  probe.onload = () => {
    if (reqId !== activeRequestId) return;
    try {
      const pal = extractDominantPalette(probe) || hashPalette(`${track.artist || ""}|${track.title || ""}`);
      setAmbientCss(pal.base, pal.halo, pal.c1, pal.c2, proxiedThumb);
    } catch {
      const pal = hashPalette(`${track.artist || ""}|${track.title || ""}`);
      setAmbientCss(pal.base, pal.halo, pal.c1, pal.c2, proxiedThumb);
    }
  };
  probe.onerror = () => {
    if (reqId !== activeRequestId) return;
    const pal = hashPalette(`${track.artist || ""}|${track.title || ""}`);
    setAmbientCss(pal.base, pal.halo, pal.c1, pal.c2, "");
  };
  probe.src = proxiedThumb;
}
