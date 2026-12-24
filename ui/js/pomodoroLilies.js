import { getCurrentPalette, subscribePalette } from "./theme.js";

export function lerpAngleDeg(from, to, factor) {
  const diff = ((to - from + 540) % 360) - 180;
  return (from + diff * factor + 360) % 360;
}

function evalQuadBezier(x0, y0, cx, cy, x1, y1, t) {
  const mt = 1 - t;
  const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
  const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
  const tx = 2 * mt * (cx - x0) + 2 * t * (x1 - cx);
  const ty = 2 * mt * (cy - y0) + 2 * t * (y1 - cy);
  return { x, y, angle: Math.atan2(ty, tx) };
}

const SPRITE_DEFS = {
  open: { src: "/assets/flowers/lily-open.png", anchorX: 0.48, anchorY: 0.57, calyxMode: "none" },
  bud: { src: "/assets/flowers/lily-bud.png", anchorX: 0.50, anchorY: 0.94, calyxMode: "cup" },
  half: { src: "/assets/flowers/lily-half.png", anchorX: 0.42, anchorY: 0.93, calyxMode: "subtle" },
};

let spriteRegistry = null;

function ensureSpritesLoaded(onAnyLoad) {
  if (!spriteRegistry) {
    spriteRegistry = {};
    for (const [kind, def] of Object.entries(SPRITE_DEFS)) {
      const img = new Image();
      img.decoding = "async";
      const entry = {
        ...def,
        img,
        ready: false,
        listeners: new Set(),
      };
      img.onload = () => {
        entry.ready = img.naturalWidth > 0 && img.naturalHeight > 0;
        for (const cb of entry.listeners) {
          try {
            cb();
          } catch {
            // Ignore listener errors
          }
        }
        entry.listeners.clear();
      };
      img.onerror = () => {
        entry.ready = false;
        entry.listeners.clear();
      };
      img.src = def.src;
      spriteRegistry[kind] = entry;
    }
  }

  if (typeof onAnyLoad === "function") {
    for (const entry of Object.values(spriteRegistry)) {
      if (!entry.ready && !entry.img.complete) {
        entry.listeners.add(onAnyLoad);
      }
    }
  }
  return spriteRegistry;
}

/**
 * Hybrid botanical lily renderer:
 * - Crisp painterly illustrated flower heads tinted smoothly to active song/theme hue via cached offscreen canvases
 * - Natural green quadratic Bezier tapered stems, slender curved leaves, and calyxes
 * - Gentle, slow, staggered wind sway with zero morphing or dismantling
 */
