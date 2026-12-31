import { bindRemoteImages, buildThumbUrl, extractReleaseArtistName, formatSongCountLabel, formatTime, getCurrentTrack, getTrackKey, isClassicShelfTheme, isTrackFavorite, usesEditorialViews, resolvePlaylistTracks, state } from "../state.js";
import { renderClassicPlaylistsPrototype } from "../vinylShelf.js";

let activeUmbraPlaylistAddPortal = null;
let activeUmbraPlaylistAddPortalCleanup = null;
let activeUmbraPlaylistAddTrigger = null;

function closeUmbraPlaylistAddPortal() {
  if (activeUmbraPlaylistAddPortalCleanup) {
    activeUmbraPlaylistAddPortalCleanup();
    activeUmbraPlaylistAddPortalCleanup = null;
  }
  if (activeUmbraPlaylistAddPortal) {
    activeUmbraPlaylistAddPortal.remove();
    activeUmbraPlaylistAddPortal = null;
  }
  if (activeUmbraPlaylistAddTrigger) {
    activeUmbraPlaylistAddTrigger.setAttribute("aria-expanded", "false");
    activeUmbraPlaylistAddTrigger = null;
  }
}

function openUmbraPlaylistAddPortal(triggerBtn, pl, track, idx, actions) {
  const sameTrigger = Boolean(activeUmbraPlaylistAddPortal && activeUmbraPlaylistAddTrigger === triggerBtn);
  closeUmbraPlaylistAddPortal();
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
    <button class="umbra-row-add-item is-danger" type="button" data-row-add-action="remove" role="menuitem">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 6h18" />
        <path d="M8 6V4h8v2" />
        <path d="M19 6l-1 14H6L5 6" />
      </svg>
      <span>Quitar de esta playlist</span>
    </button>
  `;

  document.body.appendChild(portal);
  activeUmbraPlaylistAddPortal = portal;
  activeUmbraPlaylistAddTrigger = triggerBtn;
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
      closeUmbraPlaylistAddPortal();
      if (action === "enqueue") {
        actions.enqueue(track);
      } else if (action === "playlist") {
        actions.openAddToPlaylistModal(track);
      } else if (action === "remove") {
        actions.removeTrackFromPlaylist(pl, idx);
      }
    });
  });

  const onDocClick = (ev) => {
    if (!portal.contains(ev.target) && !triggerBtn.contains(ev.target)) {
      closeUmbraPlaylistAddPortal();
    }
  };
  const onDocKey = (ev) => {
    if (ev.key === "Escape") {
      closeUmbraPlaylistAddPortal();
    }
  };
  const onReflowClose = () => {
    closeUmbraPlaylistAddPortal();
  };
  const viewContainer = document.getElementById("view-container");

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKey);
  window.addEventListener("resize", onReflowClose);
  viewContainer?.addEventListener("scroll", onReflowClose, { passive: true });

  activeUmbraPlaylistAddPortalCleanup = () => {
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onDocKey);
    window.removeEventListener("resize", onReflowClose);
    viewContainer?.removeEventListener("scroll", onReflowClose);
  };
}

function formatTotalDuration(tracks) {
  const totalSec = (tracks || []).reduce((acc, t) => acc + (Number(t?.durationSec) > 0 ? Number(t.durationSec) : 0), 0);
  if (totalSec <= 0) return "";
  const mins = Math.round(totalSec / 60);
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} h ${rem} min` : `${hrs} h`;
}

