import { createBotanicalLilyEngine, lerpAngleDeg } from "./pomodoroLilies.js";
import { getCurrentPalette, subscribePalette } from "./theme.js";

/**
 * Generates an accurate interlocking toothed gear SVG path centered at (0, 0).
 */
export function generateGearSvgPath(teeth, pitchRadius, addendum, dedendum, holeRadius) {
  const outerR = pitchRadius + addendum;
  const rootR = pitchRadius - dedendum;
  const step = (Math.PI * 2) / teeth;
  const pts = [];

  for (let i = 0; i < teeth; i += 1) {
    const a = i * step;
    const aRootStart = a - step * 0.34;
    const aTipStart = a - step * 0.16;
    const aTipEnd = a + step * 0.16;
    const aRootEnd = a + step * 0.34;

    pts.push([Math.cos(aRootStart) * rootR, Math.sin(aRootStart) * rootR]);
    pts.push([Math.cos(aTipStart) * outerR, Math.sin(aTipStart) * outerR]);
    pts.push([Math.cos(aTipEnd) * outerR, Math.sin(aTipEnd) * outerR]);
    pts.push([Math.cos(aRootEnd) * rootR, Math.sin(aRootEnd) * rootR]);
  }

  let d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)} `;
  for (let i = 1; i < pts.length; i += 1) {
    d += `L ${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)} `;
  }
  d += "Z";

  // Center bore (counter-clockwise cutout with evenodd fill-rule)
  d += ` M ${holeRadius} 0 A ${holeRadius} ${holeRadius} 0 1 0 ${-holeRadius} 0 A ${holeRadius} ${holeRadius} 0 1 0 ${holeRadius} 0 Z`;

  // Decorative spoke cutouts
  const ringInner = holeRadius + 9;
  const ringOuter = rootR - 9;
  if (ringOuter - ringInner >= 11) {
    const spokes = 5;
    const spStep = (Math.PI * 2) / spokes;
    for (let s = 0; s < spokes; s += 1) {
      const s0 = s * spStep + 0.14;
      const s1 = (s + 1) * spStep - 0.14;
      const x1 = Math.cos(s0) * ringInner;
      const y1 = Math.sin(s0) * ringInner;
      const x2 = Math.cos(s0) * ringOuter;
      const y2 = Math.sin(s0) * ringOuter;
      const x3 = Math.cos(s1) * ringOuter;
      const y3 = Math.sin(s1) * ringOuter;
      const x4 = Math.cos(s1) * ringInner;
      const y4 = Math.sin(s1) * ringInner;
      d += ` M ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)} A ${ringOuter} ${ringOuter} 0 0 1 ${x3.toFixed(2)} ${y3.toFixed(2)} L ${x4.toFixed(2)} ${y4.toFixed(2)} A ${ringInner} ${ringInner} 0 0 0 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`;
    }
  }

  return d;
}

export const HERO_GEAR_1_SPECS = { teeth: 16, r: 76, x: 236, y: 30 };
export const HERO_GEAR_2_SPECS = {
  teeth: 10,
  r: 47.5,
  x: 236 + 123.5 * Math.cos((146 * Math.PI) / 180),
  y: 30 + 123.5 * Math.sin((146 * Math.PI) / 180),
  contactDeg: 146,
};

export const HERO_GEAR_1_PATH = generateGearSvgPath(16, 76, 7.5, 8.5, 22);
export const HERO_GEAR_2_PATH = generateGearSvgPath(10, 47.5, 7.5, 8.5, 14);

let activeDecorCleanup = null;

export function destroySettingsDecor() {
  if (activeDecorCleanup) {
    activeDecorCleanup();
    activeDecorCleanup = null;
  }
}

export function startSettingsDecor(container, { gearsOnly = false } = {}) {
  destroySettingsDecor();
  if (!container) return;

  const gear1 = container.querySelector("#settings-gear-1");
  const gear2 = container.querySelector("#settings-gear-2");
  const marginCanvas = gearsOnly ? null : container.querySelector("#settings-margin-lilies");
  const stackEl = gearsOnly ? null : container.querySelector(".settings-stack");
  const ctx = marginCanvas ? marginCanvas.getContext("2d", { alpha: true }) : null;
  const reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  const gearSpeedDegPerSec = gearsOnly ? 7.5 : 13.0;

  function applyGearTransforms(elapsedSec = 0) {
    if (!gear1 || !gear2) return;
    const beta = HERO_GEAR_2_SPECS.contactDeg;
    const ratio = HERO_GEAR_1_SPECS.teeth / HERO_GEAR_2_SPECS.teeth;
    const a1 = beta + elapsedSec * gearSpeedDegPerSec;
    const a2 = (beta + 180 - 180 / HERO_GEAR_2_SPECS.teeth) - (a1 - beta) * ratio;
    gear1.setAttribute(
      "transform",
      `translate(${HERO_GEAR_1_SPECS.x.toFixed(2)} ${HERO_GEAR_1_SPECS.y.toFixed(2)}) rotate(${a1.toFixed(2)})`
    );
    gear2.setAttribute(
      "transform",
      `translate(${HERO_GEAR_2_SPECS.x.toFixed(2)} ${HERO_GEAR_2_SPECS.y.toFixed(2)}) rotate(${a2.toFixed(2)})`
    );
  }

  // Position interlocking gears immediately on frame 0 so they never flash at (0, 0)
  applyGearTransforms(0);

  let width = 0;
  let height = 0;
  let dpr = 1;
  let freeLeft = 0;
  let freeWidth = 0;

  // Single discreet sculptural lily STRICTLY in the exterior right margin (never overlapping cards)
  const singleLilySpec = {
    kind: "open",
    fixedRotation: -0.22,
    flipX: true,
    hueShift: -3,
    alpha: 0.92,
    swaySpeed: 0.28,
    swayAmp: 5.5,
    phase: 0.8,
    leaves: [
      [0.36, -1, 34, 0.56],
      [0.64, 1, 26, 0.50],
    ],
  };

  const initPal = getCurrentPalette();
  let targetPal = { ...initPal };
  let smoothHue = initPal.hue;
  let smoothSat = initPal.sat;
  let rafId = 0;
  let destroyed = false;
  const startTs = performance.now();

  function ensureRunning() {
    if (!destroyed && !rafId && !document.hidden && !reducedMotion) {
      rafId = requestAnimationFrame(frame);
    }
  }

  const drawStylizedLily = ctx ? createBotanicalLilyEngine(ctx, 18, ensureRunning) : null;

  function measureCanvas() {
    if (!marginCanvas) return;
    const rect = marginCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      width = 0;
      height = 0;
      freeWidth = 0;
      return;
    }
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    width = rect.width;
    height = rect.height;
    const cw = Math.round(width * dpr);
    const ch = Math.round(height * dpr);
    if (marginCanvas.width !== cw || marginCanvas.height !== ch) {
      marginCanvas.width = cw;
      marginCanvas.height = ch;
    }
    if (stackEl) {
      const sRect = stackEl.getBoundingClientRect();
      freeLeft = Math.max(0, sRect.right - rect.left + 26);
      freeWidth = Math.max(0, width - freeLeft);
    } else {
      freeLeft = width * 0.78;
      freeWidth = width - freeLeft;
    }
  }

  function frame(now) {
    if (destroyed) return;
    if (document.hidden) {
      rafId = 0;
      return;
    }

    const elapsedSec = (now - startTs) / 1000;

    // 1. Interlocking banner gears
    applyGearTransforms(elapsedSec);

    // 2. Single discreet organic lily STRICTLY in the exterior right margin (never inside cards)
    if (ctx && drawStylizedLily && width > 0 && height > 0) {
      smoothHue = lerpAngleDeg(smoothHue, targetPal.hue, 0.05);
      smoothSat += (targetPal.sat - smoothSat) * 0.05;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (freeWidth >= 82) {
        const h1 = Math.round(smoothHue);
        const s = Math.round(smoothSat);
        const headSize = Math.max(92, Math.min(148, freeWidth * 0.62));
        const headX = Math.max(
          freeLeft + headSize * 0.52,
          Math.min(width - headSize * 0.38, freeLeft + freeWidth * 0.54)
        );
        const headY = height * 0.66;
        const stemBaseX = width + 10;
        const stemBaseY = height * 0.94;
        const ctrlX = headX + (stemBaseX - headX) * 0.55;
        const ctrlY = headY + (stemBaseY - headY) * 0.24;

        drawStylizedLily.drawScene(
          [
            {
              stemBaseX,
              stemBaseY,
              ctrlX,
              ctrlY,
              headX,
              headY,
              headSize,
              elapsedSec,
              spec: singleLilySpec,
              hue: h1,
              sat: s,
              alphaScale: 1,
              baseHalfW: 2.0,
              leafScale: 0.82,
            },
          ],
          { dpr, layerAlpha: 0.56 }
        );
      }
    }

    rafId = requestAnimationFrame(frame);
  }

  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
    measureCanvas();
    ensureRunning();
  }) : null;
  if (marginCanvas) ro?.observe(marginCanvas);
  if (stackEl) ro?.observe(stackEl);

  const onVis = () => {
    if (!document.hidden) {
      measureCanvas();
      ensureRunning();
    }
  };
  document.addEventListener("visibilitychange", onVis);

  const unsubPal = gearsOnly
    ? () => {}
    : subscribePalette((pal) => {
        if (pal) targetPal = { ...pal };
      });

  if (!gearsOnly) {
    measureCanvas();
  }
  ensureRunning();

  activeDecorCleanup = () => {
    destroyed = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    ro?.disconnect();
    document.removeEventListener("visibilitychange", onVis);
    unsubPal();
    drawStylizedLily?.destroy?.();
    if (marginCanvas) {
      marginCanvas.width = 0;
      marginCanvas.height = 0;
    }
  };
}
