/**
 * Clean single-lens Liquid Glass motion engine (Base Aether Only).
 *
 * Pure GPU FLIP animation (`transform: translate3d/scale3d` + `opacity`) on a single
 * subtle translucent glass capsule positioned strictly behind text and icons.
 * Zero SVG filters, zero satellite nodes, zero opaque radial gradients.
 * Zero side effects on `classic-shelf` or `umbra` themes.
 */
import { isClassicShelfTheme, isUmbraTheme } from "./state.js";

const TAB_CONTAINER_SELECTOR = [
  ".settings-tabs",
  ".search-tabs",
  ".umbra-exp-filter-pills",
  ".artist-discog-tabs",
  ".np-tabs",
  ".pom-mode-switch",
  ".dl-pause-pills",
  ".pomodoro-mode-pills",
  ".pill-choice-row",
  '[role="tablist"]',
].join(", ");

const LG_VARIANT_STORAGE_KEY = "aether.liquidGlassVariant.v1";
const VALID_LG_VARIANTS = new Set(["regular", "clear"]);
const CLEAR_VARIANT_OVERLAY_SELECTOR = [
  ".umbra-hero-refresh-pill",
  ".umbra-hero-btn-secondary",
  ".umbra-artist-view .btn-artist-follow",
  ".umbra-artist-view .btn-artist-more",
  ".umbra-exp-sticky-bar",
].join(", ");

const SIDEBAR_ITEM_SELECTOR = ".nav-item, .sidebar-artist-item, .playlist-nav-item";
const SIDEBAR_ACTIVE_SELECTOR = ".nav-item.active, .sidebar-artist-item.active, .playlist-nav-item.active";
const LIGHT_BUTTON_SELECTOR = [
  ".btn-primary",
  ".btn-secondary",
  ".settings-back-btn",
  ".whats-new-indicator-btn",
  ".offline-pill-btn",
  ".umbra-hero-btn-primary",
  ".umbra-hero-btn-secondary",
  ".umbra-cta-primary",
  ".umbra-cta-secondary",
  ".umbra-fav-btn-primary",
  ".umbra-fav-btn-secondary",
  ".umbra-exp-hero-cta",
  ".umbra-rank-play-btn",
  ".umbra-artist-view .btn-artist-play",
  ".umbra-artist-view .btn-artist-follow",
  ".umbra-artist-view .btn-artist-more",
  ".umbra-hero-refresh-pill",
  ".umbra-releases-arrow-btn",
].join(", ");

const tabEngines = new Map();
const listEngines = new WeakMap();
const lastListRects = new Map();
const lastTabRects = new Map();

let sidebarEngine = null;
let sidebarBound = false;
let sidebarScrollRaf = 0;
let lastSidebarBtn = null;

let staggerCleanupTimer = null;
let gridStaggerTimer = null;
let playerSwapTimer = null;
let lastPlayerTrackKey = "";
let resizeBound = false;
let resizeRaf = 0;
let pointerBound = false;
let pointerRaf = 0;
let lastPointerEvent = null;
let activeLitNodes = new Set();
let pressedLayer = null;
let originObserverBound = false;
let originObserver = null;
let lastTriggerPoint = { x: 0, y: 0, el: null, ts: 0 };

export function getLiquidGlassVariant() {
  try {
    const raw = String(localStorage.getItem(LG_VARIANT_STORAGE_KEY) || "").trim().toLowerCase();
    return VALID_LG_VARIANTS.has(raw) ? raw : "regular";
  } catch {
    return "regular";
  }
}

export function setLiquidGlassVariant(variant) {
  const next = VALID_LG_VARIANTS.has(String(variant || "").trim().toLowerCase())
    ? String(variant).trim().toLowerCase()
    : "regular";
  try {
    localStorage.setItem(LG_VARIANT_STORAGE_KEY, next);
  } catch {
    // Ignore storage quota/privacy failures
  }
  syncLiquidGlassVariants(document);
  return next;
}

function syncLiquidGlassVariants(rootEl = document) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const scope = rootEl && typeof rootEl.querySelectorAll === "function" ? rootEl : document;

  if (!isAetherBaseTheme()) {
    delete root.dataset.lgVariant;
    scope.querySelectorAll('[data-lg-auto-variant="1"]').forEach((el) => {
      delete el.dataset.lgVariant;
      delete el.dataset.lgAutoVariant;
    });
    return;
  }

  root.dataset.lgVariant = getLiquidGlassVariant();
  scope.querySelectorAll(CLEAR_VARIANT_OVERLAY_SELECTOR).forEach((el) => {
    if (!el.dataset.lgVariant || el.dataset.lgAutoVariant === "1") {
      el.dataset.lgVariant = "clear";
      el.dataset.lgAutoVariant = "1";
    }
  });
}

