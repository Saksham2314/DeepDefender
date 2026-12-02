/* Covers for content that is on screen but not analysed yet.
 *
 * Text nodes and images waiting for a verdict get an opaque cover drawn in
 * CDD's own fixed layer (the page's DOM is never modified for this), so no
 * word or image is readable before it has been checked. Covers follow layout
 * and scrolling and disappear as soon as each item's result is applied.
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.pending) return;

  const texts = new Map(); // Text node -> unresolved segment count
  const els = new Set(); // images / canvases awaiting analysis
  const MAX_BOXES = 600;
  const pool = [];
  let used = 0;
  let layer = null;
  let raf = 0;
  let ticker = 0;
  const range = document.createRange();
  const waiters = new Set();

  function ensureLayer() {
    if (layer?.isConnected) return layer;
    layer = document.createElement("div");
    layer.setAttribute("data-cdd-ui", "");
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText =
      "position:fixed;inset:0;z-index:2147483645;pointer-events:none;overflow:hidden;contain:strict;";
    document.documentElement.appendChild(layer);
    addEventListener("scroll", drawNow, { passive: true, capture: true }); // before paint: covers never trail
    addEventListener("resize", schedule, { passive: true });
    return layer;
  }

  const visible = (el) =>
    !!el?.isConnected && (el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true);

  const onScreen = (r) => r.width > 0 && r.height > 0 && r.bottom > -50 && r.top < innerHeight + 50 && r.right > 0 && r.left < innerWidth;

  /** Viewport rects of everything still pending and visible (also prunes detached items). */
  function rects() {
    const out = [];
    for (const node of texts.keys()) {
      if (!node.isConnected) {
        texts.delete(node);
        continue;
      }
      if (!visible(node.parentElement)) continue;
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (onScreen(r)) out.push(r);
      if (out.length >= MAX_BOXES) return out;
    }
    for (const el of els) {
      if (!el.isConnected) {
        els.delete(el);
        continue;
      }
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (onScreen(r)) out.push(r);
    }
    return out;
  }

  function draw() {
    raf = 0;
    const rs = texts.size || els.size ? rects() : [];
    if (rs.length) ensureLayer();
    used = 0;
    for (const r of rs) {
      let box = pool[used];
      if (!box) {
        box = document.createElement("div");
        box.className = "cdd-pending";
        layer.appendChild(box);
        pool.push(box);
      }
      box.style.cssText = `left:${r.left - 1}px;top:${r.top - 1}px;width:${r.width + 2}px;height:${r.height + 2}px;display:block;`;
      used++;
    }
    for (let i = used; i < pool.length; i++) pool[i].style.display = "none";
    // Layout can shift without scrolling (images loading, fonts): keep tracking while anything is pending.
    if (texts.size || els.size) {
      if (!ticker) ticker = setInterval(schedule, 150);
    } else if (ticker) {
      clearInterval(ticker);
      ticker = 0;
    }
    if (!rs.length) for (const w of [...waiters]) w();
  }

  function schedule() {
    if (!raf) raf = requestAnimationFrame(draw);
  }

  /** Draw right now (from a scroll handler: before the browser paints). */
  function drawNow() {
    if (raf) cancelAnimationFrame(raf);
    draw();
  }

  function addText(node, n = 1) {
    texts.set(node, (texts.get(node) ?? 0) + n);
    schedule();
  }

  function resolveText(node, n = 1) {
    const c = (texts.get(node) ?? 0) - n;
    if (c <= 0) texts.delete(node);
    else texts.set(node, c);
    schedule();
  }

  function addEl(el) {
    els.add(el);
    schedule();
  }

  function resolveEl(el) {
    els.delete(el);
    schedule();
  }

  /** Number of pending items currently visible on screen. */
  const onScreenCount = () => (texts.size || els.size ? rects().length : 0);

  /** Resolves once nothing on screen is waiting (checked after layout settles). */
  function settled() {
    return new Promise((resolve) => {
      const check = () => {
        if (onScreenCount() === 0) {
          waiters.delete(check);
          resolve();
        }
      };
      waiters.add(check);
      requestAnimationFrame(() => requestAnimationFrame(check));
    });
  }

  /** Short descriptions of what is still waiting on screen (diagnostics). */
  function describe() {
    const out = [];
    for (const node of texts.keys()) {
      if (!node.isConnected || !visible(node.parentElement)) continue;
      range.selectNodeContents(node);
      if ([...range.getClientRects()].some(onScreen)) out.push(`text "${node.data.trim().slice(0, 40)}"`);
    }
    for (const el of els) if (el.isConnected && visible(el) && onScreen(el.getBoundingClientRect())) out.push(`${el.tagName.toLowerCase()} ${(el.currentSrc || el.src || "").slice(0, 60)}`);
    return out;
  }

  function clear() {
    texts.clear();
    els.clear();
    schedule();
  }

  cdd.pending = { addText, resolveText, addEl, resolveEl, onScreenCount, settled, clear, schedule, drawNow, describe };
})();
