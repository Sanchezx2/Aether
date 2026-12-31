import {
  bindRemoteImages,
  buildThumbUrl,
  extractReleaseArtistName,
  formatReleaseTrackCount,
  formatReleaseTypeLabel,
  formatTime,
  getCurrentTrack,
  isTrackFavorite,
  usesEditorialViews,
  renderArtistLinksHtml,
  state,
} from "../state.js";

let activeUmbraAlbumAddPortal = null;
let activeUmbraAlbumAddPortalCleanup = null;
let activeUmbraAlbumAddTrigger = null;

function closeUmbraAlbumAddPortal() {
  if (activeUmbraAlbumAddPortalCleanup) {
    activeUmbraAlbumAddPortalCleanup();
    activeUmbraAlbumAddPortalCleanup = null;
  }
  if (activeUmbraAlbumAddPortal) {
    activeUmbraAlbumAddPortal.remove();
    activeUmbraAlbumAddPortal = null;
  }
  if (activeUmbraAlbumAddTrigger) {
    activeUmbraAlbumAddTrigger.setAttribute("aria-expanded", "false");
    activeUmbraAlbumAddTrigger = null;
  }
}

function openUmbraAlbumAddPortal(triggerBtn, track, actions) {
  const sameTrigger = Boolean(activeUmbraAlbumAddPortal && activeUmbraAlbumAddTrigger === triggerBtn);
  closeUmbraAlbumAddPortal();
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
  activeUmbraAlbumAddPortal = portal;
  activeUmbraAlbumAddTrigger = triggerBtn;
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
      closeUmbraAlbumAddPortal();
      if (action === "enqueue") {
        actions.enqueue(track);
      } else if (action === "playlist") {
        actions.openAddToPlaylistModal(track);
      }
    });
  });

  const onDocClick = (ev) => {
    if (!portal.contains(ev.target) && !triggerBtn.contains(ev.target)) {
      closeUmbraAlbumAddPortal();
    }
  };
  const onDocKey = (ev) => {
    if (ev.key === "Escape") {
      closeUmbraAlbumAddPortal();
    }
  };
  const onReflowClose = () => {
    closeUmbraAlbumAddPortal();
  };
  const viewContainer = document.getElementById("view-container");

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKey);
  window.addEventListener("resize", onReflowClose);
  viewContainer?.addEventListener("scroll", onReflowClose, { passive: true });

  activeUmbraAlbumAddPortalCleanup = () => {
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onDocKey);
    window.removeEventListener("resize", onReflowClose);
    viewContainer?.removeEventListener("scroll", onReflowClose);
  };
}

function getUmbraDownloadButtonState(track) {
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
  return `<button class="${st.className}" type="button" data-video-id="${escapeHtml(track.videoId)}" aria-label="${st.ariaLabel}"${st.disabled ? " disabled" : ""}>${st.html}</button>`;
}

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
    return `<button class="btn btn-secondary btn-sm dl-btn done" data-video-id="${escapeHtml(track.videoId)}" disabled>Descargado &#10003;</button>`;
  }
  if (job?.status === "queued") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>En cola...</button>`;
  }
  if (job?.status === "waiting") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Pausa ${escapeHtml(job.eta || "...")}</button>`;
  }
  if (job?.status === "downloading") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Descargando ${Math.round(job.progress || 0)}%</button>`;
  }
  if (job?.status === "processing") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Procesando...</button>`;
  }
  if (job?.status === "error") {
    return `<button class="btn btn-secondary btn-sm dl-btn error" data-video-id="${escapeHtml(track.videoId)}">Reintentar</button>`;
  }
  return `<button class="btn btn-secondary btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}">Descargar</button>`;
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

function renderAlbumTrackSkeletons(count = 8) {
  return Array.from({ length: count }, (_, idx) => `
    <tr class="track-row skel-track-row">
      <td><span class="skel-bar is-skeleton" style="width:16px;height:11px;"></span></td>
      <td>
        <div class="track-primary" style="gap:6px;">
          <span class="skel-bar is-skeleton" style="width:${48 + ((idx * 17) % 36)}%;height:12px;"></span>
          <span class="skel-bar is-skeleton" style="width:${26 + ((idx * 13) % 24)}%;height:10px;"></span>
        </div>
      </td>
      <td><span class="skel-bar is-skeleton" style="width:36px;height:11px;"></span></td>
      <td><div class="row-actions"><span class="skel-pill sm is-skeleton"></span></div></td>
    </tr>
  `).join("");
}

