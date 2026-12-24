import { POMODORO_SOUNDS, pomodoro } from "../pomodoro.js";
import { createPomodoroLilies } from "../pomodoroLilies.js";
import { createClassicPomodoroRain } from "../pomodoroRain.js";
import { isClassicShelfTheme, state } from "../state.js";

let activeLiliesController = null;
let activeClassicRainController = null;
const flipCleanupTimers = new Map();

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
    return;
  }
  if (isClassicShelfTheme()) {
    activeLiliesController?.pause();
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
  activeClassicRainController?.pause();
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

  if (btnFocus) {
    if (!isClassic) {
      const labelEl = btnFocus.querySelector(".pom-mode-label") || btnFocus;
      labelEl.textContent = `Pomodoro · ${snap.focusMinutes} min`;
      btnFocus.setAttribute("aria-selected", snap.mode === "focus" ? "true" : "false");
    } else {
      btnFocus.setAttribute("aria-pressed", snap.mode === "focus" ? "true" : "false");
    }
    btnFocus.classList.toggle("active", snap.mode === "focus");
  }
  if (btnBreak) {
    if (!isClassic) {
      const labelEl = btnBreak.querySelector(".pom-mode-label") || btnBreak;
      labelEl.textContent = `Break · ${snap.breakMinutes} min`;
      btnBreak.setAttribute("aria-selected", snap.mode === "break" ? "true" : "false");
    } else {
      btnBreak.setAttribute("aria-pressed", snap.mode === "break" ? "true" : "false");
    }
    btnBreak.classList.toggle("active", snap.mode === "break");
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
  }

  if (pageEl) {
    pageEl.classList.toggle("is-running", isRunning);
    pageEl.classList.toggle("is-break", snap.mode === "break");
  }
}

export function renderPomodoroView(container, actions) {
  const isClassic = isClassicShelfTheme();
  const modeTag = isClassic ? "classic" : "base";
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
          >Pomodoro · ${snap.focusMinutes} min</button>
          <button
            id="pom-page-mode-break"
            class="pom-mode-tab ${snap.mode === "break" ? "active" : ""}"
            type="button"
            role="tab"
            aria-selected="${snap.mode === "break" ? "true" : "false"}"
          >Break · ${snap.breakMinutes} min</button>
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
        </div>
        <button id="pom-page-settings" class="pom-page-settings-link" type="button">
          Configurar tiempos y alarma suave
        </button>
      </div>
    </div>
  `;

  container.querySelector("#pom-page-mode-focus")?.addEventListener("click", () => pomodoro.setMode("focus"));
  container.querySelector("#pom-page-mode-break")?.addEventListener("click", () => pomodoro.setMode("break"));
  container.querySelector("#pom-page-start")?.addEventListener("click", () => pomodoro.start());
  container.querySelector("#pom-page-pause")?.addEventListener("click", () => pomodoro.pause());
  container.querySelector("#pom-page-reset")?.addEventListener("click", () => pomodoro.reset());
  container.querySelector("#pom-immersive-btn")?.addEventListener("click", actions.toggleImmersiveMode);
  container.querySelector("#pom-page-settings")?.addEventListener("click", () => actions.navigate("settings"));
}
