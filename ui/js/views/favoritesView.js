import {
  bindRemoteImages,
  buildThumbUrl,
  formatTime,
  getCurrentTrack,
  getTrackKey,
  isClassicShelfTheme,
  usesEditorialViews,
  state,
} from "../state.js";
import { mountVinylDrawer } from "../vinylDrawer.js";

let activeUmbraFavAddPortal = null;
let activeUmbraFavAddPortalCleanup = null;
let activeUmbraFavAddTrigger = null;

function closeUmbraFavAddPortal() {
  if (activeUmbraFavAddPortalCleanup) {
    activeUmbraFavAddPortalCleanup();
    activeUmbraFavAddPortalCleanup = null;
  }
  if (activeUmbraFavAddPortal) {
    activeUmbraFavAddPortal.remove();
    activeUmbraFavAddPortal = null;
  }
  if (activeUmbraFavAddTrigger) {
    activeUmbraFavAddTrigger.setAttribute("aria-expanded", "false");
    activeUmbraFavAddTrigger = null;
  }
}

function openUmbraFavAddPortal(triggerBtn, track, actions) {
  const sameTrigger = Boolean(activeUmbraFavAddPortal && activeUmbraFavAddTrigger === triggerBtn);
  closeUmbraFavAddPortal();
  document.getElementById("umbra-row-add-portal")?.remove();
  if (sameTrigger) return;

  const portal = document.createElement("div");
  portal.id = "umbra-row-add-portal";
  portal.className = "umbra-row-add-portal";
  portal.setAttribute("role", "menu");
  portal.innerHTML = `
    <button class="umbra-row-add-item" type="button" data-row-add-action="enqueue" role="menuitem">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 6h16" />
        <path d="M4 12h10" />
        <path d="M4 18h10" />
        <path d="M19 13v6" />
        <path d="M16 16h6" />
      </svg>
      <span>Añadir a la cola</span>
    </button>
    <button class="umbra-row-add-item" type="button" data-row-add-action="playlist" role="menuitem">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 5v14" />
        <path d="M5 12h14" />
      </svg>
      <span>Añadir a playlist</span>
    </button>
  `;

  document.body.appendChild(portal);
  activeUmbraFavAddPortal = portal;
  activeUmbraFavAddTrigger = triggerBtn;
  triggerBtn.setAttribute("aria-expanded", "true");

  const positionPortal = () => {
    const rect = triggerBtn.getBoundingClientRect();
    const menuRect = portal.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow >= menuRect.height + 16
      ? rect.bottom + 6
      : Math.max(12, rect.top - menuRect.height - 6);
    const left = Math.min(
      window.innerWidth - menuRect.width - 12,
      Math.max(12, rect.right - menuRect.width)
    );
    portal.style.top = `${Math.round(top)}px`;
    portal.style.left = `${Math.round(left)}px`;
  };
  positionPortal();

  portal.querySelectorAll("[data-row-add-action]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const action = btn.dataset.rowAddAction;
      closeUmbraFavAddPortal();
      if (action === "enqueue") {
        actions.enqueue(track);
      } else if (action === "playlist") {
        actions.openAddToPlaylistModal(track);
      }
    });
  });

  const onDocClick = (ev) => {
    if (!portal.contains(ev.target) && !triggerBtn.contains(ev.target)) {
      closeUmbraFavAddPortal();
    }
  };
  const onDocKey = (ev) => {
    if (ev.key === "Escape") {
      closeUmbraFavAddPortal();
    }
  };
  const onReflowClose = () => {
    closeUmbraFavAddPortal();
  };
  const viewContainer = document.getElementById("view-container");

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKey);
  window.addEventListener("resize", onReflowClose);
  viewContainer?.addEventListener("scroll", onReflowClose, { passive: true });

  activeUmbraFavAddPortalCleanup = () => {
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onDocKey);
    window.removeEventListener("resize", onReflowClose);
    viewContainer?.removeEventListener("scroll", onReflowClose);
  };
}

