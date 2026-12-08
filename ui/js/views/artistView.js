import { bindRemoteImages, buildThumbUrl, formatTrackDuration, getCurrentTrack, isArtistFollowed, isTrackFavorite, state } from "../state.js";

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

export function renderArtistView(container, actions) {
  if (state.artistProfileLoading && !state.activeArtistProfile) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>Cargando perfil de artista...</h2>
        <p>Obteniendo canciones populares y discografía.</p>
      </div>
    `;
    return;
  }

  if (state.artistProfileError && !state.activeArtistProfile) {
    container.innerHTML = `
      <div class="error-banner">
        <span>${escapeHtml(state.artistProfileError)}</span>
        <button id="artist-retry-btn" class="btn btn-secondary btn-sm">Reintentar</button>
      </div>
    `;
    container.querySelector("#artist-retry-btn")?.addEventListener("click", () => {
      if (state.artistProfileKey) {
        actions.openArtistProfile({ name: state.artistProfileKey }, true);
      }
    });
    return;
  }

  const profile = state.activeArtistProfile;
  if (!profile?.artist) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>Perfil de artista</h2>
        <p>Elige un artista desde Principal o desde el buscador para ver su música.</p>
      </div>
    `;
    return;
  }

  const artist = profile.artist;
  const songs = Array.isArray(profile.songs) ? profile.songs : [];
  const albums = Array.isArray(profile.albums) ? profile.albums : [];
  const current = getCurrentTrack();
  const avatarUrl = artist.thumbnailUrl ? buildThumbUrl(artist.thumbnailUrl) : "";
  const followed = isArtistFollowed(artist);

  const metaParts = [];
  if (artist.subscribers) metaParts.push(`${artist.subscribers} suscriptores`);
  if (artist.monthlyListeners) metaParts.push(`${artist.monthlyListeners} oyentes`);

  const heroHtml = `
    <div class="artist-hero">
      <div class="artist-hero-avatar remote-img-box ${avatarUrl ? "is-skeleton" : "is-fallback is-loaded"}">
        ${
          avatarUrl
            ? `<img data-remote-img="1" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(artist.name)}" />`
            : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
        }
      </div>
      <div class="artist-hero-info">
        <span class="search-artist-tag">Artista</span>
        <h1 class="artist-hero-title">${escapeHtml(artist.name)}</h1>
        ${metaParts.length > 0 ? `<p class="artist-hero-meta">${escapeHtml(metaParts.join(" · "))}</p>` : ""}
        ${artist.description ? `<p class="artist-hero-desc">${escapeHtml(artist.description)}</p>` : ""}
        <div class="hero-actions" style="margin-top:12px;">
          <button id="artist-play-all" class="btn btn-primary" ${songs.length === 0 ? "disabled" : ""}>
            Reproducir
          </button>
          <button id="artist-follow-btn" class="btn btn-secondary btn-follow${followed ? " following" : ""}" aria-pressed="${followed ? "true" : "false"}">
            ${followed ? "Siguiendo &#10003;" : "Seguir"}
          </button>
        </div>
      </div>
    </div>
  `;

  let songsHtml = "";
  if (songs.length > 0) {
    const rows = songs
      .map((track, idx) => {
        const isPlaying = current && current.isRemote && current.videoId === track.videoId;
        const thumbUrl = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
        return `
          <tr class="track-row artist-song-row ${isPlaying ? "playing" : ""}" data-idx="${idx}">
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
            <td>${formatTrackDuration(track)}</td>
            <td>
              <div class="row-actions">
                <button class="btn-track-like btn-artist-like${isTrackFavorite(track) ? " liked" : ""}" data-idx="${idx}" aria-label="Me gusta" aria-pressed="${isTrackFavorite(track) ? "true" : "false"}">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="${isTrackFavorite(track) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </button>
                <button class="btn btn-ghost btn-sm btn-artist-enqueue" data-idx="${idx}">+ Cola</button>
                <button class="btn btn-ghost btn-sm btn-artist-pl" data-idx="${idx}">+ Playlist</button>
                ${renderDownloadButton(track)}
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    songsHtml = `
      <div class="artist-block">
        <div class="home-section-label">Canciones populares</div>
        <table class="track-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Título</th>
              <th>Álbum</th>
              <th>Duración</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  let albumsHtml = "";
  if (albums.length > 0) {
    const cards = albums
      .map((alb, idx) => {
        const thumb = alb.thumbnailUrl ? buildThumbUrl(alb.thumbnailUrl) : "";
        const sub = [alb.year, alb.type].filter(Boolean).join(" · ");
        return `
          <button class="album-card" data-alb-idx="${idx}">
            <div class="album-cover-wrap">
              <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                ${
                  thumb
                    ? `<img data-remote-img="1" src="${escapeHtml(thumb)}" alt="${escapeHtml(alb.title)}" />`
                    : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
                }
              </div>
              <span class="rec-play-pill" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </span>
            </div>
            <div class="album-title">${escapeHtml(alb.title)}</div>
            <div class="album-sub">${escapeHtml(sub)}</div>
          </button>
        `;
      })
      .join("");

    albumsHtml = `
      <div class="artist-block">
        <div class="home-section-label">Álbumes y lanzamientos</div>
        <div class="albums-grid">${cards}</div>
      </div>
    `;
  }

  container.innerHTML = heroHtml + songsHtml + albumsHtml;
  bindRemoteImages(container);

  container.querySelector("#artist-play-all")?.addEventListener("click", () => {
    if (songs.length > 0) {
      actions.promotePlayedArtist(artist);
      actions.playList(songs, 0, artist.name);
    }
  });

  container.querySelector("#artist-follow-btn")?.addEventListener("click", () => {
    actions.toggleFollowArtist({
      name: artist.name,
      browseId: artist.browseId || "",
      thumbnailUrl: artist.thumbnailUrl || "",
    });
  });

  container.querySelectorAll(".artist-song-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      actions.promotePlayedArtist(artist);
      actions.playList(songs, Number(row.dataset.idx), artist.name);
    });
  });

  container.querySelectorAll(".btn-artist-like").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = songs[Number(btn.dataset.idx)];
      if (t) actions.toggleFavorite(t);
    });
  });

  container.querySelectorAll(".btn-artist-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = songs[Number(btn.dataset.idx)];
      if (t) actions.enqueue(t);
    });
  });

  container.querySelectorAll(".btn-artist-pl").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = songs[Number(btn.dataset.idx)];
      if (t) actions.openAddToPlaylistModal(t);
    });
  });

  container.querySelectorAll(".dl-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = songs.find((x) => x.videoId === btn.dataset.videoId);
      if (t) actions.downloadRemoteTrack(t);
    });
  });

  container.querySelectorAll(".album-card").forEach((card) => {
    card.addEventListener("click", () => {
      const alb = albums[Number(card.dataset.albIdx)];
      if (alb) actions.playAlbum(alb, artist);
    });
  });
}
