import {
  buildThumbUrl,
  formatTrackDuration,
  getCurrentTrack,
  getTrackKey,
  isClassicShelfTheme,
  isTrackFavorite,
  renderArtistLinksHtml,
  state,
} from "../state.js";
import { getTrackCoverUrl } from "../theme.js";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

let lastActiveLineIndex = -2;
let lastLyricsTrackKey = "";
let manualLyricsScrollUntil = 0;
let lyricSeekInFlight = false;

const VINYL_DEG_PER_SEC = 360 / 14;
const ttState = {
  trackKey: "",
  angleDeg: 0,
  lastFrameTs: 0,
  lastKnownPlaying: false,
  seekNudgeRem: 0,
  rafId: 0,
  didLiveScrub: false,
  liveScrubLastSec: 0,
};

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function wrapAngle360(deg) {
  return ((deg % 360) + 360) % 360;
}

function stopTurntableLoop() {
  if (ttState.rafId) {
    cancelAnimationFrame(ttState.rafId);
    ttState.rafId = 0;
  }
}

function applyTurntableAngleToDom() {
  const spinNodes = document.querySelectorAll(".classic-turntable .cs-tt-spin-group");
  if (spinNodes.length === 0) {
    stopTurntableLoop();
    return false;
  }
  const value = `${ttState.angleDeg.toFixed(2)}deg`;
  spinNodes.forEach((el) => {
    el.style.setProperty("--tt-spin-angle", value);
  });
  return true;
}

function stepTurntableFrame(now) {
  ttState.rafId = 0;
  const spinNodes = document.querySelectorAll(".classic-turntable .cs-tt-spin-group");
  if (spinNodes.length === 0) {
    return;
  }
  const dt = ttState.lastFrameTs > 0 ? Math.max(0, Math.min(0.1, (now - ttState.lastFrameTs) / 1000)) : 0;
  ttState.lastFrameTs = now;

  if (state.isPlaying) {
    ttState.angleDeg = wrapAngle360(ttState.angleDeg + dt * VINYL_DEG_PER_SEC);
  }

  if (Math.abs(ttState.seekNudgeRem) > 0.08) {
    const delta = ttState.seekNudgeRem * Math.min(1, dt * 11);
    ttState.angleDeg = wrapAngle360(ttState.angleDeg + delta);
    ttState.seekNudgeRem -= delta;
  } else if (ttState.seekNudgeRem !== 0) {
    ttState.angleDeg = wrapAngle360(ttState.angleDeg + ttState.seekNudgeRem);
    ttState.seekNudgeRem = 0;
  }

  applyTurntableAngleToDom();

  if ((state.isPlaying || Math.abs(ttState.seekNudgeRem) > 0.08) && !prefersReducedMotion()) {
    ttState.rafId = requestAnimationFrame(stepTurntableFrame);
  }
}

function ensureTurntableLoop() {
  const needsLoop = (state.isPlaying || Math.abs(ttState.seekNudgeRem) > 0.08) && !prefersReducedMotion();
  if (!needsLoop) {
    stopTurntableLoop();
    return;
  }
  if (!document.querySelector(".classic-turntable .cs-tt-spin-group")) {
    stopTurntableLoop();
    return;
  }
  if (!ttState.rafId) {
    ttState.lastFrameTs = performance.now();
    ttState.rafId = requestAnimationFrame(stepTurntableFrame);
  }
}

function syncTurntableTrack(track) {
  if (!track) {
    ttState.trackKey = "";
    ttState.angleDeg = 0;
    ttState.seekNudgeRem = 0;
    ttState.didLiveScrub = false;
    ttState.lastKnownPlaying = false;
    stopTurntableLoop();
    return;
  }
  const key = getTrackKey(track);
  const now = performance.now();
  if (key !== ttState.trackKey) {
    ttState.trackKey = key;
    ttState.angleDeg = 0;
    ttState.seekNudgeRem = 0;
    ttState.didLiveScrub = false;
    ttState.lastFrameTs = now;
  } else if (
    ttState.lastKnownPlaying &&
    state.isPlaying &&
    !ttState.rafId &&
    ttState.lastFrameTs > 0 &&
    !prefersReducedMotion()
  ) {
    const elapsedSec = Math.max(0, (now - ttState.lastFrameTs) / 1000);
    ttState.angleDeg = wrapAngle360(ttState.angleDeg + elapsedSec * VINYL_DEG_PER_SEC);
    ttState.lastFrameTs = now;
  }
  ttState.lastKnownPlaying = Boolean(state.isPlaying);
  applyTurntableAngleToDom();
  ensureTurntableLoop();
}

