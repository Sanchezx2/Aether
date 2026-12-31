import { normalizeAetherThemeId } from "./aetherSubthemes.js";
import { bridge } from "./bridge.js";
import { createLilySplash, previewAetherSplash } from "./lilySplash.js";
import { player } from "./player.js";
import { pomodoro } from "./pomodoro.js";
import { flushSessionPulse } from "./sessionPulse.js";
import {
  DEFAULT_RECOMMENDATIONS,
  DEFAULT_SEED_ARTISTS,
  THEME_PRESETS,
  UMBRA_THEME_ENABLED,
  bindRemoteImages,
  buildThumbUrl,
  clearSearchHistory,
  extractPrimaryArtist,
  extractReleaseArtistName,
  filterDiverseRelatedTracks,
  formatTime,
  getCurrentTrack,
  getRecommendedArtists,
  getTrackKey,
  hydrateHomeCache,
  hydrateSearchHistoryFromConfig,
  isClassicShelfTheme,
  isRealArtistName,
  isThumbLoaded,
  isUmbraTheme,
  loadStartupMode,
  markThumbLoaded,
  mergeExploreCategoryCovers,
  notify,
  promoteVisibleImages,
  recordSearchQuery,
  removeSearchQuery,
  resolvePlaylistTracks,
  retryFailedRemoteImages,
  rotateExploreCategoryCovers,
  saveHomeCache,
  saveLastSeenChangelogVersion,
  saveStartupMode,
  saveUmbra16DefaultApplied,
  serializeTrackItem,
  setDismissedItems,
  setFavorites,
  setFollowedArtists,
  setPlaylists,
  setSearchHistoryPersister,
  setTracks,
  state,
  subscribe,
  usesEditorialViews,
} from "./state.js";
import { renderAlbumView } from "./views/albumView.js";
import { closeArtistBioDrawer, renderArtistView } from "./views/artistView.js";
import { renderFavoritesView } from "./views/favoritesView.js";
import {
  collectUmbraVisibleCoverUrls,
  isUmbraHomeIncomplete,
  notifyUmbraEngineReady,
  preloadUmbraHome,
  renderHomeView,
} from "./views/homeView.js";
import { renderLibraryView } from "./views/libraryView.js";
import { previewTurntableSeek, renderNowPlayingView } from "./views/nowPlayingView.js";
import { renderPlaylistsView } from "./views/playlistsView.js";
import { renderRemoteView, setUmbraExploreSubView } from "./views/remoteView.js";
import { renderSettingsView } from "./views/settingsView.js";
import { renderPomodoroView, syncPomodoroBackdrop, syncPomodoroPageUi } from "./views/pomodoroView.js";
import { destroySettingsDecor } from "./settingsDecor.js";
import { getAppVersion, syncBrandFromAppInfo } from "./brand.js";
import {
  loadOnboardingCompletedVersion,
  loadSkipIntro,
  runStartupOnboardingHook,
  saveOnboardingCompletedVersion,
  saveSkipIntro,
} from "./onboardingHook.js";
import { applyTrackBackdrop, clearDynamicSongTheme, syncStartupThemePalette } from "./theme.js";
import {
  applyLiquidViewStagger,
  clearLiquidContainerState,
  initLiquidGlassResizeObserver,
  isAetherBaseTheme,
  syncLiquidListDroplets,
  syncLiquidTabPills,
  syncUnifiedSidebarDroplet,
} from "./liquidGlass.js";
import { collectLocalFuzzyMatches, normalizeSearchText } from "./searchFuzzy.js";
import {
  getCurrentNewsId,
  hasUnreadWhatsNew,
  isWhatsNewOpen,
  openWhatsNewModal,
  shouldShowWhatsNew,
} from "./whatsNew.js";

let lilySplash = null;
try {
  const cachedTheme = localStorage.getItem("aether.theme");
  if (cachedTheme) {
    applyTheme(cachedTheme);
  }
} catch {
  // Ignore localStorage unavailability
}
syncUmbraBrandVersion();
lilySplash = createLilySplash(state.theme || "aether-violet");
lilySplash.setTask?.("init", { tag: "INIT", label: "Verificando entorno...", status: "running" });
const bootT0 = performance.now();
window.__aetherBootPerf = { mode: state.startupMode, stages: {} };
let isBootstrappingState = false;
let lilyMinDoneAt = performance.now() + (state.startupMode === "fast" ? 240 : 750);
let lilyEngineReady = false;
let lilyUpdaterReady = false;
let lilyPreloadStarted = false;
let lilyDismissScheduled = false;
let internetState = "checking"; // checking | online | offline
let connectivityCheckInFlight = false;
let startupProbeSeq = 0;
let updaterFallbackBootTimer = null;
let maxSplashBootTimer = null;
let splashWatchdogTimer = null;
const UMBRA_FULL_BOOT_PRELOAD_MAX_MS = 22000;
const STANDARD_FULL_BOOT_PRELOAD_MAX_MS = 12000;

function markBootPerf(stage, detail = "") {
  const ms = Math.round(performance.now() - bootT0);
  try {
    if (window.__aetherBootPerf?.stages) {
      window.__aetherBootPerf.stages[stage] = ms;
    }
  } catch {
    // Non-fatal
  }
  logBoot(`perf:${stage}`, `${ms}ms${detail ? ` | ${detail}` : ""}`);
}

function logBoot(stage, detail = "") {
  try {
    bridge.request("system.logBoot", { stage: String(stage || ""), detail: String(detail || "").slice(0, 320) }).catch(() => {});
  } catch {
    // Non-fatal
  }
}

function clearOnlineBootTimers() {
  clearTimeout(updaterFallbackBootTimer);
  clearTimeout(maxSplashBootTimer);
  clearTimeout(splashWatchdogTimer);
  updaterFallbackBootTimer = null;
  maxSplashBootTimer = null;
  splashWatchdogTimer = null;
}

function showSplashRetryOrOffline(title, message, reason) {
  clearOnlineBootTimers();
  logBoot("splash:error", `${title} | ${reason}`);
  if (lilyDismissScheduled) {
    state.offlineMode = true;
    state.offlineReason = reason;
    renderControlsAndStatus();
    showToast(`Sin conexión · ${reason}`);
    return;
  }
  lilySplash.showOfflineError({
    title,
    message,
    onRetry: () => retryBootAndEngine(),
    onEnterOffline: () => enterOfflineMode(reason),
  });
}

async function retryBootAndEngine() {
  lilySplash.setRetrying("Reiniciando motor y comprobando conexión...");
  logBoot("splash:retry", "user clicked retry");
  try {
    const eng = await bridge.request("engine.status");
    if (eng?.state === "error" || eng?.state === "unavailable") {
      await bridge.request("engine.restart");
    }
  } catch {
    // Continue to readiness probe
  }
  await verifyStartupReadiness(true);
  window.addEventListener("aether:artist-thumb-failed", (ev) => {
    const rawName = String(ev?.detail?.name || "").trim();
    if (!rawName || state.offlineMode) return;
    const key = rawName.toLowerCase();
    const existing = state.artistSpotlights.get(key);
    if (existing) {
      existing.thumbnailUrl = "";
    }
    if (Array.isArray(state.followedArtists)) {
      for (const fa of state.followedArtists) {
        if (String(fa?.name || "").trim().toLowerCase() === key) {
          fa.thumbnailUrl = "";
        }
      }
    }
    actions.loadHomeArtists();
  });

  startSplashWatchdog();
}

