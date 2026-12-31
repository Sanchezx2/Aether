import { bridge } from "../bridge.js";
import { getPulseSnapshot } from "../sessionPulse.js";
import {
  bindRemoteImages,
  buildThumbUrl,
  clearSearchHistory,
  extractPrimaryArtist,
  extractReleaseArtistName,
  formatReleaseTrackCount,
  formatReleaseTypeLabel,
  formatTime,
  getCurrentTrack,
  isAllowedUmbraCatalogItem,
  isClassicShelfTheme,
  isOfficialArtistReleaseItem,
  isRealArtistName,
  isTrackFavorite,
  usesEditorialViews,
  normalizeTrackCoreTitle,
  state,
} from "../state.js";

let activeExploreResizeObserver = null;
const aetherExploreExpanded = { moods: false, genres: false };
let umbraExploreSubView = null; // null | "featured-releases" | "weekly-releases" | "albums" | "essentials" | "all-filters"
let umbraSubViewFilter = "all";
let activeUmbraScrollCleanup = null;
let umbraLoadGeneration = 0;
const umbraWaveCache = new Map();
let activeSearchAddPortal = null;
let activeSearchAddTrigger = null;
let activeSearchAddCleanup = null;

function isAetherSearchTheme() {
  return state.theme !== "classic-shelf" && state.theme !== "umbra";
}

function closeSearchAddPortal() {
  if (typeof activeSearchAddCleanup === "function") {
    activeSearchAddCleanup();
    activeSearchAddCleanup = null;
  }
  if (activeSearchAddPortal) {
    activeSearchAddPortal.remove();
    activeSearchAddPortal = null;
  }
  if (activeSearchAddTrigger) {
    activeSearchAddTrigger.setAttribute("aria-expanded", "false");
    activeSearchAddTrigger = null;
  }
}

function openSearchAddPortal(triggerBtn, track, actions) {
  const sameTrigger = Boolean(activeSearchAddPortal && activeSearchAddTrigger === triggerBtn);
  closeSearchAddPortal();
  if (sameTrigger) return;

  const portal = document.createElement("div");
  portal.id = "search-row-add-portal";
  portal.className = "umbra-row-add-portal";
  portal.setAttribute("role", "menu");
  portal.innerHTML = `
    <button class="umbra-row-add-item" type="button" data-row-add-action="enqueue" role="menuitem">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 6h16" />
        <path d="M4 12h10" />
        <path d="M4 18h10" />
        <path d="M19 13v6" />
        <path d="M16 16h6" />
      </svg>
      <span>Añadir a la cola</span>
    </button>
    <button class="umbra-row-add-item" type="button" data-row-add-action="playlist" role="menuitem">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 5v14" />
        <path d="M5 12h14" />
      </svg>
      <span>Añadir a playlist</span>
    </button>
  `;

  document.body.appendChild(portal);
  activeSearchAddPortal = portal;
  activeSearchAddTrigger = triggerBtn;
  triggerBtn.setAttribute("aria-expanded", "true");

  const rect = triggerBtn.getBoundingClientRect();
  const menuRect = portal.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom;
  const top = spaceBelow >= menuRect.height + 16
    ? rect.bottom + 6
    : Math.max(12, rect.top - menuRect.height - 6);
  const left = Math.min(
    window.innerWidth - menuRect.width - 12,
    Math.max(12, rect.right - menuRect.width)
  );
  portal.style.top = `${Math.round(top)}px`;
  portal.style.left = `${Math.round(left)}px`;

  portal.querySelectorAll("[data-row-add-action]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const action = btn.dataset.rowAddAction;
      closeSearchAddPortal();
      if (action === "enqueue") {
        actions.enqueue(track);
      } else if (action === "playlist") {
        actions.openAddToPlaylistModal(track);
      }
    });
  });

  const onDocClick = (ev) => {
    if (!portal.contains(ev.target) && !triggerBtn.contains(ev.target)) {
      closeSearchAddPortal();
    }
  };
  const onDocKey = (ev) => {
    if (ev.key === "Escape") closeSearchAddPortal();
  };
  const onReflowClose = () => closeSearchAddPortal();
  const viewContainer = document.getElementById("view-container");

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKey);
  window.addEventListener("resize", onReflowClose);
  viewContainer?.addEventListener("scroll", onReflowClose, { passive: true });
  activeSearchAddCleanup = () => {
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onDocKey);
    window.removeEventListener("resize", onReflowClose);
    viewContainer?.removeEventListener("scroll", onReflowClose);
  };
}

export function setUmbraExploreSubView(subView = null) {
  umbraExploreSubView = subView || null;
  umbraSubViewFilter = "all";
}

function cleanupUmbraProgressiveLoader() {
  umbraLoadGeneration += 1;
  if (activeUmbraScrollCleanup) {
    activeUmbraScrollCleanup();
    activeUmbraScrollCleanup = null;
  }
}

function prefersReducedMotionLocal() {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function parseUmbraReleaseYear(rawYear) {
  const m = String(rawYear ?? "").match(/\b(19[5-9]\d|20\d{2})\b/);
  return m ? Number(m[1]) : 0;
}

function getFollowedArtistNameSet() {
  return new Set(
    (state.followedArtists || [])
      .map((a) => String(a?.name || "").trim().toLowerCase())
      .filter(Boolean)
  );
}

function isArtistReleaseItem(item, opts = {}) {
  return isOfficialArtistReleaseItem(item, opts);
}

const UMBRA_WAVE_DEFS = {
  "featured-releases": [
    { key: "fr-2026-w", query: "new pop latin hip hop album 2026", prefer: "mixed", exactYear: 2026, yearBucket: 2026 },
    { key: "fr-2026-k", query: "new kpop pop album 2026", prefer: "mixed", exactYear: 2026, yearBucket: 2026 },
    { key: "fr-2025", query: "pop hip hop latin album 2025", prefer: "mixed", exactYear: 2025, yearBucket: 2025 },
    { key: "fr-2024", query: "pop rock latin album 2024", prefer: "mixed", exactYear: 2024, yearBucket: 2024 },
  ],
  "weekly-releases": [
    { key: "wr-alb-2026", query: "new pop latin album 2026", prefer: "albums", exactYear: 2026, yearBucket: 2026 },
    { key: "wr-alb2-2026", query: "new pop indie kpop album 2026", prefer: "albums", exactYear: 2026, yearBucket: 2026 },
    { key: "wr-pop-2026", query: "new urban rock album 2026", prefer: "albums", exactYear: 2026, yearBucket: 2026 },
  ],
  albums: [
    { key: "alb-2026", query: "pop hip hop latin album 2026", prefer: "albums", exactYear: 2026 },
    { key: "alb-2025", query: "pop rock latin album 2025", prefer: "albums", exactYear: 2025 },
  ],
  essentials: [
    { key: "ess-songs", query: "popular pop rock latin songs official", prefer: "tracks", exactYear: 0 },
    { key: "ess-albums", query: "classic hip hop pop albums", prefer: "albums", exactYear: 0 },
  ],
  catalog: [
    { key: "cat-2026", query: "new pop latin hip hop album 2026", prefer: "mixed", exactYear: 2026, yearBucket: 2026 },
    { key: "cat-2025", query: "pop latin rock album 2025", prefer: "mixed", exactYear: 2025, yearBucket: 2025 },
    { key: "cat-2024", query: "pop hip hop latin album 2024", prefer: "mixed", exactYear: 2024, yearBucket: 2024 },
  ],
};

function getUmbraPriorityArtistNames() {
  const names = [];
  const seen = new Set();
  const push = (raw) => {
    const clean = String(raw || "").trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key) || !isRealArtistName(clean)) return;
    seen.add(key);
    names.push(clean);
  };
  for (const a of state.followedArtists || []) push(a?.name);
  const chartRaw = readLocalJsonSafe("aether.umbraLocalChartEs.v5");
  for (const a of chartRaw?.artists || []) push(a?.name);
  if (state.artistProfilesByKey && typeof state.artistProfilesByKey.values === "function") {
    for (const prof of state.artistProfilesByKey.values()) push(prof?.artist?.name);
  }
  return names;
}

function getUmbraWavesForContext(ctxKey) {
  const base = UMBRA_WAVE_DEFS[ctxKey] || [];
  if (ctxKey !== "featured-releases") return base;
  const curYear = Math.max(2026, new Date().getFullYear());
  const priorityArtists = getUmbraPriorityArtistNames().slice(0, 4);
  const artistWaves = [];
  for (let i = 0; i < priorityArtists.length; i += 2) {
    const pair = priorityArtists.slice(i, i + 2).join(" ");
    if (!pair) continue;
    artistWaves.push({
      key: `fr-art-${curYear}-${i / 2}-${pair.toLowerCase().replace(/\s+/g, "-")}`,
      query: `${pair} album ${curYear}`,
      prefer: "mixed",
      exactYear: curYear,
      yearBucket: curYear,
      isArtistWave: true,
    });
  }
  return [...artistWaves, ...base];
}

async function fetchUmbraRemoteWave(waveDef) {
  if (!waveDef?.query) return [];
  const cacheKey = `${waveDef.key}:${waveDef.query}`;
  if (umbraWaveCache.has(cacheKey)) {
    return umbraWaveCache.get(cacheKey);
  }
  try {
    const res = await bridge.request("remote.search", { query: waveDef.query, limit: 20 });
    const rawAlbums = Array.isArray(res?.albums) ? res.albums : [];
    const rawTracks = Array.isArray(res?.tracks) ? res.tracks : [];
    const followedNameSet = getFollowedArtistNameSet();
    const sourceTier = waveDef.isArtistWave ? 1 : 0;

    // Preserve real release year from metadata (never fabricate exactYear for undated/older items)
    const albItems = rawAlbums
      .map((a) =>
        normalizeUmbraCatalogItem(
          { ...a, year: a.year || "", _sourceTier: sourceTier },
          { kind: "album", bucket: "release", type: a.type || "Album" }
        )
      )
      .filter(Boolean);
    const trItems = rawTracks
      .map((t) =>
        normalizeUmbraCatalogItem(
          { ...t, isRemote: true, year: t.year || "", _sourceTier: sourceTier },
          { kind: "track", bucket: waveDef.prefer === "tracks" ? "chart" : "release", type: "Single" }
        )
      )
      .filter(Boolean);

    let combined = [];
    if (waveDef.prefer === "albums") {
      combined = [...albItems.filter((x) => x.type !== "Single"), ...albItems];
    } else if (waveDef.prefer === "tracks") {
      combined = [...trItems, ...albItems];
    } else {
      const maxLen = Math.max(albItems.length, trItems.length);
      for (let i = 0; i < maxLen; i += 1) {
        if (albItems[i]) combined.push(albItems[i]);
        if (trItems[i]) combined.push(trItems[i]);
      }
    }

    const allowTracks = waveDef.prefer !== "albums";
    const filtered = combined.filter((it) => {
      if (!isArtistReleaseItem(it, { followedNameSet, allowTracks })) return false;
      if (waveDef.exactYear) {
        const yr = parseUmbraReleaseYear(it.year);
        if (yr !== waveDef.exactYear) return false;
      }
      return true;
    });
    const deduped = dedupeUmbraCatalog(filtered);
    deduped.sort((a, b) => parseUmbraReleaseYear(b.year) - parseUmbraReleaseYear(a.year));
    umbraWaveCache.set(cacheKey, deduped);
    return deduped;
  } catch {
    return [];
  }
}

