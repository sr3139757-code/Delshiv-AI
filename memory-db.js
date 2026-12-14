// SQLite Long-Term Memory & Hybrid Vector RAG Engine using built-in node:sqlite.
// Combines Float32Array vector embeddings (Gemini gemini-embedding-001), lexical matching,
// exponential temporal decay, and spaced-repetition reinforcement across facts, summaries, and chats.
import fs from "fs";
import path from "path";
import { DatabaseSync } from "node:sqlite";
import { redact } from "./report-generator.js";
import { GEMINI_MODELS } from "./shared-utils.js";
import {
  DEFAULT_EMBEDDING_DIMS,
  DEFAULT_EMBEDDING_MODEL,
  computeHybridRagScore,
  computeTemporalDecay,
  cosineSimilarity,
  createQueryEmbeddingCache,
  deserializeVector,
  hashMemoryText,
  normalizeVector,
  serializeVector,
} from "./src/memory/vectorStore.js";
import { buildBm25Index } from "./src/memory/bm25.js";
import { findDuplicateGroups, reinforcedImportance } from "./src/memory/consolidate.js";

const VALID_CATEGORIES = new Set(["preference", "project", "person", "routine", "decision", "task", "general"]);

function isValidLuhn(digits) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function sanitizeForMemory(text) {
  let out = redact(String(text ?? ""), { redactEmails: false });
  out = out
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]")
    .replace(/\b(?:otp|pin|cvv|cvc)\s*(?:is|:|=)\s*\d{4,8}\b/gi, "[REDACTED_OTP_PIN]")
    .replace(/\b(?:\d{4}[ -]){3}\d{4}\b/g, "[REDACTED_CARD]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => {
      const digits = m.replace(/\D/g, "");
      if (digits.length >= 13 && digits.length <= 19 && isValidLuhn(digits)) {
        return "[REDACTED_CARD_OR_ACCOUNT]";
      }
      return m;
    });
  return out.trim();
}

