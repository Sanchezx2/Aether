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

function buildUmbraSettingsArtworkHtml() {
  const dialTicks = Array.from({ length: 60 }, (_, idx) => {
    const ang = (idx / 60) * Math.PI * 2;
    const isMajor = idx % 5 === 0;
    const r0 = isMajor ? 222 : 230;
    const r1 = 238;
    const x1 = (Math.cos(ang) * r0).toFixed(2);
    const y1 = (Math.sin(ang) * r0).toFixed(2);
    const x2 = (Math.cos(ang) * r1).toFixed(2);
    const y2 = (Math.sin(ang) * r1).toFixed(2);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(228,184,109,${isMajor ? "0.48" : "0.20"})" stroke-width="${isMajor ? "1.0" : "0.6"}" />`;
  }).join("");

  const outerGearPath = buildRingGearPath(48, 198, 206, 0.44);
  const gearTL = buildRingGearPath(18, 30, 35, 0.44);
  const gearTR = buildRingGearPath(14, 22, 26, 0.44);
  const gearBL = buildRingGearPath(20, 34, 40, 0.44);
  const gearBR = buildRingGearPath(16, 26, 31, 0.44);

  const stars = [
    { x: -196, y: -158, s: 5.5, d: "0s" },
    { x: 204, y: -134, s: 4.5, d: "1.3s" },
    { x: 218, y: 122, s: 5.2, d: "2.4s" },
    { x: -206, y: 144, s: 4.2, d: "3.1s" },
    { x: -72, y: -212, s: 3.6, d: "0.8s" },
    { x: 96, y: -204, s: 4.0, d: "2.0s" },
    { x: 42, y: 206, s: 3.8, d: "1.6s" },
    { x: -148, y: -18, s: 3.2, d: "3.8s" },
  ]
    .map(
      (st) =>
        `<path class="umbra-art-star" style="animation-delay:${st.d};" d="M ${st.x} ${(st.y - st.s).toFixed(1)} Q ${st.x} ${st.y} ${(st.x + st.s).toFixed(1)} ${st.y} Q ${st.x} ${st.y} ${st.x} ${(st.y + st.s).toFixed(1)} Q ${st.x} ${st.y} ${(st.x - st.s).toFixed(1)} ${st.y} Q ${st.x} ${st.y} ${st.x} ${(st.y - st.s).toFixed(1)} Z" fill="#FFE4AD" />`
    )
    .join("");

  const motes = [
    { x: -162, y: -192, r: 1.4, d: "0.2s" },
    { x: 164, y: -178, r: 1.2, d: "1.5s" },
    { x: 238, y: -22, r: 1.6, d: "2.7s" },
    { x: -242, y: 28, r: 1.3, d: "0.9s" },
    { x: -116, y: 196, r: 1.5, d: "3.4s" },
    { x: 138, y: 186, r: 1.3, d: "1.8s" },
    { x: 184, y: 42, r: 1.1, d: "4.1s" },
    { x: -178, y: -88, r: 1.2, d: "2.2s" },
    { x: -36, y: 224, r: 1.5, d: "0.5s" },
    { x: 12, y: -228, r: 1.3, d: "3.0s" },
  ]
    .map(
      (m) =>
        `<circle class="umbra-art-star" cx="${m.x}" cy="${m.y}" r="${m.r}" fill="#F3CF86" style="animation-delay:${m.d};" />`
    )
    .join("");

  const buildBotanicalSprig = (tx, ty, rotDeg, scale = 1) => `
    <g transform="translate(${tx} ${ty}) rotate(${rotDeg}) scale(${scale})" stroke="rgba(228,184,109,0.52)" stroke-width="0.9" fill="rgba(228,184,109,0.08)">
      <path d="M 0 0 C -14 -26 -24 -56 -8 -84 C 8 -58 14 -26 0 0 Z" />
      <path d="M 0 -6 L -4 -66" stroke-width="0.6" stroke="rgba(255,228,173,0.40)" />
      <path d="M -2 -18 C -26 -28 -44 -50 -42 -74 C -20 -66 -6 -42 -2 -18 Z" />
      <path d="M 2 -20 C 26 -30 42 -52 38 -76 C 16 -64 6 -40 2 -20 Z" />
      <path d="M -4 -44 C -22 -52 -34 -68 -36 -84 C -18 -78 -8 -60 -4 -44 Z" opacity="0.72" />
    </g>
  `;

  const buildGearNode = (cx, cy, pathD, spinClass) => `
    <g transform="translate(${cx} ${cy})">
      <g class="${spinClass}">
        <path d="${pathD}" fill="rgba(212,175,55,0.06)" stroke="rgba(228,184,109,0.34)" stroke-width="0.85" />
        <circle cx="0" cy="0" r="14" stroke="rgba(243,207,134,0.28)" stroke-width="0.7" />
        <circle cx="0" cy="0" r="5" fill="rgba(228,184,109,0.20)" />
      </g>
    </g>
  `;

  return `
    <aside class="umbra-settings-artwork" aria-hidden="true">
      <div class="umbra-artwork-stage">
        <!-- Back celestial SVG: aura, horology dial, gears, tilted orbits, botanical gold leaves, constellations -->
        <svg class="umbra-artwork-svg-back" viewBox="0 0 560 560" fill="none" aria-hidden="true">
          <defs>
            <radialGradient id="umbra-art-corona-wide" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#FFE4AD" stop-opacity="0.34" />
              <stop offset="28%" stop-color="#E4B86D" stop-opacity="0.18" />
              <stop offset="56%" stop-color="#D4AF37" stop-opacity="0.06" />
              <stop offset="100%" stop-color="#08090B" stop-opacity="0" />
            </radialGradient>
            <radialGradient id="umbra-art-fade-mask-grad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#ffffff" stop-opacity="1" />
              <stop offset="68%" stop-color="#ffffff" stop-opacity="0.96" />
              <stop offset="88%" stop-color="#ffffff" stop-opacity="0.40" />
              <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
            </radialGradient>
            <mask id="umbra-art-radial-mask">
              <rect x="0" y="0" width="560" height="560" fill="url(#umbra-art-fade-mask-grad)" />
            </mask>
          </defs>

          <g mask="url(#umbra-art-radial-mask)">
            <g transform="translate(280 288)">
              <circle cx="0" cy="0" r="262" fill="url(#umbra-art-corona-wide)" />

              <!-- Subtle constellation lines -->
              <g stroke="rgba(228,184,109,0.16)" stroke-width="0.6">
                <path d="M -196 -158 L -72 -212 L 96 -204 L 204 -134" />
                <path d="M 204 -134 L 218 122 L 42 206 L -206 144 L -196 -158" />
              </g>

              <!-- Outer slow horology dial (CW 120s) -->
              <g class="umbra-art-spin-cw">
                <circle cx="0" cy="0" r="238" stroke="rgba(228,184,109,0.22)" stroke-width="0.75" />
                <circle cx="0" cy="0" r="218" stroke="rgba(212,175,55,0.14)" stroke-width="0.55" stroke-dasharray="3 9" />
                ${dialTicks}
                <polygon points="0,-249 3.6,-242 0,-235 -3.6,-242" fill="rgba(255,228,173,0.44)" />
                <polygon points="249,0 242,3.6 235,0 242,-3.6" fill="rgba(255,228,173,0.44)" />
                <polygon points="0,249 3.6,242 0,235 -3.6,242" fill="rgba(255,228,173,0.44)" />
                <polygon points="-249,0 -242,3.6 -235,0 -242,-3.6" fill="rgba(255,228,173,0.44)" />
              </g>

              <!-- Concentric fine gear ring (CCW 180s) -->
              <g class="umbra-art-spin-ccw">
                <path d="${outerGearPath}" fill="rgba(212,175,55,0.03)" stroke="rgba(228,184,109,0.20)" stroke-width="0.7" />
                <circle cx="0" cy="0" r="176" stroke="rgba(243,207,134,0.14)" stroke-width="0.6" stroke-dasharray="2 8" />
              </g>

              <!-- Crosshair celestial axes -->
              <line x1="-256" y1="0" x2="256" y2="0" stroke="rgba(228,184,109,0.10)" stroke-width="0.55" />
              <line x1="0" y1="-256" x2="0" y2="256" stroke="rgba(228,184,109,0.10)" stroke-width="0.55" />

              <!-- Tilted elliptical orbits -->
              <g transform="rotate(-34)">
                <ellipse cx="0" cy="0" rx="224" ry="86" stroke="rgba(228,184,109,0.34)" stroke-width="0.85" />
                <circle cx="176" cy="-53" r="4.2" fill="#FFE4AD" opacity="0.82" />
                <circle cx="-192" cy="44" r="2.6" fill="#E4B86D" opacity="0.65" />
              </g>
              <g transform="rotate(28)">
                <ellipse cx="0" cy="0" rx="212" ry="74" stroke="rgba(212,175,55,0.24)" stroke-width="0.7" stroke-dasharray="6 8" />
                <circle cx="-164" cy="-47" r="3.2" fill="#F3CF86" opacity="0.72" />
              </g>

              <!-- 4 fine interlocking horological gears -->
              ${buildGearNode(-142, -124, gearTL, "umbra-art-gear-ccw")}
              ${buildGearNode(136, -86, gearTR, "umbra-art-gear-cw")}
              ${buildGearNode(-104, 114, gearBL, "umbra-art-gear-cw")}
              ${buildGearNode(114, 98, gearBR, "umbra-art-gear-ccw")}

              <!-- Botanical golden sprigs behind eclipse -->
              ${buildBotanicalSprig(-54, -22, -52, 0.96)}
              ${buildBotanicalSprig(54, -24, 54, 0.92)}
              ${buildBotanicalSprig(42, 68, 128, 0.84)}
              ${buildBotanicalSprig(-46, 72, -126, 0.80)}

              <!-- Constellations & stars -->
              ${stars}
              ${motes}
            </g>
          </g>
        </svg>

        <!-- Middle layer: crisp transparent pixel-art Umbreon perched atop eclipse -->
        <img
          class="umbra-artwork-umbreon"
          src="/assets/umbra-settings-umbreon.png"
          alt=""
          draggable="false"
        />

        <!-- Front SVG: obsidian eclipse disc + glowing amber corona with feGaussianBlur -->
        <svg class="umbra-artwork-svg-front" viewBox="0 0 560 560" fill="none" aria-hidden="true">
          <defs>
            <radialGradient id="umbra-art-moon-body" cx="42%" cy="38%" r="62%">
              <stop offset="0%" stop-color="#1A1612" />
              <stop offset="64%" stop-color="#0B0B0E" />
              <stop offset="100%" stop-color="#050507" />
            </radialGradient>
            <radialGradient id="umbra-art-eclipse-halo" cx="50%" cy="50%" r="50%">
              <stop offset="64%" stop-color="#FFE4AD" stop-opacity="0.72" />
              <stop offset="72%" stop-color="#E4B86D" stop-opacity="0.42" />
              <stop offset="86%" stop-color="#D4AF37" stop-opacity="0.10" />
              <stop offset="100%" stop-color="#08090B" stop-opacity="0" />
            </radialGradient>
            <filter id="umbra-art-glow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="5.5" />
            </filter>
          </defs>

          <g transform="translate(280 288)">
            <circle cx="0" cy="0" r="118" fill="url(#umbra-art-eclipse-halo)" filter="url(#umbra-art-glow)" />
            <circle cx="0" cy="0" r="89" stroke="#FFE4AD" stroke-width="3.2" filter="url(#umbra-art-glow)" opacity="0.78" />
            <circle cx="0" cy="0" r="87" fill="url(#umbra-art-moon-body)" stroke="#E4B86D" stroke-width="1.8" />
            <circle cx="4" cy="-3" r="82" fill="url(#umbra-art-moon-body)" stroke="rgba(255,228,173,0.18)" stroke-width="0.7" />
            <!-- Subtle foreground orbital arc crossing in front of the eclipse -->
            <g transform="rotate(-34)">
              <path d="M -224 0 A 224 86 0 0 0 224 0" stroke="rgba(255,228,173,0.28)" stroke-width="0.75" />
            </g>
          </g>
        </svg>
      </div>

      <div class="umbra-artwork-caption">
        <div class="umbra-artwork-title">UMBRA · ECLIPSE TOTAL</div>
        <div class="umbra-artwork-sub">AETHER v${escapeHtml(getAppVersion())} · MODO NOCTURNO</div>
      </div>
    </aside>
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

  if (container) {
    container.classList.remove("has-lg-list-droplet");
    container.scrollLeft = 0;
  }

  container.innerHTML = `
    <canvas id="settings-margin-lilies" class="settings-margin-lilies" aria-hidden="true"></canvas>
    ${isUmbra ? buildUmbraSettingsArtworkHtml() : ""}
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
