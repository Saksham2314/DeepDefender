// Local image analysis orchestration (service worker side).
//
// OCR + 18+ check of what is on screen:
// 1. capture the visible tab (host permission for all sites, granted at install)
// 2. hand the screenshot + the requested regions to the offscreen document,
//    which crops each region and runs tesseract.js locally (eng + hin)
// 3. return recognised lines with word boxes as fractions of each region
//
// The screenshot never leaves the browser and is dropped right after.

const OFFSCREEN_URL = "offscreen/offscreen.html";
let lastCapture = 0;
let creating = null;

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  if (existing.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ["WORKERS"],
      justification: "Run local OCR (tesseract.js) and local 18+ image classification (NSFWJS) for page protection.",
    })
    .finally(() => (creating = null));
  await creating;
}

/**
 * @param {number} windowId
 * @param {{id:string,x:number,y:number,w:number,h:number}[]} regions  CSS px, viewport-relative
 * @param {{w:number,h:number}} viewport  CSS px
 */
export async function recognizeRegions(windowId, regions, viewport) {
  if (!regions?.length) return [];
  // Chrome allows about two captures per second; space them out.
  const wait = lastCapture + 600 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCapture = Date.now();
  let dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: "offscreen", type: "ocr:run", dataUrl, regions, viewport });
  dataUrl = null; // discard the screenshot
  if (!res?.ok) throw new Error(res?.error || "OCR failed");
  return res.regions;
}

// 18+ classification of images by URL (the offscreen page fetches them with
// the extension's host permission, so cross-origin images work). Results are
// cached per URL for the life of the service worker.
const scoreCache = new Map(); // url -> {scores} | {error}
const CACHE_MAX = 3000;

/** @param {{id:string,url:string}[]} items  @returns {Promise<{id:string,scores?:object,error?:string}[]>} */
export async function classifyImageUrls(items) {
  const out = [];
  const todo = [];
  for (const it of items) {
    const hit = scoreCache.get(it.url);
    if (hit) out.push({ id: it.id, ...hit });
    else todo.push(it);
  }
  if (todo.length) {
    await ensureOffscreen();
    const res = await chrome.runtime.sendMessage({ target: "offscreen", type: "nsfw:urls", items: todo });
    if (!res?.ok) throw new Error(res?.error || "image classification failed");
    const byId = new Map(todo.map((t) => [t.id, t.url]));
    for (const r of res.results) {
      const { id, ...v } = r;
      if (scoreCache.size >= CACHE_MAX) scoreCache.delete(scoreCache.keys().next().value);
      if (!v.error) scoreCache.set(byId.get(id), v);
      out.push(r);
    }
  }
  return out;
}

/** Start loading the OCR engine / image classifier before they are first needed. */
export async function warmUp({ text, images }) {
  if (!text && !images) return;
  await ensureOffscreen();
  await chrome.runtime.sendMessage({ target: "offscreen", type: "warmup", text, images });
}
