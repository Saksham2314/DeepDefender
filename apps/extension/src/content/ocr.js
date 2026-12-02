/* OCR fallback (content side).
 *
 * For what the DOM cannot provide (text inside images and canvases; 18+
 * rating of images the extension cannot fetch by URL):
 *  1. pick visible candidate <img>/<canvas> elements (minimum size, in viewport)
 *  2. ask the service worker to capture + OCR just those regions locally
 *  3. validate that nothing moved while OCR ran (scroll, rect, viewport, zoom)
 *  4. classify the recognised lines through the normal detection API
 *  5. draw overlays from word boxes stored as fractions of the element, so
 *     they are recomputed from the element's live rect on every scroll/resize
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.ocr) return;

  const MIN_W = 120;
  const MIN_H = 48;
  const done = new WeakSet();
  const emptyTries = new WeakMap(); // el -> passes that found no text (it may not have been painted yet)
  const overlays = []; // {el, box, node}
  let layer = null;
  let rafPending = false;

  const PER_PASS = 6;

  /** On-screen images/canvases still to analyse: {els, more}. */
  function candidates(prefs) {
    const els = [];
    let more = false;
    for (const el of document.querySelectorAll("img, canvas")) {
      if (done.has(el) || el.closest("[data-cdd-ui]")) continue;
      if (el.tagName === "IMG" && (!el.complete || !el.naturalWidth)) continue; // not painted yet: next pass
      const status = cdd.images?.statusOf(el);
      if (status === "explicit") continue; // already blurred
      const needsRating = prefs.rateImages && (el.tagName === "CANVAS" || status === "fallback");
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
    (document.body ?? document.documentElement).appendChild(layer);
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

  /** Recompute every overlay from its element's live rect (scroll/zoom/layout safe). */
  function position() {
    for (const o of overlays) {
      if (!o.el.isConnected) {
        o.node.remove();
        continue;
      }
      const r = o.el.getBoundingClientRect();
      const hidden = r.width === 0 || r.height === 0;
      o.node.style.display = hidden ? "none" : "block";
      o.node.style.left = `${scrollX + r.left + o.box.x0 * r.width}px`;
      o.node.style.top = `${scrollY + r.top + o.box.y0 * r.height}px`;
      o.node.style.width = `${(o.box.x1 - o.box.x0) * r.width}px`;
      o.node.style.height = `${(o.box.y1 - o.box.y0) * r.height}px`;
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

  function drawOverlay(el, box, cls, prefs) {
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
    ensureLayer().appendChild(node);
    overlays.push({ el, box, node });
  }

  /**
   * Run one OCR pass over visible images.
   * Returns {status: "skipped"|"error"|"done", reason?, concealed}.
   * @param {{sessionId:string, prefs:object, onConceal:()=>void}} ctx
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

    // Coordinate validation: discard results if anything moved during OCR.
    const stable = scrollX === before.sx && scrollY === before.sy && innerWidth === before.vw && innerHeight === before.vh && devicePixelRatio === before.dpr;

    const items = [];
    const lineRefs = new Map();
    let retry = false;
    for (const reg of res.regions) {
      const ref = rects.get(reg.id);
      if (!ref) continue;
      if (!stable || !same(ref.rect, snapshot(ref.el))) continue; // stale: try again next pass
      const tries = emptyTries.get(ref.el) ?? 0;
      if (ctx.prefs.readText && !reg.lines.length && tries < 2) {
        // No text found: the screenshot may have been taken before the image was painted.
        emptyTries.set(ref.el, tries + 1);
        retry = true;
      } else {
        done.add(ref.el); // recognised; images are not re-scanned
      }
      if (ref.needsRating && reg.nsfw) cdd.images?.decide(ref.el, reg.nsfw);
      reg.lines.forEach((line, i) => {
        if (!cdd.isMeaningful(line.text)) return;
        const id = `ocr:${reg.id}:${i}`;
        items.push({ id, text: line.text.slice(0, 1200) });
        lineRefs.set(id, { el: ref.el, line });
      });
    }
    if (!items.length) return { status: stable ? "done" : "skipped", reason: stable ? undefined : "layout_changed", concealed: 0, remaining: more || !stable || retry };

    const det = await cdd.sendMessage({ type: "detect:batch", items: items.slice(0, 40), sessionId: ctx.sessionId, source: "extension_ocr" });
    if (!det.ok) return { status: "error", reason: det.error?.message ?? "detection_failed", concealed: 0 };
    let concealed = 0;
    for (const r of det.results) {
      // Harmless text in an image is only touched for plain swear words, if the user asked.
      const swearOnly = r.classification === "NAG";
      if (swearOnly && !ctx.prefs.maskProfanity) continue;
      const ref = lineRefs.get(r.id);
      for (const span of r.detected_spans) {
        if (swearOnly && span.category !== "profanity") continue;
        const box = boxForSpan(ref.line, span);
        if (!box) continue;
        drawOverlay(ref.el, box, swearOnly ? "OAG" : r.classification, ctx.prefs);
        if (r.classification === "OAG") {
          concealed++;
          ctx.onConceal();
        }
      }
    }
    position();
    return { status: "done", concealed, remaining: more || retry };
  }

  function clear() {
    overlays.splice(0).forEach((o) => o.node.remove());
  }

  cdd.ocr = { scan, clear, boxForSpan };
})();
