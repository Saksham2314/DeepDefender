/* Orchestrator: session -> guardian (non-blocking) + extraction -> batched
 * detection -> treatments -> counters, plus local image protection (OCR of
 * text in images, 18+ blurring).
 *
 * Runs at document_start: the session request goes out while the page is
 * still loading, and scanning begins as soon as the DOM is parsed. The
 * guardian animation never delays detection. */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.started || window.top !== window) return;
  cdd.started = true;

  const MAX_ITEMS = 40; // the API's batch limit
  const MAX_CHARS = 9000;
  const FLUSH_MS = 120;
  const MAX_IN_FLIGHT = 4;

  let sessionId = null;
  let settings = null;
  let active = false;
  const results = new Map(); // key -> result (dedupes identical text across the page)
  const waiting = new Map(); // key -> {text, targets:[{node,start}]}
  let inFlight = 0;
  let flushTimer = 0;
  const delta = { oag_concealed: 0, cag_revealed: 0 };
  let ocrUsed = false;

  function enqueue(nodes) {
    for (const node of nodes) {
      for (const seg of cdd.extractor.segmentsOf(node)) {
        const known = results.get(seg.key);
        if (known) {
          applyMany([{ node, start: seg.start, text: seg.text, result: known }]);
          continue;
        }
        const w = waiting.get(seg.key) ?? { text: seg.text, targets: [] };
        w.targets.push({ node, start: seg.start, text: seg.text });
        waiting.set(seg.key, w);
      }
    }
    if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
  }

  async function flush() {
    flushTimer = 0;
    if (!active || inFlight >= MAX_IN_FLIGHT || waiting.size === 0) {
      if (waiting.size) flushTimer = setTimeout(flush, FLUSH_MS);
      return;
    }
    const batch = [];
    let chars = 0;
    for (const [key, w] of waiting) {
      if (batch.length >= MAX_ITEMS || chars + w.text.length > MAX_CHARS) break;
      batch.push({ key, w });
      chars += w.text.length;
      waiting.delete(key);
    }
    inFlight++;
    const res = await cdd.sendMessage({
      type: "detect:batch",
      sessionId,
      source: "extension_dom",
      items: batch.map(({ key, w }) => ({ id: key, text: w.text })),
    });
    inFlight--;
    if (waiting.size && !flushTimer) flushTimer = setTimeout(flush, 0); // keep the pipeline full
    if (res.ok) {
      const byId = new Map(res.results.map((r) => [r.id, r]));
      const work = [];
      for (const { key, w } of batch) {
        const r = byId.get(key);
        if (!r) continue;
        results.set(key, r);
        for (const t of w.targets) work.push({ ...t, result: r });
      }
      applyMany(work);
    } else if (res.error?.code === "rate_limited" || res.error?.code === "engine_rate_limited") {
      for (const { key, w } of batch) waiting.set(key, w); // back off and retry
      flushTimer = setTimeout(flush, 5000);
      return;
    } else {
      console.debug("[CDD] detection unavailable:", res.error?.code, res.error?.message);
    }
    if (waiting.size) flushTimer = setTimeout(flush, FLUSH_MS);
  }

  /**
   * Apply results to text nodes. All segments of one node are applied
   * together, right-to-left, so earlier UTF-16 offsets stay valid while the
   * node is being split.
   */
  function applyMany(work) {
    const byNode = new Map();
    for (const w of work) {
      if (w.result.classification === "NAG" && !(settings?.mask_profanity !== false && w.result.detected_spans?.length)) continue;
      byNode.set(w.node, [...(byNode.get(w.node) ?? []), w]);
    }
    for (const [node, ws] of byNode) {
      ws.sort((a, b) => b.start - a.start);
      for (const w of ws) cdd.renderer.apply(node, w.start, w.text, w.result);
    }
  }

  async function report(ended = false) {
    if (!sessionId) return;
    if (!ended && !delta.oag_concealed && !delta.cag_revealed && !ocrUsed) return;
    const d = { ...delta };
    delta.oag_concealed = 0;
    delta.cag_revealed = 0;
    await cdd.sendMessage({ type: "session:report", sessionId, delta: d, ended, ocrUsed: ocrUsed || undefined });
  }

  // ---- images: text inside them (OCR) and 18+ blurring, both local ----------
  let ocrTimer = 0;
  let ocrRunning = false;

  function scheduleOcr(delay = 700) {
    if (!active || !(settings?.ocr_enabled || settings?.block_explicit_images)) return;
    clearTimeout(ocrTimer);
    ocrTimer = setTimeout(runOcr, delay);
  }

  async function runOcr() {
    if (ocrRunning) return scheduleOcr(800);
    ocrRunning = true;
    try {
      // Never screenshot while CDD's own overlay darkens the page.
      await cdd.guardian.whenHidden();
      const prefs = {
        mode: settings.oag_masking_mode,
        allowReveal: settings.allow_reveal !== false,
        reducedMotion: !!settings.reduced_motion || cdd.prefersReducedMotion(),
        maskProfanity: settings.mask_profanity !== false,
        readText: settings.ocr_enabled !== false,
        rateImages: settings.block_explicit_images !== false,
      };
      const res = await cdd.ocr.scan({ sessionId, prefs, onConceal: () => delta.oag_concealed++ });
      if (res.status !== "skipped") ocrUsed = true;
      if (res.status === "error") console.debug("[CDD] image analysis unavailable:", res.reason);
      if (res.remaining) scheduleOcr(650); // more images on screen than one pass takes
    } catch (e) {
      console.debug("[CDD] image pass failed:", e);
    } finally {
      ocrRunning = false;
    }
  }

  const domReady = () =>
    document.readyState === "loading"
      ? new Promise((r) => document.addEventListener("DOMContentLoaded", r, { once: true }))
      : Promise.resolve();

  async function startProtection() {
    // The session request and the treatment styles load while the page is still parsing.
    const [init] = await Promise.all([cdd.sendMessage({ type: "content:init", url: location.href }), cdd.renderer.prepare()]);
    if (!init.ok || !init.active) return;
    sessionId = init.sessionId;
    settings = init.settings;
    active = true;

    cdd.renderer.configure(settings, {
      onConceal: () => delta.oag_concealed++,
      onReveal: () => delta.cag_revealed++,
    });
    // The guardian can appear before the page has finished loading (it never blocks it).
    if (settings.guardian_enabled && !settings.reduced_motion) {
      cdd.guardian.play({ reducedMotion: settings.reduced_motion });
    }

    await domReady();
    if (!active) return;
    // 1) images are rated as they load, text is classified right away ...
    cdd.images.start(settings, { onFallback: () => scheduleOcr(500) });
    cdd.extractor.start(enqueue);
    // 2) ... and text inside images is read once they are on screen, then again
    //    whenever new images load or scrolling stops.
    scheduleOcr(300);
    document.addEventListener("load", (e) => e.target?.tagName === "IMG" && scheduleOcr(700), true);
    addEventListener("load", () => scheduleOcr(400), { once: true });
    addEventListener("scroll", () => scheduleOcr(900), { passive: true });

    setInterval(() => void report(), 5000);
    addEventListener("pagehide", () => void report(true));
  }

  function stopProtection() {
    active = false;
    clearTimeout(ocrTimer);
    cdd.extractor.stop();
    cdd.images.stop();
    cdd.renderer.unwrapAll();
    cdd.ocr.clear();
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== "settings:changed") return;
    settings = msg.settings;
    cdd.renderer.configure(settings, {});
    if (!settings.protection_enabled && active) stopProtection();
  });

  void startProtection();
})();
