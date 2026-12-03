// Browser control through the Chrome DevTools Protocol (CDP).
// Reads real page elements (text, role, position) and clicks or types by element number,
// instead of guessing from screenshots. Chrome runs on its own debug profile, so the user's
// everyday Chrome profile is never touched.
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";

const DEBUG_PORT = 9222;
const DEBUG_HOST = "127.0.0.1";
const CHROME_CANDIDATES = [
  path.join(process.env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
  path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
  path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
];
const DEBUG_PROFILE_DIR = path.join(os.homedir(), "AppData", "Local", "DelshivAI", "chrome-debug-profile");

const ELEMENT_SELECTOR = [
  "a[href]", "button", "input", "textarea", "select", "summary",
  "[role=button]", "[role=link]", "[role=textbox]", "[role=menuitem]", "[role=tab]", "[role=checkbox]",
  "[contenteditable=true]",
].join(",");

function httpJson(pathname) {
  return fetch(`http://${DEBUG_HOST}:${DEBUG_PORT}${pathname}`, { signal: AbortSignal.timeout(2500) })
    .then((r) => {
      if (!r.ok) throw new Error(`Debug port HTTP ${r.status}`);
      return r.json();
    });
}

export async function isDebugChromeRunning() {
  try {
    await httpJson("/json/version");
    return true;
  } catch {
    return false;
  }
}

// Starts Chrome with the debug port if it is not already listening.
export async function ensureDebugChrome({ waitMs = 12000 } = {}) {
  if (await isDebugChromeRunning()) return { ok: true, started: false };
  const chromePath = CHROME_CANDIDATES.find((p) => p && fs.existsSync(p));
  if (!chromePath) return { ok: false, error: "Google Chrome was not found on this PC." };
  fs.mkdirSync(DEBUG_PROFILE_DIR, { recursive: true });
  const child = spawn(
    chromePath,
    [`--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${DEBUG_PROFILE_DIR}`, "--no-first-run", "--no-default-browser-check"],
    { detached: true, stdio: "ignore", windowsHide: false }
  );
  child.unref();
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (await isDebugChromeRunning()) return { ok: true, started: true };
    await new Promise((r) => setTimeout(r, 400));
  }
  return { ok: false, error: "Chrome did not open its debug port in time." };
}

export async function listPages() {
  const targets = await httpJson("/json/list");
  return targets
    .filter((t) => t.type === "page" && t.webSocketDebuggerUrl)
    .map((t) => ({ id: t.id, title: t.title || "", url: t.url || "", wsUrl: t.webSocketDebuggerUrl }));
}

// Minimal CDP client over the page's WebSocket.
function cdpCall(wsUrl, method, params = {}, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const id = 1;
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* ignore */ }
      reject(new Error(`CDP ${method} timed out`));
    }, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify({ id, method, params }));
    ws.onerror = () => { clearTimeout(timer); reject(new Error("CDP connection failed")); };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id !== id) return;
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      if (msg.error) reject(new Error(msg.error.message || "CDP error"));
      else resolve(msg.result);
    };
  });
}

// Runs one CDP sequence on a page, so several steps share one connection when needed.
async function withPage(pageId, steps) {
  const pages = await listPages();
  const page = pageId ? pages.find((p) => p.id === pageId) : pages[0];
  if (!page) throw new Error("No open Chrome page found on the debug browser.");
  return steps(page.wsUrl, page);
}

function evaluate(wsUrl, expression) {
  return cdpCall(wsUrl, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
    .then((r) => {
      if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "Page script failed");
      return r?.result?.value;
    });
}

// Lists visible, clickable page elements with a number for each one.
export async function browserElements({ pageId = "", max = 60 } = {}) {
  const limit = Math.min(150, Math.max(5, Number(max) || 60));
  return withPage(pageId, async (wsUrl, page) => {
    const script = `(() => {
      const sel = ${JSON.stringify(ELEMENT_SELECTOR)};
      const out = [];
      document.querySelectorAll("[data-jarvis-id]").forEach((n) => n.removeAttribute("data-jarvis-id"));
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
        const st = getComputedStyle(el);
        if (st.visibility === "hidden" || st.display === "none" || parseFloat(st.opacity) === 0) continue;
        const raw = el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || el.innerText || el.value || el.name || "";
        const name = String(raw).replace(/\\s+/g, " ").trim().slice(0, 80);
        const n = out.length;
        el.setAttribute("data-jarvis-id", String(n));
        out.push({ n, tag: el.tagName.toLowerCase(), type: el.type || "", name, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
        if (out.length >= ${limit}) break;
      }
      return out;
    })()`;
    const elements = (await evaluate(wsUrl, script)) || [];
    return { ok: true, page: { title: page.title, url: page.url }, count: elements.length, elements };
  });
}

// Clicks element number n from the last browserElements() list, using real mouse events.
export async function browserClick({ pageId = "", n }) {
  const idx = Number(n);
  if (!Number.isInteger(idx) || idx < 0) throw new Error("Element number (n) is required.");
  return withPage(pageId, async (wsUrl) => {
    const pos = await evaluate(wsUrl, `(() => {
      const el = document.querySelector('[data-jarvis-id="${idx}"]');
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), name: (el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 60) };
    })()`);
    if (!pos) throw new Error(`Element ${idx} is not on the page any more. Run browserElements again.`);
    await cdpCall(wsUrl, "Input.dispatchMouseEvent", { type: "mouseMoved", x: pos.x, y: pos.y });
    await cdpCall(wsUrl, "Input.dispatchMouseEvent", { type: "mousePressed", x: pos.x, y: pos.y, button: "left", clickCount: 1 });
    await cdpCall(wsUrl, "Input.dispatchMouseEvent", { type: "mouseReleased", x: pos.x, y: pos.y, button: "left", clickCount: 1 });
    return { ok: true, clicked: n, name: pos.name };
  });
}

// Focuses element number n and types text into it.
export async function browserType({ pageId = "", n, text = "", pressEnter = false }) {
  const idx = Number(n);
  if (!Number.isInteger(idx) || idx < 0) throw new Error("Element number (n) is required.");
  return withPage(pageId, async (wsUrl) => {
    const focused = await evaluate(wsUrl, `(() => {
      const el = document.querySelector('[data-jarvis-id="${idx}"]');
      if (!el) return false;
      el.scrollIntoView({ block: "center", inline: "center" });
      el.focus();
      if ("value" in el && el.tagName !== "SELECT") el.value = "";
      return true;
    })()`);
    if (!focused) throw new Error(`Element ${idx} is not on the page any more. Run browserElements again.`);
    await cdpCall(wsUrl, "Input.insertText", { text: String(text || "") });
    if (pressEnter) {
      await cdpCall(wsUrl, "Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await cdpCall(wsUrl, "Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    }
    return { ok: true, typed: String(text || "").length, pressedEnter: Boolean(pressEnter) };
  });
}
