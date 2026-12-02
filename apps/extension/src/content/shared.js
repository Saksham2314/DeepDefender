/* CDD content scripts share one namespace: globalThis.__cdd.
 * Files load in manifest order: shared -> extractor -> renderer -> guardian -> ocr -> main.
 *
 * Contract types (see packages/shared-types/src/index.ts):
 * @typedef {"NAG"|"CAG"|"OAG"} Classification
 * @typedef {{start:number,end:number,text:string,category:string,confidence:number}} DetectedSpan  (code-point offsets)
 * @typedef {{id:string,classification:Classification,confidence:number,detected_spans:DetectedSpan[],recommended_action:string}} BatchItemResult
 */
(() => {
  if (globalThis.__cdd) return;

  const TAGLINE = "The internet is unfiltered, but your experience doesn't have to be.";

  /** Code-point offset -> UTF-16 index (API speaks code points, the DOM speaks UTF-16). */
  function cpToUtf16(text, cp) {
    let i = 0;
    let n = 0;
    while (i < text.length && n < cp) {
      const c = text.charCodeAt(i);
      i += c >= 0xd800 && c <= 0xdbff && i + 1 < text.length ? 2 : 1;
      n++;
    }
    return i;
  }

  /** Small fast string hash (FNV-1a) for dedupe/dismissal keys. Not security-relevant. */
  function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  /** Text worth sending: has letters (Latin or Devanagari), not just symbols/numbers. */
  function isMeaningful(text) {
    const t = text.trim();
    if (t.length < 3) return false;
    return /[A-Za-zऀ-ॿ]{2,}/.test(t);
  }

  /**
   * Split long text into <= max-char chunks at whitespace, returning
   * [{start, text}] with UTF-16 start offsets into the original.
   */
  function chunk(text, max = 1200) {
    if (text.length <= max) return [{ start: 0, text }];
    const out = [];
    let start = 0;
    while (start < text.length) {
      let end = Math.min(text.length, start + max);
      if (end < text.length) {
        const ws = text.lastIndexOf(" ", end - 1);
        if (ws > start + max * 0.5) end = ws + 1;
      }
      out.push({ start, text: text.slice(start, end) });
      start = end;
    }
    return out;
  }

  function sendMessage(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: { code: "extension_unavailable", message: chrome.runtime.lastError.message } });
          else resolve(res ?? { ok: false, error: { code: "no_response", message: "No response" } });
        });
      } catch (e) {
        resolve({ ok: false, error: { code: "extension_unavailable", message: String(e) } });
      }
    });
  }

  const prefersReducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

  /** Text nodes created or modified by CDD itself (never re-extracted). */
  const owned = new WeakSet();

  /**
   * Is an image 18+ according to the local classifier's scores
   * ({porn, hentai, sexy, drawing, neutral}, each 0..1)?
   * Porn/hentai together past one half, or a confident "sexy" rating.
   */
  function isExplicit(scores) {
    if (!scores) return false;
    const p = (scores.porn ?? 0) + (scores.hentai ?? 0);
    return p >= 0.5 || (scores.sexy ?? 0) >= 0.75;
  }

  globalThis.__cdd = { TAGLINE, cpToUtf16, hash, isMeaningful, chunk, sendMessage, prefersReducedMotion, owned, isExplicit };
})();
