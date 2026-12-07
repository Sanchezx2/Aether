import {
  bindRemoteImages,
  buildThumbUrl,
  extractPrimaryArtist,
  getHomeFollowedArtists,
  getHomeRecommendedArtists,
  isArtistDismissed,
  isCardDismissed,
  isRealArtistName,
  state,
} from "../state.js";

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
    mediaHtml = `<img data-remote-img="1" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(artist.name)}" />`;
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
  const pageSize = computeArtistPageSize(container);
  const followedArtists = getHomeFollowedArtists();
  const recommendedArtists = getHomeRecommendedArtists(18);

  const followedTotalPages = Math.max(1, Math.ceil(followedArtists.length / pageSize));
  if (state.homeFollowedPage >= followedTotalPages) {
    state.homeFollowedPage = Math.max(0, followedTotalPages - 1);
  }

  const recTotalPages = Math.max(1, Math.ceil(recommendedArtists.length / pageSize));
  if (state.homeRecArtistsPage >= recTotalPages) {
    state.homeRecArtistsPage = Math.max(0, recTotalPages - 1);
  }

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

  const adaptiveCards = [];
  const favorites = Array.isArray(state.favorites) ? state.favorites : [];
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

  for (const mix of adaptiveArtistPool.slice(0, 1)) {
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

  const curatedRecs = (state.recommendations || []).map((rec) => ({
    kind: "rec",
    id: rec.id,
    title: rec.title,
    subtitle: rec.subtitle,
    thumbnailUrl: rec.thumbnailUrl || "",
    loading: state.loadingRecommendationId === rec.id,
    rec,
  }));

  const discoverItems = [...adaptiveCards, ...curatedRecs].filter((item) => !isCardDismissed(item.id));
  const discoverCardsHtml = discoverItems
    .map((item, idx) => {
      const thumbUrl = item.thumbnailUrl ? buildThumbUrl(item.thumbnailUrl) : "";
      let mediaHtml = "";
      let boxState = "is-skeleton";
      if (thumbUrl) {
        mediaHtml = `<img data-remote-img="1" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.title)}" />`;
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

  container.innerHTML = `
    <div class="home-stream">
      <header class="home-welcome">
        <h1 class="home-greeting">${getTimeGreeting()}</h1>
        <p class="home-welcome-sub">Tu música, descubrimientos y artistas al alcance</p>
      </header>

      ${followedSection}
      ${recommendedSection}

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
      if (name) actions.openArtistProfile({ name, browseId });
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

  container.querySelectorAll(".discover-card").forEach((card) => {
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
