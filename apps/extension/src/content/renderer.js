/* Visual treatments: wraps exact spans of a text node.
 *
 *   OAG -> glitch (RGB split, scanlines, fragmentation, ~480ms) then stable
 *          blackout; or blackout / blur per the user's preference
 *   CAG -> soft translucent treatment + amber marker (or indicator only)
 *   NAG -> untouched
 *
 * Wrapping splits the original text node; every wrapper remembers it so the
 * page can be restored exactly (unwrapAll). Layout is preserved because the
 * text stays in place; only its paint changes. A given span is animated once.
 */
(() => {
  const cdd = globalThis.__cdd;
  if (cdd.renderer) return;

  const GLYPHS = "#@!%&*?$";
  const scramble = (n) => Array.from({ length: Math.min(n, 64) }, (_, i) => GLYPHS[(i * 5 + n) % GLYPHS.length]).join("");
  const wrappers = new Set();
  const chips = new Set();

  /* The page-level stylesheet does not reach into shadow roots, so treated
   * shadow roots get a copy of it (fetched once from the extension). */
  let sheet = null;
  let sheetText = "";
  const styledRoots = new WeakSet();

  async function prepare() {
    if (sheet || sheetText) return;
    try {
      sheetText = await (await fetch(chrome.runtime.getURL("styles/content.css"))).text();
      sheet = new CSSStyleSheet();
      sheet.replaceSync(sheetText);
    } catch (e) {
      sheet = null;
      console.debug("[CDD] treatment styles for shadow roots unavailable:", e);
    }
  }

  function styleRoot(node) {
    const root = node.getRootNode();
    if (!(root instanceof ShadowRoot) || styledRoots.has(root)) return;
    styledRoots.add(root);
    try {
      if (sheet) {
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
        return;
      }
    } catch {
      /* fall through to a <style> element */
    }
    if (sheetText) {
      const style = document.createElement("style");
      style.setAttribute("data-cdd-ui", "");
      style.textContent = sheetText;
      root.appendChild(style);
    }
  }
  const dismissKey = (text) => `cdd:dismissed:${cdd.hash(text)}`;

  let prefs = { mode: "glitch", cag: "translucent", allowReveal: true, rememberDismiss: true, reducedMotion: false, maskProfanity: true };
  let events = { onConceal: () => {}, onReveal: () => {} };

  function configure(settings, handlers) {
    prefs = {
      mode: settings.oag_masking_mode || "glitch",
      cag: settings.cag_treatment || "translucent",
      allowReveal: settings.allow_reveal !== false,
      rememberDismiss: settings.remember_cag_dismissals !== false,
      reducedMotion: !!settings.reduced_motion || cdd.prefersReducedMotion(),
      maskProfanity: settings.mask_profanity !== false,
    };
    events = { ...events, ...handlers };
  }

  /**
   * Apply one classified segment to its text node.
   * @param {Text} node
   * @param {number} segStart UTF-16 offset of the segment inside node.data
   * @param {string} segText exact text that was classified
   * @param {import("./shared.js").BatchItemResult} result
   */
  function apply(node, segStart, segText, result) {
    if (!node.isConnected) return 0;
    // NAG text is only touched for plain swear words, and only if the user asked.
    const swearOnly = result.classification === "NAG";
    if (swearOnly && !prefs.maskProfanity) return 0;
    if (node.data.slice(segStart, segStart + segText.length) !== segText) return 0; // page changed: stale result
    const ranges = result.detected_spans
      .filter((s) => !swearOnly || s.category === "profanity")
      .map((s) => ({
        a: segStart + cdd.cpToUtf16(segText, s.start),
        b: segStart + cdd.cpToUtf16(segText, s.end),
        category: s.category,
      }))
      .filter((r) => r.b > r.a)
      .sort((x, y) => y.a - x.a); // right-to-left keeps earlier offsets valid

    if (ranges.length === 0) {
      if (swearOnly) return 0;
      // No validated span: never redact the whole sentence. Show an indicator.
      indicateOnly(node, result.classification);
      return 0;
    }
    styleRoot(node);
    let applied = 0;
    for (const r of ranges) {
      if (r.b > node.data.length) continue;
      cdd.owned.add(node);
      const tail = node.splitText(r.b);
      const mid = node.splitText(r.a);
      cdd.owned.add(tail);
      cdd.owned.add(mid);
      const wrap = makeWrapper(result.classification, mid.data, r.category);
      mid.replaceWith(wrap);
      wrap.appendChild(mid);
      applied++;
      void tail;
    }
    return applied;
  }

  function makeWrapper(cls, text, category) {
    const w = document.createElement("span");
    w.setAttribute("data-cdd-wrap", cls);
    w.title = cls === "OAG" ? "Concealed by CodeMix DeepDefender (offensive / abusive)"
      : cls === "NAG" ? "Swear word hidden by CodeMix DeepDefender (Settings: Hide all swear words)"
      : "CodeMix DeepDefender: contextual / ambiguous";
    if (cls === "OAG" || cls === "NAG") {
      w.className = "cdd-oag";
      const mode = prefs.reducedMotion && prefs.mode === "glitch" ? "blackout" : prefs.mode;
      w.dataset.cddMode = mode;
      w.dataset.cddGlyphs = scramble(text.length);
      w.dataset.cddCategory = category;
      w.setAttribute("aria-label", cls === "NAG" ? "Hidden swear word" : "Concealed offensive language");
      if (mode === "glitch") setTimeout(() => (w.dataset.cddSettled = "true"), 480);
      if (cls === "OAG") events.onConceal(); // swear words in harmless text are not counted as abuse
      if (prefs.allowReveal) attachChip(w, "oag", "reveal", () => toggleReveal(w));
    } else {
      w.className = "cdd-cag";
      if (prefs.cag === "indicator_only") w.dataset.cddTreatment = "indicator_only";
      if (prefs.rememberDismiss && sessionStorage.getItem(dismissKey(text))) w.dataset.cddRevealed = "true";
      attachChip(w, "cag", w.dataset.cddRevealed ? "context" : "reveal", () => {
        const now = w.dataset.cddRevealed !== "true";
        if (now) {
          w.dataset.cddRevealed = "true";
          events.onReveal();
          if (prefs.rememberDismiss) sessionStorage.setItem(dismissKey(text), "1");
        } else {
          delete w.dataset.cddRevealed;
          sessionStorage.removeItem(dismissKey(text));
        }
      });
    }
    wrappers.add(w);
    if (showcase) showcaseOn(w);
    return w;
  }

  /* Showcase: everything concealed on the page is shown as-is (e.g. for a demo),
   * without switching protection off; switching it back restores each word's
   * previous state. */
  let showcase = false;
  function showcaseOn(w) {
    if (w.dataset.cddShowcase) return;
    w.dataset.cddShowcase = w.dataset.cddRevealed === "true" ? "was-revealed" : "1";
    w.dataset.cddRevealed = "true";
  }
  function showcaseOff(w) {
    const prev = w.dataset.cddShowcase;
    if (!prev) return;
    delete w.dataset.cddShowcase;
    if (prev !== "was-revealed") delete w.dataset.cddRevealed;
  }
  function setShowcase(on) {
    showcase = !!on;
    for (const w of wrappers) if (w.isConnected) (showcase ? showcaseOn : showcaseOff)(w);
  }

  function toggleReveal(w) {
    if (w.dataset.cddRevealed === "true") {
      delete w.dataset.cddRevealed;
      w.setAttribute("aria-label", "Concealed offensive language");
    } else {
      w.dataset.cddRevealed = "true";
      w.removeAttribute("aria-label");
    }
  }

  /** Reveal control: a chip after the wrapper (focusable, keyboard accessible). */
  function attachChip(w, kind, label, onClick) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "cdd-chip";
    chip.dataset.kind = kind;
    chip.setAttribute("data-cdd-ui", "");
    chip.textContent = kind === "oag" ? "CDD" : "CAG";
    chip.setAttribute("aria-label", kind === "oag" ? "Reveal or conceal flagged text" : "Reveal or re-apply contextual treatment");
    chip.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    chips.add(chip);
    queueMicrotask(() => w.after(chip));
    void label;
  }

  function indicateOnly(node, cls) {
    const host = node.parentElement;
    if (!host || host.querySelector(":scope > .cdd-chip[data-cdd-indicator]")) return;
    styleRoot(node);
    const chip = document.createElement("span");
    chip.className = "cdd-chip";
    chip.dataset.kind = cls.toLowerCase();
    chip.setAttribute("data-cdd-ui", "");
    chip.setAttribute("data-cdd-indicator", "");
    chip.title = cls === "OAG" ? "CDD flagged this text as offensive, but could not isolate exact words, so nothing was hidden." : "CDD: contextual / ambiguous";
    chip.textContent = cls;
    chips.add(chip);
    node.after(chip);
  }

  /** Remove every treatment and restore the original text nodes. */
  function unwrapAll() {
    document.querySelectorAll(".cdd-chip[data-cdd-ui]").forEach((c) => c.remove());
    for (const c of chips) c.remove(); // including those inside shadow roots
    chips.clear();
    const parents = new Set();
    for (const w of wrappers) {
      if (!w.isConnected) continue;
      const parent = w.parentNode;
      while (w.firstChild) parent.insertBefore(w.firstChild, w);
      w.remove();
      parents.add(parent);
    }
    for (const parent of parents) {
      parent.normalize();
      // The restored text is page text again: let a later scan see it.
      for (const n of parent.childNodes) if (n.nodeType === 3) cdd.owned.delete(n);
    }
    wrappers.clear();
  }

  cdd.renderer = { configure, prepare, apply, unwrapAll, setShowcase };
})();
