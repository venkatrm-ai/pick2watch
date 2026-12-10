(() => {
  "use strict";

  const LOG_PREFIX = "[Pick2Watch]";
  const BADGE_CLASS = "netflix-imdb-helper-badge";
  const PROCESSED_ATTRIBUTE = "data-netflix-imdb-processed";
  const NETFLIX_ID_ATTRIBUTE = "data-netflix-title-id";
  const TITLE_LINK_SELECTOR = 'a[href*="/watch/"], a[href*="/title/"], a[href*="jbv="]';
  const MODAL_SELECTOR = '[role="dialog"], [aria-modal="true"], [data-uia*="modal"]';
  const CONTAINER_SELECTOR = [
    '[data-uia*="title-card"]',
    '[data-uia*="slider-item"]',
    '[role="listitem"]',
    ".slider-item",
    ".title-card",
    "li"
  ].join(", ");

  const observedCards = new WeakSet();
  const loggedCards = new WeakSet();
  const titleByNetflixId = new Map();
  const omdbCache = new Map();
  const omdbRequestsInFlight = new Map();
  const pendingOmdbPortRequests = new Map();
  const metadataByBadge = new WeakMap();
  const pendingRoots = new Set();
  let omdbPort = null;
  let nextOmdbRequestId = 1;
  let scanTimer = null;
  let metadataPopover = null;
  let popoverHideTimer = null;
  let activePopoverBadge = null;
  let activeBadgeRect = null;
  let activePopoverLocation = "";
  let activePopoverScroll = { x: 0, y: 0 };
  let activeBadgeRemovalLogged = false;
  let lastPointerPosition = { x: -1, y: -1 };

  const UI_ONLY_TEXT = /^(?:play|resume|continue watching|more info|info|my list|add to my list|remove from my list|remind me|explore|expand to detail modal|episodes?|trailer|details?|like|not for me|i like this|mute|unmute|turn audio (?:on|off)|audio (?:on|off)|close|previous|next|watch now|unknown netflix title)$/i;
  const METADATA_ONLY_TEXT = /^(?:(?:\d{1,3}%\s+match)|(?:tv-)?(?:y|y7|g|pg|pg-13|14|ma|r|nc-17)|(?:u\/a|a|ua\s*\d+)|(?:season|episode|part)\s*\d+|s\d+\s*:?\s*e\d+|\d+\s*(?:min|mins|minutes|h|hr|hrs)|\d{4})$/i;

  function normalizeWhitespace(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  function normalizeTitle(value) {
    const title = normalizeWhitespace(value)
      .replace(/^(?:play|watch|resume|explore)\s*[:\-–—]?\s+/i, "")
      .replace(/\s+(?:play|more info|my list|remind me)$/i, "")
      .trim();

    if (!title || title.length < 2 || title.length > 160 || UI_ONLY_TEXT.test(title) ||
        METADATA_ONLY_TEXT.test(title) || /^\d+$/.test(title)) return "";
    return title;
  }

  function idCandidatesFromHref(href) {
    if (!href) return [];
    try {
      const url = new URL(href, location.origin);
      if (!/(^|\.)netflix\.com$/i.test(url.hostname)) return [];

      const candidates = [];
      const titleMatch = url.pathname.match(/\/title\/(\d+)/i);
      const watchMatch = url.pathname.match(/\/watch\/(\d+)/i);
      if (titleMatch) candidates.push({ id: titleMatch[1], source: "title-path", priority: 1 });
      const jbv = url.searchParams.get("jbv");
      if (jbv && /^\d+$/.test(jbv)) candidates.push({ id: jbv, source: "jbv", priority: 2 });
      if (watchMatch) candidates.push({ id: watchMatch[1], source: "watch-path", priority: 3 });
      return candidates;
    } catch {
      return [];
    }
  }

  function extractCanonicalNetflixId(card) {
    const links = [
      ...(card.matches("a[href]") ? [card] : []),
      ...card.querySelectorAll("a[href]")
    ];
    const candidates = links.flatMap((link) => idCandidatesFromHref(link.getAttribute("href")));
    candidates.sort((left, right) => left.priority - right.priority);
    return candidates[0] || null;
  }

  function findLogicalCard(link) {
    const semanticContainer = link.closest(CONTAINER_SELECTOR);
    if (semanticContainer) return semanticContainer;

    let current = link;
    for (let depth = 0; current && depth < 5; depth += 1) {
      if (current.querySelector(TITLE_LINK_SELECTOR) && current.querySelector("img, picture, video")) {
        return current;
      }
      current = current.parentElement;
    }
    return link;
  }

  function valuesFromElements(card, selector, attribute) {
    return [card, ...card.querySelectorAll(selector)]
      .map((element) => element.getAttribute(attribute))
      .filter(Boolean);
  }

  function accessibleReferenceText(card) {
    const values = [];
    for (const element of [card, ...card.querySelectorAll("[aria-labelledby]")]) {
      for (const id of normalizeWhitespace(element.getAttribute("aria-labelledby")).split(" ")) {
        const referenced = id ? document.getElementById(id) : null;
        if (referenced && card.contains(referenced)) values.push(referenced.textContent);
      }
    }
    return values;
  }

  function extractNetflixTitle(card) {
    const likelyTitleElements = card.querySelectorAll(
      '[data-uia*="title"], [class*="title"], h1, h2, h3, h4, figcaption'
    );
    const sources = [
      ...valuesFromElements(card, "[aria-label]", "aria-label"),
      ...valuesFromElements(card, "[title]", "title"),
      ...valuesFromElements(card, "img[alt]", "alt"),
      ...accessibleReferenceText(card),
      ...Array.from(likelyTitleElements, (element) => element.textContent)
    ];

    for (const source of sources) {
      const title = normalizeTitle(source);
      if (title) return title;
    }
    return "";
  }

  function extractNetflixMetadata(card) {
    const yearElement = card.querySelector('[data-uia*="year"], [class*="year"]');
    const year = normalizeWhitespace(yearElement?.textContent).match(/\b(19|20)\d{2}\b/)?.[0] || "";
    const metadataText = normalizeWhitespace(
      Array.from(card.querySelectorAll('[data-uia*="type"], [class*="type"], [class*="season"]'))
        .map((element) => element.textContent)
        .join(" ")
    );
    const type = /\b(?:series|season|episode)\b/i.test(metadataText) ? "series" : "";
    return { year, type };
  }

  function normalizeForComparison(value) {
    return normalizeWhitespace(value)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  }

  function titlesAreCompatible(netflixTitle, omdbTitle) {
    const netflix = normalizeForComparison(netflixTitle);
    const omdb = normalizeForComparison(omdbTitle);
    if (!netflix || !omdb) return false;
    if (netflix === omdb) return true;

    const shorter = netflix.length <= omdb.length ? netflix : omdb;
    const longer = netflix.length > omdb.length ? netflix : omdb;
    return longer.includes(shorter) && shorter.length / longer.length >= 0.75;
  }

  function validateOmdbMatch(netflixTitle, metadata, result) {
    if (!titlesAreCompatible(netflixTitle, result.title)) {
      return `title mismatch: Netflix "${netflixTitle}" vs OMDb "${result.title}"`;
    }
    if (metadata.year && result.year && !result.year.includes(metadata.year)) {
      return `year mismatch: Netflix ${metadata.year} vs OMDb ${result.year}`;
    }
    if (metadata.type && result.type && metadata.type !== result.type) {
      return `type mismatch: Netflix ${metadata.type} vs OMDb ${result.type}`;
    }
    if (!/^tt\d+$/.test(result.imdbId)) return "OMDb returned no valid IMDb ID";
    if (!result.imdbRating || result.imdbRating === "N/A") return "OMDb returned no IMDb rating";
    return "";
  }

  function imdbRatingFromResult(result) {
    if (result.imdbRating && result.imdbRating !== "N/A") return result.imdbRating;
    const imdbRating = result.ratings?.find(
      (rating) => rating.source === "Internet Movie Database"
    )?.value;
    return imdbRating?.match(/^(\d+(?:\.\d+)?)\/10$/)?.[1] || "N/A";
  }

  function omdbCacheKey(identity, title) {
    return identity?.id ? `netflix:${identity.id}` : `title:${normalizeForComparison(title)}`;
  }

  function getOmdbPort() {
    if (omdbPort) return omdbPort;
    omdbPort = chrome.runtime.connect({ name: "omdb-lookups" });
    omdbPort.onMessage.addListener((message) => {
      const pending = pendingOmdbPortRequests.get(message?.requestId);
      if (!pending) return;
      clearTimeout(pending.timeoutId);
      pendingOmdbPortRequests.delete(message.requestId);
      pending.resolve(message.response);
    });
    omdbPort.onDisconnect.addListener(() => {
      const errorMessage = chrome.runtime.lastError?.message || "OMDb service-worker connection closed.";
      for (const pending of pendingOmdbPortRequests.values()) {
        clearTimeout(pending.timeoutId);
        pending.reject(new Error(errorMessage));
      }
      pendingOmdbPortRequests.clear();
      omdbPort = null;
    });
    return omdbPort;
  }

  function requestOmdb(title, metadata) {
    return new Promise((resolve, reject) => {
      const requestId = String(nextOmdbRequestId++);
      const timeoutId = window.setTimeout(() => {
        pendingOmdbPortRequests.delete(requestId);
        reject(new Error("OMDb request timed out after 15 seconds."));
      }, 15000);
      pendingOmdbPortRequests.set(requestId, { resolve, reject, timeoutId });
      getOmdbPort().postMessage({
        type: "lookupOmdb",
        requestId,
        title,
        year: metadata.year,
        typeHint: metadata.type
      });
    });
  }

  async function getOmdbResult(identity, title, metadata) {
    const cacheKey = omdbCacheKey(identity, title);
    if (omdbCache.has(cacheKey)) return omdbCache.get(cacheKey);
    if (omdbRequestsInFlight.has(cacheKey)) return omdbRequestsInFlight.get(cacheKey);

    const request = requestOmdb(title, metadata).then((response) => {
      let cacheEntry;
      if (!response?.ok) {
        cacheEntry = {
          status: "error",
          netflixTitle: title,
          reason: response?.error || "The extension service worker returned no OMDb response."
        };
      } else {
        response.result.imdbRating = imdbRatingFromResult(response.result);
        const reason = validateOmdbMatch(title, metadata, response.result);
        cacheEntry = {
          status: reason ? "uncertain" : "matched",
          netflixTitle: title,
          imdbTitle: response.result.title,
          imdbYear: response.result.year,
          imdbType: response.result.type,
          imdbId: response.result.imdbId,
          imdbRating: response.result.imdbRating,
          genre: response.result.genre,
          runtime: response.result.runtime,
          imdbVotes: response.result.imdbVotes,
          reason
        };
      }
      omdbCache.set(cacheKey, cacheEntry);
      return cacheEntry;
    }).catch((error) => {
      const cacheEntry = { status: "error", netflixTitle: title, reason: error.message };
      omdbCache.set(cacheKey, cacheEntry);
      return cacheEntry;
    }).finally(() => {
      omdbRequestsInFlight.delete(cacheKey);
    });

    omdbRequestsInFlight.set(cacheKey, request);
    return request;
  }

  function getMetadataPopover() {
    if (metadataPopover) return metadataPopover;
    metadataPopover = document.createElement("div");
    metadataPopover.id = "netflix-imdb-helper-popover";
    metadataPopover.className = "netflix-imdb-helper-popover";
    metadataPopover.setAttribute("role", "tooltip");
    metadataPopover.hidden = true;
    metadataPopover.addEventListener("pointerenter", () => {
      cancelPopoverHide();
    });
    metadataPopover.addEventListener("pointerleave", () => schedulePopoverHide("left popover"));
    document.body.appendChild(metadataPopover);
    return metadataPopover;
  }

  function cancelPopoverHide() {
    if (popoverHideTimer !== null) window.clearTimeout(popoverHideTimer);
    popoverHideTimer = null;
  }

  function rectSnapshot(rect) {
    return {
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      left: rect.left,
      width: rect.width,
      height: rect.height
    };
  }

  function pointerIsInSafeArea() {
    if (!metadataPopover || metadataPopover.hidden || !activeBadgeRect) return false;
    const popoverRect = metadataPopover.getBoundingClientRect();
    const padding = 12;
    const safeRect = {
      left: Math.min(activeBadgeRect.left, popoverRect.left) - padding,
      right: Math.max(activeBadgeRect.right, popoverRect.right) + padding,
      top: Math.min(activeBadgeRect.top, popoverRect.top) - padding,
      bottom: Math.max(activeBadgeRect.bottom, popoverRect.bottom) + padding
    };
    return lastPointerPosition.x >= safeRect.left && lastPointerPosition.x <= safeRect.right &&
      lastPointerPosition.y >= safeRect.top && lastPointerPosition.y <= safeRect.bottom;
  }

  function hideMetadataPopover(reason) {
    cancelPopoverHide();
    if (!metadataPopover || metadataPopover.hidden) return;
    metadataPopover.hidden = true;
    activePopoverBadge?.removeAttribute("aria-describedby");
    activePopoverBadge = null;
    activeBadgeRect = null;
    activePopoverLocation = "";
    console.debug(`${LOG_PREFIX} Metadata popover closed: ${reason}`);
  }

  function schedulePopoverHide(reason) {
    if (popoverHideTimer !== null) return;
    popoverHideTimer = window.setTimeout(() => {
      popoverHideTimer = null;
      if (!pointerIsInSafeArea()) hideMetadataPopover(reason);
    }, 650);
  }

  function addPopoverRow(popover, label, value) {
    const row = document.createElement("div");
    row.className = "netflix-imdb-helper-popover-row";
    const labelElement = document.createElement("span");
    labelElement.className = "netflix-imdb-helper-popover-label";
    labelElement.textContent = label;
    const valueElement = document.createElement("span");
    valueElement.textContent = value && value !== "N/A" ? value : "—";
    row.append(labelElement, valueElement);
    popover.appendChild(row);
  }

  function positionMetadataPopover(badge, popover) {
    const badgeRect = badge.getBoundingClientRect();
    activeBadgeRect = rectSnapshot(badgeRect);
    const popoverRect = popover.getBoundingClientRect();
    const gap = 7;
    const margin = 8;
    const showAbove = badgeRect.top >= popoverRect.height + gap + margin;
    let top = showAbove
      ? badgeRect.top - popoverRect.height - gap
      : badgeRect.bottom + gap;
    let left = badgeRect.left + (badgeRect.width - popoverRect.width) / 2;
    left = Math.max(margin, Math.min(left, innerWidth - popoverRect.width - margin));
    top = Math.max(margin, Math.min(top, innerHeight - popoverRect.height - margin));
    popover.classList.toggle("is-above", showAbove);
    popover.classList.toggle("is-below", !showAbove);
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function showMetadataPopover(badge) {
    const metadata = metadataByBadge.get(badge);
    if (!metadata) return;
    cancelPopoverHide();

    const popover = getMetadataPopover();
    popover.replaceChildren();
    addPopoverRow(popover, "Genre", metadata.genre);
    addPopoverRow(popover, "Runtime", metadata.runtime);
    addPopoverRow(popover, "Year", metadata.year);
    addPopoverRow(popover, "IMDb votes", metadata.imdbVotes);
    popover.hidden = false;
    activePopoverBadge?.removeAttribute("aria-describedby");
    activePopoverBadge = badge;
    activePopoverLocation = location.href;
    activePopoverScroll = { x: scrollX, y: scrollY };
    activeBadgeRemovalLogged = false;
    badge.setAttribute("aria-describedby", popover.id);
    positionMetadataPopover(badge, popover);
  }

  function enableMetadataPopover(badge, result) {
    const metadataIsSafe = result.status === "matched" ||
      result.reason === "OMDb returned no IMDb rating";
    if (!metadataIsSafe) return;

    metadataByBadge.set(badge, {
      genre: result.genre,
      runtime: result.runtime,
      year: result.imdbYear,
      imdbVotes: result.imdbVotes
    });
    badge.addEventListener("pointerenter", (event) => {
      lastPointerPosition = { x: event.clientX, y: event.clientY };
      showMetadataPopover(badge);
    });
    badge.addEventListener("pointerleave", () => schedulePopoverHide("left badge area"));
  }

  async function updateBadgeFromOmdb(badge, identity, title, metadata) {
    const result = await getOmdbResult(identity, title, metadata);
    if (!badge.isConnected) return;

    badge.dataset.netflixTitle = result.netflixTitle;
    if (result.imdbTitle) badge.dataset.omdbTitle = result.imdbTitle;
    if (result.imdbId) badge.dataset.imdbId = result.imdbId;
    enableMetadataPopover(badge, result);

    if (result.status === "matched") {
      badge.textContent = `⭐ IMDb ${result.imdbRating}`;
      badge.setAttribute("aria-label", `IMDb rating ${result.imdbRating} for ${title}`);
      console.log(
        `${LOG_PREFIX} OMDb matched | Netflix: "${title}" | OMDb: "${result.imdbTitle}" | ` +
        `IMDb ID: ${result.imdbId} | Rating: ${result.imdbRating}`
      );
    } else {
      badge.textContent = "⭐ IMDb ?";
      badge.setAttribute("aria-label", `IMDb rating uncertain for ${title}`);
      console.warn(
        `${LOG_PREFIX} OMDb ${result.status} | Netflix: "${title}" | ` +
        `OMDb: "${result.imdbTitle || "none"}" | IMDb ID: ${result.imdbId || "none"} | ` +
        `Year: ${result.imdbYear || "unknown"} | Type: ${result.imdbType || "unknown"} | ` +
        `Reason: ${result.reason}`
      );
    }
  }

  function hasBadge(card) {
    return Boolean(card.querySelector(`:scope > .${BADGE_CLASS}`));
  }

  function logCardOnce(card, identity, title) {
    if (loggedCards.has(card)) return;
    loggedCards.add(card);
    console.log(
      `${LOG_PREFIX} Card ID: ${identity?.id || "unresolved"}` +
      ` (${identity?.source || "no ID source"}) | Title: ${title || "unresolved"}`
    );
  }

  function rememberTitle(identity, title) {
    if (!identity || !title) return;
    const existingTitle = titleByNetflixId.get(identity.id);
    if (!existingTitle) {
      titleByNetflixId.set(identity.id, title);
    } else if (existingTitle !== title) {
      console.warn(
        `${LOG_PREFIX} Conflicting titles for ID ${identity.id}: ` +
        `kept "${existingTitle}", ignored "${title}"`
      );
    }
  }

  function processVisibleCard(card) {
    if (!card.isConnected || card.matches(MODAL_SELECTOR) || card.closest(MODAL_SELECTOR)) return;

    const identity = extractCanonicalNetflixId(card);
    const extractedTitle = extractNetflixTitle(card);
    const metadata = extractNetflixMetadata(card);
    rememberTitle(identity, extractedTitle);
    const title = extractedTitle || (identity ? titleByNetflixId.get(identity.id) : "") || "";
    if (identity) card.setAttribute(NETFLIX_ID_ATTRIBUTE, identity.id);
    if (title && !extractedTitle) card.setAttribute("data-netflix-title-source", "id-cache");
    logCardOnce(card, identity, title);

    if (!title || card.getAttribute(PROCESSED_ATTRIBUTE) === "true" || hasBadge(card)) return;

    card.setAttribute(PROCESSED_ATTRIBUTE, "true");
    const badge = document.createElement("span");
    badge.className = BADGE_CLASS;
    badge.textContent = "⭐ IMDb --";
    badge.setAttribute("aria-label", `IMDb rating unavailable for ${title}`);
    badge.dataset.title = title;
    if (identity) badge.dataset.netflixTitleId = identity.id;
    card.appendChild(badge);
    console.log(`${LOG_PREFIX} Badge added | ID: ${identity?.id || "unresolved"} | Title: ${title}`);
    updateBadgeFromOmdb(badge, identity, title, metadata);
  }

  const visibilityObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.intersectionRatio > 0) processVisibleCard(entry.target);
    }
  }, { rootMargin: "50px", threshold: 0.01 });

  function observeCandidateLink(link) {
    if (link.closest(MODAL_SELECTOR)) return;
    const card = findLogicalCard(link);
    if (observedCards.has(card)) return;
    observedCards.add(card);
    visibilityObserver.observe(card);
  }

  function scanRoot(root) {
    if (!(root instanceof Document || root instanceof DocumentFragment || root instanceof Element)) return;
    if (root instanceof Element && root.matches(TITLE_LINK_SELECTOR)) observeCandidateLink(root);
    root.querySelectorAll(TITLE_LINK_SELECTOR).forEach(observeCandidateLink);
  }

  function queueScan(root) {
    pendingRoots.add(root);
    if (scanTimer !== null) return;
    scanTimer = window.setTimeout(() => {
      const roots = Array.from(pendingRoots);
      pendingRoots.clear();
      scanTimer = null;
      roots.forEach(scanRoot);
    }, 120);
  }

  const pageObserver = new MutationObserver((mutations) => {
    if (activePopoverLocation && location.href !== activePopoverLocation) {
      hideMetadataPopover("Netflix navigation");
    } else if (activePopoverBadge && !activePopoverBadge.isConnected && !activeBadgeRemovalLogged) {
      activeBadgeRemovalLogged = true;
      console.debug(`${LOG_PREFIX} Active badge was re-rendered; root popover retained`);
    }
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node instanceof Element) queueScan(node);
      }
    }
  });

  document.addEventListener("pointermove", (event) => {
    lastPointerPosition = { x: event.clientX, y: event.clientY };
    if (!metadataPopover || metadataPopover.hidden) return;
    if (pointerIsInSafeArea()) cancelPopoverHide();
    else schedulePopoverHide("pointer moved away");
  }, true);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideMetadataPopover("Escape pressed");
  }, true);

  document.addEventListener("scroll", () => {
    if (!metadataPopover || metadataPopover.hidden) return;
    if (!activePopoverBadge?.isConnected) {
      hideMetadataPopover("page scrolled after card re-render");
      return;
    }

    const currentRect = activePopoverBadge.getBoundingClientRect();
    const movement = Math.max(
      Math.abs(currentRect.left - activeBadgeRect.left),
      Math.abs(currentRect.top - activeBadgeRect.top),
      Math.abs(scrollX - activePopoverScroll.x),
      Math.abs(scrollY - activePopoverScroll.y)
    );
    if (movement >= 40) {
      hideMetadataPopover("significant scroll");
    } else {
      positionMetadataPopover(activePopoverBadge, metadataPopover);
    }
  }, true);

  window.addEventListener("popstate", () => hideMetadataPopover("browser navigation"));
  window.addEventListener("hashchange", () => hideMetadataPopover("browser navigation"));

  console.log(`${LOG_PREFIX} OMDb rating lookup enabled`);
  scanRoot(document);
  pageObserver.observe(document.documentElement, { childList: true, subtree: true });
})();
