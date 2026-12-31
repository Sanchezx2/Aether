import { bridge } from "./bridge.js";
import {
  buildMediaUrl,
  formatTime,
  getCurrentTrack,
  isCleanTrackVersion,
  isTrackFavorite,
  notify,
  rememberTrackDuration,
  renderArtistLinksHtml,
  state,
} from "./state.js";
import { recordPulseTrackPlay, startSessionPulse } from "./sessionPulse.js";
import { applyTrackBackdrop } from "./theme.js";
import { animatePlayerTrackChange, syncLiquidListDroplets } from "./liquidGlass.js";
import { notifyTurntableSeek, syncLyricsProgress, syncTurntableProgress } from "./views/nowPlayingView.js";

const PREFETCH_MIN_PLAYED_SEC = 20;
const PREFETCH_REMAINING_SEC = 45;
const PREFETCH_MIN_SHORT_TRACK_SEC = 3;
const PREFETCH_TTL_MS = 12 * 60 * 1000;
const PREFETCH_MAX_ENTRIES = 8;

const MAX_TRACK_RETRIES = 2;
const RETRY_BACKOFF_MS = [450, 900];
const MAX_CONSECUTIVE_SKIPS = 4;
const SKIP_DELAY_MS = 350;

function sanitizeQueueTracks(tracks, startIndex = -1) {
  const source = Array.isArray(tracks) ? tracks.map((t) => ({ ...t })) : [];
  if (source.length <= 1) {
    return { list: source, idx: Math.max(0, startIndex) };
  }
  const anchorTrack = startIndex >= 0 && startIndex < source.length ? source[startIndex] : null;
  const filtered = [];
  let newStartIdx = 0;
  for (let i = 0; i < source.length; i += 1) {
    const tr = source[i];
    const isAnchor = i === startIndex;
    if (!isAnchor && isCleanTrackVersion(tr)) {
      continue;
    }
    if (isAnchor) {
      newStartIdx = filtered.length;
    }
    filtered.push(tr);
  }
  const finalList = filtered.length > 0 ? filtered : source;
  const finalIdx = anchorTrack
    ? Math.max(0, Math.min(newStartIdx, finalList.length - 1))
    : Math.max(0, Math.min(startIndex, finalList.length - 1));
  return { list: finalList, idx: finalIdx };
}

class AetherPlayer {
  constructor() {
    this.audio = document.getElementById("audio-element");
    this._seeking = false;
    this._onToast = null;
    this._onAutoplayNext = null;
    this._loadSeq = 0;
    this._streamAbort = null;
    this._clearing = false;

    // Prefetch cache (videoId -> { stream, streamUrl, resolvedAtMs, ttlMs })
    this._prefetchCache = new Map();
    this._prefetchInFlightVideoId = "";
    this._prefetchInFlightPromise = null;
    this._prefetchAbort = null;
    this._plannedShuffleNextIdx = -1;

    // Silent retry & smart skip state
    this._currentTrackRetryCount = 0;
    this._consecutiveFailedTracks = 0;
    this._attemptFailedHandled = false;
    this._retryTimer = null;
    this._skipTimer = null;
    this._lastPulsePlaySeq = -1;
  }

