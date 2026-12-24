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

  const LILY_THEME_PALETTES = {
    "aether-violet": {
      hues: [266, 274, 256, 278, 262],
      sat: 82,
      glowInner: "rgba(139, 92, 246, 0.22)",
      glowMid: "rgba(67, 56, 202, 0.08)",
      stamen: "233, 213, 255",
      mote: "216, 180, 254",
    },
    "midnight-blue": {
      hues: [214, 224, 204, 230, 210],
      sat: 84,
      glowInner: "rgba(59, 130, 246, 0.24)",
      glowMid: "rgba(30, 64, 175, 0.09)",
      stamen: "191, 219, 254",
      mote: "147, 197, 253",
    },
    "emerald-noir": {
      hues: [156, 166, 146, 172, 152],
      sat: 72,
      glowInner: "rgba(16, 185, 129, 0.22)",
      glowMid: "rgba(6, 95, 70, 0.09)",
      stamen: "167, 243, 208",
      mote: "110, 231, 183",
    },
    "crimson-dusk": {
      hues: [346, 354, 336, 358, 342],
      sat: 80,
      glowInner: "rgba(244, 63, 94, 0.24)",
      glowMid: "rgba(159, 18, 57, 0.09)",
      stamen: "254, 205, 211",
      mote: "253, 164, 175",
    },
    "obsidian-mono": {
      hues: [218, 222, 214, 226, 216],
      sat: 16,
      glowInner: "rgba(148, 163, 184, 0.18)",
      glowMid: "rgba(71, 85, 105, 0.08)",
      stamen: "226, 232, 240",
      mote: "203, 213, 225",
    },
  };

  let activeTheme = initialTheme || document.documentElement.dataset.theme || "aether-violet";
  let isClassicBoot = activeTheme === "classic-shelf";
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
    if (isClassicBoot) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("resize", resize);
      canvas.style.display = "none";
      const tt = ensureClassicTurntableBoot();
      if (tt) tt.classList.remove("hidden");
    } else {
      canvas.style.display = "";
      classicTurntableEl?.classList.add("hidden");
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
    setTheme(themeId) {
      isClassicBoot = themeId === "classic-shelf";
      if (LILY_THEME_PALETTES[themeId]) {
        activeTheme = themeId;
      } else {
        activeTheme = "aether-violet";
      }
      applyBootMode();
    },
    showOfflineError({ title, message, onRetry, onEnterOffline } = {}) {
      if (dismissed) return;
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
      retryCallback = null;
      enterOfflineCallback = null;
      offlineBox?.classList.add("hidden");
      closeBtn?.classList.add("hidden");
      statusEl?.classList.remove("hidden");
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
      overlay.classList.add("is-exiting");
      setTimeout(() => {
        canvas.width = 0;
        canvas.height = 0;
        overlay.remove();
      }, 520);
    },
  };
}
