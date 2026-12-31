import { AETHER_SUBTHEMES, getSplashMascotForTheme, normalizeAetherThemeId } from "./aetherSubthemes.js";
import { getAppVersion } from "./brand.js";
import { UMBRA_THEME_ENABLED } from "./state.js";
import { subscribePalette } from "./theme.js";

/**
 * Generative botanical lily boot overlay.
 * Renders smoothly while yt-dlp and the Python engine initialize, then
 * cancels its animation frame loop, clears canvas buffers, and removes itself
 * cleanly from the DOM so zero CPU/GPU overhead remains during playback.
 */
export function createLilySplash(initialTheme = "") {
  const overlay = document.getElementById("lily-boot-overlay");
  const canvas = document.getElementById("lily-canvas");
  const statusEl = document.getElementById("lily-boot-status");
  const offlineBox = document.getElementById("lily-offline-box");
  const offlineTitleEl = document.getElementById("lily-offline-title");
  const offlineDescEl = document.getElementById("lily-offline-desc");
  const retryBtn = document.getElementById("lily-retry-btn");
  const offlineEnterBtn = document.getElementById("lily-offline-enter-btn");
  const closeBtn = document.getElementById("lily-boot-close");
  let retryCallback = null;
  let enterOfflineCallback = null;

  if (!overlay || !canvas) {
    return {
      setStatus() {},
      setTask() {},
      setProgress() {},
      setTheme() {},
      showOfflineError() {},
      setRetrying() {},
      clearOfflineError() {},
      dismiss() {},
    };
  }

  retryBtn?.addEventListener("click", () => {
    if (typeof retryCallback === "function" && !retryBtn.disabled) {
      retryCallback();
    }
  });

  offlineEnterBtn?.addEventListener("click", () => {
    if (typeof enterOfflineCallback === "function" && !offlineEnterBtn.disabled) {
      enterOfflineCallback();
    }
  });

  const LILY_THEME_PALETTES = Object.fromEntries(
    AETHER_SUBTHEMES.map((sub) => [sub.id, sub.lily])
  );

  let activeTheme = normalizeAetherThemeId(initialTheme || document.documentElement.dataset.theme || "aether-violet");
  let isClassicBoot = activeTheme === "classic-shelf";
  let isUmbraBoot = UMBRA_THEME_ENABLED && activeTheme === "umbra";
  if (!LILY_THEME_PALETTES[activeTheme]) {
    activeTheme = "aether-violet";
  }
  let dynamicOverride = null;
  const unsubPalette = subscribePalette((pal) => {
    if (pal?.isDynamic) {
      dynamicOverride = {
        hues: [pal.hue, pal.hue2, (pal.hue + 14) % 360, (pal.hue2 + 344) % 360, (pal.hue + 6) % 360],
        sat: pal.sat,
        glowInner: `hsla(${pal.hue}, ${pal.sat}%, 58%, 0.24)`,
        glowMid: `hsla(${pal.hue2}, ${Math.max(20, pal.sat - 16)}%, 38%, 0.09)`,
        stamen: "238, 234, 255",
        mote: "235, 230, 255",
      };
    } else {
      dynamicOverride = null;
    }
    syncAetherRingPalette();
  });

  const ctx = canvas.getContext("2d", { alpha: true });
  let rafId = 0;
  let dismissed = false;
  let width = 0;
  let height = 0;
  let dpr = 1;
  const startTs = performance.now();

  const lilies = [
    { xRatio: 0.50, yRatio: 0.45, scale: 1.08, petals: 6, rotOffset: -0.20, phase: 0.0, delay: 0.0 },
    { xRatio: 0.36, yRatio: 0.54, scale: 0.72, petals: 6, rotOffset: 0.35, phase: 1.4, delay: 0.14 },
    { xRatio: 0.64, yRatio: 0.53, scale: 0.76, petals: 6, rotOffset: 0.80, phase: 2.3, delay: 0.22 },
    { xRatio: 0.43, yRatio: 0.32, scale: 0.56, petals: 6, rotOffset: 0.12, phase: 3.1, delay: 0.30 },
    { xRatio: 0.58, yRatio: 0.34, scale: 0.54, petals: 6, rotOffset: 0.62, phase: 4.0, delay: 0.36 },
  ];

  const motes = Array.from({ length: 24 }, (_, idx) => ({
    angle: (idx / 24) * Math.PI * 2,
    radius: 0.10 + ((idx * 37) % 100) * 0.0026,
    speed: 0.14 + ((idx * 17) % 10) * 0.025,
    size: 1.1 + (idx % 3) * 0.7,
    phase: idx * 0.7,
  }));

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    width = window.innerWidth || 1280;
    height = window.innerHeight || 720;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }

  function easeOutCubic(x) {
    const t = Math.max(0, Math.min(1, x));
    return 1 - Math.pow(1 - t, 3);
  }

  function drawPetal(len, spread, hue, sat, lightnessTop, alpha) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(
      spread * 0.85,
      len * 0.24,
      spread * 0.72,
      len * 0.76,
      0,
      len
    );
    ctx.bezierCurveTo(
      -spread * 0.72,
      len * 0.76,
      -spread * 0.85,
      len * 0.24,
      0,
      0
    );
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, 0, 0, len);
    grad.addColorStop(0, `hsla(${hue - 8}, ${Math.max(12, Math.round(sat * 0.68))}%, 36%, ${alpha * 0.85})`);
    grad.addColorStop(0.55, `hsla(${hue}, ${sat}%, 72%, ${alpha * 0.82})`);
    grad.addColorStop(1, `hsla(${hue + 6}, ${Math.min(95, sat + 8)}%, ${lightnessTop}%, ${alpha * 0.94})`);

    ctx.fillStyle = grad;
    ctx.fill();

    ctx.strokeStyle = `hsla(${hue + 10}, ${Math.min(95, sat + 10)}%, 90%, ${alpha * 0.34})`;
    ctx.lineWidth = 1.05;
    ctx.stroke();

    // Central botanical midrib vein
    ctx.beginPath();
    ctx.moveTo(0, len * 0.08);
    ctx.lineTo(0, len * 0.88);
    ctx.strokeStyle = `hsla(${hue + 12}, ${Math.min(90, sat + 6)}%, 92%, ${alpha * 0.26})`;
    ctx.lineWidth = 0.85;
    ctx.stroke();
    ctx.restore();
  }

  function drawLily(spec, idx, palette, elapsedSec) {
    const bloom = easeOutCubic((elapsedSec - spec.delay) / 0.88);
    if (bloom <= 0.01) return;

    const hue = palette.hues[idx % palette.hues.length];
    const sat = palette.sat;
    const swayX = Math.sin(elapsedSec * 0.85 + spec.phase) * 5;
    const swayY = Math.cos(elapsedSec * 0.7 + spec.phase) * 4;
    const cx = width * spec.xRatio + swayX;
    const cy = height * spec.yRatio + swayY;

    const baseLen = Math.min(width, height) * 0.145 * spec.scale;
    const petalLen = baseLen * (0.28 + 0.72 * bloom);
    const petalSpread = baseLen * (0.24 + 0.16 * bloom);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(spec.rotOffset + Math.sin(elapsedSec * 0.45 + spec.phase) * 0.04);

    // Ambient floral halo
    const aura = ctx.createRadialGradient(0, 0, 2, 0, 0, petalLen * 1.4);
    aura.addColorStop(0, `hsla(${hue}, ${sat}%, 72%, ${0.22 * bloom})`);
    aura.addColorStop(1, "rgba(16, 17, 26, 0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, petalLen * 1.4, 0, Math.PI * 2);
    ctx.fill();

    // Outer sepals (3) + inner petals (3)
    for (let layer = 0; layer < 2; layer += 1) {
      const count = 3;
      const layerLen = layer === 0 ? petalLen : petalLen * 0.84;
      const layerSpread = layer === 0 ? petalSpread * 0.96 : petalSpread * 0.78;
      const angleBase = layer === 0 ? 0 : Math.PI / 3;
      const alpha = layer === 0 ? 0.80 * bloom : 0.92 * bloom;
      const lightTop = layer === 0 ? 84 : 93;

      for (let i = 0; i < count; i += 1) {
        const theta = angleBase + (i * Math.PI * 2) / count;
        ctx.save();
        ctx.rotate(theta);
        drawPetal(layerLen, layerSpread, hue, sat, lightTop, alpha);
        ctx.restore();
      }
    }

    // Stamen filaments & glowing pollen tips
    const stamenCount = 6;
    const stamenLen = petalLen * 0.36;
    for (let i = 0; i < stamenCount; i += 1) {
      const a = (i * Math.PI * 2) / stamenCount + 0.25;
      const sx = Math.cos(a) * stamenLen;
      const sy = Math.sin(a) * stamenLen;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(sx * 0.55, sy * 0.45 - 4, sx, sy);
      ctx.strokeStyle = `rgba(${palette.stamen}, ${0.42 * bloom})`;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sx, sy, 2.2 * bloom, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(253, 230, 138, ${0.88 * bloom})`;
      ctx.fill();
    }

    // Luminous pistil heart
    ctx.beginPath();
    ctx.arc(0, 0, 4.2 * bloom, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.9 * bloom})`;
    ctx.fill();

    ctx.restore();
  }

  function frame(now) {
    if (dismissed || !ctx) return;
    const elapsedSec = (now - startTs) / 1000;
    const palette = dynamicOverride || LILY_THEME_PALETTES[activeTheme] || LILY_THEME_PALETTES["aether-violet"];

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Subtle core glow matching startup theme
    const bgGlow = ctx.createRadialGradient(
      width * 0.5,
      height * 0.44,
      10,
      width * 0.5,
      height * 0.44,
      Math.min(width, height) * 0.52
    );
    bgGlow.addColorStop(0, palette.glowInner);
    bgGlow.addColorStop(0.55, palette.glowMid);
    bgGlow.addColorStop(1, "rgba(11, 12, 20, 0)");
    ctx.fillStyle = bgGlow;
    ctx.fillRect(0, 0, width, height);

    lilies.forEach((spec, idx) => {
      drawLily(spec, idx, palette, elapsedSec);
    });

    // Floating light motes
    const minDim = Math.min(width, height);
    for (const m of motes) {
      const a = m.angle + elapsedSec * m.speed;
      const r = minDim * m.radius * (0.94 + 0.06 * Math.sin(elapsedSec + m.phase));
      const mx = width * 0.5 + Math.cos(a) * r * 1.25;
      const my = height * 0.45 + Math.sin(a) * r * 0.85;
      const alpha = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(elapsedSec * 1.8 + m.phase));
      ctx.beginPath();
      ctx.arc(mx, my, m.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${palette.mote}, ${alpha.toFixed(3)})`;
      ctx.fill();
    }

    rafId = requestAnimationFrame(frame);
  }

  const bootCard = overlay.querySelector(".lily-boot-card");
  let classicTurntableEl = null;
  let umbraTerminalEl = null;
  let umbraLinesEl = null;
  let umbraMascotEl = null;
  let umbraMascotIntroVideoEl = null;
  let umbraMascotLoopVideoEl = null;
  let umbraMascotSwitchedToLoop = false;
  let aetherMascotEl = null;
  let aetherMascotIntroVideoEl = null;
  let aetherMascotLoopVideoEl = null;
  let aetherMascotSwitchedToLoop = false;
  let aetherRingEl = null;
  let aetherRingBloomEl = null;
  let aetherRingFillEl = null;
  let aetherBootProgress = 0;
  let umbraOfflineVisible = false;

  const AETHER_RING_RADIUS = 62;
  const AETHER_RING_CIRCUMFERENCE = 2 * Math.PI * AETHER_RING_RADIUS;
  const BOOT_PROGRESS_WEIGHTS = {
    init: 10,
    data: 15,
    deps: 20,
    upd: 10,
    sync: 25,
    img: 20,
  };
  const umbraTasks = new Map([
    ["init", { tag: "INIT", label: "Verificando entorno...", status: "running" }],
  ]);

  const UMBRA_CMD_META = {
    init: {
      cmd: "init --env",
      showBar: false,
      sublines: (task) => {
        const lines = ["[env]  webview2 host · theme=umbra"];
        if (task.status === "done") {
          lines.push("[env]  ipc bridge attached · ready");
        }
        return lines;
      },
    },
    data: {
      cmd: "verify --data",
      showBar: true,
      sublines: (task) => {
        const total = Number.isFinite(task.total) && task.total > 0 ? task.total : 4;
        const done = Number.isFinite(task.done) ? task.done : task.status === "done" ? total : 0;
        const lines = [`[io]   %APPDATA%\\Aether\\config.json · cache stores (${done}/${total})`];
        if (task.status === "done") {
          lines.push("[io]   library · playlists · favorites hydrated");
        }
        return lines;
      },
    },
    deps: {
      cmd: "check --deps (python / yt-dlp)",
      showBar: false,
      sublines: (task) => {
        if (task.status === "done") {
          return ["[net]  online=true · python/yt-dlp runtime verified"];
        }
        if (task.status === "error") {
          return [`[net]  ${task.label || "network or yt-dlp unavailable"}`];
        }
        return [`[net]  probing connectivity & yt-dlp (${task.label || "checking"})`];
      },
    },
    upd: {
      cmd: "check --updates",
      showBar: false,
      sublines: (task) => [
        task.status === "done"
          ? "[upd]  manifest check complete · channel=stable"
          : "[upd]  reading updater manifest -> yt-dlp/release",
      ],
    },
    sync: {
      cmd: "sync --profile",
      showBar: true,
      sublines: (task) => {
        if (Number.isFinite(task.total) && task.total > 0) {
          const done = Number.isFinite(task.done) ? task.done : 0;
          return [`[api]  session queues: artists · recs · releases · explore (${done}/${task.total})`];
        }
        return [`[api]  ${task.status === "done" ? "session state synced" : "resolving session feeds..."}`];
      },
    },
    img: {
      cmd: "load --covers",
      showBar: true,
      sublines: (task) => {
        if (Number.isFinite(task.total) && task.total > 0) {
          const done = Number.isFinite(task.done) ? task.done : 0;
          return [`[img]  cover queue decoded: ${done}/${task.total} thumbnails`];
        }
        return [`[img]  ${task.status === "done" ? "visible covers warm in cache" : "warming cover thumbnails..."}`];
      },
    },
  };

  function renderAsciiBar(pct, width = 10) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    const filledCount = Math.round((clamped / 100) * width);
    return {
      filled: "\u2588".repeat(filledCount),
      empty: "\u2591".repeat(Math.max(0, width - filledCount)),
      pct: clamped,
    };
  }

  function switchUmbraMascotToLoop() {
    if (umbraMascotSwitchedToLoop) return;
    umbraMascotSwitchedToLoop = true;
    if (umbraMascotLoopVideoEl) {
      umbraMascotLoopVideoEl.style.opacity = "1";
      umbraMascotLoopVideoEl.play?.().catch(() => {});
    }
    if (umbraMascotIntroVideoEl) {
      umbraMascotIntroVideoEl.style.opacity = "0";
      try {
        umbraMascotIntroVideoEl.pause();
      } catch {
        // Ignore pause errors
      }
    }
  }

  function installUmbraMascotGifFallback(mascot) {
    if (!mascot) return;
    if (umbraMascotIntroVideoEl) {
      try {
        umbraMascotIntroVideoEl.pause();
        umbraMascotIntroVideoEl.removeAttribute("src");
        umbraMascotIntroVideoEl.load();
      } catch {
        // Ignore cleanup errors
      }
      umbraMascotIntroVideoEl.remove();
      umbraMascotIntroVideoEl = null;
    }
    if (umbraMascotLoopVideoEl) {
      try {
        umbraMascotLoopVideoEl.pause();
        umbraMascotLoopVideoEl.removeAttribute("src");
        umbraMascotLoopVideoEl.load();
      } catch {
        // Ignore cleanup errors
      }
      umbraMascotLoopVideoEl.remove();
      umbraMascotLoopVideoEl = null;
    }
    if (mascot.querySelector(".umbra-boot-mascot-img")) return;
    const img = document.createElement("img");
    img.className = "umbra-boot-mascot-img";
    img.src = "/assets/umbreon-splash.gif";
    img.alt = "";
    img.draggable = false;
    img.addEventListener("error", () => {
      mascot.classList.add("hidden");
    }, { once: true });
    mascot.appendChild(img);
  }

  function playActiveUmbraMascot() {
    if (umbraMascotSwitchedToLoop) {
      umbraMascotLoopVideoEl?.play?.().catch(() => {});
    } else {
      umbraMascotIntroVideoEl?.play?.().catch(() => {});
    }
  }

  function pauseAllUmbraMascot() {
    try { umbraMascotIntroVideoEl?.pause?.(); } catch { /* ignore */ }
    try { umbraMascotLoopVideoEl?.pause?.(); } catch { /* ignore */ }
  }

  function syncAetherRingPalette() {
    if (!aetherRingEl) return;
    const palette = dynamicOverride || LILY_THEME_PALETTES[activeTheme] || LILY_THEME_PALETTES["aether-violet"];
    const h = palette.hues?.[0] ?? 266;
    const h2 = palette.hues?.[1] ?? ((h + 14) % 360);
    const s = palette.sat ?? 78;
    const light = s <= 20 ? 84 : 74;
    aetherRingEl.style.setProperty("--aether-ring-stroke", `hsl(${h}, ${s}%, ${light}%)`);
    aetherRingEl.style.setProperty("--aether-ring-stroke-2", `hsl(${h2}, ${Math.min(95, s + 4)}%, ${Math.min(88, light + 6)}%)`);
    aetherRingEl.style.setProperty("--aether-ring-aura", `hsla(${h}, ${s}%, ${Math.max(58, light - 8)}%, 0.22)`);
    aetherRingEl.style.setProperty("--aether-ring-glow", `hsla(${h}, ${s}%, 64%, 0.58)`);
  }

  function computeBootProgressPercent() {
    let total = 0;
    for (const [id, weight] of Object.entries(BOOT_PROGRESS_WEIGHTS)) {
      const task = umbraTasks.get(id);
      if (!task) continue;
      if (task.status === "done") {
        total += weight;
      } else if (Number.isFinite(task.percent)) {
        total += weight * (Math.max(0, Math.min(100, task.percent)) / 100);
      } else if (Number.isFinite(task.total) && task.total > 0 && Number.isFinite(task.done)) {
        total += weight * Math.max(0, Math.min(1, task.done / task.total));
      } else if (task.status === "running") {
        total += weight * 0.38;
      }
    }
    return Math.min(100, Math.round(total));
  }

  function syncAetherRingProgress(forcePercent = null) {
    if (forcePercent !== null && Number.isFinite(forcePercent)) {
      const clamped = Math.max(0, Math.min(100, Math.round(forcePercent)));
      aetherBootProgress = Math.max(aetherBootProgress, clamped);
    } else {
      aetherBootProgress = Math.max(aetherBootProgress, computeBootProgressPercent());
    }
    if (!aetherRingEl || !aetherRingFillEl) return;
    const ratio = aetherBootProgress / 100;
    const effectiveArc = 0.14 + ratio * 0.86;
    const offset = AETHER_RING_CIRCUMFERENCE * (1 - effectiveArc);
    aetherRingFillEl.style.strokeDashoffset = offset.toFixed(3);
    if (aetherRingBloomEl) {
      aetherRingBloomEl.style.strokeDashoffset = offset.toFixed(3);
    }
    aetherRingEl.style.setProperty("--aether-progress-ratio", ratio.toFixed(3));
    const pctStr = String(Math.round(aetherBootProgress));
    aetherRingEl.setAttribute("aria-valuenow", pctStr);
    aetherRingEl.dataset.progress = pctStr;
  }

  function ensureAetherBootRing() {
    if (aetherRingEl) return aetherRingEl;
    const ring = document.createElement("div");
    ring.id = "aether-boot-ring";
    ring.className = "aether-boot-ring hidden";
    ring.setAttribute("role", "progressbar");
    ring.setAttribute("aria-valuemin", "0");
    ring.setAttribute("aria-valuemax", "100");
    ring.setAttribute("aria-valuenow", "0");
    ring.setAttribute("aria-label", "Progreso de arranque");
    ring.innerHTML = `
      <div class="aether-boot-ring-breath">
        <svg class="aether-boot-ring-svg" viewBox="0 0 160 160" aria-hidden="true">
          <defs>
            <linearGradient id="aether-halo-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="var(--aether-ring-stroke, var(--accent))" stop-opacity="0.28" />
              <stop offset="48%" stop-color="var(--aether-ring-stroke, var(--accent))" stop-opacity="0.96" />
              <stop offset="100%" stop-color="var(--aether-ring-stroke-2, var(--accent))" stop-opacity="0.46" />
            </linearGradient>
          </defs>
          <circle class="aether-boot-ring-aura" cx="80" cy="80" r="${AETHER_RING_RADIUS}" />
          <circle class="aether-boot-ring-bloom" cx="80" cy="80" r="${AETHER_RING_RADIUS}" />
          <circle class="aether-boot-ring-fill" cx="80" cy="80" r="${AETHER_RING_RADIUS}" />
        </svg>
      </div>
    `;
    overlay.insertBefore(ring, canvas);
    aetherRingEl = ring;
    aetherRingBloomEl = ring.querySelector(".aether-boot-ring-bloom");
    aetherRingFillEl = ring.querySelector(".aether-boot-ring-fill");
    const initCirc = AETHER_RING_CIRCUMFERENCE.toFixed(3);
    if (aetherRingBloomEl) {
      aetherRingBloomEl.style.strokeDasharray = initCirc;
      aetherRingBloomEl.style.strokeDashoffset = initCirc;
    }
    if (aetherRingFillEl) {
      aetherRingFillEl.style.strokeDasharray = initCirc;
      aetherRingFillEl.style.strokeDashoffset = initCirc;
    }
    syncAetherRingPalette();
    syncAetherRingProgress();
    return ring;
  }

  function switchAetherMascotToLoop() {
    if (aetherMascotSwitchedToLoop) return;
    aetherMascotSwitchedToLoop = true;
    if (aetherMascotLoopVideoEl) {
      aetherMascotLoopVideoEl.style.opacity = "1";
      aetherMascotLoopVideoEl.play?.().catch(() => {});
    }
    if (aetherMascotIntroVideoEl) {
      aetherMascotIntroVideoEl.style.opacity = "0";
      try {
        aetherMascotIntroVideoEl.pause();
      } catch {
        // Ignore pause errors
      }
    }
  }

  function cleanupAetherMascotVideos() {
    for (const vid of [aetherMascotIntroVideoEl, aetherMascotLoopVideoEl]) {
      if (!vid) continue;
      try {
        vid.pause();
        vid.removeAttribute("src");
        vid.load();
      } catch {
        // Ignore cleanup errors
      }
      vid.remove();
    }
    aetherMascotIntroVideoEl = null;
    aetherMascotLoopVideoEl = null;
  }

  function installAetherMascotFallback(mascot, fallbackSrc = "/assets/eeveelutions/espeon/sleep.webp") {
    if (!mascot) return;
    cleanupAetherMascotVideos();
    mascot.querySelector(".aether-boot-mascot-img")?.remove();
    const img = document.createElement("img");
    img.className = "aether-boot-mascot-img";
    img.src = fallbackSrc || "/assets/eeveelutions/espeon/sleep.webp";
    img.alt = "";
    img.draggable = false;
    img.addEventListener("error", () => {
      if (img.getAttribute("src") !== "/assets/eeveelutions/espeon/sleep.webp") {
        img.src = "/assets/eeveelutions/espeon/sleep.webp";
      } else {
        mascot.classList.add("hidden");
      }
    }, { once: true });
    mascot.appendChild(img);
  }

  function playActiveAetherMascot() {
    if (aetherMascotSwitchedToLoop) {
      aetherMascotLoopVideoEl?.play?.().catch(() => {});
    } else {
      aetherMascotIntroVideoEl?.play?.().catch(() => {});
    }
  }

  function pauseAllAetherMascot() {
    try { aetherMascotIntroVideoEl?.pause?.(); } catch { /* ignore */ }
    try { aetherMascotLoopVideoEl?.pause?.(); } catch { /* ignore */ }
  }

  function mountAetherMascotMedia(mascot, spec, allowEspeonRetry = true) {
    cleanupAetherMascotVideos();
    mascot.querySelector(".aether-boot-mascot-img")?.remove();
    aetherMascotSwitchedToLoop = false;
    mascot.dataset.pokemon = spec.pokemon || "espeon";
    mascot.dataset.mascotKey = `${spec.pokemon}|${spec.intro}|${spec.loop}`;
    mascot.style.setProperty("--mascot-loop-transform", spec.loopTransform || "translate(0%, 0%) scale(1)");

    if (!spec.intro && !spec.loop) {
      installAetherMascotFallback(mascot, spec.fallbackImg);
      return;
    }

    let introFailed = !spec.intro;
    let loopFailed = !spec.loop;

    const handleBothFailed = () => {
      if (allowEspeonRetry && spec.pokemon !== "espeon") {
        const espeonSpec = getSplashMascotForTheme("aether-violet");
        mountAetherMascotMedia(mascot, espeonSpec, false);
      } else {
        installAetherMascotFallback(mascot, spec.fallbackImg);
      }
    };

    if (spec.loop) {
      const loopVideo = document.createElement("video");
      loopVideo.className = "aether-boot-mascot-video is-loop";
      loopVideo.dataset.mascotRole = "loop";
      loopVideo.src = spec.loop;
      loopVideo.autoplay = !spec.intro;
      loopVideo.loop = true;
      loopVideo.muted = true;
      loopVideo.playsInline = true;
      loopVideo.preload = "auto";
      loopVideo.style.opacity = spec.intro ? "0" : "1";
      loopVideo.addEventListener("error", () => {
        loopFailed = true;
        if (introFailed || aetherMascotSwitchedToLoop) {
          handleBothFailed();
        }
      }, { once: true });
      mascot.appendChild(loopVideo);
      aetherMascotLoopVideoEl = loopVideo;
      if (!spec.intro) {
        aetherMascotSwitchedToLoop = true;
        loopVideo.play?.().catch(() => {});
      } else {
        try { loopVideo.load(); } catch { /* ignore */ }
      }
    }

    if (spec.intro) {
      const introVideo = document.createElement("video");
      introVideo.className = "aether-boot-mascot-video is-intro";
      introVideo.dataset.mascotRole = "intro";
      introVideo.src = spec.intro;
      introVideo.autoplay = true;
      introVideo.loop = false;
      introVideo.muted = true;
      introVideo.playsInline = true;
      introVideo.preload = "auto";
      introVideo.style.opacity = "1";
      introVideo.addEventListener("ended", () => {
        if (aetherMascotLoopVideoEl && !loopFailed) {
          switchAetherMascotToLoop();
        }
      });
      introVideo.addEventListener("error", () => {
        introFailed = true;
        if (loopFailed) {
          handleBothFailed();
        } else {
          switchAetherMascotToLoop();
        }
      }, { once: true });
      mascot.appendChild(introVideo);
      aetherMascotIntroVideoEl = introVideo;
    }
  }

  function syncAetherMascotForTheme(themeId) {
    if (!aetherMascotEl) {
      const mascot = document.createElement("div");
      mascot.id = "aether-boot-mascot";
      mascot.className = "aether-boot-mascot hidden";
      mascot.setAttribute("aria-hidden", "true");
      overlay.appendChild(mascot);
      aetherMascotEl = mascot;
    }
    const spec = getSplashMascotForTheme(themeId);
    const nextKey = `${spec.pokemon}|${spec.intro}|${spec.loop}`;
    if (aetherMascotEl.dataset.mascotKey !== nextKey) {
      mountAetherMascotMedia(aetherMascotEl, spec, true);
    } else {
      aetherMascotEl.style.setProperty("--mascot-loop-transform", spec.loopTransform || "translate(0%, 0%) scale(1)");
    }
    return aetherMascotEl;
  }

  function ensureUmbraTerminalBoot() {
    if (!umbraTerminalEl) {
      const appVer = getAppVersion() || "1.7.1";
      const term = document.createElement("div");
      term.id = "umbra-boot-terminal";
      term.className = "umbra-boot-terminal hidden";
      term.innerHTML = `
        <div class="umbra-boot-cmd-header">
          <div id="umbra-boot-cmd-title">Aether Umbra [Version ${appVer}]</div>
          <div>(c) Aether. Todos los derechos reservados.</div>
        </div>
        <div id="umbra-boot-lines" class="umbra-boot-lines"></div>
      `;
      overlay.appendChild(term);
      umbraTerminalEl = term;
      umbraLinesEl = term.querySelector("#umbra-boot-lines");
    }
    if (!umbraMascotEl) {
      const mascot = document.createElement("div");
      mascot.id = "umbra-boot-mascot";
      mascot.className = "umbra-boot-mascot hidden";
      mascot.setAttribute("aria-hidden", "true");

      let introFailed = false;
      let loopFailed = false;

      const loopVideo = document.createElement("video");
      loopVideo.className = "umbra-boot-mascot-video is-loop";
      loopVideo.dataset.mascotRole = "loop";
      loopVideo.src = "/assets/umbreon-splash-loop.mp4";
      loopVideo.autoplay = false;
      loopVideo.loop = true;
      loopVideo.muted = true;
      loopVideo.playsInline = true;
      loopVideo.preload = "auto";
      loopVideo.style.opacity = "0";

      const introVideo = document.createElement("video");
      introVideo.className = "umbra-boot-mascot-video is-intro";
      introVideo.dataset.mascotRole = "intro";
      introVideo.src = "/assets/umbreon-splash-intro.mp4";
      introVideo.autoplay = true;
      introVideo.loop = false;
      introVideo.muted = true;
      introVideo.playsInline = true;
      introVideo.preload = "auto";
      introVideo.style.opacity = "1";

      introVideo.addEventListener("ended", () => {
        switchUmbraMascotToLoop();
      });

      introVideo.addEventListener("error", () => {
        introFailed = true;
        if (loopFailed) {
          installUmbraMascotGifFallback(mascot);
        } else {
          switchUmbraMascotToLoop();
        }
      }, { once: true });

      loopVideo.addEventListener("error", () => {
        loopFailed = true;
        if (introFailed || umbraMascotSwitchedToLoop) {
          installUmbraMascotGifFallback(mascot);
        }
      }, { once: true });

      mascot.appendChild(loopVideo);
      mascot.appendChild(introVideo);
      overlay.appendChild(mascot);

      umbraMascotEl = mascot;
      umbraMascotLoopVideoEl = loopVideo;
      umbraMascotIntroVideoEl = introVideo;
      try {
        loopVideo.load();
      } catch {
        // Ignore preload errors
      }
    }
    return umbraTerminalEl;
  }

  function syncUmbraTerminalRows() {
    if (!umbraLinesEl) return;
    const titleEl = umbraTerminalEl?.querySelector("#umbra-boot-cmd-title");
    if (titleEl) {
      const expected = `Aether Umbra [Version ${getAppVersion() || "1.7.1"}]`;
      if (titleEl.textContent !== expected) {
        titleEl.textContent = expected;
      }
    }
    let lastRunningId = null;
    let lastId = null;
    for (const [id, task] of umbraTasks.entries()) {
      lastId = id;
      if (task.status === "running") lastRunningId = id;
    }
    const activeId = lastRunningId || lastId;

    for (const [id, task] of umbraTasks.entries()) {
      let entry = umbraLinesEl.querySelector(`.umbra-boot-entry[data-task-id="${id}"]`);
      if (!entry) {
        entry = document.createElement("div");
        entry.className = "umbra-boot-entry";
        entry.dataset.taskId = id;

        const row = document.createElement("div");
        row.className = "umbra-boot-line";

        const promptEl = document.createElement("span");
        promptEl.className = "umbra-cmd-prompt";
        promptEl.textContent = "C:\\Aether>";

        const cmdEl = document.createElement("span");
        cmdEl.className = "umbra-cmd-cmd";

        const meterEl = document.createElement("span");
        meterEl.className = "umbra-boot-meter";

        row.appendChild(promptEl);
        row.appendChild(cmdEl);
        row.appendChild(meterEl);

        const subWrap = document.createElement("div");
        subWrap.className = "umbra-boot-sublines";

        entry.appendChild(row);
        entry.appendChild(subWrap);
        umbraLinesEl.appendChild(entry);
      }

      const row = entry.querySelector(".umbra-boot-line");
      const subWrap = entry.querySelector(".umbra-boot-sublines");
      const status = task.status || "running";
      const meta = UMBRA_CMD_META[id] || {
        cmd: String(task.tag || id).toLowerCase(),
        showBar: false,
        sublines: null,
      };

      if (row) {
        row.classList.toggle("is-done", status === "done");
        row.classList.toggle("is-error", status === "error");
        row.classList.toggle("is-active", id === activeId);

        const cmdEl = row.querySelector(".umbra-cmd-cmd");
        if (cmdEl) cmdEl.textContent = meta.cmd;

        const meterEl = row.querySelector(".umbra-boot-meter");
        if (meterEl) {
          let pct = null;
          if (Number.isFinite(task.percent)) {
            pct = task.percent;
          } else if (Number.isFinite(task.total) && task.total > 0 && Number.isFinite(task.done)) {
            pct = (task.done / task.total) * 100;
          }

          meterEl.textContent = "";
          if (meta.showBar && pct !== null && status !== "error") {
            const bar = renderAsciiBar(pct, 10);
            const openBr = document.createTextNode("[");
            const fillSpan = document.createElement("span");
            fillSpan.className = "ub-bar-fill";
            fillSpan.textContent = bar.filled;
            const emptySpan = document.createElement("span");
            emptySpan.className = "ub-bar-empty";
            emptySpan.textContent = bar.empty;
            const closeBr = document.createTextNode("] ");
            const pctSpan = document.createElement("span");
            pctSpan.className = "ub-pct";
            pctSpan.textContent = `${bar.pct}%`;
            meterEl.append(openBr, fillSpan, emptySpan, closeBr, pctSpan);
          } else if (status === "done") {
            const dots = document.createTextNode("... ");
            const okSpan = document.createElement("span");
            okSpan.className = "ub-status-ok";
            okSpan.textContent = "OK";
            meterEl.append(dots, okSpan);
          } else if (status === "error") {
            const dots = document.createTextNode("... ");
            const errSpan = document.createElement("span");
            errSpan.className = "ub-status-err";
            errSpan.textContent = "ERR";
            meterEl.append(dots, errSpan);
          } else {
            meterEl.textContent = "...";
          }
        }
      }

      if (subWrap) {
        const lines = typeof meta.sublines === "function" ? meta.sublines(task) : [];
        while (subWrap.children.length > lines.length) {
          subWrap.lastElementChild.remove();
        }
        lines.forEach((text, idx) => {
          let sub = subWrap.children[idx];
          if (!sub) {
            sub = document.createElement("div");
            sub.className = "umbra-boot-subline";
            subWrap.appendChild(sub);
          }
          if (sub.textContent !== text) {
            sub.textContent = text;
          }
        });
      }
    }
  }

  function ensureClassicTurntableBoot() {
    if (!bootCard || classicTurntableEl) return classicTurntableEl;
    const el = document.createElement("div");
    el.className = "cs-boot-turntable";
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = `
      <img class="cs-boot-tt-base" src="/assets/classic-shelf/parts/turntable-base-real.png" alt="" draggable="false" />
      <div class="cs-boot-vinyl-layer">
        <div class="cs-boot-spin">
          <img class="cs-boot-vinyl-img" src="/assets/classic-shelf/parts/vinyl-record-blank.png" alt="" draggable="false" />
          <div class="cs-boot-label">
            <img src="/assets/aether-icon.svg" alt="" draggable="false" />
          </div>
        </div>
        <span class="cs-boot-spindle"></span>
      </div>
      <div class="cs-boot-tonearm-layer">
        <img class="cs-boot-tonearm-img" src="/assets/classic-shelf/parts/turntable-arm-real.png" alt="" draggable="false" />
      </div>
    `;
    const logo = bootCard.querySelector(".lily-boot-logo");
    if (logo) {
      bootCard.insertBefore(el, logo);
    } else {
      bootCard.prepend(el);
    }
    classicTurntableEl = el;
    return el;
  }

  function applyBootMode() {
    if (isUmbraBoot) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("resize", resize);
      canvas.style.display = "none";
      classicTurntableEl?.classList.add("hidden");
      aetherMascotEl?.classList.add("hidden");
      aetherRingEl?.classList.add("hidden");
      pauseAllAetherMascot();
      ensureUmbraTerminalBoot();
      umbraTerminalEl?.classList.toggle("hidden", umbraOfflineVisible);
      umbraMascotEl?.classList.toggle("hidden", umbraOfflineVisible);
      syncUmbraTerminalRows();
      if (!umbraOfflineVisible) {
        playActiveUmbraMascot();
      }
    } else if (isClassicBoot) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("resize", resize);
      canvas.style.display = "none";
      umbraTerminalEl?.classList.add("hidden");
      umbraMascotEl?.classList.add("hidden");
      pauseAllUmbraMascot();
      aetherMascotEl?.classList.add("hidden");
      aetherRingEl?.classList.add("hidden");
      pauseAllAetherMascot();
      const tt = ensureClassicTurntableBoot();
      if (tt) tt.classList.remove("hidden");
    } else {
      canvas.style.display = "";
      classicTurntableEl?.classList.add("hidden");
      umbraTerminalEl?.classList.add("hidden");
      umbraMascotEl?.classList.add("hidden");
      pauseAllUmbraMascot();
      ensureAetherBootRing();
      syncAetherRingPalette();
      syncAetherRingProgress();
      aetherRingEl?.classList.toggle("hidden", umbraOfflineVisible);
      syncAetherMascotForTheme(activeTheme);
      aetherMascotEl?.classList.toggle("hidden", umbraOfflineVisible);
      if (!umbraOfflineVisible) {
        playActiveAetherMascot();
      }
      resize();
      window.removeEventListener("resize", resize);
      window.addEventListener("resize", resize);
      if (!rafId && !dismissed) {
        rafId = requestAnimationFrame(frame);
      }
    }
  }

  applyBootMode();

  return {
    setStatus(text) {
      if (!dismissed && statusEl && text) {
        statusEl.textContent = text;
      }
    },
    setTask(id, { tag, label, done, total, percent, status } = {}) {
      if (dismissed || !id) return;
      const key = String(id).replace(/[^a-zA-Z0-9_-]/g, "");
      if (!key) return;
      const prev = umbraTasks.get(key) || {};
      const merged = {
        tag: tag !== undefined ? tag : prev.tag || key.toUpperCase(),
        label: label !== undefined ? label : prev.label || "",
        done: done !== undefined ? done : prev.done,
        total: total !== undefined ? total : prev.total,
        percent: percent !== undefined ? percent : prev.percent,
        status: status !== undefined ? status : prev.status || "running",
      };
      umbraTasks.set(key, merged);
      if (isUmbraBoot) {
        syncUmbraTerminalRows();
      } else if (!isClassicBoot) {
        syncAetherRingProgress();
      }
    },
    setProgress(percent) {
      if (dismissed || isUmbraBoot || isClassicBoot) return;
      syncAetherRingProgress(percent);
    },
    setTheme(themeId) {
      const normalized = normalizeAetherThemeId(themeId);
      isClassicBoot = normalized === "classic-shelf";
      isUmbraBoot = UMBRA_THEME_ENABLED && normalized === "umbra";
      if (LILY_THEME_PALETTES[normalized]) {
        activeTheme = normalized;
      } else {
        activeTheme = "aether-violet";
      }
      applyBootMode();
      syncAetherRingPalette();
    },
    showOfflineError({ title, message, onRetry, onEnterOffline } = {}) {
      if (dismissed) return;
      umbraOfflineVisible = true;
      umbraTerminalEl?.classList.add("hidden");
      umbraMascotEl?.classList.add("hidden");
      pauseAllUmbraMascot();
      aetherMascotEl?.classList.add("hidden");
      aetherRingEl?.classList.add("hidden");
      pauseAllAetherMascot();
      retryCallback = typeof onRetry === "function" ? onRetry : null;
      enterOfflineCallback = typeof onEnterOffline === "function" ? onEnterOffline : null;
      if (offlineTitleEl && title) offlineTitleEl.textContent = title;
      if (offlineDescEl && message) offlineDescEl.textContent = message;
      statusEl?.classList.add("hidden");
      offlineBox?.classList.remove("hidden");
      closeBtn?.classList.remove("hidden");
      if (retryBtn) {
        retryBtn.disabled = false;
        retryBtn.textContent = "Reintentar";
      }
      if (offlineEnterBtn) {
        offlineEnterBtn.disabled = false;
        offlineEnterBtn.classList.toggle("hidden", !enterOfflineCallback);
      }
    },
    setRetrying(text = "Comprobando conexión...") {
      if (dismissed) return;
      if (statusEl && offlineBox?.classList.contains("hidden")) {
        statusEl.textContent = text;
      }
      if (retryBtn) {
        retryBtn.disabled = true;
        retryBtn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>${text}</span>`;
      }
    },
    clearOfflineError(statusText = "Conexión detectada. Cargando Aether...") {
      if (dismissed) return;
      umbraOfflineVisible = false;
      retryCallback = null;
      enterOfflineCallback = null;
      offlineBox?.classList.add("hidden");
      closeBtn?.classList.add("hidden");
      statusEl?.classList.remove("hidden");
      if (isUmbraBoot) {
        umbraTerminalEl?.classList.remove("hidden");
        umbraMascotEl?.classList.remove("hidden");
        playActiveUmbraMascot();
      } else if (!isClassicBoot) {
        aetherRingEl?.classList.remove("hidden");
        aetherMascotEl?.classList.remove("hidden");
        playActiveAetherMascot();
      }
      if (statusEl && statusText) {
        statusEl.textContent = statusText;
      }
      if (retryBtn) {
        retryBtn.disabled = false;
        retryBtn.textContent = "Reintentar";
      }
      if (offlineEnterBtn) {
        offlineEnterBtn.disabled = false;
      }
    },
    dismiss() {
      if (dismissed) return;
      dismissed = true;
      unsubPalette();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("resize", resize);
      if (isUmbraBoot) {
        for (const task of umbraTasks.values()) {
          if (task.status === "running") {
            task.status = "done";
            if (Number.isFinite(task.total) && task.total > 0) {
              task.done = task.total;
            } else {
              task.percent = 100;
            }
          }
        }
        syncUmbraTerminalRows();
      } else if (!isClassicBoot) {
        syncAetherRingProgress(100);
      }
      overlay.classList.add("is-exiting");
      setTimeout(() => {
        for (const vid of [
          umbraMascotIntroVideoEl,
          umbraMascotLoopVideoEl,
          aetherMascotIntroVideoEl,
          aetherMascotLoopVideoEl,
        ]) {
          if (!vid) continue;
          try {
            vid.pause();
            vid.removeAttribute("src");
            vid.load();
          } catch {
            // Ignore media cleanup errors
          }
        }
        umbraMascotIntroVideoEl = null;
        umbraMascotLoopVideoEl = null;
        aetherMascotIntroVideoEl = null;
        aetherMascotLoopVideoEl = null;
        canvas.width = 0;
        canvas.height = 0;
        overlay.remove();
      }, 520);
    },
  };
}

