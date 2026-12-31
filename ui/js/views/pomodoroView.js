import { syncLiquidTabPills } from "../liquidGlass.js";
import { POMODORO_SOUNDS, pomodoro } from "../pomodoro.js";
import { createPomodoroLilies } from "../pomodoroLilies.js";
import { createClassicPomodoroRain } from "../pomodoroRain.js";
import { isClassicShelfTheme, isUmbraTheme, state } from "../state.js";

let activeLiliesController = null;
let activeClassicRainController = null;
let activeUmbraWaveController = null;
let lastUmbraPomState = { running: null, mode: null };
let umbraPulseTimer = null;
const flipCleanupTimers = new Map();

function createUmbraWaveController(canvas) {
  const ctx = canvas?.getContext?.("2d");
  if (!ctx) return null;

  let rafId = null;
  let ro = null;
  let destroyed = false;
  let paused = false;
  let width = 0;
  let height = 0;
  let baselineY = 0;
  let phase = 0;
  let lastTs = 0;

  let targetRunning = false;
  let targetBreak = false;
  let targetProgress = 0;
  let smoothAmp = 0.65;
  let smoothSpeed = 0.34;
  let smoothWarmth = 0.0;
  let smoothAudio = 0.0;
  let freqBuffer = null;

  const layers = [
    { amp: 26, freq: 1.45, speed: 0.34, offset: 0.0, alpha: 0.24, lineWidth: 1.5, stroke: "primary", fillAlpha: 0.05 },
    { amp: 18, freq: 2.05, speed: -0.26, offset: 1.7, alpha: 0.42, lineWidth: 1.75, stroke: "warm", fillAlpha: 0.03 },
    { amp: 13, freq: 2.75, speed: 0.44, offset: 3.1, alpha: 0.62, lineWidth: 1.4, stroke: "gold", fillAlpha: 0.0 },
    { amp: 34, freq: 1.12, speed: 0.19, offset: 4.4, alpha: 0.18, lineWidth: 1.2, stroke: "primary", fillAlpha: 0.022 },
    { amp: 9, freq: 3.4, speed: -0.38, offset: 2.4, alpha: 0.34, lineWidth: 1.0, stroke: "gold", fillAlpha: 0.0 },
  ];

  const updateBaseline = () => {
    const timeEl = document.getElementById("pom-page-time");
    if (timeEl) {
      const cRect = canvas.getBoundingClientRect();
      const tRect = timeEl.getBoundingClientRect();
      if (cRect.height > 0 && tRect.height > 0) {
        baselineY = Math.max(
          height * 0.28,
          Math.min(height * 0.72, (tRect.top - cRect.top) + tRect.height * 0.72)
        );
        return;
      }
    }
    baselineY = height * 0.48;
  };

  const sampleMusicEnergy = () => {
    const audioEl = document.getElementById("audio-element");
    const analyser = typeof window !== "undefined" ? window.__aetherAudioAnalyser : null;
    if (analyser && typeof analyser.getByteFrequencyData === "function") {
      try {
        const binCount = analyser.frequencyBinCount || 64;
        if (!freqBuffer || freqBuffer.length !== binCount) {
          freqBuffer = new Uint8Array(binCount);
        }
        analyser.getByteFrequencyData(freqBuffer);
        const end = Math.min(freqBuffer.length, Math.max(12, Math.floor(freqBuffer.length * 0.45)));
        let sum = 0;
        for (let i = 0; i < end; i += 1) sum += freqBuffer[i];
        return Math.max(0, Math.min(1, sum / (end * 255)));
      } catch {
        // Fallback to read-only audio element state
      }
    }
    const musicPlaying = Boolean(
      audioEl &&
        !audioEl.paused &&
        !audioEl.ended &&
        audioEl.readyState >= 2 &&
        audioEl.volume > 0
    );
    if (!musicPlaying) return 0;
    const t = Number(audioEl.currentTime) || 0;
    const vol = Math.max(0.18, Math.min(1, Number(audioEl.volume) || 0.7));
    const cadence =
      0.56 +
      Math.sin(t * 2.15) * 0.16 +
      Math.sin(t * 4.7) * 0.1 +
      Math.cos(t * 0.85) * 0.08;
    return Math.max(0, Math.min(1, cadence * vol));
  };

  const resize = () => {
    if (destroyed) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || window.innerWidth));
    const h = Math.max(200, Math.round(rect.height || window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = w;
    height = h;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    updateBaseline();
  };

  const makeGradient = (strokeType, alpha) => {
    const grad = ctx.createLinearGradient(0, 0, width, 0);
    const core =
      strokeType === "gold"
        ? `rgba(255, 184, 77, ${alpha.toFixed(3)})`
        : strokeType === "warm"
          ? `rgba(232, 174, 86, ${alpha.toFixed(3)})`
          : `rgba(212, 163, 89, ${alpha.toFixed(3)})`;
    const edge =
      strokeType === "gold"
        ? `rgba(255, 184, 77, ${(alpha * 0.28).toFixed(3)})`
        : `rgba(212, 163, 89, ${(alpha * 0.24).toFixed(3)})`;
    grad.addColorStop(0, "rgba(212, 163, 89, 0)");
    grad.addColorStop(0.1, edge);
    grad.addColorStop(0.34, core);
    grad.addColorStop(0.5, `rgba(255, 200, 118, ${Math.min(0.92, alpha * 1.15).toFixed(3)})`);
    grad.addColorStop(0.66, core);
    grad.addColorStop(0.9, edge);
    grad.addColorStop(1, "rgba(212, 163, 89, 0)");
    return grad;
  };

  const drawFrame = () => {
    if (width <= 0 || height <= 0) return;
    ctx.clearRect(0, 0, width, height);

    const midY = baselineY || height * 0.48;
    const breath = 1 + Math.sin(phase * 0.62) * 0.08 + smoothWarmth * 0.05;
    const ampScale = smoothAmp * breath + smoothAudio * 0.72;

    // Wide unclipped radial aura spanning the full viewport canvas (zero edge banding)
    const auraRadius = Math.max(220, Math.min(width * 0.46, height * 0.48));
    const aura = ctx.createRadialGradient(width * 0.5, midY, 12, width * 0.5, midY, auraRadius);
    const auraAlpha = 0.065 + (targetRunning ? 0.032 : 0) + smoothAudio * 0.05 + Math.sin(phase * 0.5) * 0.012;
    aura.addColorStop(0, `rgba(212, 163, 89, ${auraAlpha.toFixed(3)})`);
    aura.addColorStop(0.45, `rgba(212, 163, 89, ${(auraAlpha * 0.34).toFixed(3)})`);
    aura.addColorStop(1, "rgba(212, 163, 89, 0)");
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, width, height);

    const steps = Math.max(64, Math.min(128, Math.round(width / 11)));
    const stepX = width / steps;

    for (let li = 0; li < layers.length; li += 1) {
      const layer = layers[li];
      const breakStretch = targetBreak ? 0.84 : 1.0;
      const pts = [];

      for (let i = 0; i <= steps; i += 1) {
        const u = i / steps;
        const x = i * stepX;
        const env = Math.pow(Math.sin(u * Math.PI), 1.32);
        const w1 = Math.sin(u * Math.PI * 2 * layer.freq * breakStretch + phase * layer.speed + layer.offset);
        const w2 = Math.sin(u * Math.PI * 2 * (layer.freq * 0.52) - phase * (layer.speed * 0.62) + layer.offset * 1.4);
        const w3 = Math.cos(u * Math.PI * 2 * (layer.freq * 1.85) + phase * (layer.speed * 0.38));
        const y = midY + (w1 * 0.62 + w2 * 0.28 + w3 * 0.1) * layer.amp * ampScale * env;
        pts.push([x, y]);
      }

      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i += 1) {
        const xc = (pts[i][0] + pts[i + 1][0]) * 0.5;
        const yc = (pts[i][1] + pts[i + 1][1]) * 0.5;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);

      if (layer.fillAlpha > 0) {
        ctx.save();
        ctx.lineTo(width, midY + 72);
        ctx.lineTo(0, midY + 72);
        ctx.closePath();
        const fillGrad = ctx.createLinearGradient(0, midY - 46, 0, midY + 74);
        const fAlpha = layer.fillAlpha * (0.8 + smoothWarmth * 0.3 + smoothAudio * 0.45 + targetProgress * 0.16);
        fillGrad.addColorStop(0, `rgba(255, 184, 77, ${(fAlpha * 0.85).toFixed(3)})`);
        fillGrad.addColorStop(0.55, `rgba(212, 163, 89, ${(fAlpha * 0.28).toFixed(3)})`);
        fillGrad.addColorStop(1, "rgba(212, 163, 89, 0)");
        ctx.fillStyle = fillGrad;
        ctx.fill();
        ctx.restore();

        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length - 1; i += 1) {
          const xc = (pts[i][0] + pts[i + 1][0]) * 0.5;
          const yc = (pts[i][1] + pts[i + 1][1]) * 0.5;
          ctx.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc);
        }
        ctx.lineTo(last[0], last[1]);
      }

      const strokeAlpha = layer.alpha * (targetRunning ? 1.0 : 0.72) + smoothAudio * 0.16;
      ctx.strokeStyle = makeGradient(layer.stroke, Math.min(0.95, strokeAlpha));
      ctx.lineWidth = layer.lineWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  };

  const stopLoop = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastTs = 0;
  };

  const tick = (ts) => {
    if (destroyed || paused || document.hidden) {
      rafId = null;
      return;
    }
    if (lastTs === 0) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;

    const musicEnergy = sampleMusicEnergy();
    const audioLerp = Math.min(1, dt * (musicEnergy > smoothAudio ? 4.2 : 1.8));
    smoothAudio += (musicEnergy - smoothAudio) * audioLerp;

    const goalSpeed = (targetRunning ? (targetBreak ? 0.88 : 1.12) : 0.34) + smoothAudio * 0.78;
    const goalAmp = targetRunning ? (targetBreak ? 0.88 : 0.96) : 0.54;
    const goalWarmth = targetRunning ? 1.0 : 0.0;
    const lerp = Math.min(1, dt * 2.2);
    smoothSpeed += (goalSpeed - smoothSpeed) * lerp;
    smoothAmp += (goalAmp - smoothAmp) * lerp;
    smoothWarmth += (goalWarmth - smoothWarmth) * lerp;

    phase += dt * smoothSpeed;
    drawFrame();
    rafId = requestAnimationFrame(tick);
  };

  const startLoop = () => {
    if (destroyed || paused || document.hidden) return;
    if (prefersReducedMotion()) {
      stopLoop();
      drawFrame();
      return;
    }
    if (rafId === null) {
      lastTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  };

  const onVisibility = () => {
    if (document.hidden) {
      stopLoop();
    } else if (!paused && !destroyed) {
      startLoop();
    }
  };

  const onResize = () => {
    resize();
    if (prefersReducedMotion() || paused) {
      drawFrame();
    }
  };

  resize();
  drawFrame();
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(onResize);
    ro.observe(canvas);
  }
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", onVisibility);
  startLoop();

  return {
    setState({ running, isBreak, progress }) {
      targetRunning = Boolean(running);
      targetBreak = Boolean(isBreak);
      targetProgress = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
      if (prefersReducedMotion()) {
        drawFrame();
      }
    },
    refreshLayout() {
      resize();
      drawFrame();
    },
    pause() {
      paused = true;
      stopLoop();
    },
    resume() {
      if (destroyed) return;
      paused = false;
      resize();
      startLoop();
    },
    destroy() {
      destroyed = true;
      paused = true;
      stopLoop();
      ro?.disconnect();
      ro = null;
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

function computeUmbraCycleInfo(snap) {
  const completed = Math.max(0, Number(snap?.completedCycles) || 0);
  if (completed > 0 && completed % 4 === 0 && snap?.mode === "break") {
    return { current: 4, completedCount: 4 };
  }
  const completedCount = completed % 4;
  return { current: completedCount + 1, completedCount };
}

function renderUmbraCyclesTrackHtml(snap) {
  const { current, completedCount } = computeUmbraCycleInfo(snap);
  const items = [];
  for (let i = 1; i <= 4; i += 1) {
    const isDone = i <= completedCount;
    const isCurrent = i === current && !isDone;
    items.push(
      `<span class="pom-umbra-cycle-node${isDone ? " is-done" : ""}${isCurrent ? " is-current" : ""}" data-cycle-idx="${i}" aria-hidden="true"></span>`
    );
    if (i < 4) {
      items.push(
        `<span class="pom-umbra-cycle-line${i < current || i <= completedCount ? " is-done" : ""}" data-line-idx="${i}" aria-hidden="true"></span>`
      );
    }
  }
  return `
    <span id="pom-umbra-cycle-label" class="pom-umbra-cycle-label">Ciclo ${current} de 4</span>
    <div class="pom-umbra-cycle-track" role="img" aria-label="Ciclo ${current} de 4">
      ${items.join("")}
    </div>
  `;
}

function syncUmbraCycles(snap) {
  const { current, completedCount } = computeUmbraCycleInfo(snap);
  const label = document.getElementById("pom-umbra-cycle-label");
  if (label) {
    label.textContent = `Ciclo ${current} de 4`;
  }
  const track = document.querySelector(".pom-umbra-cycle-track");
  if (track) {
    track.setAttribute("aria-label", `Ciclo ${current} de 4`);
    track.querySelectorAll(".pom-umbra-cycle-node").forEach((node) => {
      const i = Number(node.dataset.cycleIdx);
      const isDone = i <= completedCount;
      const isCurrent = i === current && !isDone;
      node.classList.toggle("is-done", isDone);
      node.classList.toggle("is-current", isCurrent);
    });
    track.querySelectorAll(".pom-umbra-cycle-line").forEach((line) => {
      const i = Number(line.dataset.lineIdx);
      line.classList.toggle("is-done", i < current || i <= completedCount);
    });
  }
}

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

export function syncPomodoroBackdrop(visible) {
  if (!visible) {
    activeLiliesController?.pause();
    activeClassicRainController?.pause();
    activeUmbraWaveController?.pause();
    return;
  }
  if (isClassicShelfTheme()) {
    activeLiliesController?.pause();
    activeUmbraWaveController?.pause();
    const rainCanvas = document.getElementById("pom-classic-rain-canvas");
    if (rainCanvas) {
      if (!activeClassicRainController || !rainCanvas.dataset.rainBound) {
        activeClassicRainController?.destroy();
        rainCanvas.dataset.rainBound = "1";
        activeClassicRainController = createClassicPomodoroRain(rainCanvas);
      } else {
        activeClassicRainController.resume();
      }
      activeClassicRainController.setRunning(Boolean(pomodoro.snapshot().running));
    }
    return;
  }
  if (isUmbraTheme()) {
    activeLiliesController?.pause();
    activeClassicRainController?.pause();
    const waveCanvas = document.getElementById("pom-umbra-wave-canvas");
    if (waveCanvas) {
      if (!activeUmbraWaveController || !waveCanvas.dataset.waveBound) {
        activeUmbraWaveController?.destroy();
        waveCanvas.dataset.waveBound = "1";
        activeUmbraWaveController = createUmbraWaveController(waveCanvas);
      } else {
        activeUmbraWaveController.resume();
      }
      const snap = pomodoro.snapshot();
      activeUmbraWaveController?.setState({
        running: Boolean(snap.running),
        isBreak: snap.mode === "break",
        progress: snap.progress,
      });
    }
    return;
  }
  activeClassicRainController?.pause();
  activeUmbraWaveController?.pause();
  const canvas = document.getElementById("pomodoro-backdrop-canvas");
  if (!canvas) return;
  if (!activeLiliesController) {
    activeLiliesController = createPomodoroLilies(canvas);
  } else {
    activeLiliesController.resume();
  }
}

export function destroyPomodoroView() {
  activeLiliesController?.pause();
  activeClassicRainController?.destroy();
  activeClassicRainController = null;
  activeUmbraWaveController?.destroy();
  activeUmbraWaveController = null;
  if (umbraPulseTimer) {
    clearTimeout(umbraPulseTimer);
    umbraPulseTimer = null;
  }
}

function splitClockDigits(formatted) {
  const clean = String(formatted || "25:00").replace(/\s+/g, "");
  const [mm = "25", ss = "00"] = clean.split(":");
  const m = mm.padStart(2, "0").slice(-2);
  const s = ss.padStart(2, "0").slice(-2);
  return [m[0], m[1], s[0], s[1]];
}

// Unified physical 3D split-flap card structure for ALL digits 0-9 (including 8)
function renderFlipSlotInner(digit, prevDigit = null) {
  const next = String(digit ?? "0").slice(-1);
  const prev = prevDigit !== null ? String(prevDigit).slice(-1) : null;
  const shouldFlip = prev !== null && prev !== next && !prefersReducedMotion();

  return `
    <div class="pom-flap-card${shouldFlip ? " is-flipping" : ""}" aria-label="${next}">
      <div class="pom-flap-half is-top"><span class="pom-flap-glyph">${next}</span></div>
      <div class="pom-flap-half is-bottom"><span class="pom-flap-glyph">${shouldFlip ? prev : next}</span></div>
      ${
        shouldFlip
          ? `
            <div class="pom-flap-leaf is-top" aria-hidden="true"><span class="pom-flap-glyph">${prev}</span></div>
            <div class="pom-flap-leaf is-bottom" aria-hidden="true"><span class="pom-flap-glyph">${next}</span></div>
          `
          : ""
      }
      <span class="pom-flap-split" aria-hidden="true"></span>
      <span class="pom-flap-hinge pom-flap-hinge-l" aria-hidden="true"></span>
      <span class="pom-flap-hinge pom-flap-hinge-r" aria-hidden="true"></span>
    </div>
  `;
}

function updateFlipSlot(el, nextDigit) {
  if (!el) return;
  const prevDigit = el.dataset.digit;
  if (prevDigit === nextDigit) return;
  el.dataset.digit = nextDigit;

  const existingTimer = flipCleanupTimers.get(el.id);
  if (existingTimer) {
    clearTimeout(existingTimer);
    flipCleanupTimers.delete(el.id);
  }

  el.innerHTML = renderFlipSlotInner(nextDigit, prevDigit || null);
  if (prevDigit && prevDigit !== nextDigit && !prefersReducedMotion()) {
    const tid = setTimeout(() => {
      if (el.dataset.digit === nextDigit) {
        el.innerHTML = renderFlipSlotInner(nextDigit, null);
      }
      flipCleanupTimers.delete(el.id);
    }, 430);
    flipCleanupTimers.set(el.id, tid);
  }
}

function openPomodoroSettingsModal(actions) {
  const backdrop = document.getElementById("modal-backdrop");
  const titleEl = document.getElementById("modal-title");
  const bodyEl = document.getElementById("modal-body");
  if (!backdrop || !titleEl || !bodyEl) {
    actions?.navigate?.("settings");
    return;
  }

  const snap = pomodoro.snapshot();
  titleEl.textContent = "Tiempos y alarma suave";
  bodyEl.innerHTML = `
    <div class="pom-modal-form">
      <div class="pom-modal-grid">
        <label class="pom-modal-field">
          <span>Enfoque (min)</span>
          <input id="pom-modal-focus" class="pom-min-input" type="number" min="1" max="120" value="${snap.focusMinutes}" />
        </label>
        <label class="pom-modal-field">
          <span>Descanso (min)</span>
          <input id="pom-modal-break" class="pom-min-input" type="number" min="1" max="60" value="${snap.breakMinutes}" />
        </label>
      </div>
      <div class="pom-modal-sounds">
        <span class="pom-sound-label">Alarma suave</span>
        <div class="pill-choice-row">
          ${POMODORO_SOUNDS.map(
            (snd) => `
              <button
                class="pill-choice pom-modal-sound-btn ${snap.alarmSound === snd.id ? "active" : ""}"
                type="button"
                data-sound-id="${escapeHtml(snd.id)}"
                aria-pressed="${snap.alarmSound === snd.id ? "true" : "false"}"
              >${escapeHtml(snd.label)}</button>
            `
          ).join("")}
        </div>
      </div>
      <label class="switch-label pom-modal-pause-row">
        <span>Pausar música al finalizar enfoque</span>
        <button id="pom-modal-pause-music" class="switch-btn" type="button" role="switch" aria-checked="${snap.pauseMusicOnFinish ? "true" : "false"}"></button>
      </label>
      <div class="modal-actions">
        <button id="pom-modal-open-settings" class="btn btn-ghost btn-sm" type="button">Ir a Ajustes</button>
        <button id="pom-modal-save" class="btn btn-primary btn-sm" type="button">Aplicar</button>
      </div>
    </div>
  `;

  backdrop.classList.remove("hidden");

  bodyEl.querySelectorAll(".pom-modal-sound-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const soundId = btn.dataset.soundId;
      pomodoro.setAlarmSound(soundId);
      pomodoro.previewAlarm(soundId);
      bodyEl.querySelectorAll(".pom-modal-sound-btn").forEach((b) => {
        const active = b.dataset.soundId === soundId;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", active ? "true" : "false");
      });
    });
  });

  const pauseBtn = bodyEl.querySelector("#pom-modal-pause-music");
  pauseBtn?.addEventListener("click", () => {
    pomodoro.togglePauseMusicOnFinish();
    pauseBtn.setAttribute("aria-checked", pomodoro.snapshot().pauseMusicOnFinish ? "true" : "false");
  });

  bodyEl.querySelector("#pom-modal-save")?.addEventListener("click", () => {
    const fVal = Number(bodyEl.querySelector("#pom-modal-focus")?.value);
    const bVal = Number(bodyEl.querySelector("#pom-modal-break")?.value);
    if (Number.isFinite(fVal)) pomodoro.setFocusMinutes(fVal);
    if (Number.isFinite(bVal)) pomodoro.setBreakMinutes(bVal);
    backdrop.classList.add("hidden");
  });

  bodyEl.querySelector("#pom-modal-open-settings")?.addEventListener("click", () => {
    backdrop.classList.add("hidden");
    actions?.navigate?.("settings");
  });
}

