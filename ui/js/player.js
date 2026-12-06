import { bridge } from "./bridge.js";
import { buildMediaUrl, formatTime, getCurrentTrack, notify, state } from "./state.js";
import { applyTrackBackdrop } from "./theme.js";
import { syncLyricsProgress } from "./views/nowPlayingView.js";

class AetherPlayer {
  constructor() {
    this.audio = document.getElementById("audio-element");
    this._seeking = false;
    this._onToast = null;
    this._onAutoplayNext = null;
    this._loadSeq = 0;
    this._streamAbort = null;
    this._clearing = false;
  }

  init(onToast, onAutoplayNext = null) {
    this._onToast = onToast;
    this._onAutoplayNext = onAutoplayNext;
    this.audio.volume = state.volume;

    this.audio.addEventListener("play", () => {
      state.isPlaying = true;
      this._syncPlayButtons();
    });

    this.audio.addEventListener("playing", () => {
      state.isPlaying = true;
      this._setBuffering(false);
      this._syncPlayButtons();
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
        track.durationSec = this.audio.duration;
        const stored = state.tracksById.get(track.id);
        if (stored) stored.durationSec = this.audio.duration;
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
      this._setBuffering(false);
      const track = getCurrentTrack();
      if (track && this._onToast) {
        const msg = track.isRemote
          ? `No se pudo reproducir el flujo remoto de "${track.title}". Tu cola y biblioteca local siguen activas.`
          : `No se pudo reproducir "${track.title}"`;
        this._onToast(msg);
      }
      state.isPlaying = false;
      this._syncPlayButtons();
    });
  }

