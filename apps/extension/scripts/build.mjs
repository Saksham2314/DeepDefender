// Build the unpacked extension into apps/extension/dist.
//   - copies src/
//   - stamps the manifest version from package.json
//   - inlines the shared design tokens, treatments and guardian (single source of truth)
//   - vendors tesseract.js (worker + wasm core + language data) for local OCR
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(root, "../..");
const dist = join(root, "dist");
const require = createRequire(import.meta.url);

rmSync(dist, { recursive: true, force: true });
cpSync(join(root, "src"), dist, { recursive: true });

// manifest version
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
manifest.version = pkg.version;
writeFileSync(join(dist, "manifest.json"), JSON.stringify(manifest, null, 2));

// shared design system
const tokensDir = join(repo, "packages/design-tokens");
const css = ["tokens.css", "treatments.css", "guardian.css"].map((f) => readFileSync(join(tokensDir, f), "utf8"));
const contentCss = readFileSync(join(dist, "styles/content.css"), "utf8");
writeFileSync(join(dist, "styles/content.css"), `${css.join("\n")}\n${contentCss}`);
writeFileSync(join(dist, "styles/tokens.css"), css[0]);
writeFileSync(join(dist, "styles/guardian.css"), css[2]);
const { GUARDIAN_SVG } = await import(new URL("file:///" + join(tokensDir, "guardian.js").replaceAll("\\", "/")).href);
mkdirSync(join(dist, "assets"), { recursive: true });
writeFileSync(join(dist, "assets/guardian.svg"), GUARDIAN_SVG);

// icons: reuse the existing prototype icons if present
for (const size of [16, 32, 48, 128]) {
  const src = join(repo, `extension/assets/icon${size}.png`);
  if (existsSync(src)) cpSync(src, join(dist, `assets/icon${size}.png`));
}

// tesseract.js for local OCR (optional: skipped if not installed)
const vendor = join(dist, "vendor/tesseract");
try {
  const tjsDir = dirname(require.resolve("tesseract.js/package.json"));
  const coreDir = dirname(require.resolve("tesseract.js-core/package.json"));
  mkdirSync(vendor, { recursive: true });
  cpSync(join(tjsDir, "dist/tesseract.min.js"), join(vendor, "tesseract.min.js"));
  cpSync(join(tjsDir, "dist/worker.min.js"), join(vendor, "worker.min.js"));
  // oem 1 (LSTM only) never loads the legacy-engine cores, so ship just the *-lstm variants.
  for (const f of readdirSync(coreDir).filter((f) => /^tesseract-core.*lstm.*\.(js|wasm)$/.test(f))) {
    cpSync(join(coreDir, f), join(vendor, f));
  }
  const langDir = join(vendor, "lang");
  mkdirSync(langDir, { recursive: true });
  let langs = 0;
  for (const lang of ["eng", "hin"]) {
    try {
      const d = dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
      const file = readdirSync(join(d, "4.0.0_best_int")).find((f) => f.endsWith(".traineddata.gz"));
      cpSync(join(d, "4.0.0_best_int", file), join(langDir, `${lang}.traineddata.gz`));
      langs++;
    } catch {
      console.warn(`[build] language data for "${lang}" not installed; OCR will not support it.`);
    }
  }
  console.log(`[build] OCR vendored (${langs} language${langs === 1 ? "" : "s"}).`);
} catch {
  console.warn("[build] tesseract.js not installed; OCR fallback will report itself unavailable.");
}

// Local 18+ image classifier: TensorFlow.js (WebAssembly backend) + NSFWJS (MobileNetV2), all offline.
try {
  const nsfwDir = join(dist, "vendor/nsfw");
  // (nsfwjs does not export its package.json, so look the folders up directly)
  const pkgDir = (name) => {
    const dir = require.resolve.paths(name).map((p) => join(p, name)).find((d) => existsSync(join(d, "package.json")));
    if (!dir) throw new Error(`${name} not installed`);
    return dir;
  };
  const tfDir = pkgDir("@tensorflow/tfjs");
  const njsDir = pkgDir("nsfwjs");
  mkdirSync(nsfwDir, { recursive: true });
  cpSync(join(tfDir, "dist/tf.min.js"), join(nsfwDir, "tf.min.js"));
  const wasmDir = pkgDir("@tensorflow/tfjs-backend-wasm");
  cpSync(join(wasmDir, "dist/tf-backend-wasm.min.js"), join(nsfwDir, "tf-backend-wasm.min.js"));
  for (const f of ["tfjs-backend-wasm.wasm", "tfjs-backend-wasm-simd.wasm", "tfjs-backend-wasm-threaded-simd.wasm"]) {
    cpSync(join(wasmDir, "dist", f), join(nsfwDir, f));
  }
  cpSync(join(njsDir, "dist/browser/nsfwjs.min.js"), join(nsfwDir, "nsfwjs.min.js"));
  for (const f of readdirSync(join(njsDir, "dist/models/mobilenet_v2"))) {
    cpSync(join(njsDir, "dist/models/mobilenet_v2", f), join(nsfwDir, f));
  }
  console.log("[build] image classifier vendored (MobileNetV2).");
} catch {
  console.warn("[build] nsfwjs / @tensorflow/tfjs not installed; 18+ image blurring will report itself unavailable.");
}

console.log(`[build] extension v${pkg.version} -> ${dist}`);