function startSplashWatchdog() {
  clearTimeout(splashWatchdogTimer);
  splashWatchdogTimer = setTimeout(async () => {
    if (lilyDismissScheduled) return;
    if (state.startupMode !== "fast" && lilyPreloadStarted && internetState === "online" && lilyEngineReady) {
      return;
    }
    logBoot(
      "splash:watchdog",
      `internet=${internetState} engineReady=${lilyEngineReady} preload=${lilyPreloadStarted}`
    );
    try {
      const eng = await Promise.race([
        bridge.request("engine.status"),
        new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (eng?.ready || eng?.state === "ready") {
        lilyEngineReady = true;
        if (internetState === "online") {
          dismissSplashOnce();
          return;
        }
      }
      const errDetail = eng?.error ? ` (${eng.error})` : "";
      showSplashRetryOrOffline(
        "El motor de audio no respondió a tiempo",
        `El arranque tardó más de lo esperado${errDetail}. Puedes reintentar o entrar en modo sin conexión.`,
        eng?.error || "Motor de audio no disponible"
      );
    } catch {
      showSplashRetryOrOffline(
        "No se pudo completar el inicio",
        "El motor de audio no respondió. Puedes reintentar o entrar en modo sin conexión.",
        "Motor de audio no disponible"
      );
    }
  }, 7000);
}

function dismissSplashOnce(allowOffline = false, { immediate = false } = {}) {
  if (!allowOffline && !immediate && internetState !== "online") return;
  if (lilyDismissScheduled) return;
  lilyDismissScheduled = true;
  clearOnlineBootTimers();
  markBootPerf("splashDismiss", `immediate=${immediate} allowOffline=${allowOffline} internet=${internetState} engineReady=${lilyEngineReady}`);
  logBoot("splash:dismiss", `allowOffline=${allowOffline} immediate=${immediate} internet=${internetState} engineReady=${lilyEngineReady}`);
  const waitMs = allowOffline || immediate ? 0 : Math.max(0, lilyMinDoneAt - performance.now());
  setTimeout(() => {
    lilySplash.dismiss();
    if (!allowOffline && !state.offlineMode) {
      scheduleAutoAppUpdateCheck();
    }
    setTimeout(async () => {
      const currentVersion = state.appInfo?.version || state.appUpdate?.currentVersion || getAppVersion();
      await runStartupOnboardingHook({
        currentVersion,
        completedVersion: state.onboardingCompletedVersion || loadOnboardingCompletedVersion(),
        skipIntro: Boolean(state.skipIntro || loadSkipIntro()),
        miniMode: Boolean(state.miniMode),
        onComplete: ({ version, skipIntro }) => {
          state.onboardingCompletedVersion = version;
          if (skipIntro) state.skipIntro = true;
          bridge.request("config.update", {
            onboardingCompletedVersion: version,
            skipIntro: Boolean(state.skipIntro),
          }).catch(() => {});
        },
      });
      maybeShowWhatsNewOnStartup();
    }, 280);
  }, waitMs);
}

let whatsNewCheckedThisBoot = false;
let whatsNewConfigLoaded = false;

function syncWhatsNewBellIndicator() {
  const btn = document.getElementById("btn-whats-new-indicator");
  if (!btn) return;
  if (!whatsNewConfigLoaded) {
    btn.classList.remove("has-unread");
    btn.title = "Novedades";
    btn.setAttribute("aria-label", "Novedades");
    return;
  }
  const currentNewsId = getCurrentNewsId(state.appInfo?.version || state.appUpdate?.currentVersion || getAppVersion());
  const hasUnread = hasUnreadWhatsNew({
    currentVersion: currentNewsId,
    lastSeenVersion: state.lastSeenChangelogVersion,
    appUpdateStatus: state.appUpdate?.status,
  });
  btn.classList.toggle("has-unread", hasUnread);
  btn.title = hasUnread ? "Novedades sin leer" : "Novedades";
  btn.setAttribute("aria-label", hasUnread ? "Novedades sin leer" : "Novedades");
}

function markWhatsNewAsRead(version) {
  const newsId = getCurrentNewsId(version);
  if (!newsId) return;
  state.lastSeenChangelogVersion = newsId;
  saveLastSeenChangelogVersion(newsId);
  bridge.request("config.update", { lastSeenChangelogVersion: newsId }).catch(() => {});
  syncWhatsNewBellIndicator();
}

function maybeShowWhatsNewOnStartup() {
  syncWhatsNewBellIndicator();
  if (whatsNewCheckedThisBoot || state.miniMode || isWhatsNewOpen()) return;
  whatsNewCheckedThisBoot = true;
  const currentVersion = state.appInfo?.version || state.appUpdate?.currentVersion || getAppVersion();
  const shouldOpen = shouldShowWhatsNew({
    currentVersion,
    lastSeenVersion: state.lastSeenChangelogVersion,
    appUpdateStatus: state.appUpdate?.status,
  });
  if (!shouldOpen) return;
  markWhatsNewAsRead(currentVersion);
  openWhatsNewModal({
    currentVersion,
    releaseNotes: state.appUpdate?.releaseNotes || "",
    onDismiss: (dismissedVer) => markWhatsNewAsRead(dismissedVer),
  });
}

function enterOfflineMode(reason = "Modo sin conexión") {
  startupProbeSeq += 1;
  connectivityCheckInFlight = false;
  internetState = "offline";
  state.offlineMode = true;
  state.offlineReason = reason;
  state.homeArtistsFetched = true;
  state.homeRecsFetched = true;
  clearOnlineBootTimers();
  dismissSplashOnce(true);
  renderControlsAndStatus();
  renderActiveView();
  showToast("Modo sin conexión activo · Cargando datos locales");
}

function preloadImageUrls(urls, timeoutMs = 1400, onProgress = null) {
  const unique = [...new Set((urls || []).filter((u) => typeof u === "string" && u.length > 0 && !isThumbLoaded(u)))].slice(0, 48);
  if (unique.length === 0) {
    onProgress?.(1, 1);
    return Promise.resolve();
  }
  const deadline = Date.now() + Math.max(200, timeoutMs);
  onProgress?.(0, unique.length);
  return new Promise((resolve) => {
    let settled = false;
    let remaining = unique.length;
    let completed = 0;
    const activeEntries = [];
    const retryTimers = [];
    const cleanup = () => {
      while (retryTimers.length > 0) {
        clearTimeout(retryTimers.pop());
      }
      for (const entry of activeEntries) {
        entry.img.onload = null;
        entry.img.onerror = null;
      }
      activeEntries.length = 0;
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);

    const loadOne = (url, attempt = 0) => {
      if (settled) return;
      const img = new Image();
      img.decoding = "async";
      const entry = { img };
      activeEntries.push(entry);
      const sep = url.includes("?") ? "&" : "?";
      const targetSrc = attempt > 0 ? `${url}${sep}_r=pre${attempt}` : url;
      const done = () => {
        if (settled) return;
        img.onload = null;
        img.onerror = null;
        remaining -= 1;
        completed += 1;
        onProgress?.(completed, unique.length);
        if (remaining <= 0) finish();
      };
      img.onload = () => {
        markThumbLoaded(url);
        if (typeof img.decode === "function") {
          img.decode().then(done, done);
        } else {
          done();
        }
      };
      img.onerror = () => {
        if (settled) return;
        img.onload = null;
        img.onerror = null;
        if (attempt < 1 && deadline - Date.now() > 400) {
          const rt = setTimeout(() => loadOne(url, attempt + 1), 250);
          retryTimers.push(rt);
        } else {
          done();
        }
      };
      img.src = targetSrc;
    };

    for (const url of unique) {
      loadOne(url, 0);
    }
  });
}

function waitForVisiblePrincipalCovers(root, timeoutMs = 4500, onProgress = null) {
  if (!root || timeoutMs <= 120) {
    return Promise.resolve();
  }
  const startMs = performance.now();
  promoteVisibleImages(root, { forceAll: false });

  const vc = document.getElementById("view-container");
  const vcRect = vc ? vc.getBoundingClientRect() : null;
  const fallbackSectionSel = ".umbra-hero, .umbra-quick-section, .umbra-releases-section, .umbra-rank-section, .home-quick-grid, .home-releases-grid";
  const allImgs = Array.from(root.querySelectorAll("img[data-remote-img], .umbra-hero-portrait, .umbra-hero-bg-blur"));
  const candidates = allImgs.filter((img) => {
    if (!img || !img.isConnected) return false;
    const rect = img.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return Boolean(img.closest(fallbackSectionSel));
    }
    if (!vcRect) return true;
    return rect.bottom >= vcRect.top - 120 && rect.top <= vcRect.bottom + 260;
  });

  const isSettled = (img) =>
    !img.isConnected ||
    img.dataset.fallbackApplied === "1" ||
    img.classList.contains("aether-fallback-mark") ||
    (Boolean(img.getAttribute("src")) && img.complete && img.naturalWidth > 0);

  const countSettled = () => candidates.reduce((acc, img) => acc + (isSettled(img) ? 1 : 0), 0);

  const initialSettled = countSettled();
  onProgress?.(initialSettled, candidates.length);
  if (candidates.length === 0 || initialSettled === candidates.length) {
    markBootPerf("fullCoversReady", `settled=${candidates.length}/${candidates.length} elapsed=${Math.round(performance.now() - startMs)}ms`);
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let finished = false;
    const listeners = [];
    let checkTimer = null;
    let retryTimer = null;
    let capTimer = null;

    const finish = () => {
      if (finished) return;
      finished = true;
      if (checkTimer) clearInterval(checkTimer);
      if (retryTimer) clearTimeout(retryTimer);
      if (capTimer) clearTimeout(capTimer);
      for (const { img, fn } of listeners) {
        img.removeEventListener("load", fn);
        img.removeEventListener("error", fn);
      }
      listeners.length = 0;
      const settledCount = countSettled();
      onProgress?.(settledCount, candidates.length);
      markBootPerf("fullCoversReady", `settled=${settledCount}/${candidates.length} elapsed=${Math.round(performance.now() - startMs)}ms`);
      resolve();
    };

    const checkAll = () => {
      const current = countSettled();
      onProgress?.(current, candidates.length);
      if (current === candidates.length) {
        finish();
      }
    };

    for (const img of candidates) {
      if (isSettled(img)) continue;
      const fn = () => checkAll();
      img.addEventListener("load", fn);
      img.addEventListener("error", fn);
      listeners.push({ img, fn });
    }

    checkTimer = setInterval(checkAll, 120);
    retryTimer = setTimeout(() => {
      if (!finished) {
        promoteVisibleImages(root, { forceAll: false });
        retryFailedRemoteImages();
      }
    }, Math.min(1800, Math.floor(timeoutMs / 2)));
    capTimer = setTimeout(finish, timeoutMs);
  });
}

const BG_MAX_CONCURRENCY = 2;
const _bgQueue = [];
const _bgPendingKeys = new Set();
let _bgRunning = 0;

function scheduleIdle(cb, timeoutMs = 1500) {
  if (typeof window.requestIdleCallback === "function") {
    return window.requestIdleCallback(cb, { timeout: timeoutMs });
  }
  return setTimeout(cb, Math.min(timeoutMs, 180));
}

function _pumpBackgroundQueue() {
  while (_bgRunning < BG_MAX_CONCURRENCY && _bgQueue.length > 0) {
    if (state.isBuffering) {
      setTimeout(_pumpBackgroundQueue, 350);
      return;
    }
    const task = _bgQueue.shift();
    if (!task) continue;
    _bgRunning += 1;
    Promise.resolve()
      .then(() => task.fn())
      .catch(() => {})
      .finally(() => {
        _bgPendingKeys.delete(task.key);
        _bgRunning = Math.max(0, _bgRunning - 1);
        _pumpBackgroundQueue();
      });
  }
}

function enqueueBackgroundTask(key, fn, { delayMs = 0, idleTimeoutMs = 1500 } = {}) {
  if (!key || typeof fn !== "function" || _bgPendingKeys.has(key)) return;
  _bgPendingKeys.add(key);
  const dispatch = () => {
    scheduleIdle(() => {
      _bgQueue.push({ key, fn });
      _pumpBackgroundQueue();
    }, idleTimeoutMs);
  };
  if (delayMs > 0) {
    setTimeout(dispatch, delayMs);
  } else {
    dispatch();
  }
}

async function startInitialPreloadAndDismiss(forceUpdater = false) {
  if (internetState !== "online") return;
  if (forceUpdater) {
    lilyUpdaterReady = true;
  }
  if (lilyPreloadStarted) return;
  if (!lilyEngineReady) return;

  lilyPreloadStarted = true;
  notifyUmbraEngineReady();
  const useEditorial = usesEditorialViews();
  const isFullBoot = state.startupMode !== "fast";
  markBootPerf("bgRefreshStart", `mode=${isFullBoot ? "full" : "fast"}`);

  if (!isFullBoot) {
    lilySplash.setTask?.("sync", { tag: "SYNC", label: "Arranque rápido listo", percent: 100, status: "done" });
    if (!lilyDismissScheduled) {
      lilySplash.setStatus("Abriendo Aether...");
      dismissSplashOnce(false, { immediate: true });
    }
    if (useEditorial) {
      enqueueBackgroundTask("umbra-preload", () => preloadUmbraHome({ maxWaitMs: 12000 }), { delayMs: 60 });
    }
    enqueueBackgroundTask("home-artists", () => actions.loadHomeArtists(), { delayMs: 60 });
    enqueueBackgroundTask("home-recs", () => actions.loadHomeRecommendations(), { delayMs: 320 });
    enqueueBackgroundTask("followed-releases", () => actions.loadFollowedReleases(), { delayMs: 320 });
    enqueueBackgroundTask("explore-discovery", () => actions.loadExploreDiscovery(), { delayMs: 950 });
    return;
  }

  const fullBudgetMs = useEditorial ? UMBRA_FULL_BOOT_PRELOAD_MAX_MS : STANDARD_FULL_BOOT_PRELOAD_MAX_MS;
  const preloadDeadline = Date.now() + fullBudgetMs;
  lilySplash.setStatus(useEditorial ? "Preparando novedades y portadas..." : "Cargando portadas visibles...");

  try {
    const rawTasks = [
      actions.loadHomeArtists(),
      actions.loadHomeRecommendations(),
      actions.loadFollowedReleases(),
      actions.loadExploreDiscovery(),
    ];
    if (useEditorial) {
      rawTasks.push(preloadUmbraHome({ maxWaitMs: 14000 }));
    }
    let syncDone = 0;
    const totalSync = rawTasks.length;
    lilySplash.setTask?.("sync", {
      tag: "SYNC",
      label: "Cargando perfil y recomendaciones",
      done: 0,
      total: totalSync,
      status: "running",
    });
    const trackSync = (p) => {
      const onStep = () => {
        syncDone += 1;
        lilySplash.setTask?.("sync", {
          tag: "SYNC",
          label: "Cargando perfil y recomendaciones",
          done: Math.min(syncDone, totalSync),
          total: totalSync,
          status: syncDone >= totalSync ? "done" : "running",
        });
      };
      Promise.resolve(p).then(onStep, onStep);
      return p;
    };
    const tasks = rawTasks.map(trackSync);
    const preloadData = Promise.allSettled(tasks);
    await Promise.race([
      preloadData,
      new Promise((resolve) => setTimeout(resolve, useEditorial ? 14500 : 6500)),
    ]);

    // Single bounded retry pass if any critical initial section returned incomplete
    if (!state.offlineMode && preloadDeadline - Date.now() > 2500) {
      const retryTasks = [];
      const missingArtists = getRecommendedArtists(16).some((a) => {
        const cached = state.artistSpotlights.get(a.query.toLowerCase());
        return !cached || !cached.thumbnailUrl;
      });
      if (missingArtists) retryTasks.push(actions.loadHomeArtists());
      if ((state.recommendations || []).some((r) => !r.thumbnailUrl)) {
        retryTasks.push(actions.loadHomeRecommendations());
      }
      if (!state.exploreLoaded && !state.exploreLoading) {
        retryTasks.push(actions.loadExploreDiscovery());
      }
      if (useEditorial && isUmbraHomeIncomplete()) {
        retryTasks.push(preloadUmbraHome({ maxWaitMs: Math.min(4500, preloadDeadline - Date.now() - 1500) }));
      }
      if (retryTasks.length > 0) {
        await Promise.race([
          Promise.allSettled(retryTasks),
          new Promise((resolve) => setTimeout(resolve, Math.min(4500, preloadDeadline - Date.now() - 1500))),
        ]);
      }
    }

    const visibleThumbUrls = [
      ...(useEditorial ? collectUmbraVisibleCoverUrls() : []),
      ...getRecommendedArtists(16).map((a) => (a.thumbnailUrl ? buildThumbUrl(a.thumbnailUrl) : "")),
      ...(state.recommendations || []).slice(0, 12).map((r) => (r.thumbnailUrl ? buildThumbUrl(r.thumbnailUrl) : "")),
      ...(state.followedArtists || []).slice(0, 10).map((a) => (a.thumbnailUrl ? buildThumbUrl(a.thumbnailUrl) : "")),
      ...(state.followedReleases || []).slice(0, 8).map((r) => (r.thumbnailUrl ? buildThumbUrl(r.thumbnailUrl) : "")),
    ];
    const remainingMs = Math.max(0, preloadDeadline - Date.now());
    if (remainingMs > 300) {
      await preloadImageUrls(visibleThumbUrls, Math.min(remainingMs, useEditorial ? 5000 : 4000), (done, total) => {
        lilySplash.setTask?.("img", {
          tag: "IMG",
          label: "Cargando carátulas...",
          done,
          total,
          status: done >= total ? "done" : "running",
        });
      });
    }

    if (state.activeView === "home") {
      renderActiveView();
      const vc = document.getElementById("view-container");
      const domWaitMs = Math.min(Math.max(0, preloadDeadline - Date.now()), useEditorial ? 4500 : 3500);
      if (vc && domWaitMs > 200) {
        await waitForVisiblePrincipalCovers(vc, domWaitMs, (done, total) => {
          if (total > 0) {
            lilySplash.setTask?.("img", {
              tag: "IMG",
              label: "Cargando carátulas...",
              done,
              total,
              status: done >= total ? "done" : "running",
            });
          }
        });
      }
    }
  } catch {
    // Non-fatal; dismiss cleanly into Principal
  } finally {
    lilySplash.setTask?.("sync", { tag: "SYNC", label: "Cargando perfil y recomendaciones", percent: 100, status: "done" });
    lilySplash.setTask?.("img", { tag: "IMG", label: "Carátulas listas", percent: 100, status: "done" });
    dismissSplashOnce();
    requestAnimationFrame(() => promoteVisibleImages(document.getElementById("view-container"), { forceAll: false }));
    setTimeout(() => {
      promoteVisibleImages(document.getElementById("view-container"), { forceAll: false });
      retryFailedRemoteImages();
    }, 450);
    if (!state.offlineMode) {
      enqueueBackgroundTask("explore-discovery", () => actions.loadExploreDiscovery(), { delayMs: 900 });
    }
  }
}

