// Clipboard History Vault for Delshiv AI (stores last 50 non-sensitive copied items locally with search & restore).
import { atomicWriteJson, readJsonSafe } from "./shared-utils.js";
import { sanitizeForMemory } from "./memory-db.js";

const MAX_ITEMS = 50;
const MAX_CHARS = 4000;
const SECRET_CLIP_RE = /\b(?:password|passwd|pwd|secret|token|api[_-]?key|otp|pin|cvv|cvc)\s*(?:is|:|=)\s*\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[0-9A-Za-z_-]{25,60}|\bAQ\.[0-9A-Za-z_.-]{20,120}|\bsk-[A-Za-z0-9_-]{16,}|\btvly-[A-Za-z0-9_-]{12,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bBearer\s+[A-Za-z0-9._~+\/=-]{12,}/i;

export function createClipboardHistory({ filePath, log = () => {} }) {
  const loaded = readJsonSafe(filePath, { items: [] }, log);
  let items = Array.isArray(loaded?.items)
    ? loaded.items.filter((i) => i && typeof i.text === "string" && i.id)
    : [];

  const save = (nextItems = items) => atomicWriteJson(filePath, { items: nextItems });

  // Trim to MAX_ITEMS but never drop pinned items; the oldest unpinned item goes first.
  function trimKeepingPinned(list) {
    const kept = [...list];
    while (kept.length > MAX_ITEMS) {
      let idx = -1;
      for (let i = kept.length - 1; i >= 0; i--) {
        if (!kept[i].pinned) { idx = i; break; }
      }
      if (idx === -1) break;
      kept.splice(idx, 1);
    }
    return kept;
  }

  function push(rawText) {
    const raw = String(rawText || "").trim().slice(0, MAX_CHARS);
    if (!raw) return null;
    if (SECRET_CLIP_RE.test(raw) || sanitizeForMemory(raw) !== raw) {
      return null; // Never persist sensitive keys/OTPs/cards/passwords to clipboard history
    }
    const previous = items.find((i) => i.text === raw);
    const entry = {
      id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      text: raw,
      kind: detectKind(raw),
      pinned: Boolean(previous?.pinned),
      copiedAt: new Date().toISOString(),
    };
    const next = trimKeepingPinned([entry, ...items.filter((i) => i.text !== raw)]);
    save(next);
    items = next;
    return entry;
  }

  function list(limit = 15) {
    const n = Math.min(MAX_ITEMS, Math.max(1, Math.floor(Number(limit) || 15)));
    // Pinned first, then most recent.
    return [...items].sort((a, b) => Number(b.pinned) - Number(a.pinned)).slice(0, n);
  }

  function pin(idOrIndex, value = true) {
    const item = getByIndexOrId(idOrIndex);
    if (!item) return null;
    item.pinned = Boolean(value);
    save(items);
    return item;
  }

  function search(query, limit = 10) {
    const n = Math.min(MAX_ITEMS, Math.max(1, Math.floor(Number(limit) || 10)));
    const q = String(query || "").trim().toLowerCase();
    if (!q) return list(n);
    return items.filter((i) => i.text.toLowerCase().includes(q)).slice(0, n);
  }

  function getByIndexOrId(idOrIndex) {
    const key = String(idOrIndex || "").trim();
    if (!key) return null;
    if (/^\d+$/.test(key)) {
      const idx = Math.max(0, Number(key) - 1);
      return items[idx] || null;
    }
    return items.find((i) => i.id === key) || null;
  }

  function clear() {
    save([]);
    items = [];
  }

  return { push, list, search, getByIndexOrId, pin, clear, size: () => items.length };
}

// Work out what a copied item is, so the assistant can act on it sensibly.
export function detectKind(text) {
  const t = String(text || "").trim();
  if (/^https?:\/\/\S+$/i.test(t)) return "link";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return "email";
  if (/^\+?[0-9][0-9 ()-]{7,}$/.test(t)) return "phone";
  if (/^[-+]?[0-9][0-9,._]*(\.[0-9]+)?%?$/.test(t)) return "number";
  if (/[{};]|=>|\bfunction\b|\bconst\b|\bdef\b|\bclass\b/.test(t) && t.includes("\n")) return "code";
  if (/[؀-ۿऀ-ॿ]/.test(t)) return "text_multilingual";
  return "text";
}

// Pull links, emails and numbers out of any text.
export function extractFromText(text) {
  const t = String(text || "");
  const urls = [...new Set(t.match(/https?:\/\/[^\s<>"')]+/gi) || [])];
  const emails = [...new Set(t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [])];
  const numbers = [...new Set(t.match(/[-+]?\d[\d,]*(?:\.\d+)?/g) || [])];
  return { urls, emails, numbers };
}
