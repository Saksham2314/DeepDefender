/* Offscreen document: local image analysis. Nothing is persisted or uploaded.
 *
 *  - OCR with tesseract.js (eng + hin): receives a screenshot and
 *    viewport-relative regions, crops each region, recognises it, and returns
 *    lines with word boxes as fractions of the region.
 *  - 18+ classification with NSFWJS (MobileNetV2 on TensorFlow.js): rates
 *    images fetched by URL, and the same screenshot crops used for OCR. */

let workerPromise = null;

function getWorker() {
  if (!globalThis.Tesseract) return Promise.reject(new Error("OCR engine not bundled (run the extension build with tesseract.js installed)."));
  workerPromise ??= Tesseract.createWorker(["eng", "hin"], 1, {
    workerPath: chrome.runtime.getURL("vendor/tesseract/worker.min.js"),
    corePath: chrome.runtime.getURL("vendor/tesseract/"),
    langPath: chrome.runtime.getURL("vendor/tesseract/lang"),
    gzip: true,
    workerBlobURL: false,
    cacheMethod: "none",
  });
  return workerPromise;
}

async function crop(bitmap, region, scale) {
  const sx = Math.max(0, Math.round(region.x * scale));
  const sy = Math.max(0, Math.round(region.y * scale));
  const sw = Math.min(bitmap.width - sx, Math.round(region.w * scale));
  const sh = Math.min(bitmap.height - sy, Math.round(region.h * scale));
  if (sw < 8 || sh < 8) return null;
  // Small on-screen text reads unreliably: upscale small crops (up to 2x, at most
  // 2000px wide). Word boxes are returned as fractions, so scaling is invisible to callers.
  const up = Math.max(1, Math.min(2, 2000 / sw));
  const cw = Math.round(sw * up);
  const ch = Math.round(sh * up);
  const canvas = new OffscreenCanvas(cw, ch);
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, sx, sy, sw, sh, 0, 0, cw, ch);
  return { blob: await canvas.convertToBlob({ type: "image/png" }), sw: cw, sh: ch };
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

async function run(msg) {
  const toRate = []; // crops to rate for 18+ once the text pass is done
  const results = await runOcr(msg, toRate);
  for (const { result, blob } of toRate) {
    try {
      const bm = await createImageBitmap(blob);
      result.nsfw = await scoreSource(bm, bm.width, bm.height);
      bm.close();
    } catch {
      result.nsfw = null;
    }
  }
  return results;
}

async function runOcr({ dataUrl, regions, viewport }, toRate) {
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  // Screenshot pixels per CSS pixel (covers devicePixelRatio and browser zoom).
  const scale = bitmap.width / viewport.w;
  const worker = regions.some((r) => r.text !== false) ? await getWorker() : null;
  const results = [];
  for (const region of regions) {
    const c = await crop(bitmap, region, scale);
    if (!c) continue;
    if (region.text === false) {
      const result = { id: region.id, lines: [], nsfw: null };
      if (region.nsfw) toRate.push({ result, blob: c.blob });
      results.push(result);
      continue;
    }
    const { data } = await worker.recognize(c.blob, {}, { blocks: true, text: false });
    const lines = linesOf(data).map((words) => ({
      text: words.map((w) => w.text).join(" "),
      words: words.map((w) => ({
        text: w.text,
        // fractions of the region, so overlays follow the element on scroll/resize
        x0: w.bbox.x0 / c.sw,
        y0: w.bbox.y0 / c.sh,
        x1: w.bbox.x1 / c.sw,
        y1: w.bbox.y1 / c.sh,
      })),
    }));
    const result = { id: region.id, lines, nsfw: null };
    if (region.nsfw) toRate.push({ result, blob: c.blob });
    results.push(result);
  }
  bitmap.close();
  return results;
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

async function classifyUrls(items) {
  const results = [];
  for (const { id, url } of items) {
    try {
      const res = await fetch(url, { credentials: "omit", cache: "force-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = res.headers.get("content-type") || "";
      if (type && !type.startsWith("image/")) throw new Error("not an image");
      const bitmap = await createImageBitmap(await res.blob());
      const scores = await scoreSource(bitmap, bitmap.width, bitmap.height);
      bitmap.close();
      results.push({ id, scores });
    } catch (e) {
      results.push({ id, error: String(e?.message ?? e) });
    }
  }
  return results;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return false;
  if (msg.type === "warmup") {
    // Load the OCR engine and the image classifier ahead of the first pass.
    // OCR engine first (fast); the classifier after it, so it never delays the first OCR pass.
    (async () => {
      if (msg.text) await getWorker().catch(() => {});
      if (msg.images) await getModel().catch(() => {});
    })().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "nsfw:urls") {
    classifyUrls(msg.items)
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
