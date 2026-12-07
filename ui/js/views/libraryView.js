import { formatTime, getCurrentTrack, getFilteredTracks, isTrackFavorite, state } from "../state.js";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderLibraryView(container, actions) {
  const filtered = getFilteredTracks(state.tracks);
  const current = getCurrentTrack();
  const folder = state.appInfo?.config?.musicFolder || "Sin carpeta configurada";

  const hero = `
    <div class="view-hero">
      <div>
        <h1>Biblioteca local</h1>
        <p>${filtered.length} de ${state.tracks.length} pistas disponibles sin conexión · ${escapeHtml(folder)}</p>
      </div>
      <div class="hero-actions">
        <label class="switch-label">
          <span>Iniciar con Windows</span>
          <button
            id="lib-startup-toggle"
            class="switch-btn"
            role="switch"
            aria-checked="${state.launchAtStartup ? "true" : "false"}"
          ></button>
        </label>
        <button id="lib-play-all" class="btn btn-primary" ${filtered.length === 0 ? "disabled" : ""}>
          Reproducir todo
        </button>
        <button id="lib-pick-folder" class="btn btn-secondary">Cambiar carpeta</button>
        <button id="lib-rescan" class="btn btn-ghost">Actualizar</button>
      </div>
    </div>
  `;

  if (state.tracks.length === 0) {
    container.innerHTML = hero + `
      <div class="empty-state">
        <h2>Tu biblioteca local está vacía</h2>
        <p>Elige una carpeta con archivos <code>.mp3</code>, <code>.m4a</code>, <code>.flac</code> o <code>.ogg</code> para escanearlos al instante sin conexión.</p>
        <button id="lib-empty-pick" class="btn btn-primary">Seleccionar carpeta de música</button>
      </div>
    `;
    container.querySelector("#lib-startup-toggle")?.addEventListener("click", actions.toggleLaunchAtStartup);
    container.querySelector("#lib-pick-folder")?.addEventListener("click", actions.pickFolder);
    container.querySelector("#lib-rescan")?.addEventListener("click", actions.rescanLibrary);
    container.querySelector("#lib-empty-pick")?.addEventListener("click", actions.pickFolder);
    return;
  }

  if (filtered.length === 0) {
    container.innerHTML = hero + `
      <div class="empty-state">
        <h2>Sin resultados locales para "${escapeHtml(state.filterQuery)}"</h2>
        <p>Pulsa Enter en el buscador superior para buscar en YouTube Music o cambia el filtro.</p>
      </div>
    `;
    container.querySelector("#lib-startup-toggle")?.addEventListener("click", actions.toggleLaunchAtStartup);
    container.querySelector("#lib-pick-folder")?.addEventListener("click", actions.pickFolder);
    container.querySelector("#lib-rescan")?.addEventListener("click", actions.rescanLibrary);
    return;
  }

  const rows = filtered
    .map((track, idx) => {
      const isPlaying = current && !current.isRemote && current.id === track.id;
      return `
        <tr class="track-row ${isPlaying ? "playing" : ""}" data-track-id="${escapeHtml(track.id)}" data-idx="${idx}">
          <td>${isPlaying ? "&#9654;" : idx + 1}</td>
          <td>
            <div class="track-primary">
              <span class="track-name">${escapeHtml(track.title)}</span>
              <span class="track-sub">${escapeHtml(track.artist)}</span>
            </div>
          </td>
          <td>${escapeHtml(track.album)}</td>
          <td><span class="format-badge">${escapeHtml(track.format)}</span></td>
          <td>${formatTime(track.durationSec)}</td>
          <td>
            <div class="row-actions">
              <button class="btn-track-like btn-lib-like${isTrackFavorite(track) ? " liked" : ""}" data-track-id="${escapeHtml(track.id)}" aria-label="Me gusta" aria-pressed="${isTrackFavorite(track) ? "true" : "false"}">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="${isTrackFavorite(track) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
              </button>
              <button class="btn btn-ghost btn-sm btn-enqueue" data-track-id="${escapeHtml(track.id)}">+ Cola</button>
              <button class="btn btn-ghost btn-sm btn-add-pl" data-track-id="${escapeHtml(track.id)}">+ Playlist</button>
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
          <th>Formato</th>
          <th>Duración</th>
          <th></th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;

  container.querySelector("#lib-startup-toggle")?.addEventListener("click", actions.toggleLaunchAtStartup);
  container.querySelector("#lib-play-all")?.addEventListener("click", () => {
    actions.playList(filtered, 0, "Biblioteca local");
  });
  container.querySelector("#lib-pick-folder")?.addEventListener("click", actions.pickFolder);
  container.querySelector("#lib-rescan")?.addEventListener("click", actions.rescanLibrary);

  container.querySelectorAll(".track-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      const idx = Number(row.dataset.idx);
      actions.playList(filtered, idx, "Biblioteca local");
    });
  });

  container.querySelectorAll(".btn-lib-like").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.tracksById.get(btn.dataset.trackId);
      if (track) actions.toggleFavorite(track);
    });
  });

  container.querySelectorAll(".btn-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.tracksById.get(btn.dataset.trackId);
      if (track) actions.enqueue(track);
    });
  });

  container.querySelectorAll(".btn-add-pl").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.tracksById.get(btn.dataset.trackId);
      if (track) actions.openAddToPlaylistModal(track);
    });
  });
}
