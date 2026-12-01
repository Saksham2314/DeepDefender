/* Offscreen document: local OCR with tesseract.js (eng + hin).
 * Receives a screenshot and viewport-relative regions, crops each region,
 * recognises it, and returns lines with word boxes as fractions of the
 * region. Nothing is persisted or uploaded. */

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
  const canvas = new OffscreenCanvas(sw, sh);
  canvas.getContext("2d").drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  return { blob: await canvas.convertToBlob({ type: "image/png" }), sw, sh };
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
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  // Screenshot pixels per CSS pixel (covers devicePixelRatio and browser zoom).
  const scale = bitmap.width / viewport.w;
  const worker = await getWorker();
  const results = [];
  for (const region of regions) {
    const c = await crop(bitmap, region, scale);
    if (!c) continue;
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
    results.push({ id: region.id, lines });
  }
  bitmap.close();
  return results;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "offscreen" || msg.type !== "ocr:run") return false;
  run(msg)
    .then((regions) => sendResponse({ ok: true, regions }))
    .catch((e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
  return true;
});
