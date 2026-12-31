import { bindRemoteImages, buildThumbUrl, extractReleaseArtistName, formatReleaseTrackCount, formatReleaseTypeLabel, formatTrackDuration, getCurrentTrack, getTrackKey, isArtistFollowed, isClassicShelfTheme, isTrackFavorite, usesEditorialViews, state } from "../state.js";
import { applyLiquidGridStagger, isAetherBaseTheme, syncLiquidTabPills } from "../liquidGlass.js";

const CS_SLEEVES_PER_ROW = 5;

function getClassicPopCols(width) {
  if (width >= 960) return 5;
  if (width >= 680) return 3;
  return 2;
}

function getClassicAlbumCols(width) {
  if (width >= 960) return 6;
  if (width >= 740) return 4;
  if (width >= 520) return 3;
  return 2;
}

function getClassicHostWidth(container) {
  if (container?.clientWidth > 0) {
    return Math.min(container.clientWidth - 56, 1240);
  }
  return Math.max(320, (typeof window !== "undefined" ? window.innerWidth : 1200) - 316);
}

function buildClassicPopularShelvesHtml(songs, cols, currentKey, coverCounts) {
  const shelfRowsHtml = [];
  for (let start = 0; start < songs.length; start += cols) {
    const slice = songs.slice(start, start + cols);
    const cards = slice
      .map((track, offset) => {
        const idx = start + offset;
        const trackKey = getTrackKey(track);
        const isPlaying = Boolean(currentKey && trackKey && currentKey === trackKey);
        const liked = isTrackFavorite(track);
        const thumbUrl = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
        const title = track.title || "Sin título";
        const dur = formatTrackDuration(track);
        const variantTag = getSharedCoverVariantTag(track, coverCounts);

        return `
          <article class="track-sleeve${isPlaying ? " is-playing" : ""}" data-idx="${idx}" tabindex="0" role="button" aria-label="${escapeHtml(title)}">
            <div class="track-sleeve-stage">
              <img class="track-vinyl-peek" src="/assets/classic-shelf/parts/artist-v2-vinyl-disc.png" alt="" draggable="false" />
              <div class="track-sleeve-cover remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                ${
                  thumbUrl
                    ? `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(title)}" draggable="false" />`
                    : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" draggable="false" />`
                }
                ${variantTag ? `<span class="track-variant-tag" aria-hidden="true">${escapeHtml(variantTag)}</span>` : ""}
              </div>
            </div>
            <div class="track-v2-ledge">
              <span class="track-v2-led${isPlaying ? " is-on" : ""}" aria-hidden="true"></span>
              <span class="track-v2-title">${idx + 1}. ${escapeHtml(title)}</span>
              <span class="track-v2-dur">${escapeHtml(dur)}</span>
              <button
                class="track-v2-icon-btn btn-track-fav${liked ? " is-liked" : ""}"
                type="button"
                data-idx="${idx}"
                aria-label="${liked ? "Quitar de Favoritos" : "Guardar en Favoritos"}"
                aria-pressed="${liked ? "true" : "false"}"
              >${liked ? "&#9829;" : "&#9825;"}</button>
              <button
                class="track-v2-icon-btn btn-track-add"
                type="button"
                data-idx="${idx}"
                aria-label="Añadir a la cola"
              >+</button>
            </div>
          </article>
        `;
      })
      .join("");

    shelfRowsHtml.push(`
      <div class="artist-v2-pop-row" style="--pop-cols: ${cols};">
        <div class="artist-v2-pop-plank" aria-hidden="true"></div>
        <div class="artist-v2-pop-grid">${cards}</div>
        <div class="artist-v2-rail-front" aria-hidden="true">
          <span class="artist-v2-rail-post is-left"></span>
          <span class="artist-v2-rail-post is-inner-a"></span>
          <span class="artist-v2-rail-post is-inner-b"></span>
          <span class="artist-v2-rail-post is-right"></span>
        </div>
      </div>
    `);
  }
  return shelfRowsHtml.join("");
}

function buildClassicAlbumShelvesHtml(albums, cols) {
  const rowsHtml = [];
  for (let start = 0; start < albums.length; start += cols) {
    const slice = albums.slice(start, start + cols);
    const items = slice
      .map((alb, offset) => {
        const idx = start + offset;
        const thumb = alb.thumbnailUrl ? buildThumbUrl(alb.thumbnailUrl) : "";
        const metaSub = [alb.year, formatReleaseTypeLabel(alb.type, alb.trackCount), formatReleaseTrackCount(alb.trackCount, alb.type)].filter(Boolean).join(" · ");
        const isAlbLoading = Boolean(state.loadingAlbumId && alb.browseId && state.loadingAlbumId === alb.browseId);

        return `
          <div class="artist-v2-album${isAlbLoading ? " is-loading" : ""}" role="button" tabindex="0" data-alb-idx="${idx}">
            <span class="artist-v2-album-niche">
              <span class="artist-v2-album-stage">
                <span class="artist-v2-album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                  ${
                    thumb
                      ? `<img loading="lazy" decoding="async" data-lazy-cover="1" data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(alb.title)}" draggable="false" />`
                      : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" draggable="false" />`
                  }
                </span>
                <button class="artist-v2-album-play" type="button" data-alb-idx="${idx}" aria-label="Reproducir álbum">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </button>
              </span>
            </span>
            <span class="artist-v2-album-plaque-wrap">
              <span class="artist-v2-album-plaque">
                <span class="artist-v2-album-title">${escapeHtml(alb.title)}</span>
                ${metaSub ? `<span class="artist-v2-album-year">${escapeHtml(metaSub)}</span>` : ""}
              </span>
            </span>
          </div>
        `;
      })
      .join("");

    rowsHtml.push(`
      <div class="artist-v2-alb-shelf" style="--alb-cols: ${cols};">
        <div class="artist-v2-alb-plank" aria-hidden="true"></div>
        <div class="artist-v2-alb-grid">${items}</div>
      </div>
    `);
  }
  return rowsHtml.join("");
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

let bioDrawerCloseTimer = null;
let bioDrawerKeyHandler = null;
let activeMoreMenuCleanup = null;
let activeAlbumResizeObserver = null;
let activeMorePortal = null;
let activeMorePortalCleanup = null;
let activeUmbraAddPortal = null;
let activeUmbraAddPortalCleanup = null;
let activeUmbraAddTrigger = null;

function closeUmbraAddPortal() {
  if (activeUmbraAddPortalCleanup) {
    activeUmbraAddPortalCleanup();
    activeUmbraAddPortalCleanup = null;
  }
  if (activeUmbraAddPortal) {
    activeUmbraAddPortal.remove();
    activeUmbraAddPortal = null;
  }
  if (activeUmbraAddTrigger) {
    activeUmbraAddTrigger.setAttribute("aria-expanded", "false");
    activeUmbraAddTrigger = null;
  }
}

function openUmbraAddPortal(triggerBtn, track, actions) {
  const sameTrigger = Boolean(activeUmbraAddPortal && activeUmbraAddTrigger === triggerBtn);
  closeUmbraAddPortal();
  if (sameTrigger) return;

  const portal = document.createElement("div");
  portal.id = "umbra-row-add-portal";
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
  activeUmbraAddPortal = portal;
  activeUmbraAddTrigger = triggerBtn;
  triggerBtn.setAttribute("aria-expanded", "true");

  const positionPortal = () => {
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
  };
  positionPortal();

  portal.querySelectorAll("[data-row-add-action]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const action = btn.dataset.rowAddAction;
      closeUmbraAddPortal();
      if (action === "enqueue") {
        actions.enqueue(track);
      } else if (action === "playlist") {
        actions.openAddToPlaylistModal(track);
      }
    });
  });

  const onDocClick = (ev) => {
    if (!portal.contains(ev.target) && !triggerBtn.contains(ev.target)) {
      closeUmbraAddPortal();
    }
  };
  const onDocKey = (ev) => {
    if (ev.key === "Escape") {
      closeUmbraAddPortal();
    }
  };
  const onReflowClose = () => {
    closeUmbraAddPortal();
  };
  const viewContainer = document.getElementById("view-container");

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKey);
  window.addEventListener("resize", onReflowClose);
  viewContainer?.addEventListener("scroll", onReflowClose, { passive: true });

  activeUmbraAddPortalCleanup = () => {
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onDocKey);
    window.removeEventListener("resize", onReflowClose);
    viewContainer?.removeEventListener("scroll", onReflowClose);
  };
}

function closeClassicMorePortal() {
  if (activeMorePortalCleanup) {
    activeMorePortalCleanup();
    activeMorePortalCleanup = null;
  }
  if (activeMorePortal) {
    activeMorePortal.remove();
    activeMorePortal = null;
  }
  const btn = document.getElementById("artist-more-btn");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function openClassicMorePortal(moreBtn, artist, songs, actions) {
  const wasOpen = Boolean(activeMorePortal);
  closeClassicMorePortal();
  if (wasOpen) return;

  const portal = document.createElement("div");
  portal.id = "artist-v2-more-portal";
  portal.className = "artist-v2-more-portal";
  portal.setAttribute("role", "menu");
  portal.innerHTML = `
    <button class="artist-v2-portal-item" type="button" data-artist-action="shuffle" role="menuitem" ${songs.length === 0 ? "disabled" : ""}>• Reproducir aleatorio</button>
    <button class="artist-v2-portal-item" type="button" data-artist-action="enqueue-top" role="menuitem" ${songs.length === 0 ? "disabled" : ""}>• Añadir a la cola</button>
    <button class="artist-v2-portal-item" type="button" data-artist-action="share" role="menuitem">• Compartir perfil</button>
    <button class="artist-v2-portal-item" type="button" data-artist-action="refresh" role="menuitem">• Actualizar perfil</button>
  `;

  document.body.appendChild(portal);
  activeMorePortal = portal;
  moreBtn.setAttribute("aria-expanded", "true");

  const positionPortal = () => {
    const rect = moreBtn.getBoundingClientRect();
    const menuRect = portal.getBoundingClientRect();
    const top = Math.min(window.innerHeight - menuRect.height - 12, Math.max(12, rect.bottom + 6));
    const left = Math.min(window.innerWidth - menuRect.width - 12, Math.max(12, rect.left - 2));
    portal.style.top = `${Math.round(top)}px`;
    portal.style.left = `${Math.round(left)}px`;
  };
  positionPortal();

  portal.querySelectorAll("[data-artist-action]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const action = btn.dataset.artistAction;
      closeClassicMorePortal();
      if (action === "shuffle" && songs.length > 0) {
        actions.promotePlayedArtist(artist);
        const shuffled = [...songs].sort(() => Math.random() - 0.5);
        actions.playList(shuffled, 0, `${artist.name} · Aleatorio`);
      } else if (action === "enqueue-top" && songs.length > 0) {
        songs.slice(0, 10).forEach((track) => actions.enqueue(track));
      } else if (action === "share") {
        const shareUrl = artist.browseId
          ? `https://music.youtube.com/channel/${artist.browseId}`
          : String(artist.name || "");
        try {
          navigator.clipboard?.writeText(shareUrl)?.catch?.(() => {});
        } catch {
          // Clipboard unavailable
        }
        moreBtn.classList.add("is-copied");
        setTimeout(() => moreBtn.classList.remove("is-copied"), 1100);
      } else if (action === "refresh") {
        actions.openArtistProfile(
          { name: artist.name, browseId: artist.browseId || "", thumbnailUrl: artist.thumbnailUrl || "" },
          true,
          false
        );
      }
    });
  });

  const onDocClick = (ev) => {
    if (!portal.contains(ev.target) && !moreBtn.contains(ev.target)) {
      closeClassicMorePortal();
    }
  };
  const onDocKey = (ev) => {
    if (ev.key === "Escape") {
      closeClassicMorePortal();
    }
  };
  const onReflowClose = () => {
    closeClassicMorePortal();
  };
  const viewContainer = document.getElementById("view-container");

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKey);
  window.addEventListener("resize", onReflowClose);
  viewContainer?.addEventListener("scroll", onReflowClose, { passive: true });

  activeMorePortalCleanup = () => {
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onDocKey);
    window.removeEventListener("resize", onReflowClose);
    viewContainer?.removeEventListener("scroll", onReflowClose);
  };
}

