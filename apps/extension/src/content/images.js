/* 18+ image protection (local, nothing uploaded).
 *
 * Every rendered <img> of a useful size is rated by the extension's own
 * classifier (NSFWJS, in the offscreen document) as soon as it is near the
 * viewport and loaded. The image is fetched by URL inside the extension, so
 * it does not need to be on screen first. Images it cannot fetch (blob: URLs,
 * canvases) are rated from the screenshot crops of the OCR pass instead.
 *
 * Explicit images are blurred in place (inline style, so layout never
 * changes); the first click reveals one if the user allows reveals.
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.images) return;

  const MIN = 64; // rendered CSS px: skip icons, avatars, emoji
  const BLUR = "blur(28px) saturate(0.6)";
  const state = new WeakMap(); // img -> {url, status: "pending"|"safe"|"explicit"|"fallback"}
  const verdicts = new Map(); // url -> scores (shared across identical images)
  const blurred = new Set();
  let queue = new Map();
  let seq = 0;
  let timer = 0;
  let active = false;
  let allowReveal = true;
  let onFallback = () => {};

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        consider(e.target);
      }
    },
    { rootMargin: "1500px 0px" },
  );

  function urlOf(img) {
    const u = img.currentSrc || img.src || "";
    return /^https?:/i.test(u) || /^data:image\//i.test(u) ? u : null;
  }

  /** Called by the extractor for every <img> it walks past (document and shadow roots). */
  function found(img) {
    if (!active || img.closest?.("[data-cdd-ui]")) return;
    const s = state.get(img);
    if (s && s.url === (img.currentSrc || img.src)) return;
    io.observe(img);
  }

  function consider(img) {
    if (!active || !img.isConnected) return;
    if (!img.complete || !img.naturalWidth) {
      img.addEventListener("load", () => consider(img), { once: true });
      return;
    }
    const r = img.getBoundingClientRect();
    if (r.width < MIN || r.height < MIN) return;
    const raw = img.currentSrc || img.src;
    const prev = state.get(img);
    if (prev && prev.url === raw) return;
    if (prev?.status === "explicit") unblur(img); // the image changed: judge the new one
    const url = urlOf(img);
    if (!url || url.length > 4_000_000) {
      state.set(img, { url: raw, status: "fallback" });
      onFallback(img);
      return;
    }
    state.set(img, { url: raw, status: "pending" });
    if (verdicts.has(url)) return decide(img, verdicts.get(url));
    queue.set(String(++seq), { el: img, url });
    if (!timer) timer = setTimeout(flush, 80);
  }

  async function flush() {
    timer = 0;
    if (!queue.size) return;
    const batch = [...queue].slice(0, 12);
    for (const [id] of batch) queue.delete(id);
    const res = await cdd.sendMessage({ type: "images:classify", items: batch.map(([id, { url }]) => ({ id, url })) });
    if (res.ok && res.reason === "disabled") {
      stop();
      return;
    }
    const byId = new Map((res.ok ? res.results : []).map((r) => [r.id, r]));
    for (const [id, { el, url }] of batch) {
      const r = byId.get(id);
      if (!r || r.error || !r.scores) {
        console.debug("[CDD] image rating by URL failed:", res.ok ? r?.error : res.error?.message);
        // Could not fetch it from the extension (e.g. needs the page's cookies): use the screenshot instead.
        state.set(el, { url: el.currentSrc || el.src, status: "fallback" });
        onFallback(el);
        continue;
      }
      verdicts.set(url, r.scores);
      decide(el, r.scores);
    }
    if (queue.size) timer = setTimeout(flush, 30);
  }

  /** Apply a verdict to an image or canvas (also used by the OCR pass for screenshot-rated elements). */
  function decide(el, scores) {
    const s = state.get(el) ?? { url: el.currentSrc || el.src || "" };
    if (cdd.isExplicit(scores)) {
      s.status = "explicit";
      state.set(el, s);
      blur(el);
    } else {
      s.status = "safe";
      state.set(el, s);
      el.setAttribute("data-cdd-img", "safe");
    }
  }

  function blur(el) {
    if (blurred.has(el)) return;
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

  function start(settings, hooks = {}) {
    if (settings.block_explicit_images === false) return;
    active = true;
    allowReveal = settings.allow_reveal !== false;
    onFallback = hooks.onFallback ?? onFallback;
  }

  function stop() {
    active = false;
    io.disconnect();
    clearTimeout(timer);
    queue = new Map();
    for (const el of [...blurred]) {
      unblur(el);
      el.removeAttribute("data-cdd-img");
    }
  }

  cdd.images = { start, stop, found, decide, statusOf, get active() { return active; } };
})();
