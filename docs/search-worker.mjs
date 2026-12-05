import { MODEL, dot } from "./search-core.mjs";

let extractor, vectors, pending, running = false;

async function initialize(index) {
  self.postMessage({ type: "status", stage: "loading" });
  const { pipeline, env } = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js");
  env.allowLocalModels = false;
  // Works on GitHub Pages without cross-origin isolation or GPU support.
  env.backends.onnx.wasm.numThreads = 1;
  extractor = await pipeline("feature-extraction", MODEL, { dtype: "q8", device: "wasm" });
  const cacheKey = new URL(`search-vectors-${index.lang}`, self.location.href).href;
  let cache;
  try {
    cache = await caches.open("website-semantic-search-v1");
    const cached = await (await cache.match(cacheKey))?.json();
    if (cached?.version === index.version && cached?.model === MODEL &&
        cached.vectors?.length === index.documents.length &&
        cached.vectors.every(v => v.length === 384 && v.every(Number.isFinite))) vectors = cached.vectors;
  } catch (_) { /* Search also works when browser storage is disabled. */ }
  if (!vectors) {
    vectors = [];
    for (let i = 0; i < index.documents.length; i += 4) {
      self.postMessage({ type: "status", stage: "indexing", progress: Math.round(i / index.documents.length * 100) });
      const texts = index.documents.slice(i, i + 4).map(doc => `${doc.title}. ${doc.text}`);
      const output = await extractor(texts, { pooling: "mean", normalize: true });
      vectors.push(...output.tolist());
      output.dispose();
    }
    try {
      await cache?.put(cacheKey, new Response(JSON.stringify({ version: index.version, model: MODEL, vectors })));
    } catch (_) { /* Storage quotas must not prevent results. */ }
  }
  self.postMessage({ type: "ready" });
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (pending) {
      const { id, query } = pending;
      pending = null;
      const output = await extractor(query, { pooling: "mean", normalize: true });
      const vector = output.tolist()[0];
      output.dispose();
      self.postMessage({ type: "results", id, similarities: vectors.map(doc => dot(vector, doc)) });
    }
  } catch (_) {
    self.postMessage({ type: "error" });
  } finally {
    running = false;
  }
}

self.onmessage = ({ data }) => {
  if (data.type === "init") initialize(data.index).catch(() => self.postMessage({ type: "error" }));
  if (data.type === "search" && vectors && extractor) {
    pending = data;
    void drain();
  }
};
