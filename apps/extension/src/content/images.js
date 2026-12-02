/* Image protection (local analysis, nothing uploaded).
 *
 * Every rendered <img> of a useful size near the viewport is covered (see
 * pending.js) from the moment it is found until it has been checked:
 *  - the extension fetches it by URL (so it need not be on screen) and
 *    analyses it locally: 18+ rating (NSFWJS) and the text in it (OCR);
 *  - recognised lines are classified like page text and offending words are
 *    covered in place (ocr.js applyLines);
 *  - explicit images are blurred in place (inline style, layout unchanged);
 *    the first click reveals one if the user allows reveals.
 * Images the extension cannot fetch (blob: URLs, some protected CDNs) and
 * canvases are handed to the screenshot fallback in ocr.js.
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.images) return;

  const MIN = 64; // rendered CSS px: skip icons, avatars, emoji
  const OCR_MIN_W = 120;
  const OCR_MIN_H = 48;
  const PER_REQUEST = 4;
  const MAX_IN_FLIGHT = 3;
  const BLUR = "blur(28px) saturate(0.6)";
  let state = new WeakMap(); // img -> {url, status: "pending"|"safe"|"explicit"|"fallback"|"skipped"}
  const blurred = new Set();
  let queue = new Map();
  let seq = 0;
  let inFlight = 0;
  let timer = 0;
  let active = false;
  let allowReveal = true;
  let hooks = { onFallback: () => {}, ctx: () => null };

  const ahead = new Map(); // observed images -> approximate document Y (see catchUp)

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        ahead.delete(e.target);
        consider(e.target);
      }
    },
    { rootMargin: "1500px 0px" }, // analysed before it is scrolled to
  );

  function urlOf(img) {
    const u = img.currentSrc || img.src || "";
    return /^https?:/i.test(u) || /^data:image\//i.test(u) ? u : null;
  }

  /** Called for every <img> the extractor walks past (document and shadow roots), and on image loads. */
  function found(img) {
    if (!active || img.closest?.("[data-cdd-ui]")) return;
    const s = state.get(img);
    if (s && s.url === (img.currentSrc || img.src) && s.status !== "skipped") return;
    io.observe(img);
    ahead.set(img, img.getBoundingClientRect().top + scrollY);
  }

  /** In the scroll event (before paint): cover images a fast scroll brought on screen. */
  function catchUp(e) {
    if (!active || !ahead.size) return;
    const inner = e?.target && e.target !== document && e.target.nodeType === 1 ? e.target : null;
    const lo = scrollY - 2500;
    const hi = scrollY + innerHeight + 2500;
    let any = false;
    for (const [img, y] of ahead) {
      if (!img.isConnected) {
        ahead.delete(img);
        continue;
      }
      if (!(inner ? inner.contains(img) : y > lo && y < hi)) continue;
      const r = img.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      io.unobserve(img);
      ahead.delete(img);
      consider(img);
      any = true;
    }
    if (any) cdd.pending.drawNow();
  }

  const bigEnough = (r) => r.width >= MIN && r.height >= MIN;

  function consider(img) {
    if (!active || !img.isConnected) return;
    const r = img.getBoundingClientRect();
    if (img.complete && !img.naturalWidth) {
      cdd.pending.resolveEl(img); // broken image: nothing to show
      return;
    }
    if (!img.complete) {
      // Still loading: cover it now if its box is already known, analyse once it has loaded.
      if (bigEnough(r)) cdd.pending.addEl(img);
      const done = () => {
        img.removeEventListener("error", failed);
        consider(img);
      };
      const failed = () => {
        img.removeEventListener("load", done);
        cdd.pending.resolveEl(img); // nothing to show
      };
      img.addEventListener("load", done, { once: true });
      img.addEventListener("error", failed, { once: true });
      return;
    }
    if (!bigEnough(r)) {
      cdd.pending.resolveEl(img);
      state.set(img, { url: img.currentSrc || img.src, status: "skipped" }); // re-checked if it grows (next load/scan)
      return;
    }
    const raw = img.currentSrc || img.src;
    const prev = state.get(img);
    if (prev && prev.url === raw && prev.status !== "skipped") return;
    if (prev?.status === "explicit") unblur(img); // the image changed: judge the new one
    const url = urlOf(img);
    if (!url || url.length > 4_000_000) return fallback(img, raw);
    state.set(img, { url: raw, status: "pending" });
    cdd.pending.addEl(img);
    queue.set(String(++seq), { el: img, url, ocr: r.width >= OCR_MIN_W && r.height >= OCR_MIN_H });
    if (!timer) timer = setTimeout(flush, 30);
  }

  function fallback(img, raw) {
    // Read from a screenshot instead; that needs it visible, so it cannot stay covered.
    state.set(img, { url: raw, status: "fallback" });
    cdd.pending.resolveEl(img);
    hooks.onFallback(img);
  }

  async function flush() {
    timer = 0;
    if (!queue.size || inFlight >= MAX_IN_FLIGHT) return;
    const batch = [...queue].slice(0, PER_REQUEST);
    for (const [id] of batch) queue.delete(id);
    inFlight++;
    if (queue.size) timer = setTimeout(flush, 0); // keep several requests going
    try {
      const res = await cdd.sendMessage({ type: "images:analyze", items: batch.map(([id, { url, ocr }]) => ({ id, url, ocr })) });
      if (res.ok && res.reason === "disabled") {
        for (const [, { el }] of batch) cdd.pending.resolveEl(el);
        stop();
        return;
      }
      if (!active) return; // protection was switched off while this was running
      const byId = new Map((res.ok ? res.results : []).map((r) => [r.id, r]));
      await Promise.all(
        batch.map(async ([id, { el }]) => {
          const r = byId.get(id);
          if (!r || r.error) {
            console.debug("[CDD] image analysis by URL failed:", res.ok ? r?.error : res.error?.message);
            return fallback(el, el.currentSrc || el.src);
          }
          if (r.scores) decide(el, r.scores);
          else setStatus(el, "safe");
          if (state.get(el)?.status !== "explicit" && r.lines?.length) {
            const ctx = hooks.ctx();
            if (ctx && active) await cdd.ocr.applyLines(el, r.lines, ctx, "image");
          }
          cdd.pending.resolveEl(el);
        }),
      );
    } finally {
      inFlight--;
      if (queue.size && !timer) timer = setTimeout(flush, 0);
    }
  }

  function setStatus(el, status) {
    const s = state.get(el) ?? { url: el.currentSrc || el.src || "" };
    s.status = status;
    state.set(el, s);
    if (status === "safe") el.setAttribute("data-cdd-img", "safe");
  }

  /** Apply an 18+ verdict to an image or canvas (also used by the screenshot fallback). */
  function decide(el, scores) {
    if (!active) return;
    if (cdd.isExplicit(scores)) {
      setStatus(el, "explicit");
      blur(el);
    } else {
      setStatus(el, "safe");
    }
  }

  let showcase = false;
  const showcaseHidden = new Set(); // explicit images shown because of showcase

  /** Showcase: show explicit images as-is; switching it off blurs them again. */
  function setShowcase(on) {
    showcase = !!on;
    if (showcase) {
      for (const el of [...blurred]) {
        unblur(el);
        el.setAttribute("data-cdd-img", "showcase");
        showcaseHidden.add(el);
      }
    } else {
      for (const el of showcaseHidden) if (el.isConnected) blur(el);
      showcaseHidden.clear();
    }
  }

  function blur(el) {
    if (blurred.has(el)) return;
    if (showcase) {
      el.setAttribute("data-cdd-img", "showcase");
      showcaseHidden.add(el);
      return;
    }
    blurred.add(el);
    el.setAttribute("data-cdd-img", "explicit");
    el.dataset.cddPrevFilter = el.style.getPropertyValue("filter");
    el.dataset.cddPrevFilterPriority = el.style.getPropertyPriority("filter");
    el.style.setProperty("filter", BLUR, "important");
    if (allowReveal) {
      el.addEventListener("click", reveal, { capture: true });
      el.style.setProperty("cursor", "pointer");
    }
    el.setAttribute("aria-label", "18+ image hidden by CodeMix DeepDefender" + (allowReveal ? " (click to reveal)" : ""));
  }

  function reveal(e) {
    const el = e.currentTarget;
    if (el.getAttribute("data-cdd-img") !== "explicit") return;
    e.preventDefault();
    e.stopPropagation();
    unblur(el);
    el.setAttribute("data-cdd-img", "revealed");
  }

  function unblur(el) {
    if (!blurred.delete(el)) return;
    el.removeEventListener("click", reveal, { capture: true });
    el.style.setProperty("filter", el.dataset.cddPrevFilter || "", el.dataset.cddPrevFilterPriority || "");
    if (!el.dataset.cddPrevFilter) el.style.removeProperty("filter");
    el.style.removeProperty("cursor");
    el.removeAttribute("aria-label");
    delete el.dataset.cddPrevFilter;
    delete el.dataset.cddPrevFilterPriority;
  }

  const statusOf = (el) => state.get(el)?.status ?? null;

  function start(settings, h = {}) {
    if (settings.block_explicit_images === false && settings.ocr_enabled === false) return;
    active = true;
    allowReveal = settings.allow_reveal !== false;
    hooks = { ...hooks, ...h };
    addEventListener("scroll", catchUp, { passive: true, capture: true });
  }

  function stop() {
    active = false;
    io.disconnect();
    ahead.clear();
    removeEventListener("scroll", catchUp, { capture: true });
    clearTimeout(timer);
    queue = new Map();
    for (const el of [...blurred]) {
      unblur(el);
      el.removeAttribute("data-cdd-img");
    }
    for (const el of showcaseHidden) el.removeAttribute("data-cdd-img");
    showcaseHidden.clear();
    state = new WeakMap(); // a restart re-checks every image
  }

  cdd.images = { start, stop, found, decide, statusOf, setShowcase, get active() { return active; } };
})();