function renderUmbraFavoriteDownloadBtn(track) {
  if (!track || !track.isRemote || !track.videoId) {
    const fmt = escapeHtml(track?.format || "LOCAL");
    return `<button class="umbra-row-icon-btn is-local-done" type="button" disabled title="Archivo local (${fmt})" aria-label="Archivo local"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg></button>`;
  }
  const job = state.downloads.get(track.videoId);
  const saved = state.savedVideoIds.has(track.videoId);

  if (saved || job?.status === "completed") {
    return `<button class="dl-btn umbra-row-icon-btn done" type="button" data-video-id="${escapeHtml(track.videoId)}" disabled title="Descargado" aria-label="Descargado"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg></button>`;
  }
  if (job?.status === "downloading") {
    const pct = Math.round(job.progress || 0);
    return `<button class="dl-btn umbra-row-icon-btn is-busy" type="button" data-video-id="${escapeHtml(track.videoId)}" disabled title="Descargando ${pct}%" aria-label="Descargando"><span class="umbra-dl-pct">${pct}%</span></button>`;
  }
  if (job?.status === "queued" || job?.status === "waiting" || job?.status === "processing") {
    return `<button class="dl-btn umbra-row-icon-btn is-busy" type="button" data-video-id="${escapeHtml(track.videoId)}" disabled title="Descargando..." aria-label="Preparando descarga"><span class="umbra-dl-pct">&hellip;</span></button>`;
  }
  if (job?.status === "error") {
    return `<button class="dl-btn umbra-row-icon-btn error" type="button" data-video-id="${escapeHtml(track.videoId)}" title="Reintentar descarga" aria-label="Reintentar descarga"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg></button>`;
  }
  return `<button class="dl-btn umbra-row-icon-btn" type="button" data-video-id="${escapeHtml(track.videoId)}" title="Descargar canción" aria-label="Descargar canción"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11" /><path d="M7.5 10.5 12 15l4.5-4.5" /><path d="M4.5 19.5h15" /></svg></button>`;
}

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
  closeUmbraFavAddPortal();
  const favorites = Array.isArray(state.favorites) ? state.favorites : [];
  const current = getCurrentTrack();
  const currentKey = getTrackKey(current);

  if (usesEditorialViews()) {
    const countLabel = `${favorites.length} ${favorites.length === 1 ? "canción guardada" : "canciones guardadas"} en tu colección personal`;
    const umbraHeader = `
      <header class="umbra-favorites-header">
        <span class="umbra-favorites-eyebrow">COLECCIÓN PERSONAL</span>
        <h1 class="umbra-favorites-title">Favoritos</h1>
        <p class="umbra-favorites-sub">${countLabel}</p>
        <div class="umbra-favorites-actions">
          ${favorites.length > 0 ? `<button id="fav-play-all" class="umbra-fav-btn-primary" type="button"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg><span>Reproducir todo</span></button>` : ""}
          <button id="fav-go-explore" class="umbra-fav-btn-secondary" type="button">Descubrir en Explorar</button>
        </div>
      </header>
    `;

    if (favorites.length === 0) {
      container.innerHTML = `
        <div class="umbra-favorites-view">
          ${umbraHeader}
          <div class="empty-state umbra-fav-empty">
            <h2>Aún no tienes canciones en Favoritos</h2>
            <p>Pulsa el icono de corazón en el reproductor o junto a cualquier canción para guardarla aquí de forma permanente.</p>
          </div>
        </div>
      `;
      container.querySelector("#fav-go-explore")?.addEventListener("click", () => {
        actions.navigate("remote");
      });
      return;
    }

    const umbraRows = favorites
      .map((track, idx) => {
        const isPlaying = currentKey && getTrackKey(track) === currentKey;
        const thumbUrl = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
        return `
          <tr class="track-row fav-track-row ${isPlaying ? "playing" : ""}" data-idx="${idx}">
            <td>${isPlaying ? "&#9654;" : idx + 1}</td>
            <td>
              <div class="remote-track-cell">
                <div class="track-thumb remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                  ${thumbUrl ? `<img decoding="async" data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="" />` : "&#9835;"}
                </div>
                <div class="track-primary">
                  <span class="track-name">${escapeHtml(track.title || track.fileName || "Sin título")}</span>
                  <span class="track-sub">${escapeHtml(track.artist || "Artista desconocido")}</span>
                </div>
              </div>
            </td>
            <td>${escapeHtml(track.album || (track.isRemote ? "YouTube Music" : "Biblioteca local"))}</td>
            <td class="track-duration-cell">${formatTime(track.durationSec || 0)}</td>
            <td>
              <div class="row-actions umbra-row-actions">
                <button class="btn-track-like umbra-row-icon-btn liked" type="button" data-idx="${idx}" title="Quitar de Favoritos" aria-label="Quitar de Favoritos" aria-pressed="true">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                  </svg>
                </button>
                <button class="btn-fav-add-menu umbra-row-icon-btn" type="button" data-idx="${idx}" title="Añadir a cola o playlist" aria-label="Añadir a cola o playlist" aria-haspopup="menu" aria-expanded="false">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 5v14" />
                    <path d="M5 12h14" />
                  </svg>
                </button>
                ${renderUmbraFavoriteDownloadBtn(track)}
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="umbra-favorites-view">
        ${umbraHeader}
        <section class="umbra-favorites-table-section">
          <div class="umbra-favorites-sec-head">
            <h2 class="umbra-favorites-sec-label">CANCIONES GUARDADAS</h2>
          </div>
          <table class="track-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Título</th>
                <th>Álbum</th>
                <th class="col-duration">Duración</th>
                <th class="col-actions">Acciones</th>
              </tr>
            </thead>
            <tbody>${umbraRows}</tbody>
          </table>
        </section>
      </div>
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

    container.querySelectorAll(".btn-fav-add-menu").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const track = favorites[Number(btn.dataset.idx)];
        if (track) openUmbraFavAddPortal(btn, track, actions);
      });
    });

    container.querySelectorAll(".dl-btn").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const track = favorites.find((x) => x.videoId === btn.dataset.videoId);
        if (track) actions.downloadRemoteTrack(track);
      });
    });
    return;
  }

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
        ? `<img class="track-thumb" decoding="async" data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="" />`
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