  init(onToast, onAutoplayNext = null) {
    this._onToast = onToast;
    this._onAutoplayNext = onAutoplayNext;
    this.audio.volume = state.volume;

    startSessionPulse(
      this.audio,
      () => getCurrentTrack(),
      (artistName) => {
        const key = String(artistName || "").trim().toLowerCase();
        return state.artistSpotlights?.get?.(key)?.thumbnailUrl || "";
      }
    );

    this.audio.addEventListener("play", () => {
      state.isPlaying = true;
      this._syncPlayButtons();
    });

    this.audio.addEventListener("playing", () => {
      state.isPlaying = true;
      this._consecutiveFailedTracks = 0;
      this._currentTrackRetryCount = 0;
      this._attemptFailedHandled = false;
      this._setBuffering(false);
      this._syncNowPlaying();
      this._syncPlayButtons();
      if (this._lastPulsePlaySeq !== this._loadSeq) {
        this._lastPulsePlaySeq = this._loadSeq;
        recordPulseTrackPlay(getCurrentTrack());
      }
    });

    this.audio.addEventListener("pause", () => {
      state.isPlaying = false;
      this._syncPlayButtons();
    });

    this.audio.addEventListener("waiting", () => {
      if (this.audio.getAttribute("src")) {
        this._setBuffering(true);
      }
    });

    this.audio.addEventListener("stalled", () => {
      if (this.audio.getAttribute("src") && !this.audio.paused) {
        this._setBuffering(true);
      }
    });

    this.audio.addEventListener("canplay", () => {
      if (this.audio.getAttribute("src") && !this.audio.paused) {
        this._setBuffering(false);
      }
    });

    this.audio.addEventListener("loadedmetadata", () => {
      const track = getCurrentTrack();
      if (track && Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
        rememberTrackDuration(track, this.audio.duration);
        notify("duration");
      }
      this._syncProgress();
    });

    this.audio.addEventListener("timeupdate", () => {
      if (!this._seeking) {
        this._syncProgress();
      }
    });

    this.audio.addEventListener("ended", () => {
      this._setBuffering(false);
      if (state.repeatMode === "one") {
        this.audio.currentTime = 0;
        recordPulseTrackPlay(getCurrentTrack());
        this.audio.play().catch(() => {});
        return;
      }
      const hasNextInQueue = state.queueIndex + 1 < state.queue.length;
      if (!hasNextInQueue && state.repeatMode === "off" && state.autoplay && this._onAutoplayNext) {
        const finishedTrack = getCurrentTrack();
        this._onAutoplayNext(finishedTrack);
        return;
      }
      this.next(true);
    });

    this.audio.addEventListener("error", () => {
      if (this._clearing || !this.audio.getAttribute("src")) {
        return;
      }
      const track = getCurrentTrack();
      if (!track) return;
      const errCode = this.audio.error?.code || 0;
      this._handlePlaybackFailure(track, this._loadSeq, `audio_error_${errCode}`);
    });
  }

  _clearPendingTimers() {
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
    if (this._skipTimer) {
      clearTimeout(this._skipTimer);
      this._skipTimer = null;
    }
  }

  _cancelPrefetchInFlight() {
    if (this._prefetchAbort) {
      this._prefetchAbort.abort();
      this._prefetchAbort = null;
    }
    this._prefetchInFlightVideoId = "";
    this._prefetchInFlightPromise = null;
  }

  invalidatePrefetch(clearCache = true) {
    this._plannedShuffleNextIdx = -1;
    this._cancelPrefetchInFlight();
    if (clearCache) {
      this._prefetchCache.clear();
    }
  }

  getPrefetchState() {
    const entries = [];
    const now = Date.now();
    for (const [videoId, entry] of this._prefetchCache.entries()) {
      entries.push({
        videoId,
        ageMs: now - entry.resolvedAtMs,
        ttlMs: entry.ttlMs,
        valid: (now - entry.resolvedAtMs) < entry.ttlMs,
      });
    }
    return {
      inFlightVideoId: this._prefetchInFlightVideoId,
      plannedShuffleNextIdx: this._plannedShuffleNextIdx,
      retryCount: this._currentTrackRetryCount,
      consecutiveFailures: this._consecutiveFailedTracks,
      cached: entries,
    };
  }

  _getValidPrefetch(videoId) {
    if (!videoId) return null;
    const entry = this._prefetchCache.get(videoId);
    if (!entry) return null;
    if ((Date.now() - entry.resolvedAtMs) >= entry.ttlMs) {
      this._prefetchCache.delete(videoId);
      return null;
    }
    return entry;
  }

  _storePrefetch(videoId, stream, streamUrl) {
    if (!videoId || !streamUrl) return;
    const rawTtlSec = Number(stream?.ttlSec);
    const serverTtlMs = Number.isFinite(rawTtlSec) && rawTtlSec > 60
      ? Math.max(60 * 1000, (rawTtlSec - 120) * 1000)
      : PREFETCH_TTL_MS;
    const ttlMs = Math.min(PREFETCH_TTL_MS, serverTtlMs);
    const resolvedAtMs = Number.isFinite(Number(stream?.resolvedAtMs)) && Number(stream.resolvedAtMs) > 0
      ? Number(stream.resolvedAtMs)
      : Date.now();

    if (this._prefetchCache.has(videoId)) {
      this._prefetchCache.delete(videoId);
    }
    this._prefetchCache.set(videoId, {
      stream: stream || null,
      streamUrl,
      resolvedAtMs,
      ttlMs,
    });
    while (this._prefetchCache.size > PREFETCH_MAX_ENTRIES) {
      const oldestKey = this._prefetchCache.keys().next().value;
      if (oldestKey === undefined) break;
      this._prefetchCache.delete(oldestKey);
    }
  }

