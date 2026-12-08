import { bridge } from "./bridge.js";
import { createLilySplash } from "./lilySplash.js";
import { player } from "./player.js";
import { pomodoro } from "./pomodoro.js";
import {
  DEFAULT_RECOMMENDATIONS,
  THEME_PRESETS,
  buildThumbUrl,
  extractPrimaryArtist,
  getCurrentTrack,
  getRecommendedArtists,
  getTrackKey,
  isRealArtistName,
  notify,
  resolvePlaylistTracks,
  serializeTrackItem,
  setDismissedItems,
  setFavorites,
  setFollowedArtists,
  setPlaylists,
  setTracks,
  state,
  subscribe,
} from "./state.js";
import { renderArtistView } from "./views/artistView.js";
import { renderFavoritesView } from "./views/favoritesView.js";
import { renderHomeView } from "./views/homeView.js";
import { renderLibraryView } from "./views/libraryView.js";
import { renderNowPlayingView } from "./views/nowPlayingView.js";
import { renderPlaylistsView } from "./views/playlistsView.js";
import { renderRemoteView } from "./views/remoteView.js";
import { renderSettingsView } from "./views/settingsView.js";
import { destroyPomodoroView, renderPomodoroView, syncPomodoroPageUi } from "./views/pomodoroView.js";
import { destroySettingsDecor } from "./settingsDecor.js";
import { clearDynamicSongTheme, syncStartupThemePalette } from "./theme.js";

let lilySplash = null;
try {
  const cachedTheme = localStorage.getItem("aether.theme");
  if (cachedTheme) {
    applyTheme(cachedTheme);
  }
} catch {
  // Ignore localStorage unavailability
}
lilySplash = createLilySplash(state.theme || "aether-violet");
let lilyMinDoneAt = performance.now() + 900;
let lilyEngineReady = false;
let lilyUpdaterReady = false;
let lilyPreloadStarted = false;
let lilyDismissScheduled = false;
let internetState = "checking"; // checking | online | offline
let connectivityCheckInFlight = false;
let updaterFallbackBootTimer = null;
let maxSplashBootTimer = null;

function clearOnlineBootTimers() {
  clearTimeout(updaterFallbackBootTimer);
  clearTimeout(maxSplashBootTimer);
  updaterFallbackBootTimer = null;
  maxSplashBootTimer = null;
}

function dismissSplashOnce() {
  if (internetState !== "online") return;
  if (lilyDismissScheduled) return;
  lilyDismissScheduled = true;
  clearOnlineBootTimers();
  const waitMs = Math.max(0, lilyMinDoneAt - performance.now());
  setTimeout(() => {
    lilySplash.dismiss();
  }, waitMs);
}

function preloadImageUrls(urls, timeoutMs = 1400) {
  const unique = [...new Set((urls || []).filter((u) => typeof u === "string" && u.length > 0))].slice(0, 20);
  if (unique.length === 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    let remaining = unique.length;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    for (const url of unique) {
      const img = new Image();
      const onDone = () => {
        remaining -= 1;
        if (remaining <= 0) {
          clearTimeout(timer);
          finish();
        }
      };
      img.onload = onDone;
      img.onerror = onDone;
      img.src = url;
    }
  });
}

async function startInitialPreloadAndDismiss(forceUpdater = false) {
  if (internetState !== "online") return;
  if (forceUpdater) {
    lilyUpdaterReady = true;
  }
  if (lilyDismissScheduled || lilyPreloadStarted) return;
  if (!lilyEngineReady || !lilyUpdaterReady) return;

  lilyPreloadStarted = true;
  lilySplash.setStatus("Abriendo Aether...");

  try {
    const preloadData = Promise.allSettled([
      actions.loadHomeArtists(),
      actions.loadHomeRecommendations(),
      actions.loadExploreDiscovery(),
    ]);
    await Promise.race([
      preloadData,
      new Promise((resolve) => setTimeout(resolve, 2200)),
    ]);

    const thumbUrls = [
      ...getRecommendedArtists(20).map((a) => (a.thumbnailUrl ? buildThumbUrl(a.thumbnailUrl) : "")),
      ...(state.recommendations || []).map((r) => (r.thumbnailUrl ? buildThumbUrl(r.thumbnailUrl) : "")),
      ...(state.followedArtists || []).slice(0, 8).map((a) => (a.thumbnailUrl ? buildThumbUrl(a.thumbnailUrl) : "")),
      ...([...(state.exploreMoods || []), ...(state.exploreGenres || [])]
        .slice(0, 10)
        .map((c) => (c.thumbnailUrl ? buildThumbUrl(c.thumbnailUrl) : ""))),
      ...(state.explorePlaylists || []).slice(0, 8).map((p) => (p.thumbnailUrl ? buildThumbUrl(p.thumbnailUrl) : "")),
    ];
    await preloadImageUrls(thumbUrls, 1400);
  } catch {
    // Non-fatal; dismiss cleanly into Principal
  } finally {
    dismissSplashOnce();
  }
}

function scheduleOnlineSafetyTimers() {
  clearOnlineBootTimers();
  updaterFallbackBootTimer = setTimeout(() => {
    if (internetState === "online" && lilyEngineReady && !lilyUpdaterReady) {
      startInitialPreloadAndDismiss(true);
    }
  }, 2800);

  maxSplashBootTimer = setTimeout(() => {
    if (internetState === "online") {
      dismissSplashOnce();
    }
  }, 5500);
}

async function verifyStartupConnectivity(isRetry = false) {
  if (connectivityCheckInFlight) return false;
  connectivityCheckInFlight = true;
  internetState = "checking";

  if (isRetry) {
    lilySplash.setRetrying("Comprobando conexión...");
  } else {
    lilySplash.setStatus("Comprobando conexión a internet...");
  }

  let online = false;
  try {
    const res = await bridge.request("system.checkConnectivity");
    online = Boolean(res?.online);
  } catch {
    online = false;
  } finally {
    connectivityCheckInFlight = false;
  }

  if (!online) {
    internetState = "offline";
    clearOnlineBootTimers();
    lilySplash.showOfflineError({
      title: "No hay conexión a internet",
      message: "Comprueba tu conexión a internet para continuar",
      onRetry: () => verifyStartupConnectivity(true),
    });
    return false;
  }

  internetState = "online";
  if (isRetry) {
    lilyMinDoneAt = performance.now() + 350;
    lilySplash.clearOfflineError("Conexión detectada. Cargando Aether...");
    artistBackfillAttempts = 0;
    recsBackfillAttempts = 0;
    try {
      const eng = await bridge.request("engine.status");
      if (eng?.ready || eng?.state === "ready" || eng?.state === "error" || eng?.state === "unavailable") {
        lilyEngineReady = true;
      }
      if (eng?.updater) {
        const st = eng.updater.status;
        if (st === "offline" || st === "timeout" || st === "error") {
          bridge.request("engine.checkUpdate").then((u) => {
            if (u?.updater) handleUpdaterState(u.updater);
          }).catch(() => {});
          lilyUpdaterReady = true;
        } else {
          handleUpdaterState(eng.updater);
        }
      } else {
        lilyUpdaterReady = true;
      }
    } catch {
      lilyEngineReady = true;
      lilyUpdaterReady = true;
    }
  } else {
    lilySplash.setStatus("Preparando motor de audio y yt-dlp...");
  }

  scheduleOnlineSafetyTimers();
  if (lilyEngineReady && lilyUpdaterReady) {
    startInitialPreloadAndDismiss(false);
  } else if (lilyEngineReady && !lilyUpdaterReady) {
    actions.loadHomeArtists();
    actions.loadHomeRecommendations();
    actions.loadExploreDiscovery();
  }
  return true;
}