  _stopAudioImmediately() {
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

  playTrackList(tracks, startIndex = 0, contextTitle = "Cola de reproducción") {
    if (!Array.isArray(tracks) || tracks.length === 0) return;
    state.queue = tracks.map((t) => ({ ...t }));
    state.queueIndex = Math.max(0, Math.min(startIndex, state.queue.length - 1));
    state.queueContextTitle = contextTitle;
    this._loadAndPlayCurrent();
    notify("queue");
  }

  enqueueTrack(track) {
    if (!track) return;
    state.queue.push({ ...track });
    if (state.queueIndex === -1) {
      state.queueIndex = 0;
      this._loadAndPlayCurrent();
    } else if (this._onToast) {
      this._onToast(`Añadido a la cola: ${track.title}`);
    }
    notify("queue");
  }

  appendTracksToQueue(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return;
    for (const t of tracks) {
      state.queue.push({ ...t });
    }
    notify("queue");
  }

  playQueueIndex(idx) {
    if (idx < 0 || idx >= state.queue.length) return;
    state.queueIndex = idx;
    this._loadAndPlayCurrent();
    notify("queue");
  }

  removeFromQueue(idx) {
    if (idx < 0 || idx >= state.queue.length) return;
    const removingCurrent = idx === state.queueIndex;
    state.queue.splice(idx, 1);
    if (state.queue.length === 0) {
      state.queueIndex = -1;
      this._loadSeq += 1;
      this._stopAudioImmediately();
      this._setBuffering(false);
      this._syncNowPlaying();
      applyTrackBackdrop(null);
    } else if (removingCurrent) {
      state.queueIndex = Math.min(idx, state.queue.length - 1);
      this._loadAndPlayCurrent();
    } else if (idx < state.queueIndex) {
      state.queueIndex -= 1;
    }
    notify("queue");
  }

  clearQueue() {
    state.queue = [];
    state.queueIndex = -1;
    this._loadSeq += 1;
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
    if (this.audio.paused) {
      this.audio.play().catch(() => {});
    } else {
      this.audio.pause();
    }
  }

  next(fromEnded = false) {
    if (state.queue.length === 0) return;

    if (state.shuffle && state.queue.length > 1) {
      let nextIdx = state.queueIndex;
      while (nextIdx === state.queueIndex) {
        nextIdx = Math.floor(Math.random() * state.queue.length);
      }
      state.queueIndex = nextIdx;
      this._loadAndPlayCurrent();
      notify("queue");
      return;
    }

    if (state.queueIndex + 1 < state.queue.length) {
      state.queueIndex += 1;
      this._loadAndPlayCurrent();
      notify("queue");
      return;
    }

    if (state.repeatMode === "all" || !fromEnded) {
      state.queueIndex = 0;
      this._loadAndPlayCurrent();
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
    if (state.queueIndex > 0) {
      state.queueIndex -= 1;
    } else if (state.repeatMode === "all") {
      state.queueIndex = state.queue.length - 1;
    } else {
      this.audio.currentTime = 0;
      return;
    }
    this._loadAndPlayCurrent();
    notify("queue");
  }

  toggleShuffle() {
    state.shuffle = !state.shuffle;
    bridge.request("config.update", { shuffle: state.shuffle }).catch(() => {});
    notify("controls");
  }

  cycleRepeatMode() {
    const order = ["off", "all", "one"];
    const next = order[(order.indexOf(state.repeatMode) + 1) % order.length];
    state.repeatMode = next;
    bridge.request("config.update", { repeatMode: next }).catch(() => {});
    notify("controls");
  }

  setVolume(val01) {
    const clamped = Math.max(0, Math.min(1, val01));
    state.volume = clamped;
    state.muted = clamped === 0;
    this.audio.volume = clamped;
    this.audio.muted = state.muted;
    bridge.request("config.update", { volume: clamped }).catch(() => {});
    notify("controls");
  }

  toggleMute() {
    state.muted = !state.muted;
    this.audio.muted = state.muted;
    notify("controls");
  }

  seekFraction(fraction) {
    if (!Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return;
    this.audio.currentTime = Math.max(0, Math.min(1, fraction)) * this.audio.duration;
    this._syncProgress();
  }

  seekSeconds(seconds) {
    if (!Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return;
    this.audio.currentTime = Math.max(0, Math.min(this.audio.duration, seconds));
    this._syncProgress();
  }

  async _loadAndPlayCurrent() {
    const track = getCurrentTrack();
    if (!track) return;
    const seq = ++this._loadSeq;

    // 1. Immediately halt and clear previous track audio & cancel pending requests
    this._stopAudioImmediately();
    const controller = new AbortController();
    this._streamAbort = controller;

    this._setBuffering(true);
    this._syncNowPlaying();
    applyTrackBackdrop(track);
    notify("track-changed");

    if (track.isRemote && track.videoId) {
      const artistEl = document.getElementById("player-artist");
      if (artistEl) {
        artistEl.textContent = `Cargando flujo remoto · ${track.artist || ""}`;
      }
      try {
        const res = await bridge.request(
          "remote.stream",
          { videoId: track.videoId },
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
        this._syncNowPlaying();
      } catch (err) {
        if (err.name === "AbortError" || seq !== this._loadSeq) return;
        this._setBuffering(false);
        this._syncNowPlaying();
        state.isPlaying = false;
        this._syncPlayButtons();
        if (this._onToast) {
          this._onToast(`Error al extraer flujo remoto: ${err.message}`);
        }
        return;
      }
    }

    if (seq !== this._loadSeq) return;
    const url = buildMediaUrl(track);
    this.audio.src = url;
    this.audio.play().catch((err) => {
      if (seq === this._loadSeq) {
        console.warn("[Player] play() error:", err);
      }
    });
  }

  _syncNowPlaying() {
    const track = getCurrentTrack();
    const titleEl = document.getElementById("player-title");
    const artistEl = document.getElementById("player-artist");
    const badgeEl = document.getElementById("player-format-badge");
    const saveBtn = document.getElementById("btn-player-save");
    const addPlBtn = document.getElementById("btn-player-add-pl");

    if (!track) {
      titleEl.textContent = "Ninguna pista activa";
      artistEl.textContent = "Selecciona una canción o escribe arriba para buscar";
      badgeEl.classList.add("hidden");
      saveBtn?.classList.add("hidden");
      addPlBtn?.classList.add("hidden");
      return;
    }

    titleEl.textContent = track.title || track.fileName || "Pista sin título";
    artistEl.textContent = `${track.artist || "Artista desconocido"} · ${track.album || ""}`;
    badgeEl.textContent = track.isRemote ? "STREAM" : (track.format || "").toUpperCase();
    badgeEl.classList.remove("hidden");
    addPlBtn?.classList.remove("hidden");
    saveBtn?.classList.toggle("hidden", !track.isRemote);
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
  }
}

export const player = new AetherPlayer();