function applyOriginVars(surfaceEl, triggerElOrPoint, { maxPullX = 64, maxPullY = 48, fallbackOrigin = "50% 44%", fallbackPullX = 0, fallbackPullY = 10 } = {}) {
  if (!surfaceEl) return;
  const rect = surfaceEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  let tx = null;
  let ty = null;

  if (triggerElOrPoint instanceof Element) {
    const tr = triggerElOrPoint.getBoundingClientRect();
    if (tr.width > 0 && tr.height > 0) {
      tx = tr.left + tr.width / 2;
      ty = tr.top + tr.height / 2;
    }
  } else if (triggerElOrPoint && Number.isFinite(triggerElOrPoint.x) && Number.isFinite(triggerElOrPoint.y)) {
    tx = triggerElOrPoint.x;
    ty = triggerElOrPoint.y;
  }

  if (tx === null || ty === null) {
    const [ox, oy] = fallbackOrigin.split(" ");
    surfaceEl.style.setProperty("--lg-origin-x", ox || "50%");
    surfaceEl.style.setProperty("--lg-origin-y", oy || "44%");
    surfaceEl.style.setProperty("--lg-from-x", `${fallbackPullX}px`);
    surfaceEl.style.setProperty("--lg-from-y", `${fallbackPullY}px`);
    return;
  }

  const relX = clamp(((tx - rect.left) / rect.width) * 100, 8, 92);
  const relY = clamp(((ty - rect.top) / rect.height) * 100, 8, 92);
  const dx = clamp((tx - (rect.left + rect.width / 2)) * 0.22, -maxPullX, maxPullX);
  const dy = clamp((ty - (rect.top + rect.height / 2)) * 0.22, -maxPullY, maxPullY);

  surfaceEl.style.setProperty("--lg-origin-x", `${relX.toFixed(1)}%`);
  surfaceEl.style.setProperty("--lg-origin-y", `${relY.toFixed(1)}%`);
  surfaceEl.style.setProperty("--lg-from-x", `${dx.toFixed(1)}px`);
  surfaceEl.style.setProperty("--lg-from-y", `${dy.toFixed(1)}px`);
}

function initLiquidOriginTransitions() {
  if (originObserverBound || typeof document === "undefined") return;
  originObserverBound = true;

  const captureTrigger = (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    const trigger = target?.closest("button, a, [role='button']") || target;
    let x = ev.clientX;
    let y = ev.clientY;
    if ((!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) && trigger) {
      const r = trigger.getBoundingClientRect();
      x = r.left + r.width / 2;
      y = r.top + r.height / 2;
    }
    lastTriggerPoint = { x: Number(x) || 0, y: Number(y) || 0, el: trigger, ts: Date.now() };

    if (!isAetherBaseTheme()) return;
    requestAnimationFrame(() => {
      if (!isAetherBaseTheme()) return;
      document.querySelectorAll(".umbra-row-add-menu, .artist-more-menu:not(.hidden)").forEach((menu) => {
        if (menu.dataset.lgOriginStamped === "1") return;
        applyOriginVars(menu, lastTriggerPoint, { maxPullX: 16, maxPullY: 12, fallbackOrigin: "50% 0%", fallbackPullY: -5 });
        menu.dataset.lgOriginStamped = "1";
      });
    });
  };

  document.addEventListener("pointerdown", captureTrigger, { capture: true, passive: true });
  document.addEventListener("click", captureTrigger, { capture: true, passive: true });

  const handleBackdropMutation = (backdrop) => {
    if (!backdrop || !isAetherBaseTheme()) return;
    if (backdrop.classList.contains("hidden") || backdrop.classList.contains("is-closing")) return;

    const fresh = Date.now() - lastTriggerPoint.ts < 700;
    if (backdrop.id === "whats-new-backdrop") {
      const sheet = backdrop.querySelector(".whats-new-sheet");
      const bell = document.getElementById("btn-whats-new-indicator");
      const anchor = (bell && bell.getBoundingClientRect().width > 0) ? bell : (fresh ? lastTriggerPoint : null);
      applyOriginVars(sheet, anchor, {
        maxPullX: 56,
        maxPullY: 44,
        fallbackOrigin: "92% 8%",
        fallbackPullX: 34,
        fallbackPullY: -26,
      });
    } else if (backdrop.id === "modal-backdrop") {
      const card = backdrop.querySelector(".modal-card");
      applyOriginVars(card, fresh ? lastTriggerPoint : null, {
        maxPullX: 60,
        maxPullY: 44,
        fallbackOrigin: "50% 44%",
        fallbackPullX: 0,
        fallbackPullY: 12,
      });
    }
  };

  if (typeof MutationObserver === "function") {
    originObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        const target = m.target;
        if (!(target instanceof Element)) continue;
        if (target.id === "whats-new-backdrop" || target.id === "modal-backdrop") {
          handleBackdropMutation(target);
        } else if (target.classList.contains("artist-more-menu")) {
          if (target.classList.contains("hidden")) {
            delete target.dataset.lgOriginStamped;
          } else if (isAetherBaseTheme()) {
            const fresh = Date.now() - lastTriggerPoint.ts < 700;
            applyOriginVars(target, fresh ? lastTriggerPoint : null, { maxPullX: 16, maxPullY: 12, fallbackOrigin: "12% 0%", fallbackPullY: -5 });
            target.dataset.lgOriginStamped = "1";
          }
        }
      }
    });

    const observeTarget = (el) => {
      if (el) originObserver.observe(el, { attributes: true, attributeFilter: ["class"] });
    };
    observeTarget(document.getElementById("whats-new-backdrop"));
    observeTarget(document.getElementById("modal-backdrop"));
  }
}

