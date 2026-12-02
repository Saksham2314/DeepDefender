/* Orchestrator: session -> guardian (non-blocking) + extraction -> batched
 * detection -> treatments -> counters. Detection starts immediately; the
 * guardian animation never delays it. */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.started || window.top !== window) return;
  cdd.started = true;

  const MAX_ITEMS = 30;
  const MAX_CHARS = 9000;
  const FLUSH_MS = 350;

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
    if (!active || inFlight >= 2 || waiting.size === 0) {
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

  async function runOcr() {
    if (!settings?.ocr_enabled) return;
    // Never screenshot while CDD's own overlay darkens the page.
    await cdd.guardian.whenHidden();
    const prefs = {
      mode: settings.oag_masking_mode,
      allowReveal: settings.allow_reveal !== false,
      reducedMotion: !!settings.reduced_motion || cdd.prefersReducedMotion(),
    };
    try {
      const res = await cdd.ocr.scan({ sessionId, prefs, onConceal: () => delta.oag_concealed++ });
      if (res.status !== "skipped") ocrUsed = true;
      if (res.status === "error") console.debug("[CDD] OCR unavailable:", res.reason);
    } catch (e) {
      console.debug("[CDD] OCR pass failed:", e);
    }
  }

  async function startProtection() {
    const init = await cdd.sendMessage({ type: "content:init", url: location.href });
    if (!init.ok || !init.active) return;
    sessionId = init.sessionId;
    settings = init.settings;
    active = true;

    cdd.renderer.configure(settings, {
      onConceal: () => delta.oag_concealed++,
      onReveal: () => delta.cag_revealed++,
    });

    // 1) detection starts right away ...
    await cdd.renderer.prepare();
    cdd.extractor.start(enqueue);
    // 2) ... while the guardian plays on top (non-blocking)
    if (settings.guardian_enabled && !settings.reduced_motion) {
      cdd.guardian.play({ voice: settings.guardian_voice_enabled, reducedMotion: settings.reduced_motion });
    }
    // 3) OCR fallback after the DOM pass has had a head start, then on scroll pauses
    setTimeout(runOcr, 2500);
    let ocrTimer = 0;
    addEventListener("scroll", () => {
      clearTimeout(ocrTimer);
      ocrTimer = setTimeout(runOcr, 1500);
    }, { passive: true });

    setInterval(() => void report(), 5000);
    addEventListener("pagehide", () => void report(true));
  }

  function stopProtection() {
    active = false;
    cdd.extractor.stop();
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