export function syncTurntableProgress(currentTimeSec, durationSec) {
  const tables = document.querySelectorAll(".classic-turntable");
  if (tables.length === 0) {
    stopTurntableLoop();
    return;
  }

  const hasDur = Number.isFinite(durationSec) && durationSec > 0;
  const ratio = hasDur ? Math.max(0, Math.min(1, (currentTimeSec || 0) / durationSec)) : 0;
  // Real groove sweep measured on Tocadiscos.jpeg + agujaTocadiscos.png:
  // parked = -26deg (off vinyl), start 0% = -18deg (outer groove), end 100% = +2deg (inner runout)
  const angleDeg = state.isPlaying ? -18 + ratio * 20 : -26;
  const angleValue = `${angleDeg.toFixed(2)}deg`;

  tables.forEach((el) => {
    el.classList.toggle("is-playing", Boolean(state.isPlaying));
    el.style.setProperty("--tt-arm-angle", angleValue);
  });

  ttState.lastKnownPlaying = Boolean(state.isPlaying);
  applyTurntableAngleToDom();
  ensureTurntableLoop();
}

export function previewTurntableSeek(fraction, durationSec) {
  const tables = document.querySelectorAll(".classic-turntable");
  if (tables.length === 0) return;

  const hasDur = Number.isFinite(durationSec) && durationSec > 0;
  const ratio = Math.max(0, Math.min(1, Number(fraction) || 0));
  const nextSec = hasDur ? ratio * durationSec : 0;

  if (!ttState.didLiveScrub) {
    const audioEl = document.getElementById("audio-element");
    ttState.liveScrubLastSec = Number(audioEl?.currentTime) || 0;
    ttState.didLiveScrub = true;
  }

  const deltaDeg = Math.max(-60, Math.min(60, (nextSec - ttState.liveScrubLastSec) * 24));
  ttState.liveScrubLastSec = nextSec;
  ttState.angleDeg = wrapAngle360(ttState.angleDeg + deltaDeg);
  applyTurntableAngleToDom();

  const armDeg = state.isPlaying ? -18 + ratio * 20 : -26;
  const armVal = `${armDeg.toFixed(2)}deg`;
  tables.forEach((el) => {
    el.style.setProperty("--tt-arm-angle", armVal);
  });
}

export function notifyTurntableSeek(prevTimeSec, nextTimeSec, durationSec) {
  if (ttState.didLiveScrub) {
    ttState.didLiveScrub = false;
    syncTurntableProgress(nextTimeSec, durationSec);
    return;
  }

  const deltaSec = (Number(nextTimeSec) || 0) - (Number(prevTimeSec) || 0);
  if (Math.abs(deltaSec) > 0.15) {
    const impulse = Math.max(-135, Math.min(135, deltaSec * 14));
    if (prefersReducedMotion()) {
      ttState.angleDeg = wrapAngle360(ttState.angleDeg + impulse * 0.35);
      applyTurntableAngleToDom();
    } else {
      ttState.seekNudgeRem = Math.max(-180, Math.min(180, ttState.seekNudgeRem + impulse));
      ensureTurntableLoop();
    }
  }
  syncTurntableProgress(nextTimeSec, durationSec);
}

