/* DOM text extraction (primary pipeline).
 *
 * Walks visible text nodes, skips anything private or non-content
 * (scripts, styles, inputs, editable regions, password forms, hidden or
 * aria-hidden subtrees, our own UI), keeps a WeakMap from node -> segments
 * so results can be mapped back, and only queues text that is (or becomes)
 * visible in the viewport. Dynamic content is picked up by a throttled
 * MutationObserver.
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.extractor) return;

  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "IFRAME", "OBJECT", "EMBED", "SVG", "CANVAS", "VIDEO", "AUDIO",
    "TEXTAREA", "INPUT", "SELECT", "OPTION", "BUTTON", "CODE", "PRE", "KBD", "SAMP", "HEAD", "TITLE", "META",
  ]);

  /** Parent element, crossing shadow-root boundaries (shadow root -> its host). */
  const up = (n) => n.parentElement ?? n.parentNode?.host ?? null;

  /** Is this element (or an ancestor, across shadow roots) excluded from extraction? */
  function excluded(el) {
    for (let n = el; n && n.nodeType === 1; n = up(n)) {
      if (SKIP_TAGS.has(n.tagName)) return true;
      if (n.isContentEditable) return true;
      if (n.hasAttribute("data-cdd-ui") || n.hasAttribute("data-cdd-wrap")) return true;
      if (n.getAttribute("aria-hidden") === "true" || n.hidden) return true;
      if (n.tagName === "FORM" && n.querySelector("input[type=password]")) return true;
      if (n.getAttribute("role") === "textbox") return true;
    }
    return false;
  }

  /* Text that is laid out but invisible (visibility:hidden, opacity:0) is
   * classified right away, so it is already protected when the page reveals
   * it (Reddit shows comments only after its components load). Only text with
   * no layout at all (display:none) has to wait until it is displayed. */
  const notLaidOut = (el) => getComputedStyle(el).display === "none";

  /** node -> [{key, start, text}] (UTF-16 start offsets within node.data) */
  let segments = new WeakMap();
  let seenParents = new WeakSet();
  let onVisible = () => {};

  /* Elements waiting for the scan-ahead observer, with their document-Y when
   * observed. A fast scroll can bring them on screen before the observer (which
   * reports asynchronously) fires, so the scroll handler checks them itself. */
  const ahead = new Map(); // element -> approximate document Y

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        ahead.delete(e.target);
        collectWithin(e.target, true);
      }
    },
    // Scan ahead: text within ~2 screens of the viewport is classified before it is scrolled to.
    { rootMargin: "1500px 0px" },
  );

  /* Open shadow roots (web components, e.g. Reddit's sidebars) are walked and
   * observed like the document. */
  let shadowRoots = new WeakSet();

  function attachShadowRoot(sr) {
    if (shadowRoots.has(sr) || excluded(sr.host)) return;
    shadowRoots.add(sr);
    mo?.observe(sr, MO_OPTIONS);
    collectWithin(sr);
  }

  /** Gather eligible text nodes under `root` (an element or a shadow root). Visible ones are emitted, others observed. */
  function collectWithin(root, visibleNow = false) {
    if (!root) return;
    if (root.nodeType === 11) {
      if (!root.host || excluded(root.host)) return;
    } else if (root.nodeType !== 1 || excluded(root)) {
      return;
    }
    const found = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === 1) {
          if (SKIP_TAGS.has(node.tagName) || node.hasAttribute("data-cdd-ui")) return NodeFilter.FILTER_REJECT;
          if (node.shadowRoot && !shadowRoots.has(node.shadowRoot)) found.push(node.shadowRoot);
          if (node.tagName === "IMG") cdd.images?.found(node);
          return NodeFilter.FILTER_SKIP; // descend, but don't yield elements
        }
        if (segments.has(node) || cdd.owned.has(node)) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p || !cdd.isMeaningful(node.data)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const batch = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const p = node.parentElement;
      if (excluded(p)) {
        segments.set(node, []);
        continue;
      }
      if (notLaidOut(p)) {
        // Often only hidden for now (menus, "read more", late components):
        // check again later instead of skipping it for good.
        defer(p);
        continue;
      }
      if (!visibleNow && !inViewport(p)) {
        if (!seenParents.has(p)) {
          seenParents.add(p);
          io.observe(p);
          ahead.set(p, p.getBoundingClientRect().top + scrollY);
        }
        continue;
      }
      const segs = cdd.chunk(node.data)
        .filter((c) => cdd.isMeaningful(c.text)) // a long text can end in a whitespace-only piece
        .map((c) => ({ key: cdd.hash(c.text), start: c.start, text: c.text }));
      segments.set(node, segs);
      batch.push(node);
    }
    if (batch.length) onVisible(batch);
    for (const sr of found) attachShadowRoot(sr);
  }

  /* Hidden text, re-checked with backoff (about 25 s in total), and again
   * whenever the user scrolls. */
  const deferred = new Map(); // element -> attempts
  const RETRY_DELAYS = [250, 700, 1500, 3000, 6000, 12000];
  let retryTimer = 0;

  function defer(el) {
    if (!deferred.has(el)) deferred.set(el, 0);
    scheduleRetry();
  }

  function scheduleRetry() {
    if (retryTimer || deferred.size === 0) return;
    const next = Math.min(...deferred.values());
    if (next >= RETRY_DELAYS.length) return; // remaining ones wait for a scroll
    retryTimer = setTimeout(() => retryDeferred(false), RETRY_DELAYS[next]);
  }

  function retryDeferred(all) {
    clearTimeout(retryTimer);
    retryTimer = 0;
    const els = [];
    for (const [el, n] of deferred) {
      if (!el.isConnected) deferred.delete(el);
      else if (all || n < RETRY_DELAYS.length) {
        deferred.set(el, all ? 0 : n + 1);
        els.push(el);
      }
    }
    for (const el of els) {
      if (notLaidOut(el)) continue;
      deferred.delete(el);
      collectWithin(el);
    }
    scheduleRetry();
  }

  /** Runs in the scroll event, i.e. before the browser paints the new position. */
  function catchUp(e) {
    if (!ahead.size) return;
    const inner = e?.target && e.target !== document && e.target.nodeType === 1 ? e.target : null;
    const lo = scrollY - 2500;
    const hi = scrollY + innerHeight + 2500;
    const now = [];
    for (const [el, y] of ahead) {
      if (!el.isConnected) {
        ahead.delete(el);
        continue;
      }
      if (!(inner ? inner.contains(el) : y > lo && y < hi)) continue; // cheap pre-filter, no layout
      if (inViewport(el)) now.push(el);
    }
    if (!now.length) return;
    for (const el of now) {
      io.unobserve(el);
      ahead.delete(el);
      collectWithin(el, true);
    }
    cdd.pending.drawNow(); // covers go up in this same frame
  }

  let scrollTimer = 0;
  function onScroll() {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      if (deferred.size) retryDeferred(true);
      sweep();
    }, 800);
  }

  function inViewport(el) {
    const r = el.getBoundingClientRect();
    return r.bottom >= -400 && r.top <= innerHeight + 600 && r.width > 0 && r.height > 0;
  }

  let mo = null;
  let pending = new Set();
  let timer = 0;
  // Attribute changes (class/style/hidden/open) are watched only to re-check text
  // that was not displayed yet, e.g. a "read more" or a dropdown opening.
  const MO_OPTIONS = {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden", "open", "aria-hidden", "aria-expanded"],
  };
  let attrTimer = 0;

  /* Components can attach their shadow root after the first scan without any
   * observable DOM mutation, so sweep for new ones a few times and on scroll. */
  const SWEEP_DELAYS = [1000, 3000, 6000, 12000, 25000];
  const sweepTimers = [];
  function sweep() {
    if (mo) collectWithin(document.body);
  }

  function start(callback) {
    onVisible = callback;
    mo = new MutationObserver((records) => {
      let attrs = false;
      for (const r of records) {
        if (r.type === "attributes") {
          attrs = true;
          continue;
        }
        // (ShadowRoot.isConnected is true while its host is in the document.)
        if (r.type === "characterData" && r.target.parentElement && !cdd.owned.has(r.target)) {
          segments.delete(r.target);
          pending.add(r.target.parentElement);
        }
        for (const n of r.addedNodes) {
          if (n.nodeType === 1 && !n.hasAttribute?.("data-cdd-ui") && !n.hasAttribute?.("data-cdd-wrap")) pending.add(n);
          else if (n.nodeType === 3 && !cdd.owned.has(n) && n.parentElement && !n.parentElement.hasAttribute("data-cdd-wrap")) pending.add(n.parentElement);
          else if (n.nodeType === 3 && !n.parentElement && n.parentNode?.nodeType === 11) pending.add(n.parentNode);
        }
      }
      if (attrs && deferred.size && !attrTimer) {
        attrTimer = setTimeout(() => {
          attrTimer = 0;
          retryDeferred(true);
        }, 80);
      }
      if (pending.size) {
        // New content is picked up in the same task that added it, before the
        // browser paints it, so it is covered or protected from its first frame.
        const roots = [...pending];
        pending = new Set();
        for (const el of roots) if (el.isConnected) collectWithin(el);
      }
    });
    mo.observe(document.body, MO_OPTIONS); // shadow roots are added to it as they are found
    collectWithin(document.body);
    for (const d of SWEEP_DELAYS) sweepTimers.push(setTimeout(sweep, d));
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("scroll", catchUp, { passive: true, capture: true });
  }

  function stop() {
    mo?.disconnect();
    io.disconnect();
    clearTimeout(timer);
    clearTimeout(retryTimer);
    clearTimeout(scrollTimer);
    sweepTimers.splice(0).forEach(clearTimeout);
    clearTimeout(attrTimer);
    removeEventListener("scroll", onScroll);
    removeEventListener("scroll", catchUp, { capture: true });
    ahead.clear();
    deferred.clear();
    pending = new Set();
    // Forget what was scanned: if protection is switched back on, the restored
    // page is scanned again from scratch.
    segments = new WeakMap();
    seenParents = new WeakSet();
    shadowRoots = new WeakSet();
    mo = null;
  }

  cdd.extractor = { start, stop, segmentsOf: (node) => segments.get(node) ?? [], excluded };
})();
