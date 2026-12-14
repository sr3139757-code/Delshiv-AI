// Screen agent for Delshiv AI: look at the screen, act on it, look again.
// Operations: observe (screenshot + OCR elements), click, double_click, right_click,
// type, press, scroll, drag, and run_steps (observe -> act -> verify loop).
// Built on the proven capture (windows-ocr.js) and input (window-automation.js) layers.
import { captureScreen, findUiElements, findTextOnScreen } from "./windows-ocr.js";
import { clickMouse, scrollMouse, dragMouse, typeText, pressKeys } from "./window-automation.js";

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_STEPS = 12;

function getDeps(override = null) {
  const d = override && typeof override === "object" ? override : {};
  return {
    captureScreen: d.captureScreen || captureScreen,
    findUiElements: d.findUiElements || findUiElements,
    findTextOnScreen: d.findTextOnScreen || findTextOnScreen,
    clickMouse: d.clickMouse || clickMouse,
    scrollMouse: d.scrollMouse || scrollMouse,
    dragMouse: d.dragMouse || dragMouse,
    typeText: d.typeText || typeText,
    pressKeys: d.pressKeys || pressKeys,
    sleep: d.sleep || defaultSleep,
  };
}

function formatCandidateList(items, fallbackText, fromOcr = false) {
  return items.slice(0, 6).map((c, idx) => {
    if (fromOcr) {
      return {
        index: idx + 1,
        text: String(c.text || fallbackText || ""),
        x: Math.round(Number(c.x || 0) + Number(c.w || 0) / 2),
        y: Math.round(Number(c.y || 0) + Number(c.h || 0) / 2),
      };
    }
    return {
      index: idx + 1,
      text: String(c.text || c.name || c.label || fallbackText || ""),
      type: String(c.type || ""),
      x: Math.round(Number(c.centerX ?? ((Number(c.x) || 0) + (Number(c.width) || 0) / 2))),
      y: Math.round(Number(c.centerY ?? ((Number(c.y) || 0) + (Number(c.height) || 0) / 2))),
    };
  });
}

function elementSignatures(obs) {
  const els = Array.isArray(obs?.elements) ? obs.elements : [];
  const sigs = new Set();
  for (const e of els) {
    const label = String(e?.text || e?.name || e?.label || "").trim().toLowerCase();
    const type = String(e?.type || "").trim().toLowerCase();
    const xBucket = Math.round(Number(e?.centerX ?? e?.x ?? 0) / 10);
    const yBucket = Math.round(Number(e?.centerY ?? e?.y ?? 0) / 10);
    sigs.add(`${type}|${label}|${xBucket},${yBucket}`);
  }
  return sigs;
}

export function computeScreenDiff(before, after) {
  if (!before || !after || before.ok === false || after.ok === false) {
    return {
      changed: null,
      comparable: false,
      titleChanged: false,
      addedCount: 0,
      removedCount: 0,
      reason: "Screen state could not be compared.",
    };
  }
  const beforeTitle = String(before.windowTitle || "").trim();
  const afterTitle = String(after.windowTitle || "").trim();
  const titleChanged = beforeTitle !== afterTitle;

  const beforeSet = elementSignatures(before);
  const afterSet = elementSignatures(after);

  let addedCount = 0;
  let removedCount = 0;
  for (const sig of afterSet) {
    if (!beforeSet.has(sig)) addedCount += 1;
  }
  for (const sig of beforeSet) {
    if (!afterSet.has(sig)) removedCount += 1;
  }

  const changed = Boolean(titleChanged || addedCount > 0 || removedCount > 0);
  const parts = [];
  if (titleChanged) parts.push(`windowTitle "${beforeTitle || "(none)"}" -> "${afterTitle || "(none)"}"`);
  if (addedCount > 0) parts.push(`${addedCount} added element(s)`);
  if (removedCount > 0) parts.push(`${removedCount} removed element(s)`);

  return {
    changed,
    comparable: true,
    titleChanged,
    addedCount,
    removedCount,
    reason: changed ? `Screen changed (${parts.join(", ")}).` : "No screen or UI element change detected after action.",
  };
}