export function isAetherBaseTheme() {
  return !isClassicShelfTheme() && !isUmbraTheme();
}

export function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function createCubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;

  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;

  const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t) => ((ay * t + by) * t + cy) * t;
  const sampleDerivX = (t) => (3 * ax * t + 2 * bx) * t + cx;

  const solveCurveX = (x) => {
    let t = x;
    for (let i = 0; i < 6; i++) {
      const xErr = sampleX(t) - x;
      if (Math.abs(xErr) < 1e-5) return t;
      const d = sampleDerivX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= xErr / d;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 12; i++) {
      const xEst = sampleX(t);
      if (Math.abs(xEst - x) < 1e-5) break;
      if (x > xEst) lo = t;
      else hi = t;
      t = (lo + hi) * 0.5;
    }
    return t;
  };

  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return sampleY(solveCurveX(x));
  };
}

const easeLiquidWeight = createCubicBezier(0.22, 1.16, 0.36, 1);

function clearPointerLightState() {
  if (pointerRaf) {
    cancelAnimationFrame(pointerRaf);
    pointerRaf = 0;
  }
  lastPointerEvent = null;
  for (const node of activeLitNodes) {
    node.classList.remove("is-lit");
  }
  activeLitNodes.clear();
  if (pressedLayer) {
    pressedLayer.classList.remove("is-pressed");
    pressedLayer = null;
  }
}

function initLiquidPointerLight() {
  if (pointerBound || typeof document === "undefined") return;
  pointerBound = true;

  const flushPointer = () => {
    pointerRaf = 0;
    if (!lastPointerEvent || !isAetherBaseTheme() || prefersReducedMotion()) {
      clearPointerLightState();
      return;
    }

    const { clientX, clientY, target } = lastPointerEvent;
    const nextLit = new Set();

    if (target && typeof target.closest === "function") {
      const sidebar = target.closest(".sidebar");
      if (sidebar && sidebarEngine?.layer.classList.contains("is-visible") && sidebar.contains(sidebarEngine.lens)) {
        nextLit.add(sidebarEngine.lens);
      }

      const tabBar = target.closest(".has-lg-pill");
      if (tabBar) {
        const tabLens = tabBar.querySelector(":scope > .lg-lens-layer.is-visible > .lg-glass-lens");
        if (tabLens) nextLit.add(tabLens);
      }

      const playerBar = target.closest(".player-bar");
      if (playerBar) {
        nextLit.add(playerBar);
      }

      const btn = target.closest(LIGHT_BUTTON_SELECTOR);
      if (btn && !btn.disabled) {
        nextLit.add(btn);
      }
    }

    for (const prevNode of activeLitNodes) {
      if (!nextLit.has(prevNode)) {
        prevNode.classList.remove("is-lit");
      }
    }

    for (const node of nextLit) {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        node.style.setProperty("--mx", `${(clientX - rect.left).toFixed(1)}px`);
        node.style.setProperty("--my", `${(clientY - rect.top).toFixed(1)}px`);
        node.classList.add("is-lit");
      } else {
        node.classList.remove("is-lit");
        nextLit.delete(node);
      }
    }

    activeLitNodes = nextLit;
  };

  document.addEventListener("pointermove", (ev) => {
    if (!isAetherBaseTheme() || prefersReducedMotion()) {
      if (activeLitNodes.size > 0 || pressedLayer) clearPointerLightState();
      return;
    }
    lastPointerEvent = { clientX: ev.clientX, clientY: ev.clientY, target: ev.target };
    if (!pointerRaf) {
      pointerRaf = requestAnimationFrame(flushPointer);
    }
  }, { passive: true });

  const releasePress = () => {
    if (pressedLayer) {
      pressedLayer.classList.remove("is-pressed");
      pressedLayer = null;
    }
  };

  document.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || !isAetherBaseTheme() || prefersReducedMotion()) return;
    releasePress();
    const target = ev.target;
    if (!target || typeof target.closest !== "function") return;

    const sidebarBtn = target.closest(SIDEBAR_ITEM_SELECTOR);
    if (sidebarBtn && sidebarEngine && sidebarBtn.closest(".sidebar")?.contains(sidebarEngine.layer)) {
      pressedLayer = sidebarEngine.layer;
      pressedLayer.classList.add("is-pressed");
      return;
    }

    const tabBar = target.closest(".has-lg-pill");
    if (tabBar && target.closest("button")?.parentElement === tabBar) {
      const layer = tabBar.querySelector(":scope > .lg-lens-layer");
      if (layer) {
        pressedLayer = layer;
        pressedLayer.classList.add("is-pressed");
      }
    }
  }, { passive: true });

  document.addEventListener("pointerup", releasePress, { passive: true });
  document.addEventListener("pointercancel", releasePress, { passive: true });
  document.documentElement?.addEventListener("pointerleave", clearPointerLightState, { passive: true });
  window.addEventListener("blur", clearPointerLightState);
}

