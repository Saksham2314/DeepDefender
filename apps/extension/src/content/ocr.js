/* Text inside images (content side).
 *
 * Main path (images.js): images are fetched and read by URL in the extension,
 * then `applyLines` classifies the recognised lines and draws covers over the
 * offending words. Word boxes are fractions of the *image*, mapped through the
 * element's object-fit so covers land on the right pixels.
 *
 * Fallback (`scan`): canvases and images the extension cannot fetch are read
 * from a screenshot of the visible tab:
 *  1. pick visible candidates (minimum size, in viewport)
 *  2. ask the service worker to capture + analyse just those regions locally
 *  3. validate that nothing moved while it ran (scroll, rect, viewport, zoom)
 *  4. classify and cover as above (boxes are fractions of the element here)
 * Covers are recomputed from each element's live rect on every scroll/resize.
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.ocr) return;

  const MIN_W = 120;
  const MIN_H = 48;
  const PER_PASS = 6;
  let done = new WeakSet();
  let enabled = true;
  let showcase = false;
  const emptyTries = new WeakMap(); // el -> passes that found no text (it may not have been painted yet)
  const overlays = []; // {el, box, space: "image"|"element", node}
  let layer = null;
  let rafPending = false;

  /** On-screen canvases / unfetchable images still to analyse from a screenshot: {els, more}. */
  function candidates(prefs) {
    const els = [];
    let more = false;
    for (const el of document.querySelectorAll("img, canvas")) {
      if (done.has(el) || el.closest("[data-cdd-ui]")) continue;
      const status = cdd.images?.statusOf(el);
      if (el.tagName === "IMG") {
        if (status !== "fallback") continue; // read by URL instead
        if (!el.complete || !el.naturalWidth) continue; // not painted yet: next pass
      }
      if (status === "explicit") continue;
      const needsRating = prefs.rateImages && status !== "safe";
      if (!prefs.readText && !needsRating) continue;
      const r = el.getBoundingClientRect();
      if (r.width < MIN_W || r.height < MIN_H) continue;
      if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
      if (getComputedStyle(el).visibility === "hidden") continue;
      if (els.length >= PER_PASS) {
        more = true;
        break;
      }
      els.push({ el, needsRating });
    }
    return { els, more };
  }

  const snapshot = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  };

  const same = (a, b) => Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2 && Math.abs(a.w - b.w) < 2 && Math.abs(a.h - b.h) < 2;

  function ensureLayer() {
    if (layer?.isConnected) return layer;
    layer = document.createElement("div");
    layer.setAttribute("data-cdd-ui", "");
    layer.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none;";
    document.documentElement.appendChild(layer);
    addEventListener("scroll", schedule, { passive: true, capture: true });
    addEventListener("resize", schedule, { passive: true });
    return layer;
  }

  function schedule() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      position();
    });
  }

  /**
   * Where the image's pixels are drawn inside the element (object-fit aware),
   * in viewport coordinates. For "element" space (screenshot crops) it is the element box.
   */
  function pictureRect(el, r, space) {
    if (space !== "image" || el.tagName !== "IMG" || !el.naturalWidth) return { x: r.left, y: r.top, w: r.width, h: r.height };
    const fit = getComputedStyle(el).objectFit || "fill";
    const nw = el.naturalWidth;
    const nh = el.naturalHeight;
    if (fit === "fill" || !nw || !nh) return { x: r.left, y: r.top, w: r.width, h: r.height };
    let k;
    if (fit === "contain") k = Math.min(r.width / nw, r.height / nh);
    else if (fit === "cover") k = Math.max(r.width / nw, r.height / nh);
    else if (fit === "none") k = 1;
    else k = Math.min(1, Math.min(r.width / nw, r.height / nh)); // scale-down
    const w = nw * k;
    const h = nh * k;
    return { x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h }; // object-position: center (the default)
  }

  /** Recompute every overlay from its element's live rect (scroll/zoom/layout/object-fit safe). */
  function position() {
    for (let i = overlays.length - 1; i >= 0; i--) {
      const o = overlays[i];
      if (!o.el.isConnected) {
        o.node.remove();
        overlays.splice(i, 1);
        continue;
      }
      const r = o.el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        o.node.style.display = "none";
        continue;
      }
      const p = pictureRect(o.el, r, o.space);
      // Clip to the element (object-fit: cover crops the picture).
      const x0 = Math.max(r.left, p.x + o.box.x0 * p.w);
      const y0 = Math.max(r.top, p.y + o.box.y0 * p.h);
      const x1 = Math.min(r.right, p.x + o.box.x1 * p.w);
      const y1 = Math.min(r.bottom, p.y + o.box.y1 * p.h);
      if (x1 <= x0 || y1 <= y0) {
        o.node.style.display = "none";
        continue;
      }
      o.node.style.display = "block";
      o.node.style.left = `${scrollX + x0 - 2}px`;
      o.node.style.top = `${scrollY + y0 - 2}px`;
      o.node.style.width = `${x1 - x0 + 4}px`;
      o.node.style.height = `${y1 - y0 + 4}px`;
    }
  }

  /** Map a code-point span of a recognised line onto the union of its words' boxes. */
  function boxForSpan(line, span) {
    let cp = 0;
    let box = null;
    line.words.forEach((w, i) => {
      const len = [...w.text].length;
      const a = cp;
      const b = cp + len;
      cp = b + (i < line.words.length - 1 ? 1 : 0); // joined with single spaces
      if (b <= span.start || a >= span.end) return;
      box = box
        ? { x0: Math.min(box.x0, w.x0), y0: Math.min(box.y0, w.y0), x1: Math.max(box.x1, w.x1), y1: Math.max(box.y1, w.y1) }
        : { ...w };
    });
    return box;
  }

  function drawOverlay(el, box, cls, prefs, space) {
    if (!enabled) return;
    const node = document.createElement("div");
    node.setAttribute("data-cdd-ui", "");
    node.style.cssText = "position:absolute;pointer-events:auto;border-radius:2px;";
    if (cls === "OAG") {
      node.className = "cdd-oag";
      node.dataset.cddMode = prefs.reducedMotion || prefs.mode === "blur" ? "blackout" : prefs.mode;
      node.dataset.cddGlyphs = "#@!%&*";
      if (node.dataset.cddMode === "glitch") setTimeout(() => (node.dataset.cddSettled = "true"), 480);
      node.title = "Text in image concealed by CodeMix DeepDefender. Click to reveal.";
    } else {
      node.style.cssText += "background:rgba(245,158,11,0.18);box-shadow:inset 0 -2px 0 rgba(245,158,11,0.8);backdrop-filter:blur(3px);";
      node.title = "CodeMix DeepDefender: contextual / ambiguous text in image. Click to dismiss.";
    }
    if (prefs.allowReveal) node.addEventListener("click", () => (node.style.visibility = node.style.visibility === "hidden" ? "" : "hidden"));
    else node.style.pointerEvents = "none";
    if (showcase) node.style.visibility = "hidden";
    ensureLayer().appendChild(node);
    overlays.push({ el, box, space, node });
  }

  /**
   * Classify recognised lines of one image and cover what needs covering.
   * @param {Element} el
   * @param {{text:string, words:object[]}[]} lines  word boxes as fractions (see `space`)
   * @param {{sessionId:string, prefs:object, onConceal:()=>void}} ctx
   * @param {"image"|"element"} space
   * @returns {Promise<{ok:boolean, concealed:number}>}
   */
  async function applyLines(el, lines, ctx, space) {
    if (!enabled) return { ok: true, concealed: 0 };
    const items = [];
    const refs = new Map();
    lines.forEach((line, i) => {
      if (!cdd.isMeaningful(line.text)) return;
      const id = `ocr:${i}`;
      items.push({ id, text: line.text.slice(0, 1200) });
      refs.set(id, line);
    });
    if (!items.length) return { ok: true, concealed: 0 };
    let concealed = 0;
    for (let i = 0; i < items.length; i += 40) {
      const det = await cdd.sendMessage({ type: "detect:batch", items: items.slice(i, i + 40), sessionId: ctx.sessionId, source: "extension_ocr" });
      if (!det.ok) return { ok: false, concealed, error: det.error };
      for (const r of det.results) {
        // Harmless text in an image is only touched for plain swear / 18+ words, if the user asked.
        const swearOnly = r.classification === "NAG";
        if (swearOnly && !ctx.prefs.maskProfanity) continue;
        const line = refs.get(r.id);
        for (const span of r.detected_spans) {
          if (swearOnly && span.category !== "profanity") continue;
          const box = boxForSpan(line, span);
          if (!box) continue;
          drawOverlay(el, box, swearOnly ? "OAG" : r.classification, ctx.prefs, space);
          if (r.classification === "OAG") {
            concealed++;
            ctx.onConceal();
          }
        }
      }
    }
    position();
    return { ok: true, concealed };
  }

  /**
   * One screenshot pass over visible canvases / unfetchable images.
   * Returns {status: "skipped"|"error"|"done", reason?, concealed, remaining?}.
   */
  async function scan(ctx) {
    const { els, more } = candidates(ctx.prefs);
    if (!els.length) return { status: "skipped", reason: "no_candidates", concealed: 0 };
    const before = { sx: scrollX, sy: scrollY, vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio };
    const rects = new Map(els.map(({ el, needsRating }, i) => [String(i), { el, needsRating, rect: snapshot(el) }]));
    const regions = [...rects].map(([id, { rect, needsRating }]) => ({ id, ...rect, nsfw: needsRating, text: ctx.prefs.readText }));
    const res = await cdd.sendMessage({ type: "ocr:recognize", regions, viewport: { w: innerWidth, h: innerHeight } });
    if (!res.ok) return { status: "error", reason: res.error?.message ?? "ocr_failed", concealed: 0 };
    if (res.reason) return { status: "skipped", reason: res.reason, concealed: 0 };
    if (!res.regions?.length) return { status: "done", concealed: 0 };

    // Coordinate validation: discard results if anything moved during analysis.
    const stable = scrollX === before.sx && scrollY === before.sy && innerWidth === before.vw && innerHeight === before.vh && devicePixelRatio === before.dpr;
    let retry = !stable;
    let concealed = 0;
    for (const reg of res.regions) {
      const ref = rects.get(reg.id);
      if (!ref) continue;
      if (!stable || !same(ref.rect, snapshot(ref.el))) {
        retry = true; // stale: try again next pass
        continue;
      }
      const tries = emptyTries.get(ref.el) ?? 0;
      if (ctx.prefs.readText && !reg.lines.length && tries < 2) {
        // No text found: the screenshot may have been taken before the image was painted.
        emptyTries.set(ref.el, tries + 1);
        retry = true;
      } else {
        done.add(ref.el);
      }
      if (ref.needsRating && reg.nsfw) cdd.images?.decide(ref.el, reg.nsfw);
      if (reg.lines.length) concealed += (await applyLines(ref.el, reg.lines, ctx, "element")).concealed;
    }
    return { status: "done", concealed, remaining: more || retry };
  }

  /** Remove every cover drawn over images and stop drawing new ones (protection off). */
  function clear() {
    enabled = false;
    overlays.splice(0).forEach((o) => o.node.remove());
    done = new WeakSet();
  }

  /** Protection (re)started. */
  function enable() {
    enabled = true;
  }

  /** Showcase: hide the covers over words in images; switching it off shows them again. */
  function setShowcase(on) {
    showcase = !!on;
    for (const o of overlays) o.node.style.visibility = showcase ? "hidden" : "";
  }

  cdd.ocr = { scan, applyLines, clear, enable, setShowcase, boxForSpan, pictureRect };
})();