function cleanupMoreMenuListeners() {
  closeClassicMorePortal();
  closeUmbraAddPortal();
  if (activeMoreMenuCleanup) {
    activeMoreMenuCleanup();
    activeMoreMenuCleanup = null;
  }
  if (activeAlbumResizeObserver) {
    activeAlbumResizeObserver.disconnect();
    activeAlbumResizeObserver = null;
  }
}

export function closeArtistBioDrawer() {
  cleanupMoreMenuListeners();
  const backdrop = document.getElementById("artist-bio-drawer-backdrop");
  if (!backdrop) return;
  if (bioDrawerKeyHandler) {
    document.removeEventListener("keydown", bioDrawerKeyHandler);
    bioDrawerKeyHandler = null;
  }
  backdrop.classList.remove("is-open");
  clearTimeout(bioDrawerCloseTimer);
  bioDrawerCloseTimer = setTimeout(() => {
    backdrop.remove();
  }, 240);
}

function openArtistBioDrawer(artist, avatarUrl, statsLabel) {
  closeArtistBioDrawer();
  clearTimeout(bioDrawerCloseTimer);
  bioDrawerCloseTimer = null;

  const paragraphs = String(artist.description || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");

  const backdrop = document.createElement("div");
  backdrop.id = "artist-bio-drawer-backdrop";
  backdrop.className = "artist-bio-drawer-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-label", `Biografía de ${artist.name}`);
  backdrop.innerHTML = `
    <aside class="artist-bio-drawer">
      <div class="artist-bio-drawer-head">
        <div class="artist-bio-drawer-identity">
          <div class="artist-bio-drawer-thumb">
            ${
              avatarUrl
                ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(artist.name)}" />`
                : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
            }
          </div>
          <div class="artist-bio-drawer-titles">
            <span class="artist-hero-badge-label">BIOGRAFÍA</span>
            <h2>${escapeHtml(artist.name)}</h2>
            ${statsLabel ? `<p>${escapeHtml(statsLabel)}</p>` : ""}
          </div>
        </div>
        <button id="artist-bio-drawer-close" class="artist-bio-drawer-close" type="button" aria-label="Cerrar biografía">&times;</button>
      </div>
      <div class="artist-bio-drawer-body">
        ${paragraphs || `<p>${escapeHtml(artist.description || "")}</p>`}
      </div>
    </aside>
  `;

  document.body.appendChild(backdrop);

  const closeBtn = backdrop.querySelector("#artist-bio-drawer-close");
  closeBtn?.addEventListener("click", closeArtistBioDrawer);
  backdrop.addEventListener("click", (ev) => {
    if (ev.target === backdrop) {
      closeArtistBioDrawer();
    }
  });

  bioDrawerKeyHandler = (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeArtistBioDrawer();
    }
  };
  document.addEventListener("keydown", bioDrawerKeyHandler);

  requestAnimationFrame(() => {
    backdrop.classList.add("is-open");
    closeBtn?.focus({ preventScroll: true });
  });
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
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Descargando ${Math.round(job.progress || 0)}%</button>`;
  }
  if (job?.status === "processing") {
    return `<button class="btn btn-secondary btn-sm dl-btn" disabled>Procesando...</button>`;
  }
  if (job?.status === "error") {
    return `<button class="btn btn-secondary btn-sm dl-btn error" data-video-id="${escapeHtml(track.videoId)}">Reintentar</button>`;
  }
  return `<button class="btn btn-secondary btn-sm dl-btn" data-video-id="${escapeHtml(track.videoId)}">Descargar</button>`;
}

function getUmbraDownloadButtonState(track) {
  const job = state.downloads.get(track.videoId);
  const alreadySaved = state.savedVideoIds.has(track.videoId);

  if (alreadySaved || job?.status === "completed") {
    return {
      className: "dl-btn umbra-row-icon-btn done",
      disabled: true,
      ariaLabel: "Descargado",
      html: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>`,
    };
  }
  if (job?.status === "downloading") {
    const pct = Math.round(job.progress || 0);
    return {
      className: "dl-btn umbra-row-icon-btn is-busy",
      disabled: true,
      ariaLabel: "Descargando",
      html: `<span class="umbra-dl-pct">${pct}%</span>`,
    };
  }
  if (job?.status === "queued" || job?.status === "waiting" || job?.status === "processing") {
    return {
      className: "dl-btn umbra-row-icon-btn is-busy",
      disabled: true,
      ariaLabel: "Preparando descarga",
      html: `<span class="umbra-dl-pct">&hellip;</span>`,
    };
  }
  if (job?.status === "error") {
    return {
      className: "dl-btn umbra-row-icon-btn error",
      disabled: false,
      ariaLabel: "Reintentar descarga",
      html: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>`,
    };
  }
  return {
    className: "dl-btn umbra-row-icon-btn",
    disabled: false,
    ariaLabel: "Descargar canción",
    html: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11" /><path d="M7.5 10.5 12 15l4.5-4.5" /><path d="M4.5 19.5h15" /></svg>`,
  };
}

