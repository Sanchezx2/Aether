import { bridge } from "./bridge.js";

const SESSION_PULSE_KEY = "aether.umbraPulseSession.v1";
const TOTAL_PULSE_KEY = "aether.umbraPulseTotal.v1";
const MAX_STORED_ARTISTS = 60;
const MAX_STORED_TRACKS = 200;
const DISPLAY_TOP_ARTISTS = 4;
const DISPLAY_TOP_TRACKS = 5;
const PERSIST_INTERVAL_SEC = 15;
const RECENCY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const RECENCY_MAX_BONUS = 180;
const PULSE_SCHEMA_VERSION = 3;
const MAX_SANE_TOTAL_SEC = 31536000; // 1 year (8,760h)
const MAX_SANE_PLAYS = 50000;

// Drop any legacy session-only bucket left behind by older builds.
try {
  if (typeof sessionStorage !== "undefined") {
    sessionStorage.removeItem(SESSION_PULSE_KEY);
  }
} catch {
  // Ignore sandbox/storage errors
}

function debugLog(message, detail = undefined) {
  if (typeof console === "undefined" || typeof console.debug !== "function") return;
  if (detail !== undefined) {
    console.debug(`[SessionPulse] ${message}`, detail);
  } else {
    console.debug(`[SessionPulse] ${message}`);
  }
}

function emptyBucket() {
  return {
    listeningSec: 0,
    appActiveSec: 0,
    artists: {},
    tracks: {},
  };
}

function isBucketCorrupted(bucket) {
  if (!bucket || typeof bucket !== "object") return false;
  const checkSec = (v) => !Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > MAX_SANE_TOTAL_SEC;
  const checkPlays = (v) => !Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > MAX_SANE_PLAYS;
  if (checkSec(bucket.listeningSec) || checkSec(bucket.appActiveSec)) return true;
  for (const v of Object.values(bucket.artists || {})) {
    if (!v || typeof v !== "object") continue;
    if (checkSec(v.seconds) || checkPlays(v.plays)) return true;
  }
  for (const v of Object.values(bucket.tracks || {})) {
    if (!v || typeof v !== "object") continue;
    if (checkSec(v.seconds) || checkPlays(v.plays)) return true;
  }
  return false;
}

function entryRetentionScore(entry, nowMs) {
  const seconds = Math.max(0, Number(entry?.seconds) || 0);
  const plays = Math.max(0, Number(entry?.plays) || 0);
  const lastPlayedAt = Math.max(0, Number(entry?.lastPlayedAt) || 0);
  const ageMs = lastPlayedAt > 0 ? Math.max(0, nowMs - lastPlayedAt) : RECENCY_WINDOW_MS;
  const recencyBonus =
    lastPlayedAt > 0 ? Math.max(0, 1 - ageMs / RECENCY_WINDOW_MS) * RECENCY_MAX_BONUS : 0;
  return seconds + plays * 60 + recencyBonus;
}

function pruneMapByScore(mapObj, maxEntries, nowMs = Date.now()) {
  const keys = Object.keys(mapObj);
  if (keys.length <= maxEntries) return false;
  keys.sort((a, b) => {
    const scoreA = entryRetentionScore(mapObj[a], nowMs);
    const scoreB = entryRetentionScore(mapObj[b], nowMs);
    if (scoreB !== scoreA) return scoreB - scoreA;
    const lastA = Math.max(0, Number(mapObj[a]?.lastPlayedAt) || 0);
    const lastB = Math.max(0, Number(mapObj[b]?.lastPlayedAt) || 0);
    return lastB - lastA;
  });
  for (let i = maxEntries; i < keys.length; i += 1) {
    delete mapObj[keys[i]];
  }
  return true;
}

function compactArtistMap(raw, nowMs = Date.now()) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!v || typeof v !== "object" || !v.name) continue;
    out[k] = {
      name: String(v.name),
      seconds: Math.max(0, Number(v.seconds) || 0),
      plays: Math.max(0, Number(v.plays) || 0),
      thumbnailUrl: String(v.thumbnailUrl || ""),
      lastPlayedAt: Math.max(0, Number(v.lastPlayedAt) || 0),
    };
  }
  pruneMapByScore(out, MAX_STORED_ARTISTS, nowMs);
  return out;
}

