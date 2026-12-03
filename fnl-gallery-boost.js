(function () {
  const gallery = document.querySelector('#festival-gallery');
  if (!gallery || typeof gallery.showModal !== 'function') return;

  const galleryTitle = gallery.querySelector('#gallery-title');
  const galleryFigure = gallery.querySelector('figure');
  const galleryImage = gallery.querySelector('figure img');
  const galleryCaption = gallery.querySelector('figcaption');
  const galleryMapLink = gallery.querySelector('.gallery-map-link');
  const galleryCount = gallery.querySelector('.gallery-count');
  const galleryControls = gallery.querySelector('.gallery-controls');

  const triggers = [...document.querySelectorAll('[data-gallery]')];
  if (!triggers.length) return;

  const galleriesById = new Map();
  const decodeCache = new Map(); // url -> { ready: boolean, promise: Promise }
  const idleQueue = [];
  const queuedUrls = new Set();

  let activeItems = [];
  let activeIndex = 0;
  let activeTrigger = null;
  let renderSeq = 0;
  let idlePaused = false;
  let idleRunning = false;

  // 1. Unify every gallery trigger with a consistent class + ID and index slides round-robin
  const parsedLists = [];
  triggers.forEach((trigger, idx) => {
    const id = 'fnl-gallery-' + (idx + 1);
    trigger.hidden = false;
    trigger.classList.add('fnl-gallery-trigger');
    trigger.dataset.fnlGalleryId = id;
    try {
      const items = JSON.parse(trigger.dataset.gallery || '[]');
      if (Array.isArray(items) && items.length) {
        galleriesById.set(id, items);
        parsedLists.push(items);
      }
    } catch {
      // Ignore malformed gallery JSON
    }
  });

  // Round-robin queue: warm slide 0 of every gallery first, then slide 1, etc.
  const maxSlides = parsedLists.reduce((m, list) => Math.max(m, list.length), 0);
  for (let slideIdx = 0; slideIdx < maxSlides; slideIdx++) {
    for (const list of parsedLists) {
      const item = list[slideIdx];
      if (item?.src && !queuedUrls.has(item.src)) {
        queuedUrls.add(item.src);
        idleQueue.push(item.src);
      }
    }
  }

  function preloadUrl(url, highPriority = false) {
    if (!url) return Promise.resolve();
    const existing = decodeCache.get(url);
    if (existing) return existing.promise;

    const entry = { ready: false, promise: null };
    entry.promise = new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      if ('fetchPriority' in img) {
        img.fetchPriority = highPriority ? 'high' : 'low';
      }
      const finish = (ok) => {
        entry.ready = ok;
        if (!ok) decodeCache.delete(url);
        resolve(ok);
      };
      img.onload = () => {
        if (typeof img.decode === 'function') {
          img.decode().then(() => finish(true)).catch(() => finish(true));
        } else {
          finish(true);
        }
      };
      img.onerror = () => finish(false);
      img.src = url;
    });

    decodeCache.set(url, entry);
    return entry.promise;
  }

  function preloadNeighbors(items, idx) {
    if (!items.length) return;
    const offsets = items.length > 1 ? [1, 2, -1] : [];
    for (const off of offsets) {
      const target = items[(idx + off + items.length) % items.length];
      if (target?.src) preloadUrl(target.src, true);
    }
  }

  function applySlide(item, idx, total) {
    galleryImage.src = item.src;
    galleryImage.alt = item.caption || '';
    galleryImage.classList.toggle('is-map', Boolean(item.map));
    if (galleryCaption) galleryCaption.textContent = item.caption || '';
    if (galleryMapLink) {
      galleryMapLink.hidden = !item.map;
      galleryMapLink.href = item.src;
    }
    if (galleryCount) galleryCount.textContent = `${idx + 1} of ${total}`;
  }

  async function showPhoto(index) {
    if (!activeItems.length) return;
    activeIndex = (index + activeItems.length) % activeItems.length;
    const item = activeItems[activeIndex];
    const seq = ++renderSeq;

    const cached = decodeCache.get(item.src);
    if (cached?.ready) {
      galleryFigure?.classList.remove('is-loading');
      applySlide(item, activeIndex, activeItems.length);
      preloadNeighbors(activeItems, activeIndex);
      return;
    }

    if (galleryCount) galleryCount.textContent = `${activeIndex + 1} of ${activeItems.length}`;
    galleryFigure?.classList.add('is-loading');

    await preloadUrl(item.src, true);
    if (seq !== renderSeq) return; // Guard against rapid clicks

    galleryFigure?.classList.remove('is-loading');
    applySlide(item, activeIndex, activeItems.length);
    preloadNeighbors(activeItems, activeIndex);
  }

  // 2. Capture-phase interception prevents duplicate firing with dist/festival.js
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('.fnl-gallery-trigger');
    if (trigger) {
      const items = galleriesById.get(trigger.dataset.fnlGalleryId);
      if (!items?.length) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      idlePaused = true;
      activeTrigger = trigger;
      activeItems = items;
      if (galleryTitle) galleryTitle.textContent = trigger.dataset.galleryTitle || 'Gallery';
      if (galleryControls) galleryControls.hidden = items.length < 2;
      showPhoto(0);
      if (!gallery.open) gallery.showModal();
      return;
    }

    const stepBtn = event.target.closest('#festival-gallery [data-step]');
    if (stepBtn && gallery.open) {
      event.preventDefault();
      event.stopImmediatePropagation();
      showPhoto(activeIndex + Number(stepBtn.dataset.step || 0));
    }
  }, true);

  document.addEventListener('keydown', (event) => {
    if (!gallery.open) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopImmediatePropagation();
      showPhoto(activeIndex + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  }, true);

  gallery.addEventListener('close', () => {
    idlePaused = false;
    activeTrigger?.focus();
    drainIdleQueue();
  });

  // 3. Intent pre-warm on hover or keyboard focus (slide 0 + slide 1)
  function warmTrigger(trigger) {
    const items = galleriesById.get(trigger.dataset.fnlGalleryId);
    if (!items?.length) return;
    preloadUrl(items[0].src, true);
    if (items[1]) preloadUrl(items[1].src, true);
  }
  triggers.forEach((t) => {
    t.addEventListener('pointerenter', () => warmTrigger(t), { passive: true });
    t.addEventListener('focus', () => warmTrigger(t), { passive: true });
  });

  // 4. Non-blocking async background preload strictly AFTER window.load
  const scheduleIdle = window.requestIdleCallback || ((cb) => setTimeout(cb, 250));
  let queueCursor = 0;

  function drainIdleQueue() {
    if (idleRunning || idlePaused || queueCursor >= idleQueue.length) return;
    const conn = navigator.connection;
    if (conn && (conn.saveData || /(^|-)2g$/i.test(conn.effectiveType || ''))) return;

    idleRunning = true;
    scheduleIdle(() => {
      const batch = [];
      while (batch.length < 2 && queueCursor < idleQueue.length) {
        const url = idleQueue[queueCursor++];
        if (!decodeCache.has(url)) batch.push(preloadUrl(url, false));
      }
      Promise.all(batch).finally(() => {
        idleRunning = false;
        if (!idlePaused && queueCursor < idleQueue.length) drainIdleQueue();
      });
    }, { timeout: 2500 });
  }

  if (document.readyState === 'complete') {
    drainIdleQueue();
  } else {
    window.addEventListener('load', drainIdleQueue, { once: true });
  }
})();