// Thin Node wrapper around native/DelshivImage.exe (compiled C#: capture, template match, grid regions).
// Each call starts one small process and reads one JSON line; no PowerShell and no per-pixel loops.
import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Inside a packed Electron build the exe is unpacked next to app.asar (see asarUnpack in package.json).
function exePath() {
  const p = path.join(__dirname, "native", "DelshivImage.exe");
  return p.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
}

let _available = null;
export function nativeAvailable() {
  if (_available === null) {
    _available = process.platform === "win32" && fs.existsSync(exePath());
  }
  return _available;
}

function run(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      exePath(),
      args.map(String),
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" },
      (err, stdout) => {
        const line = String(stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
        let out = null;
        try { out = line ? JSON.parse(line) : null; } catch { out = null; }
        if (!out) return reject(err || new Error("DelshivImage produced no output."));
        if (!out.ok) return reject(new Error(out.error || "DelshivImage failed."));
        resolve(out);
      }
    );
  });
}

// rect: { x, y, width, height } or null for the whole primary screen.
export function nativeCapture(outPath, rect = null) {
  const args = rect
    ? ["capture", outPath, rect.x, rect.y, rect.width, rect.height]
    : ["capture", outPath];
  return run(args, 15000);
}

export function nativeMatch(screenPng, templatePng, threshold) {
  return run(["match", screenPng, templatePng, threshold], 25000);
}

// Windows built-in OCR through native/DelshivOcr.exe. Resolves to { text, words:[{text,x,y,w,h}] }.
function ocrExePath() {
  const p = path.join(__dirname, "native", "DelshivOcr.exe");
  return p.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
}

export function nativeOcrAvailable() {
  return process.platform === "win32" && fs.existsSync(ocrExePath());
}

export function nativeOcr(imagePath, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    execFile(
      ocrExePath(),
      [imagePath],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" },
      (err, stdout) => {
        // Raw control characters (OCR can return them) would make the JSON invalid: replace them.
        const line = String(stdout || "").trim().split(/\r?\n/).filter((l) => l.startsWith("{")).pop() || "";
        const safeLine = line.replace(/[\u0000-\u001f]/g, " ");
        let out = null;
        try { out = safeLine ? JSON.parse(safeLine) : null; } catch { out = null; }
        if (!out) return reject(err || new Error("DelshivOcr produced no output."));
        if (!out.ok) return reject(new Error(out.error || "OCR failed."));
        resolve({ text: String(out.text || ""), words: Array.isArray(out.words) ? out.words : [] });
      }
    );
  });
}

// UI Automation element lookup through native/DelshivUia.exe (~0.8 s instead of ~2.5 s in PowerShell).
function uiaExePath() {
  const p = path.join(__dirname, "native", "DelshivUia.exe");
  return p.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
}

export function nativeUiaAvailable() {
  return process.platform === "win32" && fs.existsSync(uiaExePath());
}

export function nativeUia(maxElements = 25, windowFilter = "", timeoutMs = 12000) {
  const args = [String(maxElements)];
  if (windowFilter) args.push(String(windowFilter).slice(0, 120));
  return new Promise((resolve, reject) => {
    execFile(
      uiaExePath(),
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" },
      (err, stdout) => {
        const line = String(stdout || "").trim().split(/\r?\n/).filter((l) => l.startsWith("{")).pop() || "";
        const safeLine = line.replace(/[\u0000-\u001f]/g, " ");
        let out = null;
        try { out = safeLine ? JSON.parse(safeLine) : null; } catch { out = null; }
        if (!out) return reject(err || new Error("DelshivUia produced no output."));
        if (!out.ok) return reject(new Error(out.error || "UI Automation failed."));
        resolve(out);
      }
    );
  });
}

// Coarse 16x9 luma grid of a frame; equal grids mean the screen did not change.
export async function nativeFrameHash(imagePath) {
  const out = await run(["hash", imagePath], 10000);
  return String(out.grid || "");
}

export function nativeRegions(pngPath, limit) {
  return run(["regions", pngPath, limit], 15000);
}