function compactTrackMap(raw, nowMs = Date.now()) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!v || typeof v !== "object" || !v.title) continue;
    out[k] = {
      key: String(v.key || k),
      id: String(v.id || ""),
      videoId: String(v.videoId || ""),
      isRemote: Boolean(v.isRemote),
      title: String(v.title),
      artist: String(v.artist || "Artista desconocido"),
      thumbnailUrl: String(v.thumbnailUrl || ""),
      durationSec: Math.max(0, Number(v.durationSec) || 0),
      plays: Math.max(0, Number(v.plays) || 0),
      seconds: Math.max(0, Number(v.seconds) || 0),
      lastPlayedAt: Math.max(0, Number(v.lastPlayedAt) || 0),
    };
  }
  pruneMapByScore(out, MAX_STORED_TRACKS, nowMs);
  return out;
}

function normalizeBucketObject(parsed, nowMs = Date.now()) {
  if (!parsed || typeof parsed !== "object") return emptyBucket();
  return {
    listeningSec: Math.max(0, Number(parsed.listeningSec) || 0),
    appActiveSec: Math.max(0, Number(parsed.appActiveSec) || 0),
    artists: compactArtistMap(parsed.artists, nowMs),
    tracks: compactTrackMap(parsed.tracks, nowMs),
  };
}

function safeParseBucket(storage, key) {
  const origin = typeof window !== "undefined" ? window.location?.origin || "" : "";
  try {
    if (!storage) {
      debugLog("localStorage unavailable on startup", { origin });
      return { bucket: emptyBucket(), migrated: false };
    }
    const raw = storage.getItem(key);
    if (!raw) {
      debugLog("localStorage returned null for key (expected on ephemeral port origin)", { key, origin });
      return { bucket: emptyBucket(), migrated: false };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      debugLog("localStorage contained non-object JSON", { key, origin });
      return { bucket: emptyBucket(), migrated: false };
    }
    const origArtistCount = parsed.artists && typeof parsed.artists === "object" ? Object.keys(parsed.artists).length : 0;
    const origTrackCount = parsed.tracks && typeof parsed.tracks === "object" ? Object.keys(parsed.tracks).length : 0;
    const bucket = normalizeBucketObject(parsed);
    const migrated = origArtistCount > MAX_STORED_ARTISTS || origTrackCount > MAX_STORED_TRACKS;
    return { bucket, migrated };
  } catch (err) {
    debugLog("localStorage read failed", { key, origin, error: err?.message || String(err) });
    return { bucket: emptyBucket(), migrated: false };
  }
}

function safeSaveLocalMirror(bucket) {
  try {
    if (typeof localStorage === "undefined" || !localStorage) {
      debugLog("localStorage unavailable during save");
      return false;
    }
    localStorage.setItem(TOTAL_PULSE_KEY, JSON.stringify(bucket));
    return true;
  } catch (err) {
    debugLog("localStorage write failed", { error: err?.message || String(err) });
    return false;
  }
}

function getPrimaryArtistName(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  const primary = clean.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b|·)\s*/i)[0]?.trim();
  return primary || clean;
}