function formatUmbraPlayCount(raw) {
  let s = String(raw ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\b(plays?|views?|reproducciones?|visualizaciones?|reprod\.?)\b/gi, "")
    .trim();
  if (!s) return "";

  let multiplier = 1;
  if (/\bmil\s*(?:m|millones?)\b/i.test(s)) {
    multiplier = 1_000_000_000;
    s = s.replace(/\bmil\s*(?:m|millones?)\b/gi, "").trim();
  } else if (/(?:\bb\b|bn|billions?)\s*$/i.test(s) || /\d\s*b$/i.test(s)) {
    multiplier = 1_000_000_000;
    s = s.replace(/(?:bn|billions?|b)\s*$/i, "").trim();
  } else if (/(?:\bm\b|millones?|mill\.?)\s*$/i.test(s) || /\d\s*m$/i.test(s)) {
    multiplier = 1_000_000;
    s = s.replace(/(?:millones?|mill\.?|m)\s*$/i, "").trim();
  } else if (/(?:\bk\b|mil)\s*$/i.test(s) || /\d\s*k$/i.test(s)) {
    multiplier = 1_000;
    s = s.replace(/(?:mil|k)\s*$/i, "").trim();
  }

  let numericStr = s.replace(/\s+/g, "");
  if (multiplier > 1) {
    // Abbreviated values: handle Spanish decimal comma ("4,7 M") vs dot ("3.5B")
    if (/^\d{1,3}(?:\.\d{3})+$/.test(numericStr)) {
      numericStr = numericStr.replace(/\./g, "");
    } else {
      numericStr = numericStr.replace(/,/g, ".");
    }
  } else {
    // Full integer counts: strip thousand separators (commas, dots, spaces)
    numericStr = numericStr.replace(/[,.]/g, "");
  }

  const base = Number(numericStr);
  if (!Number.isFinite(base) || base <= 0) return "";
  const n = base * multiplier;

  if (n >= 1_000_000) {
    const millions = n / 1_000_000;
    if (millions >= 1000) {
      const formatted = Math.round(millions).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
      return `${formatted} M`;
    }
    if (millions >= 10) {
      return `${Math.round(millions)} M`;
    }
    const rounded = Math.round(millions * 10) / 10;
    return `${String(rounded).replace(".", ",").replace(/,0$/, "")} M`;
  }
  if (n >= 1_000) {
    return `${Math.round(n / 1_000)} mil`;
  }
  return String(Math.round(n));
}

function renderUmbraDownloadButton(track) {
  const st = getUmbraDownloadButtonState(track);
  return `<button class="${st.className}" type="button" data-video-id="${escapeHtml(track.videoId)}" aria-label="${st.ariaLabel}"${st.disabled ? " disabled" : ""}>${st.html}</button>`;
}

function renderArtistTrackSkeletonRows(count = 6) {
  return Array.from({ length: count }, (_, idx) => `
    <tr class="track-row skel-track-row">
      <td><span class="skel-bar is-skeleton" style="width:16px;height:11px;"></span></td>
      <td>
        <div class="remote-track-cell">
          <div class="skel-thumb is-skeleton"></div>
          <div class="track-primary" style="gap:6px;flex:1;">
            <span class="skel-bar is-skeleton" style="width:${54 + ((idx * 17) % 34)}%;height:12px;"></span>
            <span class="skel-bar is-skeleton" style="width:${30 + ((idx * 13) % 24)}%;height:10px;"></span>
          </div>
        </div>
      </td>
      <td><span class="skel-bar is-skeleton" style="width:${58 + ((idx * 11) % 30)}%;height:11px;"></span></td>
      <td><span class="skel-bar is-skeleton" style="width:36px;height:11px;"></span></td>
      <td><div class="row-actions"><span class="skel-pill sm is-skeleton"></span></div></td>
    </tr>
  `).join("");
}

function renderArtistAlbumSkeletons(count = 5) {
  return Array.from({ length: count }, (_, idx) => `
    <div class="skel-album-card">
      <div class="skel-album-cover is-skeleton"></div>
      <span class="skel-bar is-skeleton" style="width:${64 + ((idx * 19) % 28)}%;height:12px;"></span>
      <span class="skel-bar is-skeleton" style="width:42%;height:10px;"></span>
    </div>
  `).join("");
}

function getSharedCoverVariantTag(track, coverCounts) {
  const thumb = String(track?.thumbnailUrl || "").trim();
  if (!thumb || (coverCounts.get(thumb) || 0) <= 1) return "";
  const title = String(track?.title || "");
  if (/\bremix\b/i.test(title)) return "REMIX";
  if (/\b(feat\.?|ft\.?)\b/i.test(title)) return "FEAT.";
  return "";
}

