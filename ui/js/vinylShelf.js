import { bindRemoteImages, buildThumbUrl, getTrackKey, isTrackFavorite } from "./state.js";

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function getPlaylistCover(pl, tracks) {
  if (pl?.coverImage) {
    return pl.coverImage.startsWith("data:") ? pl.coverImage : buildThumbUrl(pl.coverImage);
  }
  const firstRemote = (tracks || []).find((t) => t?.thumbnailUrl);
  return firstRemote?.thumbnailUrl ? buildThumbUrl(firstRemote.thumbnailUrl) : "";
}

function renderCoverMarkup(url, alt = "", fallbackClass = "cs-pl-fallback-icon") {
  if (!url) {
    return `<svg class="${fallbackClass}" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>`;
  }
  if (url.startsWith("data:")) {
    return `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" draggable="false" />`;
  }
  return `<img data-remote-img="1" data-src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" draggable="false" />`;
}

/**
 * Isolated Classic-Shelf Playlists Prototype (walnut shelf + brass LED indicators
 * + single-scroll tracks console).
 * - Zero floating title tooltips anywhere.
 * - Zero row-overlapping rotate() hover effects (pure GPU translate3d + opacity).
 * - Zero double scroll (single scroll region inside .cs-pl-tracks-scroll).
 * - Preserves 100% of Aether's real playlist actions.
 */
