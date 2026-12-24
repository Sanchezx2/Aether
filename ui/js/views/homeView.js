import {
  bindRemoteImages,
  buildThumbUrl,
  extractPrimaryArtist,
  getHomeFollowedArtists,
  getHomeRecommendedArtists,
  isArtistDismissed,
  isCardDismissed,
  isClassicShelfTheme,
  isRealArtistName,
  resolvePlaylistTracks,
  state,
} from "../state.js";

let activeHomeResizeObserver = null;

function computeClassicQuickLayout(total, width) {
  if (total <= 0) return { cols: 1, visible: 0 };
  if (total === 1 || width < 500) return { cols: 1, visible: total };
  if (total === 2) return { cols: 2, visible: 2 };
  if (total === 3) return width >= 680 ? { cols: 3, visible: 3 } : { cols: 2, visible: 2 };
  if (total === 4) return width >= 900 ? { cols: 4, visible: 4 } : { cols: 2, visible: 4 };
  if (total === 5) return width >= 960 ? { cols: 5, visible: 5 } : { cols: 2, visible: 4 };
  return width >= 820 ? { cols: 3, visible: 6 } : { cols: 2, visible: 6 };
}

function computeClassicDiscoverLayout(total, width) {
  const maxCols = width >= 1120 ? 5 : width >= 860 ? 4 : width >= 620 ? 3 : 2;
  if (total <= 0) return { mode: "grid", cols: maxCols, visible: 0 };
  if (total === 1) return { mode: "grid", cols: Math.min(3, maxCols), visible: 1 };
  if (total <= maxCols) return { mode: "grid", cols: total, visible: total };
  if (total % maxCols === 0) return { mode: "grid", cols: maxCols, visible: total };
  if (maxCols - 1 >= 3 && total % (maxCols - 1) === 0) {
    return { mode: "grid", cols: maxCols - 1, visible: total };
  }
  return { mode: "grid", cols: maxCols, visible: Math.floor(total / maxCols) * maxCols };
}

function applyClassicHomeBalance(homeStream) {
  const w = homeStream.clientWidth || Math.max(360, window.innerWidth - 316);

  const quickGrid = homeStream.querySelector(".home-quick-grid");
  if (quickGrid) {
    const cards = Array.from(quickGrid.querySelectorAll(".home-quick-card"));
    const layout = computeClassicQuickLayout(cards.length, w);
    quickGrid.classList.remove("is-classic-rail");
    quickGrid.style.setProperty("--home-quick-cols", String(layout.cols));
    cards.forEach((card, idx) => {
      card.classList.toggle("is-classic-hidden", idx >= layout.visible);
    });
  }

  for (const selector of [".home-discover-grid", ".home-releases-grid"]) {
    homeStream.querySelectorAll(selector).forEach((grid) => {
      const cards = Array.from(grid.querySelectorAll(".discover-card"));
      const layout = computeClassicDiscoverLayout(cards.length, w);
      grid.style.setProperty("--home-discover-cols", String(layout.cols));
      cards.forEach((card, idx) => {
        card.classList.toggle("is-classic-hidden", idx >= layout.visible);
      });
    });
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour >= 6 && hour < 13) return "Buenos días";
  if (hour >= 13 && hour < 21) return "Buenas tardes";
  return "Buenas noches";
}

