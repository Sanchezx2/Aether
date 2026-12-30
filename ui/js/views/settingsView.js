import { getAppVersion } from "../brand.js";
import { POMODORO_SOUNDS, pomodoro } from "../pomodoro.js";
import { HERO_GEAR_1_PATH, HERO_GEAR_2_PATH, destroySettingsDecor, startSettingsDecor } from "../settingsDecor.js";
import { THEME_PRESETS, UMBRA_THEME_ENABLED, isClassicShelfTheme, isUmbraTheme, state } from "../state.js";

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

function getAppUpdateUiMeta(upd) {
  const status = upd?.status || "idle";
  const currentVer = upd?.currentVersion || state.appInfo?.version || getAppVersion();
  const busy = status === "checking" || status === "downloading" || status === "installing";
  let dotClass = "ok";
  if (busy) {
    dotClass = "warn pulsing";
  } else if (status === "available") {
    dotClass = "warn";
  } else if (status === "error") {
    dotClass = "err";
  } else if (status === "idle") {
    dotClass = "warn";
  }
  const canApply = status === "available" && Boolean(upd?.assetUrl);
  const showProgress = status === "downloading" || status === "installing";
  const progress = Math.max(0, Math.min(100, Number(upd?.progress) || 0));
  return {
    status,
    currentVer,
    busy,
    dotClass,
    canApply,
    showProgress,
    progress,
    message: upd?.message || `Versión instalada v${currentVer}.`,
  };
}