export function renderClassicPlaylistsPrototype(container, config) {
  if (!container) return;
  const {
    playlists = [],
    activePlaylistId = null,
    resolveTracks,
    currentTrackKey = "",
    actions,
    formatDuration = () => "0:00",
  } = config || {};

  const list = Array.isArray(playlists) ? playlists : [];
  const activePl = list.find((p) => p.id === activePlaylistId) || list[0] || null;
  const resolvedTracks = activePl && typeof resolveTracks === "function" ? resolveTracks(activePl) : [];
  const totalSavedTracks = list.reduce((sum, pl) => {
    const c = Array.isArray(pl.items) && pl.items.length > 0 ? pl.items.length : (pl.trackIds?.length || 0);
    return sum + c;
  }, 0);

  if (list.length === 0) {
    container.innerHTML = `
      <div class="cs-pl-stage">
        <div class="cs-pl-topbar">
          <div class="cs-pl-heading-group">
            <span class="cs-pl-plaque">TUS PLAYLISTS</span>
            <span class="cs-pl-summary">0 playlists</span>
          </div>
          <div class="cs-pl-toolbar-actions">
            <button id="cs-pl-new-btn" class="btn btn-primary btn-sm" type="button">+ Nueva playlist</button>
          </div>
        </div>
        <div class="cs-pl-cabinet is-empty">
          <div class="cs-pl-cabinet-head">
            <span class="cs-pl-brass-tag">
              <span class="cs-pl-rivet" aria-hidden="true"></span>
              ESTANTERÍA DE PLAYLISTS
              <span class="cs-pl-rivet" aria-hidden="true"></span>
            </span>
          </div>
          <div class="cs-pl-empty-bay">
            <p class="cs-pl-empty-title">Aún no has creado playlists</p>
            <p class="cs-pl-empty-desc">Combina canciones locales y temas remotos en tu estantería personal.</p>
            <button id="cs-pl-empty-create" class="btn btn-primary btn-sm" type="button">Crear primera playlist</button>
          </div>
          <div class="cs-pl-ledge" aria-hidden="true"></div>
        </div>
      </div>
    `;
    container.querySelector("#cs-pl-new-btn")?.addEventListener("click", () => actions?.openCreatePlaylistModal?.());
    container.querySelector("#cs-pl-empty-create")?.addEventListener("click", () => actions?.openCreatePlaylistModal?.());
    return;
  }

  const shelfItemsHtml = list
    .map((pl) => {
      const plTracks = typeof resolveTracks === "function" ? resolveTracks(pl) : [];
      const count = Array.isArray(pl.items) && pl.items.length > 0 ? pl.items.length : (pl.trackIds?.length || 0);
      const isActive = Boolean(activePl && pl.id === activePl.id);
      const coverUrl = getPlaylistCover(pl, plTracks);
      const isRemote = Boolean(coverUrl && !coverUrl.startsWith("data:"));

      return `
        <button
          class="cs-pl-sleeve${isActive ? " is-active" : ""}"
          type="button"
          data-pl-id="${escapeHtml(pl.id)}"
          aria-pressed="${isActive ? "true" : "false"}"
        >
          <span class="cs-pl-cover-box${isRemote ? " remote-img-box is-skeleton" : ""}">
            ${renderCoverMarkup(coverUrl, pl.name)}
          </span>
          <span class="cs-pl-nameplate">
            <span class="cs-pl-led${isActive ? " is-on" : ""}" aria-hidden="true"></span>
            <span class="cs-pl-sleeve-meta">
              <span class="cs-pl-sleeve-name">${escapeHtml(pl.name)}</span>
              <span class="cs-pl-sleeve-count">${count} ${count === 1 ? "pista" : "pistas"}</span>
            </span>
          </span>
        </button>
      `;
    })
    .join("");

  const activeCoverUrl = getPlaylistCover(activePl, resolvedTracks);
  const activeCoverIsRemote = Boolean(activeCoverUrl && !activeCoverUrl.startsWith("data:"));

  const tracksHtml =
    resolvedTracks.length === 0
      ? `
        <div class="cs-pl-tracks-empty">
          <p class="cs-pl-empty-title">Playlist vacía</p>
          <p class="cs-pl-empty-desc">Añade pistas locales o remotas usando <strong>+ Playlist</strong>.</p>
          <button id="cs-pl-go-lib" class="btn btn-primary btn-sm" type="button">Ir a Biblioteca</button>
        </div>
      `
      : resolvedTracks
          .map((track, idx) => {
            const tKey = getTrackKey(track);
            const isPlaying = Boolean(currentTrackKey && tKey === currentTrackKey);
            const liked = isTrackFavorite(track);
            const title = track.title || track.fileName || "Sin título";
            const artist = track.artist || "Artista desconocido";
            const thumb = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
            const isRemoteThumb = Boolean(thumb && !thumb.startsWith("data:"));

            return `
              <div class="cs-pl-track-row${isPlaying ? " is-playing" : ""}" data-track-idx="${idx}" role="button" tabindex="0">
                <span class="cs-pl-track-idx-col">
                  ${
                    isPlaying
                      ? `<span class="cs-pl-track-led is-on" aria-hidden="true"></span>`
                      : `<span class="cs-pl-track-num">${idx + 1}</span>`
                  }
                </span>
                <span class="cs-pl-track-thumb${isRemoteThumb ? " remote-img-box is-skeleton" : ""}">
                  ${renderCoverMarkup(thumb, "", "cs-pl-thumb-svg")}
                </span>
                <span class="cs-pl-track-meta">
                  <span class="cs-pl-track-title">${escapeHtml(title)}</span>
                  <span class="cs-pl-track-artist">${escapeHtml(artist)}</span>
                </span>
                <span class="cs-pl-track-dur">${escapeHtml(formatDuration(track))}</span>
                <span class="cs-pl-track-actions">
                  <button
                    class="cs-pl-icon-btn cs-pl-like-btn${liked ? " is-liked" : ""}"
                    type="button"
                    data-like-idx="${idx}"
                    aria-label="${liked ? "Quitar de Favoritos" : "Guardar en Favoritos"}"
                    aria-pressed="${liked ? "true" : "false"}"
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                    </svg>
                  </button>
                  <button class="cs-pl-text-btn cs-pl-queue-btn" type="button" data-queue-idx="${idx}">+ Cola</button>
                  <button class="cs-pl-text-btn cs-pl-remove-btn" type="button" data-remove-idx="${idx}">Quitar</button>
                </span>
              </div>
            `;
          })
          .join("");

  container.innerHTML = `
    <div class="cs-pl-stage">
      <div class="cs-pl-topbar">
        <div class="cs-pl-heading-group">
          <span class="cs-pl-plaque">TUS PLAYLISTS</span>
          <span class="cs-pl-summary">${list.length} ${list.length === 1 ? "playlist" : "playlists"} · ${totalSavedTracks} ${totalSavedTracks === 1 ? "pista" : "pistas"}</span>
        </div>
        <div class="cs-pl-toolbar-actions">
          <button id="cs-pl-new-btn" class="btn btn-secondary btn-sm" type="button">+ Nueva playlist</button>
          <button id="cs-pl-play-all" class="btn btn-primary btn-sm" type="button" ${resolvedTracks.length === 0 ? "disabled" : ""}>Reproducir</button>
          <button id="cs-pl-settings-btn" class="btn btn-secondary btn-sm" type="button">Ajustes</button>
          <button id="cs-pl-delete-btn" class="btn btn-danger btn-sm" type="button">Eliminar</button>
        </div>
      </div>

      <section class="cs-pl-cabinet" aria-label="Estantería de playlists">
        <div class="cs-pl-cabinet-head">
          <span class="cs-pl-brass-tag">
            <span class="cs-pl-rivet" aria-hidden="true"></span>
            ESTANTERÍA DE PLAYLISTS
            <span class="cs-pl-rivet" aria-hidden="true"></span>
          </span>
        </div>
        <div class="cs-pl-shelf-row" role="tablist" aria-label="Playlists guardadas">
          ${shelfItemsHtml}
        </div>
        <div class="cs-pl-ledge" aria-hidden="true"></div>
      </section>

      <section class="cs-pl-tracks-panel" aria-label="Pistas de la playlist activa">
        <div class="cs-pl-panel-head">
          <span class="cs-pl-panel-cover${activeCoverIsRemote ? " remote-img-box is-skeleton" : ""}">
            ${renderCoverMarkup(activeCoverUrl, activePl.name, "cs-pl-thumb-svg")}
          </span>
          <div class="cs-pl-panel-meta">
            <h2 class="cs-pl-panel-title">${escapeHtml(activePl.name)}</h2>
            <p class="cs-pl-panel-sub">${escapeHtml(activePl.description || "Playlist personal")} · ${resolvedTracks.length} ${resolvedTracks.length === 1 ? "pista" : "pistas"}</p>
          </div>
          <span class="cs-pl-panel-status">
            <span class="cs-pl-led is-on" aria-hidden="true"></span>
            <span>Activa</span>
          </span>
        </div>
        <div class="cs-pl-tracks-scroll">
          ${tracksHtml}
        </div>
      </section>
    </div>
  `;

  // Shelf playlist selection + keyboard navigation
  const sleeves = Array.from(container.querySelectorAll(".cs-pl-sleeve"));
  sleeves.forEach((btn, idx) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.plId;
      if (id) actions?.openPlaylist?.(id);
    });
    btn.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowRight") {
        ev.preventDefault();
        sleeves[Math.min(sleeves.length - 1, idx + 1)]?.focus();
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        sleeves[Math.max(0, idx - 1)]?.focus();
      } else if (ev.key === "Home") {
        ev.preventDefault();
        sleeves[0]?.focus();
      } else if (ev.key === "End") {
        ev.preventDefault();
        sleeves[sleeves.length - 1]?.focus();
      }
    });
  });

  // Topbar actions
  container.querySelector("#cs-pl-new-btn")?.addEventListener("click", () => actions?.openCreatePlaylistModal?.());
  container.querySelector("#cs-pl-play-all")?.addEventListener("click", () => {
    if (activePl && resolvedTracks.length > 0) {
      actions?.playPlaylist?.(activePl, resolvedTracks, 0);
      actions?.navigate?.("now-playing");
    }
  });
  container.querySelector("#cs-pl-settings-btn")?.addEventListener("click", () => {
    if (activePl) actions?.openPlaylistSettingsModal?.(activePl);
  });
  container.querySelector("#cs-pl-delete-btn")?.addEventListener("click", () => {
    if (activePl) actions?.deletePlaylist?.(activePl);
  });
  container.querySelector("#cs-pl-go-lib")?.addEventListener("click", () => actions?.navigate?.("library"));

  // Track row interactions (direct single click plays immediately)
  container.querySelectorAll(".cs-pl-track-row").forEach((row) => {
    const idx = Number(row.dataset.trackIdx);
    const playNow = () => {
      if (!activePl || !resolvedTracks[idx]) return;
      actions?.playPlaylist?.(activePl, resolvedTracks, idx);
      actions?.navigate?.("now-playing");
    };
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      playNow();
    });
    row.addEventListener("keydown", (ev) => {
      if (ev.target !== row) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        playNow();
      }
    });
  });

  container.querySelectorAll(".cs-pl-like-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const idx = Number(btn.dataset.likeIdx);
      const track = resolvedTracks[idx];
      if (!track) return;
      actions?.toggleFavorite?.(track);
      const liked = isTrackFavorite(track);
      btn.classList.toggle("is-liked", liked);
      btn.setAttribute("aria-pressed", liked ? "true" : "false");
      btn.setAttribute("aria-label", liked ? "Quitar de Favoritos" : "Guardar en Favoritos");
      const svg = btn.querySelector("svg");
      if (svg) svg.setAttribute("fill", liked ? "currentColor" : "none");
    });
  });

  container.querySelectorAll(".cs-pl-queue-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = resolvedTracks[Number(btn.dataset.queueIdx)];
      if (track) actions?.enqueue?.(track);
    });
  });

  container.querySelectorAll(".cs-pl-remove-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (activePl) actions?.removeTrackFromPlaylist?.(activePl, Number(btn.dataset.removeIdx));
    });
  });

  bindRemoteImages(container);
}

/**
 * Compatibility wrapper preserving the previous export signature without title tooltips.
 */
export function mountVinylShelf(container, config) {
  if (!container) return;
  const tracks = Array.isArray(config?.tracks) ? config.tracks : [];
  const pseudoPlaylist = {
    id: config?.shelfId || "shelf",
    name: config?.plaqueLabel || "PLAYLIST",
    description: "",
    items: tracks,
  };
  renderClassicPlaylistsPrototype(container, {
    playlists: tracks.length ? [pseudoPlaylist] : [],
    activePlaylistId: pseudoPlaylist.id,
    resolveTracks: () => tracks,
    currentTrackKey: config?.currentTrackKey || "",
    actions: config?.actions,
    formatDuration: config?.formatDuration,
  });
}