export function syncLyricsProgress(currentTimeSec, durationSec) {
  const container = document.getElementById("np-lyrics-container");
  if (!container) {
    return;
  }

  const trackKey = String(container.dataset.lyricsTrackKey || "");
  if (trackKey !== lastLyricsTrackKey) {
    lastLyricsTrackKey = trackKey;
    lastActiveLineIndex = -2;
  }

  const lineNodes = container.querySelectorAll(".lyric-line");
  if (lineNodes.length === 0) return;

  const isTimed = container.dataset.timed === "true";
  let activeIdx = -1;

  if (isTimed) {
    // Small 80ms visual lead compensates CSS transition onset so active highlight feels on beat
    const nowMs = Math.max(0, (currentTimeSec || 0) * 1000 + 80);
    for (let i = 0; i < lineNodes.length; i += 1) {
      const startMs = Number(lineNodes[i].dataset.startMs || 0);
      if (nowMs >= startMs) {
        activeIdx = i;
      } else {
        break;
      }
    }
  } else if (Number.isFinite(durationSec) && durationSec > 0) {
    const rawRatio = Math.max(0, Math.min(1, (currentTimeSec || 0) / durationSec));
    const effective = Math.max(0, Math.min(0.9999, (rawRatio - 0.04) / 0.92));
    activeIdx = Math.floor(effective * lineNodes.length);
  } else {
    activeIdx = 0;
  }

  if (activeIdx !== lastActiveLineIndex) {
    lastActiveLineIndex = activeIdx;

    lineNodes.forEach((node, idx) => {
      node.classList.remove("past", "active", "upcoming");
      if (activeIdx < 0) {
        node.classList.add("upcoming");
      } else if (idx < activeIdx) {
        node.classList.add("past");
      } else if (idx === activeIdx) {
        node.classList.add("active");
      } else {
        node.classList.add("upcoming");
      }
    });

    if (activeIdx >= 0 && Date.now() > manualLyricsScrollUntil) {
      const activeEl = lineNodes[activeIdx];
      const targetTop = Math.max(
        0,
        activeEl.offsetTop - container.clientHeight * 0.36
      );
      container.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }
}

function renderDownloadAction(track) {
  if (!track || !track.isRemote || !track.videoId) {
    return "";
  }
  const job = state.downloads.get(track.videoId);
  const saved = state.savedVideoIds.has(track.videoId);

  if (saved || job?.status === "completed") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn done" disabled>Descargado &#10003;</button>`;
  }
  if (job?.status === "queued") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn" disabled>En cola...</button>`;
  }
  if (job?.status === "waiting") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn" disabled>Pausa ${escapeHtml(job.eta || "...")}</button>`;
  }
  if (job?.status === "downloading") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn" disabled>Descargando ${Math.round(job.progress || 0)}%</button>`;
  }
  if (job?.status === "processing") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn" disabled>Procesando...</button>`;
  }
  if (job?.status === "error") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn error">Reintentar descarga</button>`;
  }
  return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn">Descargar</button>`;
}

function renderCoverLabelHtml(current, coverUrl) {
  return coverUrl
    ? `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(current?.title || "")}" draggable="false" />`
    : `<img class="cs-tt-cover-fallback" src="/assets/aether-icon.svg" alt="" draggable="false" />`;
}

function renderBaseCoverHtml(current, coverUrl) {
  return coverUrl
    ? `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(current?.title || "")}" />`
    : `<svg viewBox="0 0 24 24" width="84" height="84" fill="none" stroke="currentColor" stroke-width="1.3">
         <circle cx="12" cy="12" r="9" />
         <circle cx="12" cy="12" r="2.6" />
       </svg>`;
}

function renderStageActionsHtml(current) {
  const badge = current.isRemote ? "STREAM REMOTO" : (current.format || "LOCAL").toUpperCase();
  const liked = isTrackFavorite(current);
  return `
    <span class="format-badge">${escapeHtml(badge)}</span>
    <button id="np-like-track" class="btn btn-secondary btn-sm np-like-btn${liked ? " liked" : ""}" aria-pressed="${liked ? "true" : "false"}">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
      <span>${liked ? "En Favoritos" : "Me gusta"}</span>
    </button>
    <button id="np-add-playlist" class="btn btn-ghost btn-sm">+ Playlist</button>
    ${renderDownloadAction(current)}
  `;
}

