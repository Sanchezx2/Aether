import { bindRemoteImages, buildThumbUrl, formatTime, getCurrentTrack, isTrackFavorite, state } from "../state.js";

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
    const pct = Math.round(job.progress || 0);
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Descargando ${pct}%</button>`;
  }
  if (job?.status === "processing") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Procesando...</button>`;
  }
  if (job?.status === "error") {
    return `<button class="btn btn-secondary btn-sm dl-btn error" data-video-id="${escapeHtml(track.videoId)}">Reintentar</button>`;
  }
  return `<button class="btn btn-secondary btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}">Descargar</button>`;
}

export function renderRemoteView(container, actions) {
  const current = getCurrentTrack();
  const q = state.remoteQuery.trim();
  const resolved = (state.remoteResolvedQuery || "").trim();
  const subLabel = state.remoteLoading
    ? "Actualizando en tiempo real..."
    : resolved && resolved.toLowerCase() !== q.toLowerCase()
      ? `Mostrando resultados destacados para "${resolved}"`
      : "Géneros, estados de ánimo y listas reales de YouTube Music";

  const hero = `
    <div class="view-hero">
      <div>
        <h1>Explorar</h1>
        <p>${q ? subLabel : "Descubre música por estado de ánimo, género o escribe arriba para buscar"}</p>
      </div>
    </div>
  `;

  let bodyHtml = "";

  if (!q) {
    if (state.exploreLoading && state.exploreMoods.length === 0 && state.exploreGenres.length === 0) {
      bodyHtml += `
        <div class="empty-state">
          <h2>Cargando categorías de descubrimiento...</h2>
          <p>Obteniendo estados de ánimo, géneros y selecciones curadas.</p>
        </div>
      `;
    } else if (state.exploreMoods.length === 0 && state.exploreGenres.length === 0) {
      bodyHtml += `
        <div class="empty-state">
          <h2>Explorar géneros y ambientes</h2>
          <p>No se pudieron cargar las categorías en este momento.</p>
          <button id="explore-retry-btn" class="btn btn-secondary btn-sm">Reintentar</button>
        </div>
      `;
    } else {
      const renderChipGroup = (label, items) => {
        if (!items || items.length === 0) return "";
        const chips = items
          .map((item) => {
            const active = item.params === state.exploreActiveParams;
            return `<button class="explore-chip ${active ? "active" : ""}" data-cat-params="${escapeHtml(item.params)}" data-cat-title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</button>`;
          })
          .join("");
        return `
          <div class="explore-group">
            <div class="home-section-label">${label}</div>
            <div class="explore-chips">${chips}</div>
          </div>
        `;
      };

      if (!state.exploreActiveParams) {
        const renderShowcaseGroup = (label, items, hueOffset) => {
          if (!items || items.length === 0) return "";
          const cards = items
            .map((item, idx) => {
              const hue = (hueOffset + idx * 24) % 360;
              const thumbUrl = item.thumbnailUrl ? buildThumbUrl(item.thumbnailUrl) : "";
              const artHtml = thumbUrl
                ? `<div class="explore-cat-art remote-img-box is-skeleton"><img data-remote-img="1" src="${escapeHtml(thumbUrl)}" alt="" /></div>`
                : `<div class="explore-cat-art remote-img-box is-fallback is-loaded"><img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" /></div>`;
              return `
                <button
                  class="explore-cat-card"
                  type="button"
                  style="--cat-hue:${hue};"
                  data-cat-params="${escapeHtml(item.params)}"
                  data-cat-title="${escapeHtml(item.title)}"
                >
                  <span class="explore-cat-title">${escapeHtml(item.title)}</span>
                  ${artHtml}
                </button>
              `;
            })
            .join("");
          return `
            <div class="explore-group">
              <div class="home-section-label">${label}</div>
              <div class="explore-cat-grid">${cards}</div>
            </div>
          `;
        };

        bodyHtml += renderShowcaseGroup("Estados de ánimo y momentos", state.exploreMoods, 258);
        bodyHtml += renderShowcaseGroup("Explorar por género", state.exploreGenres, 196);
      } else {
        bodyHtml += `
          <div class="explore-filter-bar">
            <button id="explore-clear-filter" class="btn btn-ghost btn-sm" type="button">
              &larr; Ver todos los géneros y momentos
            </button>
          </div>
        `;
        bodyHtml += renderChipGroup("Estados de ánimo y momentos", state.exploreMoods);
        bodyHtml += renderChipGroup("Géneros", state.exploreGenres);

        const activeTitle = state.exploreActiveTitle || "Selecciones destacadas";
        if (state.exploreLoading && state.explorePlaylists.length === 0) {
          bodyHtml += `
            <div class="explore-group">
              <div class="home-section-label">${escapeHtml(activeTitle)}</div>
              <p class="explore-hint">Cargando playlists...</p>
            </div>
          `;
        } else if (state.explorePlaylists.length > 0) {
          const plCards = state.explorePlaylists
            .map((pl, idx) => {
              const thumb = pl.thumbnailUrl ? buildThumbUrl(pl.thumbnailUrl) : "";
              return `
                <button class="album-card explore-pl-card" data-exp-idx="${idx}">
                  <div class="album-cover-wrap">
                    <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                      ${thumb ? `<img data-remote-img="1" src="${escapeHtml(thumb)}" alt="${escapeHtml(pl.title)}" />` : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`}
                    </div>
                    <span class="rec-play-pill" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    </span>
                  </div>
                  <div class="album-title">${escapeHtml(pl.title)}</div>
                  <div class="album-sub">${escapeHtml(pl.description || "Selección curada")}</div>
                </button>
              `;
            })
            .join("");
          bodyHtml += `
            <div class="explore-group">
              <div class="home-section-label">${escapeHtml(activeTitle)}</div>
              <div class="explore-playlists-grid">${plCards}</div>
            </div>
          `;
        }
      }
    }

    container.innerHTML = hero + bodyHtml;
    bindRemoteImages(container);
    container.querySelector("#explore-retry-btn")?.addEventListener("click", () => {
      actions.loadExploreDiscovery(true);
    });
    container.querySelector("#explore-clear-filter")?.addEventListener("click", () => {
      actions.clearExploreCategory();
    });
    container.querySelectorAll(".explore-chip, .explore-cat-card").forEach((chip) => {
      chip.addEventListener("click", () => {
        actions.selectExploreCategory(chip.dataset.catParams, chip.dataset.catTitle);
      });
    });
    container.querySelectorAll(".explore-pl-card").forEach((card) => {
      card.addEventListener("click", () => {
        const pl = state.explorePlaylists[Number(card.dataset.expIdx)];
        if (pl) actions.playExplorePlaylist(pl);
      });
    });
    return;
  }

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
                <button class="btn-track-like btn-local-like${isTrackFavorite(track) ? " liked" : ""}" data-local-idx="${idx}" aria-label="Me gusta" aria-pressed="${isTrackFavorite(track) ? "true" : "false"}">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="${isTrackFavorite(track) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </button>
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
                <button class="btn-track-like btn-remote-like${isTrackFavorite(track) ? " liked" : ""}" data-idx="${idx}" aria-label="Me gusta" aria-pressed="${isTrackFavorite(track) ? "true" : "false"}">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="${isTrackFavorite(track) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </button>
                <button class="btn btn-ghost btn-sm btn-remote-enqueue" data-idx="${idx}">+ Cola</button>
                <button class="btn btn-ghost btn-sm btn-remote-pl" data-idx="${idx}">+ Playlist</button>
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

  container.querySelectorAll(".btn-local-like").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = localMatches[Number(btn.dataset.localIdx)];
      if (t) actions.toggleFavorite(t);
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

  container.querySelectorAll(".btn-remote-like").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.remoteResults[Number(btn.dataset.idx)];
      if (track) actions.toggleFavorite(track);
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
