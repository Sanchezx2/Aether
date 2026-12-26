import {
  bindRemoteImages,
  buildThumbUrl,
  formatTime,
  getCurrentTrack,
  isTrackFavorite,
  renderArtistLinksHtml,
  state,
} from "../state.js";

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
  const backBtnHtml = `
    <div class="album-topbar-row">
      <button id="album-back-btn" class="btn btn-ghost btn-sm album-back-btn" type="button">
        &larr; Volver
      </button>
    </div>
  `;

  if (state.albumLoading && !state.activeAlbum) {
    const preview = state.albumPreview || {};
    const thumb = preview.thumbnailUrl ? buildThumbUrl(preview.thumbnailUrl) : "";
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
            ${preview.artist ? `<p class="album-hero-sub">${escapeHtml(preview.artist)}</p>` : `<span class="skel-bar is-skeleton" style="width:160px;height:14px;"></span>`}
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
      <div class="album-view">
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
      <div class="album-view">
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
  const countLabel = `${tracks.length} ${tracks.length === 1 ? "canción" : "canciones"}`;
  const durLabel = formatTotalDuration(tracks);
  const metaTail = [album.year, countLabel, durLabel].filter(Boolean).join(" · ");
  const artistName = album.artist || "Artista";
  const artistBrowseId = album.artistBrowseId || "";

  const rowsHtml = tracks
    .map((track, idx) => {
      const isPlaying = current && current.isRemote && current.videoId === track.videoId;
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
              <button class="btn-track-like btn-alb-like${isTrackFavorite(track) ? " liked" : ""}" data-idx="${idx}" aria-label="Me gusta" aria-pressed="${isTrackFavorite(track) ? "true" : "false"}">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="${isTrackFavorite(track) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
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
          <span class="artist-hero-badge-label">ÁLBUM</span>
          <h1 class="album-hero-title">${escapeHtml(album.title || "Álbum")}</h1>
          <div class="album-hero-sub">
            <span class="album-artist-wrap" id="album-artist-links">${renderArtistLinksHtml(artistName)}</span>
            ${metaTail ? `<span class="album-meta-sep">·</span><span>${escapeHtml(metaTail)}</span>` : ""}
          </div>
          <div class="album-actions-row">
            <button id="album-play-all" class="btn-artist-play" type="button" ${tracks.length === 0 ? "disabled" : ""}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
              <span>Reproducir álbum</span>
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
            : `<div class="empty-state"><h2>Sin pistas</h2><p>Este álbum no devolvió canciones reproducibles.</p></div>`
        }
      </section>
    </div>
  `;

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

  container.querySelectorAll(".dl-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = tracks.find((x) => x.videoId === btn.dataset.videoId);
      if (t) actions.downloadRemoteTrack(t);
    });
  });
}