let activePreviewCleanup = null;

/**
 * Temporarily mounts the boot splash for any Aether Eeveelution subtheme
 * (click or Escape to close early). Useful from Ajustes or DevTools.
 */
export function previewAetherSplash(themeId = "", durationMs = 5800) {
  if (typeof document === "undefined") return false;
  if (typeof activePreviewCleanup === "function") {
    activePreviewCleanup();
  }
  if (document.getElementById("lily-boot-overlay")) return false;

  const targetTheme = normalizeAetherThemeId(
    themeId || document.documentElement.dataset.theme || "aether-violet"
  );
  const prevThemeAttr = document.documentElement.dataset.theme;
  const spec = getSplashMascotForTheme(targetTheme);

  const previewOverlay = document.createElement("div");
  previewOverlay.id = "lily-boot-overlay";
  previewOverlay.className = "lily-boot-overlay";
  previewOverlay.style.cursor = "pointer";
  previewOverlay.innerHTML = `
    <canvas id="lily-canvas" class="lily-canvas" aria-hidden="true"></canvas>
    <div class="lily-boot-card">
      <div class="lily-boot-logo">
        <img src="/assets/aether-icon.png" alt="Aether" class="lily-boot-emblem" />
        <span class="lily-boot-wordmark">Aether</span>
      </div>
      <p id="lily-boot-status" class="lily-boot-status">Vista previa · ${spec.label || spec.pokemon} (clic o Esc para cerrar)</p>
    </div>
  `;
  document.body.appendChild(previewOverlay);

  const prevHadAttr = document.documentElement.hasAttribute("data-theme");
  if (targetTheme === "aether-violet") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = targetTheme;
  }

  const splash = createLilySplash(targetTheme);
  let p = 12;
  splash.setProgress?.(p);

  let closed = false;
  let progTimer = null;
  let autoTimer = null;

  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(progTimer);
    clearTimeout(autoTimer);
    window.removeEventListener("keydown", onKey);
    previewOverlay.removeEventListener("click", close);
    splash.dismiss();
    if (prevHadAttr && prevThemeAttr) {
      document.documentElement.dataset.theme = prevThemeAttr;
    } else if (!prevHadAttr) {
      delete document.documentElement.dataset.theme;
    }
    if (activePreviewCleanup === close) activePreviewCleanup = null;
  };

  const onKey = (ev) => {
    if (ev.key === "Escape") close();
  };

  window.addEventListener("keydown", onKey);
  previewOverlay.addEventListener("click", close);
  activePreviewCleanup = close;

  progTimer = setInterval(() => {
    p = Math.min(100, p + 18);
    splash.setProgress?.(p);
  }, Math.max(300, Math.round(durationMs / 6)));

  autoTimer = setTimeout(close, Math.max(1500, durationMs));
  return true;
}

if (typeof window !== "undefined") {
  window.__previewAetherSplash = previewAetherSplash;
}
