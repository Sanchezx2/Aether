import { buildThumbUrl, formatTime, getCurrentTrack, resolvePlaylistTracks, state } from "../state.js";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderPlaylistsView(container, actions) {
  if (state.activeView === "playlist-detail" && state.activePlaylistId) {
    const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
    if (!pl) {
      actions.navigate("playlists");
      return;
    }

    const resolvedTracks = resolvePlaylistTracks(pl);
    const current = getCurrentTrack();

    const hero = `
      <div class="view-hero">
        <div>
          <h1>${escapeHtml(pl.name)}</h1>
          <p>${escapeHtml(pl.description || "Playlist híbrida guardada en JSON")} · ${resolvedTracks.length} pistas</p>
        </div>
        <div class="hero-actions">
          <button id="pl-play-all" class="btn btn-primary" ${resolvedTracks.length === 0 ? "disabled" : ""}>Reproducir</button>
          <button id="pl-rename" class="btn btn-secondary">Renombrar</button>
          <button id="pl-delete" class="btn btn-danger">Eliminar</button>
        </div>
      </div>
    `;

    if (resolvedTracks.length === 0) {
      container.innerHTML = hero + `
        <div class="empty-state">
          <h2>Playlist vacía</h2>
          <p>Añade pistas locales o remotas usando el botón <strong>+ Playlist</strong>.</p>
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
                  ${thumb ? `<img class="track-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" />` : `<div class="track-thumb">${idx + 1}</div>`}
                  <div class="track-primary">
                    <span class="track-name">${escapeHtml(track.title)}</span>
                    <span class="track-sub">${escapeHtml(track.artist)}</span>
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
        actions.playList(resolvedTracks, 0, pl.name);
      });
      container.querySelectorAll(".track-row").forEach((row) => {
        row.addEventListener("click", (ev) => {
          if (ev.target.closest("button")) return;
          actions.playList(resolvedTracks, Number(row.dataset.idx), pl.name);
        });
      });
      container.querySelectorAll(".btn-remove-from-pl").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          actions.removeTrackFromPlaylist(pl, Number(btn.dataset.idx));
        });
      });
    }

    container.querySelector("#pl-rename")?.addEventListener("click", () => actions.openRenamePlaylistModal(pl));
    container.querySelector("#pl-delete")?.addEventListener("click", () => actions.deletePlaylist(pl));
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
    container.innerHTML = hero + `
      <div class="empty-state">
        <h2>Aún no has creado playlists</h2>
        <p>Combina tus canciones locales y temas remotos en listas personalizadas guardadas localmente.</p>
        <button id="pl-empty-new" class="btn btn-primary">Crear primera playlist</button>
      </div>
    `;
    container.querySelector("#pl-new-btn")?.addEventListener("click", () => actions.openCreatePlaylistModal());
    container.querySelector("#pl-empty-new")?.addEventListener("click", () => actions.openCreatePlaylistModal());
    return;
  }

  const cards = state.playlists
    .map((pl) => {
      const count = Array.isArray(pl.items) && pl.items.length > 0 ? pl.items.length : (pl.trackIds?.length || 0);
      return `
        <article class="playlist-card" data-pl-id="${escapeHtml(pl.id)}">
          <div class="playlist-cover">
            <svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
          </div>
          <h3>${escapeHtml(pl.name)}</h3>
          <p>${count} pistas · ${escapeHtml(pl.description || "Playlist híbrida")}</p>
          <div class="hero-actions">
            <button class="btn btn-secondary btn-sm btn-open-pl" data-pl-id="${escapeHtml(pl.id)}">Abrir</button>
            <button class="btn btn-ghost btn-sm btn-del-pl" data-pl-id="${escapeHtml(pl.id)}">Eliminar</button>
          </div>
        </article>
      `;
    })
    .join("");

  container.innerHTML = hero + `<div class="playlists-grid">${cards}</div>`;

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
