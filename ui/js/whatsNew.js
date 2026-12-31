import { getAppVersion } from "./brand.js";
import { isAetherBaseTheme, prefersReducedMotion } from "./liquidGlass.js";

export const LATEST_NEWS_ID = "1.7.1";

export const CHANGELOG_ENTRIES = {
  "1.7.1": {
    title: "Novedades de Aether v1.7.1",
    subtitle: "Gran renovación visual Liquid Glass, 9 subtemas Eeveelutions y correcciones clave de interfaz.",
    intro:
      "¡Bienvenido a Aether v1.7.1! Esta versión reúne toda la renovación de la 1.7 junto con las correcciones de estabilidad visual en Ajustes y Artistas.",
    highlights: [
      {
        label: "Interfaz completamente renovada",
        text: "nuevo estilo Liquid Glass en Principal, Búsqueda, Favoritos, Artistas, Playlists y Ajustes, manteniendo intactos Umbra y Clásico.",
      },
      {
        label: "Nuevos subtemas (Eeveelutions)",
        text: "9 estilos distintos para personalizar Aether (Espeon, Vaporeon, Jolteon, Flareon, Leafeon, Glaceon, Sylveon, Umbreon y Eevee) y nueva decoración atmosférica en Ajustes de Umbra.",
      },
      {
        label: "Nuevos splashes, cabecera e instalador",
        text: "animaciones pixel-art, emblema de Espeon unificado, campana de notificaciones limpia, instalador split-pane Win32/GDI+ y refresco silencioso de iconos en Windows.",
      },
      {
        label: "Búsqueda y actividad mejoradas",
        text: "filas de resultados más limpias, historial persistente de las últimas 10 búsquedas y corrección del desborde en estadísticas/Wrapped.",
      },
      {
        label: "Correcciones de estabilidad visual (1.7.1)",
        text: "eliminado el hueco superior al volver a Ajustes en Aether tras cambiar de tema o vista, y corregido el recorte y degradado en la cabecera interior de artista.",
      },
    ],
  },
  "1.7.0": {
    title: "Novedades de Aether v1.7",
    subtitle: "Un gran salto visual y de personalización para disfrutar tu música como nunca.",
    intro:
      "¡Bienvenido a Aether v1.7! Hemos renovado la experiencia de arriba a abajo para que se sienta más fluida, cuidada y totalmente tuya.",
    highlights: [
      {
        label: "Interfaz completamente renovada",
        text: "nuevo estilo Liquid Glass en Principal, Búsqueda, Favoritos, Artistas, Playlists y Ajustes.",
      },
      {
        label: "Nuevos subtemas (Eeveelutions)",
        text: "9 estilos distintos para personalizar Aether (Espeon, Vaporeon, Jolteon, Flareon, Leafeon, Glaceon, Sylveon, Umbreon y Eevee).",
      },
      {
        label: "Nuevos splashes animados",
        text: "animaciones pixel-art y transiciones renovadas al cambiar de tema o iniciar la app.",
      },
      {
        label: "Nuevo instalador e icono",
        text: "diseño en pantalla dividida, nuevo emblema de Espeon y refresco mejorado de iconos en Windows.",
      },
    ],
  },
  "1.6.0": {
    title: "Novedades — Aether Umbra 1.6",
    subtitle: "",
    intro:
      "Hola a todos, soy Sanchezx2. Llevaba tiempo dándole vueltas a un rebranding de Aether para darle un giro grande e incluir varias mejoras que tenía pendientes, y ya está listo. Quise esperar a resolver algunos detalles de anteriores entregas y, después de mucho curro, el resultado queda bastante fino. De momento no toco el cambio total de nombre ni el icono de escritorio (quizá en el futuro), porque quería aprovechar la 1.6: tiene mucha historia, muy en la línea del Counter, y como homenaje nace Aether Umbra 1.6, la que para mí es la mejor versión del proyecto.",
    highlights: [
      {
        label: "Modo Umbra",
        text: "llega un nuevo tema Umbra con mayor presencia visual.",
      },
      {
        label: "Novedades y funciones",
        text: "gran diversidad de características, un wrap actualizado en tiempo real, ranking de artistas en España y nuevo menú de novedades.",
      },
    ],
  },
  "1.4.0": {
    title: "Novedades de Aether 1.4",
    subtitle: "Mejoras en el motor y retoques visuales en el modo Clásico.",
    highlights: [
      {
        label: "Correcciones de motor",
        text: "Mejoras de estabilidad y carga inicial al arrancar la aplicación.",
      },
      {
        label: "Arreglos menores de tema clásico",
        text: "Ajuste visual en Novedades del modo Clásico para mantener los detalles dentro de los límites del papel.",
      },
    ],
  },
  "1.3.5": {
    title: "Novedades de Aether 1.3.5",
    subtitle: "Vista dedicada de álbum, búsqueda multi-tipo inteligente y typeahead instantáneo.",
    highlights: [
      {
        label: "Vista dedicada de álbum (albumView)",
        text: "Navegación directa al hacer clic en cualquier álbum desde la ficha de artista, con botón de vuelta al artista, reproducción completa, modo aleatorio y listado de pistas.",
      },
      {
        label: "Búsqueda multi-tipo y Modo inteligente",
        text: "Resultados organizados en Todo, Canciones, Álbumes y Playlists con detección local de intención (gaming, estudio, gym, chill, lo-fi, fiesta y conducir).",
      },
      {
        label: "Autocompletado instantáneo desde la 1.ª letra",
        text: "Historial persistente con limpieza individual o total, navegación por teclado (flechas, Enter y Escape) y corrección local de erratas obvias.",
      },
      {
        label: "Estabilidad del motor de búsqueda",
        text: "Corregido el error _normalize_for_match en remote_provider.py y añadida la sincronización automática de UI y motor en cada compilación.",
      },
    ],
  },
  "1.3.4": {
    title: "Novedades de Aether 1.3.4",
    subtitle: "Reproducción continua sin cortes, auto-reintento inteligente y nueva base autónoma.",
    highlights: [
      {
        label: "Reproducción continua (Precarga / Gapless)",
        text: "Aether precarga en segundo plano la siguiente canción de la cola (incluso en modo Aleatorio) para que el salto entre pistas sea prácticamente instantáneo y sin tiempos muertos.",
      },
      {
        label: "Auto-reintento silencioso y salto inteligente",
        text: "Si un stream falla o caduca, Aether refresca el enlace y reintenta automáticamente hasta 2 veces en segundo plano; si la pista sigue fallando, avisa de forma discreta y salta a la siguiente canción para que la música no se detenga (con freno automático si no hay conexión).",
      },
      {
        label: "Instalador autónomo y actualizador ligero",
        text: "Preparada la nueva arquitectura sin dependencias de winget ni pip en el instalador (runtime embebido + bin/yt-dlp.exe), actualizaciones ligeras por .zip más rápidas y freno antibucle persistente.",
      },
      {
        label: "Base escalable para futuros temas",
        text: "Centralizados los metadatos de marca y unificadas las medidas base en tokens CSS para añadir nuevos temas e intros fácilmente.",
      },
    ],
  },
  "1.3.3": {
    title: "Novedades de Aether 1.3.3",
    subtitle: "Consola clásica en madera y latón, instancia única y alineación unificada entre temas.",
    highlights: [
      {
        label: "Reproductor inferior en el tema Clásico",
        text: "Rediseñado con acabado opaco de madera y latón acorde al tocadiscos, manteniendo la misma altura, alineación de controles y separación respecto a la barra de tareas de Windows.",
      },
      {
        label: "Instancia única",
        text: "Si vuelves a abrir Aether cuando ya está en ejecución, ahora trae al frente la ventana existente en lugar de abrir una segunda instancia.",
      },
      {
        label: "Alineación general",
        text: "Ajustados el botón/logo Aether y los elementos de la barra lateral para mantener proporciones consistentes al alternar entre temas.",
      },
    ],
  },
  "1.3.2": {
    title: "Novedades de Aether 1.3.2",
    subtitle: "Actualizaciones automáticas, mejor radio de similares y artistas clicables.",
    highlights: [
      {
        label: "Actualización totalmente automática",
        text: "Cuando hay una nueva release en GitHub, Aether la descarga en segundo plano, verifica su integridad PE, instala silenciosamente y se reinicia sola.",
      },
      {
        label: "Similares y cola sin covers repetidos",
        text: "Filtra covers, karaokes y versiones con el mismo título; usa la radio y temas relacionados reales priorizando variedad de artistas.",
      },
      {
        label: "Artistas clicables en ambos temas",
        text: "Pulsa cualquier artista (incluidos múltiples artistas separados por coma, &, feat., ft. o x) desde la barra inferior o la vista expandida para abrir su perfil.",
      },
    ],
  },
  "1.3.1": {
    title: "Novedades de Aether 1.3.1",
    subtitle: "Ajuste rápido en el selector de temas de Ajustes.",
    highlights: [
      {
        label: "Nombres de tema simplificados",
        text: "El selector de Ajustes ahora muestra únicamente Aether y Clásico, sin subtítulos ni texto extra.",
      },
      {
        label: "Colores de acento solo en Aether",
        text: "El selector de colores se oculta automáticamente al activar Clásico para evitar volver al tema base por error, y conserva tu color al regresar a Aether.",
      },
    ],
  },
  "1.3.0": {
    title: "Novedades de Aether 1.3.0",
    subtitle: "Nuevo tema clásico en nogal y latón, mejoras físicas de interacción y actualizador blindado.",
    highlights: [
      {
        label: "Tema físico classic-shelf",
        text: "Nogal aceitado, latón envejecido, iluminación cálida y texturas orgánicas en toda la aplicación.",
      },
      {
        label: "Cajón de Favoritos con desgaste",
        text: "Lomos de vinilo con desgaste determinista/semialeatorio (cantos rasgados, esquinas peladas y cercos de café).",
      },
      {
        label: "Letra y canción en papel envejecido",
        text: "Panel lateral sobre hoja con bordes rotos, arrugas y manchas de café en tinta sepia.",
      },
      {
        label: "Explorar en cubículos de madera",
        text: "5 columnas con placas de latón compactas, portadas alineadas sin giros y rotación dinámica al entrar.",
      },
      {
        label: "Inicio unificado y tocadiscos físico",
        text: "Cabeceras con placas sobre listón, baldas continuas y medallones de latón; el vinilo ya no se reinicia al interactuar (solo reacciona al cambiar de pista o hacer seek).",
      },
      {
        label: "Novedades por versión y actualizador blindado",
        text: "Modal/hoja de novedades una sola vez por versión (adaptable al tema activo) y actualización verificada con updater.log.",
      },
    ],
  },
};