function removeLegacySvgFilter() {
  if (typeof document !== "undefined") {
    document.getElementById("lg-gooey-svg-defs")?.remove();
  }
}

/**
 * Single clean translucent Liquid Glass lens using pure GPU FLIP transforms.
 * Sets static box size once per move; animates ONLY `transform` and `opacity`.
 */
class LiquidGlassLens {
  constructor(host, { id = "", axis = "y", listMode = false } = {}) {
    this.host = host;
    this.axis = axis;
    this.listMode = listMode;
    this.rafId = 0;
    this.liveState = null; // { cx, cy, w, h, br }
    this.targetRect = null;

    removeLegacySvgFilter();

    const layer = document.createElement("div");
    layer.className = `lg-lens-layer${listMode ? " is-list-mode" : ""}`;
    if (id) layer.id = id;
    layer.setAttribute("aria-hidden", "true");

    const lens = document.createElement("div");
    lens.className = "lg-glass-lens";
    layer.appendChild(lens);
    host.prepend(layer);

    this.layer = layer;
    this.lens = lens;
  }

  _setBoxSize(rect) {
    this.lens.style.width = `${rect.w}px`;
    this.lens.style.height = `${rect.h}px`;
    this.lens.style.borderRadius = `${rect.br}px`;
  }

  _applyTransform(cx, cy, targetW, targetH, sx, sy, opacity = 1) {
    const x = cx - targetW / 2;
    const y = cy - targetH / 2;
    this.lens.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale3d(${sx.toFixed(3)}, ${sy.toFixed(3)}, 1)`;
    this.lens.style.opacity = clamp(opacity, 0, 1).toFixed(3);
  }

  cancel() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.layer.classList.remove("is-moving");
    this.lens.classList.remove("lg-sheen-run");
  }

  hide() {
    this.cancel();
    this.layer.classList.remove("is-visible");
    this.lens.style.opacity = "0";
  }

  setClip(topPx, bottomPx) {
    if (topPx === null || bottomPx === null) {
      this.layer.style.clipPath = "";
      return;
    }
    this.layer.style.clipPath = `inset(${Math.max(0, topPx).toFixed(1)}px 0px ${Math.max(0, bottomPx).toFixed(1)}px 0px)`;
  }

  moveTo(rect, { instant = false, fromRect = null } = {}) {
    if (!rect || rect.w <= 0 || rect.h <= 0) {
      this.hide();
      return;
    }

    removeLegacySvgFilter();
    this.layer.classList.add("is-visible");

    const target = {
      cx: rect.cx,
      cy: rect.cy,
      w: rect.w,
      h: rect.h,
      br: Number.isFinite(rect.br) ? rect.br : 10,
    };

    const wasMoving = this.rafId !== 0;
    const start = fromRect || this.liveState;
    this.targetRect = target;

    if (instant || !start || prefersReducedMotion()) {
      this.cancel();
      this.liveState = { ...target };
      this._setBoxSize(target);
      this._applyTransform(target.cx, target.cy, target.w, target.h, 1, 1, 1);
      return;
    }

    const dx = target.cx - start.cx;
    const dy = target.cy - start.cy;
    const dist = Math.hypot(dx, dy);

    if (dist < 2 && Math.abs(target.w - start.w) < 2 && Math.abs(target.h - start.h) < 2 && !wasMoving) {
      this.liveState = { ...target };
      this._setBoxSize(target);
      this._applyTransform(target.cx, target.cy, target.w, target.h, 1, 1, 1);
      return;
    }

    this.cancel();

    const isVert = this.axis === "y";
    const isShortJump = dist < (isVert ? 68 : 92);
    const distFactor = clamp(dist / 280, 0, 1);
    const durationMs = isShortJump
      ? 250
      : clamp(320 + distFactor * 100, 320, 420);

    // Subtle contained stretch along travel axis (WWDC25 restraint, max 1.12)
    const maxStretch = isShortJump ? 1.025 : Math.min(1.12, 1.045 + distFactor * 0.075);
    const minCompress = isShortJump ? 0.992 : (0.986 - distFactor * 0.02);
    const midOpacityDip = isShortJump ? 0.04 : (0.08 + distFactor * 0.06);

    this._setBoxSize(target);
    this.lens.style.setProperty("--lg-sheen-dur", `${Math.round(durationMs)}ms`);
    this.lens.classList.remove("lg-sheen-run");
    if (!this.listMode) {
      void this.lens.offsetWidth;
      this.lens.classList.add("lg-sheen-run");
    }
    this.layer.classList.add("is-moving");

    const startTs = performance.now();

    const step = (now) => {
      const rawT = clamp((now - startTs) / durationMs, 0, 1);
      const eased = easeLiquidWeight(rawT);

      const cx = start.cx + dx * eased;
      const cy = start.cy + dy * eased;

      const curW = Math.max(target.w * 0.5, start.w + (target.w - start.w) * eased);
      const curH = Math.max(target.h * 0.5, start.h + (target.h - start.h) * eased);

      const flightBell = Math.sin(rawT * Math.PI);
      const stretchX = isVert
        ? 1 - (1 - minCompress) * flightBell
        : 1 + (maxStretch - 1) * flightBell;
      const stretchY = isVert
        ? 1 + (maxStretch - 1) * flightBell
        : 1 - (1 - minCompress) * flightBell;

      const sx = clamp((curW / target.w) * stretchX, 0.35, 2.2);
      const sy = clamp((curH / target.h) * stretchY, 0.5, 1.8);
      const opacity = 1 - flightBell * midOpacityDip;

      this.liveState = {
        cx,
        cy,
        w: curW,
        h: curH,
        br: start.br + (target.br - start.br) * eased,
      };

      this._applyTransform(cx, cy, target.w, target.h, sx, sy, opacity);

      if (rawT < 1) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = 0;
        this.liveState = { ...target };
        this._applyTransform(target.cx, target.cy, target.w, target.h, 1, 1, 1);
        this.layer.classList.remove("is-moving");
        this.lens.classList.remove("lg-sheen-run");
      }
    };

    this.rafId = requestAnimationFrame(step);
  }

  destroy() {
    this.cancel();
    this.layer.remove();
  }
}

function getRelativeRect(el, host, { includeScroll = false } = {}) {
  let br = 10;
  try {
    const parsed = parseFloat(getComputedStyle(el).borderTopLeftRadius);
    if (Number.isFinite(parsed) && parsed > 0) br = parsed;
  } catch {
    // Keep fallback radius
  }
  if (!includeScroll && el.offsetParent === host && el.offsetWidth > 0 && el.offsetHeight > 0) {
    return {
      cx: el.offsetLeft + el.offsetWidth / 2,
      cy: el.offsetTop + el.offsetHeight / 2,
      w: el.offsetWidth,
      h: el.offsetHeight,
      br,
    };
  }
  const elRect = el.getBoundingClientRect();
  const hostRect = host.getBoundingClientRect();
  if (elRect.width <= 0 || elRect.height <= 0) return null;
  const scrollX = includeScroll ? host.scrollLeft : 0;
  const scrollY = includeScroll ? host.scrollTop : 0;
  return {
    cx: elRect.left - hostRect.left + scrollX + elRect.width / 2,
    cy: elRect.top - hostRect.top + scrollY + elRect.height / 2,
    w: elRect.width,
    h: elRect.height,
    br,
  };
}

function applySidebarScrollClip(engine, sidebar, btn) {
  if (!engine || !sidebar || !btn) return;
  const collections = sidebar.querySelector(".sidebar-collections");
  if (!collections || !collections.contains(btn)) {
    engine.setClip(null, null);
    return;
  }
  const sRect = sidebar.getBoundingClientRect();
  const cRect = collections.getBoundingClientRect();
  const topClip = Math.max(0, cRect.top - sRect.top);
  const botClip = Math.max(0, sRect.bottom - cRect.bottom);
  if (!engine.rafId) {
    engine.setClip(topClip, botClip);
  } else {
    engine.setClip(null, null);
  }
}

/**
 * Unified translucent Liquid Glass lens travelling across the ENTIRE left sidebar:
 * main sections (`Principal`, `Explorar`, ...), followed artists, playlists, and `Ajustes`.
 */
export function syncUnifiedSidebarDroplet(instant = false, explicitTarget = null) {
  const sidebar = document.querySelector(".sidebar");
  if (!sidebar) return;

  if (!isAetherBaseTheme()) {
    if (sidebarEngine) {
      sidebarEngine.destroy();
      sidebarEngine = null;
    }
    clearPointerLightState();
    syncLiquidGlassVariants(document);
    removeLegacySvgFilter();
    return;
  }

  removeLegacySvgFilter();
  syncLiquidGlassVariants(document);
  initLiquidOriginTransitions();
  initLiquidPointerLight();

  if (!sidebarEngine || !sidebar.contains(sidebarEngine.layer)) {
    sidebarEngine?.destroy();
    sidebarEngine = new LiquidGlassLens(sidebar, {
      id: "lg-sidebar-lens",
      axis: "y",
      listMode: false,
    });
  }

  if (!sidebarBound) {
    sidebarBound = true;
    sidebar.addEventListener("click", (ev) => {
      if (!isAetherBaseTheme()) return;
      const btn = ev.target?.closest?.(SIDEBAR_ITEM_SELECTOR);
      if (!btn || !sidebar.contains(btn)) return;
      syncUnifiedSidebarDroplet(false, btn);
    }, true);

    const collections = sidebar.querySelector(".sidebar-collections");
    if (collections) {
      collections.addEventListener("scroll", () => {
        if (!isAetherBaseTheme() || !sidebarEngine || sidebarScrollRaf) return;
        sidebarScrollRaf = requestAnimationFrame(() => {
          sidebarScrollRaf = 0;
          const active = sidebar.querySelector(SIDEBAR_ACTIVE_SELECTOR);
          if (!active || !sidebarEngine) return;
          const r = getRelativeRect(active, sidebar);
          if (r && !sidebarEngine.rafId) {
            sidebarEngine.liveState = r;
            sidebarEngine._setBoxSize(r);
            sidebarEngine._applyTransform(r.cx, r.cy, r.w, r.h, 1, 1, 1);
            applySidebarScrollClip(sidebarEngine, sidebar, active);
          }
        });
      }, { passive: true });
    }
  }

  const activeBtn = explicitTarget || sidebar.querySelector(SIDEBAR_ACTIVE_SELECTOR);
  if (!activeBtn) {
    sidebarEngine.hide();
    lastSidebarBtn = null;
    return;
  }

  const rect = getRelativeRect(activeBtn, sidebar);
  if (!rect) {
    sidebarEngine.hide();
    return;
  }

  const sameBtn = activeBtn === lastSidebarBtn;
  lastSidebarBtn = activeBtn;
  sidebarEngine.setClip(null, null);
  sidebarEngine.moveTo(rect, { instant: instant || (!sidebarEngine.liveState && sameBtn) });
  if (!sidebarEngine.rafId) {
    applySidebarScrollClip(sidebarEngine, sidebar, activeBtn);
  }
}

export function animateSidebarNavPill(_pill, _nextTop, _nextHeight, applyInstant = false) {
  syncUnifiedSidebarDroplet(applyInstant);
}

function getTabContainerKey(container, fallbackIdx) {
  if (container.id) return `id:${container.id}`;
  const cleanCls = String(container.className || "")
    .replace(/\bhas-lg-pill\b/g, "")
    .trim()
    .replace(/\s+/g, ".");
  return `${cleanCls || "tablist"}#${fallbackIdx}`;
}

/**
 * Horizontal translucent Liquid Glass lens for tab bars, filter strips, and artist discography pills.
 */
export function syncLiquidTabPills(rootEl = document) {
  const scope = rootEl && typeof rootEl.querySelectorAll === "function" ? rootEl : document;
  const containers = [...scope.querySelectorAll(TAB_CONTAINER_SELECTOR)];

  if (!isAetherBaseTheme()) {
    for (const c of containers) {
      c.querySelector(":scope > .lg-lens-layer")?.remove();
      c.querySelector(":scope > .lg-droplet-layer")?.remove();
      c.querySelector(":scope > .lg-tab-pill")?.remove();
      c.classList.remove("has-lg-pill");
      tabEngines.delete(c);
    }
    clearPointerLightState();
    syncLiquidGlassVariants(scope);
    removeLegacySvgFilter();
    return;
  }

  removeLegacySvgFilter();
  syncLiquidGlassVariants(scope);
  initLiquidOriginTransitions();
  initLiquidPointerLight();

  containers.forEach((container, idx) => {
    if (container.classList.contains("pom-umbra-mode-switch")) return;
    const buttons = [...container.querySelectorAll(":scope > button")];
    if (buttons.length < 2) return;

    const activeBtn = buttons.find(
      (b) =>
        b.classList.contains("active") ||
        b.getAttribute("aria-selected") === "true" ||
        b.getAttribute("aria-pressed") === "true"
    );
    const key = getTabContainerKey(container, idx);

    container.classList.add("has-lg-pill");
    let engine = tabEngines.get(container);
    if (!engine || !container.contains(engine.layer)) {
      container.querySelector(":scope > .lg-droplet-layer")?.remove();
      container.querySelector(":scope > .lg-tab-pill")?.remove();
      engine = new LiquidGlassLens(container, { axis: "x", listMode: false });
      tabEngines.set(container, engine);
    }

    if (!activeBtn) {
      engine.hide();
      return;
    }

    const rect = getRelativeRect(activeBtn, container);
    if (!rect) {
      engine.hide();
      return;
    }

    const prevRect = engine.liveState || lastTabRects.get(key) || null;
    engine.moveTo(rect, { fromRect: prevRect, instant: !prevRect });
    lastTabRects.set(key, rect);
  });
}

export function clearLiquidContainerState(container) {
  if (!container) return;
  const existing = listEngines.get(container);
  if (existing) {
    existing.engine.destroy();
    listEngines.delete(container);
  }
  container.classList.remove("has-lg-list-droplet");
  container.querySelector(":scope > .lg-lens-layer.is-list-mode")?.remove();
  container.querySelector(":scope > .lg-droplet-layer")?.remove();
  if (!isAetherBaseTheme() && typeof container.querySelectorAll === "function") {
    container.querySelectorAll(".has-lg-list-droplet").forEach((node) => {
      const rec = listEngines.get(node);
      if (rec) {
        rec.engine.destroy();
        listEngines.delete(node);
      }
      node.classList.remove("has-lg-list-droplet");
      node.querySelector(":scope > .lg-lens-layer.is-list-mode")?.remove();
      node.querySelector(":scope > .lg-droplet-layer")?.remove();
    });
  }
}

/**
 * Reusable vertical translucent Liquid Glass lens for lists (songs, Top España, queue).
 */
export function attachLiquidListDroplet(
  container,
  itemSelector,
  { activeSelector = ".playing, .active", key = "", axis = "y" } = {}
) {
  if (!container || !itemSelector) return null;
  const host = container.tagName === "TABLE" ? container.parentElement : container;
  if (!host || host.id === "view-container" || host.classList.contains("view-container")) {
    if (host) {
      clearLiquidContainerState(host);
    }
    return null;
  }

  if (!isAetherBaseTheme()) {
    const existing = listEngines.get(host);
    if (existing) {
      existing.engine.destroy();
      listEngines.delete(host);
    }
    host.classList.remove("has-lg-list-droplet");
    return null;
  }

  removeLegacySvgFilter();

  let rec = listEngines.get(host);
  const stableKey = key || `${host.id || host.className || "list"}:${itemSelector}`;

  if (!rec || !host.contains(rec.engine.layer)) {
    host.querySelector(":scope > .lg-droplet-layer")?.remove();
    host.classList.add("has-lg-list-droplet");
    const engine = new LiquidGlassLens(host, { axis, listMode: true });
    rec = { engine, key: stableKey, itemSelector, activeSelector, bound: false };
    listEngines.set(host, rec);
  }

  if (!rec.bound) {
    rec.bound = true;
    host.addEventListener("click", (ev) => {
      if (!isAetherBaseTheme()) return;
      if (ev.target?.closest?.("button:not(.rank-artist):not(.album-quick-play)")) return;
      const row = ev.target?.closest?.(itemSelector);
      if (!row || !host.contains(row)) return;
      const r = getRelativeRect(row, host, { includeScroll: false });
      if (!r) return;
      const fromRect = rec.engine.liveState || lastListRects.get(stableKey) || null;
      rec.engine.moveTo(r, { fromRect, instant: !fromRect });
      lastListRects.set(stableKey, r);
    }, true);
  }

  const activeItem = container.querySelector(activeSelector) || host.querySelector(activeSelector);
  if (activeItem) {
    const r = getRelativeRect(activeItem, host, { includeScroll: false });
    if (r) {
      const fromRect = rec.engine.liveState || lastListRects.get(stableKey) || null;
      rec.engine.moveTo(r, { fromRect, instant: !fromRect });
      lastListRects.set(stableKey, r);
    }
  } else {
    rec.engine.hide();
  }

  return rec.engine;
}

export function syncLiquidListDroplets(rootEl = document) {
  const scope = rootEl && typeof rootEl.querySelectorAll === "function" ? rootEl : document;

  if (
    scope instanceof Element &&
    (scope.id === "view-container" || scope.classList.contains("view-container")) &&
    (scope.classList.contains("has-lg-list-droplet") || !isAetherBaseTheme())
  ) {
    clearLiquidContainerState(scope);
  }

  scope.querySelectorAll("table.track-table").forEach((tbl, i) => {
    attachLiquidListDroplet(tbl, "tr.track-row", {
      activeSelector: "tr.track-row.playing",
      key: `track-table-${i}`,
    });
  });

  scope.querySelectorAll(".umbra-rank-list").forEach((listEl, i) => {
    attachLiquidListDroplet(listEl, ".rank-row", {
      activeSelector: ".rank-row.playing",
      key: `rank-list-${i}`,
    });
  });

  scope.querySelectorAll(".np-panel-body").forEach((panel, i) => {
    if (!panel.querySelector(".np-track-row")) return;
    attachLiquidListDroplet(panel, ".np-track-row", {
      activeSelector: ".np-track-row.active",
      key: `np-queue-${i}`,
    });
  });
}

function collectStaggerTargets(container) {
  const artistRoot = container.querySelector(".umbra-artist-view");
  if (artistRoot) {
    const heroContent = artistRoot.querySelector(".umbra-artist-hero-content");
    const rows = [...artistRoot.querySelectorAll(".artist-popular-tracks .artist-song-row")].slice(0, 6);
    const cards = [...artistRoot.querySelectorAll(".artist-albums-section .album-card:not(.hidden)")].slice(0, 6);
    return [...(heroContent ? [heroContent] : []), ...rows, ...cards];
  }

  const selectors = [
    ".umbra-home-stream > :is(#umbra-hero-slot, #umbra-quick-slot, #umbra-releases-slot, #umbra-rank-slot, .umbra-lower-grid)",
    ".umbra-explore-view > :is(.umbra-explore-header, .umbra-exp-featured-banner, .umbra-explore-section)",
    ".settings-stack > .settings-card",
    ".playlists-grid > .playlist-card",
    ".albums-grid > .album-card",
    ".track-table tbody > tr",
  ];
  for (const sel of selectors) {
    const nodes = [...container.querySelectorAll(sel)];
    if (nodes.length > 0) return nodes.slice(0, 8);
  }
  return [];
}

export function applyLiquidViewStagger(container) {
  if (!container || !isAetherBaseTheme() || prefersReducedMotion()) return;
  const targets = collectStaggerTargets(container);
  if (targets.length === 0) return;

  clearTimeout(staggerCleanupTimer);
  targets.forEach((el, idx) => {
    el.style.setProperty("--lg-stagger-i", String(Math.min(idx, 8)));
    el.classList.add("lg-stagger-in");
  });

  staggerCleanupTimer = setTimeout(() => {
    staggerCleanupTimer = null;
    for (const el of targets) {
      el.classList.remove("lg-stagger-in");
      el.style.removeProperty("--lg-stagger-i");
    }
  }, 580);
}

export function applyLiquidGridStagger(gridEl, itemSelector = ":scope > *") {
  if (!gridEl || !isAetherBaseTheme() || prefersReducedMotion()) return;
  const items = [...gridEl.querySelectorAll(itemSelector)].slice(0, 10);
  if (items.length === 0) return;

  clearTimeout(gridStaggerTimer);
  items.forEach((el, idx) => {
    el.classList.remove("lg-stagger-in");
    el.style.setProperty("--lg-stagger-i", String(Math.min(idx, 8)));
  });
  void gridEl.offsetWidth;
  for (const el of items) {
    el.classList.add("lg-stagger-in");
  }

  gridStaggerTimer = setTimeout(() => {
    gridStaggerTimer = null;
    for (const el of items) {
      el.classList.remove("lg-stagger-in");
      el.style.removeProperty("--lg-stagger-i");
    }
  }, 540);
}

export function animatePlayerTrackChange(trackKey = "") {
  const key = String(trackKey || "").trim();
  const prev = lastPlayerTrackKey;
  lastPlayerTrackKey = key;
  if (!key || !prev || key === prev || !isAetherBaseTheme() || prefersReducedMotion()) return;

  const nodes = [
    document.getElementById("player-art"),
    document.getElementById("player-title"),
    document.getElementById("player-artist"),
  ].filter(Boolean);
  if (nodes.length === 0) return;

  clearTimeout(playerSwapTimer);
  for (const el of nodes) {
    el.classList.remove("lg-track-swap");
  }
  void nodes[0].offsetWidth;
  for (const el of nodes) {
    el.classList.add("lg-track-swap");
  }

  playerSwapTimer = setTimeout(() => {
    playerSwapTimer = null;
    for (const el of nodes) {
      el.classList.remove("lg-track-swap");
    }
  }, 340);
}

export function initLiquidGlassResizeObserver() {
  syncLiquidGlassVariants(document);
  initLiquidOriginTransitions();
  initLiquidPointerLight();
  if (resizeBound || typeof window === "undefined") return;
  resizeBound = true;
  window.addEventListener("resize", () => {
    if (!isAetherBaseTheme() || resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      syncUnifiedSidebarDroplet(true);
      const vc = document.getElementById("view-container");
      if (vc) {
        syncLiquidTabPills(vc);
        syncLiquidListDroplets(vc);
      }
    });
  });
}