export function syncPomodoroPageUi(snap) {
  const timeEl = document.getElementById("pom-page-time");
  if (timeEl) {
    timeEl.textContent = snap.formatted;
  }

  const [d0, d1, d2, d3] = splitClockDigits(snap.formatted);
  const digitIds = ["pom-flip-m1", "pom-flip-m2", "pom-flip-s1", "pom-flip-s2"];
  const digitVals = [d0, d1, d2, d3];
  for (let i = 0; i < digitIds.length; i += 1) {
    const el = document.getElementById(digitIds[i]);
    if (el) updateFlipSlot(el, digitVals[i]);
  }

  const statusEl = document.getElementById("pom-page-status");
  if (statusEl) {
    const modeLabel = snap.mode === "break" ? "Tiempo de descanso" : "Sesión de enfoque";
    const cycleSuffix = snap.completedCycles > 0 ? ` · ${snap.completedCycles} completados` : "";
    statusEl.textContent = `${modeLabel}${cycleSuffix}`;
  }

  const btnFocus = document.getElementById("pom-page-mode-focus");
  const btnBreak = document.getElementById("pom-page-mode-break");
  const pageEl = document.getElementById("pom-page");
  const isClassic = pageEl?.dataset.themeMode === "classic";
  const isUmbra = pageEl?.dataset.themeMode === "umbra";

  if (btnFocus) {
    if (isUmbra) {
      btnFocus.textContent = `Enfoque · ${snap.focusMinutes} min`;
      btnFocus.setAttribute("aria-selected", snap.mode === "focus" ? "true" : "false");
    } else if (!isClassic) {
      const labelEl = btnFocus.querySelector(".pom-mode-label") || btnFocus;
      labelEl.textContent = `Enfoque · ${snap.focusMinutes} min`;
      btnFocus.setAttribute("aria-selected", snap.mode === "focus" ? "true" : "false");
    } else {
      btnFocus.setAttribute("aria-pressed", snap.mode === "focus" ? "true" : "false");
    }
    btnFocus.classList.toggle("active", snap.mode === "focus");
  }
  if (btnBreak) {
    if (isUmbra) {
      btnBreak.textContent = `Descanso · ${snap.breakMinutes} min`;
      btnBreak.setAttribute("aria-selected", snap.mode === "break" ? "true" : "false");
    } else if (!isClassic) {
      const labelEl = btnBreak.querySelector(".pom-mode-label") || btnBreak;
      labelEl.textContent = `Descanso · ${snap.breakMinutes} min`;
      btnBreak.setAttribute("aria-selected", snap.mode === "break" ? "true" : "false");
    } else {
      btnBreak.setAttribute("aria-pressed", snap.mode === "break" ? "true" : "false");
    }
    btnBreak.classList.toggle("active", snap.mode === "break");
  }
  if (!isClassic && !isUmbra && pageEl) {
    syncLiquidTabPills(pageEl);
  }

  const isRunning = Boolean(snap.running);
  const isPaused = !isRunning && snap.remainingSec < snap.totalSec;
  const isIdle = !isRunning && !isPaused;

  if (isClassic) {
    // 3 amber pilot LEDs tied to physical clock state
    document.getElementById("pom-led-start")?.classList.toggle("is-on", isRunning);
    document.getElementById("pom-led-pause")?.classList.toggle("is-on", isPaused);
    document.getElementById("pom-led-reset")?.classList.toggle("is-on", isIdle);

    // Rotary mode selector knob: left (25 min) vs right (5 min) + dedicated mode LEDs
    document.getElementById("pom-led-mode-focus")?.classList.toggle("is-on", snap.mode === "focus");
    document.getElementById("pom-led-mode-break")?.classList.toggle("is-on", snap.mode === "break");
    const knobBtn = document.getElementById("pom-mode-knob");
    if (knobBtn) {
      knobBtn.classList.toggle("is-focus", snap.mode === "focus");
      knobBtn.classList.toggle("is-break", snap.mode === "break");
      knobBtn.setAttribute("aria-pressed", snap.mode === "break" ? "true" : "false");
    }
    activeClassicRainController?.setRunning(isRunning);
  } else if (isUmbra) {
    const eyebrowEl = document.getElementById("pom-umbra-eyebrow");
    if (eyebrowEl) {
      eyebrowEl.textContent = snap.mode === "break" ? "TIEMPO DE DESCANSO" : "SESIÓN DE ENFOQUE";
    }
    const liveTextEl = document.getElementById("pom-umbra-live-text");
    if (liveTextEl) {
      if (snap.mode === "break") {
        liveTextEl.textContent = isPaused ? "DESCANSO EN PAUSA" : "DESCANSO ACTIVO";
      } else {
        liveTextEl.textContent = isPaused ? "EN PAUSA" : "ENFOQUE ACTIVO";
      }
    }
    const btnStart = document.getElementById("pom-page-start");
    const btnPause = document.getElementById("pom-page-pause");
    if (btnStart) {
      btnStart.disabled = isRunning;
      btnStart.textContent = isRunning ? "En curso" : "Iniciar";
    }
    if (btnPause) {
      btnPause.disabled = !isRunning;
    }
    syncUmbraCycles(snap);
    activeUmbraWaveController?.setState({
      running: isRunning,
      isBreak: snap.mode === "break",
      progress: snap.progress,
    });

    const stateChanged =
      lastUmbraPomState.running !== null &&
      (lastUmbraPomState.running !== isRunning || lastUmbraPomState.mode !== snap.mode);
    lastUmbraPomState = { running: isRunning, mode: snap.mode };
    if (stateChanged && !prefersReducedMotion()) {
      const glowEl = document.getElementById("pom-umbra-glow");
      if (glowEl) {
        glowEl.classList.remove("is-state-pulse");
        void glowEl.offsetWidth;
        glowEl.classList.add("is-state-pulse");
        if (umbraPulseTimer) clearTimeout(umbraPulseTimer);
        umbraPulseTimer = setTimeout(() => {
          glowEl.classList.remove("is-state-pulse");
          umbraPulseTimer = null;
        }, 900);
      }
    }
  } else {
    const btnStart = document.getElementById("pom-page-start");
    const btnPause = document.getElementById("pom-page-pause");
    if (btnStart) {
      btnStart.disabled = isRunning;
      btnStart.textContent = isRunning ? "En curso" : "Iniciar";
    }
    if (btnPause) {
      btnPause.disabled = !isRunning;
    }
    syncUmbraCycles(snap);
  }

  if (pageEl) {
    pageEl.classList.toggle("is-running", isRunning);
    pageEl.classList.toggle("is-paused", isPaused);
    pageEl.classList.toggle("is-break", snap.mode === "break");
  }
}