const BLOCKED_UPDATE_STATUSES = new Set(["downloading", "installing", "error", "cancelled"]);

export function normalizeVersion(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^[vV]/, "")
    .split(/[-+]/)[0]
    .trim();
  if (!cleaned) return "";
  const parts = cleaned.split(".").map((p) => p.replace(/\D/g, ""));
  if (!parts[0]) return "";
  const major = String(Number(parts[0] || 0));
  const minor = String(Number(parts[1] || 0));
  const patch = String(Number(parts[2] || 0));
  return `${major}.${minor}.${patch}`;
}

export function getChangelogForVersion(version, fallbackNotes = "") {
  const rawKey = String(version ?? "").trim().replace(/^[vV]/, "");
  const norm = normalizeVersion(version) || getAppVersion();
  const matched = CHANGELOG_ENTRIES[norm] || CHANGELOG_ENTRIES[rawKey];
  if (matched) {
    return { version: norm, ...matched };
  }
  const lines = String(fallbackNotes || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 6);
  const highlights = lines.length > 0
    ? lines.map((text) => ({ label: "", text }))
    : [{ label: "Actualización instalada", text: `Aether se ha actualizado correctamente a la versión ${norm}.` }];
  return {
    version: norm,
    title: `Novedades de Aether ${norm}`,
    subtitle: "Resumen de cambios incluidos en esta versión.",
    highlights,
  };
}