export function createBotanicalLilyEngine(ctx, maxCache = 24, onSpriteReady = null) {
  const sprites = ensureSpritesLoaded(onSpriteReady);
  const tintedCache = new Map();
  const stemBundleCache = new Map();
  let layerCanvas = document.createElement("canvas");
  let layerCtx = layerCanvas.getContext("2d", { alpha: true });

  function getStemBundle(hue, sat) {
    const hQ = ((Math.round(hue / 4) * 4) % 360 + 360) % 360;
    const sQ = Math.max(14, Math.min(92, Math.round(sat / 6) * 6));
    const stemHue = Math.round((124 * 0.85 + hQ * 0.15) % 360);
    const key = `${hQ}:${sQ}:${stemHue}`;
    let b = stemBundleCache.get(key);
    if (b) return b;
    if (stemBundleCache.size >= maxCache) {
      stemBundleCache.clear();
    }

    const auraGrad = ctx.createRadialGradient(0, 0, 0.04, 0, 0, 1);
    auraGrad.addColorStop(0.0, `hsla(${hQ}, ${sQ}%, 70%, 0.22)`);
    auraGrad.addColorStop(0.55, `hsla(${hQ}, ${Math.max(18, sQ - 8)}%, 54%, 0.08)`);
    auraGrad.addColorStop(1.0, "rgba(12, 13, 22, 0)");

    b = {
      auraGrad,
      stemFill: `hsla(${stemHue}, 36%, 36%, 0.86)`,
      stemEdge: `hsla(${stemHue}, 44%, 58%, 0.42)`,
      leafFill: `hsla(${stemHue}, 38%, 40%, 0.72)`,
      leafStroke: `hsla(${stemHue}, 48%, 62%, 0.44)`,
      calyxFill: `hsla(${stemHue}, 42%, 33%, 0.92)`,
      calyxEdge: `hsla(${stemHue}, 46%, 56%, 0.46)`,
    };
    stemBundleCache.set(key, b);
    return b;
  }

  function getTintedSprite(kind, hue, sat) {
    const entry = sprites[kind];
    if (!entry || !entry.ready) return null;

    const hQ = ((Math.round(hue / 4) * 4) % 360 + 360) % 360;
    const sQ = Math.max(12, Math.min(96, Math.round(sat / 8) * 8));
    const cacheKey = `${kind}:${hQ}:${sQ}`;
    const cached = tintedCache.get(cacheKey);
    if (cached) return { ...entry, canvas: cached };

    if (tintedCache.size >= maxCache * 3) {
      tintedCache.clear();
    }

    const cw = entry.img.naturalWidth;
    const ch = entry.img.naturalHeight;
    const off = document.createElement("canvas");
    off.width = cw;
    off.height = ch;
    const octx = off.getContext("2d");
    if (octx) {
      const hueDelta = ((hQ - 266 + 540) % 360) - 180;
      const satPct = Math.max(22, Math.min(135, Math.round((sQ / 74) * 100)));
      octx.filter = `hue-rotate(${hueDelta}deg) saturate(${satPct}%)`;
      octx.drawImage(entry.img, 0, 0, cw, ch);
      octx.filter = "none";
    }

    tintedCache.set(cacheKey, off);
    return { ...entry, canvas: off };
  }

  function drawBotanicalStem(targetCtx, x0, y0, cx, cy, x1, y1, alpha, bundle, baseHalfW, leaves = [], leafScale = 1.0) {
    if (alpha <= 0.01) {
      return evalQuadBezier(x0, y0, cx, cy, x1, y1, 1);
    }

    const steps = 16;
    const leftPts = [];
    const rightPts = [];
    let tip = { x: x1, y: y1, angle: -Math.PI / 2 };

    for (let i = 0; i <= steps; i += 1) {
      const frac = i / steps;
      const p = evalQuadBezier(x0, y0, cx, cy, x1, y1, frac);
      if (i === steps) tip = p;

      const halfW = baseHalfW * (1 - 0.64 * frac);
      const nx = -Math.sin(p.angle);
      const ny = Math.cos(p.angle);
      leftPts.push({ x: p.x + nx * halfW, y: p.y + ny * halfW });
      rightPts.push({ x: p.x - nx * halfW, y: p.y - ny * halfW });
    }

    targetCtx.save();
    targetCtx.globalAlpha = Math.max(0, Math.min(1, alpha * 0.94));

    targetCtx.beginPath();
    targetCtx.moveTo(leftPts[0].x, leftPts[0].y);
    for (let i = 1; i < leftPts.length; i += 1) targetCtx.lineTo(leftPts[i].x, leftPts[i].y);
    for (let i = rightPts.length - 1; i >= 0; i -= 1) targetCtx.lineTo(rightPts[i].x, rightPts[i].y);
    targetCtx.closePath();

    targetCtx.fillStyle = bundle.stemFill;
    targetCtx.fill();
    targetCtx.strokeStyle = bundle.stemEdge;
    targetCtx.lineWidth = 0.75;
    targetCtx.stroke();

    for (const [tLeaf, side, rawLen, angleOff = 0.56] of leaves) {
      const lp = evalQuadBezier(x0, y0, cx, cy, x1, y1, tLeaf);
      const len = rawLen * leafScale;
      const wid = len * 0.21;

      targetCtx.save();
      targetCtx.translate(lp.x, lp.y);
      targetCtx.rotate(lp.angle + side * angleOff);

      targetCtx.beginPath();
      targetCtx.moveTo(0, 0);
      targetCtx.quadraticCurveTo(len * 0.44, -wid, len, 0);
      targetCtx.quadraticCurveTo(len * 0.44, wid * 0.66, 0, 0);
      targetCtx.closePath();
      targetCtx.fillStyle = bundle.leafFill;
      targetCtx.fill();
      targetCtx.strokeStyle = bundle.leafStroke;
      targetCtx.lineWidth = 0.7;
      targetCtx.stroke();

      // Subtle central leaf rib
      targetCtx.beginPath();
      targetCtx.moveTo(2, 0);
      targetCtx.quadraticCurveTo(len * 0.44, -wid * 0.14, len * 0.86, 0);
      targetCtx.strokeStyle = bundle.stemEdge;
      targetCtx.lineWidth = 0.55;
      targetCtx.stroke();

      targetCtx.restore();
    }

    targetCtx.restore();
    return tip;
  }

  function drawCalyxCup(targetCtx, x, y, angle, scale, alpha, bundle, subtle) {
    targetCtx.save();
    targetCtx.translate(x, y);
    targetCtx.rotate(angle);
    targetCtx.globalAlpha = Math.max(0, Math.min(1, alpha * (subtle ? 0.84 : 0.94)));

    const w = (subtle ? 5.6 : 7.0) * scale;
    const h = (subtle ? 9.5 : 13.5) * scale;

    targetCtx.beginPath();
    targetCtx.moveTo(-w * 0.44, 4.5 * scale);
    targetCtx.quadraticCurveTo(-w * 1.25, -h * 0.36, -w * 0.82, -h * 0.86);
    targetCtx.quadraticCurveTo(-w * 0.24, -h * 0.48, 0, -h * 0.92);
    targetCtx.quadraticCurveTo(w * 0.24, -h * 0.48, w * 0.82, -h * 0.86);
    targetCtx.quadraticCurveTo(w * 1.25, -h * 0.36, w * 0.44, 4.5 * scale);
    targetCtx.closePath();

    targetCtx.fillStyle = bundle.calyxFill;
    targetCtx.fill();
    targetCtx.strokeStyle = bundle.calyxEdge;
    targetCtx.lineWidth = 0.7;
    targetCtx.stroke();
    targetCtx.restore();
  }

  function prepareItemGeometry(item) {
    const {
      stemBaseX,
      stemBaseY,
      ctrlX,
      ctrlY,
      headX,
      headY,
      headSize,
      elapsedSec,
      spec,
      hue,
      sat,
      alphaScale = 1,
      baseHalfW = 2.6,
      leafScale = 1.0,
    } = item;

    const alpha = Math.max(0, Math.min(1, (spec.alpha ?? 0.92) * alphaScale));
    if (alpha <= 0.015) return null;

    const bundle = getStemBundle(hue + (spec.hueShift || 0), sat);
    const speed = spec.swaySpeed || 0.34;
    const amp = spec.swayAmp || 7.5;
    const phase = spec.phase || 0;
    const sway =
      Math.sin(elapsedSec * speed + phase) * amp +
      Math.sin(elapsedSec * speed * 0.47 + phase * 1.9) * (amp * 0.42);
    const swayAngle = (sway / Math.max(80, headSize)) * (spec.rotSwayFactor ?? 0.24);
    const breathe = 1 + 0.014 * Math.sin(elapsedSec * 0.44 + phase * 1.3);

    const curCtrlX = ctrlX + sway * 0.52;
    const curHeadX = headX + sway;
    const curHeadY = headY + Math.abs(sway) * 0.12;
    const tip = evalQuadBezier(stemBaseX, stemBaseY, curCtrlX, ctrlY, curHeadX, curHeadY, 1);

    const tinted = getTintedSprite(spec.kind || "open", hue + (spec.hueShift || 0), sat);
    const drawH = headSize * breathe;
    const drawW = tinted ? drawH * (tinted.canvas.width / tinted.canvas.height) : headSize;
    const headRotation =
      spec.fixedRotation != null
        ? spec.fixedRotation + swayAngle
        : tip.angle + Math.PI / 2 + (spec.headAngle || 0) + swayAngle;

    return {
      stemBaseX,
      stemBaseY,
      curCtrlX,
      ctrlY,
      curHeadX,
      curHeadY,
      tip,
      headRotation,
      drawW,
      drawH,
      alpha,
      bundle,
      tinted,
      spec,
      baseHalfW,
      leafScale,
    };
  }

  function drawPreparedItemAuras(preparedList, layerAlpha = 1) {
    for (const p of preparedList) {
      if (!p.tinted) continue;
      if (p.spec.kind !== "open" && p.spec.kind !== "half") continue;
      const auraR = Math.max(p.drawW, p.drawH) * 0.56;
      ctx.save();
      ctx.translate(p.tip.x, p.tip.y);
      ctx.scale(auraR, auraR);
      ctx.globalAlpha = p.alpha * layerAlpha * (p.spec.kind === "open" ? 0.55 : 0.40);
      ctx.fillStyle = p.bundle.auraGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawPreparedPassStemsAndHeads(targetCtx, preparedList, itemAlphaOverride = null) {
    // Pass 1: all stems, leaves, and base calyxes strictly underneath
    for (const p of preparedList) {
      const a = itemAlphaOverride ?? p.alpha;
      drawBotanicalStem(
        targetCtx,
        p.stemBaseX,
        p.stemBaseY,
        p.curCtrlX,
        p.ctrlY,
        p.curHeadX,
        p.curHeadY,
        a,
        p.bundle,
        p.baseHalfW,
        p.spec.leaves || [],
        p.leafScale
      );
      if (p.tinted && p.tinted.calyxMode !== "none") {
        const calyxScale = Math.max(0.75, p.drawH / 120);
        drawCalyxCup(
          targetCtx,
          p.tip.x,
          p.tip.y,
          p.headRotation,
          calyxScale,
          a,
          p.bundle,
          p.tinted.calyxMode === "subtle"
        );
      }
    }

    // Pass 2: all opaque flower & bud sprites strictly on top (zero stem bleed-through)
    for (const p of preparedList) {
      if (!p.tinted) continue;
      const a = itemAlphaOverride ?? p.alpha;
      const flip = p.spec.flipX ? -1 : 1;
      targetCtx.save();
      targetCtx.translate(p.tip.x, p.tip.y);
      targetCtx.rotate(p.headRotation);
      targetCtx.globalAlpha = a;
      if (flip < 0) targetCtx.scale(-1, 1);
      targetCtx.drawImage(
        p.tinted.canvas,
        -p.drawW * p.tinted.anchorX,
        -p.drawH * p.tinted.anchorY,
        p.drawW,
        p.drawH
      );
      targetCtx.restore();
    }
  }

  function drawBotanicalScene(items, { dpr = 1, layerAlpha = 1 } = {}) {
    const prepared = [];
    for (const item of Array.isArray(items) ? items : []) {
      const p = prepareItemGeometry(item);
      if (p) prepared.push(p);
    }
    if (prepared.length === 0) return;

    drawPreparedItemAuras(prepared, layerAlpha);

    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    if (layerCtx && cw > 0 && ch > 0) {
      if (layerCanvas.width !== cw || layerCanvas.height !== ch) {
        layerCanvas.width = cw;
        layerCanvas.height = ch;
      }
      layerCtx.setTransform(1, 0, 0, 1, 0, 0);
      layerCtx.clearRect(0, 0, cw, ch);
      layerCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      drawPreparedPassStemsAndHeads(layerCtx, prepared, 1.0);

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = Math.max(0, Math.min(1, layerAlpha));
      ctx.drawImage(layerCanvas, 0, 0);
      ctx.restore();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return;
    }

    drawPreparedPassStemsAndHeads(ctx, prepared, null);
  }

  function drawStylizedLily(item) {
    const p = prepareItemGeometry(item);
    if (!p) return;
    drawPreparedItemAuras([p], 1);
    drawPreparedPassStemsAndHeads(ctx, [p], null);
  }

  drawStylizedLily.drawScene = drawBotanicalScene;
  drawStylizedLily.destroy = () => {
    if (layerCanvas) {
      layerCanvas.width = 0;
      layerCanvas.height = 0;
    }
  };
  return drawStylizedLily;
}

/**
 * Full-page serene botanical lily backdrop for Pomodoro.
 * Exact 5-flower composition inspired by imagenDeEjemplo.jpg with wide open center space
 * and gentle wind-sway animation extending softly blurred behind the frosted glass player bar.
 */
export function createPomodoroLilies(canvas) {
  if (!canvas) {
    return { pause() {}, resume() {}, destroy() {} };
  }
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) {
    return { pause() {}, resume() {}, destroy() {} };
  }

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = 0;
  let destroyed = false;
  let paused = false;
  const startTs = performance.now();

  const initPal = getCurrentPalette();
  let targetPal = { ...initPal };
  let smoothHue = initPal.hue;
  let smoothHue2 = initPal.hue2;
  let smoothSat = initPal.sat;
  let needsRedraw = true;

  const drawStylizedLily = createBotanicalLilyEngine(ctx, 24, () => {
    needsRedraw = true;
    ensureRunning();
  });

  const specs = [
    // 1. Top-left open 5-petal lily curving gracefully in from left margin
    {
      kind: "open",
      baseX: -0.02,
      baseY: 0.49,
      ctrlX: 0.06,
      ctrlY: 0.35,
      headX: 0.145,
      headY: 0.255,
      sizeRatio: 0.26,
      minPx: 138,
      maxPx: 215,
      fixedRotation: 0.28,
      hueShift: -4,
      useSecondary: false,
      alpha: 0.94,
      swaySpeed: 0.32,
      swayAmp: 6.5,
      phase: 0.0,
      leaves: [
        [0.34, 1, 38, 0.56],
        [0.64, -1, 30, 0.50],
      ],
    },
    // 2. Mid-lower-left elongated upright closed bud rising behind left edge
    {
      kind: "bud",
      baseX: 0.035,
      baseY: 1.05,
      ctrlX: 0.072,
      ctrlY: 0.84,
      headX: 0.105,
      headY: 0.645,
      sizeRatio: 0.155,
      minPx: 86,
      maxPx: 130,
      headAngle: 0.02,
      hueShift: 4,
      useSecondary: true,
      alpha: 0.92,
      swaySpeed: 0.36,
      swayAmp: 5.5,
      phase: 1.5,
      leaves: [
        [0.30, -1, 36, 0.52],
        [0.54, 1, 32, 0.48],
      ],
    },
    // 3. Bottom-left semi-open lily peeking softly blurred behind frosted bottom player bar
    {
      kind: "half",
      baseX: 0.14,
      baseY: 1.08,
      ctrlX: 0.175,
      ctrlY: 0.98,
      headX: 0.215,
      headY: 0.885,
      sizeRatio: 0.19,
      minPx: 105,
      maxPx: 158,
      headAngle: 0.06,
      hueShift: 2,
      useSecondary: false,
      alpha: 0.90,
      swaySpeed: 0.38,
      swayAmp: 4.8,
      phase: 2.9,
      leaves: [[0.38, 1, 28, 0.54]],
    },
    // 4. Top-right tilted elongated closed bud entering gently from upper-right edge
    {
      kind: "bud",
      baseX: 1.03,
      baseY: 0.34,
      ctrlX: 0.935,
      ctrlY: 0.27,
      headX: 0.86,
      headY: 0.23,
      sizeRatio: 0.145,
      minPx: 82,
      maxPx: 122,
      headAngle: -0.04,
      hueShift: 6,
      useSecondary: true,
      alpha: 0.90,
      swaySpeed: 0.34,
      swayAmp: 5.2,
      phase: 4.1,
      leaves: [
        [0.36, -1, 34, 0.52],
        [0.62, 1, 26, 0.48],
      ],
    },
    // 5. Bottom-right large open 5-petal lily with leafy stem extending behind frosted bottom bar
    {
      kind: "open",
      baseX: 0.915,
      baseY: 1.08,
      ctrlX: 0.875,
      ctrlY: 0.91,
      headX: 0.835,
      headY: 0.77,
      sizeRatio: 0.27,
      minPx: 145,
      maxPx: 224,
      fixedRotation: -0.24,
      flipX: true,
      hueShift: -5,
      useSecondary: false,
      alpha: 0.95,
      swaySpeed: 0.29,
      swayAmp: 7.0,
      phase: 5.2,
      leaves: [
        [0.24, -1, 44, 0.58],
        [0.44, 1, 38, 0.54],
        [0.66, -1, 30, 0.48],
      ],
    },
  ];

  const motes = Array.from({ length: 12 }, (_, idx) => ({
    xPhase: idx * 1.15 + 0.3,
    yPhase: idx * 0.82 + 1.4,
    speed: 0.12 + (idx % 4) * 0.04,
    baseX: 0.08 + ((idx * 37) % 84) * 0.01,
    baseY: 0.14 + ((idx * 43) % 78) * 0.01,
    size: 1.1 + (idx % 3) * 0.55,
  }));

  let activeComet = null;
  let nextCometAt = 10 + Math.random() * 14;

  function spawnComet(elapsedSec) {
    if (width <= 0 || height <= 0) return null;
    const fromLeft = Math.random() < 0.5;
    const mode = Math.random();
    let angleDeg;
    let yRatio;
    if (mode < 0.36) {
      angleDeg = -5 + Math.random() * 10;
      yRatio = 0.12 + Math.random() * 0.28;
    } else if (mode < 0.72) {
      angleDeg = 13 + Math.random() * 14;
      yRatio = 0.06 + Math.random() * 0.22;
    } else {
      angleDeg = Math.random() < 0.5 ? 6 + Math.random() * 8 : -11 + Math.random() * 6;
      yRatio = 0.16 + Math.random() * 0.28;
    }

    const rad = fromLeft ? (angleDeg * Math.PI) / 180 : Math.PI - (angleDeg * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const travel = width * (0.48 + Math.random() * 0.28);
    const dur = 3.6 + Math.random() * 2.2;
    const x0 = fromLeft ? width * (0.04 + Math.random() * 0.22) : width * (0.74 + Math.random() * 0.22);
    const y0 = height * yRatio;
    const minDim = Math.min(width, height);

    return {
      startSec: elapsedSec,
      dur,
      x0,
      y0,
      dx: ux * travel,
      dy: uy * travel,
      ux,
      uy,
      tailLen: Math.max(92, Math.min(180, minDim * (0.16 + Math.random() * 0.08))),
      peakAlpha: 0.38 + Math.random() * 0.14,
      headR: 1.45 + Math.random() * 0.45,
    };
  }

  function drawComet(elapsedSec) {
    if (!activeComet) {
      if (elapsedSec >= nextCometAt) {
        activeComet = spawnComet(elapsedSec);
      }
      if (!activeComet) return;
    }

    const u = (elapsedSec - activeComet.startSec) / activeComet.dur;
    if (u >= 1) {
      activeComet = null;
      nextCometAt = elapsedSec + 22 + Math.random() * 28;
      return;
    }

    let env = 1;
    if (u < 0.22) {
      env = Math.sin((u / 0.22) * (Math.PI / 2));
    } else if (u > 0.68) {
      env = Math.cos(((u - 0.68) / 0.32) * (Math.PI / 2));
    }
    const alpha = Math.max(0, env * activeComet.peakAlpha);
    if (alpha <= 0.005) return;

    const easePos = u - 0.025 * Math.sin(u * Math.PI * 2);
    const hx = activeComet.x0 + activeComet.dx * easePos;
    const hy = activeComet.y0 + activeComet.dy * easePos;
    const tailCur = activeComet.tailLen * (0.45 + 0.55 * env);
    const tx = hx - activeComet.ux * tailCur;
    const ty = hy - activeComet.uy * tailCur;

    ctx.save();

    const hazeGrad = ctx.createLinearGradient(hx, hy, tx, ty);
    hazeGrad.addColorStop(0.0, `rgba(245, 248, 255, ${(0.22 * alpha).toFixed(3)})`);
    hazeGrad.addColorStop(0.45, `rgba(240, 245, 255, ${(0.08 * alpha).toFixed(3)})`);
    hazeGrad.addColorStop(1.0, "rgba(240, 245, 255, 0)");
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(tx, ty);
    ctx.strokeStyle = hazeGrad;
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.stroke();

    const coreGrad = ctx.createLinearGradient(hx, hy, tx, ty);
    coreGrad.addColorStop(0.0, `rgba(255, 255, 255, ${(0.78 * alpha).toFixed(3)})`);
    coreGrad.addColorStop(0.22, `rgba(255, 255, 255, ${(0.30 * alpha).toFixed(3)})`);
    coreGrad.addColorStop(0.58, `rgba(255, 255, 255, ${(0.08 * alpha).toFixed(3)})`);
    coreGrad.addColorStop(1.0, "rgba(255, 255, 255, 0)");
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(tx, ty);
    ctx.strokeStyle = coreGrad;
    ctx.lineWidth = 1.15;
    ctx.lineCap = "round";
    ctx.stroke();

    const haloR = activeComet.headR * 5.2;
    const haloGrad = ctx.createRadialGradient(hx, hy, 0, hx, hy, haloR);
    haloGrad.addColorStop(0.0, `rgba(255, 255, 255, ${(0.38 * alpha).toFixed(3)})`);
    haloGrad.addColorStop(0.45, `rgba(245, 248, 255, ${(0.12 * alpha).toFixed(3)})`);
    haloGrad.addColorStop(1.0, "rgba(245, 248, 255, 0)");
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(hx, hy, haloR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = `rgba(255, 255, 255, ${(0.92 * alpha).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(hx, hy, activeComet.headR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      width = 0;
      height = 0;
      return;
    }
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    width = rect.width;
    height = rect.height;
    const cw = Math.round(width * dpr);
    const ch = Math.round(height * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    needsRedraw = true;
  }

  function frame(now) {
    if (destroyed || paused) {
      rafId = 0;
      return;
    }
    if (document.hidden || width <= 0 || height <= 0) {
      rafId = 0;
      return;
    }

    smoothHue = lerpAngleDeg(smoothHue, targetPal.hue, 0.05);
    smoothHue2 = lerpAngleDeg(smoothHue2, targetPal.hue2, 0.05);
    smoothSat += (targetPal.sat - smoothSat) * 0.05;

    const elapsedSec = (now - startTs) / 1000;
    const minDim = Math.min(width, height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const h1 = Math.round(smoothHue);
    const h2 = Math.round(smoothHue2);
    const s = Math.round(smoothSat);

    drawComet(elapsedSec);

    const frameItems = specs.map((spec) => ({
      stemBaseX: width * spec.baseX,
      stemBaseY: height * spec.baseY,
      ctrlX: width * spec.ctrlX,
      ctrlY: height * spec.ctrlY,
      headX: width * spec.headX,
      headY: height * spec.headY,
      headSize: Math.max(spec.minPx, Math.min(spec.maxPx, minDim * spec.sizeRatio)),
      elapsedSec,
      spec,
      hue: spec.useSecondary ? h2 : h1,
      sat: s,
      alphaScale: 1,
      baseHalfW: 2.8,
      leafScale: 1.0,
    }));
    drawStylizedLily.drawScene(frameItems, { dpr, layerAlpha: 0.94 });

    for (const m of motes) {
      const mx = width * m.baseX + Math.sin(elapsedSec * m.speed + m.xPhase) * 14;
      const my = height * m.baseY + Math.cos(elapsedSec * m.speed * 0.85 + m.yPhase) * 10;
      const pulse = 0.14 + 0.28 * (0.5 + 0.5 * Math.sin(elapsedSec * 0.78 + m.xPhase));
      ctx.beginPath();
      ctx.arc(mx, my, m.size, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${h1}, ${s}%, 84%, ${pulse.toFixed(3)})`;
      ctx.fill();
    }

    needsRedraw = false;
    rafId = requestAnimationFrame(frame);
  }

  function ensureRunning() {
    if (!destroyed && !paused && !rafId && !document.hidden && width > 0 && height > 0) {
      rafId = requestAnimationFrame(frame);
    }
  }

  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
    resize();
    ensureRunning();
  }) : null;
  ro?.observe(canvas);
  const onVis = () => {
    if (!document.hidden) {
      resize();
      ensureRunning();
    }
  };
  document.addEventListener("visibilitychange", onVis);

  const unsubPal = subscribePalette((pal) => {
    if (pal) targetPal = { ...pal };
  });

  resize();
  ensureRunning();

  return {
    pause() {
      paused = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    resume() {
      if (destroyed) return;
      paused = false;
      resize();
      if (!document.hidden && width > 0 && height > 0) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        frame(performance.now());
      } else {
        ensureRunning();
      }
    },
    destroy() {
      destroyed = true;
      paused = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      ro?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      unsubPal();
      drawStylizedLily.destroy?.();
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}
