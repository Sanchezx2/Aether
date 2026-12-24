import { bindRemoteImages, buildThumbUrl, getTrackKey, isTrackFavorite } from "./state.js";

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

// Muted editorial cardboard & aged parchment fallbacks (frame-0 rendering, zero flash)
const VINTAGE_SPINE_FALLBACKS = [
  { c1: "#52272a", c2: "#39191b", c3: "#643236", light: false }, // matte burgundy
  { c1: "#bfb096", c2: "#a6967a", c3: "#cec0a8", light: true },  // aged parchment stone
  { c1: "#69432a", c2: "#4b2e1b", c3: "#7d5235", light: false }, // tobacco terracotta
  { c1: "#263c4d", c2: "#192936", c3: "#324d62", light: false }, // slate blue
  { c1: "#c7b99e", c2: "#ae9e82", c3: "#d4c8b1", light: true },  // worn ivory
  { c1: "#5c2c28", c2: "#401c1a", c3: "#703732", light: false }, // muted garnet
  { c1: "#292421", c2: "#1b1715", c3: "#36302b", light: false }, // charcoal ebony
  { c1: "#3d2d45", c2: "#291d30", c3: "#4d3a57", light: false }, // dusty plum
  { c1: "#343e31", c2: "#222a20", c3: "#424f3e", light: false }, // dark olive
];

const spineColorCache = new Map();

function hashFallbackColor(seed) {
  let h = 2166136261;
  const s = String(seed || "");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return VINTAGE_SPINE_FALLBACKS[Math.abs(h) % VINTAGE_SPINE_FALLBACKS.length];
}

// Deterministic per-track wear distribution (~35% clean/mint, ~65% varied organic wear)
function computeSpineWear(seedStr) {
  let h1 = 2166136261;
  const s = String(seedStr || "");
  for (let i = 0; i < s.length; i += 1) {
    h1 ^= s.charCodeAt(i);
    h1 = Math.imul(h1, 16777619);
  }
  h1 >>>= 0;
  const h2 = Math.imul(h1 ^ (h1 >>> 15), 2246822519) >>> 0;
  const bucket = h1 % 100;
  const tearVariant = (h2 % 5) + 1;
  const coffeeVariant = ((h2 >>> 3) % 4) + 1;

  let cls = "is-wear-mint";
  if (bucket >= 82) cls = `is-wear-tear is-tear-${tearVariant} is-wear-coffee is-coffee-${coffeeVariant}`;
  else if (bucket >= 59) cls = `is-wear-coffee is-coffee-${coffeeVariant}`;
  else if (bucket >= 35) cls = `is-wear-tear is-tear-${tearVariant}`;

  const yIdx = (h2 >>> 7) % 3;
  const coffeeY = yIdx === 0 ? "12%" : yIdx === 1 ? "50%" : "88%";

  return {
    cls,
    coffeeX: `${16 + (h2 % 58)}%`,
    coffeeY,
    coffeeOp: (0.24 + ((h2 >>> 10) % 21) * 0.01).toFixed(2),
    tearX: `${14 + ((h2 >>> 4) % 62)}%`,
  };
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

function extractSpineColorsOnce(img, cacheKey) {
  if (!img || !cacheKey) return null;
  if (spineColorCache.has(cacheKey)) {
    return spineColorCache.get(cacheKey);
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 12;
    canvas.height = 12;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 12, 12);
    const { data } = ctx.getImageData(0, 0, 12, 12);

    let bestScore = -1;
    let bestH = 0;
    let bestS = 0;
    let bestL = 0.25;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const [h, s, l] = rgbToHsl(r, g, b);
      rSum += r;
      gSum += g;
      bSum += b;
      count += 1;
      if (l < 0.08 || l > 0.92) continue;
      const satScore = s * (1 - Math.abs(l - 0.45) * 1.4);
      if (satScore > bestScore) {
        bestScore = satScore;
        bestH = h;
        bestS = s;
        bestL = l;
      }
    }

    let palette;
    if (bestScore < 0.14 && count > 0) {
      const avg = (rSum + gSum + bSum) / (3 * count);
      if (avg > 178) {
        palette = { c1: "#c4b69b", c2: "#aa9b7f", c3: "#d2c6af", light: true };
      } else {
        const lBase = Math.round(Math.max(15, Math.min(24, (avg / 255) * 20 + 13)));
        palette = {
          c1: `hsl(28, 10%, ${lBase}%)`,
          c2: `hsl(28, 10%, ${Math.max(10, lBase - 6)}%)`,
          c3: `hsl(28, 12%, ${lBase + 6}%)`,
          light: false,
        };
      }
    } else {
      const hh = Math.round(((bestH % 360) + 360) % 360);
      const ss = Math.round(Math.max(18, Math.min(42, bestS * 58)));
      const ll = Math.round(Math.max(20, Math.min(33, bestL * 68 + 8)));
      palette = {
        c1: `hsl(${hh}, ${ss}%, ${ll}%)`,
        c2: `hsl(${hh}, ${Math.min(46, ss + 4)}%, ${Math.max(13, ll - 8)}%)`,
        c3: `hsl(${hh}, ${Math.max(14, ss - 4)}%, ${Math.min(40, ll + 6)}%)`,
        light: false,
      };
    }
    spineColorCache.set(cacheKey, palette);
    return palette;
  } catch {
    return null;
  }
}

