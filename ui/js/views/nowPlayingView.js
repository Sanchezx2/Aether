import {
  bindRemoteImages,
  buildThumbUrl,
  formatTime,
  getCurrentTrack,
  getRecommendedArtists,
  getTrackKey,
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
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn done" disabled>Guardado &#10003;</button>`;
  }
  if (job?.status === "queued") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn" disabled>En cola...</button>`;
  }
  if (job?.status === "downloading") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn" disabled>Descargando ${Math.round(job.progress || 0)}%</button>`;
  }
  if (job?.status === "processing") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn" disabled>Procesando...</button>`;
  }
  if (job?.status === "error") {
    return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn error">Reintentar guardado</button>`;
  }
  return `<button id="np-save-track" class="btn btn-secondary btn-sm dl-btn">Guardar en biblioteca</button>`;
}

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour >= 6 && hour < 13) return "Buenos días";
  if (hour >= 13 && hour < 21) return "Buenas tardes";
  return "Buenas noches";
}

function renderCalmStartScreen() {
  const artists = getRecommendedArtists(9);
  const cardsHtml = artists
    .map((artist) => {
      const thumbUrl = artist.thumbnailUrl ? buildThumbUrl(artist.thumbnailUrl) : "";
      const isLoading = state.loadingArtistName && state.loadingArtistName.toLowerCase() === artist.query.toLowerCase();
      let mediaHtml = "";
      let boxState = "is-skeleton";
      if (thumbUrl) {
        mediaHtml = `<img data-remote-img="1" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(artist.name)}" />`;
      } else if (state.homeArtistsFetched) {
        boxState = "is-fallback is-loaded";
        mediaHtml = `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`;
      }
      return `
        <div
          class="artist-card ${isLoading ? "is-loading" : ""}"
          role="button"
          tabindex="0"
          data-artist-name="${escapeHtml(artist.query)}"
          data-artist-id="${escapeHtml(artist.browseId || "")}"
          title="${escapeHtml(artist.name)}"
        >
          <div class="artist-avatar remote-img-box ${boxState}">
            ${mediaHtml}
            <button
              class="artist-play-badge"
              type="button"
              data-play-artist="${escapeHtml(artist.query)}"
              title="Reproducir ${escapeHtml(artist.name)}"
              aria-label="Reproducir ${escapeHtml(artist.name)}"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
            </button>
          </div>
          <span class="artist-name">${escapeHtml(artist.name)}</span>
        </div>
      `;
    })
    .join("");

  const recsHtml = (state.recommendations || [])
    .map((rec) => {
      const thumbUrl = rec.thumbnailUrl ? buildThumbUrl(rec.thumbnailUrl) : "";
      const isLoading = state.loadingRecommendationId === rec.id;
      let mediaHtml = "";
      let boxState = "is-skeleton";
      if (thumbUrl) {
        mediaHtml = `<img data-remote-img="1" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(rec.title)}" />`;
      } else if (state.homeRecsFetched) {
        boxState = "is-fallback is-loaded";
        mediaHtml = `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`;
      }
      return `
        <button
          class="rec-card ${isLoading ? "is-loading" : ""}"
          data-rec-id="${escapeHtml(rec.id)}"
          title="Escuchar ${escapeHtml(rec.title)}"
        >
          <div class="rec-cover remote-img-box ${boxState}">
            ${mediaHtml}
            <span class="rec-play-pill" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
          </div>
          <div class="rec-meta">
            <div class="rec-title">${escapeHtml(rec.title)}</div>
            <div class="rec-sub">${escapeHtml(rec.subtitle)}</div>
          </div>
        </button>
      `;
    })
    .join("");

  return `
    <div class="home-calm-stage">
      <header class="home-welcome">
        <h1 class="home-greeting">${getTimeGreeting()}</h1>
        <p class="home-welcome-sub">Tu música, lista para sonar</p>
      </header>

      <div class="home-air-spacer" aria-hidden="true"></div>

      <div class="home-lower-dock">
        <section class="home-section">
          <div class="home-section-label">Artistas para ti</div>
          <div class="artist-grid">
            ${cardsHtml}
          </div>
        </section>

        <section class="home-section">
          <div class="home-section-label">Recomendaciones</div>
          <div class="rec-grid">
            ${recsHtml}
          </div>
        </section>
      </div>
    </div>
  `;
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

  return `
    <div class="np-stage">
      <div class="np-cover-card">${coverHtml}</div>
      <div class="np-song-meta">
        <h2 class="np-song-title">${escapeHtml(current.title || current.fileName)}</h2>
        <p class="np-song-artist">${escapeHtml(current.artist || "Artista desconocido")} · ${escapeHtml(current.album || "")}</p>
      </div>
      <div class="np-stage-actions">
        <span class="format-badge">${escapeHtml(badge)}</span>
        <button id="np-add-playlist" class="btn btn-ghost btn-sm">+ Playlist</button>
        ${renderDownloadAction(current)}
      </div>
    </div>
  `;
}

function renderUpNextTab(current) {
  const headerBtn = current?.isRemote
    ? renderDownloadAction(current)
    : `<button id="np-save-queue-pl" class="btn btn-secondary btn-sm" ${state.queue.length === 0 ? "disabled" : ""}>Guardar playlist</button>`;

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
            title="Reproducir pistas similares automáticamente al terminar la cola"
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
          <span class="np-track-dur">${formatTime(track.durationSec)}</span>
          <button class="icon-btn np-remove-q" data-q-idx="${idx}" title="Quitar de la cola">&times;</button>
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
          <span class="np-track-dur">${formatTime(track.durationSec)}</span>
          <button class="btn btn-ghost btn-sm np-rel-enqueue" data-rel-idx="${idx}">+ Cola</button>
        </div>
      `;
    })
    .join("");

  return `<div class="np-panel-body">${rows}</div>`;
}

export function renderNowPlayingView(container, actions) {
  const current = getCurrentTrack();

  if (!current) {
    container.innerHTML = renderCalmStartScreen();
    bindRemoteImages(container);
    container.querySelectorAll(".artist-play-badge").forEach((playBtn) => {
      playBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const name = playBtn.dataset.playArtist;
        if (name) actions.playArtist(name);
      });
    });
    container.querySelectorAll(".artist-card").forEach((card) => {
      card.addEventListener("click", (ev) => {
        if (ev.target.closest(".artist-play-badge")) return;
        const name = card.dataset.artistName;
        const browseId = card.dataset.artistId || "";
        if (name) actions.openArtistProfile({ name, browseId });
      });
      card.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          const name = card.dataset.artistName;
          const browseId = card.dataset.artistId || "";
          if (name) actions.openArtistProfile({ name, browseId });
        }
      });
    });
    container.querySelectorAll(".rec-card").forEach((card) => {
      card.addEventListener("click", () => {
        const rec = (state.recommendations || []).find((r) => r.id === card.dataset.recId);
        if (rec) actions.playRecommendation(rec);
      });
    });
    return;
  }

  let tabBody = "";
  if (state.nowPlayingTab === "lyrics") {
    tabBody = renderLyricsTab(current);
  } else if (state.nowPlayingTab === "similar") {
    tabBody = renderSimilarTab(current);
  } else {
    tabBody = renderUpNextTab(current);
  }

  container.innerHTML = `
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
  `;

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
