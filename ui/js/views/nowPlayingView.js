import {
  buildThumbUrl,
  formatTrackDuration,
  getCurrentTrack,
  getTrackKey,
  isTrackFavorite,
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
let manualLyricsScrollUntil = 0;

export function syncLyricsProgress(currentTimeSec, durationSec) {
  const container = document.getElementById("np-lyrics-container");
  if (!container) return;

  const lineNodes = container.querySelectorAll(".lyric-line");
  if (lineNodes.length === 0) return;

  const isTimed = container.dataset.timed === "true";
  let activeIdx = -1;

  if (isTimed) {
    const nowMs = Math.max(0, (currentTimeSec || 0) * 1000);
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

  if (activeIdx === lastActiveLineIndex) {
    return;
  }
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

function renderLeftStage(current) {
  if (!current) {
    return `
      <div class="np-stage">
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

  const coverUrl = getTrackCoverUrl(current);
  const coverHtml = coverUrl
    ? `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(current.title)}" />`
    : `<svg viewBox="0 0 24 24" width="84" height="84" fill="none" stroke="currentColor" stroke-width="1.3">
         <circle cx="12" cy="12" r="9" />
         <circle cx="12" cy="12" r="2.6" />
       </svg>`;

  const badge = current.isRemote ? "STREAM REMOTO" : (current.format || "LOCAL").toUpperCase();
  const liked = isTrackFavorite(current);

  return `
    <div class="np-stage">
      <div class="np-cover-card">${coverHtml}</div>
      <div class="np-song-meta">
        <h2 class="np-song-title">${escapeHtml(current.title || current.fileName)}</h2>
        <p class="np-song-artist">${escapeHtml(current.artist || "Artista desconocido")} · ${escapeHtml(current.album || "")}</p>
      </div>
      <div class="np-stage-actions">
        <span class="format-badge">${escapeHtml(badge)}</span>
        <button id="np-like-track" class="btn btn-secondary btn-sm np-like-btn${liked ? " liked" : ""}" aria-pressed="${liked ? "true" : "false"}">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          <span>${liked ? "En Favoritos" : "Me gusta"}</span>
        </button>
        <button id="np-add-playlist" class="btn btn-ghost btn-sm">+ Playlist</button>
        ${renderDownloadAction(current)}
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
  const timed = Boolean(cached.hasTimestamps && Array.isArray(cached.lines) && cached.lines.length > 0);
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
    linesHtml = String(cached.lyrics || "")
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return `<div class="lyric-gap"></div>`;
        return `<div class="lyric-line upcoming">${escapeHtml(trimmed)}</div>`;
      })
      .join("");
  }

  const syncTag = timed ? " · Letra sincronizada (haz clic en una línea para saltar)" : " · Seguimiento progresivo";

  return `
    <div id="np-lyrics-container" class="np-lyrics-container" data-timed="${timed ? "true" : "false"}">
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

export function renderNowPlayingView(container, actions) {
  const current = getCurrentTrack();

  let tabBody = "";
  if (state.nowPlayingTab === "lyrics") {
    tabBody = renderLyricsTab(current);
  } else if (state.nowPlayingTab === "similar") {
    tabBody = renderSimilarTab(current);
  } else {
    tabBody = renderUpNextTab(current);
  }

  const immersiveLabel = state.immersiveMode ? "Salir de pantalla completa (Esc)" : "Pantalla completa";
  const topbarHtml = `
    <div class="np-topbar">
      <button id="np-back-btn" class="btn btn-ghost btn-sm" type="button">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
          <path d="m15 18-6-6 6-6" />
        </svg>
        <span>Volver</span>
      </button>
      <button id="np-immersive-btn" class="btn btn-ghost btn-sm" type="button" aria-pressed="${state.immersiveMode ? "true" : "false"}">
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
  `;

  container.innerHTML = `
    <div class="np-shell">
      ${topbarHtml}
      <div class="now-playing-grid">
        ${renderLeftStage(current)}
        <section class="np-glass-panel" aria-label="Panel de reproducción">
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

  container.querySelector("#np-like-track")?.addEventListener("click", () => {
    if (current) actions.toggleFavorite(current);
  });
  container.querySelector("#np-add-playlist")?.addEventListener("click", () => {
    if (current) actions.openAddToPlaylistModal(current);
  });
  container.querySelector("#np-save-track")?.addEventListener("click", () => {
    if (current?.isRemote) actions.downloadRemoteTrack(current);
  });
  container.querySelector("#np-save-queue-pl")?.addEventListener("click", actions.saveQueueAsPlaylist);
  container.querySelector("#autoplay-toggle")?.addEventListener("click", actions.toggleAutoplay);

  container.querySelectorAll(".np-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => actions.setNowPlayingTab(tabBtn.dataset.npTab));
  });

  container.querySelectorAll(".np-track-row[data-q-idx]").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      actions.playQueueIndex(Number(row.dataset.qIdx));
    });
  });

  container.querySelectorAll(".np-remove-q").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      actions.removeFromQueue(Number(btn.dataset.qIdx));
    });
  });

  const relKey = getTrackKey(current);
  const relTracks = state.relatedByKey.get(relKey)?.tracks || [];
  container.querySelectorAll(".np-related-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      const idx = Number(row.dataset.relIdx);
      actions.playList(relTracks, idx, `Similares a ${current?.title || "pista"}`);
    });
  });
  container.querySelectorAll(".np-rel-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = relTracks[Number(btn.dataset.relIdx)];
      if (t) actions.enqueue(t);
    });
  });

  const lyricsBox = container.querySelector("#np-lyrics-container");
  if (lyricsBox) {
    const pauseAutoScroll = () => {
      manualLyricsScrollUntil = Date.now() + 4000;
    };
    lyricsBox.addEventListener("wheel", pauseAutoScroll, { passive: true });
    lyricsBox.addEventListener("pointerdown", pauseAutoScroll, { passive: true });
    lyricsBox.addEventListener("touchstart", pauseAutoScroll, { passive: true });

    lyricsBox.querySelectorAll(".lyric-line.clickable").forEach((lineEl) => {
      lineEl.addEventListener("click", () => {
        const startMs = Number(lineEl.dataset.startMs || 0);
        manualLyricsScrollUntil = 0;
        actions.seekSeconds?.(startMs / 1000);
      });
    });

    const audioEl = document.getElementById("audio-element");
    if (audioEl) {
      syncLyricsProgress(audioEl.currentTime || 0, audioEl.duration || current?.durationSec || 0);
    }
  }

  container.querySelector("#np-retry-lyrics")?.addEventListener("click", () => actions.loadLyricsForCurrent(true));
  container.querySelector("#np-retry-related")?.addEventListener("click", () => actions.loadRelatedForCurrent(true));
}
