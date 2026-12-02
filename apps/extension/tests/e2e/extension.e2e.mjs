// End-to-end test: the built extension in real Chrome against the real API
// (with a test-only keyword engine; see apps/api/tests/e2e_server.py).
//
//   npm run build --workspace apps/extension
//   node apps/extension/tests/e2e/extension.e2e.mjs [--shots <dir>]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const here = dirname(fileURLToPath(import.meta.url));
const extRoot = resolve(here, "../..");
const repo = resolve(extRoot, "../..");
const API = "http://127.0.0.1:8081";
const PAGE_PORT = 8099;
const shotsDir = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = async (name, fn) => {
  try {
    await fn();
    results.push(["PASS", name]);
  } catch (e) {
    results.push(["FAIL", name, e.message.split("\n").slice(0, 14).join(" ")]);
  }
};

// 1) test build (the manifest already grants all sites; kept as a copy so tests never touch dist)
const e2eDist = join(extRoot, "dist-e2e");
rmSync(e2eDist, { recursive: true, force: true });
cpSync(join(extRoot, "dist"), e2eDist, { recursive: true });
const manifest = JSON.parse(readFileSync(join(e2eDist, "manifest.json"), "utf8"));
manifest.host_permissions = [...manifest.host_permissions, "<all_urls>"];
writeFileSync(join(e2eDist, "manifest.json"), JSON.stringify(manifest, null, 2));
// Test-only: treat one harmless fixture image as 18+ so the blur/reveal path is exercised
// without putting explicit material in the repository. The shipping build is untouched.
const imagesJs = join(e2eDist, "content/images.js");
const patched = readFileSync(imagesJs, "utf8").replace("if (cdd.isExplicit(scores)) {", 'if (cdd.isExplicit(scores) || el.alt === "cdd-e2e-explicit") {');
if (!patched.includes("cdd-e2e-explicit")) throw new Error("e2e: could not patch images.js");
writeFileSync(imagesJs, patched);

// 2) API (test engine) + test page
const py = join(repo, "apps/api/.venv/Scripts/python.exe");
const apiProc = spawn(py, ["tests/e2e_server.py", "--port", "8081"], { cwd: join(repo, "apps/api"), stdio: "inherit" });
const page = readFileSync(join(here, "fixture.html"), "utf8");
const server = http.createServer((_, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page)).listen(PAGE_PORT);

async function waitFor(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error(`timeout waiting for ${url}`);
}