function getUmbraDownloadButtonState(track) {
  if (!track?.isRemote || !track?.videoId) {
    return {
      className: "dl-btn umbra-row-icon-btn done",
      disabled: true,
      ariaLabel: "Archivo local",
      html: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>`,
    };
  }
  const job = state.downloads.get(track.videoId);
  const alreadySaved = state.savedVideoIds.has(track.videoId);

  if (alreadySaved || job?.status === "completed") {
    return {
      className: "dl-btn umbra-row-icon-btn done",
      disabled: true,
      ariaLabel: "Descargado",
      html: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>`,
    };
  }
  if (job?.status === "downloading") {
    const pct = Math.round(job.progress || 0);
    return {
      className: "dl-btn umbra-row-icon-btn is-busy",
      disabled: true,
      ariaLabel: "Descargando",
      html: `<span class="umbra-dl-pct">${pct}%</span>`,
    };
  }
  if (job?.status === "queued" || job?.status === "waiting" || job?.status === "processing") {
    return {
      className: "dl-btn umbra-row-icon-btn is-busy",
      disabled: true,
      ariaLabel: "Preparando descarga",
      html: `<span class="umbra-dl-pct">&hellip;</span>`,
    };
  }
  if (job?.status === "error") {
    return {
      className: "dl-btn umbra-row-icon-btn error",
      disabled: false,
      ariaLabel: "Reintentar descarga",
      html: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>`,
    };
  }
  return {
    className: "dl-btn umbra-row-icon-btn",
    disabled: false,
    ariaLabel: "Descargar canción",
    html: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11" /><path d="M7.5 10.5 12 15l4.5-4.5" /><path d="M4.5 19.5h15" /></svg>`,
  };
}

function renderUmbraDownloadButton(track) {
  const st = getUmbraDownloadButtonState(track);
  const vidAttr = track?.isRemote && track?.videoId ? ` data-video-id="${escapeHtml(track.videoId)}"` : "";
  return `<button class="${st.className}" type="button"${vidAttr} aria-label="${st.ariaLabel}"${st.disabled ? " disabled" : ""}>${st.html}</button>`;
}

function renderAmbientImgHtml(url) {
  if (!url) return "";
  if (url.startsWith("data:")) {
    return `<img src="${escapeHtml(url)}" alt="" />`;
  }
  return `<img data-remote-img="1" data-src="${escapeHtml(url)}" alt="" />`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getPlaylistCoverUrl(pl, resolvedTracks) {
  if (pl?.coverImage) {
    return pl.coverImage.startsWith("data:") ? pl.coverImage : buildThumbUrl(pl.coverImage);
  }
  const firstRemote = (resolvedTracks || []).find((t) => t?.thumbnailUrl);
  return firstRemote?.thumbnailUrl ? buildThumbUrl(firstRemote.thumbnailUrl) : "";
}

function renderCoverImgHtml(url, alt = "") {
  if (!url) {
    return `<svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>`;
  }
  if (url.startsWith("data:")) {
    return `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" />`;
  }
  return `<img data-remote-img="1" data-src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" />`;
}

export function renderPlaylistsView(container, actions) {
  closeUmbraPlaylistAddPortal();

  if (isClassicShelfTheme()) {
    const current = getCurrentTrack();
    renderClassicPlaylistsPrototype(container, {
      playlists: state.playlists,
      activePlaylistId: state.activePlaylistId,
      resolveTracks: resolvePlaylistTracks,
      currentTrackKey: getTrackKey(current),
      actions,
      formatDuration: (track) => formatTime(track?.durationSec || 0),
    });
    return;
  }

  const isUmbra = usesEditorialViews();

  if (state.activeView === "playlist-detail" && state.activePlaylistId) {
    const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
    if (!pl) {
      actions.navigate("playlists");
      return;
    }

    const resolvedTracks = resolvePlaylistTracks(pl);
    const current = getCurrentTrack();
    const heroCoverUrl = getPlaylistCoverUrl(pl, resolvedTracks);
    const heroBoxClass = heroCoverUrl && !heroCoverUrl.startsWith("data:") ? "remote-img-box is-skeleton" : "";

    if (isUmbra) {
      const countLabel = `${resolvedTracks.length} ${resolvedTracks.length === 1 ? "canción" : "canciones"}`;
      const durLabel = formatTotalDuration(resolvedTracks);
      const metaTail = [pl.description || "Playlist personal", countLabel, durLabel].filter(Boolean).join(" · ");

      const hero = `
        <header class="umbra-collection-hero">
          <div class="umbra-collection-ambient" aria-hidden="true">
            ${renderAmbientImgHtml(heroCoverUrl)}
          </div>
          <div class="umbra-collection-scrim" aria-hidden="true"></div>
          <div class="umbra-collection-hero-inner">
            <button id="pl-back-btn" class="umbra-back-link" type="button">&larr; Volver</button>
            <div class="umbra-collection-hero-row">
              <div class="umbra-collection-cover ${heroBoxClass}">
                ${renderCoverImgHtml(heroCoverUrl, pl.name)}
              </div>
              <div class="umbra-collection-meta">
                <div class="umbra-collection-badge">
                  <span class="umbra-collection-badge-dot" aria-hidden="true">&#9679;</span>
                  <span>PLAYLIST</span>
                </div>
                <h1 class="umbra-collection-title">${escapeHtml(pl.name)}</h1>
                <div class="umbra-collection-sub">${escapeHtml(metaTail)}</div>
                <div class="umbra-collection-controls">
                  <button id="pl-play-all" class="umbra-cta-primary" type="button" ${resolvedTracks.length === 0 ? "disabled" : ""}>
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    <span>Reproducir</span>
                  </button>
                  <button id="pl-shuffle-play" class="umbra-cta-secondary" type="button" ${resolvedTracks.length === 0 ? "disabled" : ""}>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
                      <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
                    </svg>
                    <span>Aleatorio</span>
                  </button>
                  <button id="pl-enqueue-all" class="umbra-cta-secondary" type="button" ${resolvedTracks.length === 0 ? "disabled" : ""}>
                    + Cola
                  </button>
                  <button id="pl-settings-btn" class="umbra-cta-secondary" type="button" aria-label="Ajustes de playlist">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
                      <circle cx="12" cy="12" r="3" />
                      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 .92-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
                    </svg>
                    <span>Ajustes</span>
                  </button>
                  <button id="pl-delete" class="umbra-cta-secondary umbra-cta-danger" type="button">Eliminar</button>
                </div>
              </div>
            </div>
          </div>
        </header>
      `;

      let bodyHtml = "";
      if (resolvedTracks.length === 0) {
        bodyHtml = `
          <div class="empty-state">
            <h2>Playlist vacía</h2>
            <p>Añade canciones locales o remotas usando el icono <strong>+</strong>.</p>
            <button id="pl-go-lib" class="umbra-cta-primary" type="button">Ir a Biblioteca</button>
          </div>
        `;
      } else {
        const rows = resolvedTracks
          .map((track, idx) => {
            const isPlaying = current && (current.id === track.id || (current.isRemote && current.videoId === track.videoId));
            const thumb = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
            const liked = isTrackFavorite(track);
            return `
              <tr class="track-row playlist-song-row ${isPlaying ? "playing" : ""}" data-idx="${idx}">
                <td>${isPlaying ? "&#9654;" : idx + 1}</td>
                <td>
                  <div class="remote-track-cell">
                    ${
                      thumb
                        ? `<div class="track-thumb remote-img-box is-skeleton"><img data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="" /></div>`
                        : `<div class="track-thumb">${idx + 1}</div>`
                    }
                    <div class="track-primary">
                      <span class="track-name">${escapeHtml(track.title)}</span>
                      <span class="track-sub">${escapeHtml(extractReleaseArtistName(track, "Artista desconocido"))}</span>
                    </div>
                  </div>
                </td>
                <td>${escapeHtml(track.album || "")}</td>
                <td class="track-duration-cell">${formatTime(track.durationSec)}</td>
                <td>
                  <div class="row-actions umbra-row-actions">
                    <button class="btn-track-like btn-pl-like umbra-row-icon-btn${liked ? " liked" : ""}" type="button" data-idx="${idx}" aria-label="Me gusta" aria-pressed="${liked ? "true" : "false"}">
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                    </button>
                    <button class="btn-pl-add-menu umbra-row-icon-btn" type="button" data-idx="${idx}" aria-label="Opciones de canción" aria-haspopup="menu" aria-expanded="false">
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>
                    </button>
                    ${renderUmbraDownloadButton(track)}
                  </div>
                </td>
              </tr>
            `;
          })
          .join("");

        bodyHtml = `
          <section class="playlist-tracks-section">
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
              <tbody>${rows}</tbody>
            </table>
          </section>
        `;
      }

      container.innerHTML = `<div class="umbra-collection-view umbra-playlist-view content-crossfade">${hero}${bodyHtml}</div>`;
      bindRemoteImages(container);

      container.querySelector("#pl-back-btn")?.addEventListener("click", () => {
        if (typeof actions.goBackOrHome === "function") {
          actions.goBackOrHome();
        } else {
          actions.navigate("playlists");
        }
      });
      container.querySelector("#pl-go-lib")?.addEventListener("click", () => actions.navigate("library"));
      container.querySelector("#pl-play-all")?.addEventListener("click", () => {
        if (resolvedTracks.length > 0) actions.playPlaylist(pl, resolvedTracks, 0);
      });
      container.querySelector("#pl-shuffle-play")?.addEventListener("click", () => {
        if (resolvedTracks.length === 0) return;
        const shuffled = [...resolvedTracks].sort(() => Math.random() - 0.5);
        actions.playPlaylist(pl, shuffled, 0);
      });
      container.querySelector("#pl-enqueue-all")?.addEventListener("click", () => {
        resolvedTracks.forEach((t) => actions.enqueue(t));
      });
      container.querySelector("#pl-settings-btn")?.addEventListener("click", () => actions.openPlaylistSettingsModal(pl));
      container.querySelector("#pl-delete")?.addEventListener("click", () => actions.deletePlaylist(pl));

      container.querySelectorAll(".playlist-song-row").forEach((row) => {
        row.addEventListener("click", (ev) => {
          if (ev.target.closest("button")) return;
          actions.playPlaylist(pl, resolvedTracks, Number(row.dataset.idx));
        });
      });
      container.querySelectorAll(".btn-pl-like").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const t = resolvedTracks[Number(btn.dataset.idx)];
          if (t) actions.toggleFavorite(t);
        });
      });
      container.querySelectorAll(".btn-pl-add-menu").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const idx = Number(btn.dataset.idx);
          const t = resolvedTracks[idx];
          if (t) openUmbraPlaylistAddPortal(btn, pl, t, idx, actions);
        });
      });
      container.querySelectorAll(".dl-btn").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const vid = btn.dataset.videoId;
          if (!vid) return;
          const t = resolvedTracks.find((x) => x.videoId === vid);
          if (t) actions.downloadRemoteTrack(t);
        });
      });
      return;
    }

    const hero = `
      <div class="view-hero">
        <div class="pl-hero-left">
          <div class="pl-hero-cover ${heroBoxClass}">
            ${renderCoverImgHtml(heroCoverUrl, pl.name)}
          </div>
          <div>
            <h1>${escapeHtml(pl.name)}</h1>
            <p>${escapeHtml(pl.description || "Playlist personal")} · ${formatSongCountLabel(resolvedTracks.length)}</p>
          </div>
        </div>
        <div class="hero-actions">
          <button id="pl-play-all" class="btn btn-primary" ${resolvedTracks.length === 0 ? "disabled" : ""}>Reproducir</button>
          <button id="pl-settings-btn" class="btn btn-secondary" aria-label="Ajustes de playlist">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 .92-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
            <span>Ajustes</span>
          </button>
          <button id="pl-delete" class="btn btn-danger">Eliminar</button>
        </div>
      </div>
    `;

    if (resolvedTracks.length === 0) {
      container.innerHTML = hero + `
        <div class="empty-state">
          <h2>Playlist vacía</h2>
          <p>Añade canciones locales o remotas usando el botón <strong>+ Playlist</strong>.</p>
          <button id="pl-go-lib" class="btn btn-primary">Ir a Biblioteca</button>
        </div>
      `;
      container.querySelector("#pl-go-lib")?.addEventListener("click", () => actions.navigate("library"));
    } else {
      const rows = resolvedTracks
        .map((track, idx) => {
          const isPlaying = current && (current.id === track.id || (current.isRemote && current.videoId === track.videoId));
          const thumb = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
          const badge = track.isRemote ? "STREAM" : (track.format || "LOCAL");
          return `
            <tr class="track-row ${isPlaying ? "playing" : ""}" data-idx="${idx}">
              <td>${isPlaying ? "&#9654;" : idx + 1}</td>
              <td>
                <div class="remote-track-cell">
                  ${
                    thumb
                      ? `<div class="track-thumb remote-img-box is-skeleton"><img data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="" /></div>`
                      : `<div class="track-thumb">${idx + 1}</div>`
                  }
                  <div class="track-primary">
                    <span class="track-name">${escapeHtml(track.title)}</span>
                    <span class="track-sub">${escapeHtml(extractReleaseArtistName(track, "Artista desconocido"))}</span>
                  </div>
                </div>
              </td>
              <td>${escapeHtml(track.album || "")}</td>
              <td><span class="format-badge">${escapeHtml(badge)}</span></td>
              <td>${formatTime(track.durationSec)}</td>
              <td>
                <button class="btn btn-ghost btn-sm btn-remove-from-pl" data-idx="${idx}">Quitar</button>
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
              <th>Origen</th>
              <th>Duración</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      `;

      container.querySelector("#pl-play-all")?.addEventListener("click", () => {
        actions.playPlaylist(pl, resolvedTracks, 0);
      });
      container.querySelectorAll(".track-row").forEach((row) => {
        row.addEventListener("click", (ev) => {
          if (ev.target.closest("button")) return;
          actions.playPlaylist(pl, resolvedTracks, Number(row.dataset.idx));
        });
      });
      container.querySelectorAll(".btn-remove-from-pl").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          actions.removeTrackFromPlaylist(pl, Number(btn.dataset.idx));
        });
      });
    }

    container.querySelector("#pl-settings-btn")?.addEventListener("click", () => actions.openPlaylistSettingsModal(pl));
    container.querySelector("#pl-delete")?.addEventListener("click", () => actions.deletePlaylist(pl));
    bindRemoteImages(container);
    return;
  }

  const hero = `
    <div class="view-hero">
      <div>
        <h1>Tus playlists</h1>
        <p>${state.playlists.length} playlists híbridas (locales + remotas) guardadas en <code>%APPDATA%\\Aether\\playlists.json</code></p>
      </div>
      <div class="hero-actions">
        <button id="pl-new-btn" class="btn btn-primary">+ Nueva playlist</button>
      </div>
    </div>
  `;

  if (state.playlists.length === 0) {
    const emptyBody = hero + `
      <div class="empty-state">
        <h2>Aún no has creado playlists</h2>
        <p>Combina tus canciones locales y temas remotos en listas personalizadas guardadas localmente.</p>
        <button id="pl-empty-new" class="btn btn-primary">Crear primera playlist</button>
      </div>
    `;
    container.innerHTML = isUmbra ? `<div class="umbra-playlists-index">${emptyBody}</div>` : emptyBody;
    container.querySelector("#pl-new-btn")?.addEventListener("click", () => actions.openCreatePlaylistModal());
    container.querySelector("#pl-empty-new")?.addEventListener("click", () => actions.openCreatePlaylistModal());
    return;
  }

  const cards = state.playlists
    .map((pl) => {
      const resolvedTracks = resolvePlaylistTracks(pl);
      const count = Array.isArray(pl.items) && pl.items.length > 0 ? pl.items.length : (pl.trackIds?.length || 0);
      const coverUrl = getPlaylistCoverUrl(pl, resolvedTracks);
      const coverBoxClass = coverUrl && !coverUrl.startsWith("data:") ? "remote-img-box is-skeleton" : "";
      return `
        <article class="playlist-card" data-pl-id="${escapeHtml(pl.id)}">
          <div class="playlist-cover ${coverBoxClass}">
            ${renderCoverImgHtml(coverUrl, pl.name)}
          </div>
          <h3>${escapeHtml(pl.name)}</h3>
          <p>${formatSongCountLabel(count)} · ${escapeHtml(pl.description || "Playlist personal")}</p>
          <div class="hero-actions">
            <button class="btn btn-secondary btn-sm btn-open-pl" data-pl-id="${escapeHtml(pl.id)}">Abrir</button>
            <button class="btn btn-ghost btn-sm btn-del-pl" data-pl-id="${escapeHtml(pl.id)}">Eliminar</button>
          </div>
        </article>
      `;
    })
    .join("");

  const indexHtml = hero + `<div class="playlists-grid">${cards}</div>`;
  container.innerHTML = isUmbra ? `<div class="umbra-playlists-index">${indexHtml}</div>` : indexHtml;
  bindRemoteImages(container);

  container.querySelector("#pl-new-btn")?.addEventListener("click", () => actions.openCreatePlaylistModal());
  container.querySelectorAll(".btn-open-pl").forEach((btn) => {
    btn.addEventListener("click", () => actions.openPlaylist(btn.dataset.plId));
  });
  container.querySelectorAll(".btn-del-pl").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pl = state.playlists.find((p) => p.id === btn.dataset.plId);
      if (pl) actions.deletePlaylist(pl);
    });
  });
}
