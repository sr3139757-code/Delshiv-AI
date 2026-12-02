// BM25 lexical ranking for Delshiv AI memory recall.
// Replaces naive token-overlap with length-normalised, idf-weighted scoring.
// Works on Latin, Devanagari and Arabic-script (Urdu) tokens.

const TOKEN_RE = /[a-z0-9؀-ۿऀ-ॿ]{2,}/g;

export const BM25_K1 = 1.5;
export const BM25_B = 0.75;

export function tokenizeForRank(text) {
  return String(text ?? "").toLowerCase().match(TOKEN_RE) || [];
}

/**
 * Builds a BM25 index over documents: [{ id, text }].
 * Returns an object with score(queryText) -> Map(id -> normalised score in [0,1]).
 */
export function buildBm25Index(docs, { k1 = BM25_K1, b = BM25_B } = {}) {
  const list = Array.isArray(docs) ? docs.filter((d) => d && d.id !== undefined) : [];
  const n = list.length;
  const docTokens = new Map();
  const df = new Map();
  let totalLen = 0;

  for (const d of list) {
    const toks = tokenizeForRank(d.text);
    docTokens.set(d.id, toks);
    totalLen += toks.length;
    for (const t of new Set(toks)) df.set(t, (df.get(t) || 0) + 1);
  }
  const avgLen = n ? totalLen / n : 0;

  function idf(term) {
    const f = df.get(term) || 0;
    // Standard BM25+ style idf, always non-negative.
    return Math.log(1 + (n - f + 0.5) / (f + 0.5));
  }

  function score(queryText) {
    const out = new Map();
    const qTerms = [...new Set(tokenizeForRank(queryText))];
    if (!qTerms.length || !n) return out;

    let max = 0;
    for (const d of list) {
      const toks = docTokens.get(d.id) || [];
      if (!toks.length) continue;
      const tf = new Map();
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      let s = 0;
      for (const q of qTerms) {
        const f = tf.get(q);
        if (!f) continue;
        const norm = f * (k1 + 1) / (f + k1 * (1 - b + b * (toks.length / (avgLen || 1))));
        s += idf(q) * norm;
      }
      if (s > 0) {
        out.set(d.id, s);
        if (s > max) max = s;
      }
    }
    if (max > 0) for (const [id, s] of out) out.set(id, s / max);
    return out;
  }

  return { score, size: n };
}

/** Jaccard similarity over token sets, used for near-duplicate detection. */
export function tokenJaccard(a, b) {
  const sa = new Set(tokenizeForRank(a));
  const sb = new Set(tokenizeForRank(b));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}