function scheduleOnlineSafetyTimers() {
  clearOnlineBootTimers();
  const isFullBoot = state.startupMode !== "fast";
  updaterFallbackBootTimer = setTimeout(() => {
    if (internetState === "online" && !lilyDismissScheduled) {
      startInitialPreloadAndDismiss(true);
    }
  }, isFullBoot ? 1600 : 900);

  maxSplashBootTimer = setTimeout(() => {
    if (internetState === "online") {
      if (isFullBoot) {
        promoteVisibleImages(document.getElementById("view-container"), { forceAll: false });
      }
      dismissSplashOnce();
    }
  }, !isFullBoot ? 2400 : (usesEditorialViews() ? UMBRA_FULL_BOOT_PRELOAD_MAX_MS : STANDARD_FULL_BOOT_PRELOAD_MAX_MS) + 2500);
}

async function verifyStartupReadiness(isRetry = false) {
  if (connectivityCheckInFlight) return false;
  const probeSeq = ++startupProbeSeq;
  connectivityCheckInFlight = true;
  internetState = "checking";

  const MAX_ATTEMPTS = 3;
  const RETRY_DELAYS_MS = [800, 1600];
  let lastRes = null;

  lilySplash.setTask?.("deps", {
    tag: "DEPS",
    label: "Comprobando conexión y yt-dlp",
    done: 0,
    total: MAX_ATTEMPTS,
    status: "running",
  });

  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      if (probeSeq !== startupProbeSeq) return false;

      const label = `Comprobando conexión y yt-dlp (intento ${attempt}/${MAX_ATTEMPTS})...`;
      lilySplash.setTask?.("deps", {
        tag: "DEPS",
        label: `Comprobando yt-dlp / Python (${attempt}/${MAX_ATTEMPTS})`,
        done: attempt - 1,
        total: MAX_ATTEMPTS,
        status: "running",
      });
      if (isRetry) {
        lilySplash.setRetrying(label);
      } else {
        lilySplash.setStatus(label);
      }

      try {
        lastRes = await bridge.request("system.checkStartupReadiness");
      } catch {
        try {
          const fallback = await bridge.request("system.checkConnectivity");
          lastRes = {
            online: Boolean(fallback?.online),
            ytDlpAvailable: true,
            ytDlpStatus: "unknown",
            engineReady: lilyEngineReady,
            engineState: lilyEngineReady ? "ready" : "starting",
          };
        } catch {
          lastRes = { online: false, ytDlpAvailable: false, ytDlpStatus: "error" };
        }
      }

      if (probeSeq !== startupProbeSeq) return false;

      if (lastRes?.engineState === "starting" && attempt === 1) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (probeSeq !== startupProbeSeq) return false;
        try {
          lastRes = await bridge.request("system.checkStartupReadiness");
        } catch {
          // Keep previous result
        }
        if (probeSeq !== startupProbeSeq) return false;
      }

      const online = Boolean(lastRes?.online);
      const ytDlpOk = Boolean(lastRes?.ytDlpAvailable) && lastRes?.ytDlpStatus !== "not_found";
      logBoot(
        "readiness:attempt",
        `attempt=${attempt} online=${online} ytDlpOk=${ytDlpOk} engineState=${lastRes?.engineState || "?"} ytDlpPath=${lastRes?.ytDlpPath || ""}`
      );

      if (online && ytDlpOk) {
        internetState = "online";
        state.offlineMode = false;
        state.offlineReason = "";
        if (lastRes?.engineReady || lastRes?.engineState === "ready") {
          lilyEngineReady = true;
          notifyUmbraEngineReady();
        }
        break;
      }

      if (attempt < MAX_ATTEMPTS) {
        const waitMs = RETRY_DELAYS_MS[attempt - 1] || 1600;
        const why = !online ? "Sin conexión a internet" : "yt-dlp no disponible";
        const retryMsg = `${why}. Reintentando (${attempt + 1}/${MAX_ATTEMPTS})...`;
        if (isRetry) {
          lilySplash.setRetrying(retryMsg);
        } else {
          lilySplash.setStatus(retryMsg);
        }
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  } finally {
    if (probeSeq === startupProbeSeq) {
      connectivityCheckInFlight = false;
    }
  }

  if (probeSeq !== startupProbeSeq) return false;

  const finalOnline = Boolean(lastRes?.online);
  const finalYtDlpOk = Boolean(lastRes?.ytDlpAvailable) && lastRes?.ytDlpStatus !== "not_found";

  if (!finalOnline || !finalYtDlpOk) {
    internetState = "offline";
    lilySplash.setTask?.("deps", {
      tag: "DEPS",
      label: finalOnline ? "yt-dlp no disponible" : "Sin conexión a internet",
      status: "error",
    });
    const title = !finalOnline
      ? "No hay conexión a internet"
      : "No se detectó yt-dlp";
    const message = !finalOnline
      ? "No se pudo conectar tras 3 intentos. Comprueba tu red o entra en modo sin conexión para usar tu música y caché local."
      : "El motor yt-dlp no está disponible tras 3 intentos. Puedes reintentar o entrar en modo sin conexión.";
    const reason = !finalOnline ? "Sin conexión a internet" : "yt-dlp no disponible";
    showSplashRetryOrOffline(title, message, reason);
    return false;
  }

  lilySplash.setTask?.("deps", {
    tag: "DEPS",
    label: "Python y yt-dlp verificados",
    done: MAX_ATTEMPTS,
    total: MAX_ATTEMPTS,
    status: "done",
  });
  logBoot("readiness:done", `online=true engineReady=${lilyEngineReady}`);

  if (isRetry) {
    lilyMinDoneAt = performance.now() + 350;
    lilySplash.clearOfflineError("Conexión detectada. Cargando Aether...");
    artistBackfillAttempts = 0;
    recsBackfillAttempts = 0;
    try {
      const eng = await bridge.request("engine.status");
      if (eng?.ready || eng?.state === "ready" || eng?.state === "error" || eng?.state === "unavailable") {
        lilyEngineReady = true;
        if (eng?.ready || eng?.state === "ready") {
          notifyUmbraEngineReady();
        }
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

  renderControlsAndStatus();
  scheduleOnlineSafetyTimers();
  if (lilyEngineReady) {
    startInitialPreloadAndDismiss(false);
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
  const animateExit = isAetherBaseTheme() && !prefersReducedMotion();
  if (animateExit) {
    setTimeout(() => {
      el.classList.add("is-exiting");
    }, 3560);
  }
  setTimeout(() => {
    el.remove();
  }, 3800);
}

let modalCloseSeq = 0;
let modalCloseTimer = null;

function openModal(title, bodyHtml, onMount) {
  modalCloseSeq += 1;
  clearTimeout(modalCloseTimer);
  modalCloseTimer = null;
  const backdrop = document.getElementById("modal-backdrop");
  document.getElementById("modal-title").textContent = title;
  const body = document.getElementById("modal-body");
  body.innerHTML = bodyHtml;
  backdrop.classList.remove("is-closing");
  backdrop.classList.remove("hidden");
  onMount?.(body, closeModal);
  requestAnimationFrame(() => syncLiquidTabPills(body));
}

function closeModal() {
  const backdrop = document.getElementById("modal-backdrop");
  if (!backdrop || backdrop.classList.contains("hidden")) return;
  const seq = ++modalCloseSeq;
  clearTimeout(modalCloseTimer);
  modalCloseTimer = null;
  if (isAetherBaseTheme() && !prefersReducedMotion()) {
    backdrop.classList.add("is-closing");
    modalCloseTimer = setTimeout(() => {
      if (seq !== modalCloseSeq) return;
      modalCloseTimer = null;
      backdrop.classList.remove("is-closing");
      backdrop.classList.add("hidden");
    }, 145);
  } else {
    backdrop.classList.remove("is-closing");
    backdrop.classList.add("hidden");
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function syncUmbraBrandVersion() {
  const version = String(state.appInfo?.version || getAppVersion() || "").trim();
  const verEl = document.getElementById("brand-umbra-version");
  if (verEl && version) {
    verEl.textContent = version;
  }
  const aetherVerEl = document.getElementById("brand-aether-version");
  if (aetherVerEl && version) {
    aetherVerEl.textContent = version;
  }
}

function applyTheme(themeId) {
  let requested = normalizeAetherThemeId(themeId);
  if (!UMBRA_THEME_ENABLED && requested === "umbra") {
    let fallback = "aether-violet";
    try {
      const savedBase = normalizeAetherThemeId(localStorage.getItem("aether.lastBaseTheme"));
      if (savedBase && savedBase !== "umbra" && THEME_PRESETS.some((t) => t.id === savedBase)) {
        fallback = savedBase;
      }
    } catch {
      // Ignore localStorage read failures
    }
    requested = fallback;
  }
  const match = THEME_PRESETS.find((t) => t.id === requested);
  const valid = match ? match.id : "aether-violet";
  state.theme = valid;
  const isClassic = valid === "classic-shelf";
  const isUmbra = UMBRA_THEME_ENABLED && valid === "umbra";
  if (valid === "aether-violet") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = valid;
  }
  document.body?.classList.toggle("theme-classic-shelf", isClassic);
  document.body?.classList.toggle("theme-umbra", isUmbra);
  const faviconEl = document.querySelector('link[rel="icon"]');
  if (faviconEl) {
    faviconEl.setAttribute("type", "image/png");
    faviconEl.setAttribute("href", isUmbra ? "/assets/umbra-icon.png" : "/assets/aether-icon.png");
  }
  const brandBtn = document.getElementById("btn-brand-home");
  if (brandBtn) {
    brandBtn.setAttribute("aria-label", isUmbra ? "Umbra — Volver a Principal" : "Volver a Principal");
  }
  syncUmbraBrandVersion();
  syncPomodoroBackdrop(state.activeView === "pomodoro" && !state.miniMode);
  try {
    localStorage.setItem("aether.theme", valid);
    if (valid !== "classic-shelf" && valid !== "umbra") {
      localStorage.setItem("aether.lastBaseTheme", valid);
    }
  } catch {
    // Ignore localStorage write failures
  }
  if (lilySplash && typeof lilySplash.setTheme === "function") {
    lilySplash.setTheme(valid);
  }
  syncStartupThemePalette(valid);
  const viewContainer = document.getElementById("view-container");
  if (viewContainer) {
    clearLiquidContainerState(viewContainer);
    viewContainer.classList.remove("view-exit", "view-enter");
    if (!isUmbra) {
      viewContainer.querySelectorAll(".umbra-settings-artwork").forEach((el) => el.remove());
    }
  }
  if (state.activeView !== "settings" || isClassic) {
    destroySettingsDecor();
  }
  requestAnimationFrame(() => {
    const vc = document.getElementById("view-container");
    syncUnifiedSidebarDroplet(true);
    syncLiquidTabPills(vc);
    syncLiquidListDroplets(vc);
  });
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
let searchRadioSeq = 0;
let manualUpdatePending = false;
let lastNotifiedAppUpdateTag = "";
let updaterFallbackTimer = null;
let searchHistoryTimer = null;
let albumFetchAbort = null;
let albumFetchSeq = 0;
let artistFetchInFlight = "";
let homeArtistsPromise = null;
let artistBackfillAttempts = 0;
let artistBackfillTimer = null;
let recsFetchInFlight = false;
let homeRecsPromise = null;
let recsBackfillAttempts = 0;
let recsBackfillTimer = null;
let followedReleasesPromise = null;
let exploreDiscoveryPromise = null;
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

function handleAppUpdateState(upd) {
  if (!upd || typeof upd !== "object") return;
  const prevStatus = state.appUpdate?.status || "idle";
  state.appUpdate = { ...state.appUpdate, ...upd };
  syncWhatsNewBellIndicator();

  if (
    (upd.status === "available" || upd.status === "downloading") &&
    upd.tagName &&
    upd.tagName !== lastNotifiedAppUpdateTag
  ) {
    lastNotifiedAppUpdateTag = upd.tagName;
    showToast(`Nueva versión ${upd.tagName} detectada · Descargando actualización automáticamente...`);
  } else if (upd.status === "installing" && prevStatus !== "installing") {
    showToast(`Instalando actualización ${upd.tagName || ""} y reiniciando Aether...`);
  } else if (upd.manual && prevStatus === "checking" && (upd.status === "up_to_date" || upd.status === "error")) {
    showToast(upd.message || "Comprobación finalizada");
  } else if (prevStatus === "downloading" && (upd.status === "error" || upd.status === "cancelled")) {
    showToast(upd.message || "No se pudo completar la actualización automática");
  }

  if (state.activeView === "settings") {
    const bar = document.getElementById("app-update-progress-fill");
    const msg = document.getElementById("app-update-status-text");
    if (upd.status === "downloading" && bar && msg) {
      bar.style.width = `${Math.max(0, Math.min(100, Number(upd.progress) || 0))}%`;
      msg.textContent = upd.message || `Descargando (${upd.progress || 0}%)...`;
      return;
    }
    renderActiveView();
  }
}

let autoAppUpdateScheduled = false;
let appUpdateGuardTimer = null;

function scheduleAutoAppUpdateCheck() {
  if (autoAppUpdateScheduled || state.offlineMode) return;
  autoAppUpdateScheduled = true;
  setTimeout(() => {
    if (!state.offlineMode) {
      bridge.request("appUpdate.check", { manual: false, autoApply: true }).catch(() => {});
      clearTimeout(appUpdateGuardTimer);
      appUpdateGuardTimer = setTimeout(async () => {
        if (state.appUpdate?.status === "checking") {
          try {
            const st = await bridge.request("appUpdate.status");
            if (st) handleAppUpdateState(st);
          } catch {
            // Keep UI clean
          }
        }
      }, 9000);
    }
  }, 1500);
}

function handleUpdaterState(upd) {
  if (!upd || typeof upd !== "object") return;
  state.updater = upd;
  const st = upd.status;
  const isTerminal = st && st !== "pending" && st !== "running";
  if (isTerminal) {
    lilySplash.setTask?.("upd", { tag: "UPD", label: "Actualizaciones comprobadas", status: "done" });
    lilyUpdaterReady = true;
    stopUpdaterFallbackPoll();
    if (!lilyDismissScheduled && lilyEngineReady && !lilyPreloadStarted) {
      startInitialPreloadAndDismiss(false);
    } else if (!lilyDismissScheduled && !lilyEngineReady) {
      lilySplash.setStatus("Motor y yt-dlp listos");
    }
    if (manualUpdatePending) {
      manualUpdatePending = false;
      showToast(upd.message || "Comprobación de yt-dlp finalizada");
    }
  } else {
    lilySplash.setTask?.("upd", { tag: "UPD", label: "Comprobando actualizaciones", status: "running" });
    if (!lilyDismissScheduled && !lilyPreloadStarted && !connectivityCheckInFlight && !lilyEngineReady) {
      lilySplash.setStatus("Preparando motor de audio...");
    }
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

let searchSlowTimer = null;
let artistSlowTimer = null;
let exploreSlowTimer = null;
let artistFetchSeq = 0;
let artistFetchAbort = null;

function setSearchSpinner(active) {
  const searchBox = document.querySelector(".search-box");
  document.getElementById("search-spinner")?.classList.add("hidden");
  searchBox?.classList.toggle("is-searching", Boolean(active));

  if (active) {
    if (!searchSlowTimer) {
      searchSlowTimer = setTimeout(() => {
        searchSlowTimer = null;
        if (document.querySelector(".search-box")?.classList.contains("is-searching")) {
          state.remoteSearchSlow = true;
          document.querySelector(".search-box")?.classList.add("is-slow");
          document.querySelectorAll(".remote-slow-badge").forEach((el) => el.classList.add("is-visible"));
        }
      }, 2500);
    }
  } else {
    clearTimeout(searchSlowTimer);
    searchSlowTimer = null;
    state.remoteSearchSlow = false;
    searchBox?.classList.remove("is-slow");
    document.querySelectorAll(".remote-slow-badge").forEach((el) => el.classList.remove("is-visible"));
  }
}

function startExploreSlowTimer() {
  clearTimeout(exploreSlowTimer);
  state.exploreSlow = false;
  exploreSlowTimer = setTimeout(() => {
    exploreSlowTimer = null;
    if (state.exploreLoading) {
      state.exploreSlow = true;
      document.querySelectorAll(".explore-slow-badge").forEach((el) => el.classList.add("is-visible"));
    }
  }, 2500);
}

function stopExploreSlowTimer() {
  clearTimeout(exploreSlowTimer);
  exploreSlowTimer = null;
  state.exploreSlow = false;
  document.querySelectorAll(".explore-slow-badge").forEach((el) => el.classList.remove("is-visible"));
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
  state.suggestionActiveIndex = -1;
  document.getElementById("search-suggestions")?.classList.add("hidden");
}

function getSuggestionSelectableNodes() {
  const dropdown = document.getElementById("search-suggestions");
  if (!dropdown || dropdown.classList.contains("hidden")) return [];
  return Array.from(dropdown.querySelectorAll("[data-sug-selectable='1']"));
}

function syncSuggestionHighlight() {
  const nodes = getSuggestionSelectableNodes();
  nodes.forEach((node, idx) => {
    const active = idx === state.suggestionActiveIndex;
    node.classList.toggle("is-highlighted", active);
    node.setAttribute("aria-selected", active ? "true" : "false");
    if (active) {
      node.scrollIntoView({ block: "nearest" });
    }
  });
}

function executeTypeaheadSearch(rawQuery) {
  const q = String(rawQuery || "").trim();
  if (!q) return;
  const input = document.getElementById("global-search-input");
  const clearBtn = document.getElementById("btn-search-clear");
  if (input) input.value = q;
  state.filterQuery = q;
  clearBtn?.classList.toggle("hidden", q.length === 0);
  recordSearchQuery(q);
  hideSuggestions();
  if (state.activeView !== "remote") {
    actions.navigate("remote");
  }
  actions.searchRemote(q);
}

function renderSuggestionsDropdown() {
  const dropdown = document.getElementById("search-suggestions");
  if (!dropdown) return;

  const query = state.filterQuery.trim();
  if (!state.suggestionsOpen) {
    dropdown.classList.add("hidden");
    dropdown.innerHTML = "";
    return;
  }

  const { recents, fuzzySuggestions } = collectLocalFuzzyMatches(query, {
    history: state.searchHistory,
    followedArtists: state.followedArtists,
    recentArtists: state.recentArtists,
    artistSpotlights: state.artistSpotlights,
    seedArtists: DEFAULT_SEED_ARTISTS,
    playlists: state.playlists,
    tracks: state.tracks,
    favorites: state.favorites,
  });
  const recentKeys = new Set(recents.map((x) => normalizeSearchText(x)));

  // Merge high-confidence local/fuzzy suggestions first, then remote ytmusicapi suggestions (deduped)
  const mergedSuggestions = [];
  const seenSugKeys = new Set(recentKeys);
  if (query.length >= 1) {
    for (const s of [...fuzzySuggestions, ...(state.searchSuggestions || [])]) {
      const clean = String(s || "").trim();
      const key = normalizeSearchText(clean);
      if (!clean || !key || seenSugKeys.has(key)) continue;
      seenSugKeys.add(key);
      mergedSuggestions.push(clean);
      if (mergedSuggestions.length >= 6) break;
    }
  }
  const suggestions = mergedSuggestions;
  const songs = query.length >= 2 ? (state.searchSongPreviews || []).slice(0, 3) : [];

  let html = "";

  if (recents.length > 0) {
    html += `
      <div class="sug-section-head">
        <span class="sug-section-label">Recientes</span>
        <button class="sug-clear-history" type="button" id="btn-sug-clear-history">Limpiar</button>
      </div>
    `;
    html += recents
      .map(
        (text) => `
        <div class="sug-recent-row">
          <button class="sug-text-item sug-recent-item" type="button" role="option" data-sug-selectable="1" data-sug-query="${escapeHtml(text)}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span>${escapeHtml(text)}</span>
          </button>
          <button class="sug-recent-del" type="button" data-sug-del="${escapeHtml(text)}" aria-label="Eliminar búsqueda">&times;</button>
        </div>
      `
      )
      .join("");
  }

  if (suggestions.length > 0) {
    html += `<div class="sug-section-label">Sugerencias</div>`;
    html += suggestions
      .map(
        (text) => `
        <button class="sug-text-item" type="button" role="option" data-sug-selectable="1" data-sug-query="${escapeHtml(text)}">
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
    html += `<div class="sug-section-label">Canciones</div>`;
    html += songs
      .map((t, idx) => {
        const thumb = t.thumbnailUrl ? buildThumbUrl(t.thumbnailUrl) : "";
        return `
          <button class="sug-song-item" type="button" role="option" data-sug-selectable="1" data-sug-remote-idx="${idx}">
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

  if (!html) {
    if (query.length >= 1) {
      html = `<div class="sug-section-label">${state.suggestionsLoading ? "Buscando sugerencias..." : `Pulsa Enter para buscar "${escapeHtml(query)}"`}</div>`;
    } else {
      dropdown.classList.add("hidden");
      dropdown.innerHTML = "";
      return;
    }
  }

  state.suggestionActiveIndex = -1;
  dropdown.innerHTML = html;
  dropdown.classList.remove("hidden");

  dropdown.querySelector("#btn-sug-clear-history")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    clearSearchHistory();
    renderSuggestionsDropdown();
  });

  dropdown.querySelectorAll("[data-sug-del]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      removeSearchQuery(btn.dataset.sugDel);
      renderSuggestionsDropdown();
    });
  });

  dropdown.querySelectorAll("[data-sug-query]").forEach((btn) => {
    btn.addEventListener("click", () => {
      executeTypeaheadSearch(btn.dataset.sugQuery);
    });
  });

  dropdown.querySelectorAll("[data-sug-remote-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.sugRemoteIdx);
      const track = songs[idx];
      if (query.length >= 2) {
        recordSearchQuery(query);
      }
      hideSuggestions();
      if (track) {
        actions.playSearchTrack(track, query);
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
    void flushSessionPulse({ force: false, timeoutMs: 0 }).catch(() => {});
    const curHistoryEntry = state.navHistory[state.navHistoryIndex];
    const entrySame =
      state.activeView === view &&
      state.activePlaylistId === playlistId &&
      (view !== "remote" || (curHistoryEntry?.exploreSubView || "") === (extra?.exploreSubView || "")) &&
      (view !== "artist" || (curHistoryEntry?.artistKey || "") === (extra?.artistKey || "")) &&
      (view !== "album" || (curHistoryEntry?.albumKey || "") === (extra?.albumKey || ""));
    if (pushHistory && !entrySame) {
      pendingScrollReset = true;
      state.navHistory = state.navHistory.slice(0, state.navHistoryIndex + 1);
      state.navHistory.push({
        view,
        playlistId,
        exploreSubView: extra?.exploreSubView || "",
        artistKey: extra?.artistKey || "",
        artistInfo: extra?.artistInfo || null,
        albumKey: extra?.albumKey || "",
        albumInfo: extra?.albumInfo || null,
      });
      state.navHistoryIndex = state.navHistory.length - 1;
    } else if (!entrySame) {
      pendingScrollReset = true;
    }
    if (view !== "now-playing" && view !== "pomodoro" && state.immersiveMode) {
      state.immersiveMode = false;
    }
    const prevView = state.activeView;
    state.activeView = view;
    state.activePlaylistId = playlistId;
    if (view === "remote") {
      if (extra?.exploreSubView) {
        setUmbraExploreSubView(extra.exploreSubView);
      } else if (prevView !== "remote") {
        setUmbraExploreSubView(null);
      }
    }
    if (
      view === "remote" &&
      prevView !== "remote" &&
      state.exploreLoaded &&
      !state.remoteQuery.trim() &&
      !state.exploreActiveParams &&
      !extra?.exploreSubView
    ) {
      rotateExploreCategoryCovers();
    }
    notify("nav");
    if (view === "remote" && !state.exploreLoaded && !state.exploreLoading) {
      actions.loadExploreDiscovery();
    }
  },
  openExploreSubView(subView = "featured-releases") {
    state.remoteQuery = "";
    state.filterQuery = "";
    state.exploreActiveParams = "";
    state.exploreActiveTitle = "";
    const globalSearch = document.getElementById("global-search-input");
    if (globalSearch) globalSearch.value = "";
    document.getElementById("btn-search-clear")?.classList.add("hidden");
    actions.navigate("remote", null, true, { exploreSubView: subView });
    if (!state.exploreLoaded && !state.exploreLoading) {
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
  togglePlayPause() {
    player.togglePlayPause();
  },
  async setTheme(themeId) {
    clearDynamicSongTheme();
    applyTheme(themeId);
    const activeTrack = getCurrentTrack();
    if (activeTrack) {
      applyTrackBackdrop(activeTrack);
    }
    notify("config");
    try {
      await bridge.request("config.update", { theme: state.theme });
    } catch {
      // Theme still active visually for session
    }
  },
  previewSplash(themeId) {
    previewAetherSplash(themeId || state.theme);
  },
  async setStartupMode(mode) {
    const valid = mode === "fast" ? "fast" : "full";
    state.startupMode = valid;
    saveStartupMode(valid);
    if (state.appInfo?.config) {
      state.appInfo.config.startupMode = valid;
    }
    notify("config");
    showToast(`Modo de arranque: ${valid === "full" ? "Arranque completo" : "Arranque rápido"}`);
    try {
      await bridge.request("config.update", { startupMode: valid });
    } catch {
      // Still persisted in localStorage for current origin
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
    if (entry.view === "album" && entry.albumInfo) {
      actions.openAlbum(entry.albumInfo, null, false, false);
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
    if (entry.view === "album" && entry.albumInfo) {
      actions.openAlbum(entry.albumInfo, null, false, false);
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
  async playSearchTrack(track, query = "") {
    if (!track) return;
    const seq = ++searchRadioSeq;
    const label = `Radio: ${track.title || query || "Aether"}`;
    player.playTrackList([track], 0, label);

    if (state.offlineMode) return;
    const seedKey = getTrackKey(track);
    let diverse = [];
    const cached = state.relatedByKey.get(seedKey);
    if (cached && Array.isArray(cached.tracks) && cached.tracks.length > 0) {
      diverse = filterDiverseRelatedTracks(cached.tracks, track, state.queue, 12);
    } else {
      try {
        const res = await bridge.request("remote.related", {
          videoId: track.isRemote ? track.videoId : "",
          title: track.title || "",
          artist: track.artist || "",
          limit: 15,
        });
        const rawTracks = Array.isArray(res?.tracks) ? res.tracks : [];
        diverse = filterDiverseRelatedTracks(rawTracks, track, state.queue, 12);
        state.relatedByKey.set(seedKey, {
          tracks: diverse,
          message: "",
        });
      } catch {
        return;
      }
    }

    if (seq !== searchRadioSeq) return;
    const cur = getCurrentTrack();
    if (!cur || getTrackKey(cur) !== seedKey) return;
    const filteredToAppend = filterDiverseRelatedTracks(diverse, track, state.queue, 12);
    if (filteredToAppend.length > 0) {
      player.appendTracksToQueue(filteredToAppend);
    }
    notify("related");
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
      const rawTracks = Array.isArray(res?.tracks) ? res.tracks : [];
      state.relatedByKey.set(key, {
        tracks: filterDiverseRelatedTracks(rawTracks, track, [track], 15),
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
          limit: 15,
        });
        const rawTracks = Array.isArray(res?.tracks) ? res.tracks : [];
        rel = { tracks: filterDiverseRelatedTracks(rawTracks, finishedTrack, [finishedTrack], 15) };
        state.relatedByKey.set(key, rel);
      } catch {
        return;
      }
    }
    const fresh = filterDiverseRelatedTracks(rel.tracks || [], finishedTrack, state.queue, 8);
    if (fresh.length > 0) {
      player.appendTracksToQueue(fresh);
      player.next(false);
    }
  },
  setRemoteSearchTab(tab) {
    if (!["all", "songs", "albums", "playlists"].includes(tab)) return;
    state.remoteSearchTab = tab;
    notify("remote");
  },
  async searchRemote(rawQuery, options = {}) {
    const query = String(rawQuery || "").trim();
    const { seq = null, signal = undefined } = options;

    state.remoteQuery = query;
    state.remoteError = "";
    if (!query) {
      state.remoteTopArtist = null;
      state.remoteResults = [];
      state.remoteAlbums = [];
      state.remotePlaylists = [];
      state.remoteIntent = null;
      state.remoteSearchTab = "all";
      state.remoteLoading = false;
      setSearchSpinner(false);
      notify("remote");
      return;
    }

    state.remoteLoading = true;
    state.remoteSearchTab = "all";
    setSearchSpinner(true);
    notify("remote");

    try {
      const res = await bridge.request("remote.search", { query, limit: 20 }, { signal });
      if (seq !== null && seq !== liveSearchSeq) return;
      const hadNoResults = state.remoteResults.length === 0 && state.remoteAlbums.length === 0 && state.remotePlaylists.length === 0;
      state.remoteResults = Array.isArray(res?.results) ? res.results : (Array.isArray(res?.songs) ? res.songs : []);
      state.remoteAlbums = Array.isArray(res?.albums) ? res.albums : [];
      state.remotePlaylists = Array.isArray(res?.playlists) ? res.playlists : [];
      state.remoteIntent = res?.intent || null;
      state.remoteProvider = res?.provider || "ytmusicapi";
      state.remoteResolvedQuery = res?.resolvedQuery || query;
      state.remoteTopArtist = res?.topArtist || null;
      state.remoteError = "";
      if (hadNoResults && (state.remoteResults.length > 0 || state.remoteAlbums.length > 0 || state.remotePlaylists.length > 0)) {
        state.remoteResultsJustLoaded = true;
      }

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
    if (state.offlineMode) return;
    clearTimeout(artistBackfillTimer);
    const recommended = getRecommendedArtists(36);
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
    if (artistFetchInFlight === signature && homeArtistsPromise) return homeArtistsPromise;
    artistFetchInFlight = signature;
    const wasLoading = state.homeArtistsLoading;
    const wasFetched = state.homeArtistsFetched;
    state.homeArtistsLoading = true;
    let updated = false;

    const run = (async () => {
      try {
        const CHUNK_SIZE = 18;
        for (let i = 0; i < missing.length; i += CHUNK_SIZE) {
          const chunk = missing.slice(i, i + CHUNK_SIZE);
          const res = await bridge.request("remote.artists", { names: chunk });
          const items = Array.isArray(res?.artists) ? res.artists : [];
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
            if (entry.thumbnailUrl && Array.isArray(state.followedArtists)) {
              const targetKey = entry.name.toLowerCase();
              const queryKey = String(entry.query || "").toLowerCase();
              for (const fa of state.followedArtists) {
                const faKey = String(fa?.name || "").trim().toLowerCase();
                if (!fa?.thumbnailUrl && (faKey === targetKey || (queryKey && faKey === queryKey))) {
                  fa.thumbnailUrl = entry.thumbnailUrl;
                  if (!fa.browseId && entry.browseId) fa.browseId = entry.browseId;
                }
              }
            }
            updated = true;
          }
        }
        if (updated) {
          state.homeArtistsFetched = true;
          saveHomeCache();
          notify("home-artists");
        }
        const stillMissing = getRecommendedArtists(36).some((item) => {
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
          homeArtistsPromise = null;
        }
        state.homeArtistsLoading = false;
        state.homeArtistsFetched = true;
        if (!updated && (wasLoading !== state.homeArtistsLoading || wasFetched !== state.homeArtistsFetched)) {
          notify("home-artists");
        }
      }
    })();
    homeArtistsPromise = run;
    return run;
  },
  async loadHomeRecommendations() {
    if (state.offlineMode) return;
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
    if (recsFetchInFlight && homeRecsPromise) return homeRecsPromise;
    recsFetchInFlight = true;
    const run = (async () => {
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
        saveHomeCache();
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
        homeRecsPromise = null;
        notify("home-artists");
      }
    })();
    homeRecsPromise = run;
    return run;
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

    closeArtistBioDrawer();
    if (artistFetchAbort) {
      artistFetchAbort.abort();
      artistFetchAbort = null;
    }
    const reqSeq = ++artistFetchSeq;

    const nameLower = name.toLowerCase();
    const matchedFollowed = state.followedArtists.find((a) =>
      (browseId && String(a?.browseId || "").trim() === browseId) ||
      (nameLower && String(a?.name || "").trim().toLowerCase() === nameLower)
    );
    const matchedSpot = nameLower ? state.artistSpotlights.get(nameLower) : null;
    const previewThumb = String(
      artistInfo?.thumbnailUrl || matchedFollowed?.thumbnailUrl || matchedSpot?.thumbnailUrl || ""
    ).trim();

    const cacheKey = browseId || nameLower;
    state.artistProfileKey = cacheKey;
    state.artistProfileError = "";
    state.artistProfilePreview = { name: name || matchedFollowed?.name || "", browseId, thumbnailUrl: previewThumb };
    clearTimeout(artistSlowTimer);
    artistSlowTimer = null;
    state.artistProfileSlow = false;
    state.artistProfileJustLoaded = false;

    const cached = !force ? state.artistProfilesByKey.get(cacheKey) : null;
    if (cached) {
      state.activeArtistProfile = cached;
      state.artistProfileLoading = false;
      state.artistProfileJustLoaded = true;
      actions.navigate("artist", null, pushHistory, {
        artistKey: cacheKey,
        artistInfo: {
          name: cached.artist?.name || name,
          browseId: cached.artist?.browseId || browseId,
          thumbnailUrl: cached.artist?.thumbnailUrl || previewThumb,
        },
      });
      return;
    }

    state.activeArtistProfile = null;
    state.artistProfileLoading = true;
    artistSlowTimer = setTimeout(() => {
      artistSlowTimer = null;
      if (reqSeq === artistFetchSeq && state.artistProfileLoading && state.artistProfileKey === cacheKey) {
        state.artistProfileSlow = true;
        document.querySelectorAll(".artist-slow-badge").forEach((el) => el.classList.add("is-visible"));
      }
    }, 2500);
    actions.navigate("artist", null, pushHistory, {
      artistKey: cacheKey,
      artistInfo: { name, browseId, thumbnailUrl: previewThumb },
    });

    const ac = new AbortController();
    artistFetchAbort = ac;
    try {
      const res = await bridge.request("remote.artist", { browseId, name }, { signal: ac.signal });
      if (reqSeq !== artistFetchSeq) return;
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
      if (err?.name === "AbortError" || reqSeq !== artistFetchSeq) return;
      if (state.artistProfileKey === cacheKey) {
        state.artistProfileError = err.message || "Error al cargar el perfil del artista.";
      }
    } finally {
      if (artistFetchAbort === ac) {
        artistFetchAbort = null;
      }
      if (reqSeq === artistFetchSeq && state.artistProfileKey === cacheKey) {
        clearTimeout(artistSlowTimer);
        artistSlowTimer = null;
        state.artistProfileSlow = false;
        state.artistProfileJustLoaded = Boolean(state.activeArtistProfile);
        state.artistProfileLoading = false;
        notify("artist");
      }
    }
  },
  async loadExploreDiscovery(force = false) {
    if (state.offlineMode) return;
    if (state.exploreLoading && exploreDiscoveryPromise) return exploreDiscoveryPromise;
    if (state.exploreLoaded && !force) return;
    state.exploreLoading = true;
    startExploreSlowTimer();
    if (state.activeView === "remote") notify("remote");
    const run = (async () => {
      try {
        const res = await bridge.request("remote.explore");
        state.exploreMoods = Array.isArray(res?.moods) ? res.moods : [];
        state.exploreGenres = Array.isArray(res?.genres) ? res.genres : [];
        state.exploreActiveParams = res?.activeParams || "";
        state.exploreActiveTitle = res?.activeTitle || "";
        state.explorePlaylists = Array.isArray(res?.playlists) ? res.playlists : [];
        state.exploreLoaded = state.exploreMoods.length > 0 || state.exploreGenres.length > 0;
        if (state.exploreLoaded) {
          rotateExploreCategoryCovers();
          state.exploreJustLoaded = true;
        }
      } catch {
        // Quiet fallback; Explorar view offers retry button
      } finally {
        stopExploreSlowTimer();
        state.exploreLoading = false;
        exploreDiscoveryPromise = null;
        if (state.activeView === "remote") notify("remote");
      }
    })();
    exploreDiscoveryPromise = run;
    return run;
  },
  async reconnectOnline() {
    if (state.reconnecting) return false;
    state.reconnecting = true;
    renderControlsAndStatus();
    try {
      const res = await bridge.request("system.checkStartupReadiness");
      const online = Boolean(res?.online);
      const ytDlpOk = Boolean(res?.ytDlpAvailable) && res?.ytDlpStatus !== "not_found";
      if (!online) {
        showToast("Sigue sin conexión a internet");
        return false;
      }
      state.offlineMode = false;
      state.offlineReason = "";
      internetState = "online";
      artistBackfillAttempts = 0;
      recsBackfillAttempts = 0;
      state.homeArtistsFetched = false;
      state.homeRecsFetched = false;
      retryFailedRemoteImages();
      actions.loadHomeArtists();
      actions.loadHomeRecommendations();
      actions.loadFollowedReleases(true);
      actions.loadExploreDiscovery(true);
      if (ytDlpOk) {
        showToast("Conexión restablecida");
      } else {
        showToast("Red restablecida (yt-dlp no disponible para streaming)");
      }
      return true;
    } catch {
      showToast("No se pudo comprobar la conexión");
      return false;
    } finally {
      state.reconnecting = false;
      renderControlsAndStatus();
      renderActiveView();
    }
  },
  async loadFollowedReleases(force = false) {
    if (state.offlineMode) return;
    if (state.homeRevalidating && followedReleasesPromise) return followedReleasesPromise;
    const followed = Array.isArray(state.followedArtists) ? state.followedArtists : [];
    if (followed.length === 0) return;
    if (!force && Array.isArray(state.followedReleases) && state.followedReleases.length >= 6) {
      return;
    }

    state.homeRevalidating = true;
    const run = (async () => {
      try {
        const start = state.homeSessionSeed % followed.length;
        const picked = [];
        for (let i = 0; i < Math.min(5, followed.length); i += 1) {
          picked.push(followed[(start + i) % followed.length]);
        }

        const collected = [];
        const seen = new Set();
        for (const art of picked) {
          try {
            const res = await bridge.request("remote.artist", {
              browseId: art.browseId || "",
              name: art.name || "",
            });
            const albums = Array.isArray(res?.albums) ? res.albums : [];
            for (const alb of albums.slice(0, 4)) {
              if (!alb?.browseId || !alb?.title || seen.has(alb.browseId)) continue;
              seen.add(alb.browseId);
              collected.push({
                browseId: alb.browseId,
                title: alb.title,
                year: alb.year || "",
                type: alb.type || "Lanzamiento",
                trackCount: Number(alb.trackCount) || 0,
                thumbnailUrl: alb.thumbnailUrl || "",
                artistName: extractReleaseArtistName(alb, res?.artist?.name || art.name || ""),
                artistBrowseId: res?.artist?.browseId || art.browseId || "",
              });
            }
          } catch {
            // Skip individual artist failures quietly
          }
        }

        if (collected.length > 0) {
          const merged = [...collected];
          for (const oldRel of state.followedReleases || []) {
            if (oldRel?.browseId && !seen.has(oldRel.browseId)) {
              seen.add(oldRel.browseId);
              merged.push(oldRel);
            }
          }
          state.followedReleases = merged.slice(0, 18);
          saveHomeCache();
          notify("home-artists");
        }
      } finally {
        state.homeRevalidating = false;
        followedReleasesPromise = null;
      }
    })();
    followedReleasesPromise = run;
    return run;
  },
  refreshHomeMix() {
    state.homeSessionSeed = (state.homeSessionSeed + 7919) % 100000;
    state.homeFollowedPage = 0;
    state.homeRecArtistsPage = 0;
    notify("home-artists");
    if (!state.offlineMode) {
      actions.loadHomeArtists();
      actions.loadHomeRecommendations();
      actions.loadFollowedReleases(true);
    }
  },
  clearExploreCategory() {
    state.exploreActiveParams = "";
    state.exploreActiveTitle = "";
    state.explorePlaylists = [];
    rotateExploreCategoryCovers();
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
    startExploreSlowTimer();
    notify("remote");
    try {
      const res = await bridge.request("remote.moodPlaylists", { params, title: state.exploreActiveTitle, limit: 12 });
      if (state.exploreActiveParams === params) {
        state.explorePlaylists = Array.isArray(res?.playlists) ? res.playlists : [];
        if (state.explorePlaylists.length > 0) {
          mergeExploreCategoryCovers(
            params,
            title,
            state.explorePlaylists.map((p) => p?.thumbnailUrl)
          );
          state.exploreJustLoaded = true;
        }
      }
    } catch (err) {
      showToast(err.message || "No se pudieron cargar las listas de esta categoría.");
    } finally {
      if (state.exploreActiveParams === params) {
        stopExploreSlowTimer();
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
  async openAlbum(album, artistInfo = null, force = false, pushHistory = true) {
    const browseId = String(album?.browseId || "").trim();
    if (!browseId) return;

    closeArtistBioDrawer();
    if (albumFetchAbort) {
      albumFetchAbort.abort();
      albumFetchAbort = null;
    }
    const reqSeq = ++albumFetchSeq;
    const preview = {
      browseId,
      title: album.title || "Álbum",
      artist: extractReleaseArtistName(album, artistInfo?.name || state.activeArtistProfile?.artist?.name || ""),
      artistBrowseId: album.artistBrowseId || artistInfo?.browseId || "",
      year: album.year || "",
      thumbnailUrl: album.thumbnailUrl || "",
    };

    state.albumKey = browseId;
    state.albumPreview = preview;
    state.albumError = "";

    const cached = !force ? state.albumsByKey.get(browseId) : null;
    if (cached) {
      state.activeAlbum = cached;
      state.albumLoading = false;
      actions.navigate("album", null, pushHistory, {
        albumKey: browseId,
        albumInfo: preview,
      });
      return;
    }

    state.activeAlbum = null;
    state.albumLoading = true;
    actions.navigate("album", null, pushHistory, {
      albumKey: browseId,
      albumInfo: preview,
    });

    const ac = new AbortController();
    albumFetchAbort = ac;
    try {
      const res = await bridge.request("remote.album", { browseId }, { signal: ac.signal });
      if (reqSeq !== albumFetchSeq) return;
      if (res && Array.isArray(res.tracks)) {
        const merged = {
          browseId,
          title: res.title || preview.title,
          artist: extractReleaseArtistName(res, preview.artist || "Artista"),
          artistBrowseId: res.artistBrowseId || preview.artistBrowseId || "",
          year: res.year || preview.year || "",
          trackCount: res.trackCount ?? res.tracks.length,
          thumbnailUrl: res.thumbnailUrl || preview.thumbnailUrl || "",
          tracks: res.tracks,
        };
        state.albumsByKey.set(browseId, merged);
        if (state.albumKey === browseId) {
          state.activeAlbum = merged;
        }
      } else {
        state.albumError = "No se pudo cargar el álbum.";
      }
    } catch (err) {
      if (err?.name === "AbortError" || reqSeq !== albumFetchSeq) return;
      if (state.albumKey === browseId) {
        state.albumError = err.message || "Error al cargar el álbum.";
      }
    } finally {
      if (albumFetchAbort === ac) {
        albumFetchAbort = null;
      }
      if (reqSeq === albumFetchSeq && state.albumKey === browseId) {
        state.albumLoading = false;
        notify("album");
      }
    }
  },
  async playAlbum(album, artistInfo = null) {
    if (!album?.browseId) return;
    state.loadingAlbumId = album.browseId;
    if (state.activeView === "artist") notify("artist");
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
    } finally {
      if (state.loadingAlbumId === album.browseId) {
        state.loadingAlbumId = "";
        if (state.activeView === "artist") notify("artist");
      }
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
  async checkAppUpdate() {
    if (state.offlineMode) {
      showToast("Necesitas conexión a internet para buscar actualizaciones.");
      return;
    }
    if (state.appUpdate?.status === "checking" || state.appUpdate?.status === "downloading") {
      return;
    }
    try {
      const res = await bridge.request("appUpdate.check", { manual: true });
      if (res) handleAppUpdateState(res);
      clearTimeout(appUpdateGuardTimer);
      appUpdateGuardTimer = setTimeout(async () => {
        if (state.appUpdate?.status === "checking") {
          try {
            const st = await bridge.request("appUpdate.status");
            if (st) handleAppUpdateState(st);
          } catch {
            handleAppUpdateState({
              status: "error",
              manual: true,
              message: "No se obtuvo respuesta al comprobar actualizaciones.",
            });
          }
        }
      }, 9000);
    } catch (err) {
      showToast(err.message || "No se pudo buscar actualizaciones.");
    }
  },
  async applyAppUpdate() {
    if (state.offlineMode) {
      showToast("Necesitas conexión a internet para descargar la actualización.");
      return;
    }
    try {
      const res = await bridge.request("appUpdate.apply");
      if (res) handleAppUpdateState(res);
    } catch (err) {
      showToast(err.message || "No se pudo iniciar la actualización.");
    }
  },
  async exportUserData() {
    try {
      const pom = pomodoro.snapshot();
      const res = await bridge.request("data.export", {
        uiPrefs: {
          pomodoro: {
            focusMinutes: pom.focusMinutes,
            breakMinutes: pom.breakMinutes,
            pauseMusicOnFinish: pom.pauseMusicOnFinish,
            alarmSound: pom.alarmSound,
          },
        },
      });
      if (res?.cancelled) return;
      showToast(
        `Copia exportada (${res?.playlistsCount || 0} playlists, ${res?.favoritesCount || 0} favoritos, ${res?.artistsCount || 0} artistas)`
      );
    } catch (err) {
      showToast(err.message || "No se pudo exportar la copia de seguridad.");
    }
  },
  openImportUserDataModal() {
    openModal(
      "Importar datos y copia de seguridad",
      `
        <p style="margin:0;color:var(--text-secondary);line-height:1.5;">
          Elige cómo quieres aplicar el archivo <code>.json</code> exportado. Antes de modificar nada, Aether creará automáticamente un respaldo en <code>%APPDATA%\\Aether\\backups\\</code>.
        </p>
        <div class="hero-actions" style="justify-content:flex-end;margin-top:14px;flex-wrap:wrap;gap:8px;">
          <button id="imp-cancel" class="btn btn-ghost" type="button">Cancelar</button>
          <button id="imp-replace" class="btn btn-secondary" type="button">Reemplazar todo</button>
          <button id="imp-merge" class="btn btn-primary" type="button">Fusionar (recomendado)</button>
        </div>
      `,
      (body, close) => {
        const runImport = async (mode) => {
          close();
          try {
            const res = await bridge.request("data.import", { mode });
            if (res?.cancelled) return;
            if (res?.config) {
              if (state.appInfo) state.appInfo.config = res.config;
              applyTheme(res.config.theme || "aether-violet");
              const impStartupMode = String(res.config.startupMode || "").trim().toLowerCase();
              if (impStartupMode === "fast" || impStartupMode === "full") {
                state.startupMode = impStartupMode;
                saveStartupMode(impStartupMode);
              }
              state.downloadPauseSec = Number.isFinite(res.config.downloadPauseSec) ? res.config.downloadPauseSec : 5;
              state.autoplay = res.config.autoplay !== undefined ? Boolean(res.config.autoplay) : true;
              state.shuffle = Boolean(res.config.shuffle);
              state.repeatMode = res.config.repeatMode || "off";
              state.volume = Number.isFinite(res.config.volume) ? res.config.volume : state.volume;
              player.audio.volume = state.volume;
              if (typeof res.config.miniPosition === "string") {
                state.miniPosition = normalizeMiniPosition(res.config.miniPosition);
              }
              state.recentArtists = (Array.isArray(res.config.recentArtists) ? res.config.recentArtists : []).filter((a) =>
                isRealArtistName(a)
              );
              setFollowedArtists(res.config.followedArtists || [], false);
              setDismissedItems(res.config.dismissedArtists || [], res.config.dismissedCards || [], false);
            }
            if (Array.isArray(res?.playlists)) setPlaylists(res.playlists);
            if (Array.isArray(res?.favorites)) setFavorites(res.favorites);
            const pomPref = res?.uiPrefs?.pomodoro;
            if (pomPref && typeof pomPref === "object") {
              if (Number.isFinite(pomPref.focusMinutes)) pomodoro.setFocusMinutes(pomPref.focusMinutes);
              if (Number.isFinite(pomPref.breakMinutes)) pomodoro.setBreakMinutes(pomPref.breakMinutes);
              if (typeof pomPref.alarmSound === "string") pomodoro.setAlarmSound(pomPref.alarmSound);
              if (typeof pomPref.pauseMusicOnFinish === "boolean" && pomodoro.snapshot().pauseMusicOnFinish !== pomPref.pauseMusicOnFinish) {
                pomodoro.togglePauseMusicOnFinish();
              }
            }
            renderAll("init");
            showToast(
              `Datos importados (${res?.playlistsImported || 0} playlists, ${res?.favoritesImported || 0} favoritos, ${res?.artistsImported || 0} artistas)`
            );
          } catch (err) {
            showToast(err.message || "No se pudo importar el archivo seleccionado.");
          }
        };
        body.querySelector("#imp-cancel")?.addEventListener("click", close);
        body.querySelector("#imp-merge")?.addEventListener("click", () => runImport("merge"));
        body.querySelector("#imp-replace")?.addEventListener("click", () => runImport("replace"));
      }
    );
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
            <span class="sidebar-artist-avatar ${thumbUrl ? "remote-img-box is-skeleton" : ""}">
              ${
                thumbUrl
                  ? `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="" />`
                  : `<img src="/assets/aether-icon.svg" alt="" style="width:14px;height:14px;opacity:0.75;" />`
              }
            </span>
            <span class="sidebar-artist-name">${escapeHtml(name)}</span>
          </button>
        `;
      })
      .join("");

    bindRemoteImages(el);

    el.querySelectorAll(".sidebar-artist-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = list[Number(btn.dataset.artIdx)];
        if (item) {
          const spot = state.artistSpotlights.get(String(item.name || "").trim().toLowerCase());
          const thumb = item.thumbnailUrl || spot?.thumbnailUrl || "";
          actions.openArtistProfile({ name: item.name, browseId: item.browseId || "", thumbnailUrl: thumb });
        }
      });
    });
    if (isAetherBaseTheme()) syncUnifiedSidebarDroplet(false);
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
        const isRemoteCover = Boolean(coverUrl && !coverUrl.startsWith("data:"));
        return `
          <button class="playlist-nav-item ${state.activeView === "playlist-detail" && state.activePlaylistId === pl.id ? "active" : ""}" data-pl-id="${escapeHtml(pl.id)}" type="button">
            <span class="sidebar-pl-cover ${isRemoteCover ? "remote-img-box is-skeleton" : ""}">
              ${
                coverUrl
                  ? (isRemoteCover
                      ? `<img data-remote-img="1" data-src="${escapeHtml(coverUrl)}" alt="" />`
                      : `<img src="${escapeHtml(coverUrl)}" alt="" />`)
                  : `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>`
              }
            </span>
            <span class="playlist-nav-name">${escapeHtml(pl.name)}</span>
            <span class="playlist-nav-count">${count}</span>
          </button>
        `;
      })
      .join("");
    bindRemoteImages(el);
    el.querySelectorAll(".playlist-nav-item").forEach((btn) => {
      btn.addEventListener("click", () => actions.openPlaylist(btn.dataset.plId));
    });
    if (isAetherBaseTheme()) syncUnifiedSidebarDroplet(false);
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
  appEl?.classList.toggle("view-playlists", state.activeView === "playlists" || state.activeView === "playlist-detail");
  syncPomodoroBackdrop(state.activeView === "pomodoro" && !state.miniMode);

  const offlinePill = document.getElementById("btn-offline-pill");
  const offlinePillLabel = document.getElementById("offline-pill-label");
  if (offlinePill) {
    offlinePill.classList.toggle("hidden", !state.offlineMode || Boolean(state.miniMode));
    offlinePill.disabled = Boolean(state.reconnecting);
    if (offlinePillLabel) {
      offlinePillLabel.textContent = state.reconnecting
        ? "Reconectando..."
        : (state.offlineReason === "yt-dlp no disponible"
          ? "Sin yt-dlp · Reintentar"
          : "Sin conexión · Reconectar");
    }
  }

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
  const volPct = Math.round((state.muted ? 0 : state.volume) * 100);
  volSlider.value = String(volPct);
  volSlider.style.setProperty("--volume-pct", `${volPct}%`);
  document.getElementById("vol-waves").classList.toggle("hidden", state.muted || state.volume === 0);
  syncNavActivePill();
}

let navPillInitialized = false;

function syncNavActivePill(instant = false) {
  if (isAetherBaseTheme()) {
    const legacy = document.getElementById("nav-active-pill");
    if (legacy) legacy.classList.remove("is-visible");
    syncUnifiedSidebarDroplet(instant || !navPillInitialized);
    navPillInitialized = true;
    return;
  }

  const pill = document.getElementById("nav-active-pill");
  const navGroup = pill?.parentElement;
  if (!pill || !navGroup) return;

  const activeBtn = navGroup.querySelector(".nav-item.active");
  if (!activeBtn) {
    pill.classList.remove("is-visible");
    return;
  }

  const top = activeBtn.offsetTop;
  const h = activeBtn.offsetHeight;
  if (h <= 0) {
    pill.classList.remove("is-visible");
    return;
  }

  const applyInstant = instant || !navPillInitialized;

  if (applyInstant) {
    pill.classList.add("is-instant");
  } else {
    pill.classList.remove("is-instant");
  }

  pill.style.transform = `translateY(${top}px)`;
  pill.style.height = `${h}px`;
  pill.classList.add("is-visible");

  if (applyInstant) {
    navPillInitialized = true;
    void pill.offsetHeight;
    requestAnimationFrame(() => pill.classList.remove("is-instant"));
  }
}

let lastAnimatedViewKey = "";
let viewTransitionSeq = 0;
let viewExitTimer = null;
let viewEnterTimer = null;

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function mountCurrentView(container) {
  if (!container) return;
  clearLiquidContainerState(container);
  if (state.activeView !== "settings") {
    destroySettingsDecor();
  }
  if (state.activeView !== "artist") {
    closeArtistBioDrawer();
  }
  if (state.activeView === "remote") {
    renderRemoteView(container, actions);
  } else if (state.activeView === "artist") {
    renderArtistView(container, actions);
  } else if (state.activeView === "album") {
    renderAlbumView(container, actions);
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

let pendingScrollReset = false;

function resetMainScroll(container) {
  if (container) {
    container.scrollTop = 0;
    container.scrollLeft = 0;
  }
  const mainArea = document.querySelector(".main-area");
  if (mainArea) {
    mainArea.scrollTop = 0;
    mainArea.scrollLeft = 0;
  }
  const mainEl = document.querySelector(".main-content");
  if (mainEl) {
    mainEl.scrollTop = 0;
  }
  if (document.documentElement) document.documentElement.scrollTop = 0;
  if (document.body) document.body.scrollTop = 0;
  try {
    window.scrollTo(0, 0);
  } catch {
    // Ignore unsupported scrollTo environments
  }
}

function renderActiveView() {
  const container = document.getElementById("view-container");
  if (!container) return;
  const nextViewKey = `${state.activeView}:${state.activePlaylistId || ""}:${state.artistProfileKey || ""}:${state.albumKey || ""}`;
  const prevViewKey = lastAnimatedViewKey;
  const isViewChange = nextViewKey !== prevViewKey;
  lastAnimatedViewKey = nextViewKey;
  if (isViewChange) {
    pendingScrollReset = true;
  }

  if (!isViewChange) {
    clearTimeout(viewExitTimer);
    viewExitTimer = null;
    container.classList.remove("view-exit");
    mountCurrentView(container);
    syncLiquidTabPills(container);
    syncLiquidListDroplets(container);
    if (pendingScrollReset) {
      pendingScrollReset = false;
      resetMainScroll(container);
      requestAnimationFrame(() => resetMainScroll(container));
    }
    return;
  }

  const seq = ++viewTransitionSeq;
  clearTimeout(viewExitTimer);
  clearTimeout(viewEnterTimer);
  viewExitTimer = null;
  viewEnterTimer = null;

  const reduced = prefersReducedMotion();
  const isLiquid = isAetherBaseTheme();
  const exitMs = isLiquid ? 95 : 80;
  const enterMs = isLiquid ? 360 : 240;

  if (prevViewKey && !reduced) {
    container.classList.remove("view-enter");
    container.classList.add("view-exit");
    viewExitTimer = setTimeout(() => {
      if (seq !== viewTransitionSeq) return;
      viewExitTimer = null;
      container.classList.remove("view-exit");
      mountCurrentView(container);
      applyLiquidViewStagger(container);
      syncLiquidTabPills(container);
      syncLiquidListDroplets(container);
      pendingScrollReset = false;
      resetMainScroll(container);
      requestAnimationFrame(() => {
        resetMainScroll(container);
        promoteVisibleImages(container, { forceAll: false });
      });
      void container.offsetWidth;
      container.classList.add("view-enter");
      viewEnterTimer = setTimeout(() => {
        if (seq !== viewTransitionSeq) return;
        viewEnterTimer = null;
        container.classList.remove("view-enter");
      }, enterMs);
    }, exitMs);
  } else {
    container.classList.remove("view-exit", "view-enter");
    mountCurrentView(container);
    applyLiquidViewStagger(container);
    syncLiquidTabPills(container);
    syncLiquidListDroplets(container);
    pendingScrollReset = false;
    resetMainScroll(container);
    requestAnimationFrame(() => {
      resetMainScroll(container);
      promoteVisibleImages(container, { forceAll: false });
    });
    if (!reduced) {
      void container.offsetWidth;
      container.classList.add("view-enter");
      viewEnterTimer = setTimeout(() => {
        if (seq !== viewTransitionSeq) return;
        viewEnterTimer = null;
        container.classList.remove("view-enter");
      }, enterMs);
    }
  }
}

function renderAll(reason) {
  if (reason === "volume") {
    renderControlsAndStatus();
    return;
  }

  if (reason === "lyrics" || reason === "related" || reason === "queue") {
    if (state.activeView === "now-playing") {
      renderActiveView();
    }
    return;
  }

  if (reason === "controls") {
    renderControlsAndStatus();
    if (state.activeView === "now-playing") {
      renderActiveView();
    }
    return;
  }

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

  if (immediate) {
    if (query.length < 1) return;
    executeTypeaheadSearch(query);
    return;
  }

  if (query.length === 0) {
    setSearchSpinner(false);
    state.searchSuggestions = [];
    state.searchSongPreviews = [];
    state.suggestionsLoading = false;
    // Keep recents dropdown visible while focused
    state.suggestionsOpen = document.activeElement?.id === "global-search-input";
    renderSuggestionsDropdown();
    if (state.activeView === "remote") {
      const hadQuery = Boolean(state.remoteQuery.trim());
      state.remoteQuery = "";
      state.remoteTopArtist = null;
      state.remoteResults = [];
      state.remoteAlbums = [];
      state.remotePlaylists = [];
      state.remoteIntent = null;
      state.remoteLoading = false;
      state.remoteError = "";
      if (hadQuery && state.exploreLoaded && !state.exploreActiveParams) {
        rotateExploreCategoryCovers();
      }
      renderActiveView();
    }
    return;
  }

  // Paint local/fuzzy matches immediately (0ms), then fetch remote ytmusicapi suggestions with ~80ms debounce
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
        { query, limit: 6 },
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
  }, 80);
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
    state.suggestionsOpen = true;
    renderSuggestionsDropdown();
  });

  globalSearch.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      hideSuggestions();
      return;
    }
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      const nodes = getSuggestionSelectableNodes();
      if (!state.suggestionsOpen) {
        state.suggestionsOpen = true;
        renderSuggestionsDropdown();
        return;
      }
      if (nodes.length === 0) return;
      ev.preventDefault();
      if (ev.key === "ArrowDown") {
        state.suggestionActiveIndex = (state.suggestionActiveIndex + 1) % nodes.length;
      } else {
        state.suggestionActiveIndex = state.suggestionActiveIndex <= 0
          ? nodes.length - 1
          : state.suggestionActiveIndex - 1;
      }
      syncSuggestionHighlight();
      return;
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      const nodes = getSuggestionSelectableNodes();
      if (state.suggestionsOpen && state.suggestionActiveIndex >= 0 && nodes[state.suggestionActiveIndex]) {
        nodes[state.suggestionActiveIndex].click();
        return;
      }
      const q = globalSearch.value.trim();
      if (!q) return;
      triggerLiveSearch(q, true);
    }
  });

  clearBtn.addEventListener("click", () => {
    const hadQuery = Boolean(state.remoteQuery.trim());
    globalSearch.value = "";
    state.filterQuery = "";
    state.remoteQuery = "";
    state.remoteResolvedQuery = "";
    state.remoteTopArtist = null;
    state.remoteResults = [];
    state.remoteAlbums = [];
    state.remotePlaylists = [];
    state.remoteIntent = null;
    state.remoteSearchTab = "all";
    state.remoteError = "";
    if (state.activeView === "remote" && hadQuery && state.exploreLoaded && !state.exploreActiveParams) {
      rotateExploreCategoryCovers();
    }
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

  document.getElementById("btn-whats-new-indicator")?.addEventListener("click", () => {
    const currentVersion = state.appInfo?.version || state.appUpdate?.currentVersion || getAppVersion();
    markWhatsNewAsRead(currentVersion);
    openWhatsNewModal({
      currentVersion,
      releaseNotes: state.appUpdate?.releaseNotes || "",
      onDismiss: (dismissedVer) => markWhatsNewAsRead(dismissedVer),
    });
  });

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
  document.getElementById("btn-win-close")?.addEventListener("click", async () => {
    await flushSessionPulse({ force: false, timeoutMs: 350 }).catch(() => {});
    bridge.request("window.close").catch(() => {});
  });
  document.getElementById("btn-offline-pill")?.addEventListener("click", () => {
    actions.reconnectOnline();
  });
  document.getElementById("lily-boot-close")?.addEventListener("click", async () => {
    await flushSessionPulse({ force: false, timeoutMs: 350 }).catch(() => {});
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
  window.addEventListener("resize", () => syncNavActivePill(true));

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

  const openExpandedSong = async (ev) => {
    if (ev?.target?.closest?.(".artist-inline-link")) return;
    if (!getCurrentTrack()) return;
    if (state.miniMode) {
      await actions.toggleMiniMode();
    }
    if (state.activeView !== "now-playing") {
      actions.navigate("now-playing");
    }
  };
  document.getElementById("player-artist")?.addEventListener("click", async (ev) => {
    const btn = ev.target.closest(".artist-inline-link");
    if (!btn) return;
    ev.preventDefault();
    ev.stopPropagation();
    const artistName = String(btn.dataset.openArtist || "").trim();
    if (!artistName) return;
    if (state.miniMode) {
      await actions.toggleMiniMode();
    }
    if (state.immersiveMode) {
      state.immersiveMode = false;
    }
    actions.openArtistProfile({ name: artistName });
  });
  document.querySelector(".player-left .track-art")?.addEventListener("click", openExpandedSong);
  document.querySelector(".player-left .track-meta")?.addEventListener("click", openExpandedSong);

  document.getElementById("volume-slider").addEventListener("input", (ev) => {
    ev.target.style.setProperty("--volume-pct", `${Number(ev.target.value)}%`);
    player.setVolume(Number(ev.target.value) / 100);
  });

  const seekSlider = document.getElementById("seek-slider");
  seekSlider.addEventListener("pointerdown", () => {
    player._seeking = true;
  });
  seekSlider.addEventListener("input", (ev) => {
    const fraction = Math.max(0, Math.min(1, Number(ev.target.value) / 1000));
    const audioEl = document.getElementById("audio-element");
    const dur = Number.isFinite(audioEl?.duration) && audioEl.duration > 0
      ? audioEl.duration
      : (getCurrentTrack()?.durationSec || 0);
    if (dur > 0) {
      const tc = document.getElementById("time-current");
      if (tc) tc.textContent = formatTime(fraction * dur);
    }
    document.documentElement.style.setProperty("--progress-pct", `${(fraction * 100).toFixed(2)}%`);
    previewTurntableSeek(fraction, dur);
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
  window.addEventListener("error", (ev) => {
    if (!lilyDismissScheduled) {
      logBoot("window:error", `${ev?.message || "Error JS"} @ ${ev?.filename || ""}:${ev?.lineno || 0}`);
    }
  });
  window.addEventListener("unhandledrejection", (ev) => {
    if (!lilyDismissScheduled) {
      const reason = ev?.reason?.message || String(ev?.reason || "Unhandled rejection");
      logBoot("window:unhandledrejection", reason);
    }
  });

  window.addEventListener("aether:artist-thumb-failed", (ev) => {
    const rawName = String(ev?.detail?.name || "").trim();
    if (!rawName || state.offlineMode) return;
    const key = rawName.toLowerCase();
    const existing = state.artistSpotlights.get(key);
    if (existing) {
      existing.thumbnailUrl = "";
    }
    if (Array.isArray(state.followedArtists)) {
      for (const fa of state.followedArtists) {
        if (String(fa?.name || "").trim().toLowerCase() === key) {
          fa.thumbnailUrl = "";
        }
      }
    }
    actions.loadHomeArtists();
  });

  startSplashWatchdog();
  logBoot("bootstrap:start", `theme=${state.theme || "aether-violet"}`);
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
  initLiquidGlassResizeObserver();
  pomodoro.subscribe((snap) => syncPomodoroUi(snap));
  subscribe((_, reason) => {
    if (!isBootstrappingState) renderAll(reason);
  });

  bridge.on("updater.status", (payload) => {
    if (payload) {
      handleUpdaterState(payload);
    }
  });

  bridge.on("appUpdate.state", (payload) => {
    if (payload) {
      handleAppUpdateState(payload);
    }
  });

  bridge.on("engine.status", (payload) => {
    logBoot("engine:status", `state=${payload?.state || "?"} ready=${Boolean(payload?.ready)} src=${payload?.pythonSource || ""}`);
    if (payload?.updater) {
      handleUpdaterState(payload.updater);
    }
    if (payload?.ready || payload?.state === "ready") {
      lilyEngineReady = true;
      markBootPerf("engineReady");
      notifyUmbraEngineReady();
      retryFailedRemoteImages();
      if (internetState === "online" && !lilyPreloadStarted) {
        startInitialPreloadAndDismiss(false);
      }
    } else if (payload?.state === "error" || payload?.state === "unavailable") {
      if (!lilyDismissScheduled) {
        showSplashRetryOrOffline(
          "Error al iniciar el motor de audio",
          payload?.error || "El motor Python no pudo iniciarse. Puedes reintentar o entrar en modo sin conexión.",
          payload?.error || "Motor de audio no disponible"
        );
      } else {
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
    lilySplash.setTask?.("init", { tag: "INIT", label: "Entorno listo", status: "done" });
    let dataDone = 0;
    lilySplash.setTask?.("data", {
      tag: "DATA",
      label: "Verificando datos locales",
      done: 0,
      total: 4,
      status: "running",
    });
    const trackDataStep = (p) => {
      const onStep = () => {
        dataDone += 1;
        lilySplash.setTask?.("data", {
          tag: "DATA",
          label: "Verificando datos locales",
          done: Math.min(dataDone, 4),
          total: 4,
          status: dataDone >= 4 ? "done" : "running",
        });
      };
      Promise.resolve(p).then(onStep, onStep);
      return p;
    };
    const [info, lib, pls, favs] = await Promise.all([
      trackDataStep(bridge.request("app.info")),
      trackDataStep(bridge.request("library.list")),
      trackDataStep(bridge.request("playlists.list")),
      trackDataStep(bridge.request("favorites.list")),
    ]);

    state.appInfo = info;
    syncBrandFromAppInfo(info);
    syncUmbraBrandVersion();
    state.launchAtStartup = Boolean(info?.launchAtStartup);
    if (info?.window) {
      syncWindowMaximizeIcon(Boolean(info.window.maximized));
      state.miniMode = Boolean(info.window.miniMode);
      if (typeof info.window.miniPosition === "string") {
        state.miniPosition = normalizeMiniPosition(info.window.miniPosition);
      }
    }
  setSearchHistoryPersister((list) => {
    bridge.request("config.update", { searchHistory: list }).catch(() => {});
  });

  if (info?.config) {
      state.shuffle = Boolean(info.config.shuffle);
      state.repeatMode = info.config.repeatMode || "off";
      state.autoplay = info.config.autoplay !== undefined ? Boolean(info.config.autoplay) : true;
      state.volume = Number.isFinite(info.config.volume) ? info.config.volume : 0.85;
      state.downloadPauseSec = Number.isFinite(info.config.downloadPauseSec) ? info.config.downloadPauseSec : 5;
      if (typeof info.config.miniPosition === "string") {
        state.miniPosition = normalizeMiniPosition(info.config.miniPosition);
      }
      const cfgSeenVer = String(info.config.lastSeenChangelogVersion || "").trim();
      state.lastSeenChangelogVersion = cfgSeenVer;
      saveLastSeenChangelogVersion(cfgSeenVer);
      whatsNewConfigLoaded = true;
      const cfgOnboardVer = String(info.config.onboardingCompletedVersion || "").trim();
      if (cfgOnboardVer) {
        state.onboardingCompletedVersion = cfgOnboardVer;
        saveOnboardingCompletedVersion(cfgOnboardVer);
      }
      if (typeof info.config.skipIntro === "boolean") {
        state.skipIntro = info.config.skipIntro;
        saveSkipIntro(info.config.skipIntro);
      }
      const umbra16Applied = Boolean(info.config.umbra16DefaultApplied);
      saveUmbra16DefaultApplied(umbra16Applied);
      let initialTheme = normalizeAetherThemeId(info.config.theme || "aether-violet");
      try {
        const localSaved = normalizeAetherThemeId(localStorage.getItem("aether.theme"));
        if (
          localSaved &&
          localSaved.startsWith("aether-") &&
          THEME_PRESETS.some((t) => t.id === localSaved) &&
          initialTheme === "aether-violet" &&
          localSaved !== initialTheme
        ) {
          // Guard against an older running C++ binary dropping new aether-* subtheme IDs
          initialTheme = localSaved;
          bridge.request("config.update", { theme: localSaved }).catch(() => {});
        }
      } catch {
        // Ignore localStorage read failures
      }
      if (UMBRA_THEME_ENABLED && !umbra16Applied) {
        if (initialTheme && initialTheme !== "classic-shelf" && initialTheme !== "umbra") {
          try {
            localStorage.setItem("aether.lastBaseTheme", initialTheme);
          } catch {
            // Ignore localStorage failures
          }
        }
        initialTheme = "umbra";
        saveUmbra16DefaultApplied(true);
        bridge.request("config.update", { theme: "umbra", umbra16DefaultApplied: true }).catch(() => {});
      }
      applyTheme(initialTheme);
      if (Array.isArray(info.config.searchHistory)) {
        hydrateSearchHistoryFromConfig(info.config.searchHistory);
      } else {
        hydrateSearchHistoryFromConfig([]);
      }
      const cfgStartupMode = String(info.config.startupMode || "").trim().toLowerCase();
      if (cfgStartupMode === "fast" || cfgStartupMode === "full") {
        state.startupMode = cfgStartupMode;
        saveStartupMode(cfgStartupMode);
      } else {
        state.startupMode = loadStartupMode();
      }
      if (window.__aetherBootPerf) {
        window.__aetherBootPerf.mode = state.startupMode;
      }
      lilyMinDoneAt = bootT0 + (state.startupMode === "fast" ? 240 : 750);
      state.recentArtists = (Array.isArray(info.config.recentArtists) ? info.config.recentArtists : []).filter((a) =>
        isRealArtistName(a)
      );
      setFollowedArtists(info.config.followedArtists || [], false);
      setDismissedItems(info.config.dismissedArtists || [], info.config.dismissedCards || [], false);
      player.audio.volume = state.volume;
    }
    if (info?.appUpdate) {
      state.appUpdate = { ...state.appUpdate, ...info.appUpdate };
    }
    syncWhatsNewBellIndicator();
    if (info?.engine?.updater) {
      handleUpdaterState(info.engine.updater);
      if (info.engine.updater.status === "running" || info.engine.updater.status === "pending") {
        startUpdaterFallbackPoll();
      }
    }

    isBootstrappingState = true;
    try {
      setTracks(lib?.tracks || [], lib?.folder);
      setPlaylists(pls?.playlists || []);
      setFavorites(favs?.favorites || []);
      hydrateHomeCache();
    } finally {
      isBootstrappingState = false;
    }
    player._syncNowPlaying();
    renderAll("init");
    markBootPerf("firstPaint", `mode=${state.startupMode}`);

    if (info?.engine?.ready || info?.engine?.state === "ready") {
      lilyEngineReady = true;
      markBootPerf("engineReady", "fromAppInfo");
      notifyUmbraEngineReady();
    }
    logBoot("bootstrap:info", `version=${info?.version || "?"} engineState=${info?.engine?.state || "?"} src=${info?.engine?.pythonSource || ""}`);

    if (state.startupMode === "fast") {
      dismissSplashOnce(false, { immediate: true });
      verifyStartupReadiness(false).catch(() => {});
    } else {
      await verifyStartupReadiness(false);
    }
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
    logBoot("bootstrap:error", err?.message || String(err));
    showSplashRetryOrOffline(
      "Error al iniciar Aether",
      err?.message || "No se pudo completar la carga inicial. Puedes reintentar o entrar en modo sin conexión.",
      err?.message || "Error de inicio"
    );
  }
}

bootstrap();