const j = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
let browser;
try {
  await waitFor(`${API}/api/v1/health`);
  const email = `e2e${Date.now()}@example.com`;
  const password = "correct-horse-battery";
  assert.equal((await fetch(`${API}/api/v1/auth/register`, j({ email, password }))).status, 201);
  const { access_token } = await (await fetch(`${API}/api/v1/auth/login`, j({ email, password, client: "extension" }))).json();
  const auth = { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" };
  await fetch(`${API}/api/v1/settings`, { method: "PATCH", headers: auth, body: JSON.stringify({ ocr_enabled: true, guardian_voice_enabled: false }) });

  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    pipe: true,
    enableExtensions: true,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1280,900"],
  });
  const extId = await browser.installExtension(e2eDist);
  const swTarget = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().includes(extId));
  const sw = await swTarget.worker();
  if (process.env.CDD_E2E_DEBUG) {
    sw.on("console", (m) => console.log(`[sw] ${m.type()}: ${m.text()}`));
    browser.on("targetcreated", async (t) => {
      if (!t.url().endsWith("offscreen.html")) return;
      const p = (await t.page()) ?? (await t.asPage?.());
      p?.on("console", (m) => console.log(`[offscreen] ${m.type()}: ${m.text()}`));
      p?.on("pageerror", (e) => console.log(`[offscreen] pageerror: ${e.message}`));
    });
  }
  await sw.evaluate((api) => chrome.storage.local.set({ apiBase: api }), API);

  // 3) sign in through the real popup
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
  await popup.waitForSelector("#login:not([hidden])");
  await popup.type("input[name=email]", email);
  await popup.type("input[name=password]", password);
  await popup.click("#login-btn");
  await popup.waitForSelector("#app:not([hidden])", { timeout: 15000 });
  await check("popup sign-in shows the signed-in view", async () => {
    assert.match(await popup.$eval("#who", (n) => n.textContent), /Signed in as/);
  });
  if (shotsDir) await popup.screenshot({ path: join(shotsDir, "ext_popup.png") });
  await popup.close();

  // 4) protected page
  const tab = await browser.newPage();
  await tab.setViewport({ width: 1280, height: 900 });
  if (process.env.CDD_E2E_DEBUG) tab.on("console", (m) => /CDD/.test(m.text()) && console.log(`[page] ${m.text()}`));
  await tab.goto(`http://127.0.0.1:${PAGE_PORT}/`, { waitUntil: "load" });

  await check("guardian screen covers the page while it is being checked", async () => {
    await tab.waitForFunction(() => document.querySelector("[data-cdd-guardian]"), { timeout: 8000 });
    const r = await tab.$eval("[data-cdd-guardian]", (n) => {
      const b = n.getBoundingClientRect();
      return { full: b.width >= innerWidth && b.height >= innerHeight, pe: getComputedStyle(n).pointerEvents };
    });
    assert.deepEqual(r, { full: true, pe: "auto" }); // opaque and not clickable-through until checked
  });
  await check("guardian removes itself once everything on screen is checked", async () => {
    const t0 = Date.now();
    await tab.waitForFunction(() => !document.querySelector("[data-cdd-guardian]"), { timeout: 20000 });
    console.log(`    (guardian up for another ${Date.now() - t0} ms after the page loaded)`);
    // by then the visible abuse is already concealed
    assert.equal(await tab.$eval("#oag .cdd-oag", (n) => n.textContent), "chutiya");
  });
  await check("nothing on screen is left waiting (no covers once checked)", async () => {
    await tab
      .waitForFunction(() => ![...document.querySelectorAll(".cdd-pending")].some((n) => n.style.display !== "none"), { timeout: 30000 })
      .catch(() => {});
    const covers = await tab.$$eval(".cdd-pending", (ns) =>
      ns
        .filter((n) => n.style.display !== "none")
        .map((n) => {
          const r = n.getBoundingClientRect();
          const under = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).find((e) => !e.closest("[data-cdd-ui]"));
          return `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} over <${under?.tagName.toLowerCase()} id=${under?.id}> "${(under?.textContent || "").trim().slice(0, 40)}"`;
        }),
    );
    assert.deepEqual(covers, []);
  });
  if (shotsDir) await tab.screenshot({ path: join(shotsDir, "ext_guardian.png") });

  await check("OAG: only the abusive word is wrapped (Roman script)", async () => {
    await tab.waitForSelector("#oag .cdd-oag", { timeout: 15000 });
    const wraps = await tab.$$eval("#oag .cdd-oag", (ns) => ns.map((n) => n.textContent));
    assert.deepEqual(wraps, ["chutiya"]);
  });
  await check("OAG: Devanagari + emoji offsets land on the exact word", async () => {
    await tab.waitForSelector("#deva .cdd-oag", { timeout: 10000 });
    assert.deepEqual(await tab.$$eval("#deva .cdd-oag", (ns) => ns.map((n) => n.textContent)), ["chutiya"]);
  });
  await check("CAG: translucent treatment on the ambiguous phrase", async () => {
    await tab.waitForSelector("#cag .cdd-cag", { timeout: 10000 });
    assert.equal(await tab.$eval("#cag .cdd-cag", (n) => n.textContent), "nobel prize de do");
  });
  await check("text hidden at first, revealed later without DOM changes, is still protected", async () => {
    await tab.waitForSelector("#late .cdd-oag", { timeout: 15000 });
    assert.equal(await tab.$eval("#late .cdd-oag", (n) => n.textContent), "chutiya");
  });
  await check("text inside a web component's shadow root is concealed and styled", async () => {
    await tab.waitForFunction(() => document.querySelector("#sidebar")?.shadowRoot?.querySelector(".cdd-oag"), { timeout: 20000 });
    await tab.waitForFunction(() => document.querySelector("#sidebar").shadowRoot.querySelector(".cdd-oag").dataset.cddSettled === "true", { timeout: 3000 });
    const r = await tab.evaluate(() => {
      const w = document.querySelector("#sidebar").shadowRoot.querySelector(".cdd-oag");
      return { text: w.textContent, color: getComputedStyle(w).color, chip: !!w.nextElementSibling?.classList.contains("cdd-chip") };
    });
    assert.equal(r.text, "chutiya");
    assert.equal(r.color, "rgba(0, 0, 0, 0)"); // the blackout styles reached the shadow root
    assert.ok(r.chip, "reveal chip next to the concealed word");
  });
  await check("swear word in harmless text is hidden (Hide all swear words, default on)", async () => {
    await tab.waitForSelector("#swear .cdd-oag", { timeout: 15000 });
    assert.deepEqual(await tab.$$eval("#swear [data-cdd-wrap]", (ns) => ns.map((n) => [n.textContent, n.dataset.cddWrap])), [["fucking", "NAG"]]);
  });
  await check("fast scroll far down: no unchecked abusive word is ever visible", async () => {
    await tab.evaluate(() => document.getElementById("long").scrollIntoView({ block: "start" }));
    const leaks = [];
    for (let t = 0; t < 4000; t += 40) {
      // Sample inside requestAnimationFrame: after scroll handlers, right before paint.
      const found = await tab.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => {
        const covers = [...document.querySelectorAll(".cdd-pending")]
          .filter((n) => n.style.display !== "none")
          .map((n) => n.getBoundingClientRect());
        const out = [];
        for (const p of document.querySelectorAll("#long p")) {
          const pr = p.getBoundingClientRect();
          if (pr.bottom < 0 || pr.top > innerHeight) continue;
          for (const node of p.childNodes) {
            if (node.nodeType !== 3) continue; // wrapped words are already concealed
            const i = node.data.indexOf("chutiya");
            if (i < 0) continue;
            const range = document.createRange();
            range.setStart(node, i);
            range.setEnd(node, i + 7);
            const w = range.getBoundingClientRect();
            const covered = covers.some((c) => c.left <= w.left + 1 && c.right >= w.right - 1 && c.top <= w.top + 1 && c.bottom >= w.bottom - 1);
            if (!covered) out.push(p.textContent.slice(0, 20));
          }
        }
        resolve(out);
      })));
      leaks.push(...found);
      await sleep(40);
    }
    assert.deepEqual([...new Set(leaks)], []);
    // and once checked, the words are concealed and the covers are gone
    await tab.waitForFunction(() => [...document.querySelectorAll("#long p")].filter((p) => { const r = p.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && p.textContent.includes("chutiya"); }).every((p) => p.querySelector(".cdd-oag")), { timeout: 15000 });
    await tab.evaluate(() => scrollTo(0, 0));
    await sleep(300);
  });
  await check("NAG: untouched", async () => {
    assert.equal(await tab.$$eval("#nag [data-cdd-wrap], #nag .cdd-chip", (ns) => ns.length), 0);
  });
  await check("glitch settles into stable blackout", async () => {
    await tab.waitForFunction(() => document.querySelector("#oag .cdd-oag")?.dataset.cddSettled === "true", { timeout: 3000 });
    assert.equal(await tab.$eval("#oag .cdd-oag", (n) => getComputedStyle(n).color), "rgba(0, 0, 0, 0)");
  });
  await check("text is preserved in place (layout kept, reversible)", async () => {
    const t = await tab.$eval("#oag", (n) => [...n.childNodes].filter((c) => !c.classList?.contains("cdd-chip")).map((c) => c.textContent).join(""));
    assert.equal(t, "Abe chup kar, tu ekdum chutiya hai aur tera dost bhi.");
  });
  await check("private fields are never read: password, inputs, contenteditable", async () => {
    assert.equal(await tab.$eval("#pw", (n) => n.value), "chutiya123");
    assert.equal(await tab.$$eval("#ce [data-cdd-wrap]", (ns) => ns.length), 0);
  });
  await check("dynamic content is picked up (MutationObserver)", async () => {
    await tab.waitForSelector("#dyn .cdd-oag", { timeout: 12000 });
    assert.equal(await tab.$eval("#dyn .cdd-oag", (n) => n.textContent), "madarchod");
  });
  await check("reveal control toggles OAG visibility", async () => {
    await tab.click("#oag .cdd-chip");
    assert.equal(await tab.$eval("#oag .cdd-oag", (n) => n.dataset.cddRevealed), "true");
    await tab.click("#oag .cdd-chip");
    assert.equal(await tab.$eval("#oag .cdd-oag", (n) => n.dataset.cddRevealed ?? null), null);
  });
  if (shotsDir) await tab.screenshot({ path: join(shotsDir, "ext_page.png") });

  await check("OCR fallback masks the abusive word inside the image", async () => {
    await tab.waitForFunction(
      () => {
        const img = document.querySelector("#meme").getBoundingClientRect();
        return [...document.querySelectorAll("div.cdd-oag[data-cdd-ui]")].some((o) => {
          const r = o.getBoundingClientRect();
          return r.width > 4 && r.left >= img.left - 2 && r.right <= img.right + 2 && r.top >= img.top - 2 && r.bottom <= img.bottom + 2;
        });
      },
      { timeout: 60000 },
    );
  });
  await check("casual swear word inside an image is blacked out (Hide all swear words)", async () => {
    await tab.waitForFunction(
      () => {
        const img = document.querySelector("#meme2").getBoundingClientRect();
        return [...document.querySelectorAll("div.cdd-oag[data-cdd-ui]")].some((o) => {
          const r = o.getBoundingClientRect();
          return r.width > 4 && r.left >= img.left - 2 && r.right <= img.right + 2 && r.top >= img.top - 2 && r.bottom <= img.bottom + 2;
        });
      },
      { timeout: 60000 },
    );
  });
  await check("images are rated by the local 18+ classifier (harmless image stays visible)", async () => {
    await tab.waitForFunction(() => document.querySelector("#meme")?.getAttribute("data-cdd-img") === "safe", { timeout: 60000 });
    assert.equal(await tab.$eval("#meme", (n) => getComputedStyle(n).filter), "none");
  });
  await check("18+ image is blurred in place, and the first click reveals it without following the link", async () => {
    await tab.waitForFunction(() => document.querySelector("#adult")?.getAttribute("data-cdd-img") === "explicit", { timeout: 60000 });
    const before = await tab.$eval("#adult", (n) => ({ filter: getComputedStyle(n).filter, w: n.getBoundingClientRect().width }));
    assert.match(before.filter, /blur\(28px\)/);
    assert.equal(before.w, 300); // layout unchanged
    const url = tab.url();
    await tab.$eval("#adult", (n) => n.scrollIntoView({ block: "center" }));
    await tab.click("#adult");
    await sleep(300);
    assert.equal(tab.url(), url, "the click must not navigate");
    assert.equal(await tab.$eval("#adult", (n) => [n.getAttribute("data-cdd-img"), getComputedStyle(n).filter].join("|")), "revealed|none");
  });
  await check("OCR overlay is an opaque redaction once settled", async () => {
    await sleep(700);
    const st = await tab.$eval("div.cdd-oag[data-cdd-ui]", (o) => {
      const cs = getComputedStyle(o);
      return { bg: cs.backgroundColor, opacity: cs.opacity, settled: o.dataset.cddSettled ?? null, mode: o.dataset.cddMode, anim: cs.animationName };
    });
    assert.deepEqual(st, { bg: "rgb(5, 7, 12)", opacity: "1", settled: "true", mode: "glitch", anim: "none" });
  });
  await check("OCR overlay follows the image on scroll (no stale coordinates)", async () => {
    const before = await tab.$eval("div.cdd-oag[data-cdd-ui]", (o) => o.getBoundingClientRect().top - document.querySelector("#meme").getBoundingClientRect().top);
    await tab.evaluate(() => window.scrollBy(0, 120));
    await sleep(300);
    const after = await tab.$eval("div.cdd-oag[data-cdd-ui]", (o) => o.getBoundingClientRect().top - document.querySelector("#meme").getBoundingClientRect().top);
    assert.ok(Math.abs(before - after) < 1.5, `offset drifted ${before} -> ${after}`);
  });
  if (shotsDir) await tab.screenshot({ path: join(shotsDir, "ext_ocr.png") });

  // ---- showcase + protection off/on (through the real popup and messages) ----
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: "http://127.0.0.1:8099/*" }))[0]?.id);
  const pageState = () =>
    tab.evaluate(() => {
      const sidebar = document.querySelector("#sidebar")?.shadowRoot;
      return {
        wraps: document.querySelectorAll("[data-cdd-wrap]").length + (sidebar?.querySelectorAll("[data-cdd-wrap]").length ?? 0),
        revealed: [...document.querySelectorAll("span[data-cdd-wrap].cdd-oag")].filter((w) => w.dataset.cddRevealed === "true").length,
        concealed: [...document.querySelectorAll("span[data-cdd-wrap].cdd-oag")].filter((w) => w.dataset.cddRevealed !== "true").length,
        imgCovers: [...document.querySelectorAll("div.cdd-oag[data-cdd-ui]")].filter((n) => n.style.visibility !== "hidden").length,
        pending: [...document.querySelectorAll(".cdd-pending")].filter((n) => n.style.display !== "none").length,
        adultFilter: getComputedStyle(document.querySelector("#adult")).filter,
        oagText: document.querySelector("#oag").textContent.replace(/CDD/g, ""),
        chips: document.querySelectorAll(".cdd-chip").length,
        veil: document.documentElement.hasAttribute("data-cdd-veil"),
        guardian: !!document.querySelector("[data-cdd-guardian]"),
      };
    });

  await check("showcase reveals every concealed word and image (protection stays on)", async () => {
    await tab.evaluate(() => {
      document.querySelector("#adult").scrollIntoView({ block: "center" });
    });
    // re-blur #adult (an earlier check revealed it by clicking)
    const r = await sw.evaluate((id) => chrome.tabs.sendMessage(id, { type: "showcase:set", on: true }), tabId);
    assert.equal(r.on, true);
    await sleep(200);
    const st = await pageState();
    assert.equal(st.concealed, 0, "no word still concealed");
    assert.ok(st.revealed >= 3, `revealed=${st.revealed}`);
    assert.equal(st.imgCovers, 0, "covers over words in images hidden");
    assert.equal(st.adultFilter, "none");
  });
  await check("showcase off conceals them again", async () => {
    await sw.evaluate((id) => chrome.tabs.sendMessage(id, { type: "showcase:set", on: false }), tabId);
    await sleep(200);
    const st = await pageState();
    assert.ok(st.concealed >= 3, `concealed=${st.concealed}`);
    assert.ok(st.imgCovers >= 2, `imgCovers=${st.imgCovers}`);
  });

  const setProtection = async (on) => {
    const pop = await browser.newPage();
    await pop.goto(`chrome-extension://${extId}/popup/popup.html`);
    await pop.waitForSelector("#app:not([hidden])", { timeout: 15000 });
    const cur = await pop.$eval("#t-protection", (n) => n.checked);
    if (cur !== on) await pop.click("#t-protection");
    await sleep(400);
    await pop.close();
    await tab.bringToFront();
  };
  const original = "Abe chup kar, tu ekdum chutiya hai aur tera dost bhi.";

  await check("protection off: the page is back to normal at once (no covers, no black boxes, no blur)", async () => {
    await setProtection(false);
    await tab.waitForFunction(() => !document.querySelector("[data-cdd-wrap]"), { timeout: 5000 });
    const st = await pageState();
    assert.deepEqual(
      { wraps: st.wraps, imgCovers: st.imgCovers, pending: st.pending, chips: st.chips, adult: st.adultFilter, veil: st.veil, guardian: st.guardian, text: st.oagText },
      { wraps: 0, imgCovers: 0, pending: 0, chips: 0, adult: "none", veil: false, guardian: false, text: original },
    );
  });
  await check("still normal a few seconds later (late results are not applied)", async () => {
    await tab.evaluate(() => scrollBy(0, 400));
    await sleep(3000);
    const st = await pageState();
    assert.deepEqual({ wraps: st.wraps, imgCovers: st.imgCovers, pending: st.pending }, { wraps: 0, imgCovers: 0, pending: 0 });
    await tab.evaluate(() => scrollTo(0, 0));
  });
  await check("protection on again: the page is protected again without a reload", async () => {
    await setProtection(true);
    await tab.waitForSelector("#oag .cdd-oag", { timeout: 20000 });
    assert.equal(await tab.$eval("#oag .cdd-oag", (n) => n.textContent), "chutiya");
    await tab.waitForFunction(() => document.querySelector("#sidebar")?.shadowRoot?.querySelector(".cdd-oag"), { timeout: 20000 });
  });

  await sleep(6000); // let the 5s counter report flush
  await check("server recorded the session with real counts (no page text)", async () => {
    const hist = await (await fetch(`${API}/api/v1/history`, { headers: auth })).json();
    const s = hist.items.find((x) => x.website === "127.0.0.1");
    assert.ok(s, "session missing");
    assert.ok(s.counts.oag >= 3, `oag=${s.counts.oag}`);
    assert.ok(s.counts.cag >= 1, `cag=${s.counts.cag}`);
    assert.ok(s.oag_concealed >= 3, `concealed=${s.oag_concealed}`);
    assert.equal(s.ocr_used, true);
  });
} finally {
  await browser?.close();
  server.close();
  apiProc.kill();
  rmSync(e2eDist, { recursive: true, force: true });
}

for (const [status, name, why] of results) console.log(`${status === "PASS" ? "✔" : "✖"} ${name}${why ? `  -> ${why}` : ""}`);
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