async function observe({ window = null, maxElements = 25 } = {}, deps = getDeps()) {
  const cap = await deps.captureScreen({ window, saveToTemp: false });
  if (!cap?.ok) return { ok: false, action: "screen.observe", error: cap?.error || "Failed to capture screen." };
  try {
    const ui = await deps.findUiElements({ maxElements, window, captureFn: async () => cap });
    return {
      ok: true,
      action: "screen.observe",
      width: cap.width,
      height: cap.height,
      origin: cap.origin,
      windowTitle: cap.windowTitle || "",
      elements: ui?.elements || ui?.items || [],
    };
  } finally {
    cap.cleanup?.();
  }
}

// Find a visible element or text by name, returning its centre in screen pixels.
// Refuses ambiguous matches (>1 candidate) and asks caller/user to clarify before clicking.
async function locate(target, window = null, deps = getDeps()) {
  const want = String(target || "").trim();
  if (!want) return null;

  const found = await deps.findTextOnScreen({ text: want, window }).catch(() => null);
  if (found?.found && Number.isFinite(found.x) && Number.isFinite(found.y)) {
    return { x: Math.round(found.x), y: Math.round(found.y), matches: 1, via: "text" };
  }
  if (found?.ambiguous && Array.isArray(found.candidates) && found.candidates.length > 1) {
    return {
      ambiguous: true,
      matches: found.candidates.length,
      via: "text",
      candidates: formatCandidateList(found.candidates, want, true),
    };
  }
  if (found?.ambiguous && Array.isArray(found.candidates) && found.candidates.length === 1) {
    const only = found.candidates[0];
    return {
      x: Math.round(Number(only.x || 0) + Number(only.w || 0) / 2),
      y: Math.round(Number(only.y || 0) + Number(only.h || 0) / 2),
      matches: 1,
      via: "text",
    };
  }

  const ui = await deps.findUiElements({ maxElements: 40, window }).catch(() => null);
  const key = want.toLowerCase();
  const els = (ui?.elements || []).filter((e) => {
    const label = String(e.text || e.name || e.label || "").trim().toLowerCase();
    return label && (label === key || label.includes(key));
  });
  if (!els.length) return null;

  if (els.length > 1) {
    const exactMatches = els.filter((e) => String(e.text || e.name || e.label || "").trim().toLowerCase() === key);
    if (exactMatches.length === 1) {
      const only = exactMatches[0];
      const cx = Number(only.centerX ?? ((Number(only.x) || 0) + (Number(only.width) || 0) / 2));
      const cy = Number(only.centerY ?? ((Number(only.y) || 0) + (Number(only.height) || 0) / 2));
      if (Number.isFinite(cx) && Number.isFinite(cy)) {
        return { x: Math.round(cx), y: Math.round(cy), matches: 1, via: "elements" };
      }
    }
    return {
      ambiguous: true,
      matches: els.length,
      via: "elements",
      candidates: formatCandidateList(els, want, false),
    };
  }

  const single = els[0];
  const cx = Number(single.centerX ?? ((Number(single.x) || 0) + (Number(single.width) || 0) / 2));
  const cy = Number(single.centerY ?? ((Number(single.y) || 0) + (Number(single.height) || 0) / 2));
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return { x: Math.round(cx), y: Math.round(cy), matches: 1, via: "elements" };
}