function normalizeArtistKey(raw) {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveTrackKey(track) {
  if (!track) return "";
  if (track.isRemote && track.videoId) return `yt:${track.videoId}`;
  if (track.id) return `id:${track.id}`;
  const t = String(track.title || "").trim().toLowerCase();
  const a = String(track.artist || "").trim().toLowerCase();
  return t ? `t:${a}|${t}` : "";
}

function mergeBuckets(base, delta) {
  const nowMs = Date.now();
  const merged = emptyBucket();
  merged.listeningSec =
    Math.max(0, Number(base?.listeningSec) || 0) + Math.max(0, Number(delta?.listeningSec) || 0);
  merged.appActiveSec =
    Math.max(0, Number(base?.appActiveSec) || 0) + Math.max(0, Number(delta?.appActiveSec) || 0);

  for (const [k, v] of Object.entries(base?.artists || {})) {
    merged.artists[k] = { ...v };
  }
  for (const [k, v] of Object.entries(delta?.artists || {})) {
    if (!v || !v.name) continue;
    const prev = merged.artists[k];
    if (!prev) {
      merged.artists[k] = { ...v };
    } else {
      prev.seconds = Math.max(0, Number(prev.seconds) || 0) + Math.max(0, Number(v.seconds) || 0);
      prev.plays = Math.max(0, Number(prev.plays) || 0) + Math.max(0, Number(v.plays) || 0);
      if (!prev.thumbnailUrl && v.thumbnailUrl) prev.thumbnailUrl = v.thumbnailUrl;
      prev.lastPlayedAt = Math.max(Number(prev.lastPlayedAt) || 0, Number(v.lastPlayedAt) || 0);
    }
  }

  for (const [k, v] of Object.entries(base?.tracks || {})) {
    merged.tracks[k] = { ...v };
  }
  for (const [k, v] of Object.entries(delta?.tracks || {})) {
    if (!v || !v.title) continue;
    const prev = merged.tracks[k];
    if (!prev) {
      merged.tracks[k] = { ...v };
    } else {
      prev.seconds = Math.max(0, Number(prev.seconds) || 0) + Math.max(0, Number(v.seconds) || 0);
      prev.plays = Math.max(0, Number(prev.plays) || 0) + Math.max(0, Number(v.plays) || 0);
      if (!prev.thumbnailUrl && v.thumbnailUrl) prev.thumbnailUrl = v.thumbnailUrl;
      if (!prev.videoId && v.videoId) prev.videoId = v.videoId;
      if (!prev.id && v.id) prev.id = v.id;
      if (!prev.durationSec && v.durationSec) prev.durationSec = Math.max(0, Number(v.durationSec) || 0);
      prev.lastPlayedAt = Math.max(Number(prev.lastPlayedAt) || 0, Number(v.lastPlayedAt) || 0);
    }
  }

  pruneMapByScore(merged.artists, MAX_STORED_ARTISTS, nowMs);
  pruneMapByScore(merged.tracks, MAX_STORED_TRACKS, nowMs);
  return merged;
}

const initial = safeParseBucket(
  typeof localStorage !== "undefined" ? localStorage : null,
  TOTAL_PULSE_KEY
);
const initialCorrupted = isBucketCorrupted(initial.bucket);
if (initialCorrupted) {
  debugLog("localStorage pulse mirror exceeded sanity bounds; clearing corrupted mirror");
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      localStorage.removeItem(TOTAL_PULSE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}
let totalBucket = initialCorrupted ? emptyBucket() : initial.bucket;
// Holds ONLY ticks/plays recorded in this page load before native pulse.json hydration finishes.
let pendingDeltaBucket = emptyBucket();

const listeners = new Set();
let tickTimer = null;
let tickCounter = 0;
let dirty = initial.migrated || initialCorrupted;
let nativeHydrated = false;
let hydratePromise = null;
let lifecycleBound = false;
let getTrackRef = () => null;
let getArtistThumbRef = () => "";
let audioElRef = null;

function buildPersistPayload() {
  const nowMs = Date.now();
  pruneMapByScore(totalBucket.artists, MAX_STORED_ARTISTS, nowMs);
  pruneMapByScore(totalBucket.tracks, MAX_STORED_TRACKS, nowMs);
  return {
    schemaVersion: PULSE_SCHEMA_VERSION,
    updatedAt: nowMs,
    listeningSec: Math.max(0, Number(totalBucket.listeningSec) || 0),
    appActiveSec: Math.max(0, Number(totalBucket.appActiveSec) || 0),
    artists: totalBucket.artists,
    tracks: totalBucket.tracks,
  };
}

function sendNativeSave(payload) {
  return bridge.request("pulse.save", payload).catch((err) => {
    debugLog("pulse.save IPC failed", { error: err?.message || String(err) });
    return null;
  });
}

export async function flushSessionPulse({ force = false, timeoutMs = 400 } = {}) {
  if (!dirty && !force) return;
  const payload = buildPersistPayload();
  safeSaveLocalMirror(payload);

  // Guard against overwriting pulse.json with startup zeros before hydration finishes.
  if (!nativeHydrated) {
    debugLog("skipping native pulse.save until hydration completes");
    return;
  }

  dirty = false;
  const savePromise = sendNativeSave(payload);
  if (timeoutMs > 0) {
    await Promise.race([
      savePromise,
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }
}

function persistTotalSync(force = false) {
  if (!dirty && !force) return;
  const payload = buildPersistPayload();
  safeSaveLocalMirror(payload);
  if (!nativeHydrated) return;
  dirty = false;
  void sendNativeSave(payload);
}

function hasPendingDelta() {
  return (
    pendingDeltaBucket.listeningSec > 0 ||
    pendingDeltaBucket.appActiveSec > 0 ||
    Object.keys(pendingDeltaBucket.artists).length > 0 ||
    Object.keys(pendingDeltaBucket.tracks).length > 0
  );
}

function hydrateFromNative() {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const remote = await bridge.request("pulse.get");
      const hasNativeData =
        remote &&
        typeof remote === "object" &&
        ((Number(remote.listeningSec) || 0) > 0 ||
          (Number(remote.appActiveSec) || 0) > 0 ||
          (remote.artists && Object.keys(remote.artists).length > 0) ||
          (remote.tracks && Object.keys(remote.tracks).length > 0));

      const hadDelta = hasPendingDelta();
      if (hasNativeData) {
        const nativeBucket = normalizeBucketObject(remote);
        const remoteSchema = Number(remote.schemaVersion || 0);
        if (isBucketCorrupted(nativeBucket)) {
          debugLog("native pulse.json exceeded sanity bounds; resetting to clean state");
          totalBucket = mergeBuckets(emptyBucket(), pendingDeltaBucket);
          dirty = true;
        } else {
          // Merge ONLY the deltas accumulated during this boot before hydration completed,
          // NEVER the pre-loaded localStorage mirror (which caused x2^N inflation).
          totalBucket = mergeBuckets(nativeBucket, pendingDeltaBucket);
          dirty = hadDelta || remoteSchema < PULSE_SCHEMA_VERSION;
          debugLog("hydrated pulse from native pulse.json", {
            listeningSec: totalBucket.listeningSec,
            appActiveSec: totalBucket.appActiveSec,
            artists: Object.keys(totalBucket.artists).length,
            tracks: Object.keys(totalBucket.tracks).length,
            hadPendingDelta: hadDelta,
          });
        }
      } else {
        debugLog("native pulse.json empty on startup; keeping local bucket");
        if (isBucketCorrupted(totalBucket)) {
          debugLog("local bucket exceeded sanity bounds; resetting to clean state");
          totalBucket = mergeBuckets(emptyBucket(), pendingDeltaBucket);
          dirty = true;
        } else if (totalBucket.listeningSec > 0 || totalBucket.appActiveSec > 0) {
          dirty = true;
        }
      }
      pendingDeltaBucket = emptyBucket();
      nativeHydrated = true;
      const payload = buildPersistPayload();
      safeSaveLocalMirror(payload);
      if (dirty) {
        dirty = false;
        void sendNativeSave(payload);
      }
      if (listeners.size > 0) {
        notifyListeners();
      }
    } catch (err) {
      debugLog("pulse.get IPC failed; falling back to localStorage only", {
        error: err?.message || String(err),
      });
      pendingDeltaBucket = emptyBucket();
      nativeHydrated = true;
    }
  })();
  return hydratePromise;
}

export async function resetSessionPulse() {
  totalBucket = emptyBucket();
  pendingDeltaBucket = emptyBucket();
  dirty = false;
  const payload = buildPersistPayload();
  safeSaveLocalMirror(payload);
  await sendNativeSave(payload);
  debugLog("session pulse reset by user");
  if (listeners.size > 0) {
    notifyListeners();
  }
  return payload;
}

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function ensureArtistEntryIn(bucket, artistName, thumbUrl, nowMs = Date.now()) {
  const cleanName = getPrimaryArtistName(artistName);
  const key = normalizeArtistKey(cleanName);
  if (!key) return null;
  let entry = bucket.artists[key];
  if (!entry) {
    entry = {
      name: cleanName,
      seconds: 0,
      plays: 0,
      thumbnailUrl: thumbUrl || "",
      lastPlayedAt: nowMs,
    };
    bucket.artists[key] = entry;
  } else {
    if (!entry.thumbnailUrl && thumbUrl) entry.thumbnailUrl = thumbUrl;
    entry.lastPlayedAt = nowMs;
  }
  return entry;
}

function ensureArtistEntry(artistName, thumbUrl, nowMs = Date.now()) {
  return ensureArtistEntryIn(totalBucket, artistName, thumbUrl, nowMs);
}

function ensureTrackEntryIn(bucket, track, nowMs = Date.now()) {
  const key = resolveTrackKey(track);
  if (!key) return null;
  let entry = bucket.tracks[key];
  if (!entry) {
    entry = {
      key,
      id: String(track.id || ""),
      videoId: String(track.videoId || ""),
      isRemote: Boolean(track.isRemote),
      title: String(track.title || track.fileName || "Sin título").trim(),
      artist: String(track.artist || "Artista desconocido").trim(),
      thumbnailUrl: String(track.thumbnailUrl || "").trim(),
      durationSec: Math.max(0, Number(track.durationSec) || 0),
      plays: 0,
      seconds: 0,
      lastPlayedAt: nowMs,
    };
    bucket.tracks[key] = entry;
  } else {
    if (!entry.thumbnailUrl && track.thumbnailUrl) entry.thumbnailUrl = String(track.thumbnailUrl).trim();
    if (!entry.videoId && track.videoId) entry.videoId = String(track.videoId).trim();
    if (!entry.id && track.id) entry.id = String(track.id).trim();
    if (!entry.durationSec && track.durationSec) entry.durationSec = Math.max(0, Number(track.durationSec) || 0);
    entry.lastPlayedAt = nowMs;
  }
  return entry;
}

function ensureTrackEntry(track, nowMs = Date.now()) {
  return ensureTrackEntryIn(totalBucket, track, nowMs);
}

function handleTick() {
  const nowMs = Date.now();
  const visible = typeof document === "undefined" || !document.hidden;
  if (visible) {
    totalBucket.appActiveSec += 1;
    if (!nativeHydrated) pendingDeltaBucket.appActiveSec += 1;
    dirty = true;
  }

  const audio = audioElRef;
  const isAudioActive = Boolean(audio && !audio.paused && !audio.ended && audio.readyState >= 2);
  if (isAudioActive) {
    totalBucket.listeningSec += 1;
    if (!nativeHydrated) pendingDeltaBucket.listeningSec += 1;
    dirty = true;
    const track = getTrackRef();
    if (track) {
      const primary = getPrimaryArtistName(track.artist);
      const artistThumb =
        (typeof getArtistThumbRef === "function" ? getArtistThumbRef(primary) : "") ||
        track.thumbnailUrl ||
        "";
      const tArt = ensureArtistEntry(primary, artistThumb, nowMs);
      if (tArt) tArt.seconds += 1;
      const tTr = ensureTrackEntry(track, nowMs);
      if (tTr) tTr.seconds += 1;

      if (!nativeHydrated) {
        const dArt = ensureArtistEntryIn(pendingDeltaBucket, primary, artistThumb, nowMs);
        if (dArt) dArt.seconds += 1;
        const dTr = ensureTrackEntryIn(pendingDeltaBucket, track, nowMs);
        if (dTr) dTr.seconds += 1;
      }
    }
  }

  tickCounter += 1;
  if (tickCounter % PERSIST_INTERVAL_SEC === 0) {
    persistTotalSync();
  }
  if (listeners.size > 0) {
    notifyListeners();
  }
}

export function startSessionPulse(audioEl, getTrackFn, getArtistThumbFn = null) {
  audioElRef = audioEl || null;
  if (typeof getTrackFn === "function") getTrackRef = getTrackFn;
  if (typeof getArtistThumbFn === "function") getArtistThumbRef = getArtistThumbFn;

  void hydrateFromNative();

  if (!tickTimer) {
    tickTimer = setInterval(handleTick, 1000);
  }

  if (!lifecycleBound && typeof document !== "undefined") {
    lifecycleBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) persistTotalSync();
    });
    window.addEventListener("pagehide", () => {
      persistTotalSync();
    });
    window.addEventListener("beforeunload", () => {
      persistTotalSync();
    });
  }
  if (audioEl && audioEl.dataset.pulsePauseBound !== "1") {
    audioEl.dataset.pulsePauseBound = "1";
    audioEl.addEventListener("pause", () => persistTotalSync());
  }
}