export function renderPomodoroView(container, actions) {
  const isClassic = isClassicShelfTheme();
  const isUmbra = isUmbraTheme();
  const modeTag = isClassic ? "classic" : isUmbra ? "umbra" : "base";
  syncPomodoroBackdrop(!state.miniMode);

  const snap = pomodoro.snapshot();
  const immersiveLabel = state.immersiveMode ? "Salir de pantalla completa" : "Pantalla completa";
  const existingPage = container.querySelector("#pom-page");

  if (existingPage && existingPage.dataset.themeMode === modeTag) {
    syncPomodoroPageUi(snap);
    const fsBtn = container.querySelector("#pom-immersive-btn");
    if (fsBtn) {
      fsBtn.setAttribute("aria-pressed", state.immersiveMode ? "true" : "false");
      fsBtn.innerHTML = `
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9">
          ${
            state.immersiveMode
              ? `<path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />`
              : `<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />`
          }
        </svg>
        <span>${immersiveLabel}</span>
      `;
    }
    if (isUmbra) {
      requestAnimationFrame(() => activeUmbraWaveController?.refreshLayout?.());
    }
    return;
  }

  if (isClassic) {
    const [d0, d1, d2, d3] = splitClockDigits(snap.formatted);
    const isRunning = Boolean(snap.running);
    const isPaused = !isRunning && snap.remainingSec < snap.totalSec;
    const isIdle = !isRunning && !isPaused;

    container.innerHTML = `
      <div id="pom-page" class="pom-page pom-classic-scene ${isRunning ? "is-running" : ""} ${snap.mode === "break" ? "is-break" : ""}" data-theme-mode="classic">
        <div class="pom-classic-topbar">
          <button id="pom-immersive-btn" class="btn btn-ghost btn-sm pom-fullscreen-pill" type="button" aria-pressed="${state.immersiveMode ? "true" : "false"}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9">
              ${
                state.immersiveMode
                  ? `<path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />`
                  : `<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />`
              }
            </svg>
            <span>${immersiveLabel}</span>
          </button>
        </div>

        <div class="pom-classic-photo-stage">
          <div class="pom-classic-window-bg" aria-hidden="true">
            <div class="pom-classic-window-fallback"></div>
            <canvas id="pom-classic-rain-canvas" class="pom-classic-rain-canvas"></canvas>
          </div>

          <img class="pom-scene-fg-img" src="/assets/classic-shelf/parts/pomodoro-scene-fg.png?v=2" alt="" draggable="false" />

          <!-- Live 3D flip-clock digits mapped over the 4 bays of PmodoroNuevaVersion.jpeg -->
          <div class="pom-flip-slot pom-slot-m1" id="pom-flip-m1" data-digit="${d0}">${renderFlipSlotInner(d0)}</div>
          <div class="pom-flip-slot pom-slot-m2" id="pom-flip-m2" data-digit="${d1}">${renderFlipSlotInner(d1)}</div>
          <div class="pom-flip-slot pom-slot-s1" id="pom-flip-s1" data-digit="${d2}">${renderFlipSlotInner(d2)}</div>
          <div class="pom-flip-slot pom-slot-s2" id="pom-flip-s2" data-digit="${d3}">${renderFlipSlotInner(d3)}</div>

          <!-- 3 miniature warm amber state pilot LEDs + 2 mode pilot LEDs -->
          <span id="pom-led-start" class="pom-pilot-led pom-led-start${isRunning ? " is-on" : ""}" aria-hidden="true"></span>
          <span id="pom-led-pause" class="pom-pilot-led pom-led-pause${isPaused ? " is-on" : ""}" aria-hidden="true"></span>
          <span id="pom-led-reset" class="pom-pilot-led pom-led-reset${isIdle ? " is-on" : ""}" aria-hidden="true"></span>
          <span id="pom-led-mode-focus" class="pom-pilot-led pom-led-mode-focus${snap.mode === "focus" ? " is-on" : ""}" aria-hidden="true"></span>
          <span id="pom-led-mode-break" class="pom-pilot-led pom-led-mode-break${snap.mode === "break" ? " is-on" : ""}" aria-hidden="true"></span>

          <!-- Tight circular interactive zones for brass pushbuttons (no rectangular boxes, no tooltips) -->
          <button id="pom-page-start" class="pom-round-btn pom-hit-start" type="button"></button>
          <button id="pom-page-pause" class="pom-round-btn pom-hit-pause" type="button"></button>
          <button id="pom-page-reset" class="pom-round-btn pom-hit-reset" type="button"></button>

          <!-- Mechanical rotary mode selector (25 min left / 5 min right, no tooltips) -->
          <button id="pom-page-mode-focus" class="pom-plaque-hit pom-hit-mode-focus${snap.mode === "focus" ? " active" : ""}" type="button" aria-pressed="${snap.mode === "focus" ? "true" : "false"}"></button>
          <button id="pom-mode-knob" class="pom-mode-knob-btn ${snap.mode === "break" ? "is-break" : "is-focus"}" type="button" aria-pressed="${snap.mode === "break" ? "true" : "false"}">
            <img class="pom-knob-img" src="/assets/classic-shelf/parts/pomodoro-knob.png" alt="" draggable="false" />
            <span class="pom-knob-pip" aria-hidden="true"></span>
          </button>
          <button id="pom-page-mode-break" class="pom-plaque-hit pom-hit-mode-break${snap.mode === "break" ? " active" : ""}" type="button" aria-pressed="${snap.mode === "break" ? "true" : "false"}"></button>

          <!-- Bottom interactive plaque opening the times & soft alarm modal -->
          <button id="pom-page-settings" class="pom-plaque-hit pom-hit-settings" type="button"></button>
        </div>
      </div>
    `;

    const rainCanvas = container.querySelector("#pom-classic-rain-canvas");
    if (rainCanvas) {
      activeClassicRainController?.destroy();
      rainCanvas.dataset.rainBound = "1";
      activeClassicRainController = createClassicPomodoroRain(rainCanvas);
      activeClassicRainController.setRunning(isRunning);
    }

    container.querySelector("#pom-mode-knob")?.addEventListener("click", () => {
      const cur = pomodoro.snapshot().mode;
      pomodoro.setMode(cur === "break" ? "focus" : "break");
    });

    container.querySelector("#pom-page-mode-focus")?.addEventListener("click", () => pomodoro.setMode("focus"));
    container.querySelector("#pom-page-mode-break")?.addEventListener("click", () => pomodoro.setMode("break"));
    container.querySelector("#pom-page-start")?.addEventListener("click", () => pomodoro.start());
    container.querySelector("#pom-page-pause")?.addEventListener("click", () => pomodoro.pause());
    container.querySelector("#pom-page-reset")?.addEventListener("click", () => pomodoro.reset());
    container.querySelector("#pom-immersive-btn")?.addEventListener("click", actions.toggleImmersiveMode);
    container.querySelector("#pom-page-settings")?.addEventListener("click", () => openPomodoroSettingsModal(actions));
    return;
  }

  if (isUmbra) {
    const isRunning = Boolean(snap.running);
    const isPaused = !isRunning && snap.remainingSec < snap.totalSec;
    const isBreak = snap.mode === "break";
    const eyebrowText = isBreak ? "TIEMPO DE DESCANSO" : "SESIÓN DE ENFOQUE";
    const liveText = isBreak
      ? isPaused
        ? "DESCANSO EN PAUSA"
        : "DESCANSO ACTIVO"
      : isPaused
        ? "EN PAUSA"
        : "ENFOQUE ACTIVO";

    activeUmbraWaveController?.destroy();
    activeUmbraWaveController = null;
    lastUmbraPomState = { running: isRunning, mode: snap.mode };

    container.innerHTML = `
      <div id="pom-page" class="pom-page pom-umbra-scene${isRunning ? " is-running" : ""}${isPaused ? " is-paused" : ""}${isBreak ? " is-break" : ""}" data-theme-mode="umbra">
        <div id="pom-umbra-glow" class="pom-umbra-glow" aria-hidden="true"></div>
        <canvas id="pom-umbra-wave-canvas" class="pom-umbra-wave-canvas" aria-hidden="true"></canvas>

        <div class="pom-umbra-topbar">
          <div class="pom-umbra-topbar-left"></div>
          <div class="pom-umbra-mode-switch" role="tablist" aria-label="Modo del temporizador">
            <button
              id="pom-page-mode-focus"
              class="pom-umbra-mode-tab${!isBreak ? " active" : ""}"
              type="button"
              role="tab"
              aria-selected="${!isBreak ? "true" : "false"}"
            >Enfoque · ${snap.focusMinutes} min</button>
            <button
              id="pom-page-mode-break"
              class="pom-umbra-mode-tab${isBreak ? " active" : ""}"
              type="button"
              role="tab"
              aria-selected="${isBreak ? "true" : "false"}"
            >Descanso · ${snap.breakMinutes} min</button>
          </div>
          <div class="pom-umbra-topbar-right">
            <button id="pom-immersive-btn" class="pom-umbra-fs-btn" type="button" aria-pressed="${state.immersiveMode ? "true" : "false"}">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85">
                ${
                  state.immersiveMode
                    ? `<path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />`
                    : `<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />`
                }
              </svg>
              <span>${immersiveLabel}</span>
            </button>
          </div>
        </div>

        <div class="pom-umbra-stage">
          <div class="pom-umbra-heading">
            <div id="pom-umbra-eyebrow" class="pom-umbra-eyebrow">${eyebrowText}</div>
            <div id="pom-umbra-live-tag" class="pom-umbra-live-tag">
              <span class="pom-umbra-live-dot" aria-hidden="true"></span>
              <span id="pom-umbra-live-text">${liveText}</span>
            </div>
          </div>

          <div class="pom-umbra-clock-wrap">
            <div id="pom-page-time" class="pom-umbra-time">${snap.formatted}</div>
          </div>

          <div class="pom-umbra-controls">
            <button id="pom-page-start" class="pom-umbra-btn-primary" type="button" ${isRunning ? "disabled" : ""}>
              ${isRunning ? "En curso" : "Iniciar"}
            </button>
            <button id="pom-page-pause" class="pom-umbra-btn-secondary" type="button" ${!isRunning ? "disabled" : ""}>
              Pausar
            </button>
            <button id="pom-page-reset" class="pom-umbra-btn-secondary" type="button">
              Reiniciar
            </button>
            <button id="pom-page-settings" class="pom-umbra-btn-icon" type="button" aria-label="Configurar tiempos y alarma suave">
              <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 .92-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
              </svg>
            </button>
          </div>

          <div class="pom-umbra-cycles">
            ${renderUmbraCyclesTrackHtml(snap)}
          </div>
        </div>
      </div>
    `;

    const waveCanvas = container.querySelector("#pom-umbra-wave-canvas");
    if (waveCanvas) {
      waveCanvas.dataset.waveBound = "1";
      activeUmbraWaveController = createUmbraWaveController(waveCanvas);
      activeUmbraWaveController?.setState({
        running: isRunning,
        isBreak,
        progress: snap.progress,
      });
    }

    container.querySelector("#pom-page-mode-focus")?.addEventListener("click", () => pomodoro.setMode("focus"));
    container.querySelector("#pom-page-mode-break")?.addEventListener("click", () => pomodoro.setMode("break"));
    container.querySelector("#pom-page-start")?.addEventListener("click", () => pomodoro.start());
    container.querySelector("#pom-page-pause")?.addEventListener("click", () => pomodoro.pause());
    container.querySelector("#pom-page-reset")?.addEventListener("click", () => pomodoro.reset());
    container.querySelector("#pom-immersive-btn")?.addEventListener("click", actions.toggleImmersiveMode);
    container.querySelector("#pom-page-settings")?.addEventListener("click", () => openPomodoroSettingsModal(actions));
    return;
  }

  // Base theme Pomodoro view (100% untouched)
  container.innerHTML = `
    <div id="pom-page" class="pom-page ${snap.running ? "is-running" : ""} ${snap.mode === "break" ? "is-break" : ""}" data-theme-mode="base">
      <div class="pom-page-topbar">
        <div class="pom-topbar-left"></div>
        <div class="pom-mode-switch" role="tablist" aria-label="Modo del temporizador">
          <button
            id="pom-page-mode-focus"
            class="pom-mode-tab ${snap.mode === "focus" ? "active" : ""}"
            type="button"
            role="tab"
            aria-selected="${snap.mode === "focus" ? "true" : "false"}"
          >Enfoque · ${snap.focusMinutes} min</button>
          <button
            id="pom-page-mode-break"
            class="pom-mode-tab ${snap.mode === "break" ? "active" : ""}"
            type="button"
            role="tab"
            aria-selected="${snap.mode === "break" ? "true" : "false"}"
          >Descanso · ${snap.breakMinutes} min</button>
        </div>
        <div class="pom-topbar-right">
          <button id="pom-immersive-btn" class="btn btn-ghost btn-sm" type="button" aria-pressed="${state.immersiveMode ? "true" : "false"}">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9">
              ${
                state.immersiveMode
                  ? `<path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />`
                  : `<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />`
              }
            </svg>
            <span>${immersiveLabel}</span>
          </button>
        </div>
      </div>

      <div class="pom-page-stage">
        <div id="pom-page-status" class="pom-page-status">
          ${snap.mode === "break" ? "Tiempo de descanso" : "Sesión de enfoque"}${snap.completedCycles > 0 ? ` · ${snap.completedCycles} completados` : ""}
        </div>
        <div id="pom-page-time" class="pom-page-time">${snap.formatted}</div>
        <div class="pom-page-controls">
          <button id="pom-page-start" class="btn btn-primary pom-action-btn" type="button" ${snap.running ? "disabled" : ""}>
            ${snap.running ? "En curso" : "Iniciar"}
          </button>
          <button id="pom-page-pause" class="btn btn-secondary pom-action-btn" type="button" ${!snap.running ? "disabled" : ""}>
            Pausar
          </button>
          <button id="pom-page-reset" class="btn btn-ghost pom-action-btn" type="button">
            Reiniciar
          </button>
          <button id="pom-page-settings" class="btn btn-ghost pom-settings-icon-btn" type="button" aria-label="Configurar tiempos y alarma suave">
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 .92-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
          </button>
        </div>
        <div class="pom-aether-cycles">
          ${renderUmbraCyclesTrackHtml(snap)}
        </div>
      </div>
    </div>
  `;

  container.querySelector("#pom-page-mode-focus")?.addEventListener("click", () => pomodoro.setMode("focus"));
  container.querySelector("#pom-page-mode-break")?.addEventListener("click", () => pomodoro.setMode("break"));
  container.querySelector("#pom-page-start")?.addEventListener("click", () => pomodoro.start());
  container.querySelector("#pom-page-pause")?.addEventListener("click", () => pomodoro.pause());
  container.querySelector("#pom-page-reset")?.addEventListener("click", () => pomodoro.reset());
  container.querySelector("#pom-immersive-btn")?.addEventListener("click", actions.toggleImmersiveMode);
  container.querySelector("#pom-page-settings")?.addEventListener("click", () => openPomodoroSettingsModal(actions));
}
