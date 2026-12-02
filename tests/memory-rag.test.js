import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { DatabaseSync } from "node:sqlite";

import {
  computeHybridRagScore,
  computeTemporalDecay,
  cosineSimilarity,
  createQueryEmbeddingCache,
  deserializeVector,
  normalizeVector,
  serializeVector,
} from "../src/memory/vectorStore.js";
import { createMemoryDb } from "../memory-db.js";
import { buildAppPaths } from "../src/config/appConfig.js";
import { runAppMigrations } from "../src/config/migrations.js";

/**
 * Deterministic semantic concept encoder for testing Gemini :embedContent and :batchEmbedContents
 * REST payloads without external network calls. Maps conceptual domains (editor/UI, database/backend,
 * fitness/routine, release/deployment) across English and Hinglish paraphrases into orthogonal axes.
 */
function deterministicConceptEmbed(text, dims = 16) {
  const lower = String(text || "").toLowerCase();
  const vec = new Array(dims).fill(0.01);

  // Concept 0-1: Code editor / IDE / visual theme preferences (English + Hinglish)
  if (/visual studio|vs\s*code|jetbrains|dark mode|monokai|editor|color scheme|pasandida|font|ide/.test(lower)) {
    vec[0] += 0.95;
    vec[1] += 0.65;
  }
  // Concept 2-3: Database / SQLite / vector RAG architecture
  if (/sqlite|database|wal|vector|embedding|rag|storage|schema|query/.test(lower)) {
    vec[2] += 0.95;
    vec[3] += 0.70;
  }
  // Concept 4-5: Morning routine / workout / coffee
  if (/morning|coffee|espresso|gym|workout|subah|chai|routine|exercise/.test(lower)) {
    vec[4] += 0.95;
    vec[5] += 0.60;
  }
  // Concept 6-7: Electron / Windows installer / auto-update deployment
  if (/electron|nsis|installer|release|github|updater|build|deploy|kal|project/.test(lower)) {
    vec[6] += 0.92;
    vec[7] += 0.68;
  }

  for (let i = 0; i < lower.length; i++) {
    const slot = 8 + (lower.charCodeAt(i) % (dims - 8));
    vec[slot] += 0.004;
  }
  return vec;
}