async function resolvePoint(p, deps = getDeps()) {
  if (Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
    return { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
  }
  if (p.target) {
    const at = await locate(String(p.target), p.window || null, deps);
    if (at?.ambiguous) return at;
    if (at) return { x: at.x, y: at.y, matches: at.matches, via: at.via };
    throw new Error(`Could not find "${p.target}" on screen. Try the exact label as it appears, or observe first to see the list.`);
  }
  throw new Error("Give either x and y, or a target name to click.");
}

async function act(step, deps = getDeps()) {
  const op = String(step.op || step.operation || "").toLowerCase().trim();
  if (op === "click" || op === "double_click" || op === "right_click") {
    const pt = await resolvePoint(step, deps);
    if (pt?.ambiguous) {
      return {
        ok: false,
        ambiguous: true,
        needsClarification: true,
        matches: pt.matches,
        via: pt.via,
        candidates: pt.candidates,
        error: `"${step.target}" ke screen par ${pt.matches} matches mile hain. Click nahi kiya gaya — kripya batayein kaunsa click karna hai.`,
      };
    }
    const button = op === "right_click" ? "right" : "left";
    const clicks = op === "double_click" ? 2 : 1;
    return deps.clickMouse({ x: pt.x, y: pt.y, button, clicks });
  }
  if (op === "type") {
    return deps.typeText({ text: String(step.text ?? ""), intervalMs: 12 });
  }
  if (op === "press") {
    return deps.pressKeys({ keys: String(step.keys || "") });
  }
  if (op === "scroll") {
    return deps.scrollMouse({ amount: Number(step.amount) || -3, x: step.x ?? null, y: step.y ?? null });
  }
  if (op === "drag") {
    return deps.dragMouse({ x1: Number(step.x1), y1: Number(step.y1), x2: Number(step.x2), y2: Number(step.y2) });
  }
  if (op === "wait") {
    await deps.sleep(Math.min(10000, Number(step.ms) || 500));
    return { ok: true, action: "wait" };
  }
  throw new Error(`Unknown screen step '${op}'.`);
}

export async function screenAgentTool(opts = {}) {
  const p = opts && typeof opts === "object" ? opts : {};
  const deps = getDeps(p._deps);
  const op = String(p.operation || p.op || "observe").toLowerCase().trim();
  const settleMs = p.settleMs !== undefined ? Number(p.settleMs) : 350;

  if (op === "observe") return observe({ window: p.window || null, maxElements: Number(p.maxElements) || 25 }, deps);

  if (["click", "double_click", "right_click", "type", "press", "scroll", "drag", "wait"].includes(op)) {
    const before = await observe({ window: p.window || null, maxElements: 20 }, deps).catch(() => null);
    const res = await act({ ...p, op }, deps);
    if (res?.ok === false) {
      return {
        ok: false,
        action: `screen.${op}`,
        ambiguous: Boolean(res.ambiguous),
        needsClarification: Boolean(res.needsClarification),
        ...(res.candidates ? { candidates: res.candidates } : {}),
        error: res.error || `screen.${op} failed.`,
        result: res,
      };
    }
    // Look again after every action so the caller sees the result on screen and whether the screen changed.
    if (settleMs > 0) await deps.sleep(settleMs);
    const after = await observe({ window: p.window || null, maxElements: 20 }, deps);
    const diff = computeScreenDiff(before, after);
    return {
      ok: true,
      action: `screen.${op}`,
      result: res,
      screenChanged: diff.changed,
      changeDetail: diff.reason,
      ...(diff.changed === false ? { warning: "Action chala, lekin screen mein koi badlav detect nahi hua." } : {}),
      after,
    };
  }

  if (op === "run_steps") {
    let steps = p.steps;
    if (typeof steps === "string") {
      try { steps = JSON.parse(steps); } catch { throw new Error("run_steps: 'steps' must be a JSON array."); }
    }
    if (!Array.isArray(steps) || !steps.length) throw new Error("run_steps needs a non-empty 'steps' array.");
    if (steps.length > MAX_STEPS) throw new Error(`run_steps allows at most ${MAX_STEPS} steps per call.`);
    const beforeAll = await observe({ window: p.window || null, maxElements: 20 }, deps).catch(() => null);
    const results = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i] && typeof steps[i] === "object" ? steps[i] : {};
      const stepSettle = s.settleMs !== undefined ? Number(s.settleMs) : 350;
      try {
        const r = await act({ ...s, window: s.window || p.window || null }, deps);
        const ok = r?.ok !== false;
        results.push({
          step: i + 1,
          op: s.op || s.operation,
          ok,
          ...(r?.ambiguous ? { ambiguous: true, needsClarification: true, candidates: r.candidates } : {}),
          detail: r?.error || null,
        });
        if (!ok) break;
      } catch (err) {
        results.push({ step: i + 1, op: s.op || s.operation, ok: false, detail: err?.message || String(err) });
        break;
      }
      if (stepSettle > 0) await deps.sleep(stepSettle);
    }
    const finalLook = await observe({ window: p.window || null, maxElements: 20 }, deps);
    const diff = computeScreenDiff(beforeAll, finalLook);
    const done = results.length === steps.length && results.every((r) => r.ok);
    const ambigStep = results.find((r) => r.ambiguous);
    return {
      ok: done,
      action: "screen.run_steps",
      ...(ambigStep ? { ambiguous: true, needsClarification: true, candidates: ambigStep.candidates, error: ambigStep.detail } : {}),
      completed: results.filter((r) => r.ok).length,
      total: steps.length,
      screenChanged: diff.changed,
      changeDetail: diff.reason,
      results,
      finalLook,
    };
  }

  throw new Error(`Unsupported screen operation '${op}'. Valid: observe, click, double_click, right_click, type, press, scroll, drag, wait, run_steps.`);
}
