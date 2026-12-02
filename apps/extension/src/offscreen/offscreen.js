/* Offscreen document: local image analysis. Nothing is persisted or uploaded.
 *
 *  - Images by URL (main path): fetched with the extension's host permission,
 *    so they can be analysed before they are on screen. Returns 18+ scores and
 *    OCR lines with word boxes as fractions of the image.
 *  - Screenshot regions (fallback for canvases and images that cannot be
 *    fetched): crops each region, same outputs.
 *  - OCR: tesseract.js (eng + hin), two workers in parallel.
 *  - 18+: NSFWJS (MobileNetV2 on TensorFlow.js) in its own worker thread. */

const OCR_WORKERS = 2;
let schedulerPromise = null;

function getScheduler() {
  if (!globalThis.Tesseract) return Promise.reject(new Error("OCR engine not bundled (run the extension build with tesseract.js installed)."));
  schedulerPromise ??= (async () => {
    const scheduler = Tesseract.createScheduler();
    const make = () =>
      Tesseract.createWorker(["eng", "hin"], 1, {
        workerPath: chrome.runtime.getURL("vendor/tesseract/worker.min.js"),
        corePath: chrome.runtime.getURL("vendor/tesseract/"),
        langPath: chrome.runtime.getURL("vendor/tesseract/lang"),
        gzip: true,
        workerBlobURL: false,
        cacheMethod: "none",
      });
    scheduler.addWorker(await make()); // one is enough to start
    (async () => {
      for (let i = 1; i < OCR_WORKERS; i++) scheduler.addWorker(await make());
    })().catch(() => {});
    return scheduler;
  })().catch((e) => {
    schedulerPromise = null;
    throw e;
  });
  return schedulerPromise;
}

/** OCR a drawable source; returns lines with word boxes as fractions of it. */
async function readText(src, w, h) {
  // Small text reads unreliably and huge images are slow: aim for 600..2000px wide.
  const k = w < 600 ? Math.min(2, 1200 / w) : w > 2000 ? 2000 / w : 1;
  const cw = Math.max(1, Math.round(w * k));
  const ch = Math.max(1, Math.round(h * k));
  const canvas = new OffscreenCanvas(cw, ch);
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#fff"; // transparent images would read as black on black
  g.fillRect(0, 0, cw, ch);
  g.drawImage(src, 0, 0, cw, ch);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  const scheduler = await getScheduler();
  const { data } = await scheduler.addJob("recognize", blob, {}, { blocks: true, text: false });
  return linesOf(data).map((words) => ({
    text: words.map((x) => x.text).join(" "),
    words: words.map((x) => ({ text: x.text, x0: x.bbox.x0 / cw, y0: x.bbox.y0 / ch, x1: x.bbox.x1 / cw, y1: x.bbox.y1 / ch })),
  }));
}

async function crop(bitmap, region, scale) {
  const sx = Math.max(0, Math.round(region.x * scale));
  const sy = Math.max(0, Math.round(region.y * scale));
  const sw = Math.min(bitmap.width - sx, Math.round(region.w * scale));
  const sh = Math.min(bitmap.height - sy, Math.round(region.h * scale));
  if (sw < 8 || sh < 8) return null;
  const canvas = new OffscreenCanvas(sw, sh);
  canvas.getContext("2d").drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  return { canvas, sw, sh };
}

function linesOf(data) {
  const out = [];
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const words = (line.words ?? []).filter((w) => w.text?.trim() && (w.confidence ?? 100) >= 45);
        if (words.length) out.push(words);
      }
    }
  }
  return out;
}

async function run({ dataUrl, regions, viewport }) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  // Screenshot pixels per CSS pixel (covers devicePixelRatio and browser zoom).
  const scale = bitmap.width / viewport.w;
  const results = await Promise.all(
    regions.map(async (region) => {
      const c = await crop(bitmap, region, scale);
      if (!c) return null;
      const [lines, nsfw] = await Promise.all([
        region.text === false ? [] : readText(c.canvas, c.sw, c.sh).catch(() => []),
        region.nsfw ? scoreSource(c.canvas, c.sw, c.sh).catch(() => null) : null,
      ]);
      return { id: region.id, lines, nsfw };
    }),
  );
  bitmap.close();
  return results.filter(Boolean);
}

// ---------------------------------------------------------------------------
// 18+ image classification
// ---------------------------------------------------------------------------
// The classifier runs in its own worker (see nsfw-worker.js), so it never blocks OCR.
let nsfwWorker = null;
let nsfwSeq = 0;
const nsfwPending = new Map();

function classifier() {
  if (!nsfwWorker) {
    nsfwWorker = new Worker(chrome.runtime.getURL("offscreen/nsfw-worker.js"));
    nsfwWorker.onmessage = ({ data }) => {
      const p = nsfwPending.get(data.id);
      if (!p) return;
      nsfwPending.delete(data.id);
      data.ok ? p.resolve(data) : p.reject(new Error(data.error));
    };
  }
  return nsfwWorker;
}

function ask(msg, transfer = []) {
  const id = ++nsfwSeq;
  return new Promise((resolve, reject) => {
    nsfwPending.set(id, { resolve, reject });
    classifier().postMessage({ ...msg, id }, transfer);
  });
}

const getModel = () => ask({ type: "load" });

const SIZE = 224;

/** Scores {porn, hentai, sexy, drawing, neutral} for an ImageBitmap / canvas source. */
async function scoreSource(src, w, h) {
  if (w < 32 || h < 32) return null;
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const g = canvas.getContext("2d");
  // Letterbox onto a neutral background so tall/wide images are not distorted.
  const k = Math.min(SIZE / w, SIZE / h);
  g.fillStyle = "#808080";
  g.fillRect(0, 0, SIZE, SIZE);
  g.drawImage(src, (SIZE - w * k) / 2, (SIZE - h * k) / 2, w * k, h * k);
  const img = g.getImageData(0, 0, SIZE, SIZE);
  return (await ask({ type: "classify", image: img }, [img.data.buffer])).scores;
}

/** items: [{id, url, ocr, nsfw}] -> [{id, w, h, scores, lines} | {id, error}] */
async function analyzeUrls(items) {
  return Promise.all(
    items.map(async ({ id, url, ocr, nsfw }) => {
      try {
        const res = await fetch(url, { credentials: "omit", cache: "force-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const type = res.headers.get("content-type") || "";
        if (type && !type.startsWith("image/")) throw new Error("not an image");
        const bitmap = await createImageBitmap(await res.blob());
        const { width: w, height: h } = bitmap;
        const [scores, lines] = await Promise.all([nsfw ? scoreSource(bitmap, w, h) : null, ocr ? readText(bitmap, w, h) : []]);
        bitmap.close();
        return { id, w, h, scores, lines };
      } catch (e) {
        return { id, error: String(e?.message ?? e) };
      }
    }),
  );
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return false;
  if (msg.type === "warmup") {
    // Load the OCR engine and the image classifier ahead of the first pass.
    // OCR engine first (fast); the classifier after it, so it never delays the first OCR pass.
    (async () => {
      if (msg.text) await getScheduler().catch(() => {});
      if (msg.images) await getModel().catch(() => {});
    })().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "images:analyze") {
    analyzeUrls(msg.items)
      .then((results) => sendResponse({ ok: true, results }))
      .catch((e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
    return true;
  }
  if (msg.type !== "ocr:run") return false;
  run(msg)
    .then((regions) => sendResponse({ ok: true, regions }))
    .catch((e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
  return true;
});
