import {
  bindRemoteImages,
  buildThumbUrl,
  formatTime,
  getCurrentTrack,
  isClassicShelfTheme,
  isTrackFavorite,
  normalizeTrackCoreTitle,
  state,
} from "../state.js";

let activeExploreResizeObserver = null;

function getClassicExploreHostWidth(container) {
  if (container?.clientWidth > 0) {
    return Math.min(container.clientWidth - 56, 1280);
  }
  return Math.max(320, (typeof window !== "undefined" ? window.innerWidth : 1200) - 316);
}

function getClassicExploreCols(width) {
  return width >= 980 ? 5 : width >= 740 ? 4 : width >= 520 ? 3 : 2;
}

function buildClassicExploreSectionRowsHtml(items, cols) {
  const rowsHtml = [];
  for (let start = 0; start < items.length; start += cols) {
    const slice = items.slice(start, start + cols);
    const cubbies = slice
      .map((item) => {
        const thumbUrl = item.thumbnailUrl ? buildThumbUrl(item.thumbnailUrl) : "";
        return `
          <button
            class="explore-v2-cubby"
            type="button"
            data-cat-params="${escapeHtml(item.params)}"
            data-cat-title="${escapeHtml(item.title)}"
          >
            <span class="explore-v2-niche">
              <span class="explore-v2-vinyl-stage">
                <img class="explore-v2-vinyl" src="/assets/classic-shelf/parts/artist-v2-vinyl-disc.png" alt="" aria-hidden="true" draggable="false" />
                <span class="explore-v2-sleeve remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                  ${
                    thumbUrl
                      ? `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.title)}" draggable="false" />`
                      : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" draggable="false" />`
                  }
                </span>
              </span>
            </span>
            <span class="explore-v2-plaque-wrap">
              <span class="explore-v2-plaque">
                <span class="explore-v2-plaque-label">${escapeHtml(item.title)}</span>
              </span>
            </span>
          </button>
        `;
      })
      .join("");

    rowsHtml.push(`
      <div class="explore-v2-shelf" style="--exp-cols: ${cols};">
        <div class="explore-v2-plank" aria-hidden="true"></div>
        <div class="explore-v2-grid">${cubbies}</div>
      </div>
    `);
  }
  return rowsHtml.join("");
}

function renderClassicExploreSkeleton(cols) {
  const buildSkelRow = (label) => {
    const cubbies = Array.from({ length: cols }, () => `
      <div class="explore-v2-cubby is-skel" aria-hidden="true">
        <div class="explore-v2-niche">
          <div class="explore-v2-vinyl-stage">
            <div class="explore-v2-sleeve is-skeleton"></div>
          </div>
        </div>
        <div class="explore-v2-plaque-wrap">
          <div class="explore-v2-plaque">
            <span class="skel-bar is-skeleton" style="width:68%;height:9px;margin:0 auto;"></span>
          </div>
        </div>
      </div>
    `).join("");

    return `
      <section class="explore-v2-section">
        <div class="explore-v2-beam">
          <h2 class="explore-v2-beam-plaque">
            <span class="explore-v2-beam-star" aria-hidden="true">★</span>
            <span>${escapeHtml(label)}</span>
            <span class="explore-v2-beam-star" aria-hidden="true">★</span>
          </h2>
        </div>
        <div class="explore-v2-section-rows">
          <div class="explore-v2-shelf" style="--exp-cols: ${cols};">
            <div class="explore-v2-plank" aria-hidden="true"></div>
            <div class="explore-v2-grid">${cubbies}</div>
          </div>
        </div>
      </section>
    `;
  };

  return `
    <div class="explore-v2-cabinet skeleton-section-wrap" aria-busy="true">
      <div class="aether-slow-badge explore-slow-badge ${state.exploreSlow ? "is-visible" : ""}" aria-hidden="true">
        <img src="/assets/aether-icon.svg" alt="" />
      </div>
      <span class="explore-v2-corner tl" aria-hidden="true"></span>
      <span class="explore-v2-corner tr" aria-hidden="true"></span>
      <span class="explore-v2-corner bl" aria-hidden="true"></span>
      <span class="explore-v2-corner br" aria-hidden="true"></span>
      ${buildSkelRow("ESTADOS DE ÁNIMO Y MOMENTOS")}
      ${buildSkelRow("EXPLORAR POR GÉNERO")}
      <div class="explore-v2-base" aria-hidden="true"></div>
    </div>
  `;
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

function renderTrackSkeletonRows(count = 6) {
  return Array.from({ length: count }, (_, idx) => `
    <tr class="track-row skel-track-row">
      <td><span class="skel-bar is-skeleton" style="width:16px;height:11px;"></span></td>
      <td>
        <div class="remote-track-cell">
          <div class="skel-thumb is-skeleton"></div>
          <div class="track-primary" style="gap:6px;flex:1;">
            <span class="skel-bar is-skeleton" style="width:${52 + ((idx * 17) % 34)}%;height:12px;"></span>
            <span class="skel-bar is-skeleton" style="width:${32 + ((idx * 13) % 24)}%;height:10px;"></span>
          </div>
        </div>
      </td>
      <td><span class="skel-bar is-skeleton" style="width:${55 + ((idx * 11) % 30)}%;height:11px;"></span></td>
      <td><span class="skel-bar is-skeleton" style="width:36px;height:11px;"></span></td>
      <td><div class="row-actions"><span class="skel-pill sm is-skeleton"></span></div></td>
    </tr>
  `).join("");
}

function renderCatSkeletonGrid(count = 6) {
  return Array.from({ length: count }, () => `<div class="skel-cat-card is-skeleton"></div>`).join("");
}

function renderExplorePlaylistSkeletons(count = 6) {
  return Array.from({ length: count }, (_, idx) => `
    <div class="skel-album-card">
      <div class="skel-album-cover is-skeleton"></div>
      <span class="skel-bar is-skeleton" style="width:${64 + ((idx * 17) % 28)}%;height:12px;"></span>
      <span class="skel-bar is-skeleton" style="width:46%;height:10px;"></span>
    </div>
  `).join("");
}

export function renderRemoteView(container, actions) {
  if (activeExploreResizeObserver) {
    activeExploreResizeObserver.disconnect();
    activeExploreResizeObserver = null;
  }
  const current = getCurrentTrack();
  const q = state.remoteQuery.trim();
  const resolved = (state.remoteResolvedQuery || "").trim();
  const animateRemoteArrival = Boolean(state.remoteResultsJustLoaded);
  const animateExploreArrival = Boolean(state.exploreJustLoaded);
  if (q && state.remoteResults.length > 0) state.remoteResultsJustLoaded = false;
  if (!q && (state.exploreMoods.length > 0 || state.explorePlaylists.length > 0)) state.exploreJustLoaded = false;
  const subLabel = state.remoteLoading
    ? "Actualizando resultados..."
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
    const isClassicExplore = isClassicShelfTheme();
    const initialExploreWidth = getClassicExploreHostWidth(container);
    const initialExploreCols = getClassicExploreCols(initialExploreWidth);

    if (state.exploreLoading && state.exploreMoods.length === 0 && state.exploreGenres.length === 0) {
      if (isClassicExplore && !state.exploreActiveParams) {
        bodyHtml += renderClassicExploreSkeleton(initialExploreCols);
      } else {
        bodyHtml += `
          <div class="skeleton-section-wrap">
            <div class="aether-slow-badge explore-slow-badge ${state.exploreSlow ? "is-visible" : ""}" aria-hidden="true">
              <img src="/assets/aether-icon.svg" alt="" />
            </div>
            <div class="explore-group">
              <span class="skel-bar skel-label is-skeleton" style="width:210px;"></span>
              <div class="explore-cat-grid">${renderCatSkeletonGrid(6)}</div>
            </div>
            <div class="explore-group">
              <span class="skel-bar skel-label is-skeleton" style="width:170px;"></span>
              <div class="explore-cat-grid">${renderCatSkeletonGrid(6)}</div>
            </div>
          </div>
        `;
      }
    } else if (state.exploreMoods.length === 0 && state.exploreGenres.length === 0) {
      if (state.offlineMode) {
        bodyHtml += `
          <div class="empty-state">
            <h2>Modo sin conexión</h2>
            <p>Explorar requiere conexión a internet. Tu biblioteca local, favoritos y playlists siguen disponibles.</p>
            <button id="explore-reconnect-btn" class="btn btn-primary btn-sm" type="button">Reintentar conexión</button>
          </div>
        `;
      } else {
        bodyHtml += `
          <div class="empty-state">
            <h2>Explorar géneros y ambientes</h2>
            <p>No se pudieron cargar las categorías en este momento.</p>
            <button id="explore-retry-btn" class="btn btn-secondary btn-sm">Reintentar</button>
          </div>
        `;
      }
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
        if (isClassicExplore) {
          const buildClassicSec = (key, label, items) => {
            if (!items || items.length === 0) return "";
            return `
              <section class="explore-v2-section" data-exp-sec="${key}" aria-label="${escapeHtml(label)}">
                <div class="explore-v2-beam">
                  <h2 class="explore-v2-beam-plaque">
                    <span class="explore-v2-beam-star" aria-hidden="true">★</span>
                    <span>${escapeHtml(label.toUpperCase())}</span>
                    <span class="explore-v2-beam-star" aria-hidden="true">★</span>
                  </h2>
                </div>
                <div class="explore-v2-section-rows">${buildClassicExploreSectionRowsHtml(items, initialExploreCols)}</div>
              </section>
            `;
          };

          bodyHtml += `
            <div class="explore-v2-cabinet ${animateExploreArrival ? "content-crossfade" : ""}">
              <span class="explore-v2-corner tl" aria-hidden="true"></span>
              <span class="explore-v2-corner tr" aria-hidden="true"></span>
              <span class="explore-v2-corner bl" aria-hidden="true"></span>
              <span class="explore-v2-corner br" aria-hidden="true"></span>
              ${buildClassicSec("moods", "Estados de ánimo y momentos", state.exploreMoods)}
              ${buildClassicSec("genres", "Explorar por género", state.exploreGenres)}
              <div class="explore-v2-base" aria-hidden="true"></div>
            </div>
          `;
        } else {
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
              <div class="explore-group ${animateExploreArrival ? "content-crossfade" : ""}">
                <div class="home-section-label">${label}</div>
                <div class="explore-cat-grid">${cards}</div>
              </div>
            `;
          };

          bodyHtml += renderShowcaseGroup("Estados de ánimo y momentos", state.exploreMoods, 258);
          bodyHtml += renderShowcaseGroup("Explorar por género", state.exploreGenres, 196);
        }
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
            <div class="explore-group skeleton-section-wrap">
              <div class="aether-slow-badge explore-slow-badge ${state.exploreSlow ? "is-visible" : ""}" aria-hidden="true">
                <img src="/assets/aether-icon.svg" alt="" />
              </div>
              <div class="home-section-label">${escapeHtml(activeTitle)}</div>
              <div class="explore-playlists-grid">${renderExplorePlaylistSkeletons(6)}</div>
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
            <div class="explore-group ${animateExploreArrival ? "content-crossfade" : ""}">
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
    container.querySelector("#explore-reconnect-btn")?.addEventListener("click", () => {
      actions.reconnectOnline?.();
    });
    container.querySelector("#explore-clear-filter")?.addEventListener("click", () => {
      actions.clearExploreCategory();
    });
    container.querySelectorAll(".explore-chip, .explore-cat-card").forEach((chip) => {
      chip.addEventListener("click", () => {
        actions.selectExploreCategory(chip.dataset.catParams, chip.dataset.catTitle);
      });
    });

    const cabinet = container.querySelector(".explore-v2-cabinet");
    if (cabinet && !state.exploreActiveParams) {
      cabinet.addEventListener("click", (ev) => {
        const btn = ev.target.closest(".explore-v2-cubby");
        if (!btn || btn.classList.contains("is-skel")) return;
        actions.selectExploreCategory(btn.dataset.catParams, btn.dataset.catTitle);
      });

      if (typeof ResizeObserver !== "undefined" && (state.exploreMoods.length > 0 || state.exploreGenres.length > 0)) {
        const secState = new Map([
          ["moods", { items: state.exploreMoods, cols: initialExploreCols }],
          ["genres", { items: state.exploreGenres, cols: initialExploreCols }],
        ]);
        const ro = new ResizeObserver((entries) => {
          if (!cabinet.isConnected) {
            ro.disconnect();
            if (activeExploreResizeObserver === ro) activeExploreResizeObserver = null;
            return;
          }
          const w = entries[0]?.contentRect?.width || cabinet.clientWidth;
          const nextCols = getClassicExploreCols(w);
          for (const [key, info] of secState.entries()) {
            if (!info.items || info.items.length === 0) continue;
            if (nextCols !== info.cols) {
              info.cols = nextCols;
              const rowsEl = cabinet.querySelector(`.explore-v2-section[data-exp-sec="${key}"] .explore-v2-section-rows`);
              if (rowsEl) {
                rowsEl.innerHTML = buildClassicExploreSectionRowsHtml(info.items, nextCols);
                bindRemoteImages(rowsEl);
              }
            }
          }
        });
        ro.observe(cabinet);
        activeExploreResizeObserver = ro;
      }
    }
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
      <div class="search-artist-wrap ${animateRemoteArrival ? "content-crossfade" : ""}">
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

  if (state.remoteLoading && state.remoteResults.length === 0 && state.remoteAlbums.length === 0 && state.remotePlaylists.length === 0) {
    bodyHtml += `
      <div class="skeleton-section-wrap">
        <div class="aether-slow-badge remote-slow-badge ${state.remoteSearchSlow ? "is-visible" : ""}" aria-hidden="true">
          <img src="/assets/aether-icon.svg" alt="" />
        </div>
        ${
          !topArtist && q.length >= 2
            ? `
              <div class="search-artist-wrap">
                <span class="skel-bar skel-tag is-skeleton" style="width:110px;"></span>
                <div class="search-artist-card skel-artist-card">
                  <div class="skel-artist-avatar is-skeleton"></div>
                  <div class="search-artist-meta" style="gap:7px;">
                    <span class="skel-bar skel-tag is-skeleton" style="width:86px;margin:0;"></span>
                    <span class="skel-bar is-skeleton" style="width:180px;height:20px;"></span>
                    <span class="skel-bar is-skeleton" style="width:128px;height:11px;"></span>
                  </div>
                  <div class="search-artist-actions">
                    <span class="skel-pill is-skeleton" style="width:94px;height:32px;"></span>
                    <span class="skel-pill is-skeleton" style="width:88px;height:32px;"></span>
                  </div>
                </div>
              </div>
            `
            : ""
        }
        <table class="track-table">
          <tbody>${renderTrackSkeletonRows(6)}</tbody>
        </table>
      </div>
    `;
  } else {
    const albumsList = Array.isArray(state.remoteAlbums) ? state.remoteAlbums : [];
    const playlistsList = Array.isArray(state.remotePlaylists) ? state.remotePlaylists : [];
    const songsList = Array.isArray(state.remoteResults) ? state.remoteResults : [];
    const intent = state.remoteIntent || null;
    const activeTab = ["all", "songs", "albums", "playlists"].includes(state.remoteSearchTab)
      ? state.remoteSearchTab
      : "all";
    const totalCount = songsList.length + albumsList.length + playlistsList.length;

    if (totalCount === 0) {
      const emptyTitle = q.length >= 2
        ? `Sin resultados remotos para "${escapeHtml(q)}"`
        : "Búsqueda instantánea lista";
      const emptyMsg = q.length >= 2
        ? "Prueba con otro artista, canción o estado de ánimo."
        : "Empieza a escribir en la barra superior (2 o más letras) para ver canciones, álbumes y playlists al instante.";
      bodyHtml += `
        <div class="empty-state">
          <h2>${emptyTitle}</h2>
          <p>${emptyMsg}</p>
        </div>
      `;
    } else {
      const intentPillHtml = intent?.detected
        ? `<div class="search-intent-pill">Modo inteligente · ${escapeHtml(intent.label)} · Priorizando playlists y álbumes</div>`
        : "";

      bodyHtml += `
        <div class="search-tabs-bar">
          <div class="search-tabs" role="tablist" aria-label="Filtrar resultados de búsqueda">
            <button class="search-tab ${activeTab === "all" ? "active" : ""}" type="button" role="tab" data-search-tab="all" aria-selected="${activeTab === "all"}">Todo</button>
            <button class="search-tab ${activeTab === "songs" ? "active" : ""}" type="button" role="tab" data-search-tab="songs" aria-selected="${activeTab === "songs"}">Canciones <span>(${songsList.length})</span></button>
            <button class="search-tab ${activeTab === "albums" ? "active" : ""}" type="button" role="tab" data-search-tab="albums" aria-selected="${activeTab === "albums"}">Álbumes <span>(${albumsList.length})</span></button>
            <button class="search-tab ${activeTab === "playlists" ? "active" : ""}" type="button" role="tab" data-search-tab="playlists" aria-selected="${activeTab === "playlists"}">Playlists <span>(${playlistsList.length})</span></button>
          </div>
          ${intentPillHtml}
        </div>
      `;

      const buildSongsSection = (limitCount = 0) => {
        const subset = limitCount > 0 ? songsList.slice(0, limitCount) : songsList;
        if (subset.length === 0) {
          return activeTab === "songs"
            ? `<div class="empty-state"><h2>Sin canciones</h2><p>No se encontraron canciones para "${escapeHtml(q)}".</p></div>`
            : "";
        }
        const rows = subset
          .map((track, idx) => {
            const isPlaying = current && current.isRemote && current.videoId === track.videoId;
            const thumbUrl = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
            const staggerClass = animateRemoteArrival && idx < 10 ? " stagger-row" : "";
            const staggerStyle = animateRemoteArrival && idx < 10 ? ` style="--stagger-idx:${idx};"` : "";
            return `
              <tr class="track-row remote-match-row ${isPlaying ? "playing" : ""}${staggerClass}" data-idx="${idx}"${staggerStyle}>
                <td>${isPlaying ? "&#9654;" : idx + 1}</td>
                <td>
                  <div class="remote-track-cell">
                    <div class="track-thumb remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                      ${thumbUrl ? `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="" />` : "&#9835;"}
                    </div>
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
        const moreBtn = activeTab === "all" && songsList.length > subset.length
          ? `<button class="btn btn-ghost btn-sm search-see-all" type="button" data-search-tab="songs">Ver todas (${songsList.length})</button>`
          : "";
        return `
          <section class="search-section-block ${animateRemoteArrival ? "content-crossfade" : ""}">
            <div class="search-section-head">
              <div class="sug-section-label">Canciones</div>
              ${moreBtn}
            </div>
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
          </section>
        `;
      };

      const buildAlbumsSection = (limitCount = 0) => {
        const subset = limitCount > 0 ? albumsList.slice(0, limitCount) : albumsList;
        if (subset.length === 0) {
          return activeTab === "albums"
            ? `<div class="empty-state"><h2>Sin álbumes</h2><p>No se encontraron álbumes para "${escapeHtml(q)}".</p></div>`
            : "";
        }
        const cards = subset
          .map((alb, idx) => {
            const thumb = alb.thumbnailUrl ? buildThumbUrl(alb.thumbnailUrl) : "";
            const sub = [alb.artist, alb.year].filter(Boolean).join(" · ");
            return `
              <div class="album-card search-album-card" role="button" tabindex="0" data-s-alb-idx="${idx}">
                <div class="album-cover-wrap">
                  <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                    ${thumb ? `<img data-remote-img="1" src="${escapeHtml(thumb)}" alt="${escapeHtml(alb.title)}" />` : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`}
                  </div>
                  <button class="rec-play-pill album-quick-play search-alb-quick-play" type="button" data-s-alb-idx="${idx}" aria-label="Reproducir álbum">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </button>
                </div>
                <div class="album-title">${escapeHtml(alb.title)}</div>
                <div class="album-sub">${escapeHtml(sub || "Álbum")}</div>
              </div>
            `;
          })
          .join("");
        const moreBtn = activeTab === "all" && albumsList.length > subset.length
          ? `<button class="btn btn-ghost btn-sm search-see-all" type="button" data-search-tab="albums">Ver todos (${albumsList.length})</button>`
          : "";
        return `
          <section class="search-section-block ${animateRemoteArrival ? "content-crossfade" : ""}">
            <div class="search-section-head">
              <div class="sug-section-label">Álbumes</div>
              ${moreBtn}
            </div>
            <div class="albums-grid">${cards}</div>
          </section>
        `;
      };

      const buildPlaylistsSection = (limitCount = 0) => {
        const subset = limitCount > 0 ? playlistsList.slice(0, limitCount) : playlistsList;
        if (subset.length === 0) {
          return activeTab === "playlists"
            ? `<div class="empty-state"><h2>Sin playlists</h2><p>No se encontraron playlists para "${escapeHtml(q)}".</p></div>`
            : "";
        }
        const cards = subset
          .map((pl, idx) => {
            const thumb = pl.thumbnailUrl ? buildThumbUrl(pl.thumbnailUrl) : "";
            return `
              <button class="album-card search-pl-card" type="button" data-s-pl-idx="${idx}">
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
                <div class="album-sub">${escapeHtml(pl.description || pl.author || "Playlist")}</div>
              </button>
            `;
          })
          .join("");
        const moreBtn = activeTab === "all" && playlistsList.length > subset.length
          ? `<button class="btn btn-ghost btn-sm search-see-all" type="button" data-search-tab="playlists">Ver todas (${playlistsList.length})</button>`
          : "";
        return `
          <section class="search-section-block ${animateRemoteArrival ? "content-crossfade" : ""}">
            <div class="search-section-head">
              <div class="sug-section-label">Playlists</div>
              ${moreBtn}
            </div>
            <div class="explore-playlists-grid">${cards}</div>
          </section>
        `;
      };

      if (activeTab === "songs") {
        bodyHtml += buildSongsSection(0);
      } else if (activeTab === "albums") {
        bodyHtml += buildAlbumsSection(0);
      } else if (activeTab === "playlists") {
        bodyHtml += buildPlaylistsSection(0);
      } else {
        const order = Array.isArray(intent?.sectionOrder) ? intent.sectionOrder : ["songs", "albums", "playlists"];
        for (const sec of order) {
          if (sec === "songs") bodyHtml += buildSongsSection(intent?.detected ? 8 : 10);
          else if (sec === "albums") bodyHtml += buildAlbumsSection(6);
          else if (sec === "playlists") bodyHtml += buildPlaylistsSection(6);
        }
      }
    }
  }

  container.innerHTML = hero + bodyHtml;
  bindRemoteImages(container);

  container.querySelectorAll("[data-search-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      actions.setRemoteSearchTab?.(btn.dataset.searchTab);
    });
  });

  container.querySelectorAll(".search-album-card").forEach((card) => {
    card.addEventListener("click", (ev) => {
      if (ev.target.closest(".search-alb-quick-play")) return;
      const alb = state.remoteAlbums[Number(card.dataset.sAlbIdx)];
      if (alb) actions.openAlbum(alb);
    });
    card.addEventListener("keydown", (ev) => {
      if (ev.target !== card) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        const alb = state.remoteAlbums[Number(card.dataset.sAlbIdx)];
        if (alb) actions.openAlbum(alb);
      }
    });
  });

  container.querySelectorAll(".search-alb-quick-play").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const alb = state.remoteAlbums[Number(btn.dataset.sAlbIdx)];
      if (alb) actions.playAlbum(alb);
    });
  });

  container.querySelectorAll(".search-pl-card").forEach((card) => {
    card.addEventListener("click", () => {
      const pl = state.remotePlaylists[Number(card.dataset.sPlIdx)];
      if (pl) actions.playExplorePlaylist(pl);
    });
  });

  container.querySelector("#remote-retry-btn")?.addEventListener("click", () => {
    actions.searchRemote(state.remoteQuery);
  });

  if (topArtist && topArtist.name) {
    const openProfile = () => actions.openArtistProfile({
      name: topArtist.name,
      browseId: topArtist.browseId || "",
      thumbnailUrl: topArtist.thumbnailUrl || "",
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
      const targetKey = String(topArtist.name || "").trim().toLowerCase();
      const seenCore = new Set();
      const byArtist = state.remoteResults.filter((t) => {
        const art = String(t?.artist || "").toLowerCase();
        if (!targetKey || !art.includes(targetKey)) return false;
        const core = normalizeTrackCoreTitle(t.title);
        if (!core || seenCore.has(core)) return false;
        seenCore.add(core);
        return true;
      });
      if (byArtist.length >= 2) {
        actions.playList(byArtist, 0, topArtist.name);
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
      const track = state.remoteResults[idx];
      if (track) actions.playSearchTrack(track, state.remoteQuery);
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
