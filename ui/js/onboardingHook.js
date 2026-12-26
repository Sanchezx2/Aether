/**
 * Clean startup hook for future welcome/intro flows (first run or major/minor version upgrade).
 *
 * Register a custom handler via `registerOnboardingHandler(async (ctx) => { ... })`.
 * Calling `ctx.skip()` or `ctx.complete()` persists `onboardingCompletedVersion`
 * (and `skipIntro` when requested) without blocking normal boot if no handler is installed.
 */

const ONBOARDING_STORAGE_KEY = "aether:onboarding-completed-version";
const SKIP_INTRO_STORAGE_KEY = "aether:skip-intro";

let registeredHandler = null;

function parseMajorMinor(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^[vV]/, "")
    .split(/[-+]/)[0]
    .trim();
  if (!cleaned) return "";
  const parts = cleaned.split(".").map((p) => p.replace(/\D/g, ""));
  if (!parts[0]) return "";
  return `${Number(parts[0] || 0)}.${Number(parts[1] || 0)}`;
}

export function loadOnboardingCompletedVersion() {
  try {
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveOnboardingCompletedVersion(version) {
  try {
    if (version) {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, String(version));
    } else {
      localStorage.removeItem(ONBOARDING_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures
  }
}

export function loadSkipIntro() {
  try {
    return localStorage.getItem(SKIP_INTRO_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSkipIntro(skip) {
  try {
    localStorage.setItem(SKIP_INTRO_STORAGE_KEY, skip ? "1" : "0");
  } catch {
    // Ignore storage failures
  }
}

export function registerOnboardingHandler(handler) {
  registeredHandler = typeof handler === "function" ? handler : null;
}

export function shouldRunOnboarding({ currentVersion, completedVersion, skipIntro = false, miniMode = false } = {}) {
  if (miniMode || skipIntro) return false;
  const curMM = parseMajorMinor(currentVersion);
  if (!curMM) return false;
  const doneMM = parseMajorMinor(completedVersion);
  return !doneMM || doneMM !== curMM;
}

export async function runStartupOnboardingHook(context = {}) {
  if (!registeredHandler) {
    return { ran: false, skipped: true };
  }
  const {
    currentVersion = "",
    completedVersion = loadOnboardingCompletedVersion(),
    skipIntro = loadSkipIntro(),
    miniMode = false,
    onComplete,
  } = context;

  if (!shouldRunOnboarding({ currentVersion, completedVersion, skipIntro, miniMode })) {
    return { ran: false, skipped: true };
  }

  let settled = false;
  const finish = (permanentlySkip = false) => {
    if (settled) return;
    settled = true;
    saveOnboardingCompletedVersion(currentVersion);
    if (permanentlySkip) {
      saveSkipIntro(true);
    }
    if (typeof onComplete === "function") {
      onComplete({ version: currentVersion, skipIntro: permanentlySkip });
    }
  };

  try {
    await registeredHandler({
      ...context,
      complete: () => finish(false),
      skip: () => finish(true),
    });
    return { ran: true, skipped: false };
  } catch (err) {
    console.warn("[Aether] Onboarding hook failed safely:", err);
    return { ran: false, skipped: true, error: err };
  }
}
