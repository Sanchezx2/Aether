/**
 * Lightweight Canvas 2D rainy windowpane controller for Classic Pomodoro
 * (PmodoroNuevaVersion.jpeg).
 * - Renders behind the transparently masked wooden blind slits of pomodoro-scene-fg.png.
 * - Spawns natural raindrops across the glass that cling momentarily, coalesce,
 *   and trickle slowly downward leaving cleared wet trails and lingering beads.
 * - Runs continuously whenever visible (running, paused, or stopped), respecting
 *   prefers-reduced-motion.
 * - Uses offscreen bgCache + dpr <= 1.25 for low GPU/CPU cost, with a clean static
 *   CSS fallback if the 2D context cannot be acquired.
 */
function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

export function createClassicPomodoroRain(canvas) {
  const bgWrap = canvas?.closest?.(".pom-classic-window-bg") || null;

  function makeFallbackController() {
    if (bgWrap) bgWrap.classList.add("is-rain-fallback");
    if (canvas) canvas.hidden = true;
    return {
      isFallback: true,
      setRunning() {},
      setEnabled() {},
      pause() {},
      resume() {},
      destroy() {},
    };
  }

  if (!canvas) {
    return makeFallbackController();
  }

  let ctx = null;
  try {
    ctx = canvas.getContext("2d", { alpha: false });
  } catch {
    ctx = null;
  }
  if (!ctx) {
    return makeFallbackController();
  }

  if (bgWrap) bgWrap.classList.remove("is-rain-fallback");
  canvas.hidden = false;

  let bgCache = null;
  let bgCacheCtx = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = 0;
  let destroyed = false;
  let paused = false;
  let enabled = true;
  let intensity = 1.0;
  let lastTs = 0;

  let drops = [];
  let trails = [];

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function makeDrop(seedPhase = false) {
    const heavy = Math.random() > 0.64;
    const baseR = heavy ? rand(2.8, 4.4) : rand(1.4, 2.7);
    const clingDur = heavy ? rand(0.4, 1.8) : rand(1.2, 4.0);
    return {
      x: rand(6, Math.max(20, width - 6)),
      y: seedPhase ? rand(0, height) : rand(0, height * 0.92),
      r: seedPhase ? baseR : rand(0.6, 1.2),
      targetR: baseR,
      vy: 0,
      maxVy: heavy ? rand(22, 48) : rand(11, 24),
      heavy,
      // lifecycle: "grow" -> "cling" -> "slide"
      phase: seedPhase ? (Math.random() < 0.35 ? "slide" : "cling") : "grow",
      timer: seedPhase ? rand(0.1, clingDur) : clingDur,
      wobblePhase: rand(0, Math.PI * 2),
      wobbleFreq: rand(1.1, 2.4),
      wobbleAmp: heavy ? rand(5, 11) : rand(2.5, 6),
      trailTimer: 0,
      pauseTimer: 0,
    };
  }

  function rebuildBackdropCache() {
    if (!bgCache) {
      bgCache = document.createElement("canvas");
    }
    bgCache.width = Math.round(width * dpr);
    bgCache.height = Math.round(height * dpr);
    try {
      bgCacheCtx = bgCache.getContext("2d", { alpha: false });
    } catch {
      bgCacheCtx = null;
    }
    if (!bgCacheCtx) return;

    bgCacheCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Overcast rainy glass gradient matched to PmodoroNuevaVersion.jpeg
    const sky = bgCacheCtx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0.0, "#33454f");
    sky.addColorStop(0.42, "#4e636f");
    sky.addColorStop(1.0, "#3e515c");
    bgCacheCtx.fillStyle = sky;
    bgCacheCtx.fillRect(0, 0, width, height);

    // Soft overcast center bokeh + subtle distant streetlamp warmth
    const centerLight = bgCacheCtx.createRadialGradient(
      width * 0.50,
      height * 0.32,
      width * 0.03,
      width * 0.50,
      height * 0.36,
      width * 0.58
    );
    centerLight.addColorStop(0.0, "rgba(218, 232, 240, 0.24)");
    centerLight.addColorStop(0.55, "rgba(156, 180, 192, 0.10)");
    centerLight.addColorStop(1.0, "rgba(18, 26, 32, 0.22)");
    bgCacheCtx.fillStyle = centerLight;
    bgCacheCtx.fillRect(0, 0, width, height);

    const lampL = bgCacheCtx.createRadialGradient(width * 0.24, height * 0.42, 4, width * 0.24, height * 0.42, width * 0.11);
    lampL.addColorStop(0.0, "rgba(244, 198, 122, 0.18)");
    lampL.addColorStop(1.0, "rgba(244, 198, 122, 0)");
    bgCacheCtx.fillStyle = lampL;
    bgCacheCtx.fillRect(0, 0, width, height);

    const lampR = bgCacheCtx.createRadialGradient(width * 0.78, height * 0.38, 4, width * 0.78, height * 0.38, width * 0.10);
    lampR.addColorStop(0.0, "rgba(240, 194, 120, 0.14)");
    lampR.addColorStop(1.0, "rgba(240, 194, 120, 0)");
    bgCacheCtx.fillStyle = lampR;
    bgCacheCtx.fillRect(0, 0, width, height);

    // Subtle frosted condensation film + fine static beads baked once per resize
    bgCacheCtx.fillStyle = "rgba(214, 228, 236, 0.08)";
    bgCacheCtx.fillRect(0, 0, width, height);

    const mistCount = Math.min(280, Math.max(120, Math.round((width * height) / 2000)));
    for (let i = 0; i < mistCount; i += 1) {
      const mx = Math.random() * width;
      const my = Math.random() * height;
      const mr = rand(0.6, 2.2);
      const ma = rand(0.09, 0.30);
      bgCacheCtx.fillStyle = `rgba(226, 240, 246, ${ma.toFixed(2)})`;
      bgCacheCtx.beginPath();
      bgCacheCtx.arc(mx, my, mr, 0, Math.PI * 2);
      bgCacheCtx.fill();
    }
  }

  function seedDrops() {
    drops = [];
    const count = Math.min(84, Math.max(58, Math.round(width / 15)));
    for (let i = 0; i < count; i += 1) {
      drops.push(makeDrop(true));
    }
    trails = [];
  }

  function resize() {
    if (destroyed) return;
    const rect = canvas.getBoundingClientRect();
    const nextW = Math.max(320, Math.round(rect.width || canvas.parentElement?.clientWidth || window.innerWidth * 0.76));
    const nextH = Math.max(140, Math.round(rect.height || canvas.parentElement?.clientHeight || window.innerHeight * 0.47));
    if (nextW === width && nextH === height) return;
    width = nextW;
    height = nextH;
    dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    rebuildBackdropCache();
    seedDrops();
    drawFrame(0);
  }

  function drawDrop(x, y, r, stretch = 1.2) {
    // Underside dark refraction rim
    ctx.fillStyle = "rgba(14, 22, 26, 0.42)";
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.28, r * 0.90, r * (stretch + 0.08), 0, 0, Math.PI * 2);
    ctx.fill();

    // Clear wet droplet body
    ctx.fillStyle = "rgba(206, 226, 236, 0.42)";
    ctx.beginPath();
    ctx.ellipse(x, y, r * 0.84, r * stretch, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(242, 250, 254, 0.52)";
    ctx.lineWidth = r > 3.0 ? 0.9 : 0.65;
    ctx.stroke();

    // Specular highlight glint
    ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
    ctx.beginPath();
    ctx.arc(x - r * 0.27, y - r * 0.30, Math.max(0.65, r * 0.30), 0, Math.PI * 2);
    ctx.fill();
  }

  function drawFrame(dt) {
    if (destroyed || width <= 0 || height <= 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (bgCache && bgCacheCtx) {
      ctx.drawImage(bgCache, 0, 0, width, height);
    } else {
      ctx.fillStyle = "#3f515b";
      ctx.fillRect(0, 0, width, height);
    }

    const animate = enabled && !paused && !prefersReducedMotion();

    if (animate && dt > 0) {
      for (let i = trails.length - 1; i >= 0; i -= 1) {
        trails[i].life -= dt * trails[i].decay;
        if (trails[i].life <= 0) {
          trails.splice(i, 1);
        }
      }
    }

    // Faint cleared wet trails & residual micro-beads behind descending drops
    for (let i = 0; i < trails.length; i += 1) {
      const tr = trails[i];
      if (tr.bead) {
        ctx.fillStyle = `rgba(226, 240, 248, ${(tr.life * 0.42).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = `rgba(176, 204, 218, ${(tr.life * 0.22).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(tr.x, tr.y, tr.r * 0.56, tr.r * 2.0, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    for (let i = 0; i < drops.length; i += 1) {
      const d = drops[i];
      if (animate && dt > 0) {
        if (d.phase === "grow") {
          d.r += (d.targetR - d.r) * Math.min(1, dt * 6.5);
          if (Math.abs(d.targetR - d.r) < 0.08) {
            d.r = d.targetR;
            d.phase = "cling";
          }
        } else if (d.phase === "cling") {
          d.timer -= dt;
          // Slight natural swelling while clinging
          d.r = Math.min(d.targetR * 1.18, d.r + dt * 0.04);
          if (d.timer <= 0) {
            d.phase = "slide";
            d.vy = d.maxVy * rand(0.42, 0.78);
          }
        } else {
          // sliding downward with occasional stick-slip pause and wet rivulet trail
          if (d.pauseTimer > 0) {
            d.pauseTimer -= dt;
          } else {
            const prevY = d.y;
            d.wobblePhase += dt * d.wobbleFreq;
            d.y += d.vy * intensity * dt;
            d.x += Math.sin(d.wobblePhase) * d.wobbleAmp * dt;
            d.trailTimer += dt;
            const interval = d.heavy ? 0.05 : 0.08;
            if (d.trailTimer >= interval && d.y - prevY > 0.35) {
              d.trailTimer = 0;
              trails.push({
                x: d.x,
                y: d.y - d.r * 0.85,
                r: Math.max(1.0, d.r * 0.55),
                life: 1.0,
                decay: d.heavy ? 0.14 : 0.22,
                bead: false,
              });
              if (Math.random() < 0.28) {
                trails.push({
                  x: d.x + rand(-1.2, 1.2),
                  y: d.y - d.r * 1.05,
                  r: rand(0.8, 1.5),
                  life: 1.0,
                  decay: 0.09,
                  bead: true,
                });
              }
              if (trails.length > 260) trails.splice(0, trails.length - 260);
            }
            if (Math.random() < 0.004) {
              d.pauseTimer = rand(0.10, 0.36);
            } else if (Math.random() < 0.01) {
              d.vy = Math.min(d.maxVy, d.vy + rand(4, 12));
            }
          }

          if (d.y > height + 14) {
            drops[i] = makeDrop(false);
          }
        }
      }

      const stretch = d.phase === "slide" ? (d.heavy ? 1.44 : 1.26) : 1.08;
      drawDrop(d.x, d.y, d.r, stretch);
    }
  }

  function loop(ts) {
    rafId = 0;
    if (destroyed || paused || !enabled || prefersReducedMotion()) {
      return;
    }
    const dt = lastTs > 0 ? Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000)) : 0.016;
    lastTs = ts;
    drawFrame(dt);
    rafId = requestAnimationFrame(loop);
  }

  function syncLoop() {
    if (destroyed) return;
    if (enabled && !paused && !prefersReducedMotion()) {
      if (!rafId) {
        lastTs = 0;
        rafId = requestAnimationFrame(loop);
      }
    } else {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      drawFrame(0);
    }
  }

  let ro = null;
  if (typeof ResizeObserver === "function") {
    ro = new ResizeObserver(() => resize());
    ro.observe(canvas);
  }
  window.addEventListener("resize", resize);
  resize();
  syncLoop();

  return {
    isFallback: false,
    setRunning(nextRunning) {
      intensity = nextRunning ? 1.12 : 0.96;
      syncLoop();
    },
    setEnabled() {
      enabled = true;
      syncLoop();
    },
    pause() {
      paused = true;
      syncLoop();
    },
    resume() {
      paused = false;
      resize();
      syncLoop();
    },
    destroy() {
      destroyed = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      ro?.disconnect();
      window.removeEventListener("resize", resize);
      bgCache = null;
      bgCacheCtx = null;
    },
  };
}