  _peekNextQueueIndex(fromEnded = false) {
    if (state.queue.length === 0) return -1;
    if (fromEnded && state.repeatMode === "one") return -1;

    if (state.shuffle && state.queue.length > 1) {
      if (
        this._plannedShuffleNextIdx >= 0 &&
        this._plannedShuffleNextIdx < state.queue.length &&
        this._plannedShuffleNextIdx !== state.queueIndex
      ) {
        return this._plannedShuffleNextIdx;
      }
      let nextIdx = state.queueIndex;
      while (nextIdx === state.queueIndex) {
        nextIdx = Math.floor(Math.random() * state.queue.length);
      }
      this._plannedShuffleNextIdx = nextIdx;
      return nextIdx;
    }

    if (state.queueIndex + 1 < state.queue.length) {
      return state.queueIndex + 1;
    }
    if (state.queue.length > 1 && (state.repeatMode === "all" || !fromEnded)) {
      return 0;
    }
    return -1;
  }

  _onQueueChanged() {
    this._plannedShuffleNextIdx = -1;
    const nextIdx = this._peekNextQueueIndex(true);
    const nextTrack = nextIdx >= 0 ? state.queue[nextIdx] : null;
    if (
      this._prefetchInFlightVideoId &&
      (!nextTrack || !nextTrack.isRemote || nextTrack.videoId !== this._prefetchInFlightVideoId)
    ) {
      this._cancelPrefetchInFlight();
    }
    if (state.isPlaying && !this.audio.paused) {
      this._maybePrefetchNext();
    }
  }

  _maybePrefetchNext() {
    if (this.audio.paused || !state.isPlaying) return;
    if (state.repeatMode === "one") return;

    const cur = this.audio.currentTime || 0;
    const dur = Number.isFinite(this.audio.duration) && this.audio.duration > 0
      ? this.audio.duration
      : (getCurrentTrack()?.durationSec || 0);

    const reachedElapsedWindow = cur >= PREFETCH_MIN_PLAYED_SEC;
    const reachedRemainingWindow = dur > 0 && cur >= PREFETCH_MIN_SHORT_TRACK_SEC && (dur - cur) <= PREFETCH_REMAINING_SEC;
    if (!reachedElapsedWindow && !reachedRemainingWindow) {
      return;
    }

    const nextIdx = this._peekNextQueueIndex(true);
    if (nextIdx < 0 || nextIdx === state.queueIndex) return;
    const nextTrack = state.queue[nextIdx];
    if (!nextTrack || !nextTrack.isRemote || !nextTrack.videoId) return;

    const vid = nextTrack.videoId;
    if (this._getValidPrefetch(vid)) return;
    if (this._prefetchInFlightVideoId === vid) return;

    this._cancelPrefetchInFlight();
    const controller = new AbortController();
    this._prefetchAbort = controller;
    this._prefetchInFlightVideoId = vid;

    const promise = bridge
      .request("remote.stream", { videoId: vid }, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return null;
        const stream = res?.stream || null;
        const streamUrl = res?.streamUrl || buildMediaUrl(nextTrack);
        if (stream) {
          if (!nextTrack.durationSec && stream.durationSec) {
            rememberTrackDuration(nextTrack, stream.durationSec);
          }
          if (!nextTrack.thumbnailUrl && stream.thumbnailUrl) {
            nextTrack.thumbnailUrl = stream.thumbnailUrl;
          }
        }
        this._storePrefetch(vid, stream, streamUrl);
        return this._getValidPrefetch(vid);
      })
      .catch(() => null)
      .finally(() => {
        if (this._prefetchInFlightVideoId === vid) {
          this._prefetchInFlightVideoId = "";
          this._prefetchInFlightPromise = null;
          this._prefetchAbort = null;
        }
      });