function seededShuffle(items, seed) {
  const arr = [...(items || [])];
  let s = (Math.abs(Number(seed) || 1) + 0x6d2b79f5) >>> 0;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const rand = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    const j = Math.floor(rand * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getRotatingSubtitle(seed) {
  const options = [
    "Tu música, descubrimientos y artistas al alcance",
    "Nuevas mezclas listas para esta sesión",
    "Retoma tus playlists o descubre algo diferente hoy",
    "Selección dinámica adaptada a lo que escuchas",
  ];
  return options[Math.abs(Number(seed) || 0) % options.length];
}

function computeArtistPageSize(container) {
  const width = container?.clientWidth || window.innerWidth - 280;
  return Math.max(4, Math.min(7, Math.floor((Math.max(480, width) - 48) / 146)));
}

function renderArtistCardHtml(artist, allowDismiss = false) {
  const thumbUrl = artist.thumbnailUrl ? buildThumbUrl(artist.thumbnailUrl) : "";
  const isLoading =
    state.loadingArtistName &&
    state.loadingArtistName.toLowerCase() === artist.query.toLowerCase();
  let mediaHtml = "";
  let boxState = "is-skeleton";
  if (thumbUrl) {
    mediaHtml = `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(artist.name)}" />`;
  } else if (state.homeArtistsFetched) {
    boxState = "is-fallback is-loaded";
    mediaHtml = `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`;
  }
  const dismissHtml = allowDismiss
    ? `<button class="card-dismiss-btn" type="button" data-dismiss-artist="${escapeHtml(artist.query)}" aria-label="Ocultar a ${escapeHtml(artist.name)}">&times;</button>`
    : "";
  return `
    <div
      class="artist-card ${isLoading ? "is-loading" : ""}"
      role="button"
      tabindex="0"
      data-artist-name="${escapeHtml(artist.query)}"
      data-artist-id="${escapeHtml(artist.browseId || "")}"
      data-artist-thumb="${escapeHtml(artist.thumbnailUrl || "")}"
    >
      ${dismissHtml}
      <div class="artist-avatar-wrap">
        <div class="artist-avatar remote-img-box ${boxState}">
          ${mediaHtml}
        </div>
        <button
          class="artist-play-badge"
          type="button"
          data-play-artist="${escapeHtml(artist.query)}"
          aria-label="Reproducir ${escapeHtml(artist.name)}"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
            <path d="M8 5v14l11-7z" />
          </svg>
        </button>
      </div>
      <span class="artist-name">${escapeHtml(artist.name)}</span>
    </div>
  `;
}

function renderPaginatedArtistSection({ title, artists, page, pagerKey, pageSize, allowDismiss = false }) {
  if (!artists || artists.length === 0) return "";
  const totalPages = Math.max(1, Math.ceil(artists.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const visible = artists.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const pagerHtml =
    totalPages > 1
      ? `
      <div class="carousel-pager">
        <button class="pager-btn" type="button" data-pager="${pagerKey}" data-dir="-1" ${safePage <= 0 ? "disabled" : ""} aria-label="Anterior tanda de artistas">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <button class="pager-btn" type="button" data-pager="${pagerKey}" data-dir="1" ${safePage >= totalPages - 1 ? "disabled" : ""} aria-label="Siguiente tanda de artistas">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>
    `
      : "";

  return `
    <section class="home-section">
      <div class="home-row-head">
        <div class="home-section-label">${escapeHtml(title)}</div>
        ${pagerHtml}
      </div>
      <div class="artist-carousel-grid" style="--artist-cols:${pageSize};">
        ${visible.map((artist) => renderArtistCardHtml(artist, allowDismiss)).join("")}
      </div>
    </section>
  `;
}

export function renderHomeView(container, actions) {
  if (activeHomeResizeObserver) {
    activeHomeResizeObserver.disconnect();
    activeHomeResizeObserver = null;
  }
  const seed = Number(state.homeSessionSeed) || 1;
  const pageSize = computeArtistPageSize(container);
  const followedArtists = getHomeFollowedArtists();
  const baseRecommended = getHomeRecommendedArtists(18);
  const recentSet = new Set((state.recentArtists || []).map((n) => String(n || "").toLowerCase()));
  const recentRecs = baseRecommended.filter((a) => recentSet.has(a.query.toLowerCase()));
  const otherRecs = baseRecommended.filter((a) => !recentSet.has(a.query.toLowerCase()));
  const recommendedArtists = [...recentRecs, ...seededShuffle(otherRecs, seed + 11)];

  const followedTotalPages = Math.max(1, Math.ceil(followedArtists.length / pageSize));
  if (state.homeFollowedPage >= followedTotalPages) {
    state.homeFollowedPage = Math.max(0, followedTotalPages - 1);
  }

  const recTotalPages = Math.max(1, Math.ceil(recommendedArtists.length / pageSize));
  if (state.homeRecArtistsPage >= recTotalPages) {
    state.homeRecArtistsPage = Math.max(0, recTotalPages - 1);
  }

  const favorites = Array.isArray(state.favorites) ? state.favorites : [];

  // Quick-resume shelf ("Vuelve a escuchar")
  const quickItems = [];
  for (const pl of (state.playlists || []).slice(0, 3)) {
    const resolvedTracks = resolvePlaylistTracks(pl);
    let coverUrl = "";
    let isData = false;
    if (pl.coverImage) {
      if (pl.coverImage.startsWith("data:")) {
        coverUrl = pl.coverImage;
        isData = true;
      } else {
        coverUrl = buildThumbUrl(pl.coverImage);
      }
    } else {
      const firstThumb = resolvedTracks.find((t) => t?.thumbnailUrl)?.thumbnailUrl || "";
      if (firstThumb) coverUrl = buildThumbUrl(firstThumb);
    }
    quickItems.push({
      kind: "playlist",
      title: pl.name,
      subtitle: `${resolvedTracks.length} ${resolvedTracks.length === 1 ? "pista" : "pistas"}`,
      coverUrl,
      isData,
      pl,
      tracks: resolvedTracks,
    });
  }
  if (favorites.length >= 2) {
    const latestThumb = favorites.find((t) => t?.thumbnailUrl)?.thumbnailUrl || "";
    quickItems.push({
      kind: "fav-radio",
      title: "Tus Favoritos",
      subtitle: `${favorites.length} canciones`,
      coverUrl: latestThumb ? buildThumbUrl(latestThumb) : "",
      isData: false,
    });
  }
  for (const art of followedArtists.slice(0, Math.max(0, 6 - quickItems.length))) {
    quickItems.push({
      kind: "artist",
      title: art.name,
      subtitle: "Artista seguido",
      coverUrl: art.thumbnailUrl ? buildThumbUrl(art.thumbnailUrl) : "",
      isData: false,
      artistQuery: art.query,
    });
  }

  const quickSection = quickItems.length > 0 ? `
    <section class="home-section">
      <div class="home-row-head">
        <div class="home-section-label">Vuelve a escuchar</div>
      </div>
      <div class="home-quick-grid">
        ${quickItems.slice(0, 6).map((q, idx) => {
          const boxClass = q.coverUrl && !q.isData ? "remote-img-box is-skeleton" : "";
          const imgHtml = q.coverUrl
            ? (q.isData
                ? `<img src="${escapeHtml(q.coverUrl)}" alt="${escapeHtml(q.title)}" />`
                : `<img data-remote-img="1" data-src="${escapeHtml(q.coverUrl)}" alt="${escapeHtml(q.title)}" />`)
            : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`;
          return `
            <button class="home-quick-card" type="button" data-quick-idx="${idx}">
              <span class="home-quick-cover ${boxClass}">${imgHtml}</span>
              <span class="home-quick-meta">
                <span class="home-quick-title">${escapeHtml(q.title)}</span>
                <span class="home-quick-sub">${escapeHtml(q.subtitle)}</span>
              </span>
              <span class="home-quick-play" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              </span>
            </button>
          `;
        }).join("")}
      </div>
    </section>
  ` : "";

  const followedSection = renderPaginatedArtistSection({
    title: "Tus artistas seguidos",
    artists: followedArtists,
    page: state.homeFollowedPage,
    pagerKey: "followed",
    pageSize,
  });

  const recommendedSection = renderPaginatedArtistSection({
    title: "Artistas para ti",
    artists: recommendedArtists,
    page: state.homeRecArtistsPage,
    pagerKey: "recommended",
    pageSize,
    allowDismiss: true,
  });

  // Followed artist releases ("Novedades de tus artistas")
  const releases = seededShuffle(state.followedReleases || [], seed + 29).slice(0, 6);
  const releasesSection = releases.length > 0 ? `
    <section class="home-section">
      <div class="home-row-head">
        <div class="home-section-label">Novedades de tus artistas</div>
      </div>
      <div class="home-releases-grid">
        ${releases.map((rel, idx) => {
          const thumbUrl = rel.thumbnailUrl ? buildThumbUrl(rel.thumbnailUrl) : "";
          const sub = [rel.artistName, rel.year, rel.type].filter(Boolean).join(" · ");
          return `
            <div class="discover-card release-card" role="button" tabindex="0" data-release-idx="${idx}">
              <div class="discover-cover-wrap">
                <div class="discover-cover remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                  ${
                    thumbUrl
                      ? `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(rel.title)}" />`
                      : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
                  }
                </div>
                <span class="rec-play-pill" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </span>
              </div>
              <div class="discover-meta">
                <div class="discover-title">${escapeHtml(rel.title)}</div>
                <div class="discover-sub">${escapeHtml(sub)}</div>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    </section>
  ` : "";

  // Adaptive mixes + dynamically rotated recommendations
  const adaptiveCards = [];
  if (favorites.length >= 2) {
    const latestWithThumb = favorites.find((t) => t?.thumbnailUrl) || favorites[0];
    adaptiveCards.push({
      kind: "fav-radio",
      id: "fav-radio",
      title: "Mix de tus Favoritos",
      subtitle: `${favorites.length} canciones que te gustan`,
      thumbnailUrl: latestWithThumb?.thumbnailUrl || "",
      loading: false,
    });
  }

  const followedNamesAbove = new Set(
    followedArtists.map((a) => String(a?.name || "").trim().toLowerCase()).filter(Boolean)
  );
  const visibleRecommendedSlice = recommendedArtists.slice(
    state.homeRecArtistsPage * pageSize,
    state.homeRecArtistsPage * pageSize + pageSize
  );
  const visibleRecNamesAbove = new Set(
    visibleRecommendedSlice.map((a) => String(a?.name || a?.query || "").trim().toLowerCase()).filter(Boolean)
  );

  const adaptiveArtistPool = [];
  const seenMixArtists = new Set();
  const pushMixCandidate = (rawName, reason, fallbackThumb = "") => {
    const clean = extractPrimaryArtist(rawName) || (isRealArtistName(rawName) ? String(rawName).trim() : "");
    if (!clean || isArtistDismissed(clean)) return;
    const key = clean.toLowerCase();
    if (seenMixArtists.has(key) || followedNamesAbove.has(key) || visibleRecNamesAbove.has(key)) return;
    seenMixArtists.add(key);
    const spot = state.artistSpotlights.get(key);
    adaptiveArtistPool.push({
      name: spot?.name || clean,
      query: clean,
      reason,
      thumbnailUrl: spot?.thumbnailUrl || fallbackThumb || "",
    });
  };

  for (const fav of favorites) {
    pushMixCandidate(fav?.artist, "Basado en tus Me gusta", fav?.thumbnailUrl || "");
  }
  for (const fol of followedArtists) {
    pushMixCandidate(fol?.name, `Porque sigues a ${fol.name}`, fol?.thumbnailUrl || "");
  }
  for (const recArt of state.recentArtists || []) {
    pushMixCandidate(recArt, "Basado en tus escuchas recientes", "");
  }

  for (const mix of seededShuffle(adaptiveArtistPool, seed + 5).slice(0, 2)) {
    adaptiveCards.push({
      kind: "artist-mix",
      id: `mix-${mix.query.toLowerCase()}`,
      title: `Mix de ${mix.name}`,
      subtitle: mix.reason,
      thumbnailUrl: mix.thumbnailUrl,
      artistQuery: mix.query,
      loading: state.loadingArtistName && state.loadingArtistName.toLowerCase() === mix.query.toLowerCase(),
    });
  }

  const curatedRecs = seededShuffle(
    (state.recommendations || []).map((rec) => ({
      kind: "rec",
      id: rec.id,
      title: rec.title,
      subtitle: rec.subtitle,
      thumbnailUrl: rec.thumbnailUrl || "",
      loading: state.loadingRecommendationId === rec.id,
      rec,
    })),
    seed + 17
  );

  const discoverItems = [...adaptiveCards, ...curatedRecs].filter((item) => !isCardDismissed(item.id));
  const discoverCardsHtml = discoverItems
    .map((item, idx) => {
      const thumbUrl = item.thumbnailUrl ? buildThumbUrl(item.thumbnailUrl) : "";
      let mediaHtml = "";
      let boxState = "is-skeleton";
      if (thumbUrl) {
        mediaHtml = `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.title)}" />`;
      } else if (state.homeRecsFetched || item.kind !== "rec") {
        boxState = "is-fallback is-loaded";
        mediaHtml = `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`;
      }
      return `
        <div
          class="discover-card ${item.loading ? "is-loading" : ""}"
          role="button"
          tabindex="0"
          data-discover-idx="${idx}"
        >
          <button
            class="card-dismiss-btn"
            type="button"
            data-dismiss-card="${escapeHtml(item.id)}"
            aria-label="Ocultar ${escapeHtml(item.title)}"
          >&times;</button>
          <div class="discover-cover-wrap">
            <div class="discover-cover remote-img-box ${boxState}">
              ${mediaHtml}
            </div>
            <span class="rec-play-pill" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
          </div>
          <div class="discover-meta">
            <div class="discover-title">${escapeHtml(item.title)}</div>
            <div class="discover-sub">${escapeHtml(item.subtitle)}</div>
          </div>
        </div>
      `;
    })
    .join("");

  const sectionOrder = seed % 3;
  const middleSections =
    sectionOrder === 0
      ? [followedSection, releasesSection, recommendedSection]
      : sectionOrder === 1
        ? [releasesSection, followedSection, recommendedSection]
        : [recommendedSection, followedSection, releasesSection];

  container.innerHTML = `
    <div class="home-stream">
      <header class="home-welcome-row">
        <div class="home-welcome">
          <h1 class="home-greeting">${getTimeGreeting()}</h1>
          <p class="home-welcome-sub">${escapeHtml(getRotatingSubtitle(seed))}</p>
        </div>
        <button id="home-shuffle-btn" class="home-refresh-btn" type="button" title="Renovar secciones y sugerencias">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
            <path d="M16 16h5v5" />
          </svg>
          <span>Renovar vista</span>
        </button>
      </header>

      ${quickSection}
      ${middleSections.join("")}

      <section class="home-section">
        <div class="home-row-head">
          <div class="home-section-label">Géneros y recomendaciones</div>
        </div>
        <div class="home-discover-grid">
          ${discoverCardsHtml}
        </div>
      </section>
    </div>
  `;

  bindRemoteImages(container);

  if (isClassicShelfTheme()) {
    const homeStream = container.querySelector(".home-stream");
    if (homeStream) {
      applyClassicHomeBalance(homeStream);
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => {
          if (!homeStream.isConnected) {
            ro.disconnect();
            if (activeHomeResizeObserver === ro) activeHomeResizeObserver = null;
            return;
          }
          applyClassicHomeBalance(homeStream);
        });
        ro.observe(homeStream);
        activeHomeResizeObserver = ro;
      }
    }
  }

  container.querySelector("#home-shuffle-btn")?.addEventListener("click", () => {
    actions.refreshHomeMix?.();
  });

  container.querySelectorAll(".home-quick-card").forEach((card) => {
    card.addEventListener("click", () => {
      const q = quickItems[Number(card.dataset.quickIdx)];
      if (!q) return;
      if (q.kind === "playlist") {
        if (q.tracks && q.tracks.length > 0) {
          actions.playPlaylist(q.pl, q.tracks, 0);
        } else {
          actions.openPlaylist(q.pl.id);
        }
      } else if (q.kind === "fav-radio") {
        const shuffled = [...favorites].sort(() => Math.random() - 0.5);
        if (shuffled.length > 0) actions.playList(shuffled, 0, "Mix de tus Favoritos");
      } else if (q.kind === "artist") {
        actions.playArtist(q.artistQuery);
      }
    });
  });

  container.querySelectorAll(".release-card").forEach((card) => {
    const activate = () => {
      const rel = releases[Number(card.dataset.releaseIdx)];
      if (rel) {
        actions.playAlbum(
          { browseId: rel.browseId, title: rel.title },
          { name: rel.artistName, browseId: rel.artistBrowseId }
        );
      }
    };
    card.addEventListener("click", activate);
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        activate();
      }
    });
  });

  container.querySelectorAll(".pager-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.pager;
      const dir = Number(btn.dataset.dir || 0);
      if (key === "followed") {
        state.homeFollowedPage = Math.max(0, Math.min(followedTotalPages - 1, state.homeFollowedPage + dir));
        renderHomeView(container, actions);
      } else if (key === "recommended") {
        state.homeRecArtistsPage = Math.max(0, Math.min(recTotalPages - 1, state.homeRecArtistsPage + dir));
        actions.loadHomeArtists();
        renderHomeView(container, actions);
      }
    });
  });

  container.querySelectorAll(".artist-play-badge").forEach((playBtn) => {
    playBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const name = playBtn.dataset.playArtist;
      if (name) actions.playArtist(name);
    });
  });

  container.querySelectorAll("[data-dismiss-artist]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const name = btn.dataset.dismissArtist;
      if (name) actions.dismissArtist(name);
    });
  });

  container.querySelectorAll("[data-dismiss-card]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = btn.dataset.dismissCard;
      if (id) actions.dismissCard(id);
    });
  });

  container.querySelectorAll(".artist-card").forEach((card) => {
    const open = () => {
      const name = card.dataset.artistName;
      const browseId = card.dataset.artistId || "";
      const thumbnailUrl = card.dataset.artistThumb || "";
      if (name) actions.openArtistProfile({ name, browseId, thumbnailUrl });
    };
    card.addEventListener("click", (ev) => {
      if (ev.target.closest(".artist-play-badge, .card-dismiss-btn")) return;
      open();
    });
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        open();
      }
    });
  });

  container.querySelectorAll(".discover-card:not(.release-card)").forEach((card) => {
    const activate = () => {
      const item = discoverItems[Number(card.dataset.discoverIdx)];
      if (!item) return;
      if (item.kind === "fav-radio") {
        const shuffled = [...favorites].sort(() => Math.random() - 0.5);
        if (shuffled.length > 0) actions.playList(shuffled, 0, "Mix de tus Favoritos");
      } else if (item.kind === "artist-mix") {
        actions.playArtist(item.artistQuery);
      } else {
        actions.playRecommendation(item.rec);
      }
    };
    card.addEventListener("click", (ev) => {
      if (ev.target.closest(".card-dismiss-btn")) return;
      activate();
    });
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        activate();
      }
    });
  });
}
