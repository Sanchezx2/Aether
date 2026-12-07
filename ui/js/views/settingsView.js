import { pomodoro } from "../pomodoro.js";
import { THEME_PRESETS, state } from "../state.js";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getUpdaterUiMeta(upd) {
  const status = upd?.status || "pending";
  const isChecking = status === "running" || status === "pending";
  let dotClass = "warn";
  if (isChecking) {
    dotClass = "warn pulsing";
  } else if (status === "updated" || status === "up_to_date" || status === "managed_externally") {
    dotClass = "ok";
  } else if (status === "error") {
    dotClass = "err";
  }

  const labels = {
    pending: "yt-dlp: comprobando...",
    running: "yt-dlp: comprobando...",
    updated: "yt-dlp actualizado",
    up_to_date: "yt-dlp al día",
    managed_externally: "yt-dlp (WinGet)",
    timeout: "yt-dlp: tiempo agotado (modo local)",
    offline: "Sin red (modo local)",
    not_found: "Sin yt-dlp (modo local)",
    skipped: "Auto-actualización omitida",
    error: "yt-dlp: error (modo local)",
  };

  return {
    isChecking,
    dotClass,
    label: labels[status] || "Motor local listo",
    detail: upd?.message || "",
  };
}

export function renderSettingsView(container, actions) {
  const folder = state.appInfo?.config?.musicFolder || "Carpeta Música del sistema";
  const updMeta = getUpdaterUiMeta(state.updater);
  const pom = pomodoro.snapshot();
  const pauseChoices = [0, 3, 5, 10];
  const dismissedCount =
    (state.dismissedArtists?.length || 0) + (state.dismissedCards?.length || 0);

  const themeSwatchesHtml = THEME_PRESETS.map((preset) => {
    const active = state.theme === preset.id;
    return `
      <button
        class="theme-swatch-btn ${active ? "active" : ""}"
        type="button"
        data-theme-id="${escapeHtml(preset.id)}"
        aria-pressed="${active ? "true" : "false"}"
      >
        <span class="theme-dot" style="background:${escapeHtml(preset.swatch)};"></span>
        <span>${escapeHtml(preset.label)}</span>
      </button>
    `;
  }).join("");

  const pausePillsHtml = pauseChoices
    .map((sec) => {
      const active = Number(state.downloadPauseSec) === sec;
      return `
        <button
          class="pill-choice dl-pause-btn ${active ? "active" : ""}"
          type="button"
          data-pause-sec="${sec}"
          aria-pressed="${active ? "true" : "false"}"
        >${sec === 0 ? "Sin pausa" : `${sec} s`}</button>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="view-hero">
      <div>
        <h1>Ajustes</h1>
        <p>Apariencia, concentración, descargas, ventana flotante y sistema</p>
      </div>
    </div>

    <div class="settings-stack">
      <section class="settings-card">
        <div class="settings-card-main">
          <h2>Apariencia y temas</h2>
          <p class="settings-desc">Elige la paleta de color ambiental para los controles y detalles de la interfaz.</p>
          <div class="theme-swatches">
            ${themeSwatchesHtml}
          </div>
        </div>
      </section>

      <section class="settings-card">
        <div class="settings-card-main">
          <h2>Temporizador Pomodoro (25 / 5 min)</h2>
          <p class="settings-desc">Alterna bloques de concentración de 25 minutos y descansos de 5 minutos mientras escuchas música.</p>
          <div class="settings-status-line" style="margin-top:10px;">
            <label class="switch-label">
              <button
                id="pom-pause-music-toggle"
                class="switch-btn"
                role="switch"
                aria-checked="${pom.pauseMusicOnFinish ? "true" : "false"}"
              ></button>
              <span>Pausar música al terminar enfoque</span>
            </label>
          </div>
        </div>
        <div class="pomodoro-panel">
          <div class="pomodoro-clock-row">
            <span id="pom-clock-display" class="pomodoro-clock">${pom.formatted}</span>
            <div class="pomodoro-mode-pills">
              <button id="pom-mode-focus" class="pill-choice ${pom.mode === "focus" ? "active" : ""}" type="button">Enfoque 25m</button>
              <button id="pom-mode-break" class="pill-choice ${pom.mode === "break" ? "active" : ""}" type="button">Descanso 5m</button>
            </div>
          </div>
          <div class="settings-card-actions">
            <button id="pom-start-pause" class="btn btn-primary btn-sm" type="button">${pom.running ? "Pausar" : "Iniciar"}</button>
            <button id="pom-reset" class="btn btn-ghost btn-sm" type="button">Reiniciar</button>
          </div>
        </div>
      </section>

      <section class="settings-card">
        <div class="settings-card-main">
          <h2>Carpeta de música y cola de descargas</h2>
          <p class="settings-desc">Directorio local donde Aether busca tus pistas y guarda las canciones descargadas.</p>
          <div class="settings-path">${escapeHtml(folder)}</div>
          <div class="settings-status-line" style="margin-top:12px;flex-wrap:wrap;">
            <span style="color:var(--text-secondary);font-size:12.5px;">Pausa entre descargas en cola:</span>
            <div class="dl-pause-pills">${pausePillsHtml}</div>
          </div>
        </div>
        <div class="settings-card-actions">
          <button id="set-pick-folder" class="btn btn-secondary">Cambiar carpeta</button>
          <button id="set-rescan" class="btn btn-ghost">Reescanear</button>
        </div>
      </section>

      <section class="settings-card">
        <div class="settings-card-main">
          <h2>Ventana flotante (Mini-isla)</h2>
          <p class="settings-desc">Compacta Aether en una barra flotante siempre visible sobre otras aplicaciones con controles y progreso.</p>
        </div>
        <div class="settings-card-actions">
          <button id="set-toggle-mini" class="btn btn-secondary" type="button">
            ${state.miniMode ? "Volver a ventana normal" : "Abrir mini-ventana"}
          </button>
        </div>
      </section>

      <section class="settings-card">
        <div class="settings-card-main">
          <h2>Motor de reproducción y descargas (yt-dlp)</h2>
          <p class="settings-desc">Es el componente que conecta Aether con el audio en streaming y guarda canciones en tu equipo. Mantenerlo al día evita cortes o errores cuando las plataformas cambian.</p>
          <div class="settings-status-line">
            <span class="status-dot ${updMeta.dotClass}"></span>
            <span>${escapeHtml(updMeta.label)}${updMeta.detail ? ` — ${escapeHtml(updMeta.detail)}` : ""}</span>
          </div>
        </div>
        <div class="settings-card-actions">
          <button id="set-check-ytdlp" class="btn btn-secondary" ${updMeta.isChecking ? "disabled" : ""}>
            ${updMeta.isChecking ? `<span class="btn-spinner" aria-hidden="true"></span><span>Comprobando...</span>` : "Comprobar yt-dlp"}
          </button>
        </div>
      </section>

      <section class="settings-card">
        <div class="settings-card-main">
          <h2>Sistema e inicio automático</h2>
          <p class="settings-desc">Abre Aether automáticamente al iniciar sesión en Windows.</p>
        </div>
        <div class="settings-card-actions">
          ${dismissedCount > 0 ? `<button id="set-reset-dismissed" class="btn btn-ghost btn-sm" type="button">Restablecer ocultos (${dismissedCount})</button>` : ""}
          <label class="switch-label">
            <span>Iniciar con Windows</span>
            <button
              id="set-startup-toggle"
              class="switch-btn"
              role="switch"
              aria-checked="${state.launchAtStartup ? "true" : "false"}"
            ></button>
          </label>
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll(".theme-swatch-btn").forEach((btn) => {
    btn.addEventListener("click", () => actions.setTheme(btn.dataset.themeId));
  });

  container.querySelectorAll(".dl-pause-btn").forEach((btn) => {
    btn.addEventListener("click", () => actions.setDownloadPauseSec(Number(btn.dataset.pauseSec)));
  });

  container.querySelector("#pom-mode-focus")?.addEventListener("click", () => pomodoro.setMode("focus"));
  container.querySelector("#pom-mode-break")?.addEventListener("click", () => pomodoro.setMode("break"));
  container.querySelector("#pom-start-pause")?.addEventListener("click", () => pomodoro.toggleStartPause());
  container.querySelector("#pom-reset")?.addEventListener("click", () => pomodoro.reset());
  container.querySelector("#pom-pause-music-toggle")?.addEventListener("click", () => pomodoro.togglePauseMusicOnFinish());

  container.querySelector("#set-toggle-mini")?.addEventListener("click", actions.toggleMiniMode);
  container.querySelector("#set-pick-folder")?.addEventListener("click", actions.pickFolder);
  container.querySelector("#set-rescan")?.addEventListener("click", actions.rescanLibrary);
  container.querySelector("#set-check-ytdlp")?.addEventListener("click", actions.recheckUpdater);
  container.querySelector("#set-reset-dismissed")?.addEventListener("click", actions.resetDismissedItems);
  container.querySelector("#set-startup-toggle")?.addEventListener("click", actions.toggleLaunchAtStartup);
}