    this._prefetchInFlightPromise = promise;
  }

  _stopAudioImmediately() {
    this._clearPendingTimers();
    if (this._streamAbort) {
      this._streamAbort.abort();
      this._streamAbort = null;
    }
    this._clearing = true;
    try {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
    } finally {
      this._clearing = false;
    }
    state.isPlaying = false;
    this._syncPlayButtons();
    this._setBuffering(false);
    document.getElementById("time-current").textContent = "0:00";
    document.getElementById("time-total").textContent = "0:00";
    document.getElementById("seek-slider").value = "0";
    document.documentElement.style.setProperty("--progress-pct", "0%");
  }

  _setBuffering(active) {
    state.isBuffering = Boolean(active);
    const trackEl = document.querySelector(".player-progress-track");
    const loadingBar = document.getElementById("progress-loading-bar");
    trackEl?.classList.toggle("is-loading", state.isBuffering);
    loadingBar?.classList.toggle("hidden", !state.isBuffering);
  }

  _setStatusSubtitle(label, track) {
    const artistEl = document.getElementById("player-artist");
    if (!artistEl) return;
    const suffix = track?.artist ? ` · ${track.artist}` : "";
    artistEl.textContent = `${label}${suffix}`;
  }

  _handlePlaybackFailure(track, seq, reason) {
    if (!track || seq !== this._loadSeq || this._attemptFailedHandled) {
      return;
    }
    this._attemptFailedHandled = true;
    console.warn(`[Player] Playback failure on "${track.title}" (retry=${this._currentTrackRetryCount}, streak=${this._consecutiveFailedTracks}):`, reason);

    if (track.videoId) {
      this._prefetchCache.delete(track.videoId);
    }

    // 1. Silent auto-retry (up to MAX_TRACK_RETRIES) refreshing yt-dlp URL from scratch
    if (track.isRemote && track.videoId && this._currentTrackRetryCount < MAX_TRACK_RETRIES) {
      const nextRetry = this._currentTrackRetryCount + 1;
      this._currentTrackRetryCount = nextRetry;
      const delayMs = RETRY_BACKOFF_MS[nextRetry - 1] ?? 900;
      this._setBuffering(true);
      this._setStatusSubtitle(`Reconectando (intento ${nextRetry}/${MAX_TRACK_RETRIES})...`, track);
      state.isPlaying = false;
      this._syncPlayButtons();

      this._retryTimer = setTimeout(() => {
        this._retryTimer = null;
        if (seq !== this._loadSeq) return;
        this._loadAndPlayCurrent({
          forceRefresh: true,
          retryAttempt: nextRetry,
          preserveFailureStreak: true,
        });
      }, delayMs);
      return;
    }

    // 2. Smart emergency skip with anti-loop brake
    this._setBuffering(false);
    state.isPlaying = false;
    this._syncPlayButtons();

    this._consecutiveFailedTracks += 1;
    const canSkipToAnother = state.queue.length > 1 && this._peekNextQueueIndex(false) !== state.queueIndex && this._peekNextQueueIndex(false) >= 0;
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;

    if (offline || !canSkipToAnother || this._consecutiveFailedTracks >= MAX_CONSECUTIVE_SKIPS) {
      this._syncNowPlaying();
      if (this._onToast) {
        if (offline) {
          this._onToast("Sin conexión a internet. Reproducción detenida.");
        } else if (this._consecutiveFailedTracks >= MAX_CONSECUTIVE_SKIPS) {
          this._onToast(`Se detuvo la reproducción tras ${MAX_CONSECUTIVE_SKIPS} pistas fallidas seguidas.`);
        } else {
          this._onToast(`No se pudo reproducir «${track.title || "esta pista"}».`);
        }
      }
      return;
    }

    if (this._onToast) {
      this._onToast(`No se pudo reproducir «${track.title || "esta pista"}», saltando a la siguiente...`);
    }

    this._skipTimer = setTimeout(() => {
      this._skipTimer = null;
      if (seq !== this._loadSeq) return;
      this._advanceAfterFailure();
    }, SKIP_DELAY_MS);
  }

  _advanceAfterFailure() {
    if (state.queue.length === 0) return;
    const nextIdx = this._peekNextQueueIndex(false);
    if (nextIdx < 0 || nextIdx === state.queueIndex) return;
    this._plannedShuffleNextIdx = -1;
    state.queueIndex = nextIdx;
    this._loadAndPlayCurrent({ preserveFailureStreak: true });
    notify("queue");
  }

  playTrackList(tracks, startIndex = 0, contextTitle = "Cola de reproducción") {
    if (!Array.isArray(tracks) || tracks.length === 0) return;
    const { list, idx } = sanitizeQueueTracks(tracks, startIndex);
    state.queue = list;
    state.queueIndex = idx;
    state.queueContextTitle = contextTitle;
    this._consecutiveFailedTracks = 0;
    this._plannedShuffleNextIdx = -1;
    this._loadAndPlayCurrent();
    this._onQueueChanged();
    notify("queue");
  }

  enqueueTrack(track) {
    if (!track) return;
    state.queue.push({ ...track });
    if (state.queueIndex === -1) {
      state.queueIndex = 0;
      this._consecutiveFailedTracks = 0;
      this._loadAndPlayCurrent();
    } else if (this._onToast) {
      this._onToast(`Añadido a la cola: ${track.title}`);
    }
    this._onQueueChanged();
    notify("queue");
  }

  appendTracksToQueue(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return;
    const { list } = sanitizeQueueTracks(tracks, -1);
    for (const t of list) {
      state.queue.push(t);
    }
    this._onQueueChanged();
    notify("queue");
  }

  playQueueIndex(idx) {
    if (idx < 0 || idx >= state.queue.length) return;
    state.queueIndex = idx;
    this._consecutiveFailedTracks = 0;
    this._plannedShuffleNextIdx = -1;
    this._loadAndPlayCurrent();
    this._onQueueChanged();
    notify("queue");
  }

  removeFromQueue(idx) {
    if (idx < 0 || idx >= state.queue.length) return;
    const removingCurrent = idx === state.queueIndex;
    const removed = state.queue[idx];
    if (removed?.videoId) {
      this._prefetchCache.delete(removed.videoId);
    }
    state.queue.splice(idx, 1);
    if (state.queue.length === 0) {
      state.queueIndex = -1;
      this._loadSeq += 1;
      this.invalidatePrefetch(true);
      this._stopAudioImmediately();
      this._setBuffering(false);
      this._syncNowPlaying();
      applyTrackBackdrop(null);
    } else if (removingCurrent) {
      state.queueIndex = Math.min(idx, state.queue.length - 1);
      this._consecutiveFailedTracks = 0;
      this._loadAndPlayCurrent();
    } else if (idx < state.queueIndex) {
      state.queueIndex -= 1;
    }
    this._onQueueChanged();
    notify("queue");
  }

  clearQueue() {
    state.queue = [];
    state.queueIndex = -1;
    this._loadSeq += 1;
    this._consecutiveFailedTracks = 0;
    this.invalidatePrefetch(true);
    this._stopAudioImmediately();
    this._setBuffering(false);
    this._syncNowPlaying();
    applyTrackBackdrop(null);
    notify("queue");
  }

  togglePlayPause() {
    const track = getCurrentTrack();
    if (!track) {
      if (state.tracks.length > 0) {
        this.playTrackList(state.tracks, 0, "Biblioteca local");
      }
      return;
    }
    if (!this.audio.getAttribute("src")) {
      this._consecutiveFailedTracks = 0;
      this._loadAndPlayCurrent();
      return;
    }
    if (this.audio.paused) {
      this.audio.play().catch((err) => {
        if (err?.name !== "AbortError") {
          this._handlePlaybackFailure(track, this._loadSeq, err?.message || "play_error");
        }
      });
    } else {
      this.audio.pause();
    }
  }

  next(fromEnded = false) {
    if (state.queue.length === 0) return;
    if (!fromEnded) {
      this._consecutiveFailedTracks = 0;
    }

    const nextIdx = this._peekNextQueueIndex(fromEnded);
    if (nextIdx >= 0) {
      this._plannedShuffleNextIdx = -1;
      state.queueIndex = nextIdx;
      this._loadAndPlayCurrent({ preserveFailureStreak: fromEnded });
      this._onQueueChanged();
      notify("queue");
      return;
    }

    if (state.repeatMode === "all" || !fromEnded) {
      this._plannedShuffleNextIdx = -1;
      state.queueIndex = 0;
      this._loadAndPlayCurrent({ preserveFailureStreak: fromEnded });
      this._onQueueChanged();
      notify("queue");
    } else {
      state.isPlaying = false;
      this._setBuffering(false);
      this._syncPlayButtons();
    }
  }

  prev() {
    if (state.queue.length === 0) return;
    if (this.audio.currentTime > 3) {
      this.audio.currentTime = 0;
      return;
    }
    this._consecutiveFailedTracks = 0;
    if (state.queueIndex > 0) {
      state.queueIndex -= 1;
    } else if (state.repeatMode === "all") {
      state.queueIndex = state.queue.length - 1;
    } else {
      this.audio.currentTime = 0;
      return;
    }
    this._loadAndPlayCurrent();
    this._onQueueChanged();
    notify("queue");
  }

  toggleShuffle() {
    state.shuffle = !state.shuffle;
    bridge.request("config.update", { shuffle: state.shuffle }).catch(() => {});
    this._onQueueChanged();
    notify("controls");
  }

  cycleRepeatMode() {
    const order = ["off", "all", "one"];
    const next = order[(order.indexOf(state.repeatMode) + 1) % order.length];
    state.repeatMode = next;
    bridge.request("config.update", { repeatMode: next }).catch(() => {});
    this._onQueueChanged();
    notify("controls");
  }

  setVolume(val01) {
    const clamped = Math.max(0, Math.min(1, val01));
    state.volume = clamped;
    state.muted = clamped === 0;
    this.audio.volume = clamped;
    this.audio.muted = state.muted;
    bridge.request("config.update", { volume: clamped }).catch(() => {});
    notify("volume");
  }

  toggleMute() {
    state.muted = !state.muted;
    this.audio.muted = state.muted;
    notify("volume");
  }

  seekFraction(fraction) {
    if (!Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return;
    const prev = this.audio.currentTime || 0;
    const next = Math.max(0, Math.min(1, fraction)) * this.audio.duration;
    this.audio.currentTime = next;
    notifyTurntableSeek(prev, next, this.audio.duration);
    this._syncProgress();
  }

  seekSeconds(seconds) {
    console.debug("[Player] seekSeconds:start", { seconds, readyState: this.audio.readyState, duration: this.audio.duration });
    if (this.audio.readyState < 1 || !Number.isFinite(this.audio.duration) || this.audio.duration <= 0) {
      console.debug("[Player] seekSeconds:skip");
      return;
    }
    const prev = this.audio.currentTime || 0;
    const next = Math.max(0, Math.min(this.audio.duration, Number(seconds) || 0));
    this.audio.currentTime = next;
    notifyTurntableSeek(prev, next, this.audio.duration);
    this._syncProgress();
    console.debug("[Player] seekSeconds:end", { prev, next });
  }

  async _loadAndPlayCurrent({ forceRefresh = false, retryAttempt = 0, preserveFailureStreak = false } = {}) {
    const track = getCurrentTrack();
    if (!track) return;
    console.debug("[Player] trackChange:start", { title: track.title, videoId: track.videoId || "", retryAttempt });
    const seq = ++this._loadSeq;
    this._currentTrackRetryCount = retryAttempt;
    this._attemptFailedHandled = false;
    if (!preserveFailureStreak && retryAttempt === 0) {
      this._consecutiveFailedTracks = 0;
    }

    // 1. Immediately halt previous track audio & cancel pending requests
    this._stopAudioImmediately();
    const controller = new AbortController();
    this._streamAbort = controller;

    this._setBuffering(true);
    this._syncNowPlaying();
    applyTrackBackdrop(track);
    if (retryAttempt === 0) {
      notify("track-changed");
    }

    let resolvedStreamUrl = "";

    if (track.isRemote && track.videoId) {
      const vid = track.videoId;
      let prefetched = (!forceRefresh && retryAttempt === 0) ? this._getValidPrefetch(vid) : null;

      if (!prefetched && !forceRefresh && retryAttempt === 0 && this._prefetchInFlightVideoId === vid && this._prefetchInFlightPromise) {
        this._setStatusSubtitle("Cargando flujo remoto", track);
        prefetched = await this._prefetchInFlightPromise;
        if (seq !== this._loadSeq) return;
      }

      if (prefetched) {
        if (prefetched.stream) {
          if (!track.durationSec && prefetched.stream.durationSec) {
            track.durationSec = prefetched.stream.durationSec;
          }
          if (!track.thumbnailUrl && prefetched.stream.thumbnailUrl) {
            track.thumbnailUrl = prefetched.stream.thumbnailUrl;
            applyTrackBackdrop(track);
          }
        }
        resolvedStreamUrl = prefetched.streamUrl || buildMediaUrl(track);
        this._syncNowPlaying();
      } else {
        this._setStatusSubtitle(
          retryAttempt > 0
            ? `Reconectando (intento ${retryAttempt}/${MAX_TRACK_RETRIES})...`
            : "Cargando flujo remoto",
          track
        );
        try {
          const res = await bridge.request(
            "remote.stream",
            forceRefresh ? { videoId: vid, forceRefresh: true } : { videoId: vid },
            { signal: controller.signal }
          );
          if (seq !== this._loadSeq) return;
          if (res?.stream) {
            if (!track.durationSec && res.stream.durationSec) {
              track.durationSec = res.stream.durationSec;
            }
            if (!track.thumbnailUrl && res.stream.thumbnailUrl) {
              track.thumbnailUrl = res.stream.thumbnailUrl;
              applyTrackBackdrop(track);
            }
          }
          const cacheBuster = retryAttempt > 0 ? `retry=${retryAttempt}&ts=${Date.now()}` : "";
          resolvedStreamUrl = cacheBuster
            ? buildMediaUrl(track, cacheBuster)
            : (res?.streamUrl || buildMediaUrl(track));
          if (retryAttempt === 0 && res?.streamUrl) {
            this._storePrefetch(vid, res.stream, res.streamUrl);
          }
          if (retryAttempt === 0) {
            this._syncNowPlaying();
          }
        } catch (err) {
          if (err?.name === "AbortError" || seq !== this._loadSeq) return;
          this._handlePlaybackFailure(track, seq, err?.message || "stream_resolve_failed");
          return;
        }
      }
    }

    if (seq !== this._loadSeq) return;
    const url = resolvedStreamUrl || buildMediaUrl(track, retryAttempt > 0 ? `retry=${retryAttempt}&ts=${Date.now()}` : "");
    this.audio.src = url;
    console.debug("[Player] trackChange:end", { title: track.title, hasResolvedUrl: Boolean(resolvedStreamUrl), seq });
    this.audio.play().catch((err) => {
      if (seq !== this._loadSeq) return;
      if (err?.name === "AbortError") return;
      this._handlePlaybackFailure(track, seq, err?.message || "audio_play_rejected");
    });
  }

  _syncNowPlaying() {
    const track = getCurrentTrack();
    const shellEl = document.getElementById("app");
    const titleEl = document.getElementById("player-title");
    const artistEl = document.getElementById("player-artist");
    const likeBtn = document.getElementById("btn-player-like");

    shellEl?.classList.toggle("no-track", !track);

    if (!track) {
      if (titleEl) titleEl.textContent = "";
      if (artistEl) artistEl.textContent = "";
      if (likeBtn) {
        likeBtn.classList.remove("liked");
        likeBtn.setAttribute("aria-pressed", "false");
      }
      animatePlayerTrackChange("");
      return;
    }

    if (titleEl) titleEl.textContent = track.title || track.fileName || "Pista sin título";
    if (artistEl) {
      artistEl.innerHTML = renderArtistLinksHtml(track.artist || "Artista desconocido");
    }
    if (likeBtn) {
      const liked = isTrackFavorite(track);
      likeBtn.classList.toggle("liked", liked);
      likeBtn.setAttribute("aria-pressed", String(liked));
    }
    animatePlayerTrackChange(
      track.videoId || track.id || track.filePath || `${track.artist || ""}|${track.title || ""}`
    );
    requestAnimationFrame(() => {
      syncLiquidListDroplets(document.getElementById("view-container"));
    });
  }

  _syncPlayButtons() {
    const iconPlay = document.getElementById("icon-play");
    const iconPause = document.getElementById("icon-pause");
    if (state.isPlaying) {
      iconPlay.classList.add("hidden");
      iconPause.classList.remove("hidden");
    } else {
      iconPlay.classList.remove("hidden");
      iconPause.classList.add("hidden");
    }
    document.querySelectorAll(".eq-badge").forEach((el) => {
      el.classList.toggle("paused", !state.isPlaying);
    });
    const cur = this.audio.currentTime || 0;
    const dur = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    syncTurntableProgress(cur, dur || getCurrentTrack()?.durationSec || 0);
  }

  _syncProgress() {
    const cur = this.audio.currentTime || 0;
    const dur = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    document.getElementById("time-current").textContent = formatTime(cur);
    document.getElementById("time-total").textContent = formatTime(dur);
    const ratio = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;
    document.getElementById("seek-slider").value = String(Math.round(ratio * 1000));
    document.documentElement.style.setProperty("--progress-pct", `${(ratio * 100).toFixed(2)}%`);
    syncLyricsProgress(cur, dur || getCurrentTrack()?.durationSec || 0);
    syncTurntableProgress(cur, dur || getCurrentTrack()?.durationSec || 0);
    this._maybePrefetchNext();
  }
}

export const player = new AetherPlayer();