export function recordPulseTrackPlay(track, getArtistThumbFn = null) {
  if (!track) return;
  const nowMs = Date.now();
  const primary = getPrimaryArtistName(track.artist);
  const thumbLookup = typeof getArtistThumbFn === "function" ? getArtistThumbFn : getArtistThumbRef;
  const artistThumb = (thumbLookup ? thumbLookup(primary) : "") || track.thumbnailUrl || "";

  const tArt = ensureArtistEntry(primary, artistThumb, nowMs);
  if (tArt) tArt.plays += 1;

  const tTr = ensureTrackEntry(track, nowMs);
  if (tTr) tTr.plays += 1;

  if (!nativeHydrated) {
    const dArt = ensureArtistEntryIn(pendingDeltaBucket, primary, artistThumb, nowMs);
    if (dArt) dArt.plays += 1;
    const dTr = ensureTrackEntryIn(pendingDeltaBucket, track, nowMs);
    if (dTr) dTr.plays += 1;
  }

  dirty = true;
  persistTotalSync(true);
  if (listeners.size > 0) {
    notifyListeners();
  }
}

export function getPulseSnapshot() {
  const topArtists = Object.values(totalBucket.artists || {})
    .filter((a) => a && a.name && ((Number(a.seconds) || 0) > 0 || (Number(a.plays) || 0) > 0))
    .sort((a, b) => {
      const diffSec = (Number(b.seconds) || 0) - (Number(a.seconds) || 0);
      if (diffSec !== 0) return diffSec;
      return (Number(b.plays) || 0) - (Number(a.plays) || 0);
    })
    .slice(0, DISPLAY_TOP_ARTISTS)
    .map((a) => ({
      name: String(a.name),
      seconds: Math.max(0, Number(a.seconds) || 0),
      plays: Math.max(0, Number(a.plays) || 0),
      thumbnailUrl: String(a.thumbnailUrl || ""),
    }));

  const topTracks = Object.values(totalBucket.tracks || {})
    .filter((t) => t && t.title && ((Number(t.plays) || 0) > 0 || (Number(t.seconds) || 0) > 0))
    .sort((a, b) => {
      const diffPlays = (Number(b.plays) || 0) - (Number(a.plays) || 0);
      if (diffPlays !== 0) return diffPlays;
      return (Number(b.seconds) || 0) - (Number(a.seconds) || 0);
    })
    .slice(0, DISPLAY_TOP_TRACKS)
    .map((t) => ({
      key: String(t.key || ""),
      id: String(t.id || ""),
      videoId: String(t.videoId || ""),
      isRemote: Boolean(t.isRemote),
      source: t.isRemote ? "ytmusic" : "local",
      title: String(t.title || "Sin título"),
      artist: String(t.artist || "Artista desconocido"),
      album: String(t.title || ""),
      thumbnailUrl: String(t.thumbnailUrl || ""),
      durationSec: Math.max(0, Number(t.durationSec) || 0),
      plays: Math.max(0, Number(t.plays) || 0),
      seconds: Math.max(0, Number(t.seconds) || 0),
    }));

  return {
    mode: "total",
    listeningSec: Math.max(0, Number(totalBucket.listeningSec) || 0),
    appActiveSec: Math.max(0, Number(totalBucket.appActiveSec) || 0),
    topArtists,
    topTracks,
  };
}

export function formatPulseDuration(totalSec) {
  const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, "0")}m`;
  }
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

export function subscribeSessionPulse(fn) {
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}