function renderTopbarImmersiveInnerHtml() {
  const immersiveLabel = state.immersiveMode ? "Salir de pantalla completa (Esc)" : "Pantalla completa";
  return `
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

function renderSongArtistMetaHtml(current) {
  const artistHtml = renderArtistLinksHtml(current?.artist || "Artista desconocido");
  const albumText = String(current?.album || "").trim();
  return albumText ? `${artistHtml} · ${escapeHtml(albumText)}` : artistHtml;
}

function renderLeftStage(current, isClassic) {
  if (!current) {
    return `
      <div class="np-stage" data-track-key="" data-cover-url="">
        <div class="np-cover-card">
          <svg viewBox="0 0 24 24" width="76" height="76" fill="none" stroke="currentColor" stroke-width="1.3">
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="2.6" />
          </svg>
        </div>
        <div class="np-song-meta">
          <h2 class="np-song-title">Aether listo para sonar</h2>
          <p class="np-song-artist">Escribe en el buscador superior para encontrar cualquier canción al instante o reproduce tu biblioteca local.</p>
        </div>
        <div class="np-stage-actions">
          <button id="np-empty-play-lib" class="btn btn-primary" ${state.tracks.length === 0 ? "disabled" : ""}>Reproducir biblioteca (${state.tracks.length})</button>
          <button id="np-empty-explore" class="btn btn-secondary">Explorar</button>
        </div>
      </div>
    `;
  }

  const trackKey = getTrackKey(current);
  const coverUrl = getTrackCoverUrl(current);
  const classicStageHtml = isClassic
    ? `
      <div class="classic-turntable ${state.isPlaying ? "is-playing" : ""}" aria-label="Tocadiscos">
        <img class="cs-tt-base" src="/assets/classic-shelf/parts/turntable-base-real.png" alt="" draggable="false" />
        <div class="cs-tt-vinyl-layer">
          <div class="cs-tt-spin-group">
            <img class="cs-tt-vinyl-img" src="/assets/classic-shelf/parts/vinyl-record-blank.png" alt="" draggable="false" />
            <div class="cs-tt-cover-label">
              ${renderCoverLabelHtml(current, coverUrl)}
            </div>
          </div>
          <span class="cs-tt-spindle" aria-hidden="true"></span>
        </div>
        <div class="cs-tt-tonearm-layer" aria-hidden="true">
          <img class="cs-tt-tonearm-img" src="/assets/classic-shelf/parts/turntable-arm-real.png" alt="" draggable="false" />
        </div>
      </div>
    `
    : `<div class="np-cover-card">${renderBaseCoverHtml(current, coverUrl)}</div>`;

  return `
    <div class="np-stage" data-track-key="${escapeHtml(trackKey)}" data-cover-url="${escapeHtml(coverUrl)}">
      ${classicStageHtml}
      <div class="np-song-meta">
        <h2 class="np-song-title">${escapeHtml(current.title || current.fileName)}</h2>
        <p class="np-song-artist" data-artist-sig="${escapeHtml(`${current.artist || ""}|${current.album || ""}`)}">${renderSongArtistMetaHtml(current)}</p>
      </div>
      <div class="np-stage-actions">
        ${renderStageActionsHtml(current)}
      </div>
    </div>
  `;
}

function renderUpNextTab(current) {
  const headerBtn = state.queue.length > 0
    ? `<button id="np-save-queue-pl" class="btn btn-secondary btn-sm">Guardar playlist</button>`
    : "";

  const header = `
    <div class="np-queue-subcard">
      <div class="np-queue-ctx">${escapeHtml(state.queueContextTitle || "Cola de reproducción")}</div>
      <div class="np-queue-tools">
        ${headerBtn}
        <label class="switch-label">
          <span>Reproducción automática</span>
          <button
            id="autoplay-toggle"
            class="switch-btn"
            role="switch"
            aria-checked="${state.autoplay ? "true" : "false"}"
          ></button>
        </label>
      </div>
    </div>
  `;

  if (state.queue.length === 0) {
    return header + `
      <div class="np-panel-body">
        <div class="empty-state" style="margin:12px;">
          <h2>Cola vacía</h2>
          <p>Elige una canción de tu biblioteca o escribe arriba para reproducir al instante.</p>
        </div>
      </div>
    `;
  }

  const eqHtml = `
    <span class="eq-badge ${state.isPlaying ? "" : "paused"}" aria-hidden="true">
      <span class="eq-bar"></span>
      <span class="eq-bar"></span>
      <span class="eq-bar"></span>
    </span>
  `;

  const items = state.queue
    .map((track, idx) => {
      const isActive = idx === state.queueIndex;
      const thumb = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
      return `
        <div class="np-track-row ${isActive ? "active" : ""}" data-q-idx="${idx}">
          <div class="thumb-wrap">
            <div class="track-thumb">
              ${thumb ? `<img src="${escapeHtml(thumb)}" alt="" style="width:100%;height:100%;object-fit:cover;" />` : `<span>${idx + 1}</span>`}
            </div>
            ${isActive ? eqHtml : ""}
          </div>
          <div class="np-track-info">
            <div class="np-track-title">${escapeHtml(track.title)}</div>
            <div class="np-track-sub">${escapeHtml(track.artist)}${track.isRemote ? " · Remoto" : ""}</div>
          </div>
          <span class="np-track-dur">${formatTrackDuration(track)}</span>
          <button class="icon-btn np-remove-q" data-q-idx="${idx}" aria-label="Quitar de la cola">&times;</button>
        </div>
      `;
    })
    .join("");

  return header + `<div class="np-panel-body">${items}</div>`;
}

function renderLyricsTab(current) {
  if (!current) {
    return `<div class="np-panel-body"><div class="empty-state" style="margin:14px;"><h2>Sin pista activa</h2><p>Reproduce una canción para ver su letra.</p></div></div>`;
  }
  const key = getTrackKey(current);
  const cached = state.lyricsByKey.get(key);

  if (state.lyricsLoading && !cached) {
    return `<div class="np-panel-body"><div class="empty-state" style="margin:14px;"><h2>Cargando letra...</h2><p>Consultando letra para "${escapeHtml(current.title)}".</p></div></div>`;
  }
  if (!cached || !cached.available || !cached.lyrics) {
    return `
      <div class="np-panel-body">
        <div class="empty-state" style="margin:14px;">
          <h2>Letra no disponible</h2>
          <p>${escapeHtml(cached?.message || "No se encontró letra para esta pista.")}</p>
          <button id="np-retry-lyrics" class="btn btn-secondary btn-sm">Reintentar</button>
        </div>
      </div>
    `;
  }

  lastActiveLineIndex = -2;
  lastLyricsTrackKey = key;
  const timed = Boolean(cached.hasTimestamps && Array.isArray(cached.lines) && cached.lines.length > 0);
  const syncDurationSec = Number(cached.syncDurationSec || 0);
  let linesHtml = "";

  if (timed) {
    linesHtml = cached.lines
      .map((line) => {
        const text = (line.text || "").trim();
        if (!text) return `<div class="lyric-gap"></div>`;
        return `<div class="lyric-line clickable upcoming" data-start-ms="${Number(line.startMs || 0)}">${escapeHtml(text)}</div>`;
      })
      .join("");
  } else {
    const rawLines = String(cached.lyrics || "").split(/\r?\n/);
    const nonEmptyCount = rawLines.filter((l) => l.trim()).length || 1;
    let nonEmptyIdx = 0;
    linesHtml = rawLines
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return `<div class="lyric-gap"></div>`;
        const idx = nonEmptyIdx++;
        return `<div class="lyric-line clickable upcoming" data-line-idx="${idx}" data-line-total="${nonEmptyCount}">${escapeHtml(trimmed)}</div>`;
      })
      .join("");
  }

  const syncTag = timed ? " · Letra sincronizada (haz clic en una línea para saltar)" : " · Seguimiento progresivo (haz clic para saltar)";

  return `
    <div id="np-lyrics-container" class="np-lyrics-container" data-timed="${timed ? "true" : "false"}" data-lyrics-track-key="${escapeHtml(key)}" data-sync-duration-sec="${syncDurationSec}">
      ${linesHtml}
      <div class="np-lyrics-source">${escapeHtml(cached.source || "YouTube Music")}${syncTag}</div>
    </div>
  `;
}

function renderSimilarTab(current) {
  if (!current) {
    return `<div class="np-panel-body"><div class="empty-state" style="margin:14px;"><h2>Sin pista activa</h2><p>Reproduce una canción para descubrir temas similares.</p></div></div>`;
  }
  const key = getTrackKey(current);
  const cached = state.relatedByKey.get(key);

  if (state.relatedLoading && !cached) {
    return `<div class="np-panel-body"><div class="empty-state" style="margin:14px;"><h2>Buscando similares...</h2><p>Creando recomendaciones basadas en "${escapeHtml(current.title)}".</p></div></div>`;
  }
  if (!cached || !Array.isArray(cached.tracks) || cached.tracks.length === 0) {
    return `
      <div class="np-panel-body">
        <div class="empty-state" style="margin:14px;">
          <h2>Sin recomendaciones todavía</h2>
          <p>${escapeHtml(cached?.message || "No se pudieron obtener canciones similares.")}</p>
          <button id="np-retry-related" class="btn btn-secondary btn-sm">Buscar similares</button>
        </div>
      </div>
    `;
  }

  const rows = cached.tracks
    .map((track, idx) => {
      const thumb = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
      return `
        <div class="np-track-row np-related-row" data-rel-idx="${idx}">
          <div class="thumb-wrap">
            <div class="track-thumb">
              ${thumb ? `<img src="${escapeHtml(thumb)}" alt="" style="width:100%;height:100%;object-fit:cover;" />` : `${idx + 1}`}
            </div>
          </div>
          <div class="np-track-info">
            <div class="np-track-title">${escapeHtml(track.title)}</div>
            <div class="np-track-sub">${escapeHtml(track.artist)}</div>
          </div>
          <span class="np-track-dur">${formatTrackDuration(track)}</span>
          <button class="btn btn-ghost btn-sm np-rel-enqueue" data-rel-idx="${idx}">+ Cola</button>
        </div>
      `;
    })
    .join("");

  return `<div class="np-panel-body">${rows}</div>`;
}

function bindStageActionListeners(container, actions) {
  container.querySelector("#np-like-track")?.addEventListener("click", () => {
    const cur = getCurrentTrack();
    if (cur) actions.toggleFavorite(cur);
  });
  container.querySelector("#np-add-playlist")?.addEventListener("click", () => {
    const cur = getCurrentTrack();
    if (cur) actions.openAddToPlaylistModal(cur);
  });
  container.querySelector("#np-save-track")?.addEventListener("click", () => {
    const cur = getCurrentTrack();
    if (cur?.isRemote) actions.downloadRemoteTrack(cur);
  });
}

function bindRightPanelListeners(panelEl, actions) {
  if (!panelEl) return;
  panelEl.querySelector("#np-save-queue-pl")?.addEventListener("click", actions.saveQueueAsPlaylist);
  panelEl.querySelector("#autoplay-toggle")?.addEventListener("click", actions.toggleAutoplay);

  panelEl.querySelectorAll(".np-track-row[data-q-idx]").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      actions.playQueueIndex(Number(row.dataset.qIdx));
    });
  });

  panelEl.querySelectorAll(".np-remove-q").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      actions.removeFromQueue(Number(btn.dataset.qIdx));
    });
  });

  const cur = getCurrentTrack();
  const relKey = getTrackKey(cur);
  const relTracks = state.relatedByKey.get(relKey)?.tracks || [];
  panelEl.querySelectorAll(".np-related-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      const idx = Number(row.dataset.relIdx);
      actions.playList(relTracks, idx, `Similares a ${cur?.title || "pista"}`);
    });
  });
  panelEl.querySelectorAll(".np-rel-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = relTracks[Number(btn.dataset.relIdx)];
      if (t) actions.enqueue(t);
    });
  });

  const lyricsBox = panelEl.querySelector("#np-lyrics-container");
  if (lyricsBox) {
    if (lyricsBox.dataset.lyricsEventsBound !== "1") {
      lyricsBox.dataset.lyricsEventsBound = "1";
      const pauseAutoScroll = () => {
        manualLyricsScrollUntil = Date.now() + 4000;
      };
      lyricsBox.addEventListener("wheel", pauseAutoScroll, { passive: true });
      lyricsBox.addEventListener("pointerdown", pauseAutoScroll, { passive: true });
      lyricsBox.addEventListener("touchstart", pauseAutoScroll, { passive: true });

      lyricsBox.addEventListener("click", (ev) => {
        if (lyricSeekInFlight) return;
        const lineEl = ev.target?.closest?.(".lyric-line");
        if (!lineEl || !lyricsBox.contains(lineEl)) return;
        const selected = window.getSelection?.()?.toString()?.trim();
        if (selected) return;

        const audioEl = document.getElementById("audio-element");
        const dur = Number.isFinite(audioEl?.duration) && audioEl.duration > 0
          ? audioEl.duration
          : Number(getCurrentTrack()?.durationSec || 0);

        let targetSec = null;
        if (lineEl.dataset.startMs !== undefined) {
          targetSec = Math.max(0, Number(lineEl.dataset.startMs || 0) / 1000);
        } else if (lineEl.dataset.lineIdx !== undefined && dur > 0) {
          const idx = Number(lineEl.dataset.lineIdx || 0);
          const total = Math.max(1, Number(lineEl.dataset.lineTotal || 1));
          const ratio = Math.max(0, Math.min(0.99, (idx / total) * 0.92 + 0.04));
          targetSec = ratio * dur;
        }
        if (targetSec === null || !Number.isFinite(targetSec)) return;

        lyricSeekInFlight = true;
        console.debug("[Lyrics] click -> seek:start", { targetSec, dur });
        try {
          manualLyricsScrollUntil = 0;
          lastActiveLineIndex = -2;
          actions.seekSeconds?.(targetSec);
          syncLyricsProgress(targetSec, dur);
        } finally {
          lyricSeekInFlight = false;
          console.debug("[Lyrics] click -> seek:end", { targetSec });
        }
      });
    }

    const audioEl = document.getElementById("audio-element");
    if (audioEl) {
      syncLyricsProgress(audioEl.currentTime || 0, audioEl.duration || cur?.durationSec || 0);
    }
  }

  panelEl.querySelector("#np-retry-lyrics")?.addEventListener("click", () => actions.loadLyricsForCurrent(true));
  panelEl.querySelector("#np-retry-related")?.addEventListener("click", () => actions.loadRelatedForCurrent(true));
}

export function renderNowPlayingView(container, actions) {
  const current = getCurrentTrack();
  const hasTrack = Boolean(current);
  const isClassic = isClassicShelfTheme();
  const trackKey = current ? getTrackKey(current) : "";
  const coverUrl = current ? getTrackCoverUrl(current) : "";
  const cachedLyrics = current ? state.lyricsByKey.get(trackKey) : null;
  const lyricsSig = state.nowPlayingTab === "lyrics"
    ? `${trackKey}|${cachedLyrics?.available ? 1 : 0}|${cachedLyrics?.hasTimestamps ? 1 : 0}|${state.lyricsLoading ? 1 : 0}`
    : "";

  const buildTabBody = () => {
    if (state.nowPlayingTab === "lyrics") return renderLyricsTab(current);
    if (state.nowPlayingTab === "similar") return renderSimilarTab(current);
    return renderUpNextTab(current);
  };

  const existingShell = container.querySelector('.np-shell[data-np-mounted="1"]');
  const canPatchInPlace =
    existingShell &&
    existingShell.dataset.hasTrack === (hasTrack ? "1" : "0") &&
    existingShell.dataset.classic === (isClassic ? "1" : "0");

  if (!canPatchInPlace) {
    const tabBody = buildTabBody();
    const topbarHtml = `
      <div class="np-topbar">
        <button id="np-back-btn" class="btn btn-ghost btn-sm" type="button">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
            <path d="m15 18-6-6 6-6" />
          </svg>
          <span>Volver</span>
        </button>
        <button id="np-immersive-btn" class="btn btn-ghost btn-sm" type="button" aria-pressed="${state.immersiveMode ? "true" : "false"}">
          ${renderTopbarImmersiveInnerHtml()}
        </button>
      </div>
    `;

    container.innerHTML = `
      <div class="np-shell" data-np-mounted="1" data-has-track="${hasTrack ? "1" : "0"}" data-classic="${isClassic ? "1" : "0"}">
        ${topbarHtml}
        <div class="now-playing-grid">
          ${renderLeftStage(current, isClassic)}
          <section class="np-glass-panel" aria-label="Panel de reproducción" data-lyrics-sig="${escapeHtml(lyricsSig)}">
            <div class="np-tabs" role="tablist">
              <button class="np-tab ${state.nowPlayingTab === "upnext" ? "active" : ""}" data-np-tab="upnext">A continuación</button>
              <button class="np-tab ${state.nowPlayingTab === "lyrics" ? "active" : ""}" data-np-tab="lyrics">Letra</button>
              <button class="np-tab ${state.nowPlayingTab === "similar" ? "active" : ""}" data-np-tab="similar">Similares</button>
            </div>
            ${tabBody}
          </section>
        </div>
      </div>
    `;

    container.querySelector("#np-back-btn")?.addEventListener("click", actions.goBackOrHome);
    container.querySelector("#np-immersive-btn")?.addEventListener("click", actions.toggleImmersiveMode);
    container.querySelector("#np-empty-explore")?.addEventListener("click", () => actions.navigate("remote"));
    container.querySelector("#np-empty-play-lib")?.addEventListener("click", () => {
      if (state.tracks.length > 0) actions.playList(state.tracks, 0, "Biblioteca local");
    });
    container.querySelectorAll(".np-tab").forEach((tabBtn) => {
      tabBtn.addEventListener("click", () => actions.setNowPlayingTab(tabBtn.dataset.npTab));
    });

    bindStageActionListeners(container, actions);
    container.querySelector(".np-song-artist")?.addEventListener("click", (ev) => {
      const btn = ev.target.closest(".artist-inline-link");
      if (!btn) return;
      ev.preventDefault();
      ev.stopPropagation();
      const artistName = String(btn.dataset.openArtist || "").trim();
      if (!artistName) return;
      if (state.immersiveMode) {
        state.immersiveMode = false;
      }
      actions.openArtistProfile({ name: artistName });
    });
    bindRightPanelListeners(container.querySelector(".np-glass-panel"), actions);
  } else {
    const immersiveBtn = existingShell.querySelector("#np-immersive-btn");
    if (immersiveBtn) {
      immersiveBtn.setAttribute("aria-pressed", state.immersiveMode ? "true" : "false");
      immersiveBtn.innerHTML = renderTopbarImmersiveInnerHtml();
    }

    if (hasTrack) {
      const stageEl = existingShell.querySelector(".np-stage");
      if (stageEl) {
        const titleEl = stageEl.querySelector(".np-song-title");
        if (titleEl) {
          const nextTitle = current.title || current.fileName || "";
          if (titleEl.textContent !== nextTitle) titleEl.textContent = nextTitle;
        }
        const artistEl = stageEl.querySelector(".np-song-artist");
        if (artistEl) {
          const nextSig = `${current.artist || ""}|${current.album || ""}`;
          if (artistEl.dataset.artistSig !== nextSig) {
            artistEl.dataset.artistSig = nextSig;
            artistEl.innerHTML = renderSongArtistMetaHtml(current);
          }
        }
        if (stageEl.dataset.coverUrl !== coverUrl) {
          if (isClassic) {
            const labelEl = stageEl.querySelector(".cs-tt-cover-label");
            if (labelEl) labelEl.innerHTML = renderCoverLabelHtml(current, coverUrl);
          } else {
            const cardEl = stageEl.querySelector(".np-cover-card");
            if (cardEl) cardEl.innerHTML = renderBaseCoverHtml(current, coverUrl);
          }
          stageEl.dataset.coverUrl = coverUrl;
        }
        stageEl.dataset.trackKey = trackKey;
        const actionsEl = stageEl.querySelector(".np-stage-actions");
        if (actionsEl) {
          actionsEl.innerHTML = renderStageActionsHtml(current);
          bindStageActionListeners(actionsEl, actions);
        }
      }
    }

    const panelEl = existingShell.querySelector(".np-glass-panel");
    if (panelEl) {
      panelEl.querySelectorAll(".np-tab").forEach((tabBtn) => {
        tabBtn.classList.toggle("active", tabBtn.dataset.npTab === state.nowPlayingTab);
      });

      const keepLyricsDom =
        state.nowPlayingTab === "lyrics" &&
        panelEl.dataset.lyricsSig === lyricsSig &&
        Boolean(panelEl.querySelector("#np-lyrics-container"));

      if (!keepLyricsDom) {
        const tabsEl = panelEl.querySelector(".np-tabs");
        if (tabsEl) {
          while (tabsEl.nextSibling) {
            tabsEl.nextSibling.remove();
          }
          tabsEl.insertAdjacentHTML("afterend", buildTabBody());
        }
        panelEl.dataset.lyricsSig = lyricsSig;
        bindRightPanelListeners(panelEl, actions);
      } else {
        const audioEl = document.getElementById("audio-element");
        if (audioEl) {
          syncLyricsProgress(audioEl.currentTime || 0, audioEl.duration || current?.durationSec || 0);
        }
      }
    }
  }

  const audioEl = document.getElementById("audio-element");
  syncTurntableTrack(current);
  syncTurntableProgress(audioEl?.currentTime || 0, audioEl?.duration || current?.durationSec || 0);
}