function normalizeMiniPosition(pos) {
  return pos === "left" || pos === "right" ? pos : "top";
}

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

function applyTheme(themeId) {
  const match = THEME_PRESETS.find((t) => t.id === themeId);
  const valid = match ? match.id : "aether-violet";
  state.theme = valid;
  if (valid === "aether-violet") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = valid;
  }
  try {
    localStorage.setItem("aether.theme", valid);
  } catch {
    // Ignore localStorage write failures
  }
  if (lilySplash && typeof lilySplash.setTheme === "function") {
    lilySplash.setTheme(valid);
  }
  syncStartupThemePalette(valid);
}

function syncPomodoroUi(snap) {
  syncPomodoroPageUi(snap);

  const clockEl = document.getElementById("pom-clock-display");
  if (clockEl) {
    clockEl.textContent = snap.formatted;
  }
  const btnStart = document.getElementById("pom-start-pause");
  if (btnStart) {
    btnStart.textContent = snap.running ? "Pausar" : "Iniciar";
  }
  const focusBtn = document.getElementById("pom-mode-focus");
  const breakBtn = document.getElementById("pom-mode-break");
  if (focusBtn) {
    focusBtn.textContent = `Enfoque ${snap.focusMinutes}m`;
    focusBtn.classList.toggle("active", snap.mode === "focus");
  }
  if (breakBtn) {
    breakBtn.textContent = `Descanso ${snap.breakMinutes}m`;
    breakBtn.classList.toggle("active", snap.mode === "break");
  }
  const pauseSw = document.getElementById("pom-pause-music-toggle");
  if (pauseSw) {
    pauseSw.setAttribute("aria-checked", snap.pauseMusicOnFinish ? "true" : "false");
  }
}

function resizeImageFileToCoverDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error("Archivo no válido"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la imagen"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Formato de imagen no compatible"));
      img.onload = () => {
        const size = 320;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        const srcSide = Math.min(img.width, img.height) || size;
        const sx = Math.max(0, (img.width - srcSide) / 2);
        const sy = Math.max(0, (img.height - srcSide) / 2);
        ctx.drawImage(img, sx, sy, srcSide, srcSide, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", 0.84));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

const activePollTimers = new Map();
let liveSearchTimer = null;
let liveSearchAbort = null;
let liveSearchSeq = 0;
let manualUpdatePending = false;
let updaterFallbackTimer = null;
let searchHistoryTimer = null;
let artistFetchInFlight = "";
let artistBackfillAttempts = 0;
let artistBackfillTimer = null;
let recsFetchInFlight = false;
let recsBackfillAttempts = 0;
let recsBackfillTimer = null;
let miniHoverCollapseTimer = null;
let miniHoverDragging = false;
let mainWindowForeground = !document.hidden;

function isEditableElement(el) {
  if (!el || typeof el !== "object") return false;
  if (el.isContentEditable) return true;
  if (typeof el.closest === "function" && el.closest('[contenteditable="true"], [contenteditable=""], [role="textbox"]')) {
    return true;
  }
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

function canHandleMainSpaceShortcut(ev) {
  if (state.miniMode) return false;
  if (!mainWindowForeground || document.hidden || !document.hasFocus()) return false;
  if (ev.ctrlKey || ev.altKey || ev.metaKey) return false;
  if (isEditableElement(document.activeElement) || isEditableElement(ev.target)) return false;
  return true;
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
    lilyUpdaterReady = true;
    stopUpdaterFallbackPoll();
    if (lilyEngineReady && !lilyPreloadStarted) {
      startInitialPreloadAndDismiss(false);
    } else if (!lilyEngineReady) {
      lilySplash.setStatus("Motor y yt-dlp listos");
    }
    if (manualUpdatePending) {
      manualUpdatePending = false;
      showToast(upd.message || "Comprobación de yt-dlp finalizada");
    }
  } else {
    lilySplash.setStatus("Comprobando actualización de yt-dlp...");
  }
  renderControlsAndStatus();
  if (state.activeView === "remote" || state.activeView === "settings") {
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

function renderListWithFlip(container, keyAttr, renderFn) {
  if (!container) {
    renderFn();
    return;
  }
  const prevTops = new Map();
  for (const child of container.children) {
    const key = child.getAttribute?.(keyAttr);
    if (key) {
      prevTops.set(key, child.getBoundingClientRect().top);
    }
  }

  renderFn();

  if (prevTops.size === 0) return;
  const moved = [];
  for (const child of container.children) {
    const key = child.getAttribute?.(keyAttr);
    if (!key || !prevTops.has(key)) continue;
    const deltaY = prevTops.get(key) - child.getBoundingClientRect().top;
    if (Math.abs(deltaY) > 1) {
      child.style.transition = "none";
      child.style.transform = `translateY(${deltaY.toFixed(1)}px)`;
      moved.push(child);
    }
  }
  if (moved.length === 0) return;

  container.getBoundingClientRect();
  requestAnimationFrame(() => {
    for (const child of moved) {
      child.style.transition = "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)";
      child.style.transform = "translateY(0)";
    }
  });
  setTimeout(() => {
    for (const child of moved) {
      if (child.isConnected) {
        child.style.transition = "";
        child.style.transform = "";
      }
    }
  }, 320);
}

function collectArtistNameCandidates(rawName) {
  const full = String(rawName || "").trim();
  const candidates = new Set();
  if (!full) return candidates;
  candidates.add(full.toLowerCase());
  const primary = extractPrimaryArtist(full);
  if (primary) candidates.add(primary.toLowerCase());
  for (const part of full.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|;|\bx\b)\s*/i)) {
    const p = part.trim();
    if (p) candidates.add(p.toLowerCase());
  }
  return candidates;
}

function promoteFollowedArtistOnPlay(artistInput) {
  if (!Array.isArray(state.followedArtists) || state.followedArtists.length <= 1) {
    return false;
  }
  const isObj = artistInput && typeof artistInput === "object";
  const browseId = isObj ? String(artistInput.browseId || "").trim().toLowerCase() : "";
  const rawName = isObj ? String(artistInput.name || "").trim() : String(artistInput || "").trim();
  const candidates = collectArtistNameCandidates(rawName);
  if (!browseId && candidates.size === 0) {
    return false;
  }

  const idx = state.followedArtists.findIndex((item) => {
    const ib = String(item?.browseId || "").trim().toLowerCase();
    const iname = String(item?.name || "").trim().toLowerCase();
    if (browseId && ib && browseId === ib) return true;
    return Boolean(iname && candidates.has(iname));
  });

  if (idx <= 0) {
    return false;
  }

  const next = [
    state.followedArtists[idx],
    ...state.followedArtists.filter((_, i) => i !== idx),
  ];
  state.homeFollowedPage = 0;
  setFollowedArtists(next, true);
  bridge.request("config.update", { followedArtists: next }).catch(() => {});
  return true;
}

function recordArtistInteraction(rawName, resetHomePage = false) {
  const artist = extractPrimaryArtist(rawName);
  if (!artist) return;

  const lower = artist.toLowerCase();
  const prev = Array.isArray(state.recentArtists) ? state.recentArtists : [];
  if (prev[0] && prev[0].toLowerCase() === lower) {
    return;
  }

  const next = [artist, ...prev.filter((item) => String(item).toLowerCase() !== lower)].slice(0, 12);
  state.recentArtists = next;
  if (resetHomePage) {
    state.homeRecArtistsPage = 0;
  }
  bridge.request("config.update", { recentArtists: next }).catch(() => {});
  notify("home-artists");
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
    if (view !== "now-playing" && view !== "pomodoro" && state.immersiveMode) {
      state.immersiveMode = false;
    }
    state.activeView = view;
    state.activePlaylistId = playlistId;
    notify("nav");
    if (view === "remote" && !state.exploreLoaded && !state.exploreLoading) {
      actions.loadExploreDiscovery();
    }
  },
  goBackOrHome() {
    if (state.immersiveMode) {
      state.immersiveMode = false;
    }
    if (state.navHistoryIndex > 0) {
      actions.goBack();
    } else {
      actions.navigate("home");
    }
  },
  toggleImmersiveMode() {
    state.immersiveMode = !state.immersiveMode;
    renderControlsAndStatus();
    renderActiveView();
  },
  async setTheme(themeId) {
    clearDynamicSongTheme();
    applyTheme(themeId);
    notify("config");
    try {
      await bridge.request("config.update", { theme: state.theme });
    } catch {
      // Theme still active visually for session
    }
  },
  async setDownloadPauseSec(sec) {
    const clamped = Math.max(0, Math.min(30, Number(sec) || 0));
    state.downloadPauseSec = clamped;
    notify("config");
    try {
      await bridge.request("config.update", { downloadPauseSec: clamped });
    } catch (err) {
      showToast(err.message || "No se pudo guardar la pausa entre descargas");
    }
  },
  async toggleMiniMode() {
    clearTimeout(miniHoverCollapseTimer);
    miniHoverCollapseTimer = null;
    const target = !state.miniMode;
    if (target && state.immersiveMode) {
      state.immersiveMode = false;
    }
    state.miniExpanded = false;
    try {
      const res = await bridge.request("window.setMiniMode", { enabled: target });
      state.miniMode = Boolean(res?.miniMode);
      if (typeof res?.miniPosition === "string") {
        state.miniPosition = normalizeMiniPosition(res.miniPosition);
      }
      if (typeof res?.maximized === "boolean") {
        syncWindowMaximizeIcon(res.maximized);
      }
      renderControlsAndStatus();
      renderActiveView();
    } catch (err) {
      showToast(err.message || "Mini-ventana disponible solo en la app de escritorio");
    }
  },
  async setMiniPosition(position) {
    const pos = normalizeMiniPosition(position);
    state.miniPosition = pos;
    renderControlsAndStatus();
    if (state.activeView === "settings") {
      renderActiveView();
    }
    try {
      const res = await bridge.request("window.setMiniPosition", { position: pos });
      if (typeof res?.miniPosition === "string") {
        state.miniPosition = normalizeMiniPosition(res.miniPosition);
        renderControlsAndStatus();
        if (state.activeView === "settings") {
          renderActiveView();
        }
      }
    } catch (err) {
      showToast(err.message || "No se pudo cambiar la posición de la mini-isla");
    }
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
  promotePlayedArtist(artistInput) {
    const rawName =
      artistInput && typeof artistInput === "object"
        ? String(artistInput.name || "").trim()
        : String(artistInput || "").trim();
    promoteFollowedArtistOnPlay(artistInput);
    if (rawName) {
      recordArtistInteraction(rawName, true);
    }
  },
  playPlaylist(pl, tracks, startIndex = 0) {
    if (!Array.isArray(tracks) || tracks.length === 0) return;
    if (pl?.id) {
      const idx = state.playlists.findIndex((p) => p.id === pl.id);
      if (idx >= 0) {
        const promoted = { ...state.playlists[idx], lastPlayedAt: new Date().toISOString() };
        if (idx > 0) {
          state.playlists = [promoted, ...state.playlists.filter((_, i) => i !== idx)];
          notify("playlists");
        } else {
          state.playlists[0] = promoted;
        }
      }
      bridge
        .request("playlists.touchPlayed", { id: pl.id })
        .then((res) => {
          if (Array.isArray(res?.playlists) && res.playlists.length > 0) {
            const curTop = state.playlists[0]?.id;
            const resTop = res.playlists[0]?.id;
            state.playlists = res.playlists;
            if (curTop !== resTop) {
              notify("playlists");
            }
          }
        })
        .catch(() => {});
    }
    player.playTrackList(tracks, startIndex, pl?.name || "Playlist");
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
    clearTimeout(artistBackfillTimer);
    const recommended = getRecommendedArtists(20);
    const missing = recommended
      .filter((item) => {
        const cached = state.artistSpotlights.get(item.query.toLowerCase());
        return !cached || !cached.thumbnailUrl;
      })
      .map((item) => item.query);

    if (missing.length === 0) {
      artistBackfillAttempts = 0;
      return;
    }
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
      const stillMissing = getRecommendedArtists(20).some((item) => {
        const cached = state.artistSpotlights.get(item.query.toLowerCase());
        return !cached || !cached.thumbnailUrl;
      });
      if (!stillMissing) {
        artistBackfillAttempts = 0;
      } else if (artistBackfillAttempts < 2) {
        artistBackfillAttempts += 1;
        artistBackfillTimer = setTimeout(() => {
          actions.loadHomeArtists();
        }, 1500);
      }
    } catch {
      if (artistBackfillAttempts < 2) {
        artistBackfillAttempts += 1;
        artistBackfillTimer = setTimeout(() => {
          actions.loadHomeArtists();
        }, 1800);
      }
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
    clearTimeout(recsBackfillTimer);
    const current = Array.isArray(state.recommendations) && state.recommendations.length > 0
      ? state.recommendations
      : DEFAULT_RECOMMENDATIONS;
    const missingItems = current.filter((r) => !r.thumbnailUrl);
    if (missingItems.length === 0) {
      recsBackfillAttempts = 0;
      state.homeRecsFetched = true;
      return;
    }
    if (recsFetchInFlight) return;
    recsFetchInFlight = true;
    try {
      const res = await bridge.request("remote.recommendations", {
        items: missingItems,
      });
      const resolved = Array.isArray(res?.recommendations) ? res.recommendations : [];
      if (resolved.length > 0) {
        const hitMap = new Map(resolved.filter((item) => item?.id).map((item) => [item.id, item]));
        state.recommendations = current.map((base) => {
          const hit = hitMap.get(base.id);
          if (!hit) return base;
          return {
            ...base,
            playlistId: hit.playlistId || base.playlistId || "",
            thumbnailUrl: hit.thumbnailUrl || base.thumbnailUrl || "",
          };
        });
      }
      const stillMissing = state.recommendations.some((r) => !r.thumbnailUrl);
      if (!stillMissing) {
        recsBackfillAttempts = 0;
        state.homeRecsFetched = true;
      } else if (recsBackfillAttempts < 3) {
        recsBackfillAttempts += 1;
        recsBackfillTimer = setTimeout(() => {
          actions.loadHomeRecommendations();
        }, 1600);
      } else {
        state.homeRecsFetched = true;
      }
    } catch {
      if (recsBackfillAttempts < 3) {
        recsBackfillAttempts += 1;
        recsBackfillTimer = setTimeout(() => {
          actions.loadHomeRecommendations();
        }, 1800);
      } else {
        state.homeRecsFetched = true;
      }
    } finally {
      recsFetchInFlight = false;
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
  async loadExploreDiscovery(force = false) {
    if (state.exploreLoading || (state.exploreLoaded && !force)) return;
    state.exploreLoading = true;
    if (state.activeView === "remote") notify("remote");
    try {
      const res = await bridge.request("remote.explore");
      state.exploreMoods = Array.isArray(res?.moods) ? res.moods : [];
      state.exploreGenres = Array.isArray(res?.genres) ? res.genres : [];
      state.exploreActiveParams = res?.activeParams || "";
      state.exploreActiveTitle = res?.activeTitle || "";
      state.explorePlaylists = Array.isArray(res?.playlists) ? res.playlists : [];
      state.exploreLoaded = state.exploreMoods.length > 0 || state.exploreGenres.length > 0;
    } catch {
      // Quiet fallback; Explorar view offers retry button
    } finally {
      state.exploreLoading = false;
      if (state.activeView === "remote") notify("remote");
    }
  },
  clearExploreCategory() {
    state.exploreActiveParams = "";
    state.exploreActiveTitle = "";
    state.explorePlaylists = [];
    notify("remote");
  },
  async dismissArtist(name) {
    const key = String(name || "").trim().toLowerCase();
    if (!key) return;
    if (!state.dismissedArtists.includes(key)) {
      const next = [...state.dismissedArtists, key].slice(0, 128);
      setDismissedItems(next, state.dismissedCards, true);
      actions.loadHomeArtists();
      try {
        await bridge.request("config.update", { dismissedArtists: next });
      } catch {
        // Session state already updated
      }
    }
  },
  async dismissCard(cardId) {
    const key = String(cardId || "").trim().toLowerCase();
    if (!key) return;
    if (!state.dismissedCards.includes(key)) {
      const next = [...state.dismissedCards, key].slice(0, 128);
      setDismissedItems(state.dismissedArtists, next, true);
      try {
        await bridge.request("config.update", { dismissedCards: next });
      } catch {
        // Session state already updated
      }
    }
  },
  async resetDismissedItems() {
    setDismissedItems([], [], true);
    actions.loadHomeArtists();
    showToast("Elementos ocultos restablecidos");
    try {
      await bridge.request("config.update", { dismissedArtists: [], dismissedCards: [] });
    } catch {
      // Session state already updated
    }
  },
  async selectExploreCategory(params, title) {
    if (!params) return;
    state.exploreActiveParams = params;
    state.exploreActiveTitle = title || "Selecciones";
    state.explorePlaylists = [];
    state.exploreLoading = true;
    notify("remote");
    try {
      const res = await bridge.request("remote.moodPlaylists", { params, title: state.exploreActiveTitle, limit: 12 });
      if (state.exploreActiveParams === params) {
        state.explorePlaylists = Array.isArray(res?.playlists) ? res.playlists : [];
      }
    } catch (err) {
      showToast(err.message || "No se pudieron cargar las listas de esta categoría.");
    } finally {
      if (state.exploreActiveParams === params) {
        state.exploreLoading = false;
        notify("remote");
      }
    }
  },
  async playExplorePlaylist(pl) {
    if (!pl?.playlistId) return;
    try {
      const res = await bridge.request("remote.playlist", {
        playlistId: pl.playlistId,
        query: pl.title || "",
        limit: 25,
      });
      const tracks = Array.isArray(res?.tracks) ? res.tracks : [];
      if (tracks.length > 0) {
        actions.playList(tracks, 0, pl.title || "Explorar");
      } else {
        showToast(`No se encontraron pistas en "${pl.title}"`);
      }
    } catch (err) {
      showToast(err.message || `No se pudo abrir "${pl.title}"`);
    }
  },
  async playAlbum(album, artistInfo = null) {
    if (!album?.browseId) return;
    try {
      const res = await bridge.request("remote.album", { browseId: album.browseId });
      const tracks = Array.isArray(res?.tracks) ? res.tracks : [];
      if (tracks.length > 0) {
        const resolvedArtist = artistInfo || state.activeArtistProfile?.artist || null;
        if (resolvedArtist) {
          actions.promotePlayedArtist(resolvedArtist);
        }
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
        actions.promotePlayedArtist({ name: query });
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
  async toggleFollowArtist(artist) {
    const name = String(artist?.name || "").trim();
    if (!name) return;
    const browseId = String(artist?.browseId || "").trim();
    const thumbnailUrl = String(artist?.thumbnailUrl || "").trim();
    const bidLower = browseId.toLowerCase();
    const nameLower = name.toLowerCase();

    const idx = state.followedArtists.findIndex((item) => {
      const ib = String(item.browseId || "").trim().toLowerCase();
      const iname = String(item.name || "").trim().toLowerCase();
      if (bidLower && ib) return bidLower === ib;
      return iname === nameLower;
    });

    let next;
    let following;
    if (idx >= 0) {
      next = state.followedArtists.filter((_, i) => i !== idx);
      following = false;
    } else {
      next = [{ name, browseId, thumbnailUrl }, ...state.followedArtists].slice(0, 32);
      following = true;
    }

    setFollowedArtists(next, true);
    try {
      const updatedCfg = await bridge.request("config.update", { followedArtists: next });
      if (Array.isArray(updatedCfg?.followedArtists)) {
        setFollowedArtists(updatedCfg.followedArtists, true);
      }
      showToast(following ? `Siguiendo a ${name}` : `Dejaste de seguir a ${name}`);
      if (following) {
        actions.loadHomeArtists();
      }
    } catch (err) {
      showToast(err.message || "No se pudo guardar artistas seguidos");
    }
  },
  async toggleFavorite(track) {
    const item = serializeTrackItem(track);
    if (!item) return;
    try {
      const res = await bridge.request("favorites.toggle", { item });
      if (Array.isArray(res?.favorites)) {
        setFavorites(res.favorites);
      }
      player._syncNowPlaying();
      showToast(res?.liked ? "Añadida a Favoritos" : "Quitada de Favoritos");
    } catch (err) {
      showToast(err.message || "No se pudo actualizar Favoritos");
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
        <div class="hero-actions" style="justify-content:flex-end;">
          <button id="pl-cancel" class="btn btn-ghost">Cancelar</button>
          <button id="pl-save" class="btn btn-primary">Crear</button>
        </div>
      `,
      (body, close) => {
        const nameInput = body.querySelector("#pl-name-input");
        const submit = async () => {
          const name = nameInput.value.trim();
          if (!name) return;
          const items = initialTrack ? [serializeTrackItem(initialTrack)].filter(Boolean) : [];
          const created = await bridge.request("playlists.create", {
            name,
            description: "",
            trackIds: items.map((i) => i.id),
            items,
          });
          state.playlists.push(created);
          close();
          notify("playlists");
          showToast(`Playlist "${created.name}" creada`);
        };
        body.querySelector("#pl-cancel").addEventListener("click", close);
        body.querySelector("#pl-save").addEventListener("click", submit);
        nameInput.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            submit();
          }
        });
        setTimeout(() => nameInput.focus(), 20);
      }
    );
  },
  openPlaylistSettingsModal(pl) {
    let draftCover = pl.coverImage || "";
    const resolvedTracks = resolvePlaylistTracks(pl);
    const previewUrl = draftCover
      ? (draftCover.startsWith("data:") ? draftCover : buildThumbUrl(draftCover))
      : ((resolvedTracks.find((t) => t?.thumbnailUrl)?.thumbnailUrl)
          ? buildThumbUrl(resolvedTracks.find((t) => t?.thumbnailUrl).thumbnailUrl)
          : "");

    openModal(
      "Ajustes de la playlist",
      `
        <div class="pl-settings-cover-row">
          <div id="pl-set-cover-preview" class="pl-cover-preview">
            ${
              previewUrl
                ? `<img src="${escapeHtml(previewUrl)}" alt="${escapeHtml(pl.name)}" />`
                : `<svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>`
            }
          </div>
          <div class="pl-cover-btns">
            <input id="pl-cover-file-input" type="file" accept="image/*" class="hidden" />
            <button id="pl-pick-cover-btn" class="btn btn-secondary btn-sm" type="button">Cambiar portada</button>
            <button id="pl-clear-cover-btn" class="btn btn-ghost btn-sm ${draftCover ? "" : "hidden"}" type="button">Quitar portada personalizada</button>
          </div>
        </div>
        <input id="pl-set-name" class="input-field" placeholder="Nombre de la playlist" value="${escapeHtml(pl.name)}" />
        <input id="pl-set-desc" class="input-field" placeholder="Descripción (opcional)" value="${escapeHtml(pl.description || "")}" />
        <div class="hero-actions" style="justify-content:flex-end;">
          <button id="pl-cancel" class="btn btn-ghost" type="button">Cancelar</button>
          <button id="pl-save" class="btn btn-primary" type="button">Guardar cambios</button>
        </div>
      `,
      (body, close) => {
        const fileInput = body.querySelector("#pl-cover-file-input");
        const pickBtn = body.querySelector("#pl-pick-cover-btn");
        const clearBtn = body.querySelector("#pl-clear-cover-btn");
        const previewBox = body.querySelector("#pl-set-cover-preview");
        const nameInput = body.querySelector("#pl-set-name");
        const descInput = body.querySelector("#pl-set-desc");

        pickBtn.addEventListener("click", () => fileInput.click());
        fileInput.addEventListener("change", async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          try {
            draftCover = await resizeImageFileToCoverDataUrl(file);
            previewBox.innerHTML = `<img src="${escapeHtml(draftCover)}" alt="Portada" />`;
            clearBtn.classList.remove("hidden");
          } catch (err) {
            showToast(err.message || "No se pudo cargar la imagen");
          }
        });

        clearBtn.addEventListener("click", () => {
          draftCover = "";
          previewBox.innerHTML = `<svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>`;
          clearBtn.classList.add("hidden");
        });

        body.querySelector("#pl-cancel").addEventListener("click", close);
        body.querySelector("#pl-save").addEventListener("click", async () => {
          const name = nameInput.value.trim();
          if (!name) return;
          const description = descInput.value.trim();
          const updated = await bridge.request("playlists.update", {
            id: pl.id,
            name,
            description,
            coverImage: draftCover,
          });
          const idx = state.playlists.findIndex((p) => p.id === pl.id);
          if (idx >= 0) state.playlists[idx] = updated;
          close();
          notify("playlists");
          showToast("Playlist actualizada");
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
            const trackKey = getTrackKey(track);
            if (trackKey && currentItems.some((item) => getTrackKey(item) === trackKey)) {
              close();
              showToast(`Esta canción ya está en "${pl.name}"`);
              return;
            }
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
  deletePlaylist(pl) {
    openModal(
      "Eliminar playlist",
      `
        <p style="margin:0;color:var(--text-secondary);line-height:1.5;">
          ¿Seguro que quieres eliminar la playlist <strong>${escapeHtml(pl.name)}</strong>? Esta acción no se puede deshacer.
        </p>
        <div class="hero-actions" style="justify-content:flex-end;">
          <button id="del-pl-cancel" class="btn btn-ghost">Cancelar</button>
          <button id="del-pl-confirm" class="btn btn-primary">Eliminar</button>
        </div>
      `,
      (body, close) => {
        body.querySelector("#del-pl-cancel").addEventListener("click", close);
        body.querySelector("#del-pl-confirm").addEventListener("click", async () => {
          try {
            await bridge.request("playlists.delete", { id: pl.id });
            state.playlists = state.playlists.filter((p) => p.id !== pl.id);
            if (state.activePlaylistId === pl.id) {
              actions.navigate("playlists");
            }
            close();
            notify("playlists");
            showToast(`Playlist "${pl.name}" eliminada`);
          } catch (err) {
            showToast(err.message || "No se pudo eliminar la playlist");
          }
        });
      }
    );
  },
};

function renderSidebarArtists() {
  const el = document.getElementById("sidebar-artists");
  if (!el) return;
  const list = Array.isArray(state.followedArtists) ? state.followedArtists : [];
  if (list.length === 0) {
    if (el.dataset.renderSig === "__empty__") return;
    el.dataset.renderSig = "__empty__";
    el.innerHTML = `<div class="sidebar-empty-hint">Sigue artistas para verlos aquí</div>`;
    return;
  }
  const activeKey = state.activeView === "artist" ? String(state.artistProfileKey || "").toLowerCase() : "";
  const nextSig = list
    .map((item) => {
      const name = String(item?.name || "").trim();
      const browseId = String(item?.browseId || "").trim();
      const artKey = (browseId ? `id:${browseId}` : `name:${name}`).toLowerCase();
      const spot = state.artistSpotlights.get(name.toLowerCase());
      const rawThumb = item?.thumbnailUrl || spot?.thumbnailUrl || "";
      const isActive =
        activeKey &&
        ((browseId && activeKey === browseId.toLowerCase()) || activeKey === name.toLowerCase());
      return `${artKey}|${name}|${rawThumb ? 1 : 0}|${isActive ? 1 : 0}`;
    })
    .join(";;");
  if (el.dataset.renderSig === nextSig) return;
  el.dataset.renderSig = nextSig;

  renderListWithFlip(el, "data-art-key", () => {
    el.innerHTML = list
      .map((item, idx) => {
        const name = String(item?.name || "").trim();
        const browseId = String(item?.browseId || "").trim();
        const artKey = (browseId ? `id:${browseId}` : `name:${name}`).toLowerCase();
        const spot = state.artistSpotlights.get(name.toLowerCase());
        const rawThumb = item?.thumbnailUrl || spot?.thumbnailUrl || "";
        const thumbUrl = rawThumb ? buildThumbUrl(rawThumb) : "";
        const isActive =
          activeKey &&
          ((browseId && activeKey === browseId.toLowerCase()) || activeKey === name.toLowerCase());
        return `
          <button class="sidebar-artist-item ${isActive ? "active" : ""}" data-art-idx="${idx}" data-art-key="${escapeHtml(artKey)}" type="button">
            <span class="sidebar-artist-avatar">
              ${
                thumbUrl
                  ? `<img src="${escapeHtml(thumbUrl)}" alt="" loading="lazy" />`
                  : `<img src="/assets/aether-icon.svg" alt="" style="width:14px;height:14px;opacity:0.75;" />`
              }
            </span>
            <span class="sidebar-artist-name">${escapeHtml(name)}</span>
          </button>
        `;
      })
      .join("");

    el.querySelectorAll(".sidebar-artist-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = list[Number(btn.dataset.artIdx)];
        if (item) {
          actions.openArtistProfile({ name: item.name, browseId: item.browseId || "" });
        }
      });
    });
  });
}

function renderSidebarPlaylists() {
  const el = document.getElementById("sidebar-playlists");
  if (!el) return;
  if (state.playlists.length === 0) {
    if (el.dataset.renderSig === "__empty__") return;
    el.dataset.renderSig = "__empty__";
    el.innerHTML = `<div class="sidebar-empty-hint">Sin playlists aún</div>`;
    return;
  }

  const nextSig = state.playlists
    .map((pl) => {
      const count = Array.isArray(pl.items) && pl.items.length > 0 ? pl.items.length : (pl.trackIds?.length || 0);
      const isActive = state.activeView === "playlist-detail" && state.activePlaylistId === pl.id ? 1 : 0;
      const coverKey = pl.coverImage
        ? pl.coverImage.slice(0, 32)
        : (resolvePlaylistTracks(pl).find((t) => t?.thumbnailUrl)?.thumbnailUrl || "").slice(-24);
      return `${pl.id}|${pl.name}|${count}|${coverKey}|${isActive}`;
    })
    .join(";;");
  if (el.dataset.renderSig === nextSig) return;
  el.dataset.renderSig = nextSig;

  renderListWithFlip(el, "data-pl-id", () => {
    el.innerHTML = state.playlists
      .map((pl) => {
        const count = Array.isArray(pl.items) && pl.items.length > 0 ? pl.items.length : (pl.trackIds?.length || 0);
        let coverUrl = "";
        if (pl.coverImage) {
          coverUrl = pl.coverImage.startsWith("data:") ? pl.coverImage : buildThumbUrl(pl.coverImage);
        } else {
          const firstThumb = resolvePlaylistTracks(pl).find((t) => t?.thumbnailUrl)?.thumbnailUrl || "";
          if (firstThumb) coverUrl = buildThumbUrl(firstThumb);
        }
        return `
          <button class="playlist-nav-item ${state.activeView === "playlist-detail" && state.activePlaylistId === pl.id ? "active" : ""}" data-pl-id="${escapeHtml(pl.id)}" type="button">
            <span class="sidebar-pl-cover">
              ${
                coverUrl
                  ? `<img src="${escapeHtml(coverUrl)}" alt="" loading="lazy" />`
                  : `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>`
              }
            </span>
            <span class="playlist-nav-name">${escapeHtml(pl.name)}</span>
            <span class="playlist-nav-count">${count}</span>
          </button>
        `;
      })
      .join("");
    el.querySelectorAll(".playlist-nav-item").forEach((btn) => {
      btn.addEventListener("click", () => actions.openPlaylist(btn.dataset.plId));
    });
  });
}

function renderControlsAndStatus() {
  const appEl = document.getElementById("app");
  const miniPos = normalizeMiniPosition(state.miniPosition);
  const isLateral = miniPos === "left" || miniPos === "right";
  appEl?.classList.toggle("immersive-mode", Boolean(state.immersiveMode));
  appEl?.classList.toggle("mini-mode", Boolean(state.miniMode));
  appEl?.classList.toggle("mini-expanded", Boolean(state.miniMode && state.miniExpanded));
  appEl?.classList.toggle("mini-pos-lateral", isLateral);
  appEl?.classList.toggle("mini-pos-left", miniPos === "left");
  appEl?.classList.toggle("mini-pos-right", miniPos === "right");
  appEl?.classList.toggle("mini-pos-top", !isLateral);
  appEl?.classList.toggle("view-home", state.activeView === "home");
  appEl?.classList.toggle("view-pomodoro", state.activeView === "pomodoro");

  const artFolder = document.getElementById("sidebar-artists-folder");
  artFolder?.classList.toggle("is-collapsed", Boolean(state.sidebarArtistsCollapsed));
  document.getElementById("btn-toggle-sidebar-artists")?.setAttribute("aria-expanded", String(!state.sidebarArtistsCollapsed));

  const plFolder = document.getElementById("sidebar-playlists-folder");
  plFolder?.classList.toggle("is-collapsed", Boolean(state.sidebarPlaylistsCollapsed));
  document.getElementById("btn-toggle-sidebar-playlists")?.setAttribute("aria-expanded", String(!state.sidebarPlaylistsCollapsed));

  document.querySelectorAll(".nav-item").forEach((btn) => {
    const view = btn.dataset.view;
    const isActive =
      view === state.activeView || (view === "playlists" && state.activeView === "playlist-detail");
    btn.classList.toggle("active", isActive);
  });

  document
    .getElementById("player-bar")
    ?.classList.toggle("view-principal", state.activeView === "now-playing");

  const miniBtn = document.getElementById("btn-player-mini");
  miniBtn?.classList.toggle("active", Boolean(state.miniMode));
  miniBtn?.setAttribute("aria-pressed", String(Boolean(state.miniMode)));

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
}

function renderActiveView() {
  const container = document.getElementById("view-container");
  if (state.activeView !== "pomodoro") {
    destroyPomodoroView();
  }
  if (state.activeView !== "settings") {
    destroySettingsDecor();
  }
  if (state.activeView === "remote") {
    renderRemoteView(container, actions);
  } else if (state.activeView === "artist") {
    renderArtistView(container, actions);
  } else if (state.activeView === "library") {
    renderLibraryView(container, actions);
  } else if (state.activeView === "favorites") {
    renderFavoritesView(container, actions);
  } else if (state.activeView === "pomodoro") {
    renderPomodoroView(container, actions);
  } else if (state.activeView === "settings") {
    renderSettingsView(container, actions);
  } else if (state.activeView === "playlists" || state.activeView === "playlist-detail") {
    renderPlaylistsView(container, actions);
  } else if (state.activeView === "now-playing") {
    renderNowPlayingView(container, actions);
  } else {
    renderHomeView(container, actions);
  }
}

function renderAll(reason) {
  if (reason === "home-artists" || reason === "followed-artists" || reason === "dismissed") {
    renderSidebarArtists();
    if (state.activeView === "home") {
      renderActiveView();
    } else if (reason === "followed-artists" && state.activeView === "artist") {
      renderActiveView();
    } else if (reason === "dismissed" && state.activeView === "settings") {
      renderActiveView();
    }
    return;
  }

  if (reason === "playlists") {
    renderSidebarPlaylists();
    if (state.activeView === "playlists" || state.activeView === "playlist-detail") {
      renderActiveView();
    }
    return;
  }

  if (reason === "favorites") {
    player._syncNowPlaying();
  }
  renderControlsAndStatus();
  renderSidebarArtists();
  renderSidebarPlaylists();
  renderActiveView();
  if (reason === "track-changed") {
    const cur = getCurrentTrack();
    if (cur?.artist) {
      actions.promotePlayedArtist({ name: cur.artist });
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
    maxBtn.setAttribute("aria-label", isMaximized ? "Restaurar" : "Maximizar");
  }
}

function wireEvents() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      hideSuggestions();
      actions.navigate(btn.dataset.view);
    });
  });

  document.getElementById("btn-brand-home")?.addEventListener("click", () => {
    hideSuggestions();
    actions.navigate("home");
  });
  document.getElementById("btn-toggle-sidebar-artists")?.addEventListener("click", () => {
    state.sidebarArtistsCollapsed = !state.sidebarArtistsCollapsed;
    renderControlsAndStatus();
  });
  document.getElementById("btn-toggle-sidebar-playlists")?.addEventListener("click", () => {
    state.sidebarPlaylistsCollapsed = !state.sidebarPlaylistsCollapsed;
    renderControlsAndStatus();
  });
  document.getElementById("btn-sidebar-playlists-nav")?.addEventListener("click", () => {
    hideSuggestions();
    actions.navigate("playlists");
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

  document.getElementById("btn-sidebar-new-playlist").addEventListener("click", () => actions.openCreatePlaylistModal());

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
  document.getElementById("lily-boot-close")?.addEventListener("click", () => {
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

  document.getElementById("btn-player-like")?.addEventListener("click", () => {
    const cur = getCurrentTrack();
    if (cur) actions.toggleFavorite(cur);
  });

  document.getElementById("btn-player-mini")?.addEventListener("click", actions.toggleMiniMode);

  const setMiniExpandedState = async (expanded) => {
    clearTimeout(miniHoverCollapseTimer);
    miniHoverCollapseTimer = null;
    if (!state.miniMode) return;
    if (state.miniExpanded === expanded) return;
    state.miniExpanded = expanded;
    renderControlsAndStatus();
    try {
      await bridge.request("window.setMiniExpanded", { expanded });
    } catch {
      // Ignore outside desktop window
    }
  };

  const scheduleMiniCollapse = () => {
    if (!state.miniMode) return;
    clearTimeout(miniHoverCollapseTimer);
    miniHoverCollapseTimer = setTimeout(() => {
      if (!player._seeking && !miniHoverDragging) {
        setMiniExpandedState(false);
      }
    }, 280);
  };

  document.documentElement.addEventListener("pointerenter", () => {
    if (state.miniMode) {
      setMiniExpandedState(true);
    }
  });
  document.documentElement.addEventListener("pointerleave", scheduleMiniCollapse);
  window.addEventListener("blur", scheduleMiniCollapse);

  const playerBarEl = document.getElementById("player-bar");
  playerBarEl?.addEventListener("pointerenter", () => {
    if (state.miniMode) {
      setMiniExpandedState(true);
    }
  });
  playerBarEl?.addEventListener("mousedown", (ev) => {
    if (!state.miniMode || ev.button !== 0) return;
    if (ev.target.closest("button, input, .track-art, .track-meta")) return;
    miniHoverDragging = true;
    setTimeout(() => {
      miniHoverDragging = false;
    }, 900);
    bridge.request("window.drag").catch(() => {});
  });
  window.addEventListener("mouseup", () => {
    miniHoverDragging = false;
  });

  const openExpandedSong = async () => {
    if (!getCurrentTrack()) return;
    if (state.miniMode) {
      await actions.toggleMiniMode();
    }
    if (state.activeView !== "now-playing") {
      actions.navigate("now-playing");
    }
  };
  document.querySelector(".player-left .track-art")?.addEventListener("click", openExpandedSong);
  document.querySelector(".player-left .track-meta")?.addEventListener("click", openExpandedSong);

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

  window.addEventListener("focus", () => {
    mainWindowForeground = !state.miniMode && !document.hidden;
  });

  window.addEventListener("blur", () => {
    mainWindowForeground = false;
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      mainWindowForeground = false;
    }
  });

  window.addEventListener(
    "keydown",
    (ev) => {
      const isSpace = ev.code === "Space" || ev.key === " ";
      if (isSpace) {
        if (!canHandleMainSpaceShortcut(ev)) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        if (!ev.repeat) {
          player.togglePlayPause();
        }
        return;
      }

      if (ev.key === "Escape") {
        const backdrop = document.getElementById("modal-backdrop");
        if (backdrop && !backdrop.classList.contains("hidden")) {
          closeModal();
          return;
        }
        if (state.immersiveMode) {
          ev.preventDefault();
          actions.toggleImmersiveMode();
          return;
        }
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
      if (isSpace) {
        if (!canHandleMainSpaceShortcut(ev)) {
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
  pomodoro.init(({ finishedMode, pauseMusic, focusMinutes, breakMinutes }) => {
    if (finishedMode === "focus") {
      showToast(`Enfoque completado (${focusMinutes} min) — Descanso de ${breakMinutes} min`);
      if (pauseMusic && state.isPlaying) {
        player.togglePlayPause();
      }
    } else {
      showToast(`Descanso completado (${breakMinutes} min) — Listo para otro bloque`);
    }
  });
  pomodoro.subscribe((snap) => syncPomodoroUi(snap));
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
      lilyEngineReady = true;
      if (internetState === "online") {
        if (lilyUpdaterReady) {
          startInitialPreloadAndDismiss(false);
        } else {
          actions.loadHomeArtists();
          actions.loadHomeRecommendations();
          actions.loadExploreDiscovery();
        }
      }
    } else if (payload?.state === "error" || payload?.state === "unavailable") {
      lilyEngineReady = true;
      lilyUpdaterReady = true;
      if (internetState === "online") {
        dismissSplashOnce();
        state.homeArtistsFetched = true;
        state.homeRecsFetched = true;
        notify("home-artists");
      }
    }
  });

  bridge.on("library.updated", (payload) => {
    if (payload && Array.isArray(payload.tracks)) {
      setTracks(payload.tracks, payload.folder);
    }
  });

  bridge.on("window.state", (payload) => {
    if (!payload) return;
    let shouldRenderControls = false;
    if (typeof payload.maximized === "boolean") {
      syncWindowMaximizeIcon(payload.maximized);
    }
    if (typeof payload.miniPosition === "string") {
      const nextPos = normalizeMiniPosition(payload.miniPosition);
      if (nextPos !== state.miniPosition) {
        state.miniPosition = nextPos;
        shouldRenderControls = true;
      }
    }
    if (typeof payload.miniMode === "boolean") {
      if (payload.miniMode) {
        mainWindowForeground = false;
      }
      if (payload.miniMode !== state.miniMode) {
        state.miniMode = payload.miniMode;
        shouldRenderControls = true;
      }
    }
    if (shouldRenderControls) {
      renderControlsAndStatus();
      if (state.activeView === "settings") {
        renderActiveView();
      }
    }
  });

  bridge.on("window.focus", (payload) => {
    mainWindowForeground = Boolean(payload?.active) && !Boolean(payload?.miniMode);
  });

  try {
    const [info, lib, pls, favs] = await Promise.all([
      bridge.request("app.info"),
      bridge.request("library.list"),
      bridge.request("playlists.list"),
      bridge.request("favorites.list"),
    ]);

    state.appInfo = info;
    state.launchAtStartup = Boolean(info?.launchAtStartup);
    if (info?.window) {
      syncWindowMaximizeIcon(Boolean(info.window.maximized));
      state.miniMode = Boolean(info.window.miniMode);
      if (typeof info.window.miniPosition === "string") {
        state.miniPosition = normalizeMiniPosition(info.window.miniPosition);
      }
    }
    if (info?.config) {
      state.shuffle = Boolean(info.config.shuffle);
      state.repeatMode = info.config.repeatMode || "off";
      state.autoplay = info.config.autoplay !== undefined ? Boolean(info.config.autoplay) : true;
      state.volume = Number.isFinite(info.config.volume) ? info.config.volume : 0.85;
      state.downloadPauseSec = Number.isFinite(info.config.downloadPauseSec) ? info.config.downloadPauseSec : 5;
      if (typeof info.config.miniPosition === "string") {
        state.miniPosition = normalizeMiniPosition(info.config.miniPosition);
      }
      applyTheme(info.config.theme || "aether-violet");
      state.recentArtists = (Array.isArray(info.config.recentArtists) ? info.config.recentArtists : []).filter((a) =>
        isRealArtistName(a)
      );
      setFollowedArtists(info.config.followedArtists || [], false);
      setDismissedItems(info.config.dismissedArtists || [], info.config.dismissedCards || [], false);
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
    setFavorites(favs?.favorites || []);
    player._syncNowPlaying();
    renderAll("init");

    if (info?.engine?.ready || info?.engine?.state === "ready") {
      lilyEngineReady = true;
    }

    await verifyStartupConnectivity(false);
    if (internetState === "online" && !lilyEngineReady) {
      // Safety fallback if engine event takes too long after connectivity succeeds
      setTimeout(() => {
        if (internetState === "online" && (!state.homeArtistsFetched || !state.homeRecsFetched)) {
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
