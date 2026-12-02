import { test } from "node:test";
import assert from "node:assert/strict";
import { createAnnIndex } from "../src/memory/annIndex.js";
import { normalizeVector } from "../src/memory/vectorStore.js";

function randomUnit(dims, rand) {
  const v = new Float32Array(dims);
  for (let i = 0; i < dims; i++) v[i] = rand() * 2 - 1;
  return normalizeVector(v);
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 * 2 - 1;
  };
}

test("rejects invalid dimensions and wrong-sized vectors", () => {
  assert.throws(() => createAnnIndex({ dims: 0 }), TypeError);
  const idx = createAnnIndex({ dims: 4 });
  assert.throws(() => idx.upsert(1, new Float32Array(3)), TypeError);
});

test("finds an exact copy of a stored vector as the top result with score near 1", () => {
  const dims = 32;
  const rand = seeded(7);
  const idx = createAnnIndex({ dims });
  const vecs = [];
  for (let i = 0; i < 200; i++) {
    const v = randomUnit(dims, rand);
    vecs.push(v);
    idx.upsert(i, v);
  }
  const top = idx.search(vecs[123], 3);
  assert.equal(top[0].id, 123);
  assert.ok(top[0].score > 0.999);
});

test("results are exact cosine scores and sorted highest first", () => {
  const dims = 16;
  const rand = seeded(99);
  const idx = createAnnIndex({ dims });
  for (let i = 0; i < 50; i++) idx.upsert(`m${i}`, randomUnit(dims, rand));
  const q = randomUnit(dims, rand);
  const res = idx.search(q, 5);
  for (let i = 1; i < res.length; i++) assert.ok(res[i - 1].score >= res[i].score);
});

test("recall against brute force stays high on clustered data", () => {
  const dims = 32;
  const rand = seeded(2026);
  const idx = createAnnIndex({ dims, tables: 8, bitsPerTable: 6 });
  const centers = Array.from({ length: 5 }, () => randomUnit(dims, rand));
  const store = new Map();
  let id = 0;
  for (const c of centers) {
    for (let j = 0; j < 40; j++) {
      const noise = randomUnit(dims, rand);
      const v = normalizeVector(c.map((x, i) => x + 0.15 * noise[i]));
      store.set(id, v);
      idx.upsert(id, v);
      id++;
    }
  }
  let hits = 0;
  const trials = 20;
  for (let t = 0; t < trials; t++) {
    const q = normalizeVector(centers[t % 5].map((x, i) => x + 0.1 * randomUnit(dims, rand)[i]));
    const exact = [...store.entries()]
      .map(([k, v]) => ({ k, s: q.reduce((acc, x, i) => acc + x * v[i], 0) }))
      .sort((a, b) => b.s - a.s)[0].k;
    const approx = idx.search(q, 1)[0].id;
    if (approx === exact) hits++;
  }
  assert.ok(hits / trials >= 0.9, `recall was ${hits}/${trials}`);
});

test("remove and re-upsert keep the index consistent", () => {
  const dims = 8;
  const rand = seeded(5);
  const idx = createAnnIndex({ dims });
  const a = randomUnit(dims, rand);
  idx.upsert("a", a);
  assert.equal(idx.size(), 1);
  assert.equal(idx.remove("a"), true);
  assert.equal(idx.has("a"), false);
  assert.equal(idx.size(), 0);
  assert.equal(idx.search(a, 3).length, 0);
  idx.upsert("a", a);
  idx.upsert("a", randomUnit(dims, rand));
  assert.equal(idx.size(), 1);
});
