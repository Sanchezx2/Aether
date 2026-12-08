import { pomodoro } from "../pomodoro.js";
import { createPomodoroLilies } from "../pomodoroLilies.js";
import { state } from "../state.js";

let activeLiliesController = null;

export function destroyPomodoroView() {
  if (activeLiliesController) {
    activeLiliesController.destroy();
    activeLiliesController = null;
  }
}

export function syncPomodoroPageUi(snap) {
  const timeEl = document.getElementById("pom-page-time");
  if (timeEl) {
    timeEl.textContent = snap.formatted;
  }

  const statusEl = document.getElementById("pom-page-status");
  if (statusEl) {
    const modeLabel = snap.mode === "break" ? "Tiempo de descanso" : "Sesión de enfoque";
    const cycleSuffix = snap.completedCycles > 0 ? ` · ${snap.completedCycles} completados` : "";
    statusEl.textContent = `${modeLabel}${cycleSuffix}`;
  }

  const btnFocus = document.getElementById("pom-page-mode-focus");
  const btnBreak = document.getElementById("pom-page-mode-break");
  if (btnFocus) {
    btnFocus.textContent = `Pomodoro · ${snap.focusMinutes} min`;
    btnFocus.classList.toggle("active", snap.mode === "focus");
    btnFocus.setAttribute("aria-selected", snap.mode === "focus" ? "true" : "false");
  }
  if (btnBreak) {
    btnBreak.textContent = `Break · ${snap.breakMinutes} min`;
    btnBreak.classList.toggle("active", snap.mode === "break");
    btnBreak.setAttribute("aria-selected", snap.mode === "break" ? "true" : "false");
  }

  const btnStart = document.getElementById("pom-page-start");
  const btnPause = document.getElementById("pom-page-pause");
  if (btnStart) {
    btnStart.disabled = Boolean(snap.running);
    btnStart.textContent = snap.running ? "En curso" : "Iniciar";
  }
  if (btnPause) {
    btnPause.disabled = !snap.running;
  }

  const pageEl = document.getElementById("pom-page");
  if (pageEl) {
    pageEl.classList.toggle("is-running", Boolean(snap.running));
    pageEl.classList.toggle("is-break", snap.mode === "break");
  }
}

export function renderPomodoroView(container, actions) {
  const snap = pomodoro.snapshot();
  const immersiveLabel = state.immersiveMode ? "Salir de pantalla completa" : "Pantalla completa";
  const existingCanvas = container.querySelector("#pomodoro-page-canvas");

  if (existingCanvas) {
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

  destroyPomodoroView();

  container.innerHTML = `
    <div id="pom-page" class="pom-page ${snap.running ? "is-running" : ""} ${snap.mode === "break" ? "is-break" : ""}">
      <canvas id="pomodoro-page-canvas" class="pom-page-canvas" aria-hidden="true"></canvas>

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

  const canvas = container.querySelector("#pomodoro-page-canvas");
  activeLiliesController = createPomodoroLilies(canvas);

  container.querySelector("#pom-page-mode-focus")?.addEventListener("click", () => pomodoro.setMode("focus"));
  container.querySelector("#pom-page-mode-break")?.addEventListener("click", () => pomodoro.setMode("break"));
  container.querySelector("#pom-page-start")?.addEventListener("click", () => pomodoro.start());
  container.querySelector("#pom-page-pause")?.addEventListener("click", () => pomodoro.pause());
  container.querySelector("#pom-page-reset")?.addEventListener("click", () => pomodoro.reset());
  container.querySelector("#pom-immersive-btn")?.addEventListener("click", actions.toggleImmersiveMode);
  container.querySelector("#pom-page-settings")?.addEventListener("click", () => actions.navigate("settings"));
}