function createMockGeminiFetch(dims = 16) {
  const state = {
    embedContentCalls: 0,
    batchEmbedCalls: 0,
    lastHeaders: null,
    lastEmbedPayload: null,
    lastBatchPayload: null,
    failMode: false,
    rateLimitNextOnce: false,
  };

  const fetchImpl = async (url, opts = {}) => {
    state.lastHeaders = opts.headers || {};
    if (state.failMode) {
      return new Response(JSON.stringify({ error: { message: "Simulated network outage" } }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (state.rateLimitNextOnce) {
      state.rateLimitNextOnce = false;
      return new Response(JSON.stringify({ error: { message: "Rate limit" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "retry-after": "0" },
      });
    }

    const parsed = opts.body ? JSON.parse(opts.body) : {};
    if (String(url).includes(":embedContent")) {
      state.embedContentCalls += 1;
      state.lastEmbedPayload = parsed;
      const text = parsed?.content?.parts?.map((p) => p.text || "").join(" ") || "";
      const outDims = Number(parsed?.outputDimensionality) || dims;
      return new Response(JSON.stringify({ embedding: { values: deterministicConceptEmbed(text, outDims) } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (String(url).includes(":batchEmbedContents")) {
      state.batchEmbedCalls += 1;
      state.lastBatchPayload = parsed;
      const requests = Array.isArray(parsed?.requests) ? parsed.requests : [];
      const embeddings = requests.map((r) => {
        const text = r?.content?.parts?.map((p) => p.text || "").join(" ") || "";
        const outDims = Number(r?.outputDimensionality) || dims;
        return { values: deterministicConceptEmbed(text, outDims) };
      });
      return new Response(JSON.stringify({ embeddings }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  return { fetchImpl, state };
}

test("Vector math, unaligned BLOB deserialization, temporal decay, and LRU cache", () => {
  const v1 = normalizeVector([3, 4, 0, 0]);
  assert.ok(v1 instanceof Float32Array);
  assert.ok(Math.abs(v1[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(v1[1] - 0.8) < 1e-6);
  assert.equal(normalizeVector([]), null);
  assert.equal(normalizeVector([0, 0, 0]), null);
  assert.equal(normalizeVector([1, NaN]), null);

  // Verify unaligned Uint8Array slice (byteOffset % 4 !== 0) deserializes safely without RangeError
  const serialized = serializeVector(v1);
  const padded = Buffer.alloc(serialized.length + 3);
  serialized.copy(padded, 1);
  const unalignedSlice = new Uint8Array(padded.buffer, 1, serialized.length);
  assert.notEqual(unalignedSlice.byteOffset % 4, 0);
  const roundtrip = deserializeVector(unalignedSlice);
  assert.ok(roundtrip instanceof Float32Array);
  assert.ok(Math.abs(cosineSimilarity(v1, roundtrip) - 1) < 1e-6);

  // Temporal decay: recent > old, high importance decays slower than low importance, recall count reinforces
  const nowMs = Date.now();
  const recentScore = computeTemporalDecay({ timestampIso: new Date(nowMs - 86_400_000).toISOString(), tier: "fact", importance: 3, nowMs });
  const oldLowImp = computeTemporalDecay({ timestampIso: new Date(nowMs - 60 * 86_400_000).toISOString(), tier: "fact", importance: 1, nowMs });
  const oldHighImp = computeTemporalDecay({ timestampIso: new Date(nowMs - 60 * 86_400_000).toISOString(), tier: "fact", importance: 5, nowMs });
  const oldReinforced = computeTemporalDecay({
    timestampIso: new Date(nowMs - 60 * 86_400_000).toISOString(),
    tier: "fact",
    importance: 5,
    accessCount: 15,
    nowMs,
  });

  assert.ok(recentScore > oldHighImp);
  assert.ok(oldHighImp > oldLowImp);
  assert.ok(oldReinforced > oldHighImp);

  const hybridHigh = computeHybridRagScore({ semanticSim: 0.92, lexicalScore: 0, temporalScore: 0.9, importance: 4 });
  const hybridLow = computeHybridRagScore({ semanticSim: 0.1, lexicalScore: 0, temporalScore: 0.3, importance: 2 });
  assert.ok(hybridHigh > hybridLow);

  // LRU query cache eviction
  const cache = createQueryEmbeddingCache({ maxEntries: 2, ttlMs: 60_000 });
  cache.set("First Query", v1, "gemini-embedding-001", 4);
  cache.set("Second Query", v1, "gemini-embedding-001", 4);
  assert.ok(cache.get("first   query", "gemini-embedding-001", 4));
  cache.set("Third Query", v1, "gemini-embedding-001", 4);
  assert.equal(cache.get("Second Query", "gemini-embedding-001", 4), null);
  assert.ok(cache.get("First Query", "gemini-embedding-001", 4));
});

test("End-to-end SQLite Vector RAG: semantic retrieval, multi-tier context, dedup, persistence & fallback", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-rag-test-"));
  const dbPath = path.join(tmpDir, "delshiv_memory.db");
  const mock = createMockGeminiFetch(16);
  let memDb = null;

  try {
    // 1. Simulate a legacy v2 SQLite database with pre-existing un-embedded data
    {
      const rawDb = new DatabaseSync(dbPath);
      rawDb.exec(`
        CREATE TABLE memories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          fact TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'general',
          importance INTEGER NOT NULL DEFAULT 3,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE session_summaries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT UNIQUE NOT NULL,
          summary TEXT NOT NULL,
          msg_count INTEGER NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE chat_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL,
          role TEXT NOT NULL,
          text TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        PRAGMA user_version = 2;
      `);
      const nowIso = new Date().toISOString();
      rawDb.prepare("INSERT INTO memories (fact, category, importance, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("Boss uses Visual Studio dark mode with JetBrains Mono", "preference", 5, nowIso, nowIso);
      rawDb.prepare("INSERT INTO memories (fact, category, importance, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("Boss drinks double espresso before morning gym", "routine", 4, nowIso, nowIso);
      rawDb.prepare("INSERT INTO session_summaries (session_id, summary, msg_count, updated_at) VALUES (?, ?, ?, ?)")
        .run("sess_old_1", "Configured Electron NSIS Windows installer and GitHub release auto-updater.", 14, nowIso);
      rawDb.prepare("INSERT INTO chat_messages (session_id, role, text, created_at) VALUES (?, ?, ?, ?)")
        .run("sess_old_1", "user", "We packaged the Electron NSIS installer for Windows release.", nowIso);
      rawDb.close();
    }

    // 2. Open with upgraded createMemoryDb -> auto-upgrades schema to v3 and backfills vectors via :batchEmbedContents
    memDb = createMemoryDb({
      dbPath,
      apiEndpoint: "https://generativelanguage.googleapis.com/v1beta",
      getApiKey: () => "test-api-key",
      fetchImpl: mock.fetchImpl,
      embeddingDims: 16,
      minEmbedIntervalMs: 1,
      minRequestIntervalMs: 1,
    });

    const statsBefore = memDb.getVectorStats();
    assert.equal(statsBefore.tiers.facts.total, 2);
    assert.equal(statsBefore.tiers.facts.pending, 2);

    // Also test transparent recovery from HTTP 429 Retry-After during batch backfill
    mock.state.rateLimitNextOnce = true;
    const bf = await memDb.backfillEmbeddings({ batchSize: 10, maxItems: 50 });
    assert.equal(bf.ok, true);
    assert.equal(bf.embeddedFacts, 2);
    assert.equal(bf.embeddedSummaries, 1);
    assert.equal(bf.embeddedMessages, 1);
    assert.equal(mock.state.batchEmbedCalls, 1);
    assert.equal(mock.state.lastHeaders["x-goog-api-key"], "test-api-key");
    assert.equal(mock.state.lastBatchPayload.requests[0].model, "models/gemini-embedding-001");
    assert.equal(mock.state.lastBatchPayload.requests[0].taskType, "RETRIEVAL_DOCUMENT");
    assert.equal(mock.state.lastBatchPayload.requests[0].outputDimensionality, 16);

    const statsAfter = memDb.getVectorStats();
    assert.equal(statsAfter.tiers.facts.pending, 0);
    assert.equal(statsAfter.totalVectors, 4);

    // 3. Semantic retrieval with Hinglish paraphrase (zero keyword overlap with "Visual Studio" / "JetBrains")
    const editorResults = await memDb.retrieveRelevantMemoriesAsync("mera pasandida ide aur color scheme", { limit: 2 });
    assert.ok(editorResults.length >= 1);
    assert.match(editorResults[0].fact, /Visual Studio/i);
    assert.equal(editorResults[0].match_mode, "hybrid_vector");
    assert.equal(mock.state.lastEmbedPayload.taskType, "RETRIEVAL_QUERY");
    assert.ok(editorResults[0].semantic_score > 0.8);
    assert.equal(editorResults[0].access_count, 1); // Spaced-repetition access reinforced!

    // 4. Unified Multi-Tier RAG Context embeds query ONCE and caches it
    const prevEmbedCount = mock.state.embedContentCalls;
    const rag1 = await memDb.retrieveRagContext({
      query: "kal humne build deploy aur github updater pe kya kiya",
      excludeSessionId: "sess_current",
      factLimit: 4,
      summaryLimit: 2,
      chatLimit: 4,
    });
    assert.equal(rag1.ok, true);
    assert.equal(rag1.mode, "hybrid_vector_rag");
    assert.equal(mock.state.embedContentCalls, prevEmbedCount + 1);
    assert.ok(rag1.summaries.some((s) => /NSIS/i.test(s.summary)));
    assert.ok(rag1.pastChats.some((m) => /Electron NSIS/i.test(m.text)));
    assert.match(rag1.summariesPromptBlock, /RELEVANT PAST SESSION SUMMARIES/);
    assert.match(rag1.chatsPromptBlock, /RELEVANT PAST CHATS ARCHIVE/);

    // Repeat identical query -> served from queryCache with ZERO extra HTTP calls
    const rag2 = await memDb.retrieveRagContext({
      query: "kal humne build deploy aur github updater pe kya kiya",
      excludeSessionId: "sess_current",
    });
    assert.equal(rag2.ok, true);
    assert.equal(mock.state.embedContentCalls, prevEmbedCount + 1);

    // 5. Semantic deduplication on saveOrUpdateFactAsync (same category + high vector similarity updates existing fact)
    const dedupRes = await memDb.saveOrUpdateFactAsync({
      fact: "Boss prefers VS Code IDE dark color scheme",
      category: "preference",
      importance: 5,
    });
    assert.equal(dedupRes.updated, true);
    assert.equal(memDb.listFacts().length, 2);

    // 6. Close and re-open DB -> vectors persist in SQLite BLOBs and warm automatically
    memDb.close();
    memDb = createMemoryDb({
      dbPath,
      apiEndpoint: "https://generativelanguage.googleapis.com/v1beta",
      getApiKey: () => "test-api-key",
      fetchImpl: mock.fetchImpl,
      embeddingDims: 16,
      minEmbedIntervalMs: 1,
    });
    assert.equal(memDb.getVectorStats().totalVectors, 4);

    // 7. Offline / Server outage graceful fallback to lexical + temporal decay
    mock.state.failMode = true;
    const fallbackRag = await memDb.retrieveRagContext({
      query: "espresso gym",
      excludeSessionId: "sess_current",
    });
    assert.equal(fallbackRag.ok, true);
    assert.equal(fallbackRag.mode, "lexical_temporal_fallback");
    assert.match(fallbackRag.facts[0].fact, /espresso/i);

    // 8. Deleting a fact removes its vector cleanly
    const targetId = fallbackRag.facts[0].id;
    memDb.deleteFact(targetId);
    assert.equal(memDb.getVectorStats().totalVectors, 3);

    memDb.close();
    memDb = null;
  } finally {
    try { memDb?.close(); } catch { /* ignore */ }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
    } catch { /* ignore */ }
  }
});

test("App schema migration v2 -> v3 snapshots SQLite memory DB and upgrades metadata", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-mig-v3-"));
  try {
    const paths = buildAppPaths(tmpRoot);
    fs.mkdirSync(paths.root, { recursive: true });
    fs.writeFileSync(paths.memoryDb, "SQLite dummy bytes", "utf8");
    fs.writeFileSync(paths.schemaMeta, JSON.stringify({ schemaVersion: 2, appVersion: "1.0.0", history: [] }), "utf8");
    fs.writeFileSync(paths.settings, JSON.stringify({ _schemaVersion: 2, user: { name: "Boss" } }), "utf8");

    const migRes = runAppMigrations({ paths, installRoot: tmpRoot, appVersion: "1.1.0" });
    assert.equal(migRes.ok, true);
    assert.equal(migRes.schemaVersion, 3);
    assert.equal(migRes.applied.length, 1);
    assert.equal(migRes.applied[0].version, 3);

    const updatedSettings = JSON.parse(fs.readFileSync(paths.settings, "utf8"));
    assert.equal(updatedSettings._schemaVersion, 3);
    assert.equal(updatedSettings.ragMemoryEnabled, true);

    const backupDirs = fs.readdirSync(paths.backups).filter((d) => d.startsWith("v2-to-v3-"));
    assert.equal(backupDirs.length, 1);
    assert.equal(fs.existsSync(path.join(paths.backups, backupDirs[0], "delshiv_memory.db")), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