function renderClassicArtistSkeleton(preview, isSlow, cols = 6) {
  const hasPreviewName = Boolean(preview?.name);
  const previewAvatarUrl = preview?.thumbnailUrl ? buildThumbUrl(preview.thumbnailUrl) : "";
  const popCols = Math.min(CS_SLEEVES_PER_ROW, Math.max(2, cols === 6 ? 5 : cols === 4 ? 3 : cols));

  const sleeveSkels = Array.from({ length: popCols }, (_, idx) => `
    <div class="track-sleeve is-skel" aria-hidden="true">
      <div class="track-sleeve-stage">
        <div class="track-sleeve-cover is-skeleton"></div>
      </div>
      <div class="track-v2-ledge">
        <span class="skel-bar is-skeleton" style="width:${64 + ((idx * 11) % 24)}%;height:9px;"></span>
      </div>
    </div>
  `).join("");

  const albumSkels = Array.from({ length: cols }, () => `
    <div class="artist-v2-album is-skel" aria-hidden="true">
      <div class="artist-v2-album-niche">
        <div class="artist-v2-album-stage">
          <div class="artist-v2-album-cover is-skeleton"></div>
        </div>
      </div>
      <div class="artist-v2-album-plaque-wrap">
        <div class="artist-v2-album-plaque">
          <span class="skel-bar is-skeleton" style="width:72%;height:8px;margin:0 auto;"></span>
        </div>
      </div>
    </div>
  `).join("");

  return `
    <div class="artist-shelf-container skeleton-section-wrap">
      <div class="artist-v2-cabinet-light" aria-hidden="true"></div>
      <div class="aether-slow-badge artist-slow-badge ${isSlow ? "is-visible" : ""}" aria-hidden="true">
        <img src="/assets/aether-icon.svg" alt="" />
      </div>

      <header class="artist-v2-header">
        <div class="artist-v2-lamp-glow" aria-hidden="true"></div>
        <img class="artist-v2-lamp" src="/assets/classic-shelf/parts/artist-ref-lamp.png" alt="" aria-hidden="true" draggable="false" />
        <div class="artist-v2-portrait-frame">
          <span class="artist-v2-portrait-bar is-top" aria-hidden="true"></span>
          <div class="artist-v2-portrait remote-img-box is-skeleton">
            ${
              previewAvatarUrl
                ? `<img data-remote-img="1" data-src="${escapeHtml(previewAvatarUrl)}" alt="${escapeHtml(preview?.name || "")}" draggable="false" />`
                : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" draggable="false" />`
            }
          </div>
          <span class="artist-v2-portrait-bar is-bottom" aria-hidden="true"></span>
        </div>

        <div class="artist-v2-meta">
          ${
            hasPreviewName
              ? `<h1 class="artist-v2-name">${escapeHtml(preview.name)}</h1>`
              : `<span class="skel-bar is-skeleton" style="width:240px;height:36px;"></span>`
          }
          <div class="artist-v2-controls">
            <span class="skel-pill is-skeleton" style="width:136px;height:34px;border-radius:999px;"></span>
            <span class="skel-pill is-skeleton" style="width:124px;height:34px;border-radius:999px;"></span>
            <span class="skel-pill is-skeleton" style="width:34px;height:34px;border-radius:50%;"></span>
          </div>
          <span class="skel-bar is-skeleton" style="width:186px;height:18px;border-radius:3px;"></span>
          <span class="skel-bar is-skeleton" style="width:82%;height:11px;"></span>
          <span class="skel-bar is-skeleton" style="width:62%;height:11px;"></span>
        </div>
      </header>

      <section class="artist-v2-popular" aria-label="Canciones populares">
        <div class="artist-v2-section-beam">
          <h2 class="artist-v2-beam-plaque">
            <span class="artist-v2-beam-star" aria-hidden="true">★</span>
            <span>CANCIONES POPULARES</span>
            <span class="artist-v2-beam-star" aria-hidden="true">★</span>
          </h2>
        </div>
        <div class="artist-v2-popular-case">
          <div class="artist-v2-pop-row" style="--pop-cols: ${popCols};">
            <div class="artist-v2-pop-plank" aria-hidden="true"></div>
            <div class="artist-v2-pop-grid">${sleeveSkels}</div>
            <div class="artist-v2-rail-front" aria-hidden="true">
              <span class="artist-v2-rail-post is-left"></span>
              <span class="artist-v2-rail-post is-inner-a"></span>
              <span class="artist-v2-rail-post is-inner-b"></span>
              <span class="artist-v2-rail-post is-right"></span>
            </div>
          </div>
        </div>
      </section>

      <section class="artist-v2-albums" aria-label="Álbumes y lanzamientos">
        <div class="artist-v2-section-beam">
          <h2 class="artist-v2-beam-plaque">
            <span class="artist-v2-beam-star" aria-hidden="true">★</span>
            <span>ÁLBUMES Y LANZAMIENTOS</span>
            <span class="artist-v2-beam-star" aria-hidden="true">★</span>
          </h2>
        </div>
        <div class="artist-v2-albums-case">
          <div class="artist-v2-alb-shelf" style="--alb-cols: ${cols};">
            <div class="artist-v2-alb-plank" aria-hidden="true"></div>
            <div class="artist-v2-alb-grid">${albumSkels}</div>
          </div>
        </div>
        <div class="artist-v2-albums-base" aria-hidden="true"></div>
      </section>
    </div>
  `;
}

function wireArtistHeaderInteractions(container, artist, songs, avatarUrl, statsLabel, actions) {
  const bioExcerpt = container.querySelector("#artist-bio-excerpt");
  const bioOpenBtn = container.querySelector("#artist-bio-open");
  if (bioExcerpt && bioOpenBtn) {
    const syncBioOverflow = () => {
      const overflows = bioExcerpt.scrollHeight > bioExcerpt.clientHeight + 2;
      bioOpenBtn.classList.toggle("hidden", !overflows);
    };
    syncBioOverflow();
    requestAnimationFrame(syncBioOverflow);
    bioOpenBtn.addEventListener("click", () => {
      openArtistBioDrawer(artist, avatarUrl, statsLabel);
    });
  }

  container.querySelector("#artist-play-all")?.addEventListener("click", () => {
    if (songs.length > 0) {
      actions.promotePlayedArtist(artist);
      actions.playList(songs, 0, artist.name);
    }
  });

  container.querySelector("#artist-follow-btn")?.addEventListener("click", () => {
    actions.toggleFollowArtist({
      name: artist.name,
      browseId: artist.browseId || "",
      thumbnailUrl: artist.thumbnailUrl || "",
    });
  });

  const moreBtn = container.querySelector("#artist-more-btn");
  const moreMenu = container.querySelector("#artist-more-menu");
  if (moreBtn && moreMenu) {
    const closeMenu = () => {
      moreMenu.classList.add("hidden");
      moreBtn.setAttribute("aria-expanded", "false");
    };
    const onDocClick = (ev) => {
      if (!ev.target.closest(".artist-more-wrap")) {
        closeMenu();
      }
    };
    const onDocKey = (ev) => {
      if (ev.key === "Escape") {
        closeMenu();
      }
    };

    moreBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const willOpen = moreMenu.classList.contains("hidden");
      moreMenu.classList.toggle("hidden", !willOpen);
      moreBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });

    moreMenu.querySelectorAll("[data-artist-action]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const action = btn.dataset.artistAction;
        closeMenu();
        if (action === "shuffle" && songs.length > 0) {
          actions.promotePlayedArtist(artist);
          const shuffled = [...songs].sort(() => Math.random() - 0.5);
          actions.playList(shuffled, 0, `${artist.name} · Aleatorio`);
        } else if (action === "enqueue-top" && songs.length > 0) {
          songs.slice(0, 10).forEach((track) => actions.enqueue(track));
        } else if (action === "bio" && artist.description) {
          openArtistBioDrawer(artist, avatarUrl, statsLabel);
        } else if (action === "share") {
          const shareUrl = artist.browseId
            ? `https://music.youtube.com/channel/${artist.browseId}`
            : String(artist.name || "");
          try {
            navigator.clipboard?.writeText(shareUrl)?.catch?.(() => {});
          } catch {
            // Clipboard unavailable
          }
          moreBtn.classList.add("is-copied");
          setTimeout(() => moreBtn.classList.remove("is-copied"), 1100);
        } else if (action === "refresh") {
          actions.openArtistProfile(
            { name: artist.name, browseId: artist.browseId || "", thumbnailUrl: artist.thumbnailUrl || "" },
            true,
            false
          );
        }
      });
    });

    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onDocKey);
    activeMoreMenuCleanup = () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onDocKey);
    };
  }
}