function buildUmbraCardHtml(item, idx, dataAttr) {
  const playIcon = `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>`;
  const thumb = item.thumbnailUrl ? buildThumbUrl(item.thumbnailUrl) : "";
  const artistLabel = extractReleaseArtistName(item, item.subtitle || item.description || "");
  const formattedType =
    item.kind === "playlist" || item.kind === "rec" || item.kind === "track"
      ? item.type
      : formatReleaseTypeLabel(item.type, item.trackCount);
  const countLabel =
    item.kind === "playlist" || item.kind === "rec" || item.kind === "track"
      ? ""
      : formatReleaseTrackCount(item.trackCount, item.type);
  const metaTail = [item.year, formattedType, countLabel].filter(Boolean).join(" · ") || "Selección";
  const attrVal = dataAttr === "data-exp-idx" && Number.isInteger(item._expIdx) ? item._expIdx : idx;
  const imgAttrs = idx >= 5 ? 'loading="lazy" decoding="async" data-lazy-cover="1"' : 'decoding="async"';
  return `
    <button class="umbra-exp-sub-card" type="button" ${dataAttr}="${attrVal}">
      <span class="umbra-exp-sub-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
        ${
          thumb
            ? `<img ${imgAttrs} data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(item.title || "")}" draggable="false" />`
            : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" draggable="false" />`
        }
        <span class="umbra-exp-sub-play" aria-hidden="true">${playIcon}</span>
      </span>
      <span class="umbra-exp-sub-title">${escapeHtml(item.title || "Sin título")}</span>
      ${artistLabel ? `<span class="umbra-exp-sub-artist">${escapeHtml(artistLabel)}</span>` : ""}
      <span class="umbra-exp-sub-meta">${escapeHtml(metaTail)}</span>
    </button>
  `;
}

function renderUmbraDotsSentinelHtml(hasMore = true) {
  return `
    <div id="umbra-exp-load-sentinel" class="umbra-exp-load-sentinel${hasMore ? "" : " is-done"}" aria-hidden="true">
      <span class="umbra-exp-dots">
        <span></span><span></span><span></span>
      </span>
    </div>
  `;
}

function attachUmbraProgressiveLoader({
  gridEl,
  sentinelEl,
  items,
  dataAttr,
  ctxKey,
  customWaves = null,
  filterPredicate = null,
  deferredTiers = null,
  onActivate,
  initialCount = 10,
  batchSize = 10,
}) {
  if (!gridEl || !sentinelEl) return;
  const gen = umbraLoadGeneration;
  const pool = Array.isArray(items) ? [...items] : [];
  const existingKeys = new Set(pool.map((x) => x?.key).filter(Boolean));
  const waves = Array.isArray(customWaves) ? customWaves : getUmbraWavesForContext(ctxKey);
  const pendingTiers = Array.isArray(deferredTiers) ? [...deferredTiers] : [];
  const topWaveBucket = waves.length > 0 && Number.isInteger(waves[0].yearBucket) ? waves[0].yearBucket : 0;
  let activeYearBucket = pendingTiers.length > 0 ? topWaveBucket : 0;
  let waveIdx = 0;
  let renderedCount = Math.min(initialCount, pool.length);
  let loading = false;
  let exhausted = renderedCount >= pool.length && waveIdx >= waves.length && pendingTiers.length === 0;

  const setSentinelState = (mode) => {
    if (!sentinelEl.isConnected) return;
    sentinelEl.classList.toggle("is-loading", mode === "loading");
    sentinelEl.classList.toggle("is-done", mode === "done");
  };

  if (exhausted) {
    setSentinelState("done");
    return;
  }

  const pushUnique = (list) => {
    for (const item of list || []) {
      if (!item?.key || existingKeys.has(item.key)) continue;
      if (!isAllowedUmbraCatalogItem(item)) continue;
      if (filterPredicate && !filterPredicate(item)) continue;
      existingKeys.add(item.key);
      pool.push(item);
    }
  };

  const canFetchNextWaveForBucket = (onlyTopBucket) => {
    if (waveIdx >= waves.length) return false;
    if (pendingTiers.length === 0 && !onlyTopBucket) return true;
    const nextBucket = Number(waves[waveIdx].yearBucket || 0);
    if (onlyTopBucket && topWaveBucket > 0) {
      return nextBucket >= topWaveBucket;
    }
    if (activeYearBucket > 0 && nextBucket > 0 && nextBucket < activeYearBucket) {
      return false;
    }
    return true;
  };

  const appendSlice = (startIdx, endIdx) => {
    const frag = document.createElement("div");
    let html = "";
    for (let i = startIdx; i < endIdx; i += 1) {
      if (!pool[i]) continue;
      html += buildUmbraCardHtml(pool[i], i, dataAttr);
    }
    if (!html) return;
    frag.innerHTML = html;
    const newNodes = Array.from(frag.children);
    for (const node of newNodes) {
      const idx = Number(node.getAttribute(dataAttr));
      node.addEventListener("click", () => onActivate(pool, idx));
      gridEl.appendChild(node);
    }
    bindRemoteImages(gridEl, { eager: true });
  };

  let observer = null;
  let timerId = null;
  let rafId = null;
  const vc = document.getElementById("view-container");

  const hasRemainingWork = () =>
    renderedCount < pool.length || waveIdx < waves.length || pendingTiers.length > 0;

  const finishDone = () => {
    exhausted = true;
    setSentinelState("done");
    observer?.disconnect();
    vc?.removeEventListener("scroll", onScrollFallback);
  };

  const loadMore = async () => {
    if (loading || exhausted || gen !== umbraLoadGeneration || !gridEl.isConnected) return;
    loading = true;
    setSentinelState("loading");

    const delayMs = prefersReducedMotionLocal() ? 0 : 220;
    const isInitialTopUp = renderedCount < initialCount;
    const desiredCount = isInitialTopUp ? initialCount : renderedCount + batchSize;

    // 1) Drain waves matching the current year bucket first (never pull 2025/2024 into initial 2026 top-up)
    while (pool.length < desiredCount && canFetchNextWaveForBucket(isInitialTopUp)) {
      const waveDef = waves[waveIdx];
      waveIdx += 1;
      const fetched = await fetchUmbraRemoteWave(waveDef);
      if (gen !== umbraLoadGeneration || !gridEl.isConnected) return;
      pushUnique(fetched);
    }

    // 2) After initial top-up, advance strictly to deferred lower year tiers (2025 -> 2024)
    if (!isInitialTopUp) {
      while (pool.length < desiredCount && (pendingTiers.length > 0 || waveIdx < waves.length)) {
        if (pendingTiers.length > 0) {
          const nextTier = pendingTiers.shift();
          activeYearBucket = Number(nextTier?.yearBucket || 0);
          pushUnique(nextTier?.items || []);
        }
        while (pool.length < desiredCount && canFetchNextWaveForBucket(false)) {
          const waveDef = waves[waveIdx];
          waveIdx += 1;
          const fetched = await fetchUmbraRemoteWave(waveDef);
          if (gen !== umbraLoadGeneration || !gridEl.isConnected) return;
          pushUnique(fetched);
        }
        if (pendingTiers.length === 0 && !canFetchNextWaveForBucket(false)) {
          activeYearBucket = 0;
        }
      }
    } else if (renderedCount < pool.length && pool.length >= desiredCount) {
      await new Promise((resolve) => {
        timerId = setTimeout(resolve, delayMs);
      });
      timerId = null;
      if (gen !== umbraLoadGeneration || !gridEl.isConnected) return;
    }

    if (renderedCount < pool.length) {
      const nextEnd = Math.min(pool.length, desiredCount);
      appendSlice(renderedCount, nextEnd);
      renderedCount = nextEnd;
    }

    loading = false;
    if (!hasRemainingWork()) {
      finishDone();
    } else {
      setSentinelState("idle");
    }
  };

  const onScrollFallback = () => {
    if (loading || exhausted || !vc || !sentinelEl.isConnected) return;
    if (vc.scrollTop + vc.clientHeight >= vc.scrollHeight - 260) {
      loadMore();
    }
  };

  if (typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          loadMore();
        }
      },
      { root: vc || null, rootMargin: "220px 0px" }
    );
    observer.observe(sentinelEl);
  }
  vc?.addEventListener("scroll", onScrollFallback, { passive: true });

  // Fill the initial grid strictly within the top year bucket (e.g., 2026 only) if fewer than 10 local items
  if (renderedCount < initialCount && canFetchNextWaveForBucket(true) && typeof requestAnimationFrame !== "undefined") {
    rafId = requestAnimationFrame(() => {
      rafId = null;
      loadMore();
    });
  }

  activeUmbraScrollCleanup = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    observer?.disconnect();
    observer = null;
    vc?.removeEventListener("scroll", onScrollFallback);
  };
}

function renderRemoteSentinelHtml(id = "search-load-sentinel", hasMore = true) {
  return `
    <div id="${id}" class="remote-load-sentinel${hasMore ? "" : " is-done"}" aria-hidden="true">
      <span class="remote-load-dots"><span></span><span></span><span></span></span>
    </div>
  `;
}

function attachExploreCategoryInfiniteLoader({ gridEl, sentinelEl, existingPlaylists, categoryTitle, actions }) {
  if (!gridEl || !sentinelEl || !categoryTitle) return;
  const gen = umbraLoadGeneration;
  const vc = document.getElementById("view-container");
  const seenKeys = new Set(
    (existingPlaylists || [])
      .map((pl) => String(pl?.playlistId || pl?.title || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const waves = [
    { key: `cat-alb-${categoryTitle.toLowerCase()}`, query: `${categoryTitle} album`, prefer: "albums" },
    { key: `cat-hits-${categoryTitle.toLowerCase()}`, query: `${categoryTitle} hits 2026`, prefer: "mixed" },
    { key: `cat-rel-${categoryTitle.toLowerCase()}`, query: `${categoryTitle} new releases`, prefer: "mixed" },
  ];
  let waveIdx = 0;
  let loading = false;
  let exhausted = state.offlineMode;
  const extraItems = [];

  const setMode = (mode) => {
    if (!sentinelEl.isConnected) return;
    sentinelEl.classList.toggle("is-loading", mode === "loading");
    sentinelEl.classList.toggle("is-done", mode === "done");
  };
  if (exhausted) {
    setMode("done");
    return;
  }

  let observer = null;
  const loadMore = async () => {
    if (loading || exhausted || gen !== umbraLoadGeneration || !gridEl.isConnected || state.offlineMode) return;
    loading = true;
    setMode("loading");
    while (waveIdx < waves.length) {
      const waveDef = waves[waveIdx];
      waveIdx += 1;
      const fetched = await fetchUmbraRemoteWave(waveDef);
      if (gen !== umbraLoadGeneration || !gridEl.isConnected) return;
      const added = [];
      for (const item of fetched) {
        const k = String(item?.browseId || item?.videoId || item?.key || "").trim().toLowerCase();
        if (!k || seenKeys.has(k)) continue;
        seenKeys.add(k);
        added.push(item);
      }
      if (added.length > 0) {
        const startOffset = extraItems.length;
        extraItems.push(...added);
        const frag = document.createElement("div");
        frag.innerHTML = added
          .map((it, i) => {
            const idx = startOffset + i;
            const thumb = it.thumbnailUrl ? buildThumbUrl(it.thumbnailUrl) : "";
            const sub = [
              extractReleaseArtistName(it),
              it.year,
              formatReleaseTypeLabel(it.type, it.trackCount),
            ].filter(Boolean).join(" · ");
            return `
              <button class="album-card explore-cat-extra-card" type="button" data-cat-extra-idx="${idx}">
                <div class="album-cover-wrap">
                  <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                    ${thumb ? `<img loading="lazy" decoding="async" data-lazy-cover="1" data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(it.title)}" />` : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`}
                  </div>
                  <span class="rec-play-pill" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                  </span>
                </div>
                <div class="album-title">${escapeHtml(it.title)}</div>
                <div class="album-sub">${escapeHtml(sub || "Selección")}</div>
              </button>
            `;
          })
          .join("");
        for (const node of Array.from(frag.children)) {
          node.addEventListener("click", () => {
            const item = extraItems[Number(node.dataset.catExtraIdx)];
            if (!item) return;
            if (item.browseId) actions.openAlbum(item, item.artist ? { name: item.artist } : null);
            else if (item.videoId) actions.playSearchTrack(item, item.title || categoryTitle);
          });
          gridEl.appendChild(node);
        }
        bindRemoteImages(gridEl, { eager: true });
        break;
      }
    }
    loading = false;
    if (waveIdx >= waves.length) {
      exhausted = true;
      setMode("done");
      observer?.disconnect();
      vc?.removeEventListener("scroll", onScrollFallback);
    } else {
      setMode("idle");
    }
  };

  const onScrollFallback = () => {
    if (loading || exhausted || !vc || !sentinelEl.isConnected) return;
    if (vc.scrollTop + vc.clientHeight >= vc.scrollHeight - 280) {
      loadMore();
    }
  };
  if (typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMore();
      },
      { root: vc || null, rootMargin: "260px 0px" }
    );
    observer.observe(sentinelEl);
  }
  vc?.addEventListener("scroll", onScrollFallback, { passive: true });
  const prevCleanup = activeUmbraScrollCleanup;
  activeUmbraScrollCleanup = () => {
    prevCleanup?.();
    observer?.disconnect();
    observer = null;
    vc?.removeEventListener("scroll", onScrollFallback);
  };
}