export function renderSettingsView(container, actions) {
  const folder = state.appInfo?.config?.musicFolder || "Carpeta Música del sistema";
  const updMeta = getUpdaterUiMeta(state.updater);
  const appUpd = getAppUpdateUiMeta(state.appUpdate);
  const pom = pomodoro.snapshot();
  const pauseChoices = [0, 3, 5, 10];
  const dismissedCount =
    (state.dismissedArtists?.length || 0) + (state.dismissedCards?.length || 0);

  const isClassic = state.theme === "classic-shelf";
  const isUmbra = state.theme === "umbra";
  const isBaseAether = !isClassic && !isUmbra;
  const isFastStartup = state.startupMode === "fast";
  const isFullStartup = !isFastStartup;
  const basePresets = THEME_PRESETS.filter((p) => p.id !== "classic-shelf" && p.id !== "umbra");
  const themeSwatchesHtml = basePresets.map((preset) => {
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
    <canvas id="settings-margin-lilies" class="settings-margin-lilies" aria-hidden="true"></canvas>
    <div class="view-hero settings-hero">
      <div class="settings-hero-copy">
        <h1>Ajustes</h1>
        <p>Apariencia, concentración, descargas, ventana flotante y sistema</p>
      </div>
      <div class="settings-gears-wrap" aria-hidden="true">
        <svg class="settings-gears-svg" viewBox="0 0 300 132" preserveAspectRatio="xMaxYMid slice">
          <g id="settings-gear-2">
            <path class="settings-gear-shape is-secondary" fill-rule="evenodd" d="${HERO_GEAR_2_PATH}" />
          </g>
          <g id="settings-gear-1">
            <path class="settings-gear-shape is-primary" fill-rule="evenodd" d="${HERO_GEAR_1_PATH}" />
          </g>
        </svg>
      </div>
    </div>

    <div class="settings-stack">
      <section class="settings-card">
        <div class="settings-card-main">
          <h2>Apariencia y temas</h2>
          <p class="settings-desc">${UMBRA_THEME_ENABLED ? "Alterna entre Aether, Clásico y Umbra." : "Alterna entre Aether y Clásico."}</p>
          <div class="settings-status-line" style="margin-top:10px;flex-wrap:wrap;gap:10px;">
            <span style="color:var(--text-secondary);font-size:12.5px;">Tema:</span>
            <div class="dl-pause-pills">
              <button
                id="set-style-base"
                class="pill-choice ${isBaseAether ? "active" : ""}"
                type="button"
                aria-pressed="${isBaseAether ? "true" : "false"}"
              >Aether</button>
              <button
                id="set-style-classic"
                class="pill-choice ${isClassic ? "active" : ""}"
                type="button"
                aria-pressed="${isClassic ? "true" : "false"}"
              >Clásico</button>
              ${UMBRA_THEME_ENABLED ? `<button
                id="set-style-umbra"
                class="pill-choice ${isUmbra ? "active" : ""}"
                type="button"
                aria-pressed="${isUmbra ? "true" : "false"}"
              >Umbra</button>` : ""}
            </div>
          </div>
          ${isBaseAether ? `
            <div class="theme-swatches" style="margin-top:12px;">
              ${themeSwatchesHtml}
            </div>
          ` : ""}
        </div>
      </section>

      <section class="settings-card pom-settings-card">
        <div class="settings-card-main pom-settings-main">
          <div class="pom-settings-head">
            <div>
              <h2>Temporizador Pomodoro</h2>
              <p class="settings-desc">Alterna bloques de concentración y descanso con lirios orgánicos y alarma suave.</p>
            </div>
            <div class="pom-settings-live">
              <span id="pom-clock-display" class="pomodoro-clock">${pom.formatted}</span>
              <div class="pomodoro-mode-pills">
                <button id="pom-mode-focus" class="pill-choice ${pom.mode === "focus" ? "active" : ""}" type="button">Enfoque ${pom.focusMinutes}m</button>
                <button id="pom-mode-break" class="pill-choice ${pom.mode === "break" ? "active" : ""}" type="button">Descanso ${pom.breakMinutes}m</button>
              </div>
              <div class="pom-settings-btns">
                <button id="pom-start-pause" class="btn btn-primary btn-sm" type="button">${pom.running ? "Pausar" : "Iniciar"}</button>
                <button id="pom-reset" class="btn btn-ghost btn-sm" type="button">Reiniciar</button>
              </div>
            </div>
          </div>

          <div class="pom-settings-config-row">
            <div class="pom-duration-row">
              <label class="pom-field">
                <span>Enfoque (min)</span>
                <input id="pom-focus-min" class="pom-min-input" type="text" inputmode="numeric" maxlength="3" autocomplete="off" spellcheck="false" value="${pom.focusMinutes}" placeholder="25" />
              </label>
              <label class="pom-field">
                <span>Descanso (min)</span>
                <input id="pom-break-min" class="pom-min-input" type="text" inputmode="numeric" maxlength="3" autocomplete="off" spellcheck="false" value="${pom.breakMinutes}" placeholder="5" />
              </label>
            </div>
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

          <div class="pom-sound-row">
            <span class="pom-sound-label">Alarma suave</span>
            <div class="dl-pause-pills">
              ${POMODORO_SOUNDS.map((snd) => `
                <button
                  class="pill-choice pom-sound-btn ${pom.alarmSound === snd.id ? "active" : ""}"
                  type="button"
                  data-sound-id="${escapeHtml(snd.id)}"
                  aria-pressed="${pom.alarmSound === snd.id ? "true" : "false"}"
                >${escapeHtml(snd.label)}</button>
              `).join("")}
            </div>
          </div>
        </div>
      </section>

      <section class="settings-card">
        <div class="settings-card-main">
          <h2>Ventana flotante (Mini-isla)</h2>
          <p class="settings-desc">Compacta Aether en una barra o cápsula flotante siempre visible sobre otras aplicaciones.</p>
          <div class="settings-status-line" style="margin-top:12px;flex-wrap:wrap;gap:10px;">
            <span style="color:var(--text-secondary);font-size:12.5px;">Posición:</span>
            <div class="dl-pause-pills">
              <button
                class="pill-choice mini-pos-btn ${state.miniPosition === "top" || !state.miniPosition ? "active" : ""}"
                type="button"
                data-mini-pos="top"
                aria-pressed="${state.miniPosition === "top" || !state.miniPosition ? "true" : "false"}"
              >Superior</button>
              <button
                class="pill-choice mini-pos-btn ${state.miniPosition === "left" ? "active" : ""}"
                type="button"
                data-mini-pos="left"
                aria-pressed="${state.miniPosition === "left" ? "true" : "false"}"
              >Lateral izquierda</button>
              <button
                class="pill-choice mini-pos-btn ${state.miniPosition === "right" ? "active" : ""}"
                type="button"
                data-mini-pos="right"
                aria-pressed="${state.miniPosition === "right" ? "true" : "false"}"
              >Lateral derecha</button>
            </div>
          </div>
        </div>
        <div class="settings-card-actions">
          <button id="set-toggle-mini" class="btn btn-secondary" type="button">
            ${state.miniMode ? "Cerrar mini-isla" : "Abrir mini-isla"}
          </button>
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
          <div class="settings-title-row">
            <h2>Actualizaciones de Aether</h2>
            <span class="format-badge">v${escapeHtml(appUpd.currentVer)}</span>
          </div>
          <p class="settings-desc">Comprueba y aplica nuevas versiones publicadas en GitHub Releases sin perder tus datos ni playlists.</p>
          <div class="settings-status-line">
            <span class="status-dot ${appUpd.dotClass}"></span>
            <span id="app-update-status-text">${escapeHtml(appUpd.message)}</span>
          </div>
          ${appUpd.showProgress ? `
            <div class="app-update-progress" aria-label="Progreso de descarga">
              <div id="app-update-progress-fill" class="app-update-progress-fill" style="width:${appUpd.progress}%;"></div>
            </div>
          ` : ""}
        </div>
        <div class="settings-card-actions">
          ${appUpd.canApply ? `
            <button id="set-apply-app-update" class="btn btn-primary" type="button">Descargar e instalar</button>
          ` : ""}
          <button id="set-check-app-update" class="btn btn-secondary" type="button" ${appUpd.busy ? "disabled" : ""}>
            ${appUpd.status === "checking" ? `<span class="btn-spinner" aria-hidden="true"></span><span>Buscando...</span>` : "Buscar actualizaciones"}
          </button>
        </div>
      </section>

      <section class="settings-card">
        <div class="settings-card-main">
          <h2>Datos y copia de seguridad</h2>
          <p class="settings-desc">Tus playlists, artistas seguidos, favoritos y ajustes se guardan fuera de la carpeta de instalación para que nunca se pierdan al actualizar.</p>
          <div class="settings-path">${escapeHtml(state.appInfo?.appdataDir || "%APPDATA%\\Aether")}</div>
        </div>
        <div class="settings-card-actions">
          <button id="set-export-data" class="btn btn-secondary" type="button">Exportar datos</button>
          <button id="set-import-data" class="btn btn-ghost" type="button">Importar datos</button>
        </div>
      </section>

      <section class="settings-card startup-mode-card">
        <div class="settings-card-main">
          <h2>Modo de arranque</h2>
          <p class="settings-desc">Elige si prefieres entrar al instante para escuchar música o esperar a que carguen las portadas visibles.</p>
          <div class="startup-mode-options" role="radiogroup" aria-label="Modo de arranque">
            <button
              id="set-startup-full"
              class="startup-mode-option ${isFullStartup ? "active" : ""}"
              type="button"
              role="radio"
              data-startup-mode="full"
              aria-checked="${isFullStartup ? "true" : "false"}"
            >
              <span class="startup-mode-option-head">
                <span class="startup-mode-radio-dot" aria-hidden="true"></span>
                <span class="startup-mode-option-title">Arranque completo</span>
                <span class="startup-mode-badge">Por defecto</span>
              </span>
              <span class="startup-mode-option-desc">Espera a que carguen las portadas visibles y los datos principales antes de despejar la pantalla de carga para una entrada visual más ordenada.</span>
            </button>
            <button
              id="set-startup-fast"
              class="startup-mode-option ${isFastStartup ? "active" : ""}"
              type="button"
              role="radio"
              data-startup-mode="fast"
              aria-checked="${isFastStartup ? "true" : "false"}"
            >
              <span class="startup-mode-option-head">
                <span class="startup-mode-radio-dot" aria-hidden="true"></span>
                <span class="startup-mode-option-title">Arranque rápido</span>
              </span>
              <span class="startup-mode-option-desc">Muestra la interfaz de inmediato para escuchar música cuanto antes, cargando portadas y datos remotos progresivamente en segundo plano.</span>
            </button>
          </div>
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

  if (isClassicShelfTheme() || isUmbraTheme()) {
    destroySettingsDecor();
  } else {
    startSettingsDecor(container);
  }

  container.querySelector("#set-style-base")?.addEventListener("click", () => {
    let fallback = "aether-violet";
    try {
      const saved = localStorage.getItem("aether.lastBaseTheme");
      if (saved && saved !== "classic-shelf" && saved !== "umbra") fallback = saved;
    } catch {
      // Ignore storage error
    }
    actions.setTheme(fallback);
  });

  container.querySelector("#set-style-classic")?.addEventListener("click", () => {
    try {
      if (state.theme && state.theme !== "classic-shelf" && state.theme !== "umbra") {
        localStorage.setItem("aether.lastBaseTheme", state.theme);
      }
    } catch {
      // Ignore storage error
    }
    actions.setTheme("classic-shelf");
  });

  if (UMBRA_THEME_ENABLED) {
    container.querySelector("#set-style-umbra")?.addEventListener("click", () => {
      try {
        if (state.theme && state.theme !== "classic-shelf" && state.theme !== "umbra") {
          localStorage.setItem("aether.lastBaseTheme", state.theme);
        }
      } catch {
        // Ignore storage error
      }
      actions.setTheme("umbra");
    });
  }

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
  const wireDurationInput = (inputEl, { defaultVal, applyFn, readCurrent }) => {
    if (!inputEl) return;
    const commitOrDefault = () => {
      const digits = inputEl.value.replace(/\D+/g, "");
      if (!digits) {
        applyFn(defaultVal);
        inputEl.value = String(defaultVal);
      } else {
        applyFn(digits);
        inputEl.value = String(readCurrent());
      }
    };
    inputEl.addEventListener("focus", () => {
      inputEl.value = "";
    });
    inputEl.addEventListener("input", () => {
      const digits = inputEl.value.replace(/\D+/g, "");
      if (inputEl.value !== digits) {
        inputEl.value = digits;
      }
    });
    inputEl.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        commitOrDefault();
        inputEl.blur();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        applyFn(defaultVal);
        inputEl.value = String(defaultVal);
        inputEl.blur();
      }
    });
    inputEl.addEventListener("blur", commitOrDefault);
    const onWinBlur = () => {
      if (!inputEl.isConnected) {
        window.removeEventListener("blur", onWinBlur);
        return;
      }
      if (document.activeElement === inputEl) {
        commitOrDefault();
        inputEl.blur();
      }
    };
    window.addEventListener("blur", onWinBlur);
  };

  wireDurationInput(container.querySelector("#pom-focus-min"), {
    defaultVal: 25,
    applyFn: (v) => pomodoro.setFocusMinutes(v),
    readCurrent: () => pomodoro.focusMinutes,
  });
  wireDurationInput(container.querySelector("#pom-break-min"), {
    defaultVal: 5,
    applyFn: (v) => pomodoro.setBreakMinutes(v),
    readCurrent: () => pomodoro.breakMinutes,
  });
  container.querySelectorAll(".pom-sound-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const soundId = btn.dataset.soundId;
      pomodoro.setAlarmSound(soundId);
      container.querySelectorAll(".pom-sound-btn").forEach((peer) => {
        const isSelected = peer.dataset.soundId === soundId;
        peer.classList.toggle("active", isSelected);
        peer.setAttribute("aria-pressed", isSelected ? "true" : "false");
      });
      if (soundId && soundId !== "none") {
        pomodoro.previewAlarm(soundId);
      }
    });
  });

  container.querySelectorAll(".mini-pos-btn").forEach((btn) => {
    btn.addEventListener("click", () => actions.setMiniPosition(btn.dataset.miniPos));
  });
  container.querySelector("#set-toggle-mini")?.addEventListener("click", actions.toggleMiniMode);
  container.querySelector("#set-pick-folder")?.addEventListener("click", actions.pickFolder);
  container.querySelector("#set-rescan")?.addEventListener("click", actions.rescanLibrary);
  container.querySelector("#set-check-ytdlp")?.addEventListener("click", actions.recheckUpdater);
  container.querySelector("#set-check-app-update")?.addEventListener("click", actions.checkAppUpdate);
  container.querySelector("#set-apply-app-update")?.addEventListener("click", actions.applyAppUpdate);
  container.querySelector("#set-export-data")?.addEventListener("click", actions.exportUserData);
  container.querySelector("#set-import-data")?.addEventListener("click", actions.openImportUserDataModal);
  container.querySelector("#set-reset-dismissed")?.addEventListener("click", actions.resetDismissedItems);
  container.querySelectorAll("[data-startup-mode]").forEach((btn) => {
    btn.addEventListener("click", () => actions.setStartupMode?.(btn.dataset.startupMode));
  });
  container.querySelector("#set-startup-toggle")?.addEventListener("click", actions.toggleLaunchAtStartup);
}
