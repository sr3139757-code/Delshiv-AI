// Memory consolidation: groups near-duplicate facts so the store does not fill up with rephrasings.
import { tokenJaccard } from "./bm25.js";

export const DEFAULT_DUP_THRESHOLD = 0.8;

/**
 * Groups facts whose token Jaccard similarity is at or above the threshold.
 * Input: [{ id, fact, importance, access_count, created_at }]
 * Returns: [{ keep, drop: [ids] }] where keep is the most important (then most accessed, then newest) fact.
 * Only groups with at least one duplicate are returned. Pure function: nothing is deleted here.
 */
export function findDuplicateGroups(facts, { threshold = DEFAULT_DUP_THRESHOLD } = {}) {
  const list = Array.isArray(facts) ? facts.filter((f) => f && f.id !== undefined && f.fact) : [];
  const assigned = new Set();
  const groups = [];

  const rank = (f) => [Number(f.importance) || 0, Number(f.access_count) || 0, String(f.created_at || "")];
  const better = (a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) {
      if (ra[i] !== rb[i]) return ra[i] > rb[i] ? a : b;
    }
    return a;
  };

  for (let i = 0; i < list.length; i++) {
    if (assigned.has(list[i].id)) continue;
    let keep = list[i];
    const members = [list[i]];
    for (let j = i + 1; j < list.length; j++) {
      if (assigned.has(list[j].id)) continue;
      if (tokenJaccard(list[i].fact, list[j].fact) >= threshold) {
        members.push(list[j]);
        keep = better(keep, list[j]);
      }
    }
    if (members.length > 1) {
      for (const m of members) assigned.add(m.id);
      groups.push({
        keep: keep.id,
        drop: members.filter((m) => m.id !== keep.id).map((m) => m.id),
      });
    }
  }
  return groups;
}

/**
 * Access feedback: a recalled fact that the user then uses gets a small importance bump,
 * capped at 5. Pure function returning the new importance value.
 */
export function reinforcedImportance(current, { recalledCount = 0 } = {}) {
  const base = Math.min(5, Math.max(1, Number(current) || 3));
  if (base >= 5 || recalledCount < 5) return base;
  return Math.min(5, base + 1);
}
