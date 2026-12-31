import { getAppVersion } from "../brand.js";
import { syncLiquidTabPills } from "../liquidGlass.js";
import { POMODORO_SOUNDS, pomodoro } from "../pomodoro.js";
import {
  HERO_GEAR_1_PATH,
  HERO_GEAR_1_SPECS,
  HERO_GEAR_2_PATH,
  HERO_GEAR_2_SPECS,
  destroySettingsDecor,
  startSettingsDecor,
} from "../settingsDecor.js";
import { THEME_PRESETS, UMBRA_THEME_ENABLED, isClassicShelfTheme, isUmbraTheme, state } from "../state.js";

const SETTINGS_TABS = [
  { id: "apariencia", label: "Apariencia" },
  { id: "pomodoro", label: "Pomodoro" },
  { id: "biblioteca", label: "Biblioteca" },
  { id: "sistema", label: "Sistema" },
];
let activeSettingsTab = "apariencia";

function buildRingGearPath(teeth, innerR, outerR, tipRatio = 0.42) {
  const step = (Math.PI * 2) / teeth;
  const pts = [];
  for (let i = 0; i < teeth; i += 1) {
    const a0 = i * step;
    const a1 = a0 + step * (0.5 - tipRatio * 0.5);
    const a2 = a0 + step * (0.5 - tipRatio * 0.28);
    const a3 = a0 + step * (0.5 + tipRatio * 0.28);
    const a4 = a0 + step * (0.5 + tipRatio * 0.5);
    pts.push(
      `${(Math.cos(a0) * innerR).toFixed(2)} ${(Math.sin(a0) * innerR).toFixed(2)}`,
      `${(Math.cos(a1) * innerR).toFixed(2)} ${(Math.sin(a1) * innerR).toFixed(2)}`,
      `${(Math.cos(a2) * outerR).toFixed(2)} ${(Math.sin(a2) * outerR).toFixed(2)}`,
      `${(Math.cos(a3) * outerR).toFixed(2)} ${(Math.sin(a3) * outerR).toFixed(2)}`,
      `${(Math.cos(a4) * innerR).toFixed(2)} ${(Math.sin(a4) * innerR).toFixed(2)}`
    );
  }
  return `M ${pts.join(" L ")} Z`;
}