function compareVersions(a, b) {
  const pa = normalizeVersion(a).split(".").map((n) => Number(n || 0));
  const pb = normalizeVersion(b).split(".").map((n) => Number(n || 0));
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function getCurrentNewsId(version = "") {
  const appVer = normalizeVersion(version || getAppVersion());
  const latestVer = normalizeVersion(LATEST_NEWS_ID);
  if (!appVer) return latestVer;
  if (!latestVer) return appVer;
  return compareVersions(latestVer, appVer) >= 0 ? latestVer : appVer;
}

export function hasUnreadWhatsNew({ currentVersion, lastSeenVersion, appUpdateStatus } = {}) {
  return shouldShowWhatsNew({
    currentVersion: getCurrentNewsId(currentVersion),
    lastSeenVersion,
    appUpdateStatus,
  });
}

export function shouldShowWhatsNew({ currentVersion, lastSeenVersion, appUpdateStatus } = {}) {
  const cur = getCurrentNewsId(currentVersion);
  if (!cur) return false;
  if (BLOCKED_UPDATE_STATUSES.has(String(appUpdateStatus || "").toLowerCase())) {
    return false;
  }
  const seen = normalizeVersion(lastSeenVersion);
  return cur !== seen;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

let activeDismissCallback = null;

export function isWhatsNewOpen() {
  const backdrop = document.getElementById("whats-new-backdrop");
  return Boolean(backdrop && !backdrop.classList.contains("hidden"));
}

let whatsNewCloseSeq = 0;
let whatsNewCloseTimer = null;

export function closeWhatsNewModal(invokeCallback = false) {
  const backdrop = document.getElementById("whats-new-backdrop");
  if (!backdrop) return;
  const ver = backdrop.dataset.version || "";
  const cb = activeDismissCallback;
  activeDismissCallback = null;
  if (invokeCallback && typeof cb === "function" && ver) {
    cb(ver);
  }
  const seq = ++whatsNewCloseSeq;
  clearTimeout(whatsNewCloseTimer);
  whatsNewCloseTimer = null;
  if (isAetherBaseTheme() && !prefersReducedMotion() && !backdrop.classList.contains("hidden")) {
    backdrop.classList.add("is-closing");
    whatsNewCloseTimer = setTimeout(() => {
      if (seq !== whatsNewCloseSeq) return;
      whatsNewCloseTimer = null;
      backdrop.classList.remove("is-closing");
      backdrop.classList.add("hidden");
    }, 145);
  } else {
    backdrop.classList.remove("is-closing");
    backdrop.classList.add("hidden");
  }
}

export function openWhatsNewModal({ currentVersion, releaseNotes = "", onDismiss } = {}) {
  const backdrop = document.getElementById("whats-new-backdrop");
  if (!backdrop) return false;
  whatsNewCloseSeq += 1;
  clearTimeout(whatsNewCloseTimer);
  whatsNewCloseTimer = null;
  backdrop.classList.remove("is-closing");

  const entry = getChangelogForVersion(getCurrentNewsId(currentVersion), releaseNotes);
  backdrop.dataset.version = entry.version;
  activeDismissCallback = typeof onDismiss === "function" ? onDismiss : null;

  const badgeEl = document.getElementById("whats-new-badge");
  const titleEl = document.getElementById("whats-new-title");
  const subEl = document.getElementById("whats-new-subtitle");
  const introEl = document.getElementById("whats-new-intro");
  const listEl = document.getElementById("whats-new-list");
  const ackBtn = document.getElementById("whats-new-ack");
  const closeBtn = document.getElementById("whats-new-close");

  if (badgeEl) badgeEl.textContent = `Versión ${entry.version}`;
  if (titleEl) titleEl.textContent = entry.title;
  if (subEl) {
    subEl.textContent = entry.subtitle || "";
    subEl.classList.toggle("hidden", !entry.subtitle);
  }
  if (introEl) {
    introEl.textContent = entry.intro || "";
    introEl.classList.toggle("hidden", !entry.intro);
  }
  if (listEl) {
    listEl.innerHTML = entry.highlights
      .map((item) => {
        const labelHtml = item.label ? `<strong>${escapeHtml(item.label)}:</strong> ` : "";
        return `<li class="whats-new-item">${labelHtml}<span>${escapeHtml(item.text)}</span></li>`;
      })
      .join("");
  }

  const handleExplicitClose = () => closeWhatsNewModal(true);
  if (ackBtn) ackBtn.onclick = handleExplicitClose;
  if (closeBtn) closeBtn.onclick = handleExplicitClose;

  backdrop.classList.remove("hidden");
  if (ackBtn) {
    setTimeout(() => {
      try {
        ackBtn.focus({ preventScroll: true });
      } catch {
        ackBtn.focus();
      }
    }, 30);
  }
  return true;
}
