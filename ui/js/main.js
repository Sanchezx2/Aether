import { bridge } from "./bridge.js";
import { player } from "./player.js";
import {
  DEFAULT_RECOMMENDATIONS,
  buildThumbUrl,
  extractPrimaryArtist,
  getCurrentTrack,
  getRecommendedArtists,
  getTrackKey,
  notify,
  serializeTrackItem,
  setPlaylists,
  setTracks,
  state,
  subscribe,
} from "./state.js";
import { renderArtistView } from "./views/artistView.js";
import { renderLibraryView } from "./views/libraryView.js";
import { renderNowPlayingView } from "./views/nowPlayingView.js";
import { renderPlaylistsView } from "./views/playlistsView.js";
import { renderRemoteView } from "./views/remoteView.js";

function showToast(message) {
  const container = document.getElementById("toast-container");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3800);
}

function openModal(title, bodyHtml, onMount) {
  const backdrop = document.getElementById("modal-backdrop");
  document.getElementById("modal-title").textContent = title;
  const body = document.getElementById("modal-body");
  body.innerHTML = bodyHtml;
  backdrop.classList.remove("hidden");
  onMount?.(body, closeModal);
}

function closeModal() {
  document.getElementById("modal-backdrop").classList.add("hidden");
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const activePollTimers = new Map();
let liveSearchTimer = null;
let liveSearchAbort = null;
let liveSearchSeq = 0;
let manualUpdatePending = false;
let updaterFallbackTimer = null;
let searchHistoryTimer = null;
let artistFetchInFlight = "";
let recsFetchInFlight = false;

function isEditableElement(el) {
  if (!el || typeof el !== "object") return false;
  if (el.isContentEditable) return true;
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el.type || "text").toLowerCase();
    const nonTextTypes = new Set([
      "range",
      "button",
      "submit",
      "reset",
      "checkbox",
      "radio",
      "color",
      "file",
    ]);
    return !nonTextTypes.has(type);
  }
  return false;
}

function stopUpdaterFallbackPoll() {
  if (updaterFallbackTimer) {
    clearInterval(updaterFallbackTimer);
    updaterFallbackTimer = null;
  }
}

function handleUpdaterState(upd) {
  if (!upd || typeof upd !== "object") return;
  state.updater = upd;
  const st = upd.status;
  const isTerminal = st && st !== "pending" && st !== "running";
  if (isTerminal) {
    stopUpdaterFallbackPoll();
    if (manualUpdatePending) {
      manualUpdatePending = false;
      showToast(upd.message || "Comprobación de yt-dlp finalizada");
    }
  }
  renderControlsAndStatus();
  if (state.activeView === "remote") {
    renderActiveView();
  }
}

