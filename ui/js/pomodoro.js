const FOCUS_SEC = 25 * 60;
const BREAK_SEC = 5 * 60;

class PomodoroTimer {
  constructor() {
    this.mode = "focus"; // focus | break
    this.remainingSec = FOCUS_SEC;
    this.running = false;
    this.pauseMusicOnFinish = false;
    this.completedCycles = 0;
    this._timer = null;
    this._subs = new Set();
    this._onFocusFinish = null;
  }

  init(onFocusFinish) {
    this._onFocusFinish = onFocusFinish;
  }

  subscribe(fn) {
    this._subs.add(fn);
    return () => this._subs.delete(fn);
  }

  _notify() {
    const snap = this.snapshot();
    for (const fn of this._subs) {
      try {
        fn(snap);
      } catch {
        // Ignore subscriber failures
      }
    }
  }

  snapshot() {
    const mins = Math.floor(this.remainingSec / 60);
    const secs = this.remainingSec % 60;
    const isModified =
      this.running ||
      (this.mode === "focus" ? this.remainingSec !== FOCUS_SEC : this.remainingSec !== BREAK_SEC);
    return {
      mode: this.mode,
      remainingSec: this.remainingSec,
      formatted: `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`,
      running: this.running,
      active: isModified,
      pauseMusicOnFinish: this.pauseMusicOnFinish,
      completedCycles: this.completedCycles,
    };
  }

  toggleStartPause() {
    if (this.running) {
      this.pause();
    } else {
      this.start();
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._timer = setInterval(() => this._tick(), 1000);
    this._notify();
  }

  pause() {
    this.running = false;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    this._notify();
  }

  reset() {
    this.pause();
    this.remainingSec = this.mode === "focus" ? FOCUS_SEC : BREAK_SEC;
    this._notify();
  }

  setMode(mode) {
    this.pause();
    this.mode = mode === "break" ? "break" : "focus";
    this.remainingSec = this.mode === "focus" ? FOCUS_SEC : BREAK_SEC;
    this._notify();
  }

  togglePauseMusicOnFinish() {
    this.pauseMusicOnFinish = !this.pauseMusicOnFinish;
    this._notify();
  }

  _playGentleChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const playTone = (freq, startAt, dur) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, startAt);
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(0.08, startAt + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startAt);
        osc.stop(startAt + dur + 0.02);
      };
      playTone(587.33, now, 0.28);
      playTone(880.0, now + 0.16, 0.36);
      setTimeout(() => ctx.close().catch(() => {}), 800);
    } catch {
      // AudioContext optional
    }
  }

  _tick() {
    if (!this.running) return;
    if (this.remainingSec > 1) {
      this.remainingSec -= 1;
      this._notify();
      return;
    }

    const finishedMode = this.mode;
    this.pause();
    this._playGentleChime();
    if (finishedMode === "focus") {
      this.completedCycles += 1;
      this.mode = "break";
      this.remainingSec = BREAK_SEC;
    } else {
      this.mode = "focus";
      this.remainingSec = FOCUS_SEC;
    }
    this._notify();
    if (finishedMode === "focus") {
      this._onFocusFinish?.({
        finishedMode,
        pauseMusic: this.pauseMusicOnFinish,
      });
    } else {
      this._onFocusFinish?.({
        finishedMode,
        pauseMusic: false,
      });
    }
  }
}

export const pomodoro = new PomodoroTimer();
