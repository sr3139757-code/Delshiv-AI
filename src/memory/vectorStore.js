// Vector Math, Temporal Decay Modeling, and Gemini Embeddings Client for Delshiv AI RAG Memory.
import crypto from "crypto";

export const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001";
export const DEFAULT_EMBEDDING_DIMS = 768;

// Domain-specific base half-lives (in days) for natural memory retention modeling
export const HALF_LIFE_DAYS = {
  fact: 45,
  summary: 21,
  message: 10,
};

/**
 * Computes SHA-256 hex digest of normalized text to avoid redundant re-embedding.
 */
export function hashMemoryText(text) {
  const norm = String(text ?? "").trim().replace(/\s+/g, " ");
  return crypto.createHash("sha256").update(norm, "utf8").digest("hex").slice(0, 32);
}

/**
 * Converts a numeric array or Float32Array into an L2-normalized Float32Array.
 * Returns null if input is empty or contains non-finite values.
 */
export function normalizeVector(values) {
  if (!values || typeof values.length !== "number" || values.length === 0) return null;
  const len = values.length;
  const out = new Float32Array(len);
  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const v = Number(values[i]);
    if (!Number.isFinite(v)) return null;
    out[i] = v;
    sumSq += v * v;
  }
  if (sumSq <= 1e-24) return null;
  const invNorm = 1 / Math.sqrt(sumSq);
  for (let i = 0; i < len; i++) {
    out[i] *= invNorm;
  }
  return out;
}

/**
 * Serializes a Float32Array into a Node Buffer suitable for SQLite BLOB storage.
 */
export function serializeVector(float32Vec) {
  if (!(float32Vec instanceof Float32Array) || float32Vec.length === 0) {
    throw new TypeError("serializeVector expects a non-empty Float32Array.");
  }
  return Buffer.from(float32Vec.buffer, float32Vec.byteOffset, float32Vec.byteLength);
}

/**
 * Safely deserializes a SQLite BLOB (Uint8Array / Buffer) into a Float32Array,
 * handling arbitrary memory alignment safely.
 */
export function deserializeVector(blob) {
  if (!blob || typeof blob.byteLength !== "number" || blob.byteLength < 4 || blob.byteLength % 4 !== 0) {
    return null;
  }
  if (blob instanceof Float32Array) return blob;
  const alignedBuf =
    blob.byteOffset % 4 === 0
      ? blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength)
      : Uint8Array.prototype.slice.call(blob, 0, blob.byteLength).buffer;
  return new Float32Array(alignedBuf);
}

/**
 * Computes cosine similarity between two L2-normalized Float32Arrays.
 * Falls back to full norm calculation if vectors differ in normalization.
 */
export function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.length === 0 || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = vecA.length;
  for (let i = 0; i < len; i++) {
    const a = vecA[i];
    const b = vecB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA * normB);
  if (denom <= 1e-24) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

/**
 * Models natural memory retention using exponential half-life decay modulated by
 * importance (1..5) and spaced-repetition access count reinforcement.
 *
 * @param {object} opts
 * @param {string|number} opts.timestampIso - ISO timestamp of creation/update/last access
 * @param {"fact"|"summary"|"message"} [opts.tier="fact"]
 * @param {number} [opts.importance=3] - 1..5 importance weight
 * @param {number} [opts.accessCount=0] - number of times recalled
 * @param {number} [opts.nowMs=Date.now()]
 * @returns {number} Retention score in [0.05, 1.0]
 */
export function computeTemporalDecay({
  timestampIso,
  tier = "fact",
  importance = 3,
  accessCount = 0,
  nowMs = Date.now(),
} = {}) {
  const parsed = typeof timestampIso === "number" ? timestampIso : Date.parse(String(timestampIso || ""));
  if (!Number.isFinite(parsed)) return 0.35;

  const ageDays = Math.max(0, (nowMs - parsed) / 86_400_000);
  const baseHalfLife = HALF_LIFE_DAYS[tier] || HALF_LIFE_DAYS.fact;
  const clampedImp = Math.min(5, Math.max(1, Number(importance) || 3));
  // Importance scales half-life: imp=1 -> 0.45x, imp=3 -> 1.0x, imp=5 -> 2.6x
  const impMultiplier = 0.25 + Math.pow(clampedImp / 3, 1.6) * 0.75;
  // Spaced-repetition reinforcement: frequently recalled memories decay slower
  const reinforcement = 1 + Math.min(1.5, Math.log1p(Math.max(0, Number(accessCount) || 0)) * 0.35);
  const effectiveHalfLife = Math.max(2, baseHalfLife * impMultiplier * reinforcement);

  const retention = Math.pow(2, -ageDays / effectiveHalfLife);
  return Math.max(0.05, Math.min(1, retention));
}

/**
 * Computes hybrid RAG relevance combining semantic cosine similarity, lexical overlap,
 * temporal retention decay, and importance prior.
 */
export function computeHybridRagScore({
  semanticSim = null,
  lexicalScore = 0,
  temporalScore = 0.5,
  importance = 3,
} = {}) {
  const lex = Math.max(0, Math.min(1, Number(lexicalScore) || 0));
  const temp = Math.max(0.05, Math.min(1, Number(temporalScore) || 0.5));
  const impPrior = Math.min(5, Math.max(1, Number(importance) || 3)) / 5;

  if (typeof semanticSim === "number" && Number.isFinite(semanticSim)) {
    const sem = Math.max(0, Math.min(1, semanticSim));
    // Exact lexical hit boosts semantic confidence (prevents missing rare proper nouns / IDs)
    return 0.58 * sem + 0.18 * lex + 0.14 * temp + 0.10 * impPrior;
  }

  // Offline / no-vector fallback: lexical + temporal + importance
  return 0.62 * lex + 0.23 * temp + 0.15 * impPrior;
}

/**
 * Bounded LRU cache for query embeddings to avoid duplicate API calls across
 * simultaneous RAG tiers or repeated queries.
 */
export function createQueryEmbeddingCache({ maxEntries = 128, ttlMs = 10 * 60 * 1000 } = {}) {
  const map = new Map();

  function makeKey(text, model, dims) {
    return `${model}:${dims}:${String(text || "").trim().toLowerCase().replace(/\s+/g, " ")}`;
  }

  function get(text, model = DEFAULT_EMBEDDING_MODEL, dims = DEFAULT_EMBEDDING_DIMS) {
    const key = makeKey(text, model, dims);
    const entry = map.get(key);
    if (!entry) return null;
    if (Date.now() - entry.at > ttlMs) {
      map.delete(key);
      return null;
    }
    map.delete(key);
    map.set(key, entry);
    return entry.vector;
  }

  function set(text, vector, model = DEFAULT_EMBEDDING_MODEL, dims = DEFAULT_EMBEDDING_DIMS) {
    if (!(vector instanceof Float32Array)) return;
    const key = makeKey(text, model, dims);
    if (map.has(key)) map.delete(key);
    map.set(key, { vector, at: Date.now() });
    while (map.size > maxEntries) {
      const oldestKey = map.keys().next().value;
      map.delete(oldestKey);
    }
  }

  function clear() {
    map.clear();
  }

  function size() {
    return map.size;
  }

  return { get, set, clear, size };
}
