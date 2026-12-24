import { bindRemoteImages, buildThumbUrl, formatTime, getCurrentTrack, getTrackKey, isClassicShelfTheme, resolvePlaylistTracks, state } from "../state.js";
import { renderClassicPlaylistsPrototype } from "../vinylShelf.js";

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

    const hero = `
      <div class="view-hero">
        <div class="pl-hero-left">
          <div class="pl-hero-cover ${heroBoxClass}">
            ${renderCoverImgHtml(heroCoverUrl, pl.name)}
          </div>
          <div>
            <h1>${escapeHtml(pl.name)}</h1>
            <p>${escapeHtml(pl.description || "Playlist personal")} · ${resolvedTracks.length} ${resolvedTracks.length === 1 ? "pista" : "pistas"}</p>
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
                  ${
                    thumb
                      ? `<div class="track-thumb remote-img-box is-skeleton"><img data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="" /></div>`
                      : `<div class="track-thumb">${idx + 1}</div>`
                  }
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
          <p>${count} ${count === 1 ? "pista" : "pistas"} · ${escapeHtml(pl.description || "Playlist personal")}</p>
          <div class="hero-actions">
            <button class="btn btn-secondary btn-sm btn-open-pl" data-pl-id="${escapeHtml(pl.id)}">Abrir</button>
            <button class="btn btn-ghost btn-sm btn-del-pl" data-pl-id="${escapeHtml(pl.id)}">Eliminar</button>
          </div>
        </article>
      `;
    })
    .join("");

  container.innerHTML = hero + `<div class="playlists-grid">${cards}</div>`;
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