function applySpinePalette(rowEl, pal) {
  if (!rowEl || !pal) return;
  rowEl.style.setProperty("--spine-c1", pal.c1);
  rowEl.style.setProperty("--spine-c2", pal.c2);
  rowEl.style.setProperty("--spine-c3", pal.c3);
  rowEl.classList.toggle("is-light-sleeve", Boolean(pal.light));
}

/**
 * Natural-height skeleton matching the dark walnut & aged-brass vinyl crate.
 */
export function renderVinylDrawerSkeletonHtml(count = 8, topLabel = "CARGANDO...") {
  const rows = Array.from({ length: count }, (_, idx) => {
    const pal = VINTAGE_SPINE_FALLBACKS[idx % VINTAGE_SPINE_FALLBACKS.length];
    return `
      <div
        class="vd-spine-row vd-spine-skel"
        style="--spine-c1:${pal.c1};--spine-c2:${pal.c2};--spine-c3:${pal.c3};"
        aria-hidden="true"
      >
        <span class="vd-thumb-frame is-skeleton"></span>
        <span class="vd-spine-title">
          <span class="skel-bar is-skeleton" style="display:block;width:${38 + ((idx * 13) % 28)}%;height:12px;"></span>
        </span>
        <span class="vd-spine-right" aria-hidden="true">
          <span class="skel-bar is-skeleton" style="width:34px;height:10px;"></span>
          <span class="skel-bar is-skeleton" style="width:16px;height:16px;border-radius:50%;"></span>
          <span class="skel-bar is-skeleton" style="width:16px;height:16px;border-radius:50%;"></span>
        </span>
      </div>
    `;
  }).join("");

  return `
    <div class="vd-crate is-loading" aria-busy="true">
      <span class="vd-corner tl" aria-hidden="true"></span>
      <span class="vd-corner tr" aria-hidden="true"></span>
      <span class="vd-corner bl" aria-hidden="true"></span>
      <span class="vd-corner br" aria-hidden="true"></span>
      <div class="vd-rail-top">
        <div class="vd-top-plaque"><span>${escapeHtml(topLabel)}</span></div>
      </div>
      <div class="vd-body">
        <div class="vd-well">
          <div class="vd-track-list">${rows}</div>
        </div>
      </div>
      <div class="vd-rail-bottom">
        <div class="vd-bottom-plaque" aria-hidden="true"><span>COLECCIÓN / FAVORITOS</span></div>
      </div>
    </div>
  `;
}

/**
 * Physical dark oiled-walnut & aged-brass vinyl crate for Favorites (classic-shelf).
 * - Single natural window scroll (zero internal overflow, zero fixed height/max-height).
 * - Bottom wooden rail houses the engraved plaque without ever overlapping any spine.
 * - Muted editorial spine palettes cached once per cover URL.
 */
