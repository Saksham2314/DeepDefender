/* Orchestrator: nothing on screen is shown before it has been checked.
 *
 *  document_start  If protection is on (cached by the service worker), the page
 *                  is veiled (body hidden) and, on the first visit to a site in
 *                  this tab session, the guardian screen goes up immediately.
 *  DOM parsed      Text and images on screen are queued; anything still waiting
 *                  gets an opaque cover (pending.js). The veil is lifted once
 *                  those covers are in place.
 *  checked         Covers disappear item by item as verdicts arrive. The
 *                  guardian screen stays until nothing on screen is waiting.
 *  scrolling       Content ~2 screens ahead is checked before it arrives; any
 *                  word or image that reaches the screen unchecked is covered.
 * Safety valves: the veil and the guardian never last more than 15 s, Skip /
 * Escape close the guardian, and a failed request uncovers rather than hides
 * the page for good.
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.started || window.top !== window) return;
  cdd.started = true;

  const MAX_ITEMS = 12; // small batches come back sooner (the API allows 40)
  const MAX_CHARS = 9000;
  const FLUSH_MS = 20;
  const MAX_IN_FLIGHT = 8;
  const VEIL = "data-cdd-veil";
  const SAFETY_MS = 15000;

  let sessionId = null;
  let settings = null;
  let active = false;
  const results = new Map(); // key -> result (dedupes identical text across the page)
  const waiting = new Map(); // key -> {text, targets:[{node,start}]}
  let inFlight = 0;
  let flushTimer = 0;
  const delta = { oag_concealed: 0, cag_revealed: 0 };
  let ocrUsed = false;

  // ---- veil (page hidden until the first covers are in place) --------------
  let veilTimer = 0;
  function veil(on) {
    const html = document.documentElement;
    clearTimeout(veilTimer);
    if (on) {
      html.setAttribute(VEIL, "");
      veilTimer = setTimeout(() => veil(false), SAFETY_MS);
    } else {
      html.removeAttribute(VEIL);
    }
  }

  // ---- text ----------------------------------------------------------------
  function enqueue(nodes) {
    for (const node of nodes) {
      for (const seg of cdd.extractor.segmentsOf(node)) {
        const known = results.get(seg.key);
        if (known) {
          applyMany([{ node, start: seg.start, text: seg.text, result: known }]);
          continue;
        }
        if (!seg.text.trim()) continue; // never send an empty segment (the API rejects the whole batch)
        const w = waiting.get(seg.key) ?? { text: seg.text, targets: [] };
        w.targets.push({ node, start: seg.start, text: seg.text });
        waiting.set(seg.key, w);
        cdd.pending.addText(node); // covered until its verdict is applied
      }
    }
    if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
  }

  function release(targets) {
    for (const t of targets) cdd.pending.resolveText(t.node);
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
      if (batch.length >= MAX_ITEMS || (batch.length && chars + w.text.length > MAX_CHARS)) break;
      batch.push({ key, w });
      chars += w.text.length;
      waiting.delete(key);
    }
    inFlight++;
    if (waiting.size && !flushTimer) flushTimer = setTimeout(flush, 0); // keep several requests going
    const res = await cdd.sendMessage({
      type: "detect:batch",
      sessionId,
      source: "extension_dom",
      items: batch.map(({ key, w }) => ({ id: key, text: w.text })),
    });
    inFlight--;
    if (!active) return; // protection was switched off meanwhile: leave the page as it is
    if (res.ok) {
      const byId = new Map(res.results.map((r) => [r.id, r]));
      const work = [];
      for (const { key, w } of batch) {
        const r = byId.get(key);
        if (r) {
          results.set(key, r);
          for (const t of w.targets) work.push({ ...t, result: r });
        }
      }
      applyMany(work);
      for (const { w } of batch) release(w.targets);
    } else if (res.error?.code === "rate_limited" || res.error?.code === "engine_rate_limited") {
      for (const { key, w } of batch) {
        // back off and retry; the text stays covered meanwhile
        const cur = waiting.get(key);
        if (cur) cur.targets.push(...w.targets);
        else waiting.set(key, w);
      }
      flushTimer = setTimeout(flush, 3000);
      return;
    } else {
      // Detection unavailable: uncover rather than hide the page indefinitely.
      console.debug("[CDD] detection unavailable:", res.error?.code, res.error?.message);
      for (const { w } of batch) release(w.targets);
    }
    if (waiting.size && !flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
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

  // ---- images ----------------------------------------------------------------
  const imageCtx = () =>
    settings && {
      sessionId,
      prefs: {
        mode: settings.oag_masking_mode,
        allowReveal: settings.allow_reveal !== false,
        reducedMotion: !!settings.reduced_motion || cdd.prefersReducedMotion(),
        maskProfanity: settings.mask_profanity !== false,
        readText: settings.ocr_enabled !== false,
        rateImages: settings.block_explicit_images !== false,
      },
      onConceal: () => {
        delta.oag_concealed++;
        ocrUsed = true;
      },
    };

  // Screenshot fallback for canvases and images the extension cannot fetch.
  let ocrTimer = 0;
  let ocrRunning = false;

  function scheduleOcr(delay = 400) {
    if (!active || !(settings?.ocr_enabled !== false || settings?.block_explicit_images !== false)) return;
    clearTimeout(ocrTimer);
    ocrTimer = setTimeout(runOcr, delay);
  }

  async function runOcr() {
    if (ocrRunning) return scheduleOcr(600);
    ocrRunning = true;
    try {
      // A screenshot must never include CDD's own guardian screen.
      await cdd.guardian.whenHidden();
      const res = await cdd.ocr.scan(imageCtx());
      if (res.status !== "skipped") ocrUsed = true;
      if (res.status === "error") console.debug("[CDD] image analysis unavailable:", res.reason);
      if (res.remaining) scheduleOcr(650);
    } catch (e) {
      console.debug("[CDD] image pass failed:", e);
    } finally {
      ocrRunning = false;
    }
  }

  // ---- lifecycle -------------------------------------------------------------
  const domReady = () =>
    document.readyState === "loading"
      ? new Promise((r) => document.addEventListener("DOMContentLoaded", r, { once: true }))
      : Promise.resolve();

  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

  /** Resolves when nothing on screen is waiting, re-checking while the page keeps loading. */
  async function screenChecked() {
    for (;;) {
      await cdd.pending.settled();
      // Give late images/fonts a moment; if something new got queued, wait for it too.
      await new Promise((r) => setTimeout(r, 120));
      if (cdd.pending.onScreenCount() === 0) return;
    }
  }

  async function startProtection() {
    // 0) Before any network round trip: veil the page (and show the guardian on
    //    the first visit) if protection is on, so nothing unchecked is painted.
    let cached = null;
    try {
      cached = (await chrome.storage.local.get("cddShield")).cddShield;
    } catch {
      cached = null;
    }
    const host = location.hostname;
    const early = !!cached?.on && !(cached.excluded || []).includes(host);
    let guardianUp = false;
    if (early) {
      veil(true);
      if (cached.guardian) guardianUp = cdd.guardian.show({ until: new Promise((r) => (releaseGuardian = r)) });
    }

    // 1) Session + treatment styles, while the page is still parsing.
    const [init] = await Promise.all([cdd.sendMessage({ type: "content:init", url: location.href }), cdd.renderer.prepare()]);
    if (!init.ok || !init.active) {
      if (init.settings) settings = init.settings;
      veil(false);
      cdd.guardian.hide();
      return;
    }
    sessionId = init.sessionId;
    settings = init.settings;
    active = true;
    cdd.renderer.configure(settings, {
      onConceal: () => delta.oag_concealed++,
      onReveal: () => delta.cag_revealed++,
    });
    if (!early) veil(true); // first run after sign-in: no cached state yet
    if (!guardianUp && settings.guardian_enabled && !settings.reduced_motion) {
      guardianUp = cdd.guardian.show({ until: new Promise((r) => (releaseGuardian = r)) });
    }

    // 2) Queue everything on screen; covers go up for whatever is still waiting.
    await domReady();
    if (!active) return veil(false);
    beginScanning();

    // 3) Covers are drawn on the next frame: lift the veil together with them.
    await frame();
    await frame();
    veil(false);

    // 4) The guardian stays until the whole screen is checked.
    const t0 = performance.now();
    let logged = false;
    const status = setInterval(() => {
      const n = cdd.pending.onScreenCount();
      cdd.guardian.setStatus(n ? `Checking this page… ${n} left` : "Checked");
      if (n && !logged && performance.now() - t0 > 5000) {
        logged = true;
        console.debug("[CDD] still checking:", cdd.pending.describe().join(" | "));
      }
    }, 250);
    screenChecked().then(() => {
      clearInterval(status);
      releaseGuardian();
      scheduleOcr(50); // screenshot fallback only after the guardian is gone
    });

    if (!reporting) {
      reporting = true;
      setInterval(() => void report(), 5000);
      addEventListener("pagehide", () => void report(true));
    }
  }

  let reporting = false;
  let releaseGuardian = () => {};
  let wired = false;

  function beginScanning() {
    cdd.ocr.enable();
    cdd.images.start(settings, { onFallback: () => scheduleOcr(300), ctx: imageCtx });
    cdd.extractor.start(enqueue);
    if (showcase) applyShowcase(true);
    if (wired) return; // page-level listeners only once, also across off/on
    wired = true;
    document.addEventListener("load", (e) => active && e.target?.tagName === "IMG" && cdd.images.found(e.target), true);
    addEventListener("scroll", () => active && scheduleOcr(700), { passive: true });
    addEventListener("load", () => scheduleOcr(300), { once: true });
  }

  /** Protection switched off: put the page back exactly as it was, right away. */
  function stopProtection() {
    active = false;
    clearTimeout(ocrTimer);
    clearTimeout(flushTimer);
    flushTimer = 0;
    for (const [, w] of waiting) release(w.targets);
    waiting.clear();
    veil(false);
    releaseGuardian();
    cdd.guardian.hide();
    cdd.extractor.stop();
    cdd.images.stop();
    cdd.pending.clear();
    cdd.renderer.unwrapAll();
    cdd.ocr.clear();
  }

  /** Protection switched back on (no reload needed). */
  async function resumeProtection() {
    if (active) return;
    if (!sessionId) return startProtection(); // the page was opened while protection was off
    active = true;
    cdd.renderer.configure(settings, {
      onConceal: () => delta.oag_concealed++,
      onReveal: () => delta.cag_revealed++,
    });
    await domReady();
    if (active) beginScanning();
  }

  function onSettings(next) {
    if (!next) return;
    const was = settings?.protection_enabled;
    settings = next;
    cdd.renderer.configure(settings, {});
    const host = location.hostname;
    const on = !!next.protection_enabled && !(next.excluded_domains || []).includes(host);
    if (!on && active) stopProtection();
    else if (on && !active && (was === false || sessionId || started)) void resumeProtection();
  }

  // ---- showcase: reveal everything on this page (for demos) -----------------
  let showcase = false;
  function applyShowcase(on) {
    showcase = !!on;
    cdd.renderer.setShowcase(showcase);
    cdd.images.setShowcase(showcase);
    cdd.ocr.setShowcase(showcase);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "settings:changed") {
      onSettings(msg.settings);
      return;
    }
    if (msg?.type === "showcase:set") {
      applyShowcase(msg.on);
      sendResponse({ ok: true, on: showcase, active });
      return;
    }
    if (msg?.type === "showcase:get") {
      sendResponse({ ok: true, on: showcase, active });
    }
  });

  // Settings can also change on the website (Dashboard -> Settings): re-check
  // whenever the tab comes back into view, and every 20 s while it is visible.
  async function syncSettings(force = false) {
    if (document.visibilityState !== "visible") return;
    const res = await cdd.sendMessage({ type: "settings:sync", force });
    if (res.ok && res.settings) onSettings(res.settings);
  }
  document.addEventListener("visibilitychange", () => void syncSettings());
  // The CDD website announces settings changes made on its Settings page.
  addEventListener("cdd:settings-updated", () => void cdd.sendMessage({ type: "settings:sync", force: true }));
  setInterval(() => void syncSettings(), 20000);

  let started = false;
  void startProtection().finally(() => (started = true));
})();