function attachSearchInfiniteLoader({ container, query, activeTab, actions, isAetherSearch = isAetherSearchTheme() }) {
  const sentinelEl = container.querySelector("#search-load-sentinel");
  if (!sentinelEl || !query || state.offlineMode) return;
  const gen = umbraLoadGeneration;
  const vc = document.getElementById("view-container");
  const seenSongs = new Set((state.remoteResults || []).map((t) => String(t?.videoId || "").trim()).filter(Boolean));
  const seenAlbums = new Set((state.remoteAlbums || []).map((a) => String(a?.browseId || "").trim()).filter(Boolean));
  const seenPls = new Set((state.remotePlaylists || []).map((p) => String(p?.playlistId || "").trim()).filter(Boolean));

  const waves =
    activeTab === "albums"
      ? [`${query} album`, `${query} full album`]
      : activeTab === "playlists"
        ? [`${query} playlist`, `${query} mix`]
        : activeTab === "songs"
          ? [`${query} songs`, `${query} live acoustic`]
          : [`${query} album`, `${query} hits`, `${query} live`];

  let waveIdx = 0;
  let loading = false;
  let exhausted = false;
  let observer = null;

  const setMode = (mode) => {
    if (!sentinelEl.isConnected) return;
    sentinelEl.classList.toggle("is-loading", mode === "loading");
    sentinelEl.classList.toggle("is-done", mode === "done");
  };

  const loadMore = async () => {
    if (loading || exhausted || gen !== umbraLoadGeneration || !sentinelEl.isConnected || state.offlineMode) return;
    loading = true;
    setMode("loading");
    let appendedAny = false;
    while (waveIdx < waves.length && !appendedAny) {
      const waveQuery = waves[waveIdx];
      waveIdx += 1;
      const cacheKey = `search-wave:${activeTab}:${waveQuery.toLowerCase()}`;
      let res = umbraWaveCache.get(cacheKey);
      if (!res) {
        try {
          res = await bridge.request("remote.search", { query: waveQuery, limit: 25 });
          umbraWaveCache.set(cacheKey, res);
        } catch {
          continue;
        }
      }
      if (gen !== umbraLoadGeneration || !sentinelEl.isConnected) return;

      const songsTbody = container.querySelector(".search-songs-tbody");
      if (songsTbody && (activeTab === "all" || activeTab === "songs")) {
        const incomingSongs = Array.isArray(res?.results)
          ? res.results
          : Array.isArray(res?.songs)
            ? res.songs
            : Array.isArray(res?.tracks)
              ? res.tracks
              : [];
        for (const tr of incomingSongs) {
          const vid = String(tr?.videoId || "").trim();
          if (!vid || seenSongs.has(vid)) continue;
          seenSongs.add(vid);
          const idx = state.remoteResults.length;
          state.remoteResults.push(tr);
          const thumb = tr.thumbnailUrl ? buildThumbUrl(tr.thumbnailUrl) : "";
          const liked = isTrackFavorite(tr);
          const artistText = extractReleaseArtistName(tr, "Artista");
          const trEl = document.createElement("tr");
          trEl.className = "track-row remote-match-row";
          trEl.dataset.idx = String(idx);
          trEl.innerHTML = `
            <td>${idx + 1}</td>
            <td>
              <div class="remote-track-cell">
                ${thumb ? `<div class="track-thumb remote-img-box is-skeleton"><img loading="lazy" decoding="async" data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="" /></div>` : `<div class="track-thumb">&#9835;</div>`}
                <div class="track-primary">
                  <span class="track-name">${escapeHtml(tr.title)}</span>
                  <span class="track-sub">${escapeHtml(artistText)}</span>
                </div>
              </div>
            </td>
            <td>${escapeHtml(tr.album || "")}</td>
            <td>${formatTime(tr.durationSec)}</td>
            <td>
              <div class="row-actions umbra-row-actions">
                <button class="btn-track-like btn-remote-like umbra-row-icon-btn${liked ? " liked" : ""}" type="button" data-idx="${idx}" aria-label="Me gusta" title="Me gusta" aria-pressed="${liked ? "true" : "false"}">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </button>
                <button class="btn-search-add-menu umbra-row-icon-btn" type="button" data-idx="${idx}" aria-label="Añadir a cola o playlist" title="Añadir a cola o playlist" aria-haspopup="menu" aria-expanded="false">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>
                </button>
                ${renderCompactDownloadButton(tr)}
              </div>
            </td>
          `;
          trEl.addEventListener("click", (ev) => {
            if (ev.target.closest("button")) return;
            actions.playSearchTrack(tr, state.remoteQuery);
          });
          trEl.querySelector(".btn-remote-like")?.addEventListener("click", (ev) => {
            ev.stopPropagation();
            actions.toggleFavorite(tr);
          });
          trEl.querySelector(".btn-search-add-menu")?.addEventListener("click", (ev) => {
            ev.stopPropagation();
            openSearchAddPortal(ev.currentTarget, tr, actions);
          });
          trEl.querySelector(".btn-remote-enqueue")?.addEventListener("click", (ev) => {
            ev.stopPropagation();
            actions.enqueue(tr);
          });
          trEl.querySelector(".btn-remote-pl")?.addEventListener("click", (ev) => {
            ev.stopPropagation();
            actions.openAddToPlaylistModal(tr);
          });
          trEl.querySelector(".dl-btn")?.addEventListener("click", (ev) => {
            ev.stopPropagation();
            actions.downloadRemoteTrack(tr);
          });
          songsTbody.appendChild(trEl);
          appendedAny = true;
        }
        if (appendedAny) bindRemoteImages(songsTbody, { eager: true });
      }

      const albumsGrid = container.querySelector(".search-albums-grid");
      if (albumsGrid && (activeTab === "all" || activeTab === "albums")) {
        const incomingAlbs = Array.isArray(res?.albums) ? res.albums : [];
        for (const alb of incomingAlbs) {
          const bid = String(alb?.browseId || "").trim();
          if (!bid || seenAlbums.has(bid)) continue;
          seenAlbums.add(bid);
          const idx = state.remoteAlbums.length;
          state.remoteAlbums.push(alb);
          const thumb = alb.thumbnailUrl ? buildThumbUrl(alb.thumbnailUrl) : "";
          const albArtist = extractReleaseArtistName(alb);
          const albType = formatReleaseTypeLabel(alb.type, alb.trackCount);
          const albCount = formatReleaseTrackCount(alb.trackCount, alb.type);
          const sub = [albArtist, alb.year, albType, albCount].filter(Boolean).join(" · ");
          const card = document.createElement("div");
          card.className = "album-card search-album-card";
          card.setAttribute("role", "button");
          card.setAttribute("tabindex", "0");
          card.dataset.sAlbIdx = String(idx);
          card.innerHTML = `
            <div class="album-cover-wrap">
              <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                ${thumb ? `<img loading="lazy" decoding="async" data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(alb.title)}" />` : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`}
              </div>
              <button class="rec-play-pill album-quick-play search-alb-quick-play" type="button" data-s-alb-idx="${idx}" aria-label="Reproducir álbum">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              </button>
            </div>
            <div class="album-title">${escapeHtml(alb.title)}</div>
            <div class="album-sub">${escapeHtml(sub || albType)}</div>
          `;
          card.addEventListener("click", (ev) => {
            if (ev.target.closest(".search-alb-quick-play")) return;
            actions.openAlbum(alb);
          });
          card.querySelector(".search-alb-quick-play")?.addEventListener("click", (ev) => {
            ev.stopPropagation();
            actions.playAlbum(alb);
          });
          albumsGrid.appendChild(card);
          appendedAny = true;
        }
        if (appendedAny) bindRemoteImages(albumsGrid, { eager: true });
      }

      const plsGrid = container.querySelector(".search-playlists-grid");
      if (plsGrid && (activeTab === "all" || activeTab === "playlists")) {
        const incomingPls = Array.isArray(res?.playlists) ? res.playlists : [];
        for (const pl of incomingPls) {
          const pid = String(pl?.playlistId || "").trim();
          if (!pid || seenPls.has(pid)) continue;
          seenPls.add(pid);
          const idx = state.remotePlaylists.length;
          state.remotePlaylists.push(pl);
          const thumb = pl.thumbnailUrl ? buildThumbUrl(pl.thumbnailUrl) : "";
          const card = document.createElement("button");
          card.className = "album-card search-pl-card";
          card.type = "button";
          card.dataset.sPlIdx = String(idx);
          card.innerHTML = `
            <div class="album-cover-wrap">
              <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                ${thumb ? `<img loading="lazy" decoding="async" data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(pl.title)}" />` : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`}
              </div>
              <span class="rec-play-pill" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              </span>
            </div>
            <div class="album-title">${escapeHtml(pl.title)}</div>
            <div class="album-sub">${escapeHtml(pl.description || extractReleaseArtistName(pl, "Playlist"))}</div>
          `;
          card.addEventListener("click", () => actions.playExplorePlaylist(pl));
          plsGrid.appendChild(card);
          appendedAny = true;
        }
        if (appendedAny) bindRemoteImages(plsGrid, { eager: true });
      }
    }

    loading = false;
    if (waveIdx >= waves.length) {
      exhausted = true;
      setMode("done");
      observer?.disconnect();
      vc?.removeEventListener("scroll", onScrollFallback);
    } else {
      setMode("idle");
    }
  };

  const onScrollFallback = () => {
    if (loading || exhausted || !vc || !sentinelEl.isConnected) return;
    if (vc.scrollTop + vc.clientHeight >= vc.scrollHeight - 280) {
      loadMore();
    }
  };
  if (typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMore();
      },
      { root: vc || null, rootMargin: "260px 0px" }
    );
    observer.observe(sentinelEl);
  }
  vc?.addEventListener("scroll", onScrollFallback, { passive: true });
  const prevCleanup = activeUmbraScrollCleanup;
  activeUmbraScrollCleanup = () => {
    prevCleanup?.();
    observer?.disconnect();
    observer = null;
    vc?.removeEventListener("scroll", onScrollFallback);
  };
}

function stripLeadingEmoji(text) {
  return String(text ?? "")
    .replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}\s]+/gu, "")
    .replace(/[\uFE0E\uFE0F]/g, "")
    .trim();
}

function readLocalJsonSafe(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function formatUmbraTypeLabel(rawType, kind = "") {
  const t = String(rawType || "").trim().toLowerCase();
  if (t.includes("album") || t.includes("álbum") || t === "ep" || t.includes(" ep")) return "Álbum";
  if (t.includes("single") || t.includes("sencillo")) return "Single";
  if (t.includes("playlist") || t.includes("lista") || kind === "playlist") return "Playlist";
  if (kind === "rec") return "Mix";
  if (kind === "track") return "Canción";
  return "";
}

function normalizeUmbraCatalogItem(item, defaults = {}) {
  if (!item || !item.title) return null;
  const title = String(item.title || "").trim();
  const artist = extractReleaseArtistName(item, defaults.artist || "");
  const year = String(item.year || item.releaseYear || defaults.year || "").trim();
  const kind = defaults.kind || item.kind || (item.browseId ? "album" : item.videoId ? "track" : item.playlistId ? "playlist" : "rec");
  const type = formatUmbraTypeLabel(item.type || item.releaseType || defaults.type, kind);
  const rawThumb = String(item.thumbnailUrl || item.coverUrl || "").trim();
  const key = String(
    item.browseId ||
      item.videoId ||
      item.playlistId ||
      (artist && title ? `${artist.toLowerCase()}::${title.toLowerCase()}` : item.id || title.toLowerCase())
  )
    .trim()
    .toLowerCase();
  if (!key) return null;
  return {
    ...item,
    key,
    title,
    artist,
    year,
    type,
    kind,
    bucket: defaults.bucket || item.bucket || kind,
    thumbnailUrl: rawThumb,
    sortTs: Number(item.releaseTimestamp || item.firstSeenTs || item.lastPlayedAtMs || 0) || 0,
    playCount: Number(item.playCount || item.count || 0) || 0,
  };
}

function dedupeUmbraCatalog(list, skipKeys = null) {
  const out = [];
  const byKey = new Map();
  for (const item of list || []) {
    if (!item || !item.key) continue;
    if (skipKeys && skipKeys.has(item.key)) continue;
    const prev = byKey.get(item.key);
    if (prev) {
      const nextTier = Math.max(Number(prev._sourceTier || 0), Number(item._sourceTier || 0));
      prev._sourceTier = nextTier;
      if (item._fromFollowed) prev._fromFollowed = true;
      if (!prev.year && item.year) prev.year = item.year;
      continue;
    }
    byKey.set(item.key, item);
    out.push(item);
  }
  return out;
}

function collectUmbraExploreData() {
  const rankedRaw = readLocalJsonSafe("aether.umbraRankedReleases.v10");
  const rankedList = Array.isArray(rankedRaw?.items) ? rankedRaw.items : [];
  const followedList = Array.isArray(state.followedReleases) ? state.followedReleases : [];
  const chartRaw = readLocalJsonSafe("aether.umbraLocalChartEs.v5");
  const chartArtists = Array.isArray(chartRaw?.artists) ? chartRaw.artists : [];
  const chartTracks = Array.isArray(chartRaw?.trendingTracks) ? chartRaw.trendingTracks : [];
  const recs = Array.isArray(state.recommendations) ? state.recommendations : [];
  const favs = Array.isArray(state.favorites) ? state.favorites : [];
  const explorePls = Array.isArray(state.explorePlaylists) ? state.explorePlaylists : [];
  let pulseTopTracks = [];
  try {
    const snap = getPulseSnapshot();
    pulseTopTracks = Array.isArray(snap?.topTracks) ? snap.topTracks : [];
  } catch {
    pulseTopTracks = [];
  }

  // Gather albums cached inside opened artist profiles (distinct full-length discs)
  const profileAlbums = [];
  if (state.artistProfilesByKey && typeof state.artistProfilesByKey.values === "function") {
    for (const prof of state.artistProfilesByKey.values()) {
      const aName = String(prof?.artist?.name || "").trim();
      for (const alb of prof?.albums || []) {
        if (!alb?.browseId || !alb?.title) continue;
        profileAlbums.push({ ...alb, artist: alb.artist || aName });
      }
    }
  }

  const CURRENT_YEAR = Math.max(2026, new Date().getFullYear());
  const NOVEDADES_MIN_YEAR = CURRENT_YEAR - 2;
  const nowMs = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const chartArtistSet = new Set(chartArtists.map((a) => String(a?.name || "").trim().toLowerCase()).filter(Boolean));
  const followedNameSet = getFollowedArtistNameSet();

  const normalizedProfileAlbums = profileAlbums
    .map((it) => normalizeUmbraCatalogItem({ ...it, _sourceTier: 3 }, { kind: "album", bucket: "album" }))
    .filter((it) => it && isArtistReleaseItem(it, { followedNameSet, allowTracks: false }));

  const chartFeaturedAlbums = chartArtists
    .filter((a) => a && a.featuredAlbumBrowseId && a.featuredTitle)
    .map((a) =>
      normalizeUmbraCatalogItem(
        {
          browseId: a.featuredAlbumBrowseId,
          title: a.featuredTitle,
          artist: a.name || "",
          type: a.featuredType || "Album",
          thumbnailUrl: a.featuredThumb || a.thumbnailUrl || "",
          year: String(CURRENT_YEAR),
          _sourceTier: 2,
        },
        { kind: "album", bucket: "album" }
      )
    )
    .filter((it) => it && isArtistReleaseItem(it, { followedNameSet, allowTracks: false }));

  // 1) Releases prioritized by real-artist sources (followedReleases / artistProfiles / Top España > rankedList)
  const rawReleases = [
    ...followedList.map((it) => normalizeUmbraCatalogItem({ ...it, _sourceTier: 3, _fromFollowed: true }, { bucket: "release" })),
    ...normalizedProfileAlbums.filter((it) => parseUmbraReleaseYear(it.year) >= NOVEDADES_MIN_YEAR),
    ...chartFeaturedAlbums,
    ...rankedList.map((it) => normalizeUmbraCatalogItem({ ...it, _sourceTier: 2 }, { bucket: "release" })),
  ].filter((it) => it && isArtistReleaseItem(it, { followedNameSet, allowTracks: true }));
  const allReleases = dedupeUmbraCatalog(rawReleases);

  const releases2026 = [];
  const releases2025 = [];
  const releases2024 = [];
  const olderReleases = [];
  for (const it of allReleases) {
    const yr = parseUmbraReleaseYear(it.year);
    if (yr >= CURRENT_YEAR) {
      releases2026.push(it);
    } else if (yr === 0 && Boolean(it._fromFollowed) && it.sortTs > 0 && nowMs - it.sortTs <= 90 * DAY_MS) {
      releases2026.push(it);
    } else if (yr === CURRENT_YEAR - 1) {
      releases2025.push(it);
    } else if (yr === NOVEDADES_MIN_YEAR) {
      releases2024.push(it);
    } else if (yr > 0 && yr < NOVEDADES_MIN_YEAR) {
      olderReleases.push(it);
    }
  }

  const sortWithinYear = (a, b) => {
    const tierDiff = (Number(b._sourceTier) || 0) - (Number(a._sourceTier) || 0);
    if (tierDiff !== 0) return tierDiff;
    const aTraction =
      (Number(a.score) || 0) +
      (followedNameSet.has(String(a.artist || "").toLowerCase()) ? 6 : 0) +
      (chartArtistSet.has(String(a.artist || "").toLowerCase()) ? 4 : 0) +
      (a.sortTs > 0 && nowMs - a.sortTs <= 30 * DAY_MS ? 5 : 0);
    const bTraction =
      (Number(b.score) || 0) +
      (followedNameSet.has(String(b.artist || "").toLowerCase()) ? 6 : 0) +
      (chartArtistSet.has(String(b.artist || "").toLowerCase()) ? 4 : 0) +
      (b.sortTs > 0 && nowMs - b.sortTs <= 30 * DAY_MS ? 5 : 0);
    if (bTraction !== aTraction) return bTraction - aTraction;
    return (b.sortTs || 0) - (a.sortTs || 0);
  };

  releases2026.sort(sortWithinYear);
  releases2025.sort(sortWithinYear);
  releases2024.sort(sortWithinYear);

  // Strict chronological concatenation (2026 strictly first, then 2025, then 2024)
  const recentReleases = [...releases2026, ...releases2025, ...releases2024];
  const featuredReleasesSorted = recentReleases;

  // 1B) Novedades de la semana: flexible window of recent albums & EPs (>= 2025)
  const albumEpPool = dedupeUmbraCatalog([
    ...releases2026.filter((it) => isArtistReleaseItem(it, { followedNameSet, allowTracks: false })),
    ...releases2025.filter((it) => isArtistReleaseItem(it, { followedNameSet, allowTracks: false })),
    ...normalizedProfileAlbums.filter((it) => parseUmbraReleaseYear(it.year) >= CURRENT_YEAR - 1),
  ]).filter((it) => isArtistReleaseItem(it, { followedNameSet, allowTracks: false }));

  let weeklyWindowLabel = "Ventana activa: esta semana";
  let weeklyReleases = albumEpPool.filter((it) => it.sortTs > 0 && nowMs - it.sortTs <= 7 * DAY_MS);
  if (weeklyReleases.length < 10) {
    weeklyWindowLabel = "Ventana ampliada: últimas semanas";
    weeklyReleases = albumEpPool.filter((it) => it.sortTs > 0 && nowMs - it.sortTs <= 30 * DAY_MS);
  }
  if (weeklyReleases.length < 10) {
    weeklyWindowLabel = `Ventana ampliada: estrenos ${CURRENT_YEAR}`;
    weeklyReleases = albumEpPool.filter((it) => parseUmbraReleaseYear(it.year) >= CURRENT_YEAR);
  }
  if (weeklyReleases.length < 10) {
    weeklyWindowLabel = `Ventana ampliada: ${CURRENT_YEAR - 1}–${CURRENT_YEAR}`;
    const prevYearPool = albumEpPool.filter((it) => parseUmbraReleaseYear(it.year) >= CURRENT_YEAR - 1);
    weeklyReleases = prevYearPool.length > 0 ? prevYearPool : albumEpPool;
  }
  weeklyReleases = dedupeUmbraCatalog(weeklyReleases).sort((a, b) => {
    const ay = parseUmbraReleaseYear(a.year);
    const by = parseUmbraReleaseYear(b.year);
    if (by !== ay) return by - ay;
    return sortWithinYear(a, b);
  });
  const featuredReleases = featuredReleasesSorted.slice(0, 6);

  // 2) Featured Albums (full artist albums/EPs including older classics like 2019/2023; zero mixes/playlists)
  const albumCandidates = [
    ...normalizedProfileAlbums,
    ...chartFeaturedAlbums,
    ...olderReleases.filter((it) => isArtistReleaseItem(it, { followedNameSet, allowTracks: false })),
    ...recentReleases.filter((it) => isArtistReleaseItem(it, { followedNameSet, allowTracks: false })),
  ];

  const nonSingles = dedupeUmbraCatalog(
    albumCandidates.filter((it) => isArtistReleaseItem(it, { followedNameSet, allowTracks: false }))
  );
  // Diverse order: 1 album per artist first, then remaining discs
  const albumsDiverse = [];
  const albumsOverflow = [];
  const seenArtists = new Set();
  for (const alb of nonSingles) {
    const ak = String(alb.artist || "").toLowerCase();
    if (ak && seenArtists.has(ak)) {
      albumsOverflow.push(alb);
    } else {
      if (ak) seenArtists.add(ak);
      albumsDiverse.push(alb);
    }
  }
  const featuredAlbums = [...albumsDiverse, ...albumsOverflow];

  // 3) Essentials / Most Played (Pulse -> Chart ES -> Favorites -> Older classics; zero mixes/playlists)
  const pulseItems = pulseTopTracks
    .map((t) =>
      normalizeUmbraCatalogItem(
        { ...t, isRemote: Boolean(t.isRemote || t.videoId), year: "" },
        { kind: "track", bucket: "pulse", type: "Canción" }
      )
    )
    .filter(Boolean);
  const chartItems = chartTracks
    .map((t) =>
      normalizeUmbraCatalogItem(
        { ...t, isRemote: true },
        { kind: "track", bucket: "chart", type: "Canción" }
      )
    )
    .filter(Boolean);
  const favItems = favs
    .slice(0, 18)
    .map((t) => normalizeUmbraCatalogItem(t, { kind: "track", bucket: "favorites", type: "Canción" }))
    .filter(Boolean);
  const essentials = dedupeUmbraCatalog(
    [...pulseItems, ...chartItems, ...favItems, ...olderReleases].filter((it) =>
      isArtistReleaseItem(it, { followedNameSet, allowTracks: true })
    )
  );

  // 4) Interleaved full catalog for 04 "Todos" (artist releases only, zero mixes/playlists)
  const catalogRaw = [];
  const buckets = [featuredReleasesSorted, featuredAlbums, essentials];
  const maxLen = Math.max(...buckets.map((b) => b.length), 0);
  for (let i = 0; i < maxLen; i += 1) {
    for (const b of buckets) {
      if (b[i]) catalogRaw.push(b[i]);
    }
  }
  const allCatalog = dedupeUmbraCatalog(
    catalogRaw.filter((it) => isArtistReleaseItem(it, { followedNameSet, allowTracks: true }))
  );

  // 5) Globally deduplicated collage covers across Hero (3) + 3 Quick cards (2 each)
  const globalUsedCovers = new Set();
  const catPool = [...(state.exploreGenres || []), ...(state.exploreMoods || [])].filter(isAllowedUmbraCatalogItem);
  const takeUniqueCovers = (lists, count) => {
    const out = [];
    for (const list of lists) {
      for (const item of list || []) {
        const rawUrl = item?.thumbnailUrl || item?.coverUrl || "";
        if (!rawUrl) continue;
        const url = buildThumbUrl(rawUrl);
        if (!url || globalUsedCovers.has(url)) continue;
        globalUsedCovers.add(url);
        out.push(url);
        if (out.length >= count) return out;
      }
    }
    // Last-resort fallback only if the entire catalog has fewer unique images
    if (out.length < count) {
      const localSeen = new Set(out);
      for (const list of lists) {
        for (const item of list || []) {
          const rawUrl = item?.thumbnailUrl || item?.coverUrl || "";
          if (!rawUrl) continue;
          const url = buildThumbUrl(rawUrl);
          if (!url || localSeen.has(url)) continue;
          localSeen.add(url);
          out.push(url);
          if (out.length >= count) return out;
        }
      }
    }
    return out;
  };

  const heroCovers = takeUniqueCovers([featuredReleases, allReleases, catPool], 3);
  const quickRelCovers = takeUniqueCovers([weeklyReleases, allReleases, catPool], 2);
  const quickAlbCovers = takeUniqueCovers([featuredAlbums, allCatalog, catPool], 2);
  const quickEssCovers = takeUniqueCovers([essentials, allCatalog, catPool], 2);

  return {
    releases: featuredReleasesSorted,
    releases2026,
    releases2025,
    releases2024,
    weeklyReleases,
    weeklyWindowLabel,
    albums: featuredAlbums,
    essentials,
    allCatalog,
    heroCovers,
    quickRelCovers,
    quickAlbCovers,
    quickEssCovers,
  };
}

function renderUmbraCollageHtml(covers, className = "umbra-exp-hero-collage", maxTiles = 3) {
  if (!covers || covers.length === 0) {
    return `
      <div class="${className} is-empty" aria-hidden="true">
        <span class="umbra-exp-collage-tile tile-0 is-placeholder"><img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" /></span>
        <span class="umbra-exp-collage-tile tile-1 is-placeholder"><img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" /></span>
      </div>
    `;
  }
  const tiles = covers
    .slice(0, maxTiles)
    .map(
      (url, idx) => `
        <span class="umbra-exp-collage-tile tile-${idx} remote-img-box is-skeleton">
          <img data-remote-img="1" data-src="${escapeHtml(url)}" alt="" draggable="false" />
        </span>
      `
    )
    .join("");
  return `<div class="${className}" aria-hidden="true">${tiles}</div>`;
}

function renderUmbraCatalogGrid(items, { emptyMsg = "No hay elementos disponibles para este filtro.", showResetBtn = false, dataAttr = "data-umbra-catalog-idx", limit = 10, withSentinel = false, hasMore = false } = {}) {
  if (!items || items.length === 0) {
    return `
      <div class="empty-state umbra-exp-empty">
        <h2>Sin coincidencias</h2>
        <p>${escapeHtml(emptyMsg)}</p>
        ${showResetBtn ? `<button class="umbra-exp-filter-pill is-active" type="button" data-umbra-reset-filter="1">Mostrar todos</button>` : ""}
      </div>
    `;
  }
  const cards = items
    .slice(0, limit)
    .map((item, idx) => buildUmbraCardHtml(item, idx, dataAttr))
    .join("");
  return `<div class="umbra-exp-catalog-grid">${cards}</div>${withSentinel ? renderUmbraDotsSentinelHtml(hasMore) : ""}`;
}

function getClassicExploreHostWidth(container) {
  if (container?.clientWidth > 0) {
    return Math.min(container.clientWidth - 56, 1280);
  }
  return Math.max(320, (typeof window !== "undefined" ? window.innerWidth : 1200) - 316);
}

function getClassicExploreCols(width) {
  return width >= 980 ? 5 : width >= 740 ? 4 : width >= 520 ? 3 : 2;
}

function buildClassicExploreSectionRowsHtml(items, cols) {
  const rowsHtml = [];
  for (let start = 0; start < items.length; start += cols) {
    const slice = items.slice(start, start + cols);
    const imgAttrs = start > 0 ? 'loading="lazy" decoding="async" data-lazy-cover="1"' : 'decoding="async"';
    const cubbies = slice
      .map((item) => {
        const thumbUrl = item.thumbnailUrl ? buildThumbUrl(item.thumbnailUrl) : "";
        return `
          <button
            class="explore-v2-cubby"
            type="button"
            data-cat-params="${escapeHtml(item.params)}"
            data-cat-title="${escapeHtml(item.title)}"
          >
            <span class="explore-v2-niche">
              <span class="explore-v2-vinyl-stage">
                <img class="explore-v2-vinyl" src="/assets/classic-shelf/parts/artist-v2-vinyl-disc.png" alt="" aria-hidden="true" draggable="false" />
                <span class="explore-v2-sleeve remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                  ${
                    thumbUrl
                      ? `<img ${imgAttrs} data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.title)}" draggable="false" />`
                      : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" draggable="false" />`
                  }
                </span>
              </span>
            </span>
            <span class="explore-v2-plaque-wrap">
              <span class="explore-v2-plaque">
                <span class="explore-v2-plaque-label">${escapeHtml(item.title)}</span>
              </span>
            </span>
          </button>
        `;
      })
      .join("");

    rowsHtml.push(`
      <div class="explore-v2-shelf" style="--exp-cols: ${cols};">
        <div class="explore-v2-plank" aria-hidden="true"></div>
        <div class="explore-v2-grid">${cubbies}</div>
      </div>
    `);
  }
  return rowsHtml.join("");
}

function renderClassicExploreSkeleton(cols) {
  const buildSkelRow = (label) => {
    const cubbies = Array.from({ length: cols }, () => `
      <div class="explore-v2-cubby is-skel" aria-hidden="true">
        <div class="explore-v2-niche">
          <div class="explore-v2-vinyl-stage">
            <div class="explore-v2-sleeve is-skeleton"></div>
          </div>
        </div>
        <div class="explore-v2-plaque-wrap">
          <div class="explore-v2-plaque">
            <span class="skel-bar is-skeleton" style="width:68%;height:9px;margin:0 auto;"></span>
          </div>
        </div>
      </div>
    `).join("");

    return `
      <section class="explore-v2-section">
        <div class="explore-v2-beam">
          <h2 class="explore-v2-beam-plaque">
            <span class="explore-v2-beam-star" aria-hidden="true">★</span>
            <span>${escapeHtml(label)}</span>
            <span class="explore-v2-beam-star" aria-hidden="true">★</span>
          </h2>
        </div>
        <div class="explore-v2-section-rows">
          <div class="explore-v2-shelf" style="--exp-cols: ${cols};">
            <div class="explore-v2-plank" aria-hidden="true"></div>
            <div class="explore-v2-grid">${cubbies}</div>
          </div>
        </div>
      </section>
    `;
  };

  return `
    <div class="explore-v2-cabinet skeleton-section-wrap" aria-busy="true">
      <div class="aether-slow-badge explore-slow-badge ${state.exploreSlow ? "is-visible" : ""}" aria-hidden="true">
        <img src="/assets/aether-icon.svg" alt="" />
      </div>
      <span class="explore-v2-corner tl" aria-hidden="true"></span>
      <span class="explore-v2-corner tr" aria-hidden="true"></span>
      <span class="explore-v2-corner bl" aria-hidden="true"></span>
      <span class="explore-v2-corner br" aria-hidden="true"></span>
      ${buildSkelRow("ESTADOS DE ÁNIMO Y MOMENTOS")}
      ${buildSkelRow("EXPLORAR POR GÉNERO")}
      <div class="explore-v2-base" aria-hidden="true"></div>
    </div>
  `;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderDownloadButton(track) {
  const job = state.downloads.get(track.videoId);
  const alreadySaved = state.savedVideoIds.has(track.videoId);

  if (alreadySaved || job?.status === "completed") {
    return `<button class="btn btn-secondary btn-sm dl-btn done" data-video-id="${escapeHtml(track.videoId)}" disabled>Descargado &#10003;</button>`;
  }
  if (job?.status === "queued") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>En cola...</button>`;
  }
  if (job?.status === "waiting") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Pausa ${escapeHtml(job.eta || "...")}</button>`;
  }
  if (job?.status === "downloading") {
    const pct = Math.round(job.progress || 0);
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Descargando ${pct}%</button>`;
  }
  if (job?.status === "processing") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Procesando...</button>`;
  }
  if (job?.status === "error") {
    return `<button class="btn btn-secondary btn-sm dl-btn error" data-video-id="${escapeHtml(track.videoId)}">Reintentar</button>`;
  }
  return `<button class="btn btn-secondary btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}">Descargar</button>`;
}

function renderCompactDownloadButton(track) {
  const job = state.downloads.get(track.videoId);
  const alreadySaved = state.savedVideoIds.has(track.videoId);
  const vid = escapeHtml(track.videoId);

  if (alreadySaved || job?.status === "completed") {
    return `<button class="dl-btn umbra-row-icon-btn done" type="button" data-video-id="${vid}" aria-label="Descargado" title="Descargado" disabled><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg></button>`;
  }
  if (job?.status === "downloading") {
    const pct = Math.round(job.progress || 0);
    return `<button class="dl-btn umbra-row-icon-btn is-busy" type="button" data-video-id="${vid}" aria-label="Descargando" title="Descargando ${pct}%" disabled><span class="umbra-dl-pct">${pct}%</span></button>`;
  }
  if (job?.status === "queued" || job?.status === "waiting" || job?.status === "processing") {
    return `<button class="dl-btn umbra-row-icon-btn is-busy" type="button" data-video-id="${vid}" aria-label="Preparando descarga" title="Preparando descarga" disabled><span class="umbra-dl-pct">&hellip;</span></button>`;
  }
  if (job?.status === "error") {
    return `<button class="dl-btn umbra-row-icon-btn error" type="button" data-video-id="${vid}" aria-label="Reintentar descarga" title="Reintentar descarga"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg></button>`;
  }
  return `<button class="dl-btn umbra-row-icon-btn" type="button" data-video-id="${vid}" aria-label="Descargar canción" title="Descargar canción"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11" /><path d="M7.5 10.5 12 15l4.5-4.5" /><path d="M4.5 19.5h15" /></svg></button>`;
}

function renderTrackSkeletonRows(count = 6) {
  return Array.from({ length: count }, (_, idx) => `
    <tr class="track-row skel-track-row">
      <td><span class="skel-bar is-skeleton" style="width:16px;height:11px;"></span></td>
      <td>
        <div class="remote-track-cell">
          <div class="skel-thumb is-skeleton"></div>
          <div class="track-primary" style="gap:6px;flex:1;">
            <span class="skel-bar is-skeleton" style="width:${52 + ((idx * 17) % 34)}%;height:12px;"></span>
            <span class="skel-bar is-skeleton" style="width:${32 + ((idx * 13) % 24)}%;height:10px;"></span>
          </div>
        </div>
      </td>
      <td><span class="skel-bar is-skeleton" style="width:${55 + ((idx * 11) % 30)}%;height:11px;"></span></td>
      <td><span class="skel-bar is-skeleton" style="width:36px;height:11px;"></span></td>
      <td><div class="row-actions"><span class="skel-pill sm is-skeleton"></span></div></td>
    </tr>
  `).join("");
}

function renderCatSkeletonGrid(count = 6) {
  return Array.from({ length: count }, () => `<div class="skel-cat-card is-skeleton"></div>`).join("");
}

function renderExplorePlaylistSkeletons(count = 6) {
  return Array.from({ length: count }, (_, idx) => `
    <div class="skel-album-card">
      <div class="skel-album-cover is-skeleton"></div>
      <span class="skel-bar is-skeleton" style="width:${64 + ((idx * 17) % 28)}%;height:12px;"></span>
      <span class="skel-bar is-skeleton" style="width:46%;height:10px;"></span>
    </div>
  `).join("");
}

export function renderRemoteView(container, actions) {
  closeSearchAddPortal();
  cleanupUmbraProgressiveLoader();
  if (activeExploreResizeObserver) {
    activeExploreResizeObserver.disconnect();
    activeExploreResizeObserver = null;
  }
  const isAetherSearch = isAetherSearchTheme();
  const current = getCurrentTrack();
  const q = state.remoteQuery.trim();
  if (q && umbraExploreSubView) {
    umbraExploreSubView = null;
  }
  const resolved = (state.remoteResolvedQuery || "").trim();
  const animateRemoteArrival = Boolean(state.remoteResultsJustLoaded);
  const animateExploreArrival = Boolean(state.exploreJustLoaded);
  if (q && state.remoteResults.length > 0) state.remoteResultsJustLoaded = false;
  if (!q && (state.exploreMoods.length > 0 || state.explorePlaylists.length > 0)) state.exploreJustLoaded = false;
  const subLabel = state.remoteLoading
    ? "Actualizando resultados..."
    : resolved && resolved.toLowerCase() !== q.toLowerCase()
      ? `Mostrando resultados destacados para "${resolved}"`
      : "Géneros, estados de ánimo y listas reales de YouTube Music";

  const isUmbraExplore = usesEditorialViews();
  const isClassicExplore = isClassicShelfTheme();
  let umbraSubHeader = null;
  if (isUmbraExplore && !q) {
    const activeCategoryClean = stripLeadingEmoji(state.exploreActiveTitle || "") || state.exploreActiveTitle || "Selecciones destacadas";
    if (umbraExploreSubView === "featured-releases") {
      if (!state.offlineMode && !state.exploreLoaded && !state.exploreLoading) {
        queueMicrotask(() => actions.loadExploreDiscovery?.());
      }
      umbraSubHeader = {
        crumb: "Novedades y estrenos",
        title: "Novedades y estrenos",
        subtitle: "Lo mejor de 2026 y lanzamientos con tracción reciente; sigue bajando para explorar 2025 y 2024.",
      };
    } else if (umbraExploreSubView === "weekly-releases") {
      umbraSubHeader = {
        crumb: "Novedades de la semana",
        title: "Novedades de la semana",
        subtitle: "Álbumes y discos recientes (excluyendo singles sueltos cuando hay catálogo).",
      };
    } else if (umbraExploreSubView === "albums") {
      umbraSubHeader = {
        crumb: "Álbumes destacados",
        title: "Álbumes destacados",
        subtitle: "Discos completos y selecciones destacadas con diversidad por artista.",
      };
    } else if (umbraExploreSubView === "essentials") {
      umbraSubHeader = {
        crumb: "Más escuchados",
        title: "Más escuchados / Esenciales",
        subtitle: "Reproducciones de tu actividad, éxitos de Top España y favoritos.",
      };
    } else if (umbraExploreSubView === "all-filters") {
      umbraSubHeader = {
        crumb: "Filtros y géneros",
        title: "Filtros y géneros",
        subtitle: "Explora todos los estados de ánimo, momentos y géneros disponibles.",
      };
    } else if (state.exploreActiveParams) {
      umbraSubHeader = {
        crumb: activeCategoryClean,
        title: activeCategoryClean,
        subtitle: "Selecciones y playlists curadas de YouTube Music",
      };
    }
  }
  const hero = isUmbraExplore
    ? umbraSubHeader
      ? `
    <div class="umbra-exp-sticky-bar">
      <nav class="umbra-exp-breadcrumb" aria-label="Navegación de Explorar">
        <button id="umbra-exp-back" class="umbra-exp-breadcrumb-link" type="button">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M19 12H5" />
            <path d="m12 19-7-7 7-7" />
          </svg>
          <span>Explorar</span>
        </button>
        <span class="umbra-exp-breadcrumb-sep" aria-hidden="true">/</span>
        <span class="umbra-exp-breadcrumb-current">${escapeHtml(umbraSubHeader.crumb)}</span>
      </nav>
    </div>
    <header class="umbra-explore-header is-subview">
      <h1 class="umbra-explore-title">${escapeHtml(umbraSubHeader.title)}</h1>
      <p class="umbra-explore-sub">${escapeHtml(umbraSubHeader.subtitle)}</p>
    </header>
  `
      : `
    <header class="umbra-explore-header">
      <span class="umbra-explore-eyebrow">00 // EXPLORAR</span>
      <h1 class="umbra-explore-title">Explorar</h1>
      <p class="umbra-explore-sub">${q ? subLabel : "Estrenos, álbumes destacados y búsquedas recientes en un solo espacio"}</p>
    </header>
  `
    : isClassicExplore
      ? `
    <div class="view-hero">
      <div>
        <h1>Explorar</h1>
        <p>${q ? subLabel : "Descubre música por estado de ánimo, género o escribe arriba para buscar"}</p>
      </div>
    </div>
  `
      : `
    <header class="aether-explore-header">
      <h1 class="aether-explore-title">Explorar</h1>
      <p class="aether-explore-sub">${q ? subLabel : "Descubre música por estado de ánimo, género o escribe arriba para buscar"}</p>
    </header>
  `;

  let bodyHtml = "";

  if (!q) {
    const initialExploreWidth = getClassicExploreHostWidth(container);
    const initialExploreCols = getClassicExploreCols(initialExploreWidth);

    if (state.exploreLoading && state.exploreMoods.length === 0 && state.exploreGenres.length === 0) {
      if (isClassicExplore && !state.exploreActiveParams) {
        bodyHtml += renderClassicExploreSkeleton(initialExploreCols);
      } else if (isUmbraExplore && !state.exploreActiveParams) {
        bodyHtml += `
          <div class="skeleton-section-wrap umbra-exp-skel-wrap">
            <div class="aether-slow-badge explore-slow-badge ${state.exploreSlow ? "is-visible" : ""}" aria-hidden="true">
              <img src="/assets/aether-icon.svg" alt="" />
            </div>
            <section class="umbra-explore-section">
              <div class="umbra-explore-sec-head">
                <h2 class="umbra-explore-sec-label">01 // ENTRADA DESTACADA</h2>
              </div>
              <div class="umbra-exp-skel-banner is-skeleton"></div>
            </section>
            <section class="umbra-explore-section">
              <div class="umbra-explore-sec-head">
                <h2 class="umbra-explore-sec-label">03 // ACCESO RÁPIDO</h2>
              </div>
              <div class="umbra-exp-quick-grid">
                <div class="umbra-exp-skel-quick is-skeleton"></div>
                <div class="umbra-exp-skel-quick is-skeleton"></div>
                <div class="umbra-exp-skel-quick is-skeleton"></div>
              </div>
            </section>
          </div>
        `;
      } else {
        const skelMoods = Array.from({ length: 8 }, () => `<div class="aether-explore-skel-card is-skeleton"></div>`).join("");
        const skelGenres = Array.from({ length: 10 }, () => `<div class="aether-explore-skel-card is-skeleton"></div>`).join("");
        bodyHtml += `
          <div class="skeleton-section-wrap">
            <div class="aether-slow-badge explore-slow-badge ${state.exploreSlow ? "is-visible" : ""}" aria-hidden="true">
              <img src="/assets/aether-icon.svg" alt="" />
            </div>
            <section class="aether-explore-section">
              <div class="aether-explore-sec-head">
                <h2 class="aether-explore-sec-title">Estados de ánimo y momentos</h2>
              </div>
              <div class="aether-explore-grid-moods">${skelMoods}</div>
            </section>
            <section class="aether-explore-section">
              <div class="aether-explore-sec-head">
                <h2 class="aether-explore-sec-title">Explorar por género</h2>
              </div>
              <div class="aether-explore-grid-genres">${skelGenres}</div>
            </section>
          </div>
        `;
      }
    } else if (state.exploreMoods.length === 0 && state.exploreGenres.length === 0) {
      if (state.offlineMode) {
        bodyHtml += `
          <div class="empty-state">
            <h2>Modo sin conexión</h2>
            <p>Explorar requiere conexión a internet. Tu biblioteca local, favoritos y playlists siguen disponibles.</p>
            <button id="explore-reconnect-btn" class="btn btn-primary btn-sm" type="button">Reintentar conexión</button>
          </div>
        `;
      } else {
        bodyHtml += `
          <div class="empty-state">
            <h2>Explorar géneros y ambientes</h2>
            <p>No se pudieron cargar las categorías en este momento.</p>
            <button id="explore-retry-btn" class="btn btn-secondary btn-sm">Reintentar</button>
          </div>
        `;
      }
    } else {
      const renderChipGroup = (label, items) => {
        if (!items || items.length === 0) return "";
        const chips = items
          .map((item) => {
            const active = item.params === state.exploreActiveParams;
            return `<button class="explore-chip ${active ? "active" : ""}" data-cat-params="${escapeHtml(item.params)}" data-cat-title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</button>`;
          })
          .join("");
        return `
          <div class="explore-group">
            <div class="home-section-label">${label}</div>
            <div class="explore-chips">${chips}</div>
          </div>
        `;
      };

      if (!state.exploreActiveParams) {
        if (isClassicExplore) {
          const buildClassicSec = (key, label, items) => {
            if (!items || items.length === 0) return "";
            return `
              <section class="explore-v2-section" data-exp-sec="${key}" aria-label="${escapeHtml(label)}">
                <div class="explore-v2-beam">
                  <h2 class="explore-v2-beam-plaque">
                    <span class="explore-v2-beam-star" aria-hidden="true">★</span>
                    <span>${escapeHtml(label.toUpperCase())}</span>
                    <span class="explore-v2-beam-star" aria-hidden="true">★</span>
                  </h2>
                </div>
                <div class="explore-v2-section-rows">${buildClassicExploreSectionRowsHtml(items, initialExploreCols)}</div>
              </section>
            `;
          };

          bodyHtml += `
            <div class="explore-v2-cabinet ${animateExploreArrival ? "content-crossfade" : ""}">
              <span class="explore-v2-corner tl" aria-hidden="true"></span>
              <span class="explore-v2-corner tr" aria-hidden="true"></span>
              <span class="explore-v2-corner bl" aria-hidden="true"></span>
              <span class="explore-v2-corner br" aria-hidden="true"></span>
              ${buildClassicSec("moods", "Estados de ánimo y momentos", state.exploreMoods)}
              ${buildClassicSec("genres", "Explorar por género", state.exploreGenres)}
              <div class="explore-v2-base" aria-hidden="true"></div>
            </div>
          `;
        } else if (isUmbraExplore) {
          const umbraData = collectUmbraExploreData();
          container._umbraLoaderConfig = null;
          if (
            umbraExploreSubView === "featured-releases" ||
            umbraExploreSubView === "weekly-releases" ||
            umbraExploreSubView === "albums" ||
            umbraExploreSubView === "essentials"
          ) {
            const curYear = Math.max(2026, new Date().getFullYear());
            const novedadesMinYear = curYear - 2;
            const followedNameSetSub = getFollowedArtistNameSet();
            const metaMap = {
              "featured-releases": {
                code: "01 // NOVEDADES & ESTRENOS",
                subtitle: "Lanzamientos de 2026 primero; al bajar se añaden 2025 y 2024.",
                badge: "",
                items: umbraData.releases2026,
                deferredTiers: [
                  { yearBucket: curYear - 1, items: umbraData.releases2025 },
                  { yearBucket: novedadesMinYear, items: umbraData.releases2024 },
                ],
                ctxKey: "featured-releases",
                filters: [
                  { id: "all", label: "Todos" },
                  { id: "album", label: "Álbumes" },
                  { id: "single", label: "Singles" },
                ],
                predicate: (it, f) => {
                  if (!isArtistReleaseItem(it, { followedNameSet: followedNameSetSub, allowTracks: true })) return false;
                  const yr = parseUmbraReleaseYear(it.year);
                  if (yr > 0 && yr < novedadesMinYear) return false;
                  if (f === "all") return true;
                  const t = String(it.type || "").toLowerCase();
                  if (f === "album") return t.includes("álbum") || t.includes("album") || t === "ep";
                  if (f === "single") return t.includes("single");
                  return true;
                },
              },
              "weekly-releases": {
                code: "03 // NOVEDADES DE LA SEMANA",
                subtitle: "Álbumes y discos recientes (excluyendo singles sueltos cuando hay catálogo).",
                badge: umbraData.weeklyWindowLabel || "Ventana activa: esta semana",
                items: umbraData.weeklyReleases,
                ctxKey: "weekly-releases",
                filters: [
                  { id: "all", label: "Todos" },
                  { id: "album", label: "Álbumes" },
                ],
                predicate: (it, f) => {
                  if (!isArtistReleaseItem(it, { followedNameSet: followedNameSetSub, allowTracks: false })) return false;
                  const yr = parseUmbraReleaseYear(it.year);
                  if (yr > 0 && yr < curYear - 1) return false;
                  const t = String(it.type || "").toLowerCase();
                  if (f === "album") return t.includes("álbum") || t.includes("album") || t === "ep";
                  return t !== "single";
                },
              },
              albums: {
                code: "03 // ÁLBUMES DESTACADOS",
                subtitle: "Discos completos de artistas con diversidad y lanzamientos de fondo de catálogo.",
                badge: "",
                items: umbraData.albums,
                ctxKey: "albums",
                filters: [
                  { id: "all", label: "Todos" },
                  { id: "album", label: "Álbumes" },
                ],
                predicate: (it, f) => {
                  if (!isArtistReleaseItem(it, { followedNameSet: followedNameSetSub, allowTracks: false })) return false;
                  if (f === "all") return true;
                  const t = String(it.type || "").toLowerCase();
                  if (f === "album") return t.includes("álbum") || t.includes("album") || t === "ep";
                  return true;
                },
              },
              essentials: {
                code: "03 // MÁS ESCUCHADOS / ESENCIALES",
                subtitle: "Reproducciones de tu actividad, éxitos de Top España y favoritos.",
                badge: "",
                items: umbraData.essentials,
                ctxKey: "essentials",
                filters: [
                  { id: "all", label: "Todos" },
                  { id: "pulse", label: "Tu actividad" },
                  { id: "chart", label: "Top España" },
                  { id: "favorites", label: "Favoritos" },
                ],
                predicate: (it, f) =>
                  isArtistReleaseItem(it, { followedNameSet: followedNameSetSub, allowTracks: true }) &&
                  (f === "all" || it.bucket === f),
              },
            };
            const curMeta = metaMap[umbraExploreSubView];
            const filteredItems = curMeta.items.filter((it) => curMeta.predicate(it, umbraSubViewFilter));
            const filteredDeferredTiers = Array.isArray(curMeta.deferredTiers)
              ? curMeta.deferredTiers.map((tier) => ({
                  yearBucket: tier.yearBucket,
                  items: (tier.items || []).filter((it) => curMeta.predicate(it, umbraSubViewFilter)),
                }))
              : null;
            const hasDeferredItems = Boolean(filteredDeferredTiers && filteredDeferredTiers.some((t) => t.items.length > 0));
            const subFiltersHtml = curMeta.filters
              .map(
                (flt) => `<button class="umbra-exp-filter-pill${umbraSubViewFilter === flt.id ? " is-active" : ""}" type="button" data-umbra-subfilter="${flt.id}">${escapeHtml(flt.label)}</button>`
              )
              .join("");
            bodyHtml += `
              <section class="umbra-explore-section ${animateExploreArrival ? "content-crossfade" : ""}">
                <div class="umbra-explore-sec-head">
                  <h2 class="umbra-explore-sec-label">${curMeta.code}</h2>
                  ${curMeta.badge ? `<span class="umbra-exp-window-badge">${escapeHtml(curMeta.badge)}</span>` : ""}
                </div>
                <div class="umbra-exp-filter-pills">${subFiltersHtml}</div>
                ${renderUmbraCatalogGrid(filteredItems, {
                  emptyMsg: "No hay lanzamientos en esta subcategoría todavía.",
                  showResetBtn: umbraSubViewFilter !== "all",
                  dataAttr: "data-umbra-item-idx",
                  limit: 10,
                  withSentinel: true,
                  hasMore: filteredItems.length > 10 || hasDeferredItems || getUmbraWavesForContext(curMeta.ctxKey).length > 0,
                })}
              </section>
            `;
            container._umbraSubViewItems = filteredItems;
            container._umbraLoaderConfig = {
              items: filteredItems,
              dataAttr: "data-umbra-item-idx",
              ctxKey: curMeta.ctxKey,
              deferredTiers: filteredDeferredTiers,
              filterPredicate: (it) => curMeta.predicate(it, umbraSubViewFilter),
            };
          } else if (umbraExploreSubView === "all-filters") {
            const renderFilterGroup = (code, label, list) => {
              if (!list || list.length === 0) return "";
              const pills = list
                .map((item) => {
                  const cleanTitle = stripLeadingEmoji(item.title) || item.title;
                  return `<button class="umbra-exp-filter-pill" type="button" data-cat-params="${escapeHtml(item.params)}" data-cat-title="${escapeHtml(cleanTitle)}">${escapeHtml(cleanTitle)}</button>`;
                })
                .join("");
              return `
                <div class="umbra-exp-filter-group">
                  <h3 class="umbra-explore-sec-label">${code} // ${escapeHtml(label)}</h3>
                  <div class="umbra-exp-filter-pills">${pills}</div>
                </div>
              `;
            };
            bodyHtml += `
              <section class="umbra-explore-section">
                ${renderFilterGroup("04A", "ESTADOS DE ÁNIMO Y MOMENTOS", state.exploreMoods)}
                ${renderFilterGroup("04B", "GÉNEROS", state.exploreGenres)}
              </section>
              <section class="umbra-explore-section">
                <div class="umbra-explore-sec-head">
                  <h2 class="umbra-explore-sec-label">04 // CATÁLOGO DISPONIBLE</h2>
                </div>
                ${renderUmbraCatalogGrid(umbraData.allCatalog, {
                  emptyMsg: "Abre Principal o selecciona un género para descubrir música.",
                  showResetBtn: false,
                  dataAttr: "data-umbra-catalog-idx",
                  limit: 10,
                  withSentinel: true,
                  hasMore: umbraData.allCatalog.length > 10 || getUmbraWavesForContext("catalog").length > 0,
                })}
              </section>
            `;
            container._umbraCatalogItems = umbraData.allCatalog;
            container._umbraLoaderConfig = {
              items: umbraData.allCatalog,
              dataAttr: "data-umbra-catalog-idx",
              ctxKey: "catalog",
              filterPredicate: null,
            };
          } else {
            const history = Array.isArray(state.searchHistory) ? state.searchHistory.slice(0, 8) : [];
            const searchIconSvg = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>`;
            const historyBodyHtml =
              history.length > 0
                ? history
                    .map(
                      (term) => `
                        <button class="umbra-exp-history-chip" type="button" data-umbra-search-term="${escapeHtml(term)}">
                          ${searchIconSvg}
                          <span>${escapeHtml(term)}</span>
                        </button>
                      `
                    )
                    .join("")
                : `<span class="umbra-exp-history-empty">Tus búsquedas recientes aparecerán aquí</span>`;

            const filterCandidates = [
              ...(state.exploreMoods || []).slice(0, 5),
              ...(state.exploreGenres || []).slice(0, 6),
            ];
            const filterPillsHtml = [
              `<button class="umbra-exp-filter-pill is-active" type="button" data-umbra-filter-all="1">Todos</button>`,
              ...filterCandidates.map((item) => {
                const cleanTitle = stripLeadingEmoji(item.title) || item.title;
                return `<button class="umbra-exp-filter-pill" type="button" data-cat-params="${escapeHtml(item.params)}" data-cat-title="${escapeHtml(cleanTitle)}">${escapeHtml(cleanTitle)}</button>`;
              }),
            ].join("");

            bodyHtml += `
              <section class="umbra-explore-section ${animateExploreArrival ? "content-crossfade" : ""}">
                <div class="umbra-explore-sec-head">
                  <h2 class="umbra-explore-sec-label">01 // ENTRADA DESTACADA</h2>
                </div>
                <div id="umbra-exp-featured-banner" class="umbra-exp-featured-banner" role="button" tabindex="0" aria-label="Abrir Novedades y estrenos">
                  <div class="umbra-exp-featured-copy">
                    <span class="umbra-exp-featured-kicker">Selección editorial</span>
                    <h3 class="umbra-exp-featured-title">NOVEDADES &amp; ESTRENOS</h3>
                    <p class="umbra-exp-featured-sub">Los lanzamientos más recientes de artistas globales y de tu rotación, listos para reproducir.</p>
                    <button id="umbra-exp-enter-releases" class="umbra-exp-hero-cta" type="button">
                      <span>Entrar &rarr;</span>
                    </button>
                  </div>
                  ${renderUmbraCollageHtml(umbraData.heroCovers, "umbra-exp-hero-collage", 3)}
                </div>
              </section>

              <section class="umbra-explore-section">
                <div class="umbra-explore-sec-head">
                  <h2 class="umbra-explore-sec-label">02 // BÚSQUEDAS RECIENTES</h2>
                  ${
                    history.length > 0
                      ? `<button id="umbra-exp-clear-history" class="umbra-explore-see-all" type="button">Borrar historial</button>`
                      : ""
                  }
                </div>
                <div class="umbra-exp-history-row">${historyBodyHtml}</div>
              </section>

              <section class="umbra-explore-section">
                <div class="umbra-explore-sec-head">
                  <h2 class="umbra-explore-sec-label">03 // ACCESO RÁPIDO</h2>
                </div>
                <div class="umbra-exp-quick-grid">
                  <button class="umbra-exp-quick-card" type="button" data-umbra-subview="weekly-releases">
                    <div class="umbra-exp-quick-copy">
                      <span class="umbra-exp-quick-title">Novedades de la semana</span>
                      <span class="umbra-exp-quick-desc">Álbumes y discos de las últimas semanas.</span>
                      <span class="umbra-exp-quick-link">Ver todos &rarr;</span>
                    </div>
                    ${renderUmbraCollageHtml(umbraData.quickRelCovers, "umbra-exp-mini-collage", 2)}
                  </button>
                  <button class="umbra-exp-quick-card" type="button" data-umbra-subview="albums">
                    <div class="umbra-exp-quick-copy">
                      <span class="umbra-exp-quick-title">Álbumes destacados</span>
                      <span class="umbra-exp-quick-desc">Lanzamientos completos seleccionados para ti.</span>
                      <span class="umbra-exp-quick-link">Ver todos &rarr;</span>
                    </div>
                    ${renderUmbraCollageHtml(umbraData.quickAlbCovers, "umbra-exp-mini-collage", 2)}
                  </button>
                  <button class="umbra-exp-quick-card" type="button" data-umbra-subview="essentials">
                    <div class="umbra-exp-quick-copy">
                      <span class="umbra-exp-quick-title">Más escuchados / Esenciales</span>
                      <span class="umbra-exp-quick-desc">Grandes discos, temas y singles de referencia.</span>
                      <span class="umbra-exp-quick-link">Ver todos &rarr;</span>
                    </div>
                    ${renderUmbraCollageHtml(umbraData.quickEssCovers, "umbra-exp-mini-collage", 2)}
                  </button>
                </div>
              </section>

              <section class="umbra-explore-section">
                <div class="umbra-explore-sec-head">
                  <h2 class="umbra-explore-sec-label">04 // FILTROS Y GÉNEROS</h2>
                  <button id="umbra-exp-all-filters" class="umbra-explore-see-all" type="button">Ver todo</button>
                </div>
                <div class="umbra-exp-filter-pills">${filterPillsHtml}</div>
                ${renderUmbraCatalogGrid(umbraData.allCatalog, {
                  emptyMsg: "Aún no hay catálogo cargado. Pulsa en un género o abre Principal.",
                  showResetBtn: false,
                  dataAttr: "data-umbra-catalog-idx",
                  limit: 10,
                  withSentinel: true,
                  hasMore: umbraData.allCatalog.length > 10 || getUmbraWavesForContext("catalog").length > 0,
                })}
              </section>
            `;
            container._umbraCatalogItems = umbraData.allCatalog;
            container._umbraLoaderConfig = {
              items: umbraData.allCatalog,
              dataAttr: "data-umbra-catalog-idx",
              ctxKey: "catalog",
              filterPredicate: null,
            };
          }
        } else {
          const renderAetherExploreSection = (secKey, label, items, defaultLimit, gridClass) => {
            if (!items || items.length === 0) return "";
            const canExpand = items.length > defaultLimit;
            const expanded = Boolean(aetherExploreExpanded[secKey]);
            const visibleItems = canExpand && !expanded ? items.slice(0, defaultLimit) : items;
            const actionLabel = canExpand && expanded ? "Mostrar menos" : "Ver todo";

            const cards = visibleItems
              .map((item, idx) => {
                const thumbUrl = item.thumbnailUrl ? buildThumbUrl(item.thumbnailUrl) : "";
                const imgAttrs = idx >= 4 ? 'loading="lazy" decoding="async" data-lazy-cover="1"' : 'decoding="async"';
                const artHtml = thumbUrl
                  ? `<span class="aether-explore-card-art remote-img-box is-skeleton"><img ${imgAttrs} data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="" draggable="false" /></span>`
                  : `<span class="aether-explore-card-art remote-img-box is-fallback is-loaded"><img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" draggable="false" /></span>`;
                return `
                  <button
                    class="explore-cat-card aether-explore-card"
                    type="button"
                    data-cat-params="${escapeHtml(item.params)}"
                    data-cat-title="${escapeHtml(item.title)}"
                  >
                    <span class="aether-explore-card-title">${escapeHtml(item.title)}</span>
                    ${artHtml}
                  </button>
                `;
              })
              .join("");

            return `
              <section class="aether-explore-section ${animateExploreArrival ? "content-crossfade" : ""}" data-aether-exp-sec="${secKey}">
                <div class="aether-explore-sec-head">
                  <h2 class="aether-explore-sec-title">${escapeHtml(label)}</h2>
                  <button
                    class="aether-explore-see-all"
                    type="button"
                    data-aether-see-all="${secKey}"
                    aria-expanded="${expanded ? "true" : "false"}"
                  >${actionLabel}</button>
                </div>
                <div class="${gridClass}">${cards}</div>
              </section>
            `;
          };

          bodyHtml += renderAetherExploreSection(
            "moods",
            "Estados de ánimo y momentos",
            state.exploreMoods,
            8,
            "aether-explore-grid-moods"
          );
          bodyHtml += renderAetherExploreSection(
            "genres",
            "Explorar por género",
            state.exploreGenres,
            10,
            "aether-explore-grid-genres"
          );
        }
      } else if (isUmbraExplore) {
        const allCats = [
          ...(state.exploreMoods || []).slice(0, 5),
          ...(state.exploreGenres || []).slice(0, 6),
        ];
        const pills = [
          `<button id="explore-clear-filter" class="umbra-exp-filter-pill" type="button">Todos</button>`,
          ...allCats.map((item) => {
            const active = item.params === state.exploreActiveParams;
            const cleanTitle = stripLeadingEmoji(item.title) || item.title;
            return `<button class="umbra-exp-filter-pill${active ? " is-active" : ""}" type="button" data-cat-params="${escapeHtml(item.params)}" data-cat-title="${escapeHtml(cleanTitle)}">${escapeHtml(cleanTitle)}</button>`;
          }),
        ].join("");
        bodyHtml += `
          <div class="umbra-exp-filter-pills">${pills}</div>
        `;

        const activeTitle = stripLeadingEmoji(state.exploreActiveTitle || "") || state.exploreActiveTitle || "Selecciones destacadas";
        if (state.exploreLoading && state.explorePlaylists.length === 0) {
          const skelCards = Array.from({ length: 10 }, () => `<div class="umbra-exp-skel-card is-skeleton"></div>`).join("");
          bodyHtml += `
            <section class="umbra-explore-section skeleton-section-wrap">
              <div class="aether-slow-badge explore-slow-badge ${state.exploreSlow ? "is-visible" : ""}" aria-hidden="true">
                <img src="/assets/aether-icon.svg" alt="" />
              </div>
              <div class="umbra-explore-sec-label">04 // ${escapeHtml(activeTitle.toUpperCase())}</div>
              <div class="umbra-exp-catalog-grid">${skelCards}</div>
            </section>
          `;
        } else if (state.explorePlaylists.length > 0) {
          const mappedPls = state.explorePlaylists
            .map((pl, origIdx) => {
              const norm = normalizeUmbraCatalogItem(pl, {
                kind: "playlist",
                type: "Playlist",
                artist: pl.description || "Selección curada",
              });
              return norm ? { ...norm, _expIdx: origIdx } : null;
            })
            .filter((pl) => pl && isAllowedUmbraCatalogItem(pl));
          bodyHtml += `
            <section class="umbra-explore-section ${animateExploreArrival ? "content-crossfade" : ""}">
              <div class="umbra-explore-sec-head">
                <h2 class="umbra-explore-sec-label">04 // ${escapeHtml(activeTitle.toUpperCase())}</h2>
              </div>
              ${renderUmbraCatalogGrid(mappedPls, {
                emptyMsg: "No hay playlists para esta categoría.",
                showResetBtn: true,
                dataAttr: "data-exp-idx",
                limit: 10,
                withSentinel: true,
                hasMore: true,
              })}
            </section>
          `;
          container._umbraCatalogItems = mappedPls;
          container._umbraLoaderConfig = {
            items: mappedPls,
            dataAttr: "data-umbra-catalog-idx",
            ctxKey: `cat:${activeTitle}`,
            customWaves: [
              { key: `cat-alb-${activeTitle.toLowerCase()}`, query: `${activeTitle} album`, prefer: "albums" },
              { key: `cat-hits-${activeTitle.toLowerCase()}`, query: `${activeTitle} hits 2026`, prefer: "mixed" },
              { key: `cat-rel-${activeTitle.toLowerCase()}`, query: `${activeTitle} new releases`, prefer: "mixed" },
            ],
            filterPredicate: null,
          };
        } else {
          bodyHtml += `
            <section class="umbra-explore-section">
              <div class="umbra-explore-sec-head">
                <h2 class="umbra-explore-sec-label">04 // ${escapeHtml(activeTitle.toUpperCase())}</h2>
              </div>
              <div class="empty-state umbra-exp-empty">
                <h2>Sin resultados en "${escapeHtml(activeTitle)}"</h2>
                <p>Prueba otro estado de ánimo o género, o vuelve a la vista completa.</p>
                <button class="umbra-exp-filter-pill is-active" type="button" data-umbra-reset-filter="1">Volver a Todos</button>
              </div>
            </section>
          `;
        }
      } else {
        bodyHtml += `
          <div class="explore-filter-bar">
            <button id="explore-clear-filter" class="btn btn-ghost btn-sm" type="button">
              &larr; Ver todos los géneros y momentos
            </button>
          </div>
        `;
        bodyHtml += renderChipGroup("Estados de ánimo y momentos", state.exploreMoods);
        bodyHtml += renderChipGroup("Géneros", state.exploreGenres);

        const activeTitle = state.exploreActiveTitle || "Selecciones destacadas";
        if (state.exploreLoading && state.explorePlaylists.length === 0) {
          bodyHtml += `
            <div class="explore-group skeleton-section-wrap">
              <div class="aether-slow-badge explore-slow-badge ${state.exploreSlow ? "is-visible" : ""}" aria-hidden="true">
                <img src="/assets/aether-icon.svg" alt="" />
              </div>
              <div class="home-section-label">${escapeHtml(activeTitle)}</div>
              <div class="explore-playlists-grid">${renderExplorePlaylistSkeletons(6)}</div>
            </div>
          `;
        } else if (state.explorePlaylists.length > 0) {
          const plCards = state.explorePlaylists
            .map((pl, idx) => {
              const thumb = pl.thumbnailUrl ? buildThumbUrl(pl.thumbnailUrl) : "";
              return `
                <button class="album-card explore-pl-card" data-exp-idx="${idx}">
                  <div class="album-cover-wrap">
                    <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                      ${thumb ? `<img data-remote-img="1" src="${escapeHtml(thumb)}" alt="${escapeHtml(pl.title)}" />` : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`}
                    </div>
                    <span class="rec-play-pill" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    </span>
                  </div>
                  <div class="album-title">${escapeHtml(pl.title)}</div>
                  <div class="album-sub">${escapeHtml(pl.description || "Selección curada")}</div>
                </button>
              `;
            })
            .join("");
          bodyHtml += `
            <div class="explore-group ${animateExploreArrival ? "content-crossfade" : ""}">
              <div class="home-section-label">${escapeHtml(activeTitle)}</div>
              <div class="explore-playlists-grid">${plCards}</div>
              ${renderRemoteSentinelHtml("explore-load-sentinel", !state.offlineMode)}
            </div>
          `;
        }
      }
    }

    const exploreContent = hero + bodyHtml;
    container.innerHTML = isUmbraExplore
      ? `<div class="umbra-explore-view${umbraSubHeader ? " is-subview" : ""}">${exploreContent}</div>`
      : isClassicExplore
        ? exploreContent
        : `<div class="aether-explore-view">${exploreContent}</div>`;
    bindRemoteImages(container, {
      eager: Boolean(isUmbraExplore && (umbraExploreSubView || state.exploreActiveParams)),
    });
    container.querySelectorAll("[data-aether-see-all]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const secKey = btn.dataset.aetherSeeAll;
        const pool = secKey === "genres" ? state.exploreGenres : state.exploreMoods;
        const limit = secKey === "genres" ? 10 : 8;
        if (Array.isArray(pool) && pool.length > limit) {
          aetherExploreExpanded[secKey] = !aetherExploreExpanded[secKey];
          renderRemoteView(container, actions);
        } else if (Array.isArray(pool) && pool[0]) {
          actions.selectExploreCategory(pool[0].params, pool[0].title);
        }
      });
    });
    const openFeaturedReleases = () => {
      umbraExploreSubView = "featured-releases";
      umbraSubViewFilter = "all";
      renderRemoteView(container, actions);
      const vc = document.getElementById("view-container");
      if (vc) vc.scrollTop = 0;
    };
    const featuredBanner = container.querySelector("#umbra-exp-featured-banner");
    featuredBanner?.addEventListener("click", (ev) => {
      if (ev.target.closest("#umbra-exp-enter-releases")) return;
      openFeaturedReleases();
    });
    featuredBanner?.addEventListener("keydown", (ev) => {
      if (ev.target !== featuredBanner) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openFeaturedReleases();
      }
    });
    container.querySelector("#umbra-exp-enter-releases")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openFeaturedReleases();
    });
    container.querySelector("#umbra-exp-all-filters")?.addEventListener("click", () => {
      umbraExploreSubView = "all-filters";
      umbraSubViewFilter = "all";
      renderRemoteView(container, actions);
      const vc = document.getElementById("view-container");
      if (vc) vc.scrollTop = 0;
    });
    container.querySelectorAll("[data-umbra-subview]").forEach((btn) => {
      btn.addEventListener("click", () => {
        umbraExploreSubView = btn.dataset.umbraSubview || null;
        umbraSubViewFilter = "all";
        renderRemoteView(container, actions);
        const vc = document.getElementById("view-container");
        if (vc) vc.scrollTop = 0;
      });
    });
    container.querySelectorAll("[data-umbra-subfilter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        umbraSubViewFilter = btn.dataset.umbraSubfilter || "all";
        renderRemoteView(container, actions);
      });
    });
    container.querySelectorAll("[data-umbra-reset-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        umbraSubViewFilter = "all";
        if (state.exploreActiveParams) {
          actions.clearExploreCategory();
        } else {
          renderRemoteView(container, actions);
        }
      });
    });
    container.querySelector("#umbra-exp-back")?.addEventListener("click", () => {
      umbraExploreSubView = null;
      umbraSubViewFilter = "all";
      if (state.exploreActiveParams) {
        actions.clearExploreCategory();
      } else {
        renderRemoteView(container, actions);
      }
      const vc = document.getElementById("view-container");
      if (vc) vc.scrollTop = 0;
    });
    container.querySelector("#umbra-exp-clear-history")?.addEventListener("click", () => {
      clearSearchHistory();
      renderRemoteView(container, actions);
    });
    container.querySelectorAll("[data-umbra-search-term]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const term = chip.dataset.umbraSearchTerm || "";
        if (!term) return;
        const input = document.getElementById("global-search-input");
        const clearBtn = document.getElementById("btn-search-clear");
        if (input) input.value = term;
        state.filterQuery = term;
        clearBtn?.classList.toggle("hidden", term.length === 0);
        umbraExploreSubView = null;
        umbraSubViewFilter = "all";
        actions.searchRemote(term);
      });
    });
    const activateUmbraCatalogItem = (list, idx) => {
      const item = (list || [])[idx];
      if (!item) return;
      if (item.browseId) {
        actions.openAlbum(item, item.artist ? { name: item.artist } : null);
      } else if (item.playlistId && item.kind === "playlist") {
        actions.playExplorePlaylist(item);
      } else if (item.kind === "track" || item.videoId) {
        const playable = (list || []).filter((x) => x && (x.kind === "track" || x.videoId));
        const startIdx = Math.max(0, playable.indexOf(item));
        actions.playList(playable, startIdx, "Explorar · Umbra");
      } else if (item.kind === "rec" || item.query || item.playlistId) {
        actions.playRecommendation?.(item);
      }
    };
    container.querySelectorAll("[data-umbra-item-idx]").forEach((card) => {
      card.addEventListener("click", () => {
        activateUmbraCatalogItem(container._umbraSubViewItems || [], Number(card.dataset.umbraItemIdx));
      });
    });
    container.querySelectorAll("[data-umbra-catalog-idx]").forEach((card) => {
      card.addEventListener("click", () => {
        activateUmbraCatalogItem(container._umbraCatalogItems || [], Number(card.dataset.umbraCatalogIdx));
      });
    });
    container.querySelectorAll(".umbra-exp-sub-card[data-exp-idx]").forEach((card) => {
      card.addEventListener("click", () => {
        const pl = state.explorePlaylists[Number(card.dataset.expIdx)];
        if (pl) actions.playExplorePlaylist(pl);
      });
    });
    if (isUmbraExplore && container._umbraLoaderConfig) {
      const cfg = container._umbraLoaderConfig;
      const gridEl = container.querySelector(".umbra-exp-catalog-grid");
      const sentinelEl = container.querySelector("#umbra-exp-load-sentinel");
      if (gridEl && sentinelEl) {
        attachUmbraProgressiveLoader({
          gridEl,
          sentinelEl,
          items: cfg.items,
          dataAttr: cfg.dataAttr,
          ctxKey: cfg.ctxKey,
          customWaves: cfg.customWaves || null,
          filterPredicate: cfg.filterPredicate,
          deferredTiers: cfg.deferredTiers || null,
          onActivate: activateUmbraCatalogItem,
          initialCount: 10,
          batchSize: 10,
        });
      }
      container._umbraLoaderConfig = null;
    }
    if (!isUmbraExplore && state.exploreActiveParams && state.explorePlaylists.length > 0) {
      const catGridEl = container.querySelector(".explore-playlists-grid");
      const catSentinelEl = container.querySelector("#explore-load-sentinel");
      if (catGridEl && catSentinelEl) {
        attachExploreCategoryInfiniteLoader({
          gridEl: catGridEl,
          sentinelEl: catSentinelEl,
          existingPlaylists: state.explorePlaylists,
          categoryTitle: state.exploreActiveTitle || "Música",
          actions,
        });
      }
    }
    container.querySelector("#explore-retry-btn")?.addEventListener("click", () => {
      actions.loadExploreDiscovery(true);
    });
    container.querySelector("#explore-reconnect-btn")?.addEventListener("click", () => {
      actions.reconnectOnline?.();
    });
    container.querySelector("#explore-clear-filter")?.addEventListener("click", () => {
      umbraExploreSubView = null;
      actions.clearExploreCategory();
    });
    container.querySelectorAll(".explore-chip, .explore-cat-card, .umbra-exp-filter-pill[data-cat-params]").forEach((chip) => {
      chip.addEventListener("click", () => {
        umbraExploreSubView = null;
        actions.selectExploreCategory(chip.dataset.catParams, chip.dataset.catTitle);
      });
    });

    const cabinet = container.querySelector(".explore-v2-cabinet");
    if (cabinet && !state.exploreActiveParams) {
      cabinet.addEventListener("click", (ev) => {
        const btn = ev.target.closest(".explore-v2-cubby");
        if (!btn || btn.classList.contains("is-skel")) return;
        actions.selectExploreCategory(btn.dataset.catParams, btn.dataset.catTitle);
      });

      if (typeof ResizeObserver !== "undefined" && (state.exploreMoods.length > 0 || state.exploreGenres.length > 0)) {
        const secState = new Map([
          ["moods", { items: state.exploreMoods, cols: initialExploreCols }],
          ["genres", { items: state.exploreGenres, cols: initialExploreCols }],
        ]);
        const ro = new ResizeObserver((entries) => {
          if (!cabinet.isConnected) {
            ro.disconnect();
            if (activeExploreResizeObserver === ro) activeExploreResizeObserver = null;
            return;
          }
          const w = entries[0]?.contentRect?.width || cabinet.clientWidth;
          const nextCols = getClassicExploreCols(w);
          for (const [key, info] of secState.entries()) {
            if (!info.items || info.items.length === 0) continue;
            if (nextCols !== info.cols) {
              info.cols = nextCols;
              const rowsEl = cabinet.querySelector(`.explore-v2-section[data-exp-sec="${key}"] .explore-v2-section-rows`);
              if (rowsEl) {
                rowsEl.innerHTML = buildClassicExploreSectionRowsHtml(info.items, nextCols);
                bindRemoteImages(rowsEl);
              }
            }
          }
        });
        ro.observe(cabinet);
        activeExploreResizeObserver = ro;
      }
    }
    container.querySelectorAll(".explore-pl-card").forEach((card) => {
      card.addEventListener("click", () => {
        const pl = state.explorePlaylists[Number(card.dataset.expIdx)];
        if (pl) actions.playExplorePlaylist(pl);
      });
    });
    return;
  }

  if (state.remoteError) {
    bodyHtml += `
      <div class="error-banner">
        <span>${escapeHtml(state.remoteError)}</span>
        <button id="remote-retry-btn" class="btn btn-secondary btn-sm">Reintentar</button>
      </div>
    `;
  }

  // Matching local tracks if user has a query
  const topArtist = state.remoteTopArtist;
  if (topArtist && topArtist.name && q.length >= 2) {
    const artThumb = topArtist.thumbnailUrl ? buildThumbUrl(topArtist.thumbnailUrl) : "";
    bodyHtml += `
      <div class="search-artist-wrap ${animateRemoteArrival ? "content-crossfade" : ""}">
        <div class="sug-section-label">Artista principal</div>
        <div class="search-artist-card${isAetherSearch ? " is-aether-search-card" : ""}" role="button" tabindex="0" id="remote-top-artist-card">
          ${isAetherSearch && artThumb ? `<div class="search-artist-backdrop" style="background-image:url('${escapeHtml(artThumb)}')" aria-hidden="true"></div>` : ""}
          <div class="search-artist-avatar remote-img-box ${artThumb ? "is-skeleton" : "is-fallback is-loaded"}">
            ${
              artThumb
                ? `<img data-remote-img="1" src="${escapeHtml(artThumb)}" alt="${escapeHtml(topArtist.name)}" />`
                : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
            }
          </div>
          <div class="search-artist-meta">
            <span class="search-artist-tag">Perfil de artista</span>
            <h2 class="search-artist-name">${escapeHtml(topArtist.name)}</h2>
            ${topArtist.subscribers ? `<p class="search-artist-sub">${escapeHtml(topArtist.subscribers)} suscriptores</p>` : `<p class="search-artist-sub">Abrir canciones y álbumes</p>`}
          </div>
          <div class="search-artist-actions">
            <button id="btn-top-artist-play" class="btn btn-primary btn-sm" type="button">
              ${isAetherSearch ? `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg><span>Reproducir</span>` : "Reproducir"}
            </button>
            <button id="btn-top-artist-open" class="btn btn-secondary btn-sm" type="button">Ver perfil</button>
          </div>
        </div>
      </div>
    `;
  }

  const localMatches = q.length >= 2
    ? state.tracks.filter(
        (t) =>
          (t.title || "").toLowerCase().includes(q.toLowerCase()) ||
          (t.artist || "").toLowerCase().includes(q.toLowerCase()) ||
          (t.album || "").toLowerCase().includes(q.toLowerCase())
      ).slice(0, 5)
    : [];

  if (localMatches.length > 0) {
    const localRows = localMatches
      .map((track, idx) => {
        const isPlaying = current && !current.isRemote && current.id === track.id;
        return `
          <tr class="track-row local-match-row ${isPlaying ? "playing" : ""}" data-local-idx="${idx}">
            <td>${isPlaying ? "&#9654;" : idx + 1}</td>
            <td>
              <div class="track-primary">
                <span class="track-name">${escapeHtml(track.title)}</span>
                <span class="track-sub">${escapeHtml(track.artist)}</span>
              </div>
            </td>
            <td>${escapeHtml(track.album || "Biblioteca local")}</td>
            <td><span class="format-badge">${escapeHtml(track.format || "LOCAL")}</span></td>
            <td>${formatTime(track.durationSec)}</td>
            <td>
              <div class="row-actions umbra-row-actions">
                <button class="btn-track-like btn-local-like umbra-row-icon-btn${isTrackFavorite(track) ? " liked" : ""}" type="button" data-local-idx="${idx}" aria-label="Me gusta" title="Me gusta" aria-pressed="${isTrackFavorite(track) ? "true" : "false"}">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="${isTrackFavorite(track) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </button>
                <button class="btn-local-add-menu umbra-row-icon-btn" type="button" data-local-idx="${idx}" aria-label="Añadir a cola o playlist" title="Añadir a cola o playlist" aria-haspopup="menu" aria-expanded="false">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    bodyHtml += `
      <div style="margin-bottom:20px;">
        <div class="sug-section-label">En tu biblioteca local</div>
        <table class="track-table search-songs-table${isAetherSearch ? " is-aether-search-table" : ""}"><tbody>${localRows}</tbody></table>
      </div>
    `;
  }

  const activeTab = ["all", "songs", "albums", "playlists"].includes(state.remoteSearchTab)
    ? state.remoteSearchTab
    : "all";

  if (state.remoteLoading && state.remoteResults.length === 0 && state.remoteAlbums.length === 0 && state.remotePlaylists.length === 0) {
    bodyHtml += `
      <div class="skeleton-section-wrap">
        <div class="aether-slow-badge remote-slow-badge ${state.remoteSearchSlow ? "is-visible" : ""}" aria-hidden="true">
          <img src="/assets/aether-icon.svg" alt="" />
        </div>
        ${
          !topArtist && q.length >= 2
            ? `
              <div class="search-artist-wrap">
                <span class="skel-bar skel-tag is-skeleton" style="width:110px;"></span>
                <div class="search-artist-card skel-artist-card">
                  <div class="skel-artist-avatar is-skeleton"></div>
                  <div class="search-artist-meta" style="gap:7px;">
                    <span class="skel-bar skel-tag is-skeleton" style="width:86px;margin:0;"></span>
                    <span class="skel-bar is-skeleton" style="width:180px;height:20px;"></span>
                    <span class="skel-bar is-skeleton" style="width:128px;height:11px;"></span>
                  </div>
                  <div class="search-artist-actions">
                    <span class="skel-pill is-skeleton" style="width:94px;height:32px;"></span>
                    <span class="skel-pill is-skeleton" style="width:88px;height:32px;"></span>
                  </div>
                </div>
              </div>
            `
            : ""
        }
        <table class="track-table">
          <tbody>${renderTrackSkeletonRows(6)}</tbody>
        </table>
      </div>
    `;
  } else {
    const albumsList = Array.isArray(state.remoteAlbums) ? state.remoteAlbums : [];
    const playlistsList = Array.isArray(state.remotePlaylists) ? state.remotePlaylists : [];
    const songsList = Array.isArray(state.remoteResults) ? state.remoteResults : [];
    const intent = state.remoteIntent || null;
    const totalCount = songsList.length + albumsList.length + playlistsList.length;

    if (totalCount === 0) {
      const emptyTitle = q.length >= 2
        ? `Sin resultados remotos para "${escapeHtml(q)}"`
        : "Búsqueda instantánea lista";
      const emptyMsg = q.length >= 2
        ? "Prueba con otro artista, canción o estado de ánimo."
        : "Empieza a escribir en la barra superior (2 o más letras) para ver canciones, álbumes y playlists al instante.";
      bodyHtml += `
        <div class="empty-state">
          <h2>${emptyTitle}</h2>
          <p>${emptyMsg}</p>
        </div>
      `;
    } else {
      const intentPillHtml = intent?.detected
        ? `<div class="search-intent-pill">Modo inteligente · ${escapeHtml(intent.label)} · Priorizando playlists y álbumes</div>`
        : "";

      bodyHtml += `
        <div class="search-tabs-bar">
          <div class="search-tabs" role="tablist" aria-label="Filtrar resultados de búsqueda">
            <button class="search-tab ${activeTab === "all" ? "active" : ""}" type="button" role="tab" data-search-tab="all" aria-selected="${activeTab === "all"}">Todo</button>
            <button class="search-tab ${activeTab === "songs" ? "active" : ""}" type="button" role="tab" data-search-tab="songs" aria-selected="${activeTab === "songs"}">Canciones <span>(${songsList.length})</span></button>
            <button class="search-tab ${activeTab === "albums" ? "active" : ""}" type="button" role="tab" data-search-tab="albums" aria-selected="${activeTab === "albums"}">Álbumes <span>(${albumsList.length})</span></button>
            <button class="search-tab ${activeTab === "playlists" ? "active" : ""}" type="button" role="tab" data-search-tab="playlists" aria-selected="${activeTab === "playlists"}">Playlists <span>(${playlistsList.length})</span></button>
          </div>
          ${intentPillHtml}
        </div>
      `;

      const buildSongsSection = (limitCount = 0) => {
        const subset = limitCount > 0 ? songsList.slice(0, limitCount) : songsList;
        if (subset.length === 0) {
          return activeTab === "songs"
            ? `<div class="empty-state"><h2>Sin canciones</h2><p>No se encontraron canciones para "${escapeHtml(q)}".</p></div>`
            : "";
        }
        const rows = subset
          .map((track, idx) => {
            const isPlaying = current && current.isRemote && current.videoId === track.videoId;
            const thumbUrl = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
            const staggerClass = animateRemoteArrival && idx < 10 ? " stagger-row" : "";
            const staggerStyle = animateRemoteArrival && idx < 10 ? ` style="--stagger-idx:${idx};"` : "";
            return `
              <tr class="track-row remote-match-row ${isPlaying ? "playing" : ""}${staggerClass}" data-idx="${idx}"${staggerStyle}>
                <td>${isPlaying ? "&#9654;" : idx + 1}</td>
                <td>
                  <div class="remote-track-cell">
                    <div class="track-thumb remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                      ${thumbUrl ? `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="" />` : "&#9835;"}
                    </div>
                    <div class="track-primary">
                      <span class="track-name">${escapeHtml(track.title)}</span>
                      <span class="track-sub">${escapeHtml(extractReleaseArtistName(track, "Artista"))}</span>
                    </div>
                  </div>
                </td>
                <td>${escapeHtml(track.album || "YouTube Music")}</td>
                <td>${formatTime(track.durationSec)}</td>
                <td>
                  <div class="row-actions umbra-row-actions">
                    <button class="btn-track-like btn-remote-like umbra-row-icon-btn${isTrackFavorite(track) ? " liked" : ""}" type="button" data-idx="${idx}" aria-label="Me gusta" title="Me gusta" aria-pressed="${isTrackFavorite(track) ? "true" : "false"}">
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="${isTrackFavorite(track) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                    </button>
                    <button class="btn-search-add-menu umbra-row-icon-btn" type="button" data-idx="${idx}" aria-label="Añadir a cola o playlist" title="Añadir a cola o playlist" aria-haspopup="menu" aria-expanded="false">
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>
                    </button>
                    ${renderCompactDownloadButton(track)}
                  </div>
                </td>
              </tr>
            `;
          })
          .join("");
        const moreBtn = activeTab === "all" && songsList.length > subset.length
          ? `<button class="btn btn-ghost btn-sm search-see-all" type="button" data-search-tab="songs">Ver todas (${songsList.length})</button>`
          : "";
        return `
          <section class="search-section-block ${animateRemoteArrival ? "content-crossfade" : ""}">
            <div class="search-section-head">
              <div class="sug-section-label">Canciones</div>
              ${moreBtn}
            </div>
            <table class="track-table search-songs-table${isAetherSearch ? " is-aether-search-table" : ""}">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Título</th>
                  <th>Álbum</th>
                  <th class="col-duration">Duración</th>
                  <th class="col-actions">Acciones</th>
                </tr>
              </thead>
              <tbody class="search-songs-tbody">${rows}</tbody>
            </table>
          </section>
        `;
      };

      const buildAlbumsSection = (limitCount = 0) => {
        const subset = limitCount > 0 ? albumsList.slice(0, limitCount) : albumsList;
        if (subset.length === 0) {
          return activeTab === "albums"
            ? `<div class="empty-state"><h2>Sin álbumes</h2><p>No se encontraron álbumes para "${escapeHtml(q)}".</p></div>`
            : "";
        }
        const cards = subset
          .map((alb, idx) => {
            const thumb = alb.thumbnailUrl ? buildThumbUrl(alb.thumbnailUrl) : "";
            const albArtist = extractReleaseArtistName(alb);
            const albType = formatReleaseTypeLabel(alb.type, alb.trackCount);
            const albCount = formatReleaseTrackCount(alb.trackCount, alb.type);
            const sub = [albArtist, alb.year, albType, albCount].filter(Boolean).join(" · ");
            return `
              <div class="album-card search-album-card" role="button" tabindex="0" data-s-alb-idx="${idx}">
                <div class="album-cover-wrap">
                  <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                    ${thumb ? `<img data-remote-img="1" src="${escapeHtml(thumb)}" alt="${escapeHtml(alb.title)}" />` : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`}
                  </div>
                  <button class="rec-play-pill album-quick-play search-alb-quick-play" type="button" data-s-alb-idx="${idx}" aria-label="Reproducir álbum">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </button>
                </div>
                <div class="album-title">${escapeHtml(alb.title)}</div>
                <div class="album-sub">${escapeHtml(sub || "Álbum")}</div>
              </div>
            `;
          })
          .join("");
        const moreBtn = activeTab === "all" && albumsList.length > subset.length
          ? `<button class="btn btn-ghost btn-sm search-see-all" type="button" data-search-tab="albums">Ver todos (${albumsList.length})</button>`
          : "";
        return `
          <section class="search-section-block ${animateRemoteArrival ? "content-crossfade" : ""}">
            <div class="search-section-head">
              <div class="sug-section-label">Álbumes</div>
              ${moreBtn}
            </div>
            <div class="albums-grid search-albums-grid">${cards}</div>
          </section>
        `;
      };

      const buildPlaylistsSection = (limitCount = 0) => {
        const subset = limitCount > 0 ? playlistsList.slice(0, limitCount) : playlistsList;
        if (subset.length === 0) {
          return activeTab === "playlists"
            ? `<div class="empty-state"><h2>Sin playlists</h2><p>No se encontraron playlists para "${escapeHtml(q)}".</p></div>`
            : "";
        }
        const cards = subset
          .map((pl, idx) => {
            const thumb = pl.thumbnailUrl ? buildThumbUrl(pl.thumbnailUrl) : "";
            return `
              <button class="album-card search-pl-card" type="button" data-s-pl-idx="${idx}">
                <div class="album-cover-wrap">
                  <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                    ${thumb ? `<img data-remote-img="1" src="${escapeHtml(thumb)}" alt="${escapeHtml(pl.title)}" />` : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`}
                  </div>
                  <span class="rec-play-pill" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </span>
                </div>
                <div class="album-title">${escapeHtml(pl.title)}</div>
                <div class="album-sub">${escapeHtml(pl.description || pl.author || "Playlist")}</div>
              </button>
            `;
          })
          .join("");
        const moreBtn = activeTab === "all" && playlistsList.length > subset.length
          ? `<button class="btn btn-ghost btn-sm search-see-all" type="button" data-search-tab="playlists">Ver todas (${playlistsList.length})</button>`
          : "";
        return `
          <section class="search-section-block ${animateRemoteArrival ? "content-crossfade" : ""}">
            <div class="search-section-head">
              <div class="sug-section-label">Playlists</div>
              ${moreBtn}
            </div>
            <div class="explore-playlists-grid search-playlists-grid">${cards}</div>
          </section>
        `;
      };

      if (activeTab === "songs") {
        bodyHtml += buildSongsSection(0);
      } else if (activeTab === "albums") {
        bodyHtml += buildAlbumsSection(0);
      } else if (activeTab === "playlists") {
        bodyHtml += buildPlaylistsSection(0);
      } else {
        const order = Array.isArray(intent?.sectionOrder) ? intent.sectionOrder : ["songs", "albums", "playlists"];
        for (const sec of order) {
          if (sec === "songs") bodyHtml += buildSongsSection(intent?.detected ? 8 : 10);
          else if (sec === "albums") bodyHtml += buildAlbumsSection(6);
          else if (sec === "playlists") bodyHtml += buildPlaylistsSection(6);
        }
      }
      if (!state.offlineMode) {
        bodyHtml += renderRemoteSentinelHtml("search-load-sentinel", true);
      }
    }
  }

  container.innerHTML = hero + bodyHtml;
  bindRemoteImages(container);
  if (q && !state.offlineMode && container.querySelector("#search-load-sentinel")) {
    attachSearchInfiniteLoader({ container, query: q, activeTab, actions, isAetherSearch });
  }

  container.querySelectorAll("[data-search-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      actions.setRemoteSearchTab?.(btn.dataset.searchTab);
    });
  });

  container.querySelectorAll(".search-album-card").forEach((card) => {
    card.addEventListener("click", (ev) => {
      if (ev.target.closest(".search-alb-quick-play")) return;
      const alb = state.remoteAlbums[Number(card.dataset.sAlbIdx)];
      if (alb) actions.openAlbum(alb);
    });
    card.addEventListener("keydown", (ev) => {
      if (ev.target !== card) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        const alb = state.remoteAlbums[Number(card.dataset.sAlbIdx)];
        if (alb) actions.openAlbum(alb);
      }
    });
  });

  container.querySelectorAll(".search-alb-quick-play").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const alb = state.remoteAlbums[Number(btn.dataset.sAlbIdx)];
      if (alb) actions.playAlbum(alb);
    });
  });

  container.querySelectorAll(".search-pl-card").forEach((card) => {
    card.addEventListener("click", () => {
      const pl = state.remotePlaylists[Number(card.dataset.sPlIdx)];
      if (pl) actions.playExplorePlaylist(pl);
    });
  });

  container.querySelector("#remote-retry-btn")?.addEventListener("click", () => {
    actions.searchRemote(state.remoteQuery);
  });

  if (topArtist && topArtist.name) {
    const openProfile = () => actions.openArtistProfile({
      name: topArtist.name,
      browseId: topArtist.browseId || "",
      thumbnailUrl: topArtist.thumbnailUrl || "",
    });
    container.querySelector("#remote-top-artist-card")?.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      openProfile();
    });
    container.querySelector("#btn-top-artist-open")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openProfile();
    });
    container.querySelector("#btn-top-artist-play")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const targetKey = String(topArtist.name || "").trim().toLowerCase();
      const seenCore = new Set();
      const byArtist = state.remoteResults.filter((t) => {
        const art = String(t?.artist || "").toLowerCase();
        if (!targetKey || !art.includes(targetKey)) return false;
        const core = normalizeTrackCoreTitle(t.title);
        if (!core || seenCore.has(core)) return false;
        seenCore.add(core);
        return true;
      });
      if (byArtist.length >= 2) {
        actions.playList(byArtist, 0, topArtist.name);
      } else {
        actions.playArtist(topArtist.name);
      }
    });
  }

  container.querySelectorAll(".local-match-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      const idx = Number(row.dataset.localIdx);
      actions.playList(localMatches, idx, "Biblioteca local");
    });
  });

  container.querySelectorAll(".btn-local-like").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = localMatches[Number(btn.dataset.localIdx)];
      if (t) actions.toggleFavorite(t);
    });
  });

  container.querySelectorAll(".btn-local-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = localMatches[Number(btn.dataset.localIdx)];
      if (t) actions.enqueue(t);
    });
  });

  container.querySelectorAll(".btn-local-add-menu").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = localMatches[Number(btn.dataset.localIdx)];
      if (t) openSearchAddPortal(btn, t, actions);
    });
  });

  container.querySelectorAll(".btn-local-pl").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = localMatches[Number(btn.dataset.localIdx)];
      if (t) actions.openAddToPlaylistModal(t);
    });
  });

  container.querySelectorAll(".remote-match-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      const idx = Number(row.dataset.idx);
      const track = state.remoteResults[idx];
      if (track) actions.playSearchTrack(track, state.remoteQuery);
    });
  });

  container.querySelectorAll(".btn-remote-like").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.remoteResults[Number(btn.dataset.idx)];
      if (track) actions.toggleFavorite(track);
    });
  });

  container.querySelectorAll(".btn-remote-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.remoteResults[Number(btn.dataset.idx)];
      if (track) actions.enqueue(track);
    });
  });

  container.querySelectorAll(".btn-search-add-menu").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.remoteResults[Number(btn.dataset.idx)];
      if (track) openSearchAddPortal(btn, track, actions);
    });
  });

  container.querySelectorAll(".btn-remote-pl").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const track = state.remoteResults[Number(btn.dataset.idx)];
      if (track) actions.openAddToPlaylistModal(track);
    });
  });

  container.querySelectorAll(".dl-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const vid = btn.dataset.videoId;
      const track = state.remoteResults.find((t) => t.videoId === vid);
      if (track) actions.downloadRemoteTrack(track);
    });
  });
}
