// OCR fallback orchestration (service worker side).
//
// 1. capture the visible tab (needs the optional <all_urls> permission,
//    granted by the user from the popup)
// 2. hand the screenshot + the requested regions to the offscreen document,
//    which crops each region and runs tesseract.js locally (eng + hin)
// 3. return recognised lines with word boxes as fractions of each region
//
// The screenshot never leaves the browser and is dropped right after.

const OFFSCREEN_URL = "offscreen/offscreen.html";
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
      justification: "Run local OCR (tesseract.js) on image regions the user chose to protect.",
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
  let dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: "offscreen", type: "ocr:run", dataUrl, regions, viewport });
  dataUrl = null; // discard the screenshot
  if (!res?.ok) throw new Error(res?.error || "OCR failed");
  return res.regions;
}
