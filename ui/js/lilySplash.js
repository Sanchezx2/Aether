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
  let umbraOfflineVisible = false;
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

  function ensureUmbraTerminalBoot() {
    if (!umbraTerminalEl) {
      const appVer = getAppVersion() || "1.6";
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
      const expected = `Aether Umbra [Version ${getAppVersion() || "1.6"}]`;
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
      const tt = ensureClassicTurntableBoot();
      if (tt) tt.classList.remove("hidden");
    } else {
      canvas.style.display = "";
      classicTurntableEl?.classList.add("hidden");
      umbraTerminalEl?.classList.add("hidden");
      umbraMascotEl?.classList.add("hidden");
      pauseAllUmbraMascot();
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
      }
    },
    setTheme(themeId) {
      isClassicBoot = themeId === "classic-shelf";
      isUmbraBoot = UMBRA_THEME_ENABLED && themeId === "umbra";
      if (LILY_THEME_PALETTES[themeId]) {
        activeTheme = themeId;
      } else {
        activeTheme = "aether-violet";
      }
      applyBootMode();
    },
    showOfflineError({ title, message, onRetry, onEnterOffline } = {}) {
      if (dismissed) return;
      umbraOfflineVisible = true;
      umbraTerminalEl?.classList.add("hidden");
      umbraMascotEl?.classList.add("hidden");
      pauseAllUmbraMascot();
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
      }
      overlay.classList.add("is-exiting");
      setTimeout(() => {
        for (const vid of [umbraMascotIntroVideoEl, umbraMascotLoopVideoEl]) {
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
        canvas.width = 0;
        canvas.height = 0;
        overlay.remove();
      }, 520);
    },
  };
}