function startUpdaterFallbackPoll() {
  stopUpdaterFallbackPoll();
  let ticks = 0;
  updaterFallbackTimer = setInterval(async () => {
    ticks += 1;
    if (ticks > 25) {
      stopUpdaterFallbackPoll();
      if (state.updater?.status === "running" || state.updater?.status === "pending") {
        handleUpdaterState({
          status: "timeout",
          message: "Comprobación de yt-dlp abortada por tiempo límite; modo local listo.",
        });
      }
      return;
    }
    try {
      const res = await bridge.request("engine.status");
      if (res?.updater) {
        handleUpdaterState(res.updater);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, 800);
}

function setSearchSpinner(active) {
  document.getElementById("search-spinner")?.classList.toggle("hidden", !active);
}

function recordArtistInteraction(rawName) {
  const artist = extractPrimaryArtist(rawName);
  if (!artist) return;

  const lower = artist.toLowerCase();
  const prev = Array.isArray(state.recentArtists) ? state.recentArtists : [];
  if (prev[0] && prev[0].toLowerCase() === lower) {
    return;
  }

  const next = [artist, ...prev.filter((item) => String(item).toLowerCase() !== lower)].slice(0, 12);
  state.recentArtists = next;
  bridge.request("config.update", { recentArtists: next }).catch(() => {});
  actions.loadHomeArtists();
}

function pollDownloadJob(videoId, jobId, trackTitle) {
  if (activePollTimers.has(jobId)) {
    clearInterval(activePollTimers.get(jobId));
  }
  const timer = setInterval(async () => {
    try {
      const res = await bridge.request("remote.downloadStatus", { jobId });
      const job = res?.job;
      if (!job) return;
      state.downloads.set(videoId, job);

      if (job.status === "completed") {
        clearInterval(timer);
        activePollTimers.delete(jobId);
        state.savedVideoIds.add(videoId);
        try {
          const lib = await bridge.request("library.scan");
          setTracks(lib?.tracks || [], lib?.folder);
        } catch {
          // Ignore refresh error; file was saved on disk.
        }
        showToast(`Guardada en biblioteca: ${trackTitle}`);
        notify("downloads");
      } else if (job.status === "error") {
        clearInterval(timer);
        activePollTimers.delete(jobId);
        showToast(`Error al descargar "${trackTitle}": ${job.error || "desconocido"}`);
        notify("downloads");
      } else {
        notify("downloads");
      }
    } catch {
      clearInterval(timer);
      activePollTimers.delete(jobId);
    }
  }, 700);
  activePollTimers.set(jobId, timer);
}

function hideSuggestions() {
  state.suggestionsOpen = false;
  document.getElementById("search-suggestions")?.classList.add("hidden");
}

function renderSuggestionsDropdown() {
  const dropdown = document.getElementById("search-suggestions");
  if (!dropdown) return;

  const query = state.filterQuery.trim();
  if (!state.suggestionsOpen || query.length < 2 || state.activeView === "remote") {
    dropdown.classList.add("hidden");
    dropdown.innerHTML = "";
    return;
  }

  const localMatches = state.tracks
    .filter(
      (t) =>
        (t.title || "").toLowerCase().includes(query.toLowerCase()) ||
        (t.artist || "").toLowerCase().includes(query.toLowerCase())
    )
    .slice(0, 3);

  const suggestions = state.searchSuggestions || [];
  const songs = state.searchSongPreviews || [];

  let html = "";

  if (suggestions.length > 0) {
    html += `<div class="sug-section-label">Sugerencias</div>`;
    html += suggestions
      .map(
        (text) => `
        <button class="sug-text-item" data-sug-query="${escapeHtml(text)}">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span>${escapeHtml(text)}</span>
        </button>
      `
      )
      .join("");
  }

  if (songs.length > 0) {
    html += `<div class="sug-section-label">Canciones en streaming</div>`;
    html += songs
      .map((t, idx) => {
        const thumb = t.thumbnailUrl ? buildThumbUrl(t.thumbnailUrl) : "";
        return `
          <button class="sug-song-item" data-sug-remote-idx="${idx}">
            ${thumb ? `<img class="track-thumb" src="${escapeHtml(thumb)}" alt="" />` : `<div class="track-thumb">&#9835;</div>`}
            <div class="sug-song-meta">
              <div class="sug-song-title">${escapeHtml(t.title)}</div>
              <div class="sug-song-sub">${escapeHtml(t.artist)} · ${escapeHtml(t.album || "YouTube Music")}</div>
            </div>
            <span class="format-badge">STREAM</span>
          </button>
        `;
      })
      .join("");
  }

  if (localMatches.length > 0) {
    html += `<div class="sug-section-label">En tu biblioteca local</div>`;
    html += localMatches
      .map(
        (t) => `
        <button class="sug-song-item" data-sug-local-id="${escapeHtml(t.id)}">
          <div class="track-thumb">&#9835;</div>
          <div class="sug-song-meta">
            <div class="sug-song-title">${escapeHtml(t.title)}</div>
            <div class="sug-song-sub">${escapeHtml(t.artist)} · ${escapeHtml(t.album || "")}</div>
          </div>
          <span class="format-badge">${escapeHtml(t.format || "LOCAL")}</span>
        </button>
      `
      )
      .join("");
  }

  if (!html) {
    html = `<div class="sug-section-label">${state.suggestionsLoading ? "Buscando sugerencias..." : `Pulsa Enter para explorar "${escapeHtml(query)}"`}</div>`;
  }

  dropdown.innerHTML = html;
  dropdown.classList.remove("hidden");

  dropdown.querySelectorAll("[data-sug-query]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = btn.dataset.sugQuery;
      const input = document.getElementById("global-search-input");
      if (input) input.value = q;
      state.filterQuery = q;
      hideSuggestions();
      actions.navigate("remote");
      actions.searchRemote(q);
    });
  });

  dropdown.querySelectorAll("[data-sug-remote-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.sugRemoteIdx);
      const track = songs[idx];
      hideSuggestions();
      if (track) {
        actions.playList(songs, idx, `Búsqueda: ${query}`);
        actions.navigate("now-playing");
      }
    });
  });

  dropdown.querySelectorAll("[data-sug-local-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = state.tracksById.get(btn.dataset.sugLocalId);
      hideSuggestions();
      if (t) {
        actions.playList([t], 0, "Biblioteca local");
        actions.navigate("now-playing");
      }
    });
  });
}

function getPlaylistItemsPayload(nextTracks) {
  const items = nextTracks.map(serializeTrackItem).filter(Boolean);
  const trackIds = items.map((i) => i.id);
  return { trackIds, items };
}

const actions = {
  navigate(view, playlistId = null, pushHistory = true, extra = null) {
    const entrySame =
      state.activeView === view &&
      state.activePlaylistId === playlistId &&
      (view !== "artist" || state.artistProfileKey === (extra?.artistKey || ""));
    if (pushHistory && !entrySame) {
      state.navHistory = state.navHistory.slice(0, state.navHistoryIndex + 1);
      state.navHistory.push({
        view,
        playlistId,
        artistKey: extra?.artistKey || "",
        artistInfo: extra?.artistInfo || null,
      });
      state.navHistoryIndex = state.navHistory.length - 1;
    }
    state.activeView = view;
    state.activePlaylistId = playlistId;
    notify("nav");
  },
  goBack() {
    if (state.navHistoryIndex <= 0) return;
    state.navHistoryIndex -= 1;
    const entry = state.navHistory[state.navHistoryIndex];
    if (entry.view === "artist" && entry.artistInfo) {
      actions.openArtistProfile(entry.artistInfo, false, false);
      return;
    }
    actions.navigate(entry.view, entry.playlistId, false);
  },
  goForward() {
    if (state.navHistoryIndex >= state.navHistory.length - 1) return;
    state.navHistoryIndex += 1;
    const entry = state.navHistory[state.navHistoryIndex];
    if (entry.view === "artist" && entry.artistInfo) {
      actions.openArtistProfile(entry.artistInfo, false, false);
      return;
    }
    actions.navigate(entry.view, entry.playlistId, false);
  },
  openPlaylist(playlistId) {
    actions.navigate("playlist-detail", playlistId);
  },
  playList(tracks, startIndex = 0, contextTitle = "Cola de reproducción") {
    player.playTrackList(tracks, startIndex, contextTitle);
  },
  enqueue(track) {
    player.enqueueTrack(track);
  },
  playQueueIndex(idx) {
    player.playQueueIndex(idx);
  },
  removeFromQueue(idx) {
    player.removeFromQueue(idx);
  },
  seekSeconds(sec) {
    player.seekSeconds(sec);
  },
  setNowPlayingTab(tab) {
    state.nowPlayingTab = tab;
    notify("np-tab");
    if (tab === "lyrics") {
      actions.loadLyricsForCurrent();
    } else if (tab === "similar") {
      actions.loadRelatedForCurrent();
    }
  },
  toggleAutoplay() {
    state.autoplay = !state.autoplay;
    bridge.request("config.update", { autoplay: state.autoplay }).catch(() => {});
    notify("controls");
  },
  async loadLyricsForCurrent(force = false) {
    const track = getCurrentTrack();
    if (!track) return;
    const key = getTrackKey(track);
    if (!force && state.lyricsByKey.has(key)) return;

    state.lyricsLoading = true;
    notify("lyrics");
    try {
      const res = await bridge.request("remote.lyrics", {
        videoId: track.isRemote ? track.videoId : "",
        title: track.title || "",
        artist: track.artist || "",
      });
      state.lyricsByKey.set(key, res || { available: false, message: "Letra no disponible." });
    } catch (err) {
      state.lyricsByKey.set(key, {
        available: false,
        message: err.message || "No se pudo consultar la letra.",
      });
    } finally {
      state.lyricsLoading = false;
      notify("lyrics");
    }
  },
  async loadRelatedForCurrent(force = false) {
    const track = getCurrentTrack();
    if (!track) return;
    const key = getTrackKey(track);
    if (!force && state.relatedByKey.has(key)) return;

    state.relatedLoading = true;
    notify("related");
    try {
      const res = await bridge.request("remote.related", {
        videoId: track.isRemote ? track.videoId : "",
        title: track.title || "",
        artist: track.artist || "",
        limit: 15,
      });
      state.relatedByKey.set(key, {
        tracks: Array.isArray(res?.tracks) ? res.tracks : [],
        message: "",
      });
    } catch (err) {
      state.relatedByKey.set(key, {
        tracks: [],
        message: err.message || "No se pudieron obtener temas similares.",
      });
    } finally {
      state.relatedLoading = false;
      notify("related");
    }
  },
  async handleAutoplayNext(finishedTrack) {
    if (!finishedTrack) return;
    const key = getTrackKey(finishedTrack);
    let rel = state.relatedByKey.get(key);
    if (!rel) {
      try {
        const res = await bridge.request("remote.related", {
          videoId: finishedTrack.isRemote ? finishedTrack.videoId : "",
          title: finishedTrack.title || "",
          artist: finishedTrack.artist || "",
          limit: 12,
        });
        rel = { tracks: Array.isArray(res?.tracks) ? res.tracks : [] };
        state.relatedByKey.set(key, rel);
      } catch {
        return;
      }
    }
    const existingIds = new Set(state.queue.map((t) => (t.isRemote ? t.videoId : t.id)));
    const fresh = (rel.tracks || []).filter((t) => !existingIds.has(t.videoId));
    if (fresh.length > 0) {
      player.appendTracksToQueue(fresh.slice(0, 8));
      player.next(false);
    }
  },
  async searchRemote(rawQuery, options = {}) {
    const query = String(rawQuery || "").trim();
    const { seq = null, signal = undefined } = options;

    state.remoteQuery = query;
    state.remoteError = "";
    if (!query) {
      state.remoteTopArtist = null;
      state.remoteResults = [];
      state.remoteLoading = false;
      setSearchSpinner(false);
      notify("remote");
      return;
    }

    state.remoteLoading = true;
    setSearchSpinner(true);
    notify("remote");

    try {
      const res = await bridge.request("remote.search", { query, limit: 20 }, { signal });
      if (seq !== null && seq !== liveSearchSeq) return;
      state.remoteResults = Array.isArray(res?.results) ? res.results : [];
      state.remoteProvider = res?.provider || "ytmusicapi";
      state.remoteResolvedQuery = res?.resolvedQuery || query;
      state.remoteTopArtist = res?.topArtist || null;
      state.remoteError = "";

      clearTimeout(searchHistoryTimer);
      if (state.remoteResults.length > 0 && query.length >= 3) {
        const snapshotQuery = query.toLowerCase();
        const snapshotResolved = (state.remoteResolvedQuery || "").toLowerCase();
        const topArtist = extractPrimaryArtist(state.remoteResults[0]?.artist);
        searchHistoryTimer = setTimeout(() => {
          if (!topArtist || state.remoteQuery.toLowerCase() !== snapshotQuery) return;
          const artistLower = topArtist.toLowerCase();
          if (
            artistLower.startsWith(snapshotQuery) ||
            snapshotQuery.includes(artistLower) ||
            (snapshotResolved &&
              (artistLower.startsWith(snapshotResolved) || snapshotResolved.includes(artistLower)))
          ) {
            recordArtistInteraction(topArtist);
          }
        }, 1200);
      }
    } catch (err) {
      if (err.name === "AbortError" || (seq !== null && seq !== liveSearchSeq)) return;
      state.remoteError = err.message || "No se pudo completar la búsqueda remota.";
      showToast(state.remoteError);
    } finally {
      if (seq === null || seq === liveSearchSeq) {
        state.remoteLoading = false;
        setSearchSpinner(false);
        notify("remote");
      }
    }
  },
  async loadHomeArtists() {
    const recommended = getRecommendedArtists(9);
    const missing = recommended
      .filter((item) => {
        const cached = state.artistSpotlights.get(item.query.toLowerCase());
        return !cached || !cached.thumbnailUrl;
      })
      .map((item) => item.query);

    if (missing.length === 0) return;
    const signature = missing.join("|").toLowerCase();
    if (artistFetchInFlight === signature) return;
    artistFetchInFlight = signature;
    state.homeArtistsLoading = true;

    try {
      const res = await bridge.request("remote.artists", { names: missing });
      const items = Array.isArray(res?.artists) ? res.artists : [];
      let updated = false;
      for (const item of items) {
        if (!item?.name) continue;
        const entry = {
          name: item.name,
          query: item.query || item.name,
          browseId: item.browseId || "",
          thumbnailUrl: item.thumbnailUrl || "",
        };
        if (entry.query) {
          state.artistSpotlights.set(entry.query.toLowerCase(), entry);
        }
        state.artistSpotlights.set(entry.name.toLowerCase(), entry);
        updated = true;
      }
      if (updated) {
        state.homeArtistsFetched = true;
        notify("home-artists");
      }
    } catch {
      // Fall through cleanly to exit shimmer into clean Aether icon fallback
    } finally {
      if (artistFetchInFlight === signature) {
        artistFetchInFlight = "";
      }
      state.homeArtistsLoading = false;
      state.homeArtistsFetched = true;
      notify("home-artists");
    }
  },
  async loadHomeRecommendations() {
    const missing = (state.recommendations || []).some((r) => !r.thumbnailUrl);
    if (!missing) {
      state.homeRecsFetched = true;
      return;
    }
    if (recsFetchInFlight) return;
    recsFetchInFlight = true;
    try {
      const res = await bridge.request("remote.recommendations", {
        items: DEFAULT_RECOMMENDATIONS,
      });
      const resolved = Array.isArray(res?.recommendations) ? res.recommendations : [];
      if (resolved.length > 0) {
        state.recommendations = DEFAULT_RECOMMENDATIONS.map((base) => {
          const hit = resolved.find((item) => item.id === base.id) || {};
          return {
            ...base,
            playlistId: hit.playlistId || "",
            thumbnailUrl: hit.thumbnailUrl || "",
          };
        });
      }
    } catch {
      // Quiet fallback if offline
    } finally {
      recsFetchInFlight = false;
      state.homeRecsFetched = true;
      notify("home-artists");
    }
  },
  async playRecommendation(rec) {
    if (!rec) return;
    state.loadingRecommendationId = rec.id;
    notify("home-artists");
    try {
      const res = await bridge.request("remote.playlist", {
        playlistId: rec.playlistId || "",
        query: rec.query || rec.title || "",
        limit: 25,
      });
      const tracks = Array.isArray(res?.tracks) ? res.tracks : [];
      state.loadingRecommendationId = "";
      if (tracks.length > 0) {
        actions.playList(tracks, 0, rec.title || "Recomendación");
      } else {
        notify("home-artists");
        showToast(`No se encontraron pistas para ${rec.title}`);
      }
    } catch (err) {
      state.loadingRecommendationId = "";
      notify("home-artists");
      showToast(err.message || `No se pudo abrir ${rec.title}`);
    }
  },
  async openArtistProfile(artistInfo, force = false, pushHistory = true) {
    const browseId = String(artistInfo?.browseId || "").trim();
    const name = String(artistInfo?.name || "").trim();
    if (!browseId && !name) return;

    const cacheKey = browseId || name.toLowerCase();
    state.artistProfileKey = cacheKey;
    state.artistProfileError = "";

    const cached = !force ? state.artistProfilesByKey.get(cacheKey) : null;
    if (cached) {
      state.activeArtistProfile = cached;
      state.artistProfileLoading = false;
      actions.navigate("artist", null, pushHistory, {
        artistKey: cacheKey,
        artistInfo: { name: cached.artist?.name || name, browseId: cached.artist?.browseId || browseId },
      });
      return;
    }

    state.activeArtistProfile = null;
    state.artistProfileLoading = true;
    actions.navigate("artist", null, pushHistory, {
      artistKey: cacheKey,
      artistInfo: { name, browseId },
    });

    try {
      const res = await bridge.request("remote.artist", { browseId, name });
      if (res?.artist) {
        state.artistProfilesByKey.set(cacheKey, res);
        if (res.artist.browseId) {
          state.artistProfilesByKey.set(res.artist.browseId, res);
        }
        if (state.artistProfileKey === cacheKey) {
          state.activeArtistProfile = res;
        }
        recordArtistInteraction(res.artist.name);
      } else {
        state.artistProfileError = "No se pudo cargar el perfil del artista.";
      }
    } catch (err) {
      if (state.artistProfileKey === cacheKey) {
        state.artistProfileError = err.message || "Error al cargar el perfil del artista.";
      }
    } finally {
      if (state.artistProfileKey === cacheKey) {
        state.artistProfileLoading = false;
        notify("artist");
      }
    }
  },
  async playAlbum(album) {
    if (!album?.browseId) return;
    try {
      const res = await bridge.request("remote.album", { browseId: album.browseId });
      const tracks = Array.isArray(res?.tracks) ? res.tracks : [];
      if (tracks.length > 0) {
        actions.playList(tracks, 0, `Álbum: ${res.title || album.title}`);
      } else {
        showToast(`No se encontraron pistas en "${album.title}"`);
      }
    } catch (err) {
      showToast(err.message || `No se pudo abrir "${album.title}"`);
    }
  },
  async playArtist(artistName) {
    const query = String(artistName || "").trim();
    if (!query) return;
    state.loadingArtistName = query;
    notify("home-artists");
    try {
      const res = await bridge.request("remote.search", { query, limit: 15 });
      const results = Array.isArray(res?.results) ? res.results : [];
      if (results.length > 0) {
        recordArtistInteraction(query);
        state.loadingArtistName = "";
        actions.playList(results, 0, query);
      } else {
        state.loadingArtistName = "";
        notify("home-artists");
        showToast(`No se encontraron canciones para ${query}`);
      }
    } catch (err) {
      state.loadingArtistName = "";
      notify("home-artists");
      showToast(err.message || `No se pudo iniciar ${query}`);
    }
  },
  async downloadRemoteTrack(track) {
    if (!track?.videoId) return;
    try {
      const res = await bridge.request("remote.download", {
        videoId: track.videoId,
        title: track.title || "",
        artist: track.artist || "",
      });
      const job = res?.job;
      if (job) {
        state.downloads.set(track.videoId, job);
        notify("downloads");
        if (job.status !== "completed") {
          pollDownloadJob(track.videoId, job.jobId, track.title || track.videoId);
        }
      }
    } catch (err) {
      state.downloads.set(track.videoId, {
        videoId: track.videoId,
        status: "error",
        error: err.message,
      });
      showToast(`No se pudo iniciar la descarga: ${err.message}`);
      notify("downloads");
    }
  },
  async pickFolder() {
    try {
      const res = await bridge.request("library.pickFolder");
      if (!res.cancelled) {
        setTracks(res.tracks || [], res.folder);
        showToast(`Biblioteca actualizada: ${res.count || 0} pistas`);
      }
    } catch (err) {
      showToast(err.message);
    }
  },
  async rescanLibrary() {
    try {
      const res = await bridge.request("library.scan");
      setTracks(res.tracks || [], res.folder);
      showToast(`Escaneo completado: ${res.count || 0} pistas`);
    } catch (err) {
      showToast(err.message);
    }
  },
  async toggleLaunchAtStartup() {
    const target = !state.launchAtStartup;
    try {
      const res = await bridge.request("system.setStartup", { enabled: target });
      state.launchAtStartup = Boolean(res?.enabled);
      notify("config");
      showToast(
        state.launchAtStartup
          ? "Aether se abrirá automáticamente al iniciar Windows"
          : "Inicio automático con Windows desactivado"
      );
    } catch (err) {
      showToast(err.message || "No se pudo cambiar el inicio con Windows.");
    }
  },
  async recheckUpdater() {
    if (state.updater?.status === "running") return;
    manualUpdatePending = true;
    handleUpdaterState({
      status: "running",
      message: "Comprobando actualización de yt-dlp en segundo plano...",
    });
    startUpdaterFallbackPoll();
    try {
      const res = await bridge.request("engine.checkUpdate");
      if (res?.updater) {
        handleUpdaterState(res.updater);
      }
    } catch (err) {
      manualUpdatePending = false;
      stopUpdaterFallbackPoll();
      handleUpdaterState({
        status: "error",
        message: err.message || "Error al comprobar yt-dlp",
      });
      showToast(err.message);
    }
  },
  saveQueueAsPlaylist() {
    if (state.queue.length === 0) return;
    openModal(
      "Guardar cola como playlist",
      `
        <input id="pl-q-name" class="input-field" placeholder="Nombre de la playlist" value="Mix de sesión" autofocus />
        <div class="hero-actions" style="justify-content:flex-end;">
          <button id="pl-cancel" class="btn btn-ghost">Cancelar</button>
          <button id="pl-save" class="btn btn-primary">Guardar (${state.queue.length})</button>
        </div>
      `,
      (body, close) => {
        const input = body.querySelector("#pl-q-name");
        body.querySelector("#pl-cancel").addEventListener("click", close);
        body.querySelector("#pl-save").addEventListener("click", async () => {
          const name = input.value.trim();
          if (!name) return;
          const items = state.queue.map(serializeTrackItem).filter(Boolean);
          const created = await bridge.request("playlists.create", {
            name,
            description: "Cola híbrida guardada",
            trackIds: items.map((i) => i.id),
            items,
          });
          state.playlists.push(created);
          close();
          notify("playlists");
          showToast(`Playlist "${created.name}" guardada`);
        });
      }
    );
  },
  openCreatePlaylistModal(initialTrack = null) {
    openModal(
      "Nueva playlist",
      `
        <input id="pl-name-input" class="input-field" placeholder="Nombre de la playlist" autofocus />
        <input id="pl-desc-input" class="input-field" placeholder="Descripción (opcional)" />
        <div class="hero-actions" style="justify-content:flex-end;">
          <button id="pl-cancel" class="btn btn-ghost">Cancelar</button>
          <button id="pl-save" class="btn btn-primary">Crear</button>
        </div>
      `,
      (body, close) => {
        const nameInput = body.querySelector("#pl-name-input");
        const descInput = body.querySelector("#pl-desc-input");
        body.querySelector("#pl-cancel").addEventListener("click", close);
        body.querySelector("#pl-save").addEventListener("click", async () => {
          const name = nameInput.value.trim();
          if (!name) return;
          const items = initialTrack ? [serializeTrackItem(initialTrack)].filter(Boolean) : [];
          const created = await bridge.request("playlists.create", {
            name,
            description: descInput.value.trim(),
            trackIds: items.map((i) => i.id),
            items,
          });
          state.playlists.push(created);
          close();
          notify("playlists");
          showToast(`Playlist "${created.name}" creada`);
        });
      }
    );
  },
  openRenamePlaylistModal(pl) {
    openModal(
      "Renombrar playlist",
      `
        <input id="pl-rename-input" class="input-field" value="${escapeHtml(pl.name)}" />
        <div class="hero-actions" style="justify-content:flex-end;">
          <button id="pl-cancel" class="btn btn-ghost">Cancelar</button>
          <button id="pl-save" class="btn btn-primary">Guardar</button>
        </div>
      `,
      (body, close) => {
        const input = body.querySelector("#pl-rename-input");
        body.querySelector("#pl-cancel").addEventListener("click", close);
        body.querySelector("#pl-save").addEventListener("click", async () => {
          const name = input.value.trim();
          if (!name) return;
          const updated = await bridge.request("playlists.update", { id: pl.id, name });
          const idx = state.playlists.findIndex((p) => p.id === pl.id);
          if (idx >= 0) state.playlists[idx] = updated;
          close();
          notify("playlists");
        });
      }
    );
  },
  openAddToPlaylistModal(track) {
    const listHtml = state.playlists
      .map((pl) => {
        const count = Array.isArray(pl.items) && pl.items.length > 0 ? pl.items.length : (pl.trackIds?.length || 0);
        return `<button class="btn btn-secondary pick-pl-btn" data-pl-id="${escapeHtml(pl.id)}">${escapeHtml(pl.name)} (${count})</button>`;
      })
      .join("");
    openModal(
      `Añadir "${track.title}" a playlist`,
      `
        ${listHtml || "<p style='color:var(--text-secondary);margin:0;'>No tienes playlists todavía.</p>"}
        <button id="add-pl-new" class="btn btn-primary">+ Crear nueva playlist con esta pista</button>
      `,
      (body, close) => {
        body.querySelector("#add-pl-new").addEventListener("click", () => {
          close();
          actions.openCreatePlaylistModal(track);
        });
        body.querySelectorAll(".pick-pl-btn").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const pl = state.playlists.find((p) => p.id === btn.dataset.plId);
            if (!pl) return;
            const currentItems = Array.isArray(pl.items) && pl.items.length > 0
              ? [...pl.items]
              : (pl.trackIds || []).map((id) => serializeTrackItem(state.tracksById.get(id) || { id }));
            currentItems.push(serializeTrackItem(track));
            const updated = await bridge.request("playlists.update", {
              id: pl.id,
              ...getPlaylistItemsPayload(currentItems),
            });
            const idx = state.playlists.findIndex((p) => p.id === pl.id);
            if (idx >= 0) state.playlists[idx] = updated;
            close();
            notify("playlists");
            showToast(`Añadida a "${pl.name}"`);
          });
        });
      }
    );
  },
  async removeTrackFromPlaylist(pl, index) {
    const currentItems = Array.isArray(pl.items) && pl.items.length > 0
      ? [...pl.items]
      : (pl.trackIds || []).map((id) => serializeTrackItem(state.tracksById.get(id) || { id }));
    currentItems.splice(index, 1);
    const updated = await bridge.request("playlists.update", {
      id: pl.id,
      ...getPlaylistItemsPayload(currentItems),
    });
    const idx = state.playlists.findIndex((p) => p.id === pl.id);
    if (idx >= 0) state.playlists[idx] = updated;
    notify("playlists");
  },
  async deletePlaylist(pl) {
    await bridge.request("playlists.delete", { id: pl.id });
    state.playlists = state.playlists.filter((p) => p.id !== pl.id);
    if (state.activePlaylistId === pl.id) {
      actions.navigate("playlists");
    }
    notify("playlists");
    showToast(`Playlist "${pl.name}" eliminada`);
  },
};

function renderSidebarPlaylists() {
  const el = document.getElementById("sidebar-playlists");
  if (state.playlists.length === 0) {
    el.innerHTML = `<div style="padding:6px 10px;font-size:12px;color:var(--text-muted);">Sin playlists aún</div>`;
    return;
  }
  el.innerHTML = state.playlists
    .map((pl) => {
      const count = Array.isArray(pl.items) && pl.items.length > 0 ? pl.items.length : (pl.trackIds?.length || 0);
      return `
        <button class="playlist-nav-item ${state.activeView === "playlist-detail" && state.activePlaylistId === pl.id ? "active" : ""}" data-pl-id="${escapeHtml(pl.id)}">
          <span class="playlist-nav-name">${escapeHtml(pl.name)}</span>
          <span class="playlist-nav-count">${count}</span>
        </button>
      `;
    })
    .join("");
  el.querySelectorAll(".playlist-nav-item").forEach((btn) => {
    btn.addEventListener("click", () => actions.openPlaylist(btn.dataset.plId));
  });
}

function renderControlsAndStatus() {
  const folder = state.appInfo?.config?.musicFolder || "";
  const folderBase = folder ? folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || folder : "Música";
  const folderBtn = document.getElementById("btn-pick-folder");
  const folderLabel = document.getElementById("library-folder-label");
  if (folderLabel) folderLabel.textContent = folderBase;
  if (folderBtn) folderBtn.title = folder ? `Carpeta local: ${folder}` : "Elegir carpeta de música local";

  document.getElementById("btn-nav-back").disabled = state.navHistoryIndex <= 0;
  document.getElementById("btn-nav-forward").disabled = state.navHistoryIndex >= state.navHistory.length - 1;

  document.querySelectorAll(".nav-item").forEach((btn) => {
    const view = btn.dataset.view;
    const isActive =
      view === state.activeView || (view === "playlists" && state.activeView === "playlist-detail");
    btn.classList.toggle("active", isActive);
  });

  const npBtn = document.getElementById("btn-open-now-playing");
  npBtn?.classList.toggle("active", state.activeView === "now-playing");

  document
    .getElementById("player-bar")
    ?.classList.toggle("view-principal", state.activeView === "now-playing");

  const shuffleBtn = document.getElementById("btn-shuffle");
  shuffleBtn.classList.toggle("active", state.shuffle);
  shuffleBtn.setAttribute("aria-pressed", String(state.shuffle));

  const repeatBtn = document.getElementById("btn-repeat");
  repeatBtn.classList.toggle("active", state.repeatMode !== "off");
  repeatBtn.dataset.mode = state.repeatMode;
  document.getElementById("repeat-one-badge").classList.toggle("hidden", state.repeatMode !== "one");

  const volSlider = document.getElementById("volume-slider");
  volSlider.value = String(Math.round((state.muted ? 0 : state.volume) * 100));
  document.getElementById("vol-waves").classList.toggle("hidden", state.muted || state.volume === 0);

  const upd = state.updater || {};
  const pill = document.getElementById("engine-status-pill");
  const dot = document.getElementById("engine-status-dot");
  const text = document.getElementById("engine-status-text");
  const isChecking = upd.status === "running" || upd.status === "pending";
  pill.disabled = isChecking;

  dot.className = "status-dot";
  if (isChecking) {
    dot.classList.add("warn", "pulsing");
  } else if (upd.status === "updated" || upd.status === "up_to_date" || upd.status === "managed_externally") {
    dot.classList.add("ok");
  } else if (upd.status === "error") {
    dot.classList.add("err");
  } else {
    dot.classList.add("warn");
  }
  const labels = {
    pending: "yt-dlp: comprobando...",
    running: "yt-dlp: comprobando...",
    updated: "yt-dlp actualizado",
    up_to_date: "yt-dlp al día",
    managed_externally: "yt-dlp (WinGet)",
    timeout: "yt-dlp: timeout (local)",
    offline: "Sin red (local)",
    not_found: "Sin yt-dlp (local)",
    skipped: "Modo local listo",
    error: "yt-dlp: error (local)",
  };
  text.textContent = labels[upd.status] || "Motor local listo";
  pill.title = upd.message || "";
}

function renderActiveView() {
  const container = document.getElementById("view-container");
  if (state.activeView === "remote") {
    renderRemoteView(container, actions);
  } else if (state.activeView === "artist") {
    renderArtistView(container, actions);
  } else if (state.activeView === "library") {
    renderLibraryView(container, actions);
  } else if (state.activeView === "playlists" || state.activeView === "playlist-detail") {
    renderPlaylistsView(container, actions);
  } else {
    renderNowPlayingView(container, actions);
  }
}

function renderAll(reason) {
  if (reason === "home-artists") {
    if (state.activeView === "now-playing" && !getCurrentTrack()) {
      renderActiveView();
    }
    return;
  }

  renderControlsAndStatus();
  renderSidebarPlaylists();
  renderActiveView();
  if (reason === "track-changed") {
    const cur = getCurrentTrack();
    if (cur?.artist) {
      recordArtistInteraction(cur.artist);
    }
    if (state.nowPlayingTab === "lyrics") {
      actions.loadLyricsForCurrent();
    } else if (state.nowPlayingTab === "similar") {
      actions.loadRelatedForCurrent();
    }
  }
}

function triggerLiveSearch(rawQuery, immediate = false) {
  const query = rawQuery.trim();
  clearTimeout(liveSearchTimer);
  if (liveSearchAbort) {
    liveSearchAbort.abort();
    liveSearchAbort = null;
  }

  const seq = ++liveSearchSeq;
  if (query.length < 2) {
    setSearchSpinner(false);
    state.searchSuggestions = [];
    state.searchSongPreviews = [];
    state.suggestionsLoading = false;
    hideSuggestions();
    if (state.activeView === "remote" && query.length === 0) {
      state.remoteQuery = "";
      state.remoteTopArtist = null;
      state.remoteResults = [];
      state.remoteLoading = false;
      state.remoteError = "";
      renderActiveView();
    }
    return;
  }

  // If user is in Library view (and didn't press Enter), show live suggestions dropdown while filtering locally
  if (state.activeView === "library" && !immediate) {
    state.suggestionsOpen = true;
    state.suggestionsLoading = true;
    renderSuggestionsDropdown();

    liveSearchTimer = setTimeout(async () => {
      const controller = new AbortController();
      liveSearchAbort = controller;
      setSearchSpinner(true);
      try {
        const sugRes = await bridge.request(
          "remote.suggestions",
          { query, limit: 5 },
          { signal: controller.signal }
        );
        if (seq !== liveSearchSeq) return;
        state.searchSuggestions = Array.isArray(sugRes?.suggestions) ? sugRes.suggestions : [];
        state.searchSongPreviews = Array.isArray(sugRes?.songs) ? sugRes.songs : [];
        state.suggestionsLoading = false;
        renderSuggestionsDropdown();
      } catch (err) {
        if (err.name === "AbortError" || seq !== liveSearchSeq) return;
        state.suggestionsLoading = false;
        renderSuggestionsDropdown();
      } finally {
        if (seq === liveSearchSeq) setSearchSpinner(false);
      }
    }, 250);
    return;
  }

  // Live letter-by-letter search directly in Explorar (without needing Enter or a Search button)
  hideSuggestions();
  if (state.activeView !== "remote") {
    actions.navigate("remote");
  }
  state.remoteQuery = query;
  setSearchSpinner(true);

  const runSearch = async () => {
    const controller = new AbortController();
    liveSearchAbort = controller;
    await actions.searchRemote(query, { seq, signal: controller.signal });
  };

  if (immediate) {
    runSearch();
  } else {
    liveSearchTimer = setTimeout(runSearch, 250);
  }
}

function syncWindowMaximizeIcon(isMaximized) {
  const maxIcon = document.getElementById("icon-win-max");
  const resIcon = document.getElementById("icon-win-restore");
  const maxBtn = document.getElementById("btn-win-max");
  maxIcon?.classList.toggle("hidden", Boolean(isMaximized));
  resIcon?.classList.toggle("hidden", !isMaximized);
  if (maxBtn) {
    maxBtn.title = isMaximized ? "Restaurar" : "Maximizar";
  }
}

function wireEvents() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      hideSuggestions();
      actions.navigate(btn.dataset.view);
    });
  });

  document.getElementById("btn-nav-back").addEventListener("click", actions.goBack);
  document.getElementById("btn-nav-forward").addEventListener("click", actions.goForward);
  document.getElementById("btn-open-now-playing").addEventListener("click", () => {
    actions.navigate("now-playing");
  });

  const globalSearch = document.getElementById("global-search-input");
  const clearBtn = document.getElementById("btn-search-clear");

  globalSearch.addEventListener("input", (ev) => {
    const val = ev.target.value;
    state.filterQuery = val;
    clearBtn.classList.toggle("hidden", val.length === 0);
    if (state.activeView === "library") {
      renderActiveView();
    }
    triggerLiveSearch(val, false);
  });

  globalSearch.addEventListener("focus", () => {
    if (state.activeView === "library" && globalSearch.value.trim().length >= 2) {
      state.suggestionsOpen = true;
      renderSuggestionsDropdown();
    }
  });

  globalSearch.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      hideSuggestions();
      return;
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      const q = globalSearch.value.trim();
      if (!q) return;
      triggerLiveSearch(q, true);
    }
  });

  clearBtn.addEventListener("click", () => {
    globalSearch.value = "";
    state.filterQuery = "";
    state.remoteQuery = "";
    state.remoteResolvedQuery = "";
    state.remoteTopArtist = null;
    state.remoteResults = [];
    state.remoteError = "";
    clearBtn.classList.add("hidden");
    clearTimeout(liveSearchTimer);
    clearTimeout(searchHistoryTimer);
    if (liveSearchAbort) {
      liveSearchAbort.abort();
      liveSearchAbort = null;
    }
    ++liveSearchSeq;
    setSearchSpinner(false);
    hideSuggestions();
    renderActiveView();
    globalSearch.focus();
  });

  document.addEventListener("click", (ev) => {
    if (!ev.target.closest(".search-pill-wrap")) {
      hideSuggestions();
    }
  });

  document.getElementById("btn-pick-folder").addEventListener("click", actions.pickFolder);
  document.getElementById("btn-sidebar-new-playlist").addEventListener("click", () => actions.openCreatePlaylistModal());
  document.getElementById("engine-status-pill").addEventListener("click", actions.recheckUpdater);

  document.getElementById("btn-win-min")?.addEventListener("click", () => {
    bridge.request("window.minimize").catch(() => {});
  });
  document.getElementById("btn-win-max")?.addEventListener("click", async () => {
    try {
      const res = await bridge.request("window.toggleMaximize");
      syncWindowMaximizeIcon(Boolean(res?.maximized));
    } catch {
      // Ignore outside native window
    }
  });
  document.getElementById("btn-win-close")?.addEventListener("click", () => {
    bridge.request("window.close").catch(() => {});
  });

  const nonDragSelector = "button, input, textarea, select, a, .search-pill-wrap, .window-controls, .nav-history, .topbar-actions";
  const wireDragSurface = (el) => {
    if (!el) return;
    el.addEventListener("mousedown", (ev) => {
      if (ev.button !== 0 || ev.target.closest(nonDragSelector)) return;
      bridge.request("window.drag").catch(() => {});
    });
    el.addEventListener("dblclick", async (ev) => {
      if (ev.target.closest(nonDragSelector)) return;
      try {
        const res = await bridge.request("window.toggleMaximize");
        syncWindowMaximizeIcon(Boolean(res?.maximized));
      } catch {
        // Ignore outside native window
      }
    });
  };
  wireDragSurface(document.querySelector(".topbar"));
  wireDragSurface(document.querySelector(".sidebar .brand"));

  document.getElementById("btn-play-pause").addEventListener("click", () => player.togglePlayPause());
  document.getElementById("btn-next").addEventListener("click", () => player.next(false));
  document.getElementById("btn-prev").addEventListener("click", () => player.prev());
  document.getElementById("btn-shuffle").addEventListener("click", () => player.toggleShuffle());
  document.getElementById("btn-repeat").addEventListener("click", () => player.cycleRepeatMode());
  document.getElementById("btn-mute").addEventListener("click", () => player.toggleMute());

  document.getElementById("btn-player-save").addEventListener("click", () => {
    const cur = getCurrentTrack();
    if (cur?.isRemote) actions.downloadRemoteTrack(cur);
  });
  document.getElementById("btn-player-add-pl").addEventListener("click", () => {
    const cur = getCurrentTrack();
    if (cur) actions.openAddToPlaylistModal(cur);
  });

  document.querySelector(".player-center")?.addEventListener("click", (ev) => {
    if (ev.target.closest("button")) return;
    if (getCurrentTrack() && state.activeView !== "now-playing") {
      actions.navigate("now-playing");
    }
  });

  document.getElementById("volume-slider").addEventListener("input", (ev) => {
    player.setVolume(Number(ev.target.value) / 100);
  });

  const seekSlider = document.getElementById("seek-slider");
  seekSlider.addEventListener("pointerdown", () => {
    player._seeking = true;
  });
  seekSlider.addEventListener("pointerup", () => {
    player._seeking = false;
  });
  seekSlider.addEventListener("change", (ev) => {
    player._seeking = false;
    player.seekFraction(Number(ev.target.value) / 1000);
  });

  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("modal-backdrop").addEventListener("click", (ev) => {
    if (ev.target.id === "modal-backdrop") closeModal();
  });

  window.addEventListener(
    "keydown",
    (ev) => {
      const isSpace = ev.code === "Space" || ev.key === " ";
      if (isSpace && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        if (isEditableElement(document.activeElement) || isEditableElement(ev.target)) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        if (!ev.repeat) {
          player.togglePlayPause();
        }
        return;
      }

      if (isEditableElement(document.activeElement) || isEditableElement(ev.target)) {
        return;
      }
      if (ev.key === "s" || ev.key === "S") {
        player.toggleShuffle();
      } else if (ev.key === "r" || ev.key === "R") {
        player.cycleRepeatMode();
      }
    },
    { capture: true }
  );

  window.addEventListener(
    "keyup",
    (ev) => {
      const isSpace = ev.code === "Space" || ev.key === " ";
      if (isSpace && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        if (isEditableElement(document.activeElement) || isEditableElement(ev.target)) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
      }
    },
    { capture: true }
  );
}

async function bootstrap() {
  wireEvents();
  player.init(showToast, actions.handleAutoplayNext);
  subscribe((_, reason) => renderAll(reason));

  bridge.on("updater.status", (payload) => {
    if (payload) {
      handleUpdaterState(payload);
    }
  });

  bridge.on("engine.status", (payload) => {
    if (payload?.updater) {
      handleUpdaterState(payload.updater);
    }
    if (payload?.ready || payload?.state === "ready") {
      actions.loadHomeArtists();
      actions.loadHomeRecommendations();
    } else if (payload?.state === "error" || payload?.state === "unavailable") {
      state.homeArtistsFetched = true;
      state.homeRecsFetched = true;
      notify("home-artists");
    }
  });

  bridge.on("library.updated", (payload) => {
    if (payload && Array.isArray(payload.tracks)) {
      setTracks(payload.tracks, payload.folder);
    }
  });

  bridge.on("window.state", (payload) => {
    if (payload && typeof payload.maximized === "boolean") {
      syncWindowMaximizeIcon(payload.maximized);
    }
  });

  try {
    const [info, lib, pls] = await Promise.all([
      bridge.request("app.info"),
      bridge.request("library.list"),
      bridge.request("playlists.list"),
    ]);

    state.appInfo = info;
    state.launchAtStartup = Boolean(info?.launchAtStartup);
    if (info?.window) {
      syncWindowMaximizeIcon(Boolean(info.window.maximized));
    }
    if (info?.config) {
      state.shuffle = Boolean(info.config.shuffle);
      state.repeatMode = info.config.repeatMode || "off";
      state.autoplay = info.config.autoplay !== undefined ? Boolean(info.config.autoplay) : true;
      state.volume = Number.isFinite(info.config.volume) ? info.config.volume : 0.85;
      state.recentArtists = Array.isArray(info.config.recentArtists) ? info.config.recentArtists : [];
      player.audio.volume = state.volume;
    }
    if (info?.engine?.updater) {
      handleUpdaterState(info.engine.updater);
      if (info.engine.updater.status === "running" || info.engine.updater.status === "pending") {
        startUpdaterFallbackPoll();
      }
    }

    setTracks(lib?.tracks || [], lib?.folder);
    setPlaylists(pls?.playlists || []);
    renderAll("init");
    if (info?.engine?.ready || info?.engine?.state === "ready") {
      actions.loadHomeArtists();
      actions.loadHomeRecommendations();
    } else {
      // Safety fallback: if engine fails silently or takes too long, clear skeletons cleanly
      setTimeout(() => {
        if (!state.homeArtistsFetched || !state.homeRecsFetched) {
          actions.loadHomeArtists();
          actions.loadHomeRecommendations();
        }
      }, 2200);
    }
  } catch (err) {
    console.error("[Aether] Bootstrap error:", err);
    showToast(`Error al iniciar Aether: ${err.message}`);
  }
}

bootstrap();
