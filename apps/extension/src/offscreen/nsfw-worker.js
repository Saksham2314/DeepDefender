/* 18+ image classifier in its own worker thread: loading the model compiles GPU
 * shaders for seconds, and this keeps that off the thread that runs OCR.
 * Messages: {id, type: "load"} | {id, type: "classify", image: ImageData}. */
let model = null;
let loading = null;

function load() {
  loading ??= (async () => {
    // tf.min.js assigns this global and, if that throws, falls back to evaluating a
    // string, which the extension's CSP forbids. Declaring it first avoids the fallback.
    self.regeneratorRuntime ??= undefined;
    importScripts(
      "../vendor/nsfw/tf.min.js",
      "../vendor/nsfw/tf-backend-wasm.min.js",
      "../vendor/nsfw/model.min.js",
      "../vendor/nsfw/group1-shard1of1.min.js",
      "../vendor/nsfw/nsfwjs.min.js",
    );
    // WebAssembly (SIMD): fast to start (~0.4 s) and ~0.1 s per image without a GPU.
    // Falls back to WebGL, then plain CPU.
    // Single-threaded: worker threads would need cross-origin isolation.
    self.tf.env().set("WASM_HAS_MULTITHREAD_SUPPORT", false);
    self.tf.wasm.setWasmPaths(new URL("../vendor/nsfw/", self.location.href).href);
    for (const backend of ["wasm", "webgl", "cpu"]) {
      try {
        if (await self.tf.setBackend(backend)) break;
      } catch {
        /* try the next one */
      }
    }
    await self.tf.ready();
    model = await self.nsfwjs.load("MobileNetV2");
    return model;
  })().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") {
      await load();
      self.postMessage({ id: data.id, ok: true });
      return;
    }
    const m = await load();
    const out = {};
    for (const p of await m.classify(data.image, 5)) out[p.className.toLowerCase()] = Math.round(p.probability * 1000) / 1000;
    self.postMessage({ id: data.id, ok: true, scores: out });
  } catch (e) {
    self.postMessage({ id: data.id, ok: false, error: String(e?.message ?? e) });
  }
};
