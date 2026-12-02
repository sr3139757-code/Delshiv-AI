// Approximate nearest-neighbour index for memory vectors.
// Random-hyperplane LSH with several independent tables. Candidates from the buckets are
// re-ranked by exact cosine similarity, so returned scores are always exact.
// If the candidate set is too small, the search falls back to an exact scan.

import { cosineSimilarity } from "./vectorStore.js";

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createAnnIndex({ dims, tables = 6, bitsPerTable = 8, seed = 42 } = {}) {
  if (!Number.isInteger(dims) || dims <= 0) throw new TypeError("createAnnIndex needs a positive integer dims.");
  const rand = mulberry32(seed);
  const planes = [];
  for (let t = 0; t < tables; t++) {
    const tablePlanes = [];
    for (let b = 0; b < bitsPerTable; b++) {
      const p = new Float32Array(dims);
      for (let i = 0; i < dims; i++) p[i] = rand() * 2 - 1;
      tablePlanes.push(p);
    }
    planes.push(tablePlanes);
  }

  const buckets = Array.from({ length: tables }, () => new Map());
  const vectors = new Map();

  function signature(vec, tIdx) {
    let code = 0;
    const tp = planes[tIdx];
    for (let b = 0; b < tp.length; b++) {
      let dot = 0;
      const p = tp[b];
      for (let i = 0; i < dims; i++) dot += p[i] * vec[i];
      if (dot >= 0) code |= 1 << b;
    }
    return code;
  }

  function checkVec(vec) {
    if (!vec || vec.length !== dims) throw new TypeError(`Vector must have ${dims} dimensions.`);
  }

  function remove(id) {
    const old = vectors.get(id);
    if (!old) return false;
    for (let t = 0; t < tables; t++) {
      const sig = signature(old, t);
      const bucket = buckets[t].get(sig);
      if (bucket) {
        bucket.delete(id);
        if (!bucket.size) buckets[t].delete(sig);
      }
    }
    vectors.delete(id);
    return true;
  }

  function upsert(id, vec) {
    checkVec(vec);
    remove(id);
    vectors.set(id, vec);
    for (let t = 0; t < tables; t++) {
      const sig = signature(vec, t);
      if (!buckets[t].has(sig)) buckets[t].set(sig, new Set());
      buckets[t].get(sig).add(id);
    }
  }

  /** Returns up to k results [{ id, score }] sorted by exact cosine similarity, highest first. */
  function search(query, k = 5, { minCandidates = 0 } = {}) {
    checkVec(query);
    const want = Math.max(1, Math.floor(k));
    const candidates = new Set();
    for (let t = 0; t < tables; t++) {
      const bucket = buckets[t].get(signature(query, t));
      if (bucket) for (const id of bucket) candidates.add(id);
    }
    // Too few candidates: scan everything so small stores still give complete answers.
    const pool = candidates.size >= Math.max(want, minCandidates) ? [...candidates] : [...vectors.keys()];
    const scored = pool.map((id) => ({ id, score: cosineSimilarity(query, vectors.get(id)) }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, want);
  }

  return {
    upsert,
    remove,
    search,
    size: () => vectors.size,
    has: (id) => vectors.has(id),
  };
}
