import { bindRemoteImages, buildThumbUrl, formatTime, getCurrentTrack, state } from "../state.js";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderDownloadButton(track) {
  const job = state.downloads.get(track.videoId);
  const alreadySaved = state.savedVideoIds.has(track.videoId);

  if (alreadySaved || job?.status === "completed") {
    return `<button class="btn btn-secondary btn-sm dl-btn done" data-video-id="${escapeHtml(track.videoId)}" disabled>Guardado &#10003;</button>`;
  }
  if (job?.status === "queued") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>En cola...</button>`;
  }
  if (job?.status === "downloading") {
    const pct = Math.round(job.progress || 0);
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Descargando ${pct}%</button>`;
  }
  if (job?.status === "processing") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Procesando...</button>`;
  }
  if (job?.status === "error") {
    return `<button class="btn btn-secondary btn-sm dl-btn error" data-video-id="${escapeHtml(track.videoId)}" title="${escapeHtml(job.error || "Error al descargar")}">Reintentar</button>`;
  }
  return `<button class="btn btn-secondary btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}">Guardar en biblioteca</button>`;
}

export function renderRemoteView(container, actions) {
  const current = getCurrentTrack();
  const q = state.remoteQuery.trim();
  const resolved = (state.remoteResolvedQuery || "").trim();
  const subLabel = state.remoteLoading
    ? "Actualizando en tiempo real..."
    : resolved && resolved.toLowerCase() !== q.toLowerCase()
      ? `Mostrando resultados destacados para "${resolved}"`
      : "Reproducción directa en streaming y descarga individual selectiva";

  const hero = `
    <div class="view-hero">
      <div>
        <h1>Explorar</h1>
        <p>${q ? `${subLabel}` : "Escribe arriba para buscar artistas y canciones al instante"}</p>
      </div>
    </div>
  `;

  let bodyHtml = "";

  if (state.remoteError) {
    bodyHtml += `
      <div class="error-banner">
        <span>${escapeHtml(state.remoteError)}</span>
        <button id="remote-retry-btn" class="btn btn-secondary btn-sm">Reintentar</button>
      </div>
    `;
  }

  // Matching local tracks if user has a query
  const topArtist = state.remoteTopArtist;
  if (topArtist && topArtist.name && q.length >= 2) {
    const artThumb = topArtist.thumbnailUrl ? buildThumbUrl(topArtist.thumbnailUrl) : "";
    bodyHtml += `
      <div class="search-artist-wrap">
        <div class="sug-section-label">Artista principal</div>
        <div class="search-artist-card" role="button" tabindex="0" id="remote-top-artist-card">
          <div class="search-artist-avatar remote-img-box ${artThumb ? "is-skeleton" : "is-fallback is-loaded"}">
            ${
              artThumb
                ? `<img data-remote-img="1" src="${escapeHtml(artThumb)}" alt="${escapeHtml(topArtist.name)}" />`
                : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
            }
          </div>
          <div class="search-artist-meta">
            <span class="search-artist-tag">Perfil de artista</span>
            <h2 class="search-artist-name">${escapeHtml(topArtist.name)}</h2>
            ${topArtist.subscribers ? `<p class="search-artist-sub">${escapeHtml(topArtist.subscribers)} suscriptores</p>` : `<p class="search-artist-sub">Abrir canciones y álbumes</p>`}
          </div>
          <div class="search-artist-actions">
            <button id="btn-top-artist-play" class="btn btn-primary btn-sm">Reproducir</button>
            <button id="btn-top-artist-open" class="btn btn-secondary btn-sm">Ver perfil</button>
          </div>
        </div>
      </div>
    `;
  }

  const localMatches = q.length >= 2
    ? state.tracks.filter(
        (t) =>
          (t.title || "").toLowerCase().includes(q.toLowerCase()) ||
          (t.artist || "").toLowerCase().includes(q.toLowerCase()) ||
          (t.album || "").toLowerCase().includes(q.toLowerCase())
      ).slice(0, 5)
    : [];

  if (localMatches.length > 0) {
    const localRows = localMatches
      .map((track, idx) => {
        const isPlaying = current && !current.isRemote && current.id === track.id;
        return `
          <tr class="track-row local-match-row ${isPlaying ? "playing" : ""}" data-local-idx="${idx}">
            <td>${isPlaying ? "&#9654;" : idx + 1}</td>
            <td>
              <div class="track-primary">
                <span class="track-name">${escapeHtml(track.title)}</span>
                <span class="track-sub">${escapeHtml(track.artist)}</span>
              </div>
            </td>
            <td>${escapeHtml(track.album || "Biblioteca local")}</td>
            <td><span class="format-badge">${escapeHtml(track.format || "LOCAL")}</span></td>
            <td>${formatTime(track.durationSec)}</td>
            <td>
              <div class="row-actions">
                <button class="btn btn-ghost btn-sm btn-local-enqueue" data-local-idx="${idx}">+ Cola</button>
                <button class="btn btn-ghost btn-sm btn-local-pl" data-local-idx="${idx}">+ Playlist</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    bodyHtml += `
      <div style="margin-bottom:20px;">
        <div class="sug-section-label">En tu biblioteca local</div>
        <table class="track-table"><tbody>${localRows}</tbody></table>
      </div>
    `;
  }

  if (state.remoteLoading && state.remoteResults.length === 0) {
    bodyHtml += `
      <div class="empty-state">
        <h2>Buscando "${escapeHtml(q)}"...</h2>
        <p>Cargando resultados en tiempo real sin interrumpir tu reproducción actual.</p>
      </div>
    `;
  } else if (state.remoteResults.length === 0) {
    const emptyTitle = q.length >= 2
      ? `Sin resultados remotos para "${escapeHtml(q)}"`
      : "Búsqueda instantánea lista";
    const emptyMsg = q.length >= 2
      ? "Prueba con otro artista o canción."
      : "Empieza a escribir en la barra superior (2 o más letras) para ver canciones y artistas al instante.";
    bodyHtml += `
      <div class="empty-state">
        <h2>${emptyTitle}</h2>
        <p>${emptyMsg}</p>
      </div>
    `;
  } else {
    const rows = state.remoteResults
      .map((track, idx) => {
        const isPlaying = current && current.isRemote && current.videoId === track.videoId;
        const thumbUrl = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
        return `
          <tr class="track-row remote-match-row ${isPlaying ? "playing" : ""}" data-idx="${idx}">
            <td>${isPlaying ? "&#9654;" : idx + 1}</td>
            <td>
              <div class="remote-track-cell">
                ${thumbUrl ? `<img class="track-thumb" src="${escapeHtml(thumbUrl)}" alt="" loading="lazy" />` : `<div class="track-thumb">&#9835;</div>`}
                <div class="track-primary">
                  <span class="track-name">${escapeHtml(track.title)}</span>
                  <span class="track-sub">${escapeHtml(track.artist)}</span>
                </div>
              </div>
            </td>
            <td>${escapeHtml(track.album || "YouTube Music")}</td>
            <td>${formatTime(track.durationSec)}</td>
            <td>
              <div class="row-actions">
                <button class="btn btn-ghost btn-sm btn-remote-enqueue" data-idx="${idx}" title="Añadir a la cola">+ Cola</button>
                <button class="btn btn-ghost btn-sm btn-remote-pl" data-idx="${idx}" title="Añadir a playlist">+ Playlist</button>
                ${renderDownloadButton(track)}
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    bodyHtml += `
      <table class="track-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Título / Artista</th>
            <th>Álbum</th>
            <th>Duración</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  container.innerHTML = hero + bodyHtml;
  bindRemoteImages(container);

  container.querySelector("#remote-retry-btn")?.addEventListener("click", () => {
    actions.searchRemote(state.remoteQuery);
  });

  if (topArtist && topArtist.name) {
    const openProfile = () => actions.openArtistProfile({
      name: topArtist.name,
      browseId: topArtist.browseId || "",
    });
    container.querySelector("#remote-top-artist-card")?.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      openProfile();
    });
    container.querySelector("#btn-top-artist-open")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openProfile();
    });
    container.querySelector("#btn-top-artist-play")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (state.remoteResults.length > 0) {
        actions.playList(state.remoteResults, 0, topArtist.name);
      } else {
        actions.playArtist(topArtist.name);
      }
    });
  }

  container.querySelectorAll(".local-match-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      const idx = Number(row.dataset.localIdx);
      actions.playList(localMatches, idx, "Biblioteca local");
    });
  });

  container.querySelectorAll(".btn-local-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = localMatches[Number(btn.dataset.localIdx)];
      if (t) actions.enqueue(t);
    });
  });

  container.querySelectorAll(".btn-local-pl").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = localMatches[Number(btn.dataset.localIdx)];
      if (t) actions.openAddToPlaylistModal(t);
    });
  });

  container.querySelectorAll(".remote-match-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      const idx = Number(row.dataset.idx);
      actions.playList(state.remoteResults, idx, `Búsqueda: ${state.remoteQuery}`);
    });
  });

  container.querySelectorAll(".btn-remote-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.remoteResults[Number(btn.dataset.idx)];
      if (track) actions.enqueue(track);
    });
  });

  container.querySelectorAll(".btn-remote-pl").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.remoteResults[Number(btn.dataset.idx)];
      if (track) actions.openAddToPlaylistModal(track);
    });
  });

  container.querySelectorAll(".dl-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const vid = btn.dataset.videoId;
      const track = state.remoteResults.find((t) => t.videoId === vid);
      if (track) actions.downloadRemoteTrack(track);
    });
  });
}