function renderClassicArtistCollector(container, ctx) {
  const { artist, songs, albums, current, avatarUrl, followed, statsLabel, animateArrival, actions } = ctx;
  const currentKey = getTrackKey(current);

  const statsParts = [];
  if (artist.subscribers) statsParts.push(`${artist.subscribers} suscriptores`);
  if (artist.monthlyListeners) statsParts.push(`${artist.monthlyListeners} oyentes`);
  const statsText = statsParts.join(" • ") || statsLabel;

  // Count shared covers so Remix / feat. variants can show a tiny discreet badge
  const coverCounts = new Map();
  for (const s of songs) {
    const key = String(s?.thumbnailUrl || "").trim();
    if (key) coverCounts.set(key, (coverCounts.get(key) || 0) + 1);
  }

  const bioHtml = artist.description
    ? `<p id="artist-v2-bio" class="artist-v2-bio ${animateArrival ? "content-crossfade" : ""}" tabindex="0">${escapeHtml(artist.description)}</p>`
    : "";

  const heroHtml = `
    <header class="artist-v2-header">
      <div class="artist-v2-lamp-glow" aria-hidden="true"></div>
      <img class="artist-v2-lamp" src="/assets/classic-shelf/parts/artist-ref-lamp.png" alt="" aria-hidden="true" draggable="false" />
      <div class="artist-v2-portrait-frame">
        <span class="artist-v2-portrait-bar is-top" aria-hidden="true"></span>
        <div class="artist-v2-portrait remote-img-box ${avatarUrl ? "is-skeleton" : "is-fallback is-loaded"}">
          ${
            avatarUrl
              ? `<img data-remote-img="1" data-src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(artist.name)}" draggable="false" />`
              : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" draggable="false" />`
          }
        </div>
        <span class="artist-v2-portrait-bar is-bottom" aria-hidden="true"></span>
      </div>

      <div class="artist-v2-meta">
        <h1 class="artist-v2-name">${escapeHtml(artist.name)}</h1>
        <div class="artist-v2-controls ${animateArrival ? "content-crossfade" : ""}">
          <button id="artist-play-all" class="artist-v2-brass-btn is-primary" type="button" ${songs.length === 0 ? "disabled" : ""}>
            <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
            <span>REPRODUCIR</span>
          </button>
          <button id="artist-follow-btn" class="artist-v2-brass-btn is-follow${followed ? " following" : ""}" type="button" aria-pressed="${followed ? "true" : "false"}">
            <span>${followed ? "SIGUIENDO &#10003;" : "SEGUIR"}</span>
          </button>
          <div class="artist-more-wrap">
            <button id="artist-more-btn" class="artist-v2-more-btn" type="button" aria-label="Más opciones" aria-haspopup="menu" aria-expanded="false">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
                <circle cx="5.5" cy="12" r="1.9" />
                <circle cx="12" cy="12" r="1.9" />
                <circle cx="18.5" cy="12" r="1.9" />
              </svg>
            </button>
          </div>
        </div>
        ${statsText ? `<p class="artist-v2-stats ${animateArrival ? "content-crossfade" : ""}">${escapeHtml(statsText)}</p>` : ""}
        ${bioHtml}
      </div>
    </header>
  `;

  // Scalable Popular Tracks shelves (ALL songs rendered dynamically, zero 10-track cap)
  const initialHostWidth = getClassicHostWidth(container);
  const initialPopCols = getClassicPopCols(initialHostWidth);
  let popularHtml = "";
  if (songs.length > 0) {
    popularHtml = `
      <section class="artist-v2-popular ${animateArrival ? "content-crossfade" : ""}" aria-label="Canciones populares">
        <div class="artist-v2-section-beam">
          <h2 class="artist-v2-beam-plaque">
            <span class="artist-v2-beam-star" aria-hidden="true">★</span>
            <span>CANCIONES POPULARES</span>
            <span class="artist-v2-beam-star" aria-hidden="true">★</span>
          </h2>
        </div>
        <div class="artist-v2-popular-case">${buildClassicPopularShelvesHtml(songs, initialPopCols, currentKey, coverCounts)}</div>
      </section>
    `;
  }

  // Scalable Modular Albums Bookcase (6 vertical ebony-divided niches on desktop)
  const initialCols = getClassicAlbumCols(initialHostWidth);
  let albumsHtml = "";
  if (albums.length > 0) {
    albumsHtml = `
      <section class="artist-v2-albums ${animateArrival ? "content-crossfade" : ""}" aria-label="Álbumes y lanzamientos">
        <div class="artist-v2-section-beam">
          <h2 class="artist-v2-beam-plaque">
            <span class="artist-v2-beam-star" aria-hidden="true">★</span>
            <span>ÁLBUMES Y LANZAMIENTOS</span>
            <span class="artist-v2-beam-star" aria-hidden="true">★</span>
          </h2>
        </div>
        <div class="artist-v2-albums-case">${buildClassicAlbumShelvesHtml(albums, initialCols)}</div>
        <div class="artist-v2-albums-base" aria-hidden="true"></div>
      </section>
    `;
  }

  container.innerHTML = `<div class="artist-shelf-container"><div class="artist-v2-cabinet-light" aria-hidden="true"></div>${heroHtml}${popularHtml}${albumsHtml}</div>`;
  bindRemoteImages(container);

  wireArtistHeaderInteractions(container, artist, songs, avatarUrl, statsLabel, actions);

  const moreBtn = container.querySelector("#artist-more-btn");
  if (moreBtn) {
    moreBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openClassicMorePortal(moreBtn, artist, songs, actions);
    });
  }

  // Clicking integrated bio opens the full un-truncated bio drawer without any floating button
  const bioEl = container.querySelector("#artist-v2-bio");
  if (bioEl) {
    const openBio = () => openArtistBioDrawer(artist, avatarUrl, statsLabel);
    bioEl.addEventListener("click", openBio);
    bioEl.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openBio();
      }
    });
  }

  // Delegated popular track sleeve interactions (survives responsive reflow)
  const popularCase = container.querySelector(".artist-v2-popular-case");
  if (popularCase && songs.length > 0) {
    const playTrackAt = (idx) => {
      if (!songs[idx]) return;
      actions.promotePlayedArtist(artist);
      actions.playList(songs, idx, artist.name);
      actions.navigate("now-playing");
    };

    popularCase.addEventListener("click", (ev) => {
      const favBtn = ev.target.closest(".btn-track-fav");
      if (favBtn) {
        ev.stopPropagation();
        const track = songs[Number(favBtn.dataset.idx)];
        if (!track) return;
        actions.toggleFavorite(track);
        const liked = isTrackFavorite(track);
        favBtn.classList.toggle("is-liked", liked);
        favBtn.setAttribute("aria-pressed", liked ? "true" : "false");
        favBtn.setAttribute("aria-label", liked ? "Quitar de Favoritos" : "Guardar en Favoritos");
        favBtn.innerHTML = liked ? "&#9829;" : "&#9825;";
        return;
      }

      const addBtn = ev.target.closest(".btn-track-add");
      if (addBtn) {
        ev.stopPropagation();
        const track = songs[Number(addBtn.dataset.idx)];
        if (track) actions.enqueue(track);
        return;
      }

      const card = ev.target.closest(".track-sleeve");
      if (card) {
        playTrackAt(Number(card.dataset.idx));
      }
    });

    popularCase.addEventListener("keydown", (ev) => {
      const card = ev.target.closest(".track-sleeve");
      if (!card || ev.target !== card) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        playTrackAt(Number(card.dataset.idx));
      }
    });
  }

  // Delegated lower shelf album clicks (card = open album view, hover button = quick play) + responsive row reflow
  const albumsCase = container.querySelector(".artist-v2-albums-case");
  if (albumsCase && albums.length > 0) {
    albumsCase.addEventListener("click", (ev) => {
      const quickPlay = ev.target.closest(".artist-v2-album-play");
      if (quickPlay) {
        ev.stopPropagation();
        const alb = albums[Number(quickPlay.dataset.albIdx)];
        if (alb) actions.playAlbum(alb, artist);
        return;
      }
      const btn = ev.target.closest(".artist-v2-album");
      if (!btn || btn.classList.contains("is-skel")) return;
      const alb = albums[Number(btn.dataset.albIdx)];
      if (alb) actions.openAlbum({ ...alb, artist: extractReleaseArtistName(alb, artist?.name || "") }, artist);
    });
    albumsCase.addEventListener("keydown", (ev) => {
      const btn = ev.target.closest(".artist-v2-album");
      if (!btn || ev.target !== btn || btn.classList.contains("is-skel")) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        const alb = albums[Number(btn.dataset.albIdx)];
        if (alb) actions.openAlbum(alb, artist);
      }
    });
  }

  const shelfRoot = container.querySelector(".artist-shelf-container");
  if (shelfRoot && typeof ResizeObserver !== "undefined" && (popularCase || albumsCase)) {
    let currentPopCols = initialPopCols;
    let currentAlbCols = initialCols;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width || shelfRoot.clientWidth;
      if (popularCase && songs.length > 0) {
        const nextPopCols = getClassicPopCols(w);
        if (nextPopCols !== currentPopCols) {
          currentPopCols = nextPopCols;
          popularCase.innerHTML = buildClassicPopularShelvesHtml(songs, nextPopCols, currentKey, coverCounts);
          bindRemoteImages(popularCase);
        }
      }
      if (albumsCase && albums.length > 0) {
        const nextAlbCols = getClassicAlbumCols(w);
        if (nextAlbCols !== currentAlbCols) {
          currentAlbCols = nextAlbCols;
          albumsCase.innerHTML = buildClassicAlbumShelvesHtml(albums, nextAlbCols);
          bindRemoteImages(albumsCase);
        }
      }
    });
    ro.observe(shelfRoot);
    activeAlbumResizeObserver = ro;
  }
}

function trackMatchesArtistName(track, targetName) {
  const norm = (s) =>
    String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const targetNorm = norm(targetName);
  const rawArtist = String(track?.artist || "").trim();
  if (!targetNorm || !rawArtist) return true;
  const parts = rawArtist.split(/\s*(?:,|&|;|\bfeat\.?|\bft\.?|\bfeaturing\b|\s+[x×]\s+)\s*/i);
  return parts.some((p) => norm(p) === targetNorm);
}

let activeArtistDiscogKey = "";
let activeArtistDiscogTab = "all";

export function renderArtistView(container, actions) {
  cleanupMoreMenuListeners();

  if (state.artistProfileLoading && !state.activeArtistProfile) {
    const preview = state.artistProfilePreview;
    if (isClassicShelfTheme()) {
      container.innerHTML = renderClassicArtistSkeleton(preview, state.artistProfileSlow, getClassicAlbumCols(getClassicHostWidth(container)));
      bindRemoteImages(container);
      return;
    }
    const hasPreviewName = Boolean(preview?.name);
    const previewAvatarUrl = preview?.thumbnailUrl ? buildThumbUrl(preview.thumbnailUrl) : "";

    const isUmbraSkel = usesEditorialViews();
    if (isUmbraSkel) {
      container.innerHTML = `
        <div class="artist-view umbra-artist-view skeleton-section-wrap">
          <div class="aether-slow-badge artist-slow-badge ${state.artistProfileSlow ? "is-visible" : ""}" aria-hidden="true">
            <img src="/assets/aether-icon.svg" alt="" />
          </div>
          <header class="umbra-artist-hero is-skel">
            <div class="umbra-artist-banner-wrap is-skeleton" aria-hidden="true"></div>
            <div class="umbra-artist-banner-scrim" aria-hidden="true"></div>
            <div class="umbra-artist-hero-content">
              ${
                hasPreviewName
                  ? `<span class="umbra-artist-badge"><span class="umbra-artist-badge-dot" aria-hidden="true">&#9679;</span><span class="artist-hero-badge-label">ARTISTA</span></span>
                     <h1 class="umbra-artist-title">${escapeHtml(preview.name)}</h1>`
                  : `<span class="skel-bar is-skeleton" style="width:128px;height:14px;"></span>
                     <span class="skel-bar is-skeleton" style="width:280px;height:44px;margin-top:8px;"></span>`
              }
              <span class="skel-bar is-skeleton" style="width:210px;height:12px;margin-top:10px;"></span>
              <div class="umbra-artist-controls">
                <span class="skel-pill is-skeleton" style="width:136px;height:38px;border-radius:999px;"></span>
                <span class="skel-pill is-skeleton" style="width:112px;height:38px;border-radius:999px;"></span>
                <span class="skel-pill is-skeleton" style="width:38px;height:38px;border-radius:50%;"></span>
              </div>
              <span class="skel-bar is-skeleton" style="width:82%;height:11px;margin-top:12px;"></span>
              <span class="skel-bar is-skeleton" style="width:58%;height:11px;margin-top:6px;"></span>
            </div>
          </header>
          <section class="artist-popular-tracks">
            <span class="skel-bar skel-label is-skeleton" style="width:168px;margin-bottom:6px;"></span>
            <table class="track-table">
              <tbody>${renderArtistTrackSkeletonRows(6)}</tbody>
            </table>
          </section>
          <section class="artist-albums-section">
            <span class="skel-bar skel-label is-skeleton" style="width:196px;margin-bottom:6px;"></span>
            <div class="albums-grid">${renderArtistAlbumSkeletons(5)}</div>
          </section>
        </div>
      `;
      bindRemoteImages(container);
      return;
    }

    container.innerHTML = `
      <div class="artist-view skeleton-section-wrap">
        <div class="aether-slow-badge artist-slow-badge ${state.artistProfileSlow ? "is-visible" : ""}" aria-hidden="true">
          <img src="/assets/aether-icon.svg" alt="" />
        </div>
        <header class="artist-header">
          <div class="artist-hero-avatar-box remote-img-box is-skeleton">
            ${
              previewAvatarUrl
                ? `<img data-remote-img="1" data-src="${escapeHtml(previewAvatarUrl)}" alt="${escapeHtml(preview?.name || "")}" />`
                : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
            }
          </div>
          <div class="artist-hero-meta">
            ${
              hasPreviewName
                ? `
                  <div class="artist-hero-badge">
                    <span class="artist-hero-badge-label">ARTISTA</span>
                  </div>
                  <h1 class="artist-hero-title">${escapeHtml(preview.name)}</h1>
                `
                : `
                  <span class="skel-bar skel-tag is-skeleton"></span>
                  <span class="skel-bar skel-title is-skeleton" style="height:30px;width:236px;"></span>
                `
            }
            <div class="artist-hero-controls-row">
              <span class="skel-pill is-skeleton" style="width:120px;height:36px;"></span>
              <span class="skel-pill is-skeleton" style="width:104px;height:36px;"></span>
              <span class="skel-pill is-skeleton" style="width:36px;height:36px;border-radius:50%;"></span>
              <span class="skel-bar skel-meta is-skeleton" style="width:144px;"></span>
            </div>
            <div class="artist-bio-inline">
              <span class="skel-bar is-skeleton" style="width:88%;height:11px;"></span>
              <span class="skel-bar is-skeleton" style="width:66%;height:11px;margin-top:7px;"></span>
            </div>
          </div>
        </header>

        <section class="artist-popular-tracks">
          <span class="skel-bar skel-label is-skeleton" style="width:168px;margin-bottom:6px;"></span>
          <table class="track-table">
            <tbody>${renderArtistTrackSkeletonRows(6)}</tbody>
          </table>
        </section>

        <section class="artist-albums-section">
          <span class="skel-bar skel-label is-skeleton" style="width:196px;margin-bottom:6px;"></span>
          <div class="albums-grid">${renderArtistAlbumSkeletons(5)}</div>
        </section>
      </div>
    `;
    bindRemoteImages(container);
    return;
  }

  if (state.artistProfileError && !state.activeArtistProfile) {
    container.innerHTML = `
      <div class="error-banner">
        <span>${escapeHtml(state.artistProfileError)}</span>
        <button id="artist-retry-btn" class="btn btn-secondary btn-sm">Reintentar</button>
      </div>
    `;
    container.querySelector("#artist-retry-btn")?.addEventListener("click", () => {
      if (state.artistProfileKey) {
        actions.openArtistProfile(state.artistProfilePreview || { name: state.artistProfileKey }, true);
      }
    });
    return;
  }

  const profile = state.activeArtistProfile;
  if (!profile?.artist) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>Perfil de artista</h2>
        <p>Elige un artista desde Principal o desde el buscador para ver su música.</p>
      </div>
    `;
    return;
  }

  const artist = profile.artist;
  const rawSongs = Array.isArray(profile.songs) ? profile.songs : [];
  const songs = rawSongs.filter((tr) => trackMatchesArtistName(tr, artist.name));
  const albums = Array.isArray(profile.albums) ? profile.albums : [];
  const current = getCurrentTrack();
  const avatarUrl = artist.thumbnailUrl ? buildThumbUrl(artist.thumbnailUrl) : "";
  const bannerUrl = artist.bannerUrl ? buildThumbUrl(artist.bannerUrl) : avatarUrl;
  const followed = isArtistFollowed(artist);
  const animateArrival = Boolean(state.artistProfileJustLoaded);
  state.artistProfileJustLoaded = false;

  const isUmbra = usesEditorialViews();
  const isVerified = Boolean(artist.browseId || artist.subscribers);
  const badgeLabel = isVerified ? "ARTISTA VERIFICADO" : "ARTISTA";

  const metaParts = [];
  if (artist.subscribers) metaParts.push(`${artist.subscribers} suscriptores`);
  if (artist.monthlyListeners) {
    metaParts.push(`${artist.monthlyListeners} oyentes mensuales`);
  }
  const statsLabel = metaParts.join(" · ");

  if (isClassicShelfTheme()) {
    renderClassicArtistCollector(container, {
      artist,
      songs,
      albums,
      current,
      avatarUrl,
      followed,
      isVerified,
      statsLabel,
      animateArrival,
      actions,
    });
    return;
  }

  const mountKey = `${isUmbra ? "umbra" : "base"}:${String(artist.browseId || artist.name || "").trim().toLowerCase()}`;
  const existingView = container.querySelector('.artist-view[data-artist-mounted-key]');
  if (existingView && existingView.dataset.artistMountedKey === mountKey && !animateArrival) {
    const followBtn = existingView.querySelector("#artist-follow-btn");
    if (followBtn) {
      followBtn.classList.toggle("following", followed);
      followBtn.setAttribute("aria-pressed", followed ? "true" : "false");
      followBtn.innerHTML = followed ? "Siguiendo &#10003;" : "Seguir";
    }
    existingView.querySelectorAll(".artist-song-row").forEach((row) => {
      const idx = Number(row.dataset.idx);
      const tr = songs[idx];
      if (!tr) return;
      const isPlaying = Boolean(current && current.isRemote && current.videoId === tr.videoId);
      row.classList.toggle("playing", isPlaying);
      const numCell = row.querySelector("td");
      if (numCell) numCell.innerHTML = isPlaying ? "&#9654;" : String(idx + 1);
      const likeBtn = row.querySelector(".btn-artist-like");
      if (likeBtn) {
        const liked = isTrackFavorite(tr);
        likeBtn.classList.toggle("liked", liked);
        likeBtn.setAttribute("aria-pressed", liked ? "true" : "false");
        const svg = likeBtn.querySelector("svg");
        if (svg) svg.setAttribute("fill", liked ? "currentColor" : "none");
      }
      if (isUmbra) {
        const dlBtn = row.querySelector(".dl-btn");
        if (dlBtn) {
          const st = getUmbraDownloadButtonState(tr);
          dlBtn.className = st.className;
          dlBtn.disabled = st.disabled;
          dlBtn.setAttribute("aria-label", st.ariaLabel);
          if (dlBtn.innerHTML !== st.html) {
            dlBtn.innerHTML = st.html;
          }
        }
      }
    });
    existingView.querySelectorAll(".album-card").forEach((card) => {
      const alb = albums[Number(card.dataset.albIdx)];
      const isAlbLoading = Boolean(state.loadingAlbumId && alb?.browseId && state.loadingAlbumId === alb.browseId);
      card.classList.toggle("is-loading", isAlbLoading);
    });
    return;
  }

  const bioInlineHtml = artist.description
    ? `
      <div class="artist-bio-inline ${animateArrival ? "content-crossfade" : ""}">
        <p id="artist-bio-excerpt" class="artist-bio-excerpt">${escapeHtml(artist.description)}</p>
        <button id="artist-bio-open" class="artist-bio-read-btn hidden" type="button">
          <span>Leer más</span>
          <svg viewBox="0 0 24 24" width="12.5" height="12.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M7 17 17 7" />
            <path d="M8 7h9v9" />
          </svg>
        </button>
      </div>
    `
    : "";

  const verifiedSvg = isVerified
    ? `<svg class="artist-verified-svg" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M12 1.75l2.14 1.62 2.68-.18 1.24 2.38 2.48 1.03.18 2.68L22.25 12l-1.53 2.22-.18 2.68-2.48 1.03-1.24 2.38-2.68-.18L12 22.25l-2.14-1.62-2.68.18-1.24-2.38-2.48-1.03-.18-2.68L1.75 12l1.53-2.22.18-2.68 2.48-1.03 1.24-2.38 2.68.18L12 1.75zm-1.18 13.78l5.65-5.65-1.42-1.41-4.23 4.23-1.92-1.92-1.41 1.41 3.33 3.34z"/></svg>`
    : "";

  const heroHtml = isUmbra
    ? `
    <header class="umbra-artist-hero">
      <div class="umbra-artist-banner-wrap ${bannerUrl ? "remote-img-box is-skeleton" : "is-fallback is-loaded"}" aria-hidden="true">
        ${
          bannerUrl
            ? `<img decoding="async" data-remote-img="1" data-src="${escapeHtml(bannerUrl)}" alt="${escapeHtml(artist.name)}" />`
            : ""
        }
      </div>
      <div class="umbra-artist-banner-scrim" aria-hidden="true"></div>
      <div class="umbra-artist-hero-content">
        <div class="umbra-artist-badge">
          ${isVerified ? verifiedSvg : `<span class="umbra-artist-badge-dot" aria-hidden="true">&#9679;</span>`}
          <span class="artist-hero-badge-label">${badgeLabel}</span>
        </div>
        <h1 class="umbra-artist-title">${escapeHtml(artist.name)}</h1>
        ${statsLabel ? `<p class="umbra-artist-stats ${animateArrival ? "content-crossfade" : ""}">${escapeHtml(statsLabel)}</p>` : ""}
        <div class="umbra-artist-controls ${animateArrival ? "content-crossfade" : ""}">
          <button id="artist-play-all" class="btn-artist-play" type="button" ${songs.length === 0 ? "disabled" : ""}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
            <span>Reproducir</span>
          </button>
          <button id="artist-follow-btn" class="btn-artist-follow${followed ? " following" : ""}" type="button" aria-pressed="${followed ? "true" : "false"}">
            ${followed ? "Siguiendo &#10003;" : "Seguir"}
          </button>
          <div class="artist-more-wrap">
            <button id="artist-more-btn" class="btn-artist-more" type="button" aria-label="Más opciones" aria-haspopup="menu" aria-expanded="false">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                <circle cx="5.5" cy="12" r="1.8" />
                <circle cx="12" cy="12" r="1.8" />
                <circle cx="18.5" cy="12" r="1.8" />
              </svg>
            </button>
            <div id="artist-more-menu" class="artist-more-menu hidden" role="menu">
              <button class="artist-more-item" type="button" data-artist-action="shuffle" role="menuitem" ${songs.length === 0 ? "disabled" : ""}>Reproducir aleatorio</button>
              <button class="artist-more-item" type="button" data-artist-action="enqueue-top" role="menuitem" ${songs.length === 0 ? "disabled" : ""}>Añadir populares a la cola</button>
              ${artist.description ? `<button class="artist-more-item" type="button" data-artist-action="bio" role="menuitem">Leer biografía completa</button>` : ""}
              <button class="artist-more-item" type="button" data-artist-action="refresh" role="menuitem">Actualizar perfil</button>
            </div>
          </div>
        </div>
        ${bioInlineHtml}
      </div>
    </header>
  `
    : `
    <header class="artist-header">
      <div class="artist-hero-avatar-box remote-img-box ${avatarUrl ? "is-skeleton" : "is-fallback is-loaded"}">
        ${
          avatarUrl
            ? `<img data-remote-img="1" data-src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(artist.name)}" />`
            : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
        }
      </div>
      <div class="artist-hero-meta">
        <div class="artist-hero-badge">
          ${verifiedSvg}
          <span class="artist-hero-badge-label">${badgeLabel}</span>
        </div>
        <h1 class="artist-hero-title">${escapeHtml(artist.name)}</h1>
        <div class="artist-hero-controls-row ${animateArrival ? "content-crossfade" : ""}">
          <button id="artist-play-all" class="btn-artist-play" type="button" ${songs.length === 0 ? "disabled" : ""}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
            <span>Reproducir</span>
          </button>
          <button id="artist-follow-btn" class="btn-artist-follow${followed ? " following" : ""}" type="button" aria-pressed="${followed ? "true" : "false"}">
            ${followed ? "Siguiendo &#10003;" : "Seguir"}
          </button>
          <div class="artist-more-wrap">
            <button id="artist-more-btn" class="btn-artist-more" type="button" aria-label="Más opciones" aria-haspopup="menu" aria-expanded="false">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                <circle cx="5.5" cy="12" r="1.8" />
                <circle cx="12" cy="12" r="1.8" />
                <circle cx="18.5" cy="12" r="1.8" />
              </svg>
            </button>
            <div id="artist-more-menu" class="artist-more-menu hidden" role="menu">
              <button class="artist-more-item" type="button" data-artist-action="shuffle" role="menuitem" ${songs.length === 0 ? "disabled" : ""}>Reproducir aleatorio</button>
              <button class="artist-more-item" type="button" data-artist-action="enqueue-top" role="menuitem" ${songs.length === 0 ? "disabled" : ""}>Añadir populares a la cola</button>
              ${artist.description ? `<button class="artist-more-item" type="button" data-artist-action="bio" role="menuitem">Leer biografía completa</button>` : ""}
              <button class="artist-more-item" type="button" data-artist-action="refresh" role="menuitem">Actualizar perfil</button>
            </div>
          </div>
          ${statsLabel ? `<span class="artist-hero-stats">${escapeHtml(statsLabel)}</span>` : ""}
        </div>
        ${bioInlineHtml}
      </div>
    </header>
  `;

  const hasSongViews = isUmbra && songs.some((t) => formatUmbraPlayCount(t?.views).length > 0);
  let songsHtml = "";
  if (songs.length > 0) {
    const rows = songs
      .map((track, idx) => {
        const isPlaying = current && current.isRemote && current.videoId === track.videoId;
        const thumbUrl = track.thumbnailUrl ? buildThumbUrl(track.thumbnailUrl) : "";
        const staggerClass = animateArrival && idx < 10 ? " stagger-row" : "";
        const staggerStyle = animateArrival && idx < 10 ? ` style="--stagger-idx:${idx};"` : "";
        const formattedViews = hasSongViews ? formatUmbraPlayCount(track.views) : "";
        const viewsCell = hasSongViews
          ? `<td class="track-views-cell">${formattedViews ? escapeHtml(formattedViews) : ""}</td>`
          : "";
        const liked = isTrackFavorite(track);
        const actionsCellHtml = isUmbra
          ? `
              <div class="row-actions umbra-row-actions">
                <button class="btn-track-like btn-artist-like umbra-row-icon-btn${liked ? " liked" : ""}" type="button" data-idx="${idx}" aria-label="Me gusta" aria-pressed="${liked ? "true" : "false"}">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </button>
                <button class="btn-artist-add-menu umbra-row-icon-btn" type="button" data-idx="${idx}" aria-label="Añadir a cola o playlist" aria-haspopup="menu" aria-expanded="false">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>
                </button>
                ${renderUmbraDownloadButton(track)}
              </div>
          `
          : `
              <div class="row-actions">
                <button class="btn-track-like btn-artist-like${liked ? " liked" : ""}" data-idx="${idx}" aria-label="Me gusta" aria-pressed="${liked ? "true" : "false"}">
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </button>
                <button class="btn btn-ghost btn-sm btn-artist-enqueue" data-idx="${idx}">+ Cola</button>
                <button class="btn btn-ghost btn-sm btn-artist-pl" data-idx="${idx}">+ Playlist</button>
                ${renderDownloadButton(track)}
              </div>
          `;
        return `
          <tr class="track-row artist-song-row ${isPlaying ? "playing" : ""}${staggerClass}" data-idx="${idx}"${staggerStyle}>
            <td>${isPlaying ? "&#9654;" : idx + 1}</td>
            <td>
              <div class="remote-track-cell">
                <div class="track-thumb remote-img-box ${thumbUrl ? "is-skeleton" : "is-fallback is-loaded"}">
                  ${thumbUrl ? `<img data-remote-img="1" data-src="${escapeHtml(thumbUrl)}" alt="" />` : "&#9835;"}
                </div>
                <div class="track-primary">
                  <span class="track-name">${escapeHtml(track.title)}</span>
                  <span class="track-sub">${escapeHtml(track.artist)}</span>
                </div>
              </div>
            </td>
            <td>${escapeHtml(track.album || "YouTube Music")}</td>
            ${viewsCell}
            <td${isUmbra ? ' class="track-duration-cell"' : ""}>${formatTrackDuration(track)}</td>
            <td>
              ${actionsCellHtml}
            </td>
          </tr>
        `;
      })
      .join("");

    const theadHtml = isUmbra
      ? `
            <tr>
              <th>#</th>
              <th>Título</th>
              <th>Álbum</th>
              ${hasSongViews ? `<th class="col-views">Reprod.</th>` : ""}
              <th class="col-duration">Duración</th>
              <th class="col-actions">Acciones</th>
            </tr>
      `
      : `
            <tr>
              <th>#</th>
              <th>Título</th>
              <th>Álbum</th>
              ${hasSongViews ? `<th class="col-views">Reprod.</th>` : ""}
              <th>Duración</th>
              <th></th>
            </tr>
      `;

    songsHtml = `
      <section class="artist-popular-tracks ${animateArrival ? "content-crossfade" : ""}">
        <div class="artist-section-heading">CANCIONES POPULARES</div>
        <table class="track-table">
          <thead>
            ${theadHtml}
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </section>
    `;
  }

  let albumsHtml = "";
  const isBaseAetherArtist = isAetherBaseTheme();
  const artistDiscogIdentity = String(artist.browseId || artist.name || "").trim().toLowerCase();
  if (artistDiscogIdentity !== activeArtistDiscogKey) {
    activeArtistDiscogKey = artistDiscogIdentity;
    activeArtistDiscogTab = "all";
  }
  const classifyReleaseGroup = (alb) => {
    const t = String(alb?.type || "").toLowerCase();
    const count = Number(alb?.trackCount || 0);
    if (t === "album" || (t !== "single" && t !== "ep" && count >= 7)) return "albums";
    return "singles";
  };
  const hasMultipleGroups =
    isBaseAetherArtist &&
    albums.length > 1 &&
    albums.some((a) => classifyReleaseGroup(a) === "albums") &&
    albums.some((a) => classifyReleaseGroup(a) === "singles");
  const effectiveDiscogTab = hasMultipleGroups ? activeArtistDiscogTab : "all";

  if (albums.length > 0) {
    const cards = albums
      .map((alb, idx) => {
        const thumb = alb.thumbnailUrl ? buildThumbUrl(alb.thumbnailUrl) : "";
        const sub = [alb.year, formatReleaseTypeLabel(alb.type, alb.trackCount), formatReleaseTrackCount(alb.trackCount, alb.type)].filter(Boolean).join(" · ");
        const isAlbLoading = Boolean(state.loadingAlbumId && alb.browseId && state.loadingAlbumId === alb.browseId);
        const group = classifyReleaseGroup(alb);
        const isHidden = effectiveDiscogTab !== "all" && group !== effectiveDiscogTab;
        return `
          <div class="album-card ${isAlbLoading ? "is-loading" : ""}${isHidden ? " hidden" : ""}" role="button" tabindex="0" data-alb-idx="${idx}" data-release-group="${group}">
            <div class="album-cover-wrap">
              <div class="album-cover remote-img-box ${thumb ? "is-skeleton" : "is-fallback is-loaded"}">
                ${
                  thumb
                    ? `<img loading="lazy" decoding="async" data-lazy-cover="1" data-remote-img="1" data-src="${escapeHtml(thumb)}" alt="${escapeHtml(alb.title)}" />`
                    : `<img class="aether-fallback-mark" src="/assets/aether-icon.svg" alt="" />`
                }
              </div>
              <button class="rec-play-pill album-quick-play" type="button" data-alb-idx="${idx}" aria-label="Reproducir álbum">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </button>
            </div>
            <div class="album-title">${escapeHtml(alb.title)}</div>
            <div class="album-sub">${escapeHtml(sub)}</div>
          </div>
        `;
      })
      .join("");

    const discogTabsHtml = hasMultipleGroups
      ? `
        <div class="artist-discog-tabs" role="tablist" aria-label="Filtrar discografía">
          <button class="artist-discog-tab${effectiveDiscogTab === "all" ? " active" : ""}" type="button" role="tab" aria-selected="${effectiveDiscogTab === "all" ? "true" : "false"}" data-discog-tab="all">Todo</button>
          <button class="artist-discog-tab${effectiveDiscogTab === "albums" ? " active" : ""}" type="button" role="tab" aria-selected="${effectiveDiscogTab === "albums" ? "true" : "false"}" data-discog-tab="albums">Álbumes</button>
          <button class="artist-discog-tab${effectiveDiscogTab === "singles" ? " active" : ""}" type="button" role="tab" aria-selected="${effectiveDiscogTab === "singles" ? "true" : "false"}" data-discog-tab="singles">Singles y EPs</button>
        </div>
      `
      : "";

    albumsHtml = `
      <section class="artist-albums-section ${animateArrival ? "content-crossfade" : ""}">
        <div class="${hasMultipleGroups ? "artist-albums-head" : ""}">
          <div class="artist-section-heading">ÁLBUMES Y LANZAMIENTOS</div>
          ${discogTabsHtml}
        </div>
        <div class="albums-grid">${cards}</div>
      </section>
    `;
  }

  container.innerHTML = `<div class="artist-view${isUmbra ? " umbra-artist-view" : ""}" data-artist-mounted-key="${escapeHtml(mountKey)}">${heroHtml}${songsHtml}${albumsHtml}</div>`;
  bindRemoteImages(container);

  wireArtistHeaderInteractions(container, artist, songs, isUmbra ? (avatarUrl || bannerUrl) : avatarUrl, statsLabel, actions);

  container.querySelectorAll(".artist-song-row").forEach((row) => {
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      actions.promotePlayedArtist(artist);
      actions.playList(songs, Number(row.dataset.idx), artist.name);
    });
  });

  container.querySelectorAll(".btn-artist-like").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = songs[Number(btn.dataset.idx)];
      if (t) actions.toggleFavorite(t);
    });
  });

  container.querySelectorAll(".btn-artist-enqueue").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = songs[Number(btn.dataset.idx)];
      if (t) actions.enqueue(t);
    });
  });

  container.querySelectorAll(".btn-artist-pl").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = songs[Number(btn.dataset.idx)];
      if (t) actions.openAddToPlaylistModal(t);
    });
  });

  container.querySelectorAll(".btn-artist-add-menu").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = songs[Number(btn.dataset.idx)];
      if (t) openUmbraAddPortal(btn, t, actions);
    });
  });

  container.querySelectorAll(".dl-btn").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const t = songs.find((x) => x.videoId === btn.dataset.videoId);
      if (t) actions.downloadRemoteTrack(t);
    });
  });

  container.querySelectorAll(".album-card").forEach((card) => {
    card.addEventListener("click", (ev) => {
      if (ev.target.closest(".album-quick-play")) return;
      const alb = albums[Number(card.dataset.albIdx)];
      if (alb) actions.openAlbum({ ...alb, artist: extractReleaseArtistName(alb, artist?.name || "") }, artist);
    });
    card.addEventListener("keydown", (ev) => {
      if (ev.target !== card) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        const alb = albums[Number(card.dataset.albIdx)];
        if (alb) actions.openAlbum({ ...alb, artist: extractReleaseArtistName(alb, artist?.name || "") }, artist);
      }
    });
  });

  container.querySelectorAll(".album-quick-play").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const alb = albums[Number(btn.dataset.albIdx)];
      if (alb) actions.playAlbum(alb, artist);
    });
  });

  if (hasMultipleGroups) {
    const albumsGrid = container.querySelector(".artist-albums-section .albums-grid");
    const discogTabs = container.querySelectorAll(".artist-discog-tab");
    discogTabs.forEach((tabBtn) => {
      tabBtn.addEventListener("click", () => {
        const nextTab = tabBtn.dataset.discogTab || "all";
        if (nextTab === activeArtistDiscogTab) return;
        activeArtistDiscogTab = nextTab;
        discogTabs.forEach((b) => {
          const active = b.dataset.discogTab === nextTab;
          b.classList.toggle("active", active);
          b.setAttribute("aria-selected", active ? "true" : "false");
        });
        if (albumsGrid) {
          albumsGrid.querySelectorAll(".album-card").forEach((card) => {
            const match = nextTab === "all" || card.dataset.releaseGroup === nextTab;
            card.classList.toggle("hidden", !match);
          });
        }
        syncLiquidTabPills(container);
        if (albumsGrid) {
          applyLiquidGridStagger(albumsGrid, ".album-card:not(.hidden)");
        }
      });
    });
  }
}
