import {
  bindRemoteImages,
  buildThumbUrl,
  formatTime,
  getCurrentTrack,
  getTrackKey,
  isClassicShelfTheme,
  state,
} from "../state.js";
import { mountVinylDrawer } from "../vinylDrawer.js";

function escapeHtml(text) {
  return String(text || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderFavoriteDownloadBtn(track) {
  if (!track || !track.isRemote || !track.videoId) {
    return `<span class="format-badge">${escapeHtml(track?.format || "LOCAL")}</span>`;
  }
  const job = state.downloads.get(track.videoId);
  const saved = state.savedVideoIds.has(track.videoId);

  if (saved || job?.status === "completed") {
    return `<button class="btn btn-ghost btn-sm dl-btn done" data-video-id="${escapeHtml(track.videoId)}" disabled>Descargado &#10003;</button>`;
  }
  if (job?.status === "queued") {
    return `<button class="btn btn-ghost btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}" disabled>En cola...</button>`;
  }
  if (job?.status === "waiting") {
    return `<button class="btn btn-ghost btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}" disabled>Pausa ${escapeHtml(job.eta || "...")}</button>`;
  }
  if (job?.status === "downloading") {
    return `<button class="btn btn-ghost btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}" disabled>Descargando ${Math.round(job.progress || 0)}%</button>`;
  }
  if (job?.status === "processing") {
    return `<button class="btn btn-ghost btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}" disabled>Procesando...</button>`;
  }
  if (job?.status === "error") {
    return `<button class="btn btn-ghost btn-sm dl-btn error" data-video-id="${escapeHtml(track.videoId)}">Reintentar</button>`;
  }
  return `<button class="btn btn-ghost btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}">Descargar</button>`;
}

export function renderFavoritesView(container, actions) {
  const favorites = Array.isArray(state.favorites) ? state.favorites : [];
  const current = getCurrentTrack();
  const currentKey = getTrackKey(current);

  const hero = `
    <div class="view-hero">
      <div>
        <h1>Favoritos</h1>
        <p>${favorites.length} ${favorites.length === 1 ? "canción guardada" : "canciones guardadas"} en tu colección personal</p>
      </div>
      <div class="hero-actions">
        ${favorites.length > 0 ? `<button id="fav-play-all" class="btn btn-primary">Reproducir todo</button>` : ""}
        <button id="fav-go-explore" class="btn btn-secondary">Descubrir en Explorar</button>
      </div>
    </div>
  `;

  if (favorites.length === 0) {
    container.innerHTML = hero + `
      <div class="empty-state">
        <h2>Aún no tienes canciones en Favoritos</h2>
        <p>Pulsa el icono de corazón en el reproductor o junto a cualquier canción para guardarla aquí de forma permanente.</p>
      </div>
    `;
    container.querySelector("#fav-go-explore")?.addEventListener("click", () => {
      actions.navigate("remote");
    });
    return;
  }

  if (isClassicShelfTheme()) {
    container.innerHTML = `<div id="favorites-vinyl-drawer" class="vd-full-view"></div>`;
    mountVinylDrawer(container.querySelector("#favorites-vinyl-drawer"), {
      drawerId: "favorites",
      topLabel: "FAVORITOS",
      bottomLabel: "COLECCIÓN / FAVORITOS",
      tracks: favorites,
      currentTrackKey: currentKey,
      actions,
      animateSlideIn: true,
      onPlay: (idx) => {
        actions.playList(favorites, idx, "Favoritos");
        actions.navigate("now-playing");
      },
      formatDuration: (track) => formatTime(track?.durationSec || 0),
    });
    return;
  }

  const rows = favorites
    .map((track, idx) => {
      const isPlaying = currentKey && getTrackKey(track) === currentKey;
      const thumbUrl = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
      const coverEl = thumbUrl
        ? `<img class="track-thumb" data-remote-img="1" src="${escapeHtml(thumbUrl)}" alt="" loading="lazy" />`
        : `<div class="track-thumb">&#9835;</div>`;

      return `
        <tr class="track-row fav-track-row ${isPlaying ? "playing" : ""}" data-idx="${idx}">
          <td>${isPlaying ? "&#9654;" : idx + 1}</td>
          <td>
            <div class="remote-track-cell">
              ${coverEl}
              <div class="track-primary">
                <span class="track-name">${escapeHtml(track.title || track.fileName || "Sin título")}</span>
                <span class="track-sub">${escapeHtml(track.artist || "Artista desconocido")}</span>
              </div>
            </div>
          </td>
          <td>${escapeHtml(track.album || (track.isRemote ? "YouTube Music" : "Biblioteca local"))}</td>
          <td>${formatTime(track.durationSec || 0)}</td>
          <td>
            <div class="row-actions">
              <button class="btn-track-like liked" data-idx="${idx}" aria-label="Quitar de Favoritos" aria-pressed="true">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                </svg>
              </button>
              <button class="btn btn-ghost btn-sm btn-fav-enqueue" data-idx="${idx}">+ Cola</button>
              <button class="btn btn-ghost btn-sm btn-fav-pl" data-idx="${idx}">+ Playlist</button>
              ${renderFavoriteDownloadBtn(track)}
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  container.innerHTML = hero + `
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

  bindRemoteImages(container);

  container.querySelector("#fav-play-all")?.addEventListener("click", () => {
    actions.playList(favorites, 0, "Favoritos");
  });

  container.querySelector("#fav-go-explore")?.addEventListener("click", () => {
    actions.navigate("remote");
  });

  container.querySelectorAll(".fav-track-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      const idx = Number(row.dataset.idx);
      actions.playList(favorites, idx, "Favoritos");
    });
  });

  container.querySelectorAll(".btn-track-like").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = favorites[Number(btn.dataset.idx)];
      if (track) actions.toggleFavorite(track);
    });
  });

  container.querySelectorAll(".btn-fav-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = favorites[Number(btn.dataset.idx)];
      if (track) actions.enqueue(track);
    });
  });

  container.querySelectorAll(".btn-fav-pl").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = favorites[Number(btn.dataset.idx)];
      if (track) actions.openAddToPlaylistModal(track);
    });
  });

  container.querySelectorAll(".dl-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = favorites.find((x) => x.videoId === btn.dataset.videoId);
      if (track) actions.downloadRemoteTrack(track);
    });
  });
}
