const STORAGE_KEY = "aether.pomodoro";
const DEFAULT_FOCUS_MIN = 25;
const DEFAULT_BREAK_MIN = 5;

export const POMODORO_SOUNDS = [
  { id: "bubble", label: "Burbuja suave" },
  { id: "chime", label: "Campanilla" },
  { id: "carillon", label: "Carillón" },
  { id: "warm-note", label: "Nota cálida" },
  { id: "droplet", label: "Gota zen" },
  { id: "none", label: "Silencio" },
];

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function loadSavedSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

class PomodoroTimer {
  constructor() {
    const saved = loadSavedSettings();
    this.focusMinutes = clampInt(saved?.focusMinutes, 1, 120, DEFAULT_FOCUS_MIN);
    this.breakMinutes = clampInt(saved?.breakMinutes, 1, 60, DEFAULT_BREAK_MIN);
    this.alarmSound = POMODORO_SOUNDS.some((s) => s.id === saved?.alarmSound)
      ? saved.alarmSound
      : "bubble";
    this.pauseMusicOnFinish = Boolean(saved?.pauseMusicOnFinish);

    this.mode = "focus"; // focus | break
    this.remainingSec = this.focusMinutes * 60;
    this.running = false;
    this.completedCycles = 0;
    this._timer = null;
    this._subs = new Set();
    this._onFocusFinish = null;
  }

  _saveSettings() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          focusMinutes: this.focusMinutes,
          breakMinutes: this.breakMinutes,
          alarmSound: this.alarmSound,
          pauseMusicOnFinish: this.pauseMusicOnFinish,
        })
      );
    } catch {
      // Ignore storage failures
    }
  }

  _durationFor(mode) {
    return (mode === "break" ? this.breakMinutes : this.focusMinutes) * 60;
  }

  init(onFocusFinish) {
    this._onFocusFinish = onFocusFinish;
    this._notify();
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
    const totalSec = this._durationFor(this.mode);
    const mins = Math.floor(this.remainingSec / 60);
    const secs = this.remainingSec % 60;
    const progress = totalSec > 0 ? Math.max(0, Math.min(1, 1 - this.remainingSec / totalSec)) : 0;
    return {
      mode: this.mode,
      remainingSec: this.remainingSec,
      totalSec,
      progress,
      focusMinutes: this.focusMinutes,
      breakMinutes: this.breakMinutes,
      alarmSound: this.alarmSound,
      formatted: `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`,
      running: this.running,
      active: this.running || this.remainingSec !== totalSec,
      pauseMusicOnFinish: this.pauseMusicOnFinish,
      completedCycles: this.completedCycles,
    };
  }

  setFocusMinutes(minutes) {
    const clamped = clampInt(minutes, 1, 120, DEFAULT_FOCUS_MIN);
    this.focusMinutes = clamped;
    if (!this.running && this.mode === "focus") {
      this.remainingSec = clamped * 60;
    }
    this._saveSettings();
    this._notify();
  }

  setBreakMinutes(minutes) {
    const clamped = clampInt(minutes, 1, 60, DEFAULT_BREAK_MIN);
    this.breakMinutes = clamped;
    if (!this.running && this.mode === "break") {
      this.remainingSec = clamped * 60;
    }
    this._saveSettings();
    this._notify();
  }

  setAlarmSound(soundId) {
    if (!POMODORO_SOUNDS.some((s) => s.id === soundId)) return;
    this.alarmSound = soundId;
    this._saveSettings();
    this._notify();
  }

  previewAlarm(soundId = this.alarmSound) {
    this.playAlarmSound(soundId);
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
    this.remainingSec = this._durationFor(this.mode);
    this._notify();
  }

  setMode(mode) {
    this.pause();
    this.mode = mode === "break" ? "break" : "focus";
    this.remainingSec = this._durationFor(this.mode);
    this._notify();
  }

  togglePauseMusicOnFinish() {
    this.pauseMusicOnFinish = !this.pauseMusicOnFinish;
    this._saveSettings();
    this._notify();
  }

  playAlarmSound(soundId = this.alarmSound) {
    if (soundId === "none") return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const playSoftNote = (freqStart, freqEnd, startAt, dur, peak = 0.075, wave = "sine") => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freqStart, startAt);
        if (freqEnd !== freqStart) {
          osc.frequency.exponentialRampToValueAtTime(freqEnd, startAt + dur * 0.72);
        }
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.028);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startAt);
        osc.stop(startAt + dur + 0.03);
      };

      if (soundId === "chime") {
        playSoftNote(587.33, 587.33, now, 0.42, 0.065, "sine");
        playSoftNote(880.0, 880.0, now + 0.16, 0.56, 0.07, "sine");
        playSoftNote(1760.0, 1760.0, now + 0.16, 0.34, 0.018, "sine");
      } else if (soundId === "carillon") {
        playSoftNote(523.25, 523.25, now, 0.36, 0.055, "sine");
        playSoftNote(659.25, 659.25, now + 0.13, 0.42, 0.058, "sine");
        playSoftNote(783.99, 783.99, now + 0.26, 0.56, 0.062, "sine");
        playSoftNote(1567.98, 1567.98, now + 0.26, 0.36, 0.014, "sine");
      } else if (soundId === "warm-note") {
        playSoftNote(349.23, 349.23, now, 0.68, 0.052, "triangle");
        playSoftNote(440.0, 440.0, now + 0.06, 0.64, 0.044, "sine");
        playSoftNote(523.25, 523.25, now + 0.12, 0.60, 0.040, "sine");
      } else if (soundId === "droplet") {
        playSoftNote(659.25, 987.77, now, 0.24, 0.075, "sine");
        playSoftNote(783.99, 1174.66, now + 0.22, 0.30, 0.065, "sine");
      } else {
        // Default gentle water bubble pop
        playSoftNote(390, 690, now, 0.17, 0.075, "sine");
        playSoftNote(520, 860, now + 0.14, 0.21, 0.065, "sine");
      }

      setTimeout(() => ctx.close().catch(() => {}), 950);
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
    this.playAlarmSound(this.alarmSound);
    if (finishedMode === "focus") {
      this.completedCycles += 1;
      this.mode = "break";
      this.remainingSec = this.breakMinutes * 60;
    } else {
      this.mode = "focus";
      this.remainingSec = this.focusMinutes * 60;
    }
    this._notify();
    this._onFocusFinish?.({
      finishedMode,
      pauseMusic: finishedMode === "focus" ? this.pauseMusicOnFinish : false,
      focusMinutes: this.focusMinutes,
      breakMinutes: this.breakMinutes,
    });
  }
}

export const pomodoro = new PomodoroTimer();