function buildUmbraSettingsEclipseHtml() {
  const dialTicks = Array.from({ length: 60 }, (_, idx) => {
    const ang = (idx / 60) * Math.PI * 2;
    const isMajor = idx % 5 === 0;
    const r0 = isMajor ? 214 : 223;
    const r1 = 232;
    const x1 = (Math.cos(ang) * r0).toFixed(2);
    const y1 = (Math.sin(ang) * r0).toFixed(2);
    const x2 = (Math.cos(ang) * r1).toFixed(2);
    const y2 = (Math.sin(ang) * r1).toFixed(2);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(243,207,134,${isMajor ? "0.24" : "0.10"})" stroke-width="${isMajor ? "1.35" : "0.8"}" />`;
  }).join("");

  const midGearPath = buildRingGearPath(40, 172, 182, 0.44);
  const innerGearPath = buildRingGearPath(28, 112, 119, 0.46);

  const midSpokes = Array.from({ length: 8 }, (_, idx) => {
    const ang = (idx / 8) * Math.PI * 2;
    const x1 = (Math.cos(ang) * 138).toFixed(2);
    const y1 = (Math.sin(ang) * 138).toFixed(2);
    const x2 = (Math.cos(ang) * 154).toFixed(2);
    const y2 = (Math.sin(ang) * 154).toFixed(2);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(229,169,59,0.16)" stroke-width="1.2" />`;
  }).join("");

  const motes = [
    { x: -214, y: -118, r: 2.2, d: "0s" },
    { x: 196, y: -144, r: 1.6, d: "1.1s" },
    { x: 248, y: 36, r: 2.4, d: "2.3s" },
    { x: 162, y: 204, r: 1.5, d: "3.2s" },
    { x: -134, y: 222, r: 2.1, d: "0.7s" },
    { x: -252, y: 64, r: 1.4, d: "1.9s" },
    { x: -92, y: -218, r: 1.8, d: "2.8s" },
    { x: 108, y: -212, r: 1.3, d: "4.0s" },
    { x: 212, y: 128, r: 1.9, d: "1.5s" },
    { x: -186, y: 152, r: 1.5, d: "3.6s" },
    { x: -146, y: -38, r: 1.1, d: "0.4s" },
    { x: 148, y: -62, r: 1.4, d: "2.1s" },
    { x: 34, y: 162, r: 1.2, d: "1.3s" },
    { x: -48, y: -134, r: 1.5, d: "3.9s" },
    { x: 236, y: -42, r: 1.3, d: "0.9s" },
    { x: -232, y: -16, r: 1.7, d: "2.6s" },
    { x: 64, y: 246, r: 1.6, d: "4.4s" },
    { x: -18, y: -252, r: 2.0, d: "1.7s" },
  ]
    .map(
      (m) =>
        `<circle class="umbra-eclipse-mote" cx="${m.x}" cy="${m.y}" r="${m.r}" fill="#FFE4AD" style="animation-delay:${m.d};" />`
    )
    .join("");

  return `
    <div class="umbra-settings-eclipse" aria-hidden="true">
      <svg class="umbra-eclipse-svg" viewBox="0 0 560 560" fill="none" aria-hidden="true">
        <defs>
          <radialGradient id="umbra-eclipse-corona" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#FFB84D" stop-opacity="0.34" />
            <stop offset="32%" stop-color="#E5A93B" stop-opacity="0.18" />
            <stop offset="62%" stop-color="#8C5A1B" stop-opacity="0.06" />
            <stop offset="100%" stop-color="#08090B" stop-opacity="0" />
          </radialGradient>
          <radialGradient id="umbra-eclipse-inner-aura" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#FFE4AD" stop-opacity="0.42" />
            <stop offset="52%" stop-color="#E5A93B" stop-opacity="0.18" />
            <stop offset="100%" stop-color="#08090B" stop-opacity="0" />
          </radialGradient>
          <linearGradient id="umbra-eclipse-rim" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#FFE4AD" stop-opacity="0.58" />
            <stop offset="48%" stop-color="#E5A93B" stop-opacity="0.28" />
            <stop offset="100%" stop-color="#E5A93B" stop-opacity="0.04" />
          </linearGradient>
          <filter id="umbra-eclipse-bloom" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="4.5" />
          </filter>
        </defs>
        <g transform="translate(280 280)">
          <circle cx="0" cy="0" r="248" fill="url(#umbra-eclipse-corona)" />
          <circle cx="0" cy="0" r="128" fill="url(#umbra-eclipse-inner-aura)" />
          <g class="umbra-eclipse-ring is-outer">
            <circle cx="0" cy="0" r="232" stroke="rgba(229,169,59,0.16)" stroke-width="1.0" />
            <circle cx="0" cy="0" r="206" stroke="rgba(244,220,175,0.09)" stroke-width="0.8" stroke-dasharray="4 10" />
            ${dialTicks}
            <polygon points="0,-244 4.2,-236 0,-228 -4.2,-236" fill="rgba(255,228,173,0.28)" />
            <polygon points="244,0 236,4.2 228,0 236,-4.2" fill="rgba(255,228,173,0.28)" />
            <polygon points="0,244 4.2,236 0,228 -4.2,236" fill="rgba(255,228,173,0.28)" />
            <polygon points="-244,0 -236,4.2 -228,0 -236,-4.2" fill="rgba(255,228,173,0.28)" />
          </g>
          <g class="umbra-eclipse-ring is-mid">
            <path d="${midGearPath}" fill="rgba(229,169,59,0.055)" stroke="rgba(229,169,59,0.22)" stroke-width="1.35" />
            <circle cx="0" cy="0" r="154" stroke="rgba(244,220,175,0.13)" stroke-width="0.95" />
            <circle cx="0" cy="0" r="138" stroke="rgba(229,169,59,0.11)" stroke-width="0.8" />
            ${midSpokes}
          </g>
          <g class="umbra-eclipse-ring is-inner">
            <path d="${innerGearPath}" fill="rgba(244,220,175,0.04)" stroke="rgba(243,207,134,0.20)" stroke-width="1.0" />
            <circle cx="0" cy="0" r="98" stroke="rgba(229,169,59,0.16)" stroke-width="0.85" stroke-dasharray="2.5 7.5" />
          </g>
          <g class="umbra-eclipse-core">
            <circle cx="0" cy="0" r="76" stroke="url(#umbra-eclipse-rim)" stroke-width="3.2" filter="url(#umbra-eclipse-bloom)" opacity="0.82" />
            <circle cx="0" cy="0" r="74" stroke="url(#umbra-eclipse-rim)" stroke-width="2.2" />
            <circle cx="5" cy="-4" r="69" fill="#07080A" stroke="rgba(229,169,59,0.14)" stroke-width="0.85" />
          </g>
          <g class="umbra-eclipse-motes">${motes}</g>
        </g>
      </svg>
    </div>
  `;
}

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

  const activeTab = SETTINGS_TABS.some((t) => t.id === activeSettingsTab) ? activeSettingsTab : "apariencia";
  const settingsTabsHtml = SETTINGS_TABS.map((tab) => {
    const isActive = tab.id === activeTab;
    return `
      <button
        class="settings-tab-btn${isActive ? " active" : ""}"
        type="button"
        role="tab"
        data-settings-tab="${tab.id}"
        aria-selected="${isActive ? "true" : "false"}"
        aria-controls="settings-panel-${tab.id}"
      >${escapeHtml(tab.label)}</button>
    `;
  }).join("");

  container.innerHTML = `
    <canvas id="settings-margin-lilies" class="settings-margin-lilies" aria-hidden="true"></canvas>
    ${isUmbra ? buildUmbraSettingsEclipseHtml() : ""}
    <div class="view-hero settings-hero">
      <div class="settings-hero-copy">
        <div class="settings-hero-heading-row">
          <button id="set-back-btn" class="settings-back-btn" type="button" aria-label="Volver a la vista anterior">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span>Volver</span>
          </button>
          <h1>Ajustes</h1>
        </div>
        <p>Apariencia, concentración, descargas, ventana flotante y sistema</p>
      </div>
      <div class="settings-gears-wrap" aria-hidden="true">
        <svg class="settings-gears-svg" viewBox="0 0 300 132" preserveAspectRatio="xMaxYMid slice">
          <g id="settings-gear-2" transform="translate(${HERO_GEAR_2_SPECS.x.toFixed(2)} ${HERO_GEAR_2_SPECS.y.toFixed(2)})">
            <path class="settings-gear-shape is-secondary" fill-rule="evenodd" d="${HERO_GEAR_2_PATH}" />
          </g>
          <g id="settings-gear-1" transform="translate(${HERO_GEAR_1_SPECS.x.toFixed(2)} ${HERO_GEAR_1_SPECS.y.toFixed(2)})">
            <path class="settings-gear-shape is-primary" fill-rule="evenodd" d="${HERO_GEAR_1_PATH}" />
          </g>
        </svg>
      </div>
    </div>

    <div class="settings-stack">
      <div class="settings-tabs" role="tablist" aria-label="Secciones de Ajustes">
        ${settingsTabsHtml}
      </div>

      <div id="settings-panel-apariencia" class="settings-tab-panel${activeTab !== "apariencia" ? " hidden" : ""}" role="tabpanel" data-settings-panel="apariencia">
        <section class="settings-card">
          <div class="settings-card-main">
            <h2>Apariencia y temas</h2>
            <p class="settings-desc">${UMBRA_THEME_ENABLED ? "Alterna entre Aether, Clásico y Umbra." : "Alterna entre Aether y Clásico."}</p>
            <div class="settings-inline-row">
              <span class="settings-row-label">Tema</span>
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
              <div class="settings-eevee-section">
                <div class="settings-eevee-bar">
                  <span class="settings-row-label">Subtema · Eeveelution</span>
                  <button
                    id="set-preview-splash"
                    class="btn btn-secondary btn-sm"
                    type="button"
                  >Probar splash</button>
                </div>
                <div class="theme-swatches settings-eevee-grid">
                  ${themeSwatchesHtml}
                </div>
              </div>
            ` : ""}
          </div>
        </section>

        <section class="settings-card">
          <div class="settings-card-main">
            <h2>Ventana flotante (Mini-isla)</h2>
            <p class="settings-desc">Compacta Aether en una barra o cápsula flotante siempre visible sobre otras aplicaciones.</p>
            <div class="settings-inline-row">
              <span class="settings-row-label">Posición</span>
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
      </div>

      <div id="settings-panel-pomodoro" class="settings-tab-panel${activeTab !== "pomodoro" ? " hidden" : ""}" role="tabpanel" data-settings-panel="pomodoro">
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

            <div class="pom-sound-row settings-inline-row">
              <span class="pom-sound-label settings-row-label">Alarma suave</span>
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
      </div>

      <div id="settings-panel-biblioteca" class="settings-tab-panel${activeTab !== "biblioteca" ? " hidden" : ""}" role="tabpanel" data-settings-panel="biblioteca">
        <section class="settings-card">
          <div class="settings-card-main">
            <h2>Carpeta de música y cola de descargas</h2>
            <p class="settings-desc">Directorio local donde Aether busca tus pistas y guarda las canciones descargadas.</p>
            <div class="settings-path">${escapeHtml(folder)}</div>
            <div class="settings-inline-row">
              <span class="settings-row-label">Pausa entre descargas en cola</span>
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
            <h2>Datos y copia de seguridad</h2>
            <p class="settings-desc">Tus playlists, artistas seguidos, favoritos y ajustes se guardan fuera de la carpeta de instalación para que nunca se pierdan al actualizar.</p>
            <div class="settings-path">${escapeHtml(state.appInfo?.appdataDir || "%APPDATA%\\Aether")}</div>
          </div>
          <div class="settings-card-actions">
            <button id="set-export-data" class="btn btn-secondary" type="button">Exportar datos</button>
            <button id="set-import-data" class="btn btn-ghost" type="button">Importar datos</button>
          </div>
        </section>
      </div>

      <div id="settings-panel-sistema" class="settings-tab-panel${activeTab !== "sistema" ? " hidden" : ""}" role="tabpanel" data-settings-panel="sistema">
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
    </div>
  `;

  if (isClassicShelfTheme()) {
    destroySettingsDecor();
  } else if (isUmbraTheme()) {
    startSettingsDecor(container, { gearsOnly: true });
  } else {
    startSettingsDecor(container);
  }

  container.querySelector("#set-back-btn")?.addEventListener("click", () => {
    if (typeof actions.goBackOrHome === "function") {
      actions.goBackOrHome();
    } else {
      actions.navigate("home");
    }
  });

  container.querySelectorAll("[data-settings-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextTab = btn.dataset.settingsTab;
      if (!SETTINGS_TABS.some((t) => t.id === nextTab)) return;
      activeSettingsTab = nextTab;
      container.querySelectorAll("[data-settings-tab]").forEach((tabBtn) => {
        const sel = tabBtn.dataset.settingsTab === nextTab;
        tabBtn.classList.toggle("active", sel);
        tabBtn.setAttribute("aria-selected", sel ? "true" : "false");
      });
      container.querySelectorAll("[data-settings-panel]").forEach((panel) => {
        panel.classList.toggle("hidden", panel.dataset.settingsPanel !== nextTab);
      });
      syncLiquidTabPills(container);
    });
  });

  requestAnimationFrame(() => syncLiquidTabPills(container));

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

  container.querySelector("#set-preview-splash")?.addEventListener("click", () => {
    actions.previewSplash?.(state.theme);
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
