// Data-Only Remote Config System for Delshiv AI.
//
// SECURITY & DATA-ONLY RULE:
//   - Remote config is STRICTLY plain JSON data (tool toggles, prompt/message strings,
//     feature flags, and minimum required version).
//   - Downloading or executing remote code, scripts, or eval() is strictly forbidden.
//   - Every downloaded payload is validated against a strict schema; invalid/corrupt payloads
//     are rejected and the last valid AppData cache (or built-in default) is used instead.
import fs from "fs";
import path from "path";
import { atomicWriteJson, readJsonSafe } from "../../shared-utils.js";
import { APP_PATHS, REMOTE_CONFIG_URL } from "./appConfig.js";

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const CODE_INJECTION_RE = /<\s*script\b|javascript:|new\s+Function\s*\(|\beval\s*\(/i;

export const DEFAULT_REMOTE_CONFIG = Object.freeze({
  schemaVersion: 1,
  minRequiredVersion: "1.0.0",
  tools: {},
  featureFlags: {
    liveVoice: true,
    fastFlash: true,
    selfHealing: true,
    autoUpdate: true,
  },
  prompts: {
    extraSystemInstruction: "",
  },
  messages: {
    announcement: "",
    updateRequired: "Delshiv AI ka naya zaroori update available hai. Please app update karein.",
  },
});

export function compareSemver(a, b) {
  const parse = (v) =>
    String(v || "0.0.0")
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .slice(0, 3)
      .map((n) => Math.max(0, parseInt(n, 10) || 0));
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function validateBooleanMap(obj, fieldName, maxEntries = 100) {
  if (obj === undefined) return { ok: true, value: {} };
  if (!isPlainObject(obj)) return { ok: false, error: `${fieldName} must be an object.` };
  const entries = Object.entries(obj);
  if (entries.length > maxEntries) return { ok: false, error: `${fieldName} exceeds max entries.` };
  const out = {};
  for (const [k, v] of entries) {
    if (UNSAFE_KEYS.has(k) || !/^[a-zA-Z0-9_.-]{1,64}$/.test(k)) {
      return { ok: false, error: `Invalid key "${k}" in ${fieldName}.` };
    }
    if (typeof v !== "boolean") {
      return { ok: false, error: `${fieldName}.${k} must be a boolean.` };
    }
    out[k] = v;
  }
  return { ok: true, value: out };
}

function validateStringMap(obj, fieldName, maxLen = 4000, maxEntries = 40) {
  if (obj === undefined) return { ok: true, value: {} };
  if (!isPlainObject(obj)) return { ok: false, error: `${fieldName} must be an object.` };
  const entries = Object.entries(obj);
  if (entries.length > maxEntries) return { ok: false, error: `${fieldName} exceeds max entries.` };
  const out = {};
  for (const [k, v] of entries) {
    if (UNSAFE_KEYS.has(k) || !/^[a-zA-Z0-9_.-]{1,64}$/.test(k)) {
      return { ok: false, error: `Invalid key "${k}" in ${fieldName}.` };
    }
    if (typeof v !== "string" || v.length > maxLen) {
      return { ok: false, error: `${fieldName}.${k} must be a string <= ${maxLen} chars.` };
    }
    if (CODE_INJECTION_RE.test(v)) {
      return { ok: false, error: `${fieldName}.${k} rejected: executable/script content not allowed in data-only config.` };
    }
    out[k] = v;
  }
  return { ok: true, value: out };
}

/**
 * Strictly validate remote JSON config as pure data.
 */
export function validateRemoteConfig(raw) {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "Remote config root must be a JSON object." };
  }
  for (const k of Object.keys(raw)) {
    if (UNSAFE_KEYS.has(k)) return { ok: false, error: `Forbidden key "${k}".` };
  }

  const schemaVersion = raw.schemaVersion === undefined ? 1 : Number(raw.schemaVersion);
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1 || schemaVersion > 100) {
    return { ok: false, error: "Invalid schemaVersion (must be integer 1..100)." };
  }

  const minRequiredVersion = raw.minRequiredVersion === undefined ? "1.0.0" : String(raw.minRequiredVersion).trim();
  if (!SEMVER_RE.test(minRequiredVersion)) {
    return { ok: false, error: `Invalid minRequiredVersion "${minRequiredVersion}".` };
  }

  const toolsCheck = validateBooleanMap(raw.tools, "tools");
  if (!toolsCheck.ok) return toolsCheck;

  const flagsCheck = validateBooleanMap(raw.featureFlags, "featureFlags");
  if (!flagsCheck.ok) return flagsCheck;

  const promptsCheck = validateStringMap(raw.prompts, "prompts", 4000);
  if (!promptsCheck.ok) return promptsCheck;

  const messagesCheck = validateStringMap(raw.messages, "messages", 1000);
  if (!messagesCheck.ok) return messagesCheck;

  return {
    ok: true,
    config: {
      schemaVersion,
      minRequiredVersion,
      tools: toolsCheck.value,
      featureFlags: { ...DEFAULT_REMOTE_CONFIG.featureFlags, ...flagsCheck.value },
      prompts: { ...DEFAULT_REMOTE_CONFIG.prompts, ...promptsCheck.value },
      messages: { ...DEFAULT_REMOTE_CONFIG.messages, ...messagesCheck.value },
    },
  };
}

function isAllowedConfigUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return true;
    return false;
  } catch {
    return false;
  }
}

export function createRemoteConfigManager({
  url = REMOTE_CONFIG_URL,
  cacheFile = APP_PATHS.remoteConfig,
  currentVersion = "1.0.0",
  fetchFn = globalThis.fetch,
  onUpdate = null,
  onError = null,
} = {}) {
  let activeConfig = structuredClone(DEFAULT_REMOTE_CONFIG);
  let source = "default"; // default | cache | remote
  let lastFetchedAt = "";

  // Load last valid cached config from AppData on init
  const cached = readJsonSafe(cacheFile, null);
  if (cached && typeof cached === "object") {
    const check = validateRemoteConfig(cached.config || cached);
    if (check.ok) {
      activeConfig = check.config;
      source = "cache";
      lastFetchedAt = String(cached.fetchedAt || "");
    }
  }

  function buildState() {
    const updateRequired = compareSemver(currentVersion, activeConfig.minRequiredVersion) < 0;
    return {
      source,
      currentVersion,
      lastFetchedAt,
      updateRequired,
      minRequiredVersion: activeConfig.minRequiredVersion,
      updateMessage: updateRequired
        ? activeConfig.messages.updateRequired || DEFAULT_REMOTE_CONFIG.messages.updateRequired
        : "",
      config: activeConfig,
    };
  }

  async function refresh() {
    if (!isAllowedConfigUrl(url) || typeof fetchFn !== "function") {
      return { ok: false, skipped: "invalid_url_or_fetch", state: buildState() };
    }
    try {
      const res = await fetchFn(url, {
        method: "GET",
        headers: { Accept: "application/json", "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        return { ok: false, status: res.status, state: buildState() };
      }
      const parsed = await res.json();
      const check = validateRemoteConfig(parsed);
      if (!check.ok) {
        onError?.("remoteConfig.validate", new Error(check.error));
        return { ok: false, invalid: true, error: check.error, state: buildState() };
      }

      activeConfig = check.config;
      source = "remote";
      lastFetchedAt = new Date().toISOString();

      const dir = path.dirname(cacheFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      atomicWriteJson(cacheFile, { fetchedAt: lastFetchedAt, config: activeConfig });

      const st = buildState();
      onUpdate?.(st);
      return { ok: true, state: st };
    } catch {
      // Offline or timeout: silently keep last valid cache/default without crashing
      return { ok: false, offline: true, state: buildState() };
    }
  }

  function isToolEnabled(toolName) {
    const key = String(toolName || "").trim();
    if (!key) return true;
    if (Object.prototype.hasOwnProperty.call(activeConfig.tools, key)) {
      return activeConfig.tools[key] !== false;
    }
    return true;
  }

  function isFeatureEnabled(flagName, defaultVal = true) {
    const key = String(flagName || "").trim();
    if (!key) return defaultVal;
    if (Object.prototype.hasOwnProperty.call(activeConfig.featureFlags, key)) {
      return Boolean(activeConfig.featureFlags[key]);
    }
    return defaultVal;
  }

  function getPrompt(key, fallback = "") {
    return String(activeConfig.prompts?.[key] ?? fallback);
  }

  function getMessage(key, fallback = "") {
    return String(activeConfig.messages?.[key] ?? fallback);
  }

  return {
    refresh,
    getState: buildState,
    isToolEnabled,
    isFeatureEnabled,
    getPrompt,
    getMessage,
  };
}