export function createMemoryDb({
  dbPath,
  log = () => {},
  apiEndpoint = "",
  getApiKey = () => "",
  embeddingModel = DEFAULT_EMBEDDING_MODEL,
  embeddingDims = DEFAULT_EMBEDDING_DIMS,
  embedFn = null,
  fetchImpl = globalThis.fetch,
  minRequestIntervalMs = 2500,
  minEmbedIntervalMs = 150,
} = {}) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  let closed = false;
  const summarizingSessions = new Set();
  let lastRequestTime = 0;
  let lastEmbedRequestTime = 0;
  let rateLimitCooldownUntil = 0;
  let backfillRunning = false;

  const queryCache = createQueryEmbeddingCache({ maxEntries: 128, ttlMs: 10 * 60 * 1000 });
  // In-memory hot vector index synchronized with SQLite memory_vectors table:
  // key = `${sourceType}:${sourceId}` -> { vector: Float32Array, contentHash, model, dims, updatedAt }
  const vectorIndex = new Map();
  const pendingEmbedQueue = new Map();
  let flushTimer = null;

  function resolveApiKey(explicitKey = "") {
    const direct = String(explicitKey || "").trim();
    if (direct) return direct;
    try {
      return typeof getApiKey === "function" ? String(getApiKey() || "").trim() : "";
    } catch {
      return "";
    }
  }

  async function requestWithRateLimitAndBackoff(url, fetchOpts, {
    model = "",
    action = "memory-api",
    maxRetries = 2,
    initialDelayMs = 1500,
    maxDelayMs = 8000,
    timeoutMs = 8000,
    isEmbedding = false,
  } = {}) {
    const minSpacing = isEmbedding ? minEmbedIntervalMs : minRequestIntervalMs;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (closed) return null;

      // 1. Client-side Rate Limit Throttling: respect cooldown on 429
      const now = Date.now();
      if (rateLimitCooldownUntil > now) {
        const cooldownRemaining = rateLimitCooldownUntil - now;
        await new Promise((r) => setTimeout(r, Math.min(cooldownRemaining, 4000)));
      }

      // Enforce minimum spacing between client calls to avoid spiking server limits
      const lastTs = isEmbedding ? lastEmbedRequestTime : lastRequestTime;
      const elapsed = Date.now() - lastTs;
      if (elapsed < minSpacing) {
        await new Promise((r) => setTimeout(r, minSpacing - elapsed));
      }

      try {
        const markTs = Date.now();
        if (isEmbedding) lastEmbedRequestTime = markTs;
        else lastRequestTime = markTs;

        const attemptSignal = AbortSignal.timeout(timeoutMs);
        const res = await fetchImpl(url, { ...fetchOpts, signal: attemptSignal });

        if (res.ok) {
          return res;
        }

        if (res.status === 404) {
          return null;
        }

        if (res.status === 429) {
          let retryAfterMs = 0;
          const retryHeader = res.headers?.get ? res.headers.get("retry-after") : null;
          if (retryHeader) {
            const parsedSeconds = Number(retryHeader);
            if (Number.isFinite(parsedSeconds)) {
              retryAfterMs = parsedSeconds * 1000;
            } else {
              const parsedDate = Date.parse(retryHeader);
              if (Number.isFinite(parsedDate)) retryAfterMs = Math.max(0, parsedDate - Date.now());
            }
          }

          const jitter = Math.floor(Math.random() * 250);
          const computedDelay = Math.min(maxDelayMs, initialDelayMs * Math.pow(2, attempt) + jitter);
          const waitDelay = Math.max(retryAfterMs, computedDelay);

          rateLimitCooldownUntil = Date.now() + waitDelay;
          if (attempt < maxRetries) {
            await new Promise((r) => setTimeout(r, waitDelay));
            continue;
          }
          return null;
        }

        if (res.status >= 500) {
          const delay = Math.min(maxDelayMs, initialDelayMs * Math.pow(2, attempt));
          if (attempt < maxRetries) {
            await new Promise((r) => setTimeout(r, delay));
            continue;
          }
          return null;
        }

        return null;
      } catch (err) {
        const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted/i.test(err?.message || "");
        if (isTimeout) {
          return null;
        }
        if (attempt < maxRetries) {
          const delay = Math.min(maxDelayMs, initialDelayMs * Math.pow(2, attempt));
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }
        return null;
      }
    }
    return null;
  }

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_session ON chat_messages(session_id, id);

    CREATE TABLE IF NOT EXISTS session_summaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT UNIQUE NOT NULL,
      summary TEXT NOT NULL,
      msg_count INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memory_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fact TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      importance INTEGER NOT NULL DEFAULT 3,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      access_count INTEGER NOT NULL DEFAULT 0,
      last_accessed_at TEXT
    );

    -- Index of the user's own files: names, folders, types and dates only. File contents are never stored here.
    CREATE TABLE IF NOT EXISTS file_index (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_path TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      folder TEXT NOT NULL,
      extension TEXT NOT NULL DEFAULT '',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      modified_at TEXT NOT NULL,
      indexed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_file_index_name ON file_index(name);

    CREATE TABLE IF NOT EXISTS memory_vectors (
      source_type TEXT NOT NULL,
      source_id INTEGER NOT NULL,
      content_hash TEXT NOT NULL,
      model TEXT NOT NULL,
      dims INTEGER NOT NULL,
      embedding BLOB NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (source_type, source_id)
    );
    CREATE INDEX IF NOT EXISTS idx_memory_vectors_type ON memory_vectors(source_type);
  `);

  // Safe schema evolution for pre-existing v1/v2 databases
  try {
    const memCols = new Set(db.prepare("PRAGMA table_info(memories)").all().map((c) => c.name));
    if (!memCols.has("access_count")) {
      db.exec("ALTER TABLE memories ADD COLUMN access_count INTEGER NOT NULL DEFAULT 0;");
    }
    if (!memCols.has("last_accessed_at")) {
      db.exec("ALTER TABLE memories ADD COLUMN last_accessed_at TEXT;");
    }
    const verRow = db.prepare("PRAGMA user_version").get();
    const dbVer = Number(verRow?.user_version || 0);
    if (dbVer < 3) {
      db.exec("PRAGMA user_version = 3;");
    }
  } catch (err) {
    log("memory-db schema-upgrade", err);
  }

  const insertMsg = db.prepare("INSERT INTO chat_messages (session_id, role, text, created_at) VALUES (?, ?, ?, ?)");
  const selectLatestMsgs = db.prepare("SELECT id, session_id, role, text, created_at FROM chat_messages ORDER BY id DESC LIMIT ?");
  const selectSessionMsgs = db.prepare("SELECT id, session_id, role, text, created_at FROM chat_messages WHERE session_id = ? ORDER BY id ASC");
  const selectSessionMsgIds = db.prepare("SELECT id FROM chat_messages WHERE session_id = ?");
  const deleteSessionMsgsStmt = db.prepare("DELETE FROM chat_messages WHERE session_id = ?");
  const deleteSessionSummaryStmt = db.prepare("DELETE FROM session_summaries WHERE session_id = ?");
  const selectSessionsMeta = db.prepare(`
    SELECT
      m.session_id AS sessionId,
      COUNT(*) AS messageCount,
      MIN(m.created_at) AS startedAt,
      MAX(m.created_at) AS lastMessageAt,
      (SELECT text FROM chat_messages c1 WHERE c1.session_id = m.session_id AND c1.role = 'user' ORDER BY c1.id ASC LIMIT 1) AS firstUserText,
      (SELECT text FROM chat_messages c2 WHERE c2.session_id = m.session_id ORDER BY c2.id DESC LIMIT 1) AS lastText,
      s.summary AS summary
    FROM chat_messages m
    LEFT JOIN session_summaries s ON s.session_id = m.session_id
    GROUP BY m.session_id
    ORDER BY MAX(m.id) DESC
    LIMIT ?
  `);
  const countSessionMsgs = db.prepare("SELECT COUNT(*) AS cnt FROM chat_messages WHERE session_id = ?");
  const countAllMsgs = db.prepare("SELECT COUNT(*) AS cnt FROM chat_messages");
  const upsertSummary = db.prepare(`
    INSERT INTO session_summaries (session_id, summary, msg_count, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET summary = excluded.summary, msg_count = excluded.msg_count, updated_at = excluded.updated_at
  `);
  const selectSummaryRow = db.prepare("SELECT id, session_id, summary, msg_count, updated_at FROM session_summaries WHERE session_id = ?");
  const selectRecentSummaries = db.prepare(
    "SELECT id, session_id, summary, msg_count, updated_at FROM session_summaries WHERE session_id != ? ORDER BY updated_at DESC, id DESC LIMIT ?"
  );
  const selectAllSummaries = db.prepare(
    "SELECT id, session_id, summary, msg_count, updated_at FROM session_summaries ORDER BY updated_at DESC, id DESC"
  );
  const insertAudit = db.prepare("INSERT INTO memory_audit_log (action, detail, created_at) VALUES (?, ?, ?)");
  const pruneAudit = db.prepare("DELETE FROM memory_audit_log WHERE id NOT IN (SELECT id FROM memory_audit_log ORDER BY id DESC LIMIT 1000)");
  const selectAudit = db.prepare("SELECT id, action, detail, created_at FROM memory_audit_log ORDER BY id DESC LIMIT ?");

  const insertFact = db.prepare(
    "INSERT INTO memories (fact, category, importance, created_at, updated_at, access_count, last_accessed_at) VALUES (?, ?, ?, ?, ?, 0, NULL)"
  );
  const updateFactStmt = db.prepare("UPDATE memories SET fact = ?, category = ?, importance = ?, updated_at = ? WHERE id = ?");
  const touchFactAccessStmt = db.prepare(
    "UPDATE memories SET access_count = COALESCE(access_count, 0) + 1, last_accessed_at = ? WHERE id = ?"
  );
  const updateImportanceStmt = db.prepare(
    "UPDATE memories SET importance = ?, updated_at = ? WHERE id = ?"
  );
  const deleteFactStmt = db.prepare("DELETE FROM memories WHERE id = ?");
  const selectFactById = db.prepare(
    "SELECT id, fact, category, importance, created_at, updated_at, COALESCE(access_count, 0) AS access_count, last_accessed_at FROM memories WHERE id = ?"
  );
  const selectAllFacts = db.prepare(
    "SELECT id, fact, category, importance, created_at, updated_at, COALESCE(access_count, 0) AS access_count, last_accessed_at FROM memories ORDER BY importance DESC, id DESC"
  );
  const selectPastRecent = db.prepare("SELECT id, session_id, role, text, created_at FROM chat_messages WHERE session_id != ? ORDER BY id DESC LIMIT ?");
  const selectPastPool = db.prepare("SELECT id, session_id, role, text, created_at FROM chat_messages WHERE session_id != ? ORDER BY id DESC LIMIT ?");
  const selectRecentIndexableMsgs = db.prepare("SELECT id, session_id, role, text, created_at FROM chat_messages ORDER BY id DESC LIMIT ?");
  const searchPastLike = db.prepare("SELECT id, session_id, role, text, created_at FROM chat_messages WHERE session_id != ? AND LOWER(text) LIKE ? ORDER BY id DESC LIMIT ?");

  const upsertVectorStmt = db.prepare(`
    INSERT INTO memory_vectors (source_type, source_id, content_hash, model, dims, embedding, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_type, source_id) DO UPDATE SET
      content_hash = excluded.content_hash,
      model = excluded.model,
      dims = excluded.dims,
      embedding = excluded.embedding,
      updated_at = excluded.updated_at
  `);
  const deleteVectorStmt = db.prepare("DELETE FROM memory_vectors WHERE source_type = ? AND source_id = ?");
  const selectAllVectorsStmt = db.prepare("SELECT source_type, source_id, content_hash, model, dims, embedding, updated_at FROM memory_vectors");

  // Warm in-memory vector cache on DB initialization
  try {
    const storedVectors = selectAllVectorsStmt.all();
    for (const row of storedVectors) {
      const vec = deserializeVector(row.embedding);
      if (vec && vec.length === Number(row.dims)) {
        vectorIndex.set(`${row.source_type}:${row.source_id}`, {
          vector: vec,
          contentHash: row.content_hash,
          model: row.model,
          dims: Number(row.dims),
          updatedAt: row.updated_at,
        });
      }
    }
  } catch (err) {
    log("memory-db vector-warmup", err);
  }

  let auditWrites = 0;

  function ensureOpen() {
    if (closed) throw new Error("Memory database is closed.");
  }

  function audit(action, detail) {
    if (closed) return;
    try {
      insertAudit.run(String(action), String(detail).slice(0, 300), new Date().toISOString());
      auditWrites += 1;
      if (auditWrites % 50 === 0) pruneAudit.run();
    } catch (err) {
      log("memory-db audit", err);
    }
  }

  const SENSITIVE_RE = /\b(?:password|passwd)\s*(?:is|:|=)\s*\S+|\b(?:otp|cvv|cvc)\s*(?:is|:|=)?\s*\d+|\b(?:credit\s+card|debit\s+card|bank\s+account|ifsc|private\s+key|secret\s+key)\b|\b(?:api[_ ]?key)\s*(?:is|:|=)\s*\S+/i;
  const TRIVIAL_RE = /^(hi|hello|hey|namaste|ok|okay|thanks|thank you|bye|good morning|good night|time kya hai|what time is it)\W*$/i;
  const toks = (s) => (String(s || "").toLowerCase().match(/[a-z0-9\u0900-\u097f]{3,}/g) || []);
  const escapeRegex = (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  function isIndexableMessage(text) {
    const t = String(text || "").trim();
    return t.length >= 12 && !TRIVIAL_RE.test(t) && !SENSITIVE_RE.test(t);
  }

  function saveVectorRecord(sourceType, sourceId, text, rawValues) {
    if (closed) return false;
    const normVec = normalizeVector(rawValues);
    if (!normVec) return false;
    const contentHash = hashMemoryText(text);
    const now = new Date().toISOString();
    const blob = serializeVector(normVec);
    upsertVectorStmt.run(sourceType, Number(sourceId), contentHash, embeddingModel, normVec.length, blob, now);
    vectorIndex.set(`${sourceType}:${Number(sourceId)}`, {
      vector: normVec,
      contentHash,
      model: embeddingModel,
      dims: normVec.length,
      updatedAt: now,
    });
    return true;
  }

  function removeVectorRecord(sourceType, sourceId) {
    if (closed) return;
    const idNum = Number(sourceId);
    try {
      deleteVectorStmt.run(sourceType, idNum);
    } catch { /* non-fatal */ }
    vectorIndex.delete(`${sourceType}:${idNum}`);
  }

  function hasFreshVector(sourceType, sourceId, text) {
    const entry = vectorIndex.get(`${sourceType}:${Number(sourceId)}`);
    if (!entry || entry.model !== embeddingModel) return false;
    return entry.contentHash === hashMemoryText(text);
  }

  // ───────── Gemini Embeddings Client (Single + Batch) ─────────
  async function embedText(text, { taskType = "RETRIEVAL_QUERY", title = "", apiKey = "" } = {}) {
    if (closed) return null;
    const clean = String(text || "").trim().slice(0, 6000);
    if (!clean) return null;

    if (taskType === "RETRIEVAL_QUERY") {
      const cached = queryCache.get(clean, embeddingModel, embeddingDims);
      if (cached) return cached;
    }

    if (typeof embedFn === "function") {
      try {
        const customVals = await embedFn(clean, { taskType, title, model: embeddingModel, dims: embeddingDims });
        const vec = normalizeVector(customVals);
        if (vec && taskType === "RETRIEVAL_QUERY") {
          queryCache.set(clean, vec, embeddingModel, vec.length);
        }
        return vec;
      } catch (err) {
        log("memory-db custom-embed", err);
        return null;
      }
    }

    const key = resolveApiKey(apiKey);
    if (!key) return null;

    const endpointBase = apiEndpoint ? apiEndpoint.replace(/\/+$/, "") : "https://generativelanguage.googleapis.com/v1beta";
    const modelName = embeddingModel.startsWith("models/") ? embeddingModel : `models/${embeddingModel}`;
    const shortModel = embeddingModel.replace(/^models\//, "");
    const url = `${endpointBase}/models/${encodeURIComponent(shortModel)}:embedContent`;

    const payload = {
      model: modelName,
      content: { parts: [{ text: clean }] },
      taskType,
      outputDimensionality: embeddingDims,
    };
    if (title && taskType === "RETRIEVAL_DOCUMENT") {
      payload.title = String(title).slice(0, 120);
    }

    try {
      const res = await requestWithRateLimitAndBackoff(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(payload),
      }, {
        model: shortModel,
        action: "embedContent",
        timeoutMs: 6000,
        maxRetries: 1,
        initialDelayMs: 800,
        isEmbedding: true,
      });

      if (!res || !res.ok) return null;
      const data = await res.json();
      const values = data?.embedding?.values;
      const vec = normalizeVector(values);
      if (vec && taskType === "RETRIEVAL_QUERY") {
        queryCache.set(clean, vec, embeddingModel, vec.length);
      }
      return vec;
    } catch (err) {
      log("memory-db embedText", err);
      return null;
    }
  }

  async function embedBatch(items, { apiKey = "" } = {}) {
    if (closed || !Array.isArray(items) || items.length === 0) return [];

    if (typeof embedFn === "function") {
      const out = [];
      for (const item of items) {
        try {
          const vals = await embedFn(item.text, {
            taskType: item.taskType || "RETRIEVAL_DOCUMENT",
            title: item.title || "",
            model: embeddingModel,
            dims: embeddingDims,
          });
          out.push(normalizeVector(vals));
        } catch {
          out.push(null);
        }
      }
      return out;
    }

    const key = resolveApiKey(apiKey);
    if (!key) return items.map(() => null);

    const endpointBase = apiEndpoint ? apiEndpoint.replace(/\/+$/, "") : "https://generativelanguage.googleapis.com/v1beta";
    const modelName = embeddingModel.startsWith("models/") ? embeddingModel : `models/${embeddingModel}`;
    const shortModel = embeddingModel.replace(/^models\//, "");
    const url = `${endpointBase}/models/${encodeURIComponent(shortModel)}:batchEmbedContents`;

    const requests = items.map((item) => {
      const req = {
        model: modelName,
        content: { parts: [{ text: String(item.text || "").trim().slice(0, 6000) }] },
        taskType: item.taskType || "RETRIEVAL_DOCUMENT",
        outputDimensionality: embeddingDims,
      };
      if (item.title && req.taskType === "RETRIEVAL_DOCUMENT") {
        req.title = String(item.title).slice(0, 120);
      }
      return req;
    });

    try {
      const res = await requestWithRateLimitAndBackoff(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ requests }),
      }, {
        model: shortModel,
        action: "batchEmbedContents",
        timeoutMs: 10000,
        maxRetries: 2,
        initialDelayMs: 1200,
        isEmbedding: true,
      });

      if (!res || !res.ok) return items.map(() => null);
      const data = await res.json();
      const embeddings = Array.isArray(data?.embeddings) ? data.embeddings : [];
      return items.map((_, idx) => normalizeVector(embeddings[idx]?.values));
    } catch (err) {
      log("memory-db embedBatch", err);
      return items.map(() => null);
    }
  }

  // Background non-blocking embedding queue so writes stay instantaneous
  function enqueueEmbedding(sourceType, sourceId, text, title = "", apiKey = "") {
    if (closed || !text) return;
    if (hasFreshVector(sourceType, sourceId, text)) return;
    pendingEmbedQueue.set(`${sourceType}:${Number(sourceId)}`, {
      sourceType,
      sourceId: Number(sourceId),
      text: String(text).slice(0, 6000),
      title,
      apiKey,
    });
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void flushPendingEmbeddings();
      }, 250);
      if (typeof flushTimer.unref === "function") flushTimer.unref();
    }
  }

  async function flushPendingEmbeddings(explicitApiKey = "") {
    if (closed || pendingEmbedQueue.size === 0) return 0;
    const batch = [...pendingEmbedQueue.values()].slice(0, 32);
    const key = resolveApiKey(explicitApiKey || batch.find((b) => b.apiKey)?.apiKey || "");
    if (!key && typeof embedFn !== "function") return 0;

    for (const item of batch) {
      pendingEmbedQueue.delete(`${item.sourceType}:${item.sourceId}`);
    }

    const vectors = await embedBatch(batch, { apiKey: key });
    let savedCount = 0;
    for (let i = 0; i < batch.length; i++) {
      const vec = vectors[i];
      const item = batch[i];
      if (vec && !closed) {
        if (saveVectorRecord(item.sourceType, item.sourceId, item.text, vec)) {
          savedCount++;
        }
      }
    }
    if (pendingEmbedQueue.size > 0 && !closed && !flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void flushPendingEmbeddings(key);
      }, 400);
      if (typeof flushTimer.unref === "function") flushTimer.unref();
    }
    return savedCount;
  }

  // ───────── Chat Messages & Session Summaries ─────────
  function saveMessage({ sessionId, role, text, apiKey = "" }) {
    ensureOpen();
    const sid = String(sessionId || "default").trim();
    const r = role === "model" || role === "bot" || role === "assistant" ? "model" : "user";
    const clean = sanitizeForMemory(text).slice(0, 8000);
    if (!clean) return null;
    const now = new Date().toISOString();
    const info = insertMsg.run(sid, r, clean, now);
    const id = Number(info.lastInsertRowid);
    if (isIndexableMessage(clean)) {
      enqueueEmbedding("message", id, `${r === "user" ? "User" : "Assistant"}: ${clean}`, `Chat turn (${sid})`, apiKey);
    }
    return { id, sessionId: sid, role: r, text: clean, createdAt: now };
  }

  function getRecentMessages(limit = 16) {
    ensureOpen();
    const n = Math.min(50, Math.max(1, Math.floor(Number(limit) || 16)));
    return selectLatestMsgs.all(n).reverse();
  }

  function shouldAutoSummarize(sessionId) {
    if (closed) return false;
    const sid = String(sessionId || "");
    if (!sid || summarizingSessions.has(sid)) return false;
    const count = Number(countSessionMsgs.get(sid)?.cnt || 0);
    if (count < 12) return false;
    const prev = selectSummaryRow.get(sid);
    const prevCount = prev ? Number(prev.msg_count) : 0;
    return count - prevCount >= 12;
  }

  async function summarizeSession({ sessionId, apiKey = "" } = {}) {
    if (closed) return null;
    const sid = String(sessionId || "").trim();
    if (!sid || summarizingSessions.has(sid)) return null;
    summarizingSessions.add(sid);
    const key = resolveApiKey(apiKey);
    try {
      const msgs = selectSessionMsgs.all(sid);
      if (msgs.length < 2) return null;

      const transcript = msgs.slice(-30).map((m) => `${m.role === "user" ? "BOSS" : "Delshiv"}: ${m.text}`).join("\n").slice(0, 12000);
      let summary = "";

      if (key) {
        const prompt = `Summarize this conversation session in 2-4 concise sentences (key topics, tasks done, decisions, and pending follow-ups). Do not include any passwords or keys.\n\n${transcript}`;
        for (const model of GEMINI_MODELS) {
          try {
            const endpointBase = apiEndpoint ? apiEndpoint.replace(/\/+$/, "") : "https://generativelanguage.googleapis.com/v1beta";
            const url = `${endpointBase}/models/${encodeURIComponent(model)}:generateContent`;
            const res = await requestWithRateLimitAndBackoff(url, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-goog-api-key": key },
              body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2 } }),
            }, { model, action: "summarizeSession", timeoutMs: 8000 });

            if (!res || !res.ok) continue;
            const data = await res.json();
            summary = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
            if (summary) break;
          } catch (err) {
            log(`memory-db summarize (${model})`, err);
          }
        }
      }

      if (closed) return null;
      if (!summary) {
        const userTopics = msgs.filter((m) => m.role === "user").slice(-4).map((m) => m.text.slice(0, 80));
        summary = `Session (${msgs.length} messages): BOSS discussed ${userTopics.join("; ")}.`;
      }

      const cleanSummary = sanitizeForMemory(summary).slice(0, 1000);
      const now = new Date().toISOString();
      upsertSummary.run(sid, cleanSummary, msgs.length, now);
      const summaryRow = selectSummaryRow.get(sid);
      if (summaryRow?.id) {
        enqueueEmbedding("summary", summaryRow.id, cleanSummary, `Session summary ${sid}`, key);
      }
      audit("session_summary", `${sid} (${msgs.length} msgs)`);
      return { id: summaryRow?.id || null, sessionId: sid, summary: cleanSummary, msgCount: msgs.length, updatedAt: now };
    } finally {
      summarizingSessions.delete(sid);
    }
  }

  function getRecentSummaries(limit = 5, excludeSessionId = "") {
    ensureOpen();
    const n = Math.min(10, Math.max(1, Math.floor(Number(limit) || 5)));
    return selectRecentSummaries.all(String(excludeSessionId || ""), n);
  }

  function listChatSessions(limit = 50) {
    ensureOpen();
    const n = Math.min(200, Math.max(1, Math.floor(Number(limit) || 50)));
    return selectSessionsMeta.all(n).map((row) => {
      const titleSource = String(row.firstUserText || row.lastText || row.summary || "Conversation").trim();
      return {
        sessionId: row.sessionId,
        title: titleSource.length > 72 ? `${titleSource.slice(0, 72)}...` : titleSource,
        preview: String(row.lastText || "").slice(0, 120),
        summary: row.summary || "",
        messageCount: Number(row.messageCount) || 0,
        startedAt: row.startedAt,
        lastMessageAt: row.lastMessageAt,
      };
    });
  }

  function getSessionMessages(sessionId) {
    ensureOpen();
    const sid = String(sessionId || "").trim();
    if (!sid) return [];
    return selectSessionMsgs.all(sid);
  }

  function deleteChatSession(sessionId) {
    ensureOpen();
    const sid = String(sessionId || "").trim();
    if (!sid) return { ok: false, deletedMessages: 0 };
    const msgIds = selectSessionMsgIds.all(sid);
    for (const row of msgIds) {
      removeVectorRecord("message", row.id);
    }
    const sumRow = selectSummaryRow.get(sid);
    if (sumRow) {
      removeVectorRecord("summary", sumRow.id);
    }
    const msgInfo = deleteSessionMsgsStmt.run(sid);
    deleteSessionSummaryStmt.run(sid);
    audit("delete_chat_session", `${sid} (${msgInfo.changes || 0} msgs removed)`);
    return { ok: true, sessionId: sid, deletedMessages: Number(msgInfo.changes) || 0 };
  }

  function close() {
    if (closed) return;
    closed = true;
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    pendingEmbedQueue.clear();
    try { db.exec("PRAGMA wal_checkpoint(TRUNCATE);"); } catch { /* non-fatal */ }
    try { db.close(); } catch (err) { log("memory-db close", err); }
  }

  function snapshotTo(destPath) {
    ensureOpen();
    const target = path.resolve(String(destPath || ""));
    if (!target) throw new Error("snapshotTo requires a destination path.");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) fs.unlinkSync(target);
    try {
      const escaped = target.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}';`);
    } catch (err) {
      try { db.exec("PRAGMA wal_checkpoint(TRUNCATE);"); } catch { /* non-fatal */ }
      if (fs.existsSync(dbPath)) {
        fs.copyFileSync(dbPath, target);
      } else {
        throw err;
      }
    }
    return { ok: true, path: target };
  }

  // ───────── Long-Term Facts (Semantic Dedup + Vector Indexing + CRUD) ─────────
  function saveOrUpdateFact({ fact, category = "general", importance = 3, replacesTopic = "", apiKey = "", precomputedVector = null } = {}) {
    ensureOpen();
    const rawFact = String(fact || "");
    if (SENSITIVE_RE.test(rawFact)) return { skipped: true, reason: "Empty or sensitive" };
    const clean = sanitizeForMemory(rawFact).slice(0, 400);
    if (clean.length < 4 || SENSITIVE_RE.test(clean)) return { skipped: true, reason: "Empty or sensitive" };
    const catLower = String(category || "general").toLowerCase().trim();
    const cat = VALID_CATEGORIES.has(catLower) ? catLower : "general";
    const imp = Math.min(5, Math.max(1, Math.round(Number(importance) || 3)));
    const all = selectAllFacts.all();
    const newToks = new Set(toks(clean));
    const topic = String(replacesTopic || "").trim();
    const topicRe = topic.length >= 4 ? new RegExp(`\\b${escapeRegex(topic)}\\b`, "i") : null;
    const candidateVec = precomputedVector instanceof Float32Array ? precomputedVector : normalizeVector(precomputedVector);

    for (const row of all) {
      if (row.fact.toLowerCase() === clean.toLowerCase()) {
        if (candidateVec) saveVectorRecord("fact", row.id, row.fact, candidateVec);
        else enqueueEmbedding("fact", row.id, `[${row.category}] ${row.fact}`, `Memory (${row.category})`, apiKey);
        return { item: row, duplicate: true };
      }
      const oldSet = new Set(toks(row.fact));
      let intersection = 0;
      for (const t of oldSet) {
        if (newToks.has(t)) intersection++;
      }
      const unionSize = new Set([...oldSet, ...newToks]).size;
      const jaccard = intersection / Math.max(1, unionSize);
      const minLen = Math.min(oldSet.size, newToks.size);
      const topicHit = topicRe ? topicRe.test(row.fact) : false;

      // Semantic deduplication: consolidate near-identical meaning within the same category
      let semanticHit = false;
      if (candidateVec && row.category === cat) {
        const existingVec = vectorIndex.get(`fact:${row.id}`)?.vector;
        if (existingVec && existingVec.length === candidateVec.length) {
          const sim = cosineSimilarity(candidateVec, existingVec);
          if (sim >= 0.90) semanticHit = true;
        }
      }

      if ((minLen >= 3 && jaccard >= 0.65) || topicHit || semanticHit) {
        const now = new Date().toISOString();
        updateFactStmt.run(clean, cat, imp, now, row.id);
        if (candidateVec) {
          saveVectorRecord("fact", row.id, `[${cat}] ${clean}`, candidateVec);
        } else {
          enqueueEmbedding("fact", row.id, `[${cat}] ${clean}`, `Memory (${cat})`, apiKey);
        }
        audit("memory_update", `#${row.id}: ${clean}`);
        return { item: { ...row, fact: clean, category: cat, importance: imp, updated_at: now }, updated: true };
      }
    }

    const now = new Date().toISOString();
    const info = insertFact.run(clean, cat, imp, now, now);
    const createdId = Number(info.lastInsertRowid);
    if (candidateVec) {
      saveVectorRecord("fact", createdId, `[${cat}] ${clean}`, candidateVec);
    } else {
      enqueueEmbedding("fact", createdId, `[${cat}] ${clean}`, `Memory (${cat})`, apiKey);
    }
    const created = {
      id: createdId,
      fact: clean,
      category: cat,
      importance: imp,
      created_at: now,
      updated_at: now,
      access_count: 0,
      last_accessed_at: null,
    };
    audit("memory_save", `#${created.id} [${cat}:${imp}]: ${clean}`);
    return { item: created, created: true };
  }

  async function saveOrUpdateFactAsync({ fact, category = "general", importance = 3, replacesTopic = "", apiKey = "" } = {}) {
    ensureOpen();
    const rawFact = String(fact || "");
    if (SENSITIVE_RE.test(rawFact)) return { skipped: true, reason: "Empty or sensitive" };
    const clean = sanitizeForMemory(rawFact).slice(0, 400);
    if (clean.length < 4 || SENSITIVE_RE.test(clean)) return { skipped: true, reason: "Empty or sensitive" };
    const catLower = String(category || "general").toLowerCase().trim();
    const cat = VALID_CATEGORIES.has(catLower) ? catLower : "general";

    const vec = await embedText(`[${cat}] ${clean}`, {
      taskType: "RETRIEVAL_DOCUMENT",
      title: `Memory (${cat})`,
      apiKey,
    });
    if (closed) return { skipped: true, reason: "Database closed" };
    return saveOrUpdateFact({ fact: clean, category: cat, importance, replacesTopic, apiKey, precomputedVector: vec });
  }

  async function autoExtractMemory({ userText, assistantText = "", apiKey = "" } = {}) {
    if (closed) return { saved: false };
    const rawUser = String(userText || "").trim();
    if (!rawUser || rawUser.length < 14 || TRIVIAL_RE.test(rawUser) || SENSITIVE_RE.test(rawUser)) return { saved: false };
    const key = resolveApiKey(apiKey);
    if (!key) return { saved: false };

    const safeUser = sanitizeForMemory(rawUser).slice(0, 600);
    const safeAssistant = sanitizeForMemory(String(assistantText || "")).slice(0, 300);
    if (!safeUser || safeUser.length < 14) return { saved: false };

    const prompt = `Analyze this conversation turn and decide if there is a durable fact worth remembering long-term (user preferences, ongoing projects, people names, routines, decisions, recurring tasks).
Do NOT save trivial greetings, one-off questions (weather/time), or any passwords/OTPs/bank/card/key info.
Return JSON:
- should_save: boolean
- fact: concise 1-sentence fact in clear English/Hinglish (empty if should_save=false)
- category: one of "preference", "project", "person", "routine", "decision", "task", "general"
- importance: integer 1 to 5
- replaces_topic: short keyword if this updates an old preference/decision, else ""

User: ${safeUser}
Assistant: ${safeAssistant}`;

    const schema = {
      type: "OBJECT",
      properties: {
        should_save: { type: "BOOLEAN" },
        fact: { type: "STRING" },
        category: { type: "STRING" },
        importance: { type: "NUMBER" },
        replaces_topic: { type: "STRING" },
      },
      required: ["should_save", "fact", "category", "importance", "replaces_topic"],
    };

    for (const model of GEMINI_MODELS) {
      try {
        const endpointBase = apiEndpoint ? apiEndpoint.replace(/\/+$/, "") : "https://generativelanguage.googleapis.com/v1beta";
        const url = `${endpointBase}/models/${encodeURIComponent(model)}:generateContent`;
        const res = await requestWithRateLimitAndBackoff(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.1, responseMimeType: "application/json", responseSchema: schema },
          }),
        }, { model, action: "autoExtractMemory", timeoutMs: 7000 });

        if (!res || !res.ok) continue;
        const data = await res.json();
        const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!parsed.should_save || !parsed.fact) return { saved: false };
        if (closed) return { saved: false };
        const resSave = await saveOrUpdateFactAsync({
          fact: parsed.fact,
          category: parsed.category,
          importance: parsed.importance,
          replacesTopic: parsed.replaces_topic,
          apiKey: key,
        });
        return { saved: !resSave.skipped && !resSave.duplicate, ...resSave };
      } catch (err) {
        log(`memory-db autoExtract (${model})`, err);
      }
    }
    return { saved: false };
  }

  // ───────── Hybrid Semantic + Lexical + Temporal Scoring Helpers ─────────
  function computeLexicalScore(queryTokens, docText, rawQuery = "") {
    if (!queryTokens.length) return 0;
    const docLower = String(docText || "").toLowerCase();
    const docToks = new Set(toks(docLower));
    let hits = 0;
    for (const qt of queryTokens) {
      if (docToks.has(qt) || (qt.length >= 4 && docLower.includes(qt))) {
        hits += 1;
      }
    }
    const coverage = hits / queryTokens.length;
    const cleanQ = String(rawQuery || "").trim().toLowerCase();
    const phraseBonus = cleanQ.length >= 5 && docLower.includes(cleanQ) ? 0.25 : 0;
    return Math.min(1, coverage + phraseBonus);
  }

  function scoreFactsInternal(allFacts, query, queryVec = null, limit = 6, { reinforceAccess = false, minScore = 0.14 } = {}) {
    if (!allFacts.length) return [];
    const n = Math.min(12, Math.max(1, Math.floor(Number(limit) || 6)));
    const qClean = String(query || "").trim();
    const qToks = [...new Set(toks(qClean))];
    const nowMs = Date.now();

    // Empty query returns highest-importance, temporally-fresh facts
    if (!qClean && !queryVec) {
      return allFacts.slice(0, n).map((row) => {
        const temporalScore = computeTemporalDecay({
          timestampIso: row.last_accessed_at || row.updated_at,
          tier: "fact",
          importance: row.importance,
          accessCount: row.access_count,
          nowMs,
        });
        return {
          ...row,
          has_vector: vectorIndex.has(`fact:${row.id}`),
          temporal_score: Number(temporalScore.toFixed(3)),
          semantic_score: null,
          rag_score: Number((0.6 * (row.importance / 5) + 0.4 * temporalScore).toFixed(3)),
          match_mode: "importance_recency",
        };
      });
    }

    let anyVectorCompared = false;
    const bm25 = buildBm25Index(
      allFacts.map((row) => ({ id: row.id, text: `${row.fact} ${row.category}` }))
    ).score(qClean);
    const scored = allFacts.map((row) => {
      const vecEntry = vectorIndex.get(`fact:${row.id}`);
      let semanticSim = null;
      if (queryVec && vecEntry?.vector && vecEntry.vector.length === queryVec.length) {
        semanticSim = cosineSimilarity(queryVec, vecEntry.vector);
        anyVectorCompared = true;
      }
      const lexicalScore = bm25.has(row.id)
        ? bm25.get(row.id)
        : computeLexicalScore(qToks, `${row.fact} ${row.category}`, qClean);
      const temporalScore = computeTemporalDecay({
        timestampIso: row.last_accessed_at || row.updated_at,
        tier: "fact",
        importance: row.importance,
        accessCount: row.access_count,
        nowMs,
      });
      const score = computeHybridRagScore({
        semanticSim,
        lexicalScore,
        temporalScore,
        importance: row.importance,
      });

      return {
        row,
        semanticSim,
        lexicalScore,
        temporalScore,
        score,
        hasVector: Boolean(vecEntry?.vector),
      };
    });

    scored.sort((a, b) => b.score - a.score || b.row.importance - a.row.importance || b.row.id - a.row.id);

    const filtered = scored.filter((item) => {
      if (item.semanticSim !== null) {
        return item.semanticSim >= 0.30 || item.lexicalScore > 0 || item.score >= minScore;
      }
      return item.lexicalScore > 0 || (!anyVectorCompared && item.score >= minScore);
    });

    const selected = (filtered.length ? filtered : scored.slice(0, Math.min(3, n))).slice(0, n);

    if (reinforceAccess && !closed) {
      const nowIso = new Date().toISOString();
      for (const s of selected) {
        if ((s.semanticSim !== null && s.semanticSim >= 0.45) || s.lexicalScore >= 0.34) {
          try {
            touchFactAccessStmt.run(nowIso, s.row.id);
            s.row.access_count = (Number(s.row.access_count) || 0) + 1;
            s.row.last_accessed_at = nowIso;
            const nextImp = reinforcedImportance(s.row.importance, { recalledCount: s.row.access_count });
            if (nextImp !== Number(s.row.importance)) {
              updateImportanceStmt.run(nextImp, nowIso, s.row.id);
              audit("memory_reinforce", `#${s.row.id} importance ${s.row.importance} -> ${nextImp}`);
              s.row.importance = nextImp;
            }
          } catch (err) {
            log("memory-db reinforce", err);
          }
        }
      }
    }

    return selected.map((s) => ({
      ...s.row,
      has_vector: s.hasVector,
      semantic_score: s.semanticSim !== null ? Number(s.semanticSim.toFixed(3)) : null,
      lexical_score: Number(s.lexicalScore.toFixed(3)),
      temporal_score: Number(s.temporalScore.toFixed(3)),
      rag_score: Number(s.score.toFixed(3)),
      match_mode: s.semanticSim !== null ? "hybrid_vector" : "lexical_temporal",
    }));
  }

  function retrieveRelevantMemories(query, limit = 6) {
    ensureOpen();
    const all = selectAllFacts.all();
    if (!all.length) return [];
    const qClean = String(query || "").trim();
    const cachedVec = qClean ? queryCache.get(qClean, embeddingModel, embeddingDims) : null;
    return scoreFactsInternal(all, qClean, cachedVec, limit, { reinforceAccess: false });
  }

  async function retrieveRelevantMemoriesAsync(query, { limit = 6, apiKey = "", reinforceAccess = true } = {}) {
    ensureOpen();
    const all = selectAllFacts.all();
    if (!all.length) return [];
    const qClean = String(query || "").trim();
    const queryVec = qClean ? await embedText(qClean, { taskType: "RETRIEVAL_QUERY", apiKey }) : null;
    if (closed) return [];
    return scoreFactsInternal(all, qClean, queryVec, limit, { reinforceAccess });
  }

  function scoreSummariesInternal(summaries, query, queryVec = null, limit = 3) {
    if (!summaries.length) return [];
    const n = Math.min(8, Math.max(1, Math.floor(Number(limit) || 3)));
    const qClean = String(query || "").trim();
    const qToks = [...new Set(toks(qClean))];
    const nowMs = Date.now();

    if (!qClean && !queryVec) {
      return summaries.slice(0, n);
    }

    const scored = summaries.map((row) => {
      const vecEntry = vectorIndex.get(`summary:${row.id}`);
      const semanticSim =
        queryVec && vecEntry?.vector && vecEntry.vector.length === queryVec.length
          ? cosineSimilarity(queryVec, vecEntry.vector)
          : null;
      const lexicalScore = computeLexicalScore(qToks, row.summary, qClean);
      const temporalScore = computeTemporalDecay({
        timestampIso: row.updated_at,
        tier: "summary",
        importance: 3,
        nowMs,
      });
      const score = computeHybridRagScore({
        semanticSim,
        lexicalScore,
        temporalScore,
        importance: 3,
      });
      return { row, semanticSim, lexicalScore, temporalScore, score };
    });

    scored.sort((a, b) => b.score - a.score || b.row.id - a.row.id);
    return scored
      .filter((s) => (s.semanticSim !== null && s.semanticSim >= 0.32) || s.lexicalScore > 0 || s.temporalScore >= 0.75)
      .slice(0, n)
      .map((s) => ({
        ...s.row,
        semantic_score: s.semanticSim !== null ? Number(s.semanticSim.toFixed(3)) : null,
        temporal_score: Number(s.temporalScore.toFixed(3)),
        rag_score: Number(s.score.toFixed(3)),
      }));
  }

  function scorePastChatsInternal(query, queryVec = null, { excludeSessionId = "", limit = 8 } = {}) {
    const n = Math.min(15, Math.max(1, Math.floor(Number(limit) || 8)));
    const excl = String(excludeSessionId || "");
    const qClean = String(query || "").trim();
    const qToks = [...new Set(toks(qClean))];
    const askingAboutHistory = /\b(pichli|purani|previous|last|earlier|yesterday|kal|chat|baat|bola|kaha|bataya|remember|discussed)\b/i.test(qClean);
    const nowMs = Date.now();

    const candidateMap = new Map();
    for (const tok of qToks.slice(0, 5)) {
      const escapedTok = tok.replace(/[\\%_]/g, "\\$&");
      const rows = searchPastLike.all(excl, `%${escapedTok}%`, 100);
      for (const r of rows) candidateMap.set(r.id, r);
    }

    // Include recent pool of cross-session messages so vector similarity finds semantic matches with zero keyword overlap
    const poolRows = selectPastPool.all(excl, queryVec ? 400 : 60);
    for (const r of poolRows) {
      if (!candidateMap.has(r.id)) candidateMap.set(r.id, r);
    }

    if (!qClean) {
      return selectPastRecent.all(excl, n).reverse();
    }

    const candidates = [...candidateMap.values()];
    if (!candidates.length) return [];

    const scored = candidates.map((r) => {
      const vecEntry = vectorIndex.get(`message:${r.id}`);
      const semanticSim =
        queryVec && vecEntry?.vector && vecEntry.vector.length === queryVec.length
          ? cosineSimilarity(queryVec, vecEntry.vector)
          : null;
      const lexicalScore = computeLexicalScore(qToks, r.text, qClean);
      const temporalScore = computeTemporalDecay({
        timestampIso: r.created_at,
        tier: "message",
        importance: r.role === "user" ? 3.5 : 2.8,
        nowMs,
      });
      const score = computeHybridRagScore({
        semanticSim,
        lexicalScore,
        temporalScore,
        importance: r.role === "user" ? 3.5 : 2.8,
      });
      return { r, semanticSim, lexicalScore, temporalScore, score };
    });

    const relevant = scored.filter(
      (x) => (x.semanticSim !== null && x.semanticSim >= 0.36) || x.lexicalScore > 0
    );
    relevant.sort((a, b) => b.score - a.score || b.r.id - a.r.id);

    if (askingAboutHistory) {
      const topSemantic = relevant.slice(0, Math.ceil(n / 2)).map((x) => ({
        ...x.r,
        semantic_score: x.semanticSim !== null ? Number(x.semanticSim.toFixed(3)) : null,
        temporal_score: Number(x.temporalScore.toFixed(3)),
        rag_score: Number(x.score.toFixed(3)),
      }));
      const recent = selectPastRecent.all(excl, n);
      const seen = new Set();
      return [...topSemantic, ...recent]
        .filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)))
        .slice(0, n)
        .sort((a, b) => a.id - b.id);
    }

    return relevant
      .slice(0, n)
      .map((x) => ({
        ...x.r,
        semantic_score: x.semanticSim !== null ? Number(x.semanticSim.toFixed(3)) : null,
        temporal_score: Number(x.temporalScore.toFixed(3)),
        rag_score: Number(x.score.toFixed(3)),
      }))
      .sort((a, b) => a.id - b.id);
  }

  function searchPastChats(query, { excludeSessionId = "", limit = 8 } = {}) {
    ensureOpen();
    const qClean = String(query || "").trim();
    const cachedVec = qClean ? queryCache.get(qClean, embeddingModel, embeddingDims) : null;
    return scorePastChatsInternal(qClean, cachedVec, { excludeSessionId, limit });
  }

  async function searchPastChatsAsync(query, { excludeSessionId = "", limit = 8, apiKey = "" } = {}) {
    ensureOpen();
    const qClean = String(query || "").trim();
    const queryVec = qClean ? await embedText(qClean, { taskType: "RETRIEVAL_QUERY", apiKey }) : null;
    if (closed) return [];
    return scorePastChatsInternal(qClean, queryVec, { excludeSessionId, limit });
  }

  /**
   * Unified Single-Embedding Multi-Tier RAG Retrieval:
   * Generates the query vector ONCE and scores Long-Term Facts, Session Summaries,
   * and Past Chat Turns with temporal decay modeling.
   */
  async function retrieveRagContext({
    query = "",
    apiKey = "",
    excludeSessionId = "",
    factLimit = 6,
    summaryLimit = 3,
    chatLimit = 6,
  } = {}) {
    ensureOpen();
    const startMs = Date.now();
    const qClean = String(query || "").trim();
    const queryVec = qClean ? await embedText(qClean, { taskType: "RETRIEVAL_QUERY", apiKey }) : null;
    if (closed) {
      return { ok: false, mode: "closed", facts: [], summaries: [], pastChats: [], latencyMs: 0 };
    }

    const allFacts = selectAllFacts.all();
    const allSummaries = selectAllSummaries.all().filter((s) => s.session_id !== String(excludeSessionId || ""));

    const facts = scoreFactsInternal(allFacts, qClean, queryVec, factLimit, { reinforceAccess: true });
    const summaries = scoreSummariesInternal(allSummaries, qClean, queryVec, summaryLimit);
    const pastChats = scorePastChatsInternal(qClean, queryVec, { excludeSessionId, limit: chatLimit });

    const mode = queryVec ? "hybrid_vector_rag" : "lexical_temporal_fallback";
    const latencyMs = Date.now() - startMs;

    const memoriesPromptBlock = facts.length
      ? "RELEVANT LONG-TERM MEMORIES (RAG semantic + temporal priority):\n" +
        facts
          .map(
            (m) =>
              `- [${m.category} | imp:${m.importance}/5 | retention:${Math.round((m.temporal_score ?? 1) * 100)}%] ${m.fact}`
          )
          .join("\n")
      : "";

    const summariesPromptBlock = summaries.length
      ? "RELEVANT PAST SESSION SUMMARIES:\n" +
        summaries
          .map((s, idx) => `${idx + 1}. [${s.updated_at?.slice(0, 10) || "recent"}] ${s.summary}`)
          .join("\n")
      : "";

    const chatsPromptBlock = pastChats.length
      ? "RELEVANT PAST CHATS ARCHIVE (cross-session RAG context):\n" +
        pastChats
          .map(
            (m) =>
              `[${m.created_at?.slice(0, 16).replace("T", " ")}] ${m.role === "user" ? "BOSS" : "Delshiv"}: ${m.text.slice(0, 240)}`
          )
          .join("\n")
      : "";

    return {
      ok: true,
      mode,
      queryEmbedded: Boolean(queryVec),
      embeddingModel,
      latencyMs,
      facts,
      summaries,
      pastChats,
      memoriesPromptBlock,
      summariesPromptBlock,
      chatsPromptBlock,
    };
  }

  // ───────── Vector Index Backfill & Observability Stats ─────────
  function getVectorStats() {
    ensureOpen();
    const facts = selectAllFacts.all();
    const summaries = selectAllSummaries.all();
    const totalMessages = Number(countAllMsgs.get()?.cnt || 0);
    const recentMsgs = selectRecentIndexableMsgs.all(500).filter((m) => isIndexableMessage(m.text));

    let embeddedFacts = 0;
    let embeddedSummaries = 0;
    let embeddedMessages = 0;
    for (const key of vectorIndex.keys()) {
      if (key.startsWith("fact:")) embeddedFacts++;
      else if (key.startsWith("summary:")) embeddedSummaries++;
      else if (key.startsWith("message:")) embeddedMessages++;
    }

    const unindexedFacts = facts.filter((f) => !hasFreshVector("fact", f.id, `[${f.category}] ${f.fact}`)).length;
    const unindexedSummaries = summaries.filter((s) => !hasFreshVector("summary", s.id, s.summary)).length;
    const unindexedMessages = recentMsgs.filter(
      (m) => !hasFreshVector("message", m.id, `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`)
    ).length;

    return {
      embeddingModel,
      embeddingDims,
      totalVectors: vectorIndex.size,
      pendingQueue: pendingEmbedQueue.size,
      backfillRunning,
      queryCacheSize: queryCache.size(),
      tiers: {
        facts: { total: facts.length, embedded: Math.min(facts.length, embeddedFacts), pending: unindexedFacts },
        summaries: { total: summaries.length, embedded: Math.min(summaries.length, embeddedSummaries), pending: unindexedSummaries },
        messages: { total: totalMessages, indexableRecent: recentMsgs.length, embedded: embeddedMessages, pending: unindexedMessages },
      },
    };
  }

  async function backfillEmbeddings({ apiKey = "", batchSize = 25, maxItems = 200 } = {}) {
    ensureOpen();
    if (backfillRunning) {
      return { ok: true, alreadyRunning: true, stats: getVectorStats() };
    }
    const key = resolveApiKey(apiKey);
    if (!key && typeof embedFn !== "function") {
      return { ok: false, skipped: true, reason: "No API key configured for vector backfill.", stats: getVectorStats() };
    }

    backfillRunning = true;
    try {
      await flushPendingEmbeddings(key);

      const workItems = [];
      for (const f of selectAllFacts.all()) {
        const text = `[${f.category}] ${f.fact}`;
        if (!hasFreshVector("fact", f.id, text)) {
          workItems.push({ sourceType: "fact", sourceId: f.id, text, title: `Memory (${f.category})` });
        }
      }
      for (const s of selectAllSummaries.all()) {
        if (!hasFreshVector("summary", s.id, s.summary)) {
          workItems.push({ sourceType: "summary", sourceId: s.id, text: s.summary, title: `Session summary ${s.session_id}` });
        }
      }
      for (const m of selectRecentIndexableMsgs.all(300)) {
        if (!isIndexableMessage(m.text)) continue;
        const text = `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`;
        if (!hasFreshVector("message", m.id, text)) {
          workItems.push({ sourceType: "message", sourceId: m.id, text, title: `Chat turn (${m.session_id})` });
        }
      }

      const capped = workItems.slice(0, Math.max(1, Math.min(500, Number(maxItems) || 200)));
      const chunkSize = Math.max(1, Math.min(50, Number(batchSize) || 25));

      let embeddedFacts = 0;
      let embeddedSummaries = 0;
      let embeddedMessages = 0;

      for (let offset = 0; offset < capped.length && !closed; offset += chunkSize) {
        const slice = capped.slice(offset, offset + chunkSize);
        const vectors = await embedBatch(slice, { apiKey: key });
        for (let i = 0; i < slice.length; i++) {
          const vec = vectors[i];
          const item = slice[i];
          if (vec && saveVectorRecord(item.sourceType, item.sourceId, item.text, vec)) {
            if (item.sourceType === "fact") embeddedFacts++;
            else if (item.sourceType === "summary") embeddedSummaries++;
            else if (item.sourceType === "message") embeddedMessages++;
          }
        }
      }

      const totalEmbedded = embeddedFacts + embeddedSummaries + embeddedMessages;
      if (totalEmbedded > 0) {
        audit(
          "vector_backfill",
          `Indexed ${totalEmbedded} vectors (facts:${embeddedFacts}, summaries:${embeddedSummaries}, msgs:${embeddedMessages})`
        );
      }

      return {
        ok: true,
        embeddedFacts,
        embeddedSummaries,
        embeddedMessages,
        totalEmbedded,
        remaining: Math.max(0, workItems.length - totalEmbedded),
        stats: getVectorStats(),
      };
    } finally {
      backfillRunning = false;
    }
  }

  // File index: remembers where the user's files are. Stores names and metadata only, never contents.
  const upsertFileIndexStmt = db.prepare(`
    INSERT INTO file_index (full_path, name, folder, extension, size_bytes, modified_at, indexed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(full_path) DO UPDATE SET size_bytes = excluded.size_bytes, modified_at = excluded.modified_at, indexed_at = excluded.indexed_at
  `);

  function indexFiles(entries = []) {
    ensureOpen();
    const now = new Date().toISOString();
    let count = 0;
    db.exec("BEGIN");
    try {
      for (const e of entries.slice(0, 20000)) {
        const fullPath = String(e.fullPath || "").trim();
        if (!fullPath) continue;
        const name = String(e.name || path.basename(fullPath)).slice(0, 255);
        const folder = String(e.folder || path.dirname(fullPath)).slice(0, 500);
        const ext = String(e.extension || path.extname(name)).toLowerCase().replace(/^\./, "").slice(0, 12);
        upsertFileIndexStmt.run(fullPath, name, folder, ext, Number(e.sizeBytes) || 0, String(e.modifiedAt || now), now);
        count++;
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return { ok: true, indexed: count };
  }

  function fileIndexStats() {
    ensureOpen();
    const row = db.prepare("SELECT COUNT(*) AS n, MAX(indexed_at) AS last FROM file_index").get();
    return { ok: true, files: Number(row?.n) || 0, lastIndexedAt: row?.last || null };
  }

  // Forgets the whole file index. Nothing else is touched.
  function clearFileIndex() {
    ensureOpen();
    const before = db.prepare("SELECT COUNT(*) AS n FROM file_index").get();
    db.exec("DELETE FROM file_index");
    return { ok: true, removed: Number(before?.n) || 0 };
  }

  function searchFileIndex(query, limit = 10) {
    ensureOpen();
    const terms = String(query || "").toLowerCase().split(/\s+/).filter((t) => t.length >= 2).slice(0, 6);
    if (!terms.length) return [];
    const rows = db.prepare("SELECT full_path, name, folder, extension, size_bytes, modified_at FROM file_index").all();
    const scored = [];
    for (const r of rows) {
      const hay = `${r.name} ${r.folder}`.toLowerCase();
      let score = 0;
      for (const t of terms) if (hay.includes(t)) score += r.name.toLowerCase().includes(t) ? 2 : 1;
      if (score > 0) scored.push({ ...r, score });
    }
    scored.sort((a, b) => b.score - a.score || String(b.modified_at).localeCompare(String(a.modified_at)));
    return scored.slice(0, Math.min(50, Math.max(1, Number(limit) || 10)));
  }

  function listFacts(limit = 100) {
    ensureOpen();
    const nowMs = Date.now();
    return selectAllFacts
      .all()
      .slice(0, Math.min(500, Math.max(1, Math.floor(Number(limit) || 100))))
      .map((row) => ({
        ...row,
        has_vector: vectorIndex.has(`fact:${row.id}`),
        temporal_score: Number(
          computeTemporalDecay({
            timestampIso: row.last_accessed_at || row.updated_at,
            tier: "fact",
            importance: row.importance,
            accessCount: row.access_count,
            nowMs,
          }).toFixed(3)
        ),
      }));
  }

  function updateFact(id, { fact, category, importance, apiKey = "" } = {}) {
    ensureOpen();
    const numId = Number(id);
    const existing = Number.isInteger(numId) ? selectFactById.get(numId) : null;
    if (!existing) throw new Error(`Memory #${id} not found.`);
    const raw = fact !== undefined ? String(fact) : existing.fact;
    if (fact !== undefined && SENSITIVE_RE.test(raw)) throw new Error("Invalid or sensitive memory text.");
    const clean = fact !== undefined ? sanitizeForMemory(raw).slice(0, 400) : existing.fact;
    if (clean.length < 3 || SENSITIVE_RE.test(clean)) throw new Error("Invalid or sensitive memory text.");
    const catLower = category !== undefined ? String(category).toLowerCase().trim() : existing.category;
    const cat = VALID_CATEGORIES.has(catLower) ? catLower : existing.category;
    const imp = importance !== undefined ? Math.min(5, Math.max(1, Math.round(Number(importance) || 3))) : existing.importance;
    const now = new Date().toISOString();
    updateFactStmt.run(clean, cat, imp, now, existing.id);
    enqueueEmbedding("fact", existing.id, `[${cat}] ${clean}`, `Memory (${cat})`, apiKey);
    audit("memory_edit", `#${existing.id}: ${clean}`);
    return {
      ...existing,
      fact: clean,
      category: cat,
      importance: imp,
      updated_at: now,
      has_vector: hasFreshVector("fact", existing.id, `[${cat}] ${clean}`),
    };
  }

  /**
   * Finds near-duplicate facts and, unless dryRun is set, removes the weaker copies.
   * The strongest copy (by importance, then access count, then age) is always kept.
   */
  function consolidateDuplicates({ dryRun = true, threshold = 0.8 } = {}) {
    ensureOpen();
    const groups = findDuplicateGroups(selectAllFacts.all(), { threshold });
    const byId = new Map(selectAllFacts.all().map((r) => [r.id, r]));
    const preview = groups.map((g) => ({
      keep: byId.get(g.keep)?.fact || String(g.keep),
      drop: g.drop.map((id) => byId.get(id)?.fact || String(id)),
    }));
    if (dryRun) return { dryRun: true, groups: groups.length, preview };

    let removed = 0;
    for (const g of groups) {
      for (const id of g.drop) {
        deleteFactStmt.run(id);
        removeVectorRecord("fact", id);
        pendingEmbedQueue.delete(`fact:${id}`);
        removed++;
      }
    }
    audit("memory_consolidate", `removed ${removed} duplicate facts in ${groups.length} groups`);
    return { dryRun: false, groups: groups.length, removed, preview };
  }

  function deleteFact(idOrQuery) {
    ensureOpen();
    const key = String(idOrQuery ?? "").trim();
    if (!key) throw new Error("Memory id or text is required.");
    let target = /^\d+$/.test(key) ? selectFactById.get(Number(key)) : null;
    if (!target) {
      const all = selectAllFacts.all();
      const q = key.toLowerCase();
      const exact = all.find((r) => r.fact.toLowerCase() === q);
      if (exact) {
        target = exact;
      } else {
        const matches = all.filter((r) => r.fact.toLowerCase().includes(q));
        if (matches.length > 1) {
          throw new Error(`Multiple memories match "${key}". Provide an exact memory ID.`);
        }
        target = matches[0] || null;
      }
    }
    if (!target) throw new Error(`Memory "${idOrQuery}" not found.`);
    deleteFactStmt.run(target.id);
    removeVectorRecord("fact", target.id);
    pendingEmbedQueue.delete(`fact:${target.id}`);
    audit("memory_delete", `#${target.id}: ${target.fact}`);
    return target;
  }

  function getAuditLog(limit = 20) {
    ensureOpen();
    return selectAudit.all(Math.min(100, Math.max(1, Math.floor(Number(limit) || 20))));
  }

  function importLegacyFacts(legacyItems = [], { apiKey = "" } = {}) {
    ensureOpen();
    let imported = 0;
    let skipped = 0;
    for (const item of Array.isArray(legacyItems) ? legacyItems : []) {
      const txt = typeof item === "string" ? item : item?.text;
      if (!txt) { skipped++; continue; }
      const res = saveOrUpdateFact({ fact: txt, category: "general", importance: 3, apiKey });
      if (res?.created) imported++;
      else skipped++;
    }
    return { imported, skipped };
  }

  return {
    saveMessage,
    getRecentMessages,
    listChatSessions,
    getSessionMessages,
    deleteChatSession,
    shouldAutoSummarize,
    summarizeSession,
    getRecentSummaries,
    indexFiles,
    searchFileIndex,
    fileIndexStats,
    clearFileIndex,
    close,
    snapshotTo,
    saveOrUpdateFact,
    saveOrUpdateFactAsync,
    autoExtractMemory,
    retrieveRelevantMemories,
    retrieveRelevantMemoriesAsync,
    listFacts,
    updateFact,
    deleteFact,
    consolidateDuplicates,
    getAuditLog,
    searchPastChats,
    searchPastChatsAsync,
    retrieveRagContext,
    embedText,
    embedBatch,
    flushPendingEmbeddings,
    backfillEmbeddings,
    getVectorStats,
    checkServerStatus: (opts = {}) => checkMemoryServerStatus({ endpoint: apiEndpoint, ...opts }),
  };
}

export async function checkMemoryServerStatus({
  endpoint = "https://generativelanguage.googleapis.com/v1beta",
  apiKey = "",
  model = "gemini-3.5-flash-lite",
  timeoutMs = 5000,
} = {}) {
  const start = Date.now();
  const rawEndpoint = String(endpoint || "https://generativelanguage.googleapis.com/v1beta").trim().replace(/\/+$/, "");

  if (!/^https?:\/\//i.test(rawEndpoint)) {
    return {
      ok: false,
      status: 400,
      latencyMs: 0,
      endpoint: rawEndpoint,
      error: `Invalid memory database endpoint format: "${rawEndpoint}". Must start with http:// or https://.`,
      recommendation: "Verify configuration and supply a valid HTTP/HTTPS URL.",
    };
  }

  const testUrl = `${rawEndpoint}/models/${encodeURIComponent(model)}?key=${encodeURIComponent(apiKey || "")}`;
  try {
    const res = await fetch(testUrl, {
      method: "GET",
      signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
    });
    const latencyMs = Date.now() - start;

    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        latencyMs,
        endpoint: rawEndpoint,
        model,
        message: `Memory database server is reachable and responsive (${latencyMs}ms).`,
      };
    }

    if (res.status === 404) {
      return {
        ok: false,
        status: 404,
        latencyMs,
        endpoint: rawEndpoint,
        model,
        error: `Resource endpoint not found (HTTP 404): "${rawEndpoint}/models/${model}".`,
        recommendation: "Verify that the resource endpoint exists, URL path is correct, and the model identifier is active.",
      };
    }

    if (res.status === 429) {
      const retryAfter = res.headers?.get ? res.headers.get("retry-after") : "rate limit exceeded";
      return {
        ok: false,
        status: 429,
        latencyMs,
        endpoint: rawEndpoint,
        model,
        error: `Rate limit exceeded (HTTP 429). Server is rejecting requests due to rate limits.`,
        recommendation: `Implement exponential backoff and throttle client request rate. Server Retry-After: ${retryAfter || "unknown"}.`,
      };
    }

    return {
      ok: false,
      status: res.status,
      latencyMs,
      endpoint: rawEndpoint,
      model,
      error: `Server responded with HTTP ${res.status}: ${res.statusText || "Unexpected Status"}.`,
      recommendation: "Inspect server logs and verify authentication credentials.",
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    return {
      ok: false,
      status: 0,
      latencyMs,
      endpoint: rawEndpoint,
      model,
      error: err?.message || String(err),
      recommendation: "Check network connection, DNS resolution, and firewall settings.",
    };
  }
}
