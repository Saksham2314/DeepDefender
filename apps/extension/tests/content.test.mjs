// Unit tests for the pure parts of the content scripts (run: npm test).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const src = (f) => readFileSync(new URL(`../src/content/${f}`, import.meta.url), "utf8");

function load(...files) {
  const ctx = { console, setTimeout, queueMicrotask, chrome: {} };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(src(f), ctx, { filename: f });
  return ctx.__cdd;
}

const cdd = load("shared.js", "ocr.js");

test("code-point offsets convert to UTF-16 across emoji and Devanagari", () => {
  const text = "वाह 👏 इसे नोबेल प्राइज़ दे दो";
  const cpStart = [...text].indexOf("न");
  const cpEnd = cpStart + [..."नोबेल"].length;
  const a = cdd.cpToUtf16(text, cpStart);
  const b = cdd.cpToUtf16(text, cpEnd);
  assert.equal(text.slice(a, b), "नोबेल");
  // the emoji is 1 code point but 2 UTF-16 units
  assert.equal(cdd.cpToUtf16("👏x", 1), 2);
});

test("meaningful text filter", () => {
  assert.equal(cdd.isMeaningful("ok"), false);
  assert.equal(cdd.isMeaningful("12345 !!"), false);
  assert.equal(cdd.isMeaningful("tu chup kar"), true);
  assert.equal(cdd.isMeaningful("नमस्ते भाई"), true);
});

test("chunking keeps exact offsets and prefers whitespace boundaries", () => {
  const text = Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ");
  const chunks = cdd.chunk(text, 500);
  assert.ok(chunks.length > 1);
  for (const c of chunks) {
    assert.ok(c.text.length <= 500);
    assert.equal(text.slice(c.start, c.start + c.text.length), c.text);
  }
  assert.equal(chunks.map((c) => c.text).join(""), text);
});

test("OCR span maps onto the union of the covered word boxes", () => {
  const line = {
    text: "tu ekdum chutiya hai",
    words: [
      { text: "tu", x0: 0.0, y0: 0.1, x1: 0.1, y1: 0.3 },
      { text: "ekdum", x0: 0.12, y0: 0.1, x1: 0.35, y1: 0.3 },
      { text: "chutiya", x0: 0.37, y0: 0.08, x1: 0.7, y1: 0.32 },
      { text: "hai", x0: 0.72, y0: 0.1, x1: 0.85, y1: 0.3 },
    ],
  };
  const start = line.text.indexOf("chutiya");
  const box = cdd.ocr.boxForSpan(line, { start, end: start + 7 });
  assert.deepEqual({ ...box }, { text: "chutiya", x0: 0.37, y0: 0.08, x1: 0.7, y1: 0.32 });
  const two = cdd.ocr.boxForSpan(line, { start: line.text.indexOf("ekdum"), end: start + 7 });
  assert.equal(two.x0, 0.12);
  assert.equal(two.x1, 0.7);
  assert.equal(cdd.ocr.boxForSpan(line, { start: 100, end: 105 }), null);
});

test("18+ image decision from local classifier scores", () => {
  assert.equal(cdd.isExplicit(null), false);
  assert.equal(cdd.isExplicit({ neutral: 0.9, drawing: 0.08, porn: 0.01, hentai: 0.01, sexy: 0 }), false);
  assert.equal(cdd.isExplicit({ porn: 0.3, hentai: 0.25, neutral: 0.45 }), true); // combined explicit mass
  assert.equal(cdd.isExplicit({ sexy: 0.6, neutral: 0.4 }), false); // e.g. swimwear: not confident enough
  assert.equal(cdd.isExplicit({ sexy: 0.8, neutral: 0.2 }), true);
});

test("chunks with no real text are dropped before sending", () => {
  const text = "word ".repeat(300) + " ".repeat(700);
  const chunks = cdd.chunk(text, 1200).filter((c) => cdd.isMeaningful(c.text));
  assert.ok(chunks.length >= 1);
  assert.ok(chunks.every((c) => c.text.trim().length > 0));
});