export function renderAlbumView(container, actions) {
  closeUmbraAlbumAddPortal();
  const isUmbra = usesEditorialViews();

  const backBtnHtml = isUmbra
    ? `<button id="album-back-btn" class="umbra-back-link" type="button">&larr; Volver</button>`
    : `
    <div class="album-topbar-row">
      <button id="album-back-btn" class="btn btn-ghost btn-sm album-back-btn" type="button">
        &larr; Volver
      </button>
    </div>
  `;

  if (state.albumLoading && !state.activeAlbum) {
    const preview = state.albumPreview || {};
    const thumb = preview.thumbnailUrl ? buildThumbUrl(preview.thumbnailUrl) : "";
    if (isUmbra) {
      container.innerHTML = `
        <div class="album-view umbra-collection-view umbra-album-view skeleton-section-wrap">
          <header class="umbra-collection-hero is-skel">
            <div class="umbra-collection-ambient" aria-hidden="true">
              ${thumb ? `<img data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="" />` : ""}
            </div>
            <div class="umbra-collection-scrim" aria-hidden="true"></div>
            <div class="umbra-collection-hero-inner">
              ${backBtnHtml}
              <div class="umbra-collection-hero-row">
                <div class="umbra-collection-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                  ${
                    thumb
                      ? `<img data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(preview.title || "")}" />`
                      : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
                  }
                </div>
                <div class="umbra-collection-meta">
                  <div class="umbra-collection-badge">
                    <span class="umbra-collection-badge-dot" aria-hidden="true">&#9679;</span>
                    <span>ÁLBUM</span>
                  </div>
                  <h1 class="umbra-collection-title">${escapeHtml(preview.title || "Cargando álbum...")}</h1>
                  ${(() => { const pa = extractReleaseArtistName(preview, state.activeArtistProfile?.artist?.name || ""); return pa ? `<p class="umbra-collection-sub">${escapeHtml(pa)}</p>` : `<span class="skel-bar is-skeleton" style="width:160px;height:14px;"></span>`; })()}
                  <div class="umbra-collection-controls">
                    <span class="skel-pill is-skeleton" style="width:170px;height:38px;border-radius:999px;"></span>
                    <span class="skel-pill is-skeleton" style="width:112px;height:38px;border-radius:999px;"></span>
                    <span class="skel-pill is-skeleton" style="width:88px;height:38px;border-radius:999px;"></span>
                  </div>
                </div>
              </div>
            </div>
          </header>
          <section class="album-tracks-section">
            <table class="track-table"><tbody>${renderAlbumTrackSkeletons(8)}</tbody></table>
          </section>
        </div>
      `;
      bindRemoteImages(container);
      container.querySelector("#album-back-btn")?.addEventListener("click", () => actions.goBackOrHome());
      return;
    }
    container.innerHTML = `
      <div class="album-view skeleton-section-wrap">
        ${backBtnHtml}
        <header class="album-hero">
          <div class="album-hero-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
            ${
              thumb
                ? `<img data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(preview.title || "")}" />`
                : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
            }
          </div>
          <div class="album-hero-meta">
            <span class="artist-hero-badge-label">ÁLBUM</span>
            <h1 class="album-hero-title">${escapeHtml(preview.title || "Cargando álbum...")}</h1>
            ${(() => { const pa = extractReleaseArtistName(preview, state.activeArtistProfile?.artist?.name || ""); return pa ? `<p class="album-hero-sub">${escapeHtml(pa)}</p>` : `<span class="skel-bar is-skeleton" style="width:160px;height:14px;"></span>`; })()}
            <div class="album-actions-row">
              <span class="skel-pill is-skeleton" style="width:154px;height:36px;"></span>
              <span class="skel-pill is-skeleton" style="width:116px;height:36px;"></span>
            </div>
          </div>
        </header>
        <section class="album-tracks-section">
          <table class="track-table"><tbody>${renderAlbumTrackSkeletons(8)}</tbody></table>
        </section>
      </div>
    `;
    bindRemoteImages(container);
    container.querySelector("#album-back-btn")?.addEventListener("click", () => actions.goBackOrHome());
    return;
  }

  if (state.albumError && !state.activeAlbum) {
    container.innerHTML = `
      <div class="album-view${isUmbra ? " umbra-collection-view umbra-album-view" : ""}">
        ${backBtnHtml}
        <div class="error-banner">
          <span>${escapeHtml(state.albumError)}</span>
          <button id="album-retry-btn" class="btn btn-secondary btn-sm" type="button">Reintentar</button>
        </div>
      </div>
    `;
    container.querySelector("#album-back-btn")?.addEventListener("click", () => actions.goBackOrHome());
    container.querySelector("#album-retry-btn")?.addEventListener("click", () => {
      if (state.albumPreview?.browseId) {
        actions.openAlbum(state.albumPreview, null, true, false);
      }
    });
    return;
  }

  const album = state.activeAlbum;
  if (!album) {
    container.innerHTML = `
      <div class="album-view${isUmbra ? " umbra-collection-view umbra-album-view" : ""}">
        ${backBtnHtml}
        <div class="empty-state">
          <h2>Vista de álbum</h2>
          <p>Selecciona un álbum desde la ficha de un artista o desde el buscador.</p>
        </div>
      </div>
    `;
    container.querySelector("#album-back-btn")?.addEventListener("click", () => actions.goBackOrHome());
    return;
  }

  const tracks = Array.isArray(album.tracks) ? album.tracks : [];
  const current = getCurrentTrack();
  const thumb = album.thumbnailUrl ? buildThumbUrl(album.thumbnailUrl) : "";
  const inferredType = album.type || (tracks.length === 1 ? "single" : "album");
  const releaseTypeLabel = formatReleaseTypeLabel(inferredType, tracks.length);
  const releaseBadgeUpper = releaseTypeLabel.toUpperCase();
  const countLabel = formatReleaseTrackCount(tracks.length, inferredType);
  const durLabel = formatTotalDuration(tracks);
  const metaTail = [album.year, countLabel, durLabel].filter(Boolean).join(" · ");
  const playAllLabel =
    releaseTypeLabel === "Single" ? "Reproducir single" : "Reproducir álbum";
  const artistName = extractReleaseArtistName(
    album,
    state.albumPreview?.artist || state.activeArtistProfile?.artist?.name || "Artista"
  );
  const artistBrowseId = album.artistBrowseId || "";

  if (isUmbra) {
    const mountKey = `umbra:${String(album.browseId || album.title || "").trim().toLowerCase()}:${tracks.length}`;
    const existingView = container.querySelector(".umbra-album-view[data-album-mounted-key]");
    if (existingView && existingView.dataset.albumMountedKey === mountKey) {
      existingView.querySelectorAll(".album-song-row").forEach((row) => {
        const idx = Number(row.dataset.idx);
        const tr = tracks[idx];
        if (!tr) return;
        const isPlaying = Boolean(current && current.isRemote && current.videoId === tr.videoId);
        row.classList.toggle("playing", isPlaying);
        const numCell = row.querySelector("td");
        if (numCell) numCell.innerHTML = isPlaying ? "&#9654;" : String(idx + 1);
        const likeBtn = row.querySelector(".btn-alb-like");
        if (likeBtn) {
          const liked = isTrackFavorite(tr);
          likeBtn.classList.toggle("liked", liked);
          likeBtn.setAttribute("aria-pressed", liked ? "true" : "false");
          const svg = likeBtn.querySelector("svg");
          if (svg) svg.setAttribute("fill", liked ? "currentColor" : "none");
        }
        const dlBtn = row.querySelector(".dl-btn");
        if (dlBtn) {
          const st = getUmbraDownloadButtonState(tr);
          dlBtn.className = st.className;
          dlBtn.disabled = st.disabled;
          dlBtn.setAttribute("aria-label", st.ariaLabel);
          if (dlBtn.innerHTML !== st.html) {
            dlBtn.innerHTML = st.html;
          }
        }
      });
      return;
    }
  }

  const rowsHtml = tracks
    .map((track, idx) => {
      const isPlaying = current && current.isRemote && current.videoId === track.videoId;
      const liked = isTrackFavorite(track);
      if (isUmbra) {
        return `
          <tr class="track-row album-song-row ${isPlaying ? "playing" : ""}" data-idx="${idx}">
            <td>${isPlaying ? "&#9654;" : idx + 1}</td>
            <td>
              <div class="track-primary">
                <span class="track-name">${escapeHtml(track.title)}</span>
                <span class="track-sub">${escapeHtml(track.artist || artistName)}</span>
              </div>
            </td>
            <td class="track-duration-cell">${formatTime(track.durationSec)}</td>
            <td>
              <div class="row-actions umbra-row-actions">
                <button class="btn-track-like btn-alb-like umbra-row-icon-btn${liked ? " liked" : ""}" type="button" data-idx="${idx}" aria-label="Me gusta" aria-pressed="${liked ? "true" : "false"}">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </button>
                <button class="btn-alb-add-menu umbra-row-icon-btn" type="button" data-idx="${idx}" aria-label="Añadir a cola o playlist" aria-haspopup="menu" aria-expanded="false">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>
                </button>
                ${renderUmbraDownloadButton(track)}
              </div>
            </td>
          </tr>
        `;
      }
      return `
        <tr class="track-row album-song-row ${isPlaying ? "playing" : ""}" data-idx="${idx}">
          <td>${isPlaying ? "&#9654;" : idx + 1}</td>
          <td>
            <div class="track-primary">
              <span class="track-name">${escapeHtml(track.title)}</span>
              <span class="track-sub">${escapeHtml(track.artist || artistName)}</span>
            </div>
          </td>
          <td>${formatTime(track.durationSec)}</td>
          <td>
            <div class="row-actions">
              <button class="btn-track-like btn-alb-like${liked ? " liked" : ""}" data-idx="${idx}" aria-label="Me gusta" aria-pressed="${liked ? "true" : "false"}">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
              </button>
              <button class="btn btn-ghost btn-sm btn-alb-enqueue" data-idx="${idx}">+ Cola</button>
              <button class="btn btn-ghost btn-sm btn-alb-pl" data-idx="${idx}">+ Playlist</button>
              ${renderDownloadButton(track)}
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  if (isUmbra) {
    const mountKey = `umbra:${String(album.browseId || album.title || "").trim().toLowerCase()}:${tracks.length}`;
    container.innerHTML = `
      <div class="album-view umbra-collection-view umbra-album-view content-crossfade" data-album-mounted-key="${escapeHtml(mountKey)}">
        <header class="umbra-collection-hero">
          <div class="umbra-collection-ambient" aria-hidden="true">
            ${thumb ? `<img data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="" />` : ""}
          </div>
          <div class="umbra-collection-scrim" aria-hidden="true"></div>
          <div class="umbra-collection-hero-inner">
            ${backBtnHtml}
            <div class="umbra-collection-hero-row">
              <div class="umbra-collection-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                ${
                  thumb
                    ? `<img data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(album.title)}" />`
                    : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
                }
              </div>
              <div class="umbra-collection-meta">
                <div class="umbra-collection-badge">
                  <span class="umbra-collection-badge-dot" aria-hidden="true">&#9679;</span>
                  <span>${escapeHtml(releaseBadgeUpper)}</span>
                </div>
                <h1 class="umbra-collection-title">${escapeHtml(album.title || releaseTypeLabel)}</h1>
                <div class="umbra-collection-sub">
                  <span class="album-artist-wrap" id="album-artist-links">${renderArtistLinksHtml(artistName)}</span>
                  ${metaTail ? `<span class="album-meta-sep">&middot;</span><span>${escapeHtml(metaTail)}</span>` : ""}
                </div>
                <div class="umbra-collection-controls">
                  <button id="album-play-all" class="umbra-cta-primary" type="button" ${tracks.length === 0 ? "disabled" : ""}>
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    <span>${escapeHtml(playAllLabel)}</span>
                  </button>
                  <button id="album-shuffle-play" class="umbra-cta-secondary" type="button" ${tracks.length === 0 ? "disabled" : ""}>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
                      <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
                    </svg>
                    <span>Aleatorio</span>
                  </button>
                  <button id="album-enqueue-all" class="umbra-cta-secondary" type="button" ${tracks.length === 0 ? "disabled" : ""}>
                    + Cola
                  </button>
                </div>
              </div>
            </div>
          </div>
        </header>

        <section class="album-tracks-section">
          ${
            tracks.length > 0
              ? `
                <table class="track-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Título</th>
                      <th class="col-duration">Duración</th>
                      <th class="col-actions">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>${rowsHtml}</tbody>
                </table>
              `
              : `<div class="empty-state"><h2>Sin canciones</h2><p>Este álbum no devolvió canciones reproducibles.</p></div>`
          }
        </section>
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="album-view content-crossfade">
        ${backBtnHtml}
        <header class="album-hero">
          <div class="album-hero-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
            ${
              thumb
                ? `<img data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(album.title)}" />`
                : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
            }
          </div>
          <div class="album-hero-meta">
            <span class="artist-hero-badge-label">${escapeHtml(releaseBadgeUpper)}</span>
            <h1 class="album-hero-title">${escapeHtml(album.title || releaseTypeLabel)}</h1>
            <div class="album-hero-sub">
              <span class="album-artist-wrap" id="album-artist-links">${renderArtistLinksHtml(artistName)}</span>
              ${metaTail ? `<span class="album-meta-sep">·</span><span>${escapeHtml(metaTail)}</span>` : ""}
            </div>
            <div class="album-actions-row">
              <button id="album-play-all" class="btn-artist-play" type="button" ${tracks.length === 0 ? "disabled" : ""}>
                <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
                <span>${escapeHtml(playAllLabel)}</span>
              </button>
              <button id="album-shuffle-play" class="btn btn-secondary" type="button" ${tracks.length === 0 ? "disabled" : ""}>
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
                  <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
                </svg>
                <span>Aleatorio</span>
              </button>
              <button id="album-enqueue-all" class="btn btn-ghost btn-sm" type="button" ${tracks.length === 0 ? "disabled" : ""}>
                + Cola
              </button>
            </div>
          </div>
        </header>

        <section class="album-tracks-section">
          ${
            tracks.length > 0
              ? `
                <table class="track-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Título</th>
                      <th>Duración</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>${rowsHtml}</tbody>
                </table>
              `
              : `<div class="empty-state"><h2>Sin canciones</h2><p>Este álbum no devolvió canciones reproducibles.</p></div>`
          }
        </section>
      </div>
    `;
  }

  bindRemoteImages(container);

  container.querySelector("#album-back-btn")?.addEventListener("click", () => actions.goBackOrHome());

  container.querySelector("#album-artist-links")?.addEventListener("click", (ev) => {
    const link = ev.target.closest("[data-artist-name]");
    if (!link) return;
    ev.stopPropagation();
    const clickedName = link.dataset.artistName || artistName;
    const useBrowseId = clickedName.toLowerCase() === artistName.toLowerCase() ? artistBrowseId : "";
    actions.openArtistProfile({ name: clickedName, browseId: useBrowseId });
  });

  container.querySelector("#album-play-all")?.addEventListener("click", () => {
    if (tracks.length === 0) return;
    actions.promotePlayedArtist({ name: artistName });
    actions.playList(tracks, 0, album.title || "Álbum");
  });

  container.querySelector("#album-shuffle-play")?.addEventListener("click", () => {
    if (tracks.length === 0) return;
    actions.promotePlayedArtist({ name: artistName });
    const shuffled = [...tracks].sort(() => Math.random() - 0.5);
    actions.playList(shuffled, 0, `${album.title || "Álbum"} · Aleatorio`);
  });

  container.querySelector("#album-enqueue-all")?.addEventListener("click", () => {
    tracks.forEach((t) => actions.enqueue(t));
  });

  container.querySelectorAll(".album-song-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      const idx = Number(row.dataset.idx);
      actions.promotePlayedArtist({ name: tracks[idx]?.artist || artistName });
      actions.playList(tracks, idx, album.title || "Álbum");
    });
  });

  container.querySelectorAll(".btn-alb-like").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = tracks[Number(btn.dataset.idx)];
      if (t) actions.toggleFavorite(t);
    });
  });

  container.querySelectorAll(".btn-alb-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = tracks[Number(btn.dataset.idx)];
      if (t) actions.enqueue(t);
    });
  });

  container.querySelectorAll(".btn-alb-pl").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = tracks[Number(btn.dataset.idx)];
      if (t) actions.openAddToPlaylistModal(t);
    });
  });

  container.querySelectorAll(".btn-alb-add-menu").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = tracks[Number(btn.dataset.idx)];
      if (t) openUmbraAlbumAddPortal(btn, t, actions);
    });
  });

  container.querySelectorAll(".dl-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = tracks.find((x) => x.videoId === btn.dataset.videoId);
      if (t) actions.downloadRemoteTrack(t);
    });
  });
}
