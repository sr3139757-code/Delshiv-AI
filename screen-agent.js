// Screen agent for Delshiv AI: look at the screen, act on it, look again.
// Operations: observe (screenshot + OCR elements), click, double_click, right_click,
// type, press, scroll, drag, and run_steps (observe -> act -> verify loop).
// Built on the proven capture (windows-ocr.js) and input (window-automation.js) layers.
import { captureScreen, findUiElements, findTextOnScreen } from "./windows-ocr.js";
import { clickMouse, scrollMouse, dragMouse, typeText, pressKeys } from "./window-automation.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_STEPS = 12;

async function observe({ window = null, maxElements = 25 } = {}) {
  const cap = await captureScreen({ window, saveToTemp: false });
  if (!cap.ok) return { ok: false, action: "screen.observe", error: cap.error };
  try {
    const ui = await findUiElements({ maxElements, window, captureFn: async () => cap });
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
// Tries the exact text first, then the UI element list, so buttons are found even when
// OCR splits or spells the label differently. When several matches exist, the top-most
// and largest one is chosen and the count is reported back.
async function locate(target, window = null) {
  const want = String(target || "").trim();
  if (!want) return null;

  const found = await findTextOnScreen({ text: want, window }).catch(() => null);
  if (found?.found && Number.isFinite(found.x) && Number.isFinite(found.y)) {
    return { x: Math.round(found.x), y: Math.round(found.y), matches: 1, via: "text" };
  }
  if (found?.ambiguous && Array.isArray(found.candidates) && found.candidates.length) {
    const best = [...found.candidates].sort((a, b) => (a.y - b.y) || (b.w * b.h - a.w * a.h))[0];
    return { x: Math.round(best.x + (best.w || 0) / 2), y: Math.round(best.y + (best.h || 0) / 2), matches: found.candidates.length, via: "text" };
  }

  const ui = await findUiElements({ maxElements: 40, window }).catch(() => null);
  const key = want.toLowerCase();
  const els = (ui?.elements || []).filter((e) => {
    const label = String(e.text || e.name || e.label || "").toLowerCase();
    return label && (label === key || label.includes(key));
  });
  if (!els.length) return null;
  const best = els.sort((a, b) => (a.centerY ?? a.y ?? 0) - (b.centerY ?? b.y ?? 0))[0];
  const cx = Number(best.centerX ?? (best.x + (best.width || 0) / 2));
  const cy = Number(best.centerY ?? (best.y + (best.height || 0) / 2));
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return { x: Math.round(cx), y: Math.round(cy), matches: els.length, via: "elements" };
}

async function resolvePoint(p) {
  if (Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
    return { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
  }
  if (p.target) {
    const at = await locate(String(p.target), p.window || null);
    if (at) return { x: at.x, y: at.y, matches: at.matches, via: at.via };
    throw new Error(`Could not find "${p.target}" on screen. Try the exact label as it appears, or observe first to see the list.`);
  }
  throw new Error("Give either x and y, or a target name to click.");
}

async function act(step) {
  const op = String(step.op || step.operation || "").toLowerCase().trim();
  if (op === "click" || op === "double_click" || op === "right_click") {
    const pt = await resolvePoint(step);
    const button = op === "right_click" ? "right" : "left";
    const clicks = op === "double_click" ? 2 : 1;
    return clickMouse({ x: pt.x, y: pt.y, button, clicks });
  }
  if (op === "type") {
    return typeText({ text: String(step.text ?? ""), intervalMs: 12 });
  }
  if (op === "press") {
    return pressKeys({ keys: String(step.keys || "") });
  }
  if (op === "scroll") {
    return scrollMouse({ amount: Number(step.amount) || -3, x: step.x ?? null, y: step.y ?? null });
  }
  if (op === "drag") {
    return dragMouse({ x1: Number(step.x1), y1: Number(step.y1), x2: Number(step.x2), y2: Number(step.y2) });
  }
  if (op === "wait") {
    await sleep(Math.min(10000, Number(step.ms) || 500));
    return { ok: true, action: "wait" };
  }
  throw new Error(`Unknown screen step '${op}'.`);
}

export async function screenAgentTool(opts = {}) {
  const p = opts && typeof opts === "object" ? opts : {};
  const op = String(p.operation || p.op || "observe").toLowerCase().trim();

  if (op === "observe") return observe({ window: p.window || null, maxElements: Number(p.maxElements) || 25 });

  if (["click", "double_click", "right_click", "type", "press", "scroll", "drag", "wait"].includes(op)) {
    const res = await act({ ...p, op });
    // Look again after every action so the caller sees the result on screen.
    await sleep(Number(p.settleMs) || 350);
    const after = await observe({ window: p.window || null, maxElements: 15 });
    return { ok: res?.ok !== false, action: `screen.${op}`, result: res, after };
  }

  if (op === "run_steps") {
    let steps = p.steps;
    if (typeof steps === "string") {
      try { steps = JSON.parse(steps); } catch { throw new Error("run_steps: 'steps' must be a JSON array."); }
    }
    if (!Array.isArray(steps) || !steps.length) throw new Error("run_steps needs a non-empty 'steps' array.");
    if (steps.length > MAX_STEPS) throw new Error(`run_steps allows at most ${MAX_STEPS} steps per call.`);
    const results = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i] && typeof steps[i] === "object" ? steps[i] : {};
      try {
        const r = await act({ ...s, window: s.window || p.window || null });
        const ok = r?.ok !== false;
        results.push({ step: i + 1, op: s.op || s.operation, ok, detail: r?.error || null });
        if (!ok) break;
      } catch (err) {
        results.push({ step: i + 1, op: s.op || s.operation, ok: false, detail: err?.message || String(err) });
        break;
      }
      await sleep(Number(s.settleMs) || 350);
    }
    const finalLook = await observe({ window: p.window || null, maxElements: 20 });
    const done = results.length === steps.length && results.every((r) => r.ok);
    return { ok: done, action: "screen.run_steps", completed: results.filter((r) => r.ok).length, total: steps.length, results, finalLook };
  }

  throw new Error(`Unsupported screen operation '${op}'. Valid: observe, click, double_click, right_click, type, press, scroll, drag, wait, run_steps.`);
}
