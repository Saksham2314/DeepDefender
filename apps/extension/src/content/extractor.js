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

  /** Is this element (or an ancestor) excluded from extraction? */
  function excluded(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (SKIP_TAGS.has(n.tagName)) return true;
      if (n.isContentEditable) return true;
      if (n.hasAttribute("data-cdd-ui") || n.hasAttribute("data-cdd-wrap")) return true;
      if (n.getAttribute("aria-hidden") === "true" || n.hidden) return true;
      if (n.tagName === "FORM" && n.querySelector("input[type=password]")) return true;
      if (n.getAttribute("role") === "textbox") return true;
    }
    return false;
  }

  function hiddenByStyle(el) {
    const cs = getComputedStyle(el);
    return cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0;
  }

  /** node -> [{key, start, text}] (UTF-16 start offsets within node.data) */
  const segments = new WeakMap();
  const seenParents = new WeakSet();
  let onVisible = () => {};

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        collectWithin(e.target, true);
      }
    },
    { rootMargin: "400px 0px" },
  );

  /** Gather eligible text nodes under `root`. Visible ones are emitted, others observed. */
  function collectWithin(root, visibleNow = false) {
    if (!root || root.nodeType !== 1 || excluded(root)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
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
      if (hiddenByStyle(p)) {
        // Often only hidden for now: sites like Reddit hide content until
        // their web components load, then reveal it without touching the
        // text. Check again later instead of skipping it for good.
        defer(p);
        continue;
      }
      if (!visibleNow && !inViewport(p)) {
        if (!seenParents.has(p)) {
          seenParents.add(p);
          io.observe(p);
        }
        continue;
      }
      const segs = cdd.chunk(node.data).map((c) => ({ key: cdd.hash(c.text), start: c.start, text: c.text }));
      segments.set(node, segs);
      batch.push(node);
    }
    if (batch.length) onVisible(batch);
  }

  /* Hidden text, re-checked with backoff (about 25 s in total), and again
   * whenever the user scrolls. */
  const deferred = new Map(); // element -> attempts
  const RETRY_DELAYS = [700, 1500, 3000, 6000, 12000];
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
      if (hiddenByStyle(el)) continue;
      deferred.delete(el);
      collectWithin(el);
    }
    scheduleRetry();
  }

  let scrollTimer = 0;
  function onScroll() {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => deferred.size && retryDeferred(true), 800);
  }

  function inViewport(el) {
    const r = el.getBoundingClientRect();
    return r.bottom >= -200 && r.top <= innerHeight + 400 && r.width > 0 && r.height > 0;
  }

  let mo = null;
  let pending = new Set();
  let timer = 0;

  function start(callback) {
    onVisible = callback;
    collectWithin(document.body);
    mo = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData" && r.target.parentElement && !cdd.owned.has(r.target)) {
          segments.delete(r.target);
          pending.add(r.target.parentElement);
        }
        for (const n of r.addedNodes) {
          if (n.nodeType === 1 && !n.hasAttribute?.("data-cdd-ui") && !n.hasAttribute?.("data-cdd-wrap")) pending.add(n);
          else if (n.nodeType === 3 && !cdd.owned.has(n) && n.parentElement && !n.parentElement.hasAttribute("data-cdd-wrap")) pending.add(n.parentElement);
        }
      }
      if (!timer && pending.size) {
        // Throttle: infinite feeds mutate constantly.
        timer = setTimeout(() => {
          timer = 0;
          const roots = [...pending];
          pending = new Set();
          for (const el of roots) if (el.isConnected) collectWithin(el);
        }, 600);
      }
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    addEventListener("scroll", onScroll, { passive: true });
  }

  function stop() {
    mo?.disconnect();
    io.disconnect();
    clearTimeout(timer);
    clearTimeout(retryTimer);
    clearTimeout(scrollTimer);
    removeEventListener("scroll", onScroll);
    deferred.clear();
  }

  cdd.extractor = { start, stop, segmentsOf: (node) => segments.get(node) ?? [], excluded };
})();