export function mountVinylDrawer(container, config) {
  if (!container) return;
  const {
    drawerId = "crate",
    topLabel = "FAVORITOS",
    bottomLabel = "COLECCIÓN / FAVORITOS",
    tracks = [],
    currentTrackKey = "",
    actions,
    onPlay,
    formatDuration,
    animateSlideIn = false,
  } = config || {};

  if (!Array.isArray(tracks) || tracks.length === 0) {
    container.innerHTML = "";
    return;
  }

  function buildRowHtml(track, origIdx) {
    const tKey = getTrackKey(track);
    const isPlaying = Boolean(currentTrackKey && tKey === currentTrackKey);
    const liked = isTrackFavorite(track);
    const title = track.title || track.fileName || "Sin título";
    const duration = typeof formatDuration === "function" ? formatDuration(track) : "";
    const ariaLabel = duration ? `${title} · ${duration}` : title;
    const thumbUrl = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
    const cachedPal = (thumbUrl && spineColorCache.get(thumbUrl)) || hashFallbackColor(`${track.album || ""}|${title}|${origIdx}`);
    const wear = computeSpineWear(tKey || `${track.title || ""}|${track.artist || ""}|${origIdx}`);

    return `
      <div
        class="vd-spine-row ${wear.cls}${isPlaying ? " is-playing" : ""}${cachedPal.light ? " is-light-sleeve" : ""}"
        role="listitem"
        tabindex="0"
        data-vd-idx="${origIdx}"
        data-thumb-key="${escapeHtml(thumbUrl)}"
        style="--spine-c1:${cachedPal.c1};--spine-c2:${cachedPal.c2};--spine-c3:${cachedPal.c3};--coffee-x:${wear.coffeeX};--coffee-y:${wear.coffeeY};--coffee-op:${wear.coffeeOp};--tear-x:${wear.tearX};"
        aria-label="${escapeHtml(ariaLabel)}"
      >
        <span class="vd-thumb-frame remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
          ${
            thumbUrl
              ? `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="" draggable="false" />`
              : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" draggable="false" />`
          }
        </span>
        <span class="vd-spine-title">${escapeHtml(title)}</span>
        <span class="vd-spine-right">
          ${duration ? `<span class="vd-spine-dur">${escapeHtml(duration)}</span>` : ""}
          <button
            class="vd-icon-btn vd-btn-like${liked ? " is-liked" : ""}"
            type="button"
            data-vd-like="${origIdx}"
            aria-label="${liked ? "Quitar de Favoritos" : "Añadir a Favoritos"}"
            aria-pressed="${liked ? "true" : "false"}"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <path d="M12 20.5s-7-4.5-9.2-8.4C1 9 2.7 5 6.6 5c2.2 0 3.9 1.1 5.4 3 1.5-1.9 3.2-3 5.4-3C21.3 5 23 9 21.2 12.1 19 16 12 20.5 12 20.5z" />
            </svg>
          </button>
          <button
            class="vd-icon-btn vd-btn-pl"
            type="button"
            data-vd-pl="${origIdx}"
            aria-label="Añadir a playlist"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        </span>
      </div>
    `;
  }

  const shouldAnimateMount = !prefersReducedMotion() && Boolean(animateSlideIn);

  container.innerHTML = `
    <div
      class="vd-crate${shouldAnimateMount ? " is-entering" : ""}"
      data-drawer-id="${escapeHtml(drawerId)}"
    >
      <span class="vd-corner tl" aria-hidden="true"></span>
      <span class="vd-corner tr" aria-hidden="true"></span>
      <span class="vd-corner bl" aria-hidden="true"></span>
      <span class="vd-corner br" aria-hidden="true"></span>
      <div class="vd-rail-top">
        <div class="vd-top-plaque"><span>${escapeHtml(topLabel)}</span></div>
      </div>
      <div class="vd-body">
        <div class="vd-well">
          <div class="vd-track-list" role="list" aria-label="${escapeHtml(topLabel)}">
            ${tracks.map((t, i) => buildRowHtml(t, i)).join("")}
          </div>
        </div>
      </div>
      <div class="vd-rail-bottom">
        <div class="vd-bottom-plaque" aria-hidden="true"><span>${escapeHtml(bottomLabel)}</span></div>
      </div>
    </div>
  `;

  const crateEl = container.querySelector(".vd-crate");
  const listEl = container.querySelector(".vd-track-list");

  function wireRow(row) {
    const idx = Number(row.dataset.vdIdx);
    const track = tracks[idx];

    row.addEventListener("click", (ev) => {
      if (ev.target.closest(".vd-icon-btn")) return;
      onPlay?.(idx);
    });

    row.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        if (ev.target.closest(".vd-icon-btn")) return;
        ev.preventDefault();
        onPlay?.(idx);
      } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        const ordered = Array.from(listEl.querySelectorAll(".vd-spine-row"));
        const pos = ordered.indexOf(row);
        const nextPos = ev.key === "ArrowDown" ? Math.min(ordered.length - 1, pos + 1) : Math.max(0, pos - 1);
        const target = ordered[nextPos];
        if (target) {
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: "nearest" });
        }
      }
    });

    const likeBtn = row.querySelector(".vd-btn-like");
    likeBtn?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (track) actions?.toggleFavorite?.(track);
    });

    const plBtn = row.querySelector(".vd-btn-pl");
    plBtn?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (track) actions?.openAddToPlaylistModal?.(track);
    });

    const img = row.querySelector("img[data-remote-img]");
    const thumbKey = row.dataset.thumbKey || "";
    if (img && thumbKey && !spineColorCache.has(thumbKey)) {
      const applyFromImg = () => {
        const pal = extractSpineColorsOnce(img, thumbKey);
        if (pal) applySpinePalette(row, pal);
      };
      if (img.complete && img.naturalWidth > 0) {
        applyFromImg();
      } else {
        img.addEventListener("load", applyFromImg, { once: true });
      }
    }
  }

  container.querySelectorAll(".vd-spine-row").forEach(wireRow);
  bindRemoteImages(container);

  if (shouldAnimateMount) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        crateEl?.classList.remove("is-entering");
      });
    });
  }
}
