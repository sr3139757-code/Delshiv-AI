// Window manager & mouse/keyboard automation for Delshiv AI (Windows PowerShell + Win32 user32.dll).
// Includes smooth human-like mouse movement, corner failsafe, physical-mouse abort,
// non-ASCII clipboard paste/restore, and password/OTP/PIN/card field guards.
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { runPowerShell } from "./shared-utils.js";
import { describeScreen, findOnScreen, findTextOnScreen, findUiElements, getLiveScreenState, scanScreenNow } from "./windows-ocr.js";
import { getAutomationConfig } from "./src/config/appConfig.js";

// Tuning and kill switch come from src/config/appConfig.js (env-overridable).
const AUTO = getAutomationConfig();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const STOP_SIGNAL = { stopped: false, reason: "" };
let _stopResetTimer = null;

export function stopAutomation(reason = "stopped by user") {
  STOP_SIGNAL.stopped = true;
  STOP_SIGNAL.reason = String(reason || "stopped by user");
  if (_stopResetTimer) clearTimeout(_stopResetTimer);
  _stopResetTimer = setTimeout(() => {
    STOP_SIGNAL.stopped = false;
    STOP_SIGNAL.reason = "";
    _stopResetTimer = null;
  }, 4500);
  if (typeof _stopResetTimer?.unref === "function") _stopResetTimer.unref();
  return { ok: true, stopped: true, reason: STOP_SIGNAL.reason };
}

export function resetAutomationStop() {
  if (_stopResetTimer) {
    clearTimeout(_stopResetTimer);
    _stopResetTimer = null;
  }
  STOP_SIGNAL.stopped = false;
  STOP_SIGNAL.reason = "";
  return { ok: true, stopped: false };
}

export function isAutomationStopped() {
  return Boolean(STOP_SIGNAL.stopped);
}

const SENSITIVE_FIELD_RE = /\b(?:password|passcode|passwd|otp|pin|card\s*number|credit\s*card|debit\s*card|cvv|cvc)\b|[•*]{4,}/i;

const VALID_WINDOW_OPS = new Set([
  "list", "focus", "activate", "minimize", "maximize", "restore", "restore_windows", "restore_all", "undo_minimize", "snap_left", "snap_right", "close", "show_desktop", "minimize_all",
]);

const WIN32_TYPE = `
Add-Type -AssemblyName System.Windows.Forms
if (-not ([System.Management.Automation.PSTypeName]'DelshivWin32').Type) {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class DelshivWin32 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, int dwExtraInfo);
}
"@
}
# Must run before any cursor or screen-size call: makes coordinates physical pixels,
# matching the screenshots and OCR/template coordinates (otherwise scaled displays drift).
[void][DelshivWin32]::SetProcessDPIAware()`;

export async function listWindows() {
  const ps = `Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } | Select-Object Id, ProcessName, MainWindowTitle, @{N='Handle';E={$_.MainWindowHandle.ToInt64()}} | ConvertTo-Json -Compress`;
  const raw = await runPowerShell(ps, { timeout: 10000 });
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

export async function manageWindows({ operation = "list", target = "", runPs = runPowerShell } = {}) {
  const op = String(operation || "list").toLowerCase().trim();
  if (!VALID_WINDOW_OPS.has(op)) {
    throw new Error(`Unsupported window operation '${op}'. Valid: ${[...VALID_WINDOW_OPS].join(", ")}.`);
  }
  if (op === "list") {
    const windows = await listWindows();
    return { ok: true, action: "manageWindows (list)", windows, message: windows.length ? `${windows.length} open window(s).` : "No titled windows found." };
  }
  const q = String(target || "").trim();
  if (op === "show_desktop" || op === "minimize_all" || (op === "minimize" && /^(all|\*|desktop)$/i.test(q))) {
    await runPs(`(New-Object -ComObject Shell.Application).MinimizeAll()`, { timeout: 10000 });
    return { ok: true, action: `manageWindows (${op})`, message: "Minimized all windows to show Desktop." };
  }
  if (op === "restore_windows" || op === "restore_all" || op === "undo_minimize" || (op === "restore" && /^(all|\*|windows)$/i.test(q))) {
    await runPs(`(New-Object -ComObject Shell.Application).UndoMinimizeAll()`, { timeout: 10000 });
    return { ok: true, action: `manageWindows (${op})`, message: "Restored all minimized windows." };
  }
  if ((op === "focus" || op === "activate") && !q) {
    throw new Error(`Window target (app/title) is required for "${op}".`);
  }
  const safeQ = q.replace(/'/g, "''");

  const ps = `${WIN32_TYPE}
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class DelshivFgWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
}
"@
$q = '${safeQ}'
$h = [IntPtr]::Zero
$winTitle = ""
$procName = ""
if ($q) {
  $proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and ($_.MainWindowTitle -like "*$q*" -or $_.ProcessName -like "*$q*") } | Select-Object -First 1
  if (-not $proc) { throw "No open window matching '$q'." }
  $h = $proc.MainWindowHandle
  $winTitle = $proc.MainWindowTitle
  $procName = $proc.ProcessName
} else {
  $h = [DelshivFgWin]::GetForegroundWindow()
  if ($h -eq [IntPtr]::Zero) { throw "No active foreground window found." }
  $sb = New-Object System.Text.StringBuilder 256
  [void][DelshivFgWin]::GetWindowText($h, $sb, 256)
  $winTitle = $sb.ToString()
  $procName = "foreground"
}
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
switch ('${op}') {
  'focus'      { [DelshivWin32]::ShowWindow($h, 9) | Out-Null; if (-not [DelshivWin32]::SetForegroundWindow($h)) { throw 'Window front par nahi aa saki.' } }
  'activate'   { [DelshivWin32]::ShowWindow($h, 9) | Out-Null; if (-not [DelshivWin32]::SetForegroundWindow($h)) { throw 'Window front par nahi aa saki.' } }
  'minimize'   { [DelshivWin32]::ShowWindow($h, 6) | Out-Null }
  'maximize'   { [DelshivWin32]::ShowWindow($h, 3) | Out-Null }
  'restore'    { [DelshivWin32]::ShowWindow($h, 9) | Out-Null }
  'snap_left'  { [DelshivWin32]::ShowWindow($h, 9) | Out-Null; [DelshivWin32]::MoveWindow($h, $wa.X, $wa.Y, [int]($wa.Width/2), $wa.Height, $true) | Out-Null; [DelshivWin32]::SetForegroundWindow($h) | Out-Null }
  'snap_right' { [DelshivWin32]::ShowWindow($h, 9) | Out-Null; [DelshivWin32]::MoveWindow($h, $wa.X + [int]($wa.Width/2), $wa.Y, [int]($wa.Width/2), $wa.Height, $true) | Out-Null; [DelshivWin32]::SetForegroundWindow($h) | Out-Null }
  'close'      { [DelshivWin32]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null }
}
@{ title = $winTitle; process = $procName; op = '${op}' } | ConvertTo-Json -Compress`;

  const out = JSON.parse(await runPs(ps, { timeout: 10000 }));
  return { ok: true, action: `manageWindows (${op})`, window: out, message: `${op}: "${out.title}" (${out.process}).` };
}

function toSendKeysCombo(keys) {
  const parts = String(keys || "").toLowerCase().split("+").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error("keys is required (e.g. 'ctrl+c', 'alt+tab', 'enter').");
  const modMap = { ctrl: "^", control: "^", alt: "%", shift: "+" };
  const keyMap = {
    enter: "{ENTER}", return: "{ENTER}", tab: "{TAB}", esc: "{ESC}", escape: "{ESC}",
    backspace: "{BACKSPACE}", delete: "{DELETE}", del: "{DELETE}", space: " ",
    insert: "{INSERT}", ins: "{INSERT}",
    pageup: "{PGUP}", pgup: "{PGUP}", pagedown: "{PGDN}", pgdn: "{PGDN}",
    up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}", home: "{HOME}", end: "{END}",
    capslock: "{CAPSLOCK}", numlock: "{NUMLOCK}", prtsc: "{PRTSC}", printscreen: "{PRTSC}",
    plus: "{+}",
    f1: "{F1}", f2: "{F2}", f3: "{F3}", f4: "{F4}", f5: "{F5}", f6: "{F6}",
    f7: "{F7}", f8: "{F8}", f9: "{F9}", f10: "{F10}", f11: "{F11}", f12: "{F12}",
  };
  let mods = "";
  const main = [];
  for (const p of parts) {
    if (p === "win" || p === "windows" || p === "super" || p === "meta") {
      throw new Error(`Modifier "${p}" is not supported by Windows SendKeys.`);
    }
    if (modMap[p]) mods += modMap[p];
    else if (keyMap[p]) main.push(keyMap[p]);
    else if (p.length === 1) main.push(/[+^%~(){}[\]]/.test(p) ? `{${p}}` : p);
    else main.push(`{${p.toUpperCase()}}`);
  }
  if (!main.length) throw new Error(`Invalid hotkey "${keys}".`);
  return mods + main.join("");
}

function escapeSendKeysText(text) {
  return String(text || "")
    .replace(/([+^%~(){}[\]])/g, "{$1}")
    .replace(/\r?\n/g, "{ENTER}");
}

// Virtual screen = bounding box of ALL monitors. Left/top can be negative (monitors left of or
// above the primary one), and SetCursorPos accepts those coordinates. Values are physical pixels
// because WIN32_TYPE calls SetProcessDPIAware() first.
const SM_VLEFT = 76;
const SM_VTOP = 77;
const SM_VWIDTH = 78;
const SM_VHEIGHT = 79;

// ---- Persistent mouse helper -------------------------------------------------------------
// One PowerShell process stays alive with the Win32 types already compiled. Each action is one
// JSON line in and one JSON line out, so clicks no longer start a new PowerShell per action.
const HELPER = { proc: null, buf: "", pending: null, queue: Promise.resolve() };

function helperScript() {
  return `${WIN32_TYPE}
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
function Pt { $p = New-Object DelshivWin32+POINT; [void][DelshivWin32]::GetCursorPos([ref]$p); return $p }
function Metrics { return @{ left = [DelshivWin32]::GetSystemMetrics(76); top = [DelshivWin32]::GetSystemMetrics(77); width = [DelshivWin32]::GetSystemMetrics(78); height = [DelshivWin32]::GetSystemMetrics(79) } }
function Emit($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
function InCorner([int]$x, [int]$y, $mt, [int]$m) {
  $rx = $x - $mt.left; $ry = $y - $mt.top
  $nearX = ($rx -le $m) -or ($rx -ge ($mt.width - 1 - $m))
  $nearY = ($ry -le $m) -or ($ry -ge ($mt.height - 1 - $m))
  return ($nearX -and $nearY)
}
function DoPos { $p = Pt; $mt = Metrics; Emit @{ s = 'OK'; x = $p.X; y = $p.Y; left = $mt.left; top = $mt.top; width = $mt.width; height = $mt.height } }
function DoMove($req) {
  $c = $req.cfg; $mt = Metrics; $p0 = Pt
  $sx = $p0.X; $sy = $p0.Y
  $tx = [Math]::Max($mt.left, [Math]::Min($mt.left + $mt.width - 1, [int]$req.x))
  $ty = [Math]::Max($mt.top, [Math]::Min($mt.top + $mt.height - 1, [int]$req.y))
  if (InCorner $sx $sy $mt $c.cornerMarginPx) { Emit @{ s = 'FAILSAFE'; x = $sx; y = $sy }; return }
  $dist = [Math]::Sqrt([Math]::Pow($tx - $sx, 2) + [Math]::Pow($ty - $sy, 2))
  $dur = [double]$req.durSec
  if ($dur -gt 0 -and $dist -gt $c.longMoveDistancePx -and $dur -lt $c.longMoveMinSec) { $dur = [double]$c.longMoveMinSec }
  if ($dur -le 0) { $steps = 1; $stepMs = 0 } else {
    $steps = [int][Math]::Max($c.stepsMin, [Math]::Min($c.stepsMax, [Math]::Round($dur * $c.stepsPerSec)))
    $stepMs = [int][Math]::Max($c.minStepMs, [Math]::Round($dur * 1000 / $steps))
  }
  $prevX = $sx; $prevY = $sy
  for ($i = 1; $i -le $steps; $i++) {
    $t = $i / [double]$steps
    $ease = if ($t -lt 0.5) { 2 * $t * $t } else { 1 - [Math]::Pow(-2 * $t + 2, 2) / 2 }
    $nx = [int][Math]::Round($sx + ($tx - $sx) * $ease)
    $ny = [int][Math]::Round($sy + ($ty - $sy) * $ease)
    $pt = Pt
    if ([Math]::Abs($pt.X - $prevX) -gt $c.physicalMoveThresholdPx -or [Math]::Abs($pt.Y - $prevY) -gt $c.physicalMoveThresholdPx) { Emit @{ s = 'PHYSICAL_MOVE'; x = $pt.X; y = $pt.Y }; return }
    if (InCorner $pt.X $pt.Y $mt $c.cornerMarginPx) { Emit @{ s = 'FAILSAFE'; x = $pt.X; y = $pt.Y }; return }
    [DelshivWin32]::SetCursorPos($nx, $ny) | Out-Null
    $prevX = $nx; $prevY = $ny
    if ($stepMs -gt 0) { [System.Threading.Thread]::Sleep($stepMs) }
  }
  $f = Pt
  Emit @{ s = 'OK'; x = $f.X; y = $f.Y; tx = $tx; ty = $ty }
}
function DoClick($req) {
  $down = [uint32]$req.down; $up = [uint32]$req.up; $n = [int]$req.count
  for ($k = 0; $k -lt $n; $k++) {
    if ($k -gt 0) { [System.Threading.Thread]::Sleep(60) }
    [DelshivWin32]::mouse_event($down, 0, 0, 0, 0)
    [DelshivWin32]::mouse_event($up, 0, 0, 0, 0)
  }
  Emit @{ s = 'OK' }
}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  if ($line.Trim() -eq '') { continue }
  try {
    $req = $line | ConvertFrom-Json
    switch ($req.cmd) {
      'pos'   { DoPos }
      'move'  { DoMove $req }
      'click' { DoClick $req }
      default { Emit @{ s = 'ERROR'; msg = 'unknown command' } }
    }
  } catch { Emit @{ s = 'ERROR'; msg = $_.Exception.Message } }
}`;
}

function startHelper() {
  const encoded = Buffer.from(helperScript(), "utf16le").toString("base64");
  const psExe = path.join(process.env.SystemRoot || "C:\\Windows", "System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  const proc = spawn(
    fs.existsSync(psExe) ? psExe : "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }
  );
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    HELPER.buf += chunk;
    let nl;
    while ((nl = HELPER.buf.indexOf("\n")) >= 0) {
      const line = HELPER.buf.slice(0, nl).trim();
      HELPER.buf = HELPER.buf.slice(nl + 1);
      if (line.startsWith("{") && HELPER.pending) {
        const p = HELPER.pending;
        HELPER.pending = null;
        p.resolve(line);
      }
    }
  });
  const fail = (err) => {
    if (HELPER.proc === proc) HELPER.proc = null;
    HELPER.buf = "";
    if (HELPER.pending) {
      const p = HELPER.pending;
      HELPER.pending = null;
      p.reject(err);
    }
  };
  proc.on("error", fail);
  proc.stdin.on("error", fail);
  proc.on("exit", () => fail(new Error("Mouse helper stopped unexpectedly.")));
  // Do not keep the Node process alive just for the helper (scripts and tests must still exit).
  proc.unref();
  proc.stdin?.unref?.();
  proc.stdout?.unref?.();
  HELPER.proc = proc;
  return proc;
}

// Sends one request and resolves with the helper's JSON reply. Requests run one at a time.
function helperRequest(obj, timeoutMs = AUTO.psTimeoutMs) {
  const run = () => new Promise((resolve, reject) => {
    if (!HELPER.proc) startHelper();
    const proc = HELPER.proc;
    const timer = setTimeout(() => {
      HELPER.pending = null;
      try { proc.kill(); } catch { /* ignore */ }
      reject(new Error("Mouse helper did not answer in time."));
    }, timeoutMs);
    HELPER.pending = {
      resolve: (line) => { clearTimeout(timer); resolve(line); },
      reject: (err) => { clearTimeout(timer); reject(err); },
    };
    proc.stdin.write(JSON.stringify(obj) + "\n");
  });
  const p = HELPER.queue.then(run, run);
  HELPER.queue = p.then(() => undefined, () => undefined);
  return p;
}

function helperResult(line) {
  const o = JSON.parse(line);
  if (o.s === "ERROR") throw new Error(o.msg || "Mouse helper error.");
  return o;
}

function useHelper(runPs) {
  return Boolean(AUTO.helper) && runPs === runPowerShell;
}

function helperCfg() {
  return {
    cornerMarginPx: AUTO.cornerMarginPx,
    physicalMoveThresholdPx: AUTO.physicalMoveThresholdPx,
    longMoveDistancePx: AUTO.longMoveDistancePx,
    longMoveMinSec: AUTO.longMoveMinSec,
    stepsPerSec: AUTO.stepsPerSec,
    stepsMin: AUTO.stepsMin,
    stepsMax: AUTO.stepsMax,
    minStepMs: AUTO.minStepMs,
  };
}

// Start the helper ahead of the first action (call once at app start to avoid the first-use delay).
export function prewarmMouseHelper() {
  if (AUTO.helper && !HELPER.proc) startHelper();
}

process.on("exit", () => { try { HELPER.proc?.kill(); } catch { /* ignore */ } });

function withBounds(cur) {
  return {
    x: Number(cur.x) || 0,
    y: Number(cur.y) || 0,
    left: Number(cur.left) || 0,
    top: Number(cur.top) || 0,
    width: Math.max(1, Number(cur.width) || 1920),
    height: Math.max(1, Number(cur.height) || 1080),
  };
}

// True when the cursor sits within cornerMarginPx of any corner of the virtual screen.
function isCornerFailSafe(cur) {
  const m = AUTO.cornerMarginPx;
  const rx = cur.x - cur.left;
  const ry = cur.y - cur.top;
  const nearX = rx <= m || rx >= cur.width - 1 - m;
  const nearY = ry <= m || ry >= cur.height - 1 - m;
  return nearX && nearY;
}

async function getScreenAndCursorPs(runPs = runPowerShell) {
  if (useHelper(runPs)) {
    return withBounds(helperResult(await helperRequest({ cmd: "pos" }, 8000)));
  }
  const ps = `${WIN32_TYPE}
$pt = New-Object DelshivWin32+POINT
[void][DelshivWin32]::GetCursorPos([ref]$pt)
@{ x = $pt.X; y = $pt.Y; left = [DelshivWin32]::GetSystemMetrics(${SM_VLEFT}); top = [DelshivWin32]::GetSystemMetrics(${SM_VTOP}); width = [DelshivWin32]::GetSystemMetrics(${SM_VWIDTH}); height = [DelshivWin32]::GetSystemMetrics(${SM_VHEIGHT}) } | ConvertTo-Json -Compress`;
  const raw = await runPs(ps, { timeout: AUTO.psTimeoutMs });
  const line = String(raw || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("{")).pop();
  return withBounds(line ? JSON.parse(line) : {});
}

// Cursor reader used by every action: an injected getCursorFn (tests) wins; otherwise the
// live PowerShell reader. Callers compare against getScreenAndCursorPs to know which is in use.
function cursorReader(getCursorFn) {
  return typeof getCursorFn === "function" ? getCursorFn : getScreenAndCursorPs;
}

// Builds ONE PowerShell script that does the whole move. In "live" mode it reads the cursor and
// the virtual-screen size itself, so no separate lookup process is needed. In injected mode the
// start point and bounds come from the caller (used by tests).
function buildMoveScript({ live, cur = null, rawX = 0, rawY = 0, durSec }) {
  const prelude = live
    ? `$pt0 = New-Object DelshivWin32+POINT
[void][DelshivWin32]::GetCursorPos([ref]$pt0)
$vl = [DelshivWin32]::GetSystemMetrics(${SM_VLEFT}); $vt = [DelshivWin32]::GetSystemMetrics(${SM_VTOP})
$vw = [DelshivWin32]::GetSystemMetrics(${SM_VWIDTH}); $vh = [DelshivWin32]::GetSystemMetrics(${SM_VHEIGHT})
$sx = $pt0.X; $sy = $pt0.Y
$tx = [Math]::Max($vl, [Math]::Min($vl + $vw - 1, ${rawX}))
$ty = [Math]::Max($vt, [Math]::Min($vt + $vh - 1, ${rawY}))`
    : `$vl = ${cur.left}; $vt = ${cur.top}; $vw = ${cur.width}; $vh = ${cur.height}
$sx = ${cur.x}; $sy = ${cur.y}; $tx = ${cur.tx}; $ty = ${cur.ty}`;

  return `${WIN32_TYPE}
${prelude}
$m = ${AUTO.cornerMarginPx}
function InCorner([int]$x, [int]$y) {
  $rx = $x - $vl; $ry = $y - $vt
  $nearX = ($rx -le $m) -or ($rx -ge ($vw - 1 - $m))
  $nearY = ($ry -le $m) -or ($ry -ge ($vh - 1 - $m))
  return ($nearX -and $nearY)
}
function Emit($obj) { Write-Output ($obj | ConvertTo-Json -Compress) }
$dist = [Math]::Sqrt([Math]::Pow($tx - $sx, 2) + [Math]::Pow($ty - $sy, 2))
$dur = ${durSec}
if ($dist -gt ${AUTO.longMoveDistancePx} -and $dur -lt ${AUTO.longMoveMinSec}) { $dur = ${AUTO.longMoveMinSec} }
$steps = [int][Math]::Max(${AUTO.stepsMin}, [Math]::Min(${AUTO.stepsMax}, [Math]::Round($dur * ${AUTO.stepsPerSec})))
$stepMs = [int][Math]::Max(${AUTO.minStepMs}, [Math]::Round($dur * 1000 / $steps))
if (InCorner $sx $sy) { Emit @{ s = 'FAILSAFE'; x = $sx; y = $sy }; exit 0 }
$prevX = $sx; $prevY = $sy
for ($i = 1; $i -le $steps; $i++) {
  $t = $i / [double]$steps
  $ease = if ($t -lt 0.5) { 2 * $t * $t } else { 1 - [Math]::Pow(-2 * $t + 2, 2) / 2 }
  $nx = [int][Math]::Round($sx + ($tx - $sx) * $ease)
  $ny = [int][Math]::Round($sy + ($ty - $sy) * $ease)
  $pt = New-Object DelshivWin32+POINT
  [void][DelshivWin32]::GetCursorPos([ref]$pt)
  if ([Math]::Abs($pt.X - $prevX) -gt ${AUTO.physicalMoveThresholdPx} -or [Math]::Abs($pt.Y - $prevY) -gt ${AUTO.physicalMoveThresholdPx}) {
    Emit @{ s = 'PHYSICAL_MOVE'; x = $pt.X; y = $pt.Y }; exit 0
  }
  if (InCorner $pt.X $pt.Y) { Emit @{ s = 'FAILSAFE'; x = $pt.X; y = $pt.Y }; exit 0 }
  [DelshivWin32]::SetCursorPos($nx, $ny) | Out-Null
  $prevX = $nx; $prevY = $ny
  [System.Threading.Thread]::Sleep($stepMs)
}
$f = New-Object DelshivWin32+POINT
[void][DelshivWin32]::GetCursorPos([ref]$f)
Emit @{ s = 'OK'; x = $f.X; y = $f.Y; tx = $tx; ty = $ty }`;
}

// Reads the script output. The last JSON line holds the result; plain tokens are accepted too.
function parseMoveOutput(raw) {
  const text = String(raw || "");
  const jsonLine = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("{")).pop();
  if (jsonLine) {
    try {
      const o = JSON.parse(jsonLine);
      return { status: String(o.s || "OK"), x: o.x, y: o.y, tx: o.tx, ty: o.ty };
    } catch { /* fall through to token check */ }
  }
  if (text.includes("FAILSAFE")) return { status: "FAILSAFE" };
  if (text.includes("PHYSICAL_MOVE")) return { status: "PHYSICAL_MOVE" };
  return { status: "OK" };
}

export async function moveMouse({
  x,
  y,
  duration = 0.4,
  runPs = runPowerShell,
  getCursorFn = null,
} = {}) {
  try {
    if (!AUTO.enabled) {
      return { ok: false, action: "moveMouse", x: 0, y: 0, error: "Mouse automation is disabled in config (DELSHIV_MOUSE_AUTOMATION=0)." };
    }
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "moveMouse", x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }
    const rawX = Number(x);
    const rawY = Number(y);
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
      return { ok: false, action: "moveMouse", x: 0, y: 0, error: "Valid numeric coordinates (x, y) are required." };
    }
    const durSec = duration === undefined ? 0.4 : Math.max(0, Number(duration) || 0);
    const live = cursorReader(getCursorFn) === getScreenAndCursorPs;
    let tx = null;
    let ty = null;
    let st;

    if (live && useHelper(runPs)) {
      // Fast path: the warm helper does the whole move and returns the real cursor position.
      const res = helperResult(await helperRequest({
        cmd: "move", x: Math.round(rawX), y: Math.round(rawY), durSec, cfg: helperCfg(),
      }));
      st = { status: res.s, x: res.x, y: res.y, tx: res.tx, ty: res.ty };
    } else {
      const minDur = Math.max(AUTO.minMoveSec, durSec);
      let script;
      if (live) {
        script = buildMoveScript({ live: true, rawX: Math.round(rawX), rawY: Math.round(rawY), durSec: minDur });
      } else {
        const cur = withBounds(await cursorReader(getCursorFn)(runPs));
        if (isCornerFailSafe(cur)) {
          stopAutomation("failsafe triggered - user stopped automation");
          return { ok: false, action: "moveMouse", x: cur.x, y: cur.y, error: "failsafe triggered - user stopped automation" };
        }
        tx = Math.max(cur.left, Math.min(cur.left + cur.width - 1, Math.round(rawX)));
        ty = Math.max(cur.top, Math.min(cur.top + cur.height - 1, Math.round(rawY)));
        script = buildMoveScript({ live: false, cur: { ...cur, tx, ty }, durSec: minDur });
      }
      st = parseMoveOutput(await runPs(script, { timeout: AUTO.psTimeoutMs }));
    }
    const cursor = Number.isFinite(Number(st.x)) && Number.isFinite(Number(st.y))
      ? { x: Number(st.x), y: Number(st.y) }
      : null;

    if (st.status === "FAILSAFE") {
      stopAutomation("failsafe triggered - user stopped automation");
      return { ok: false, action: "moveMouse", x: cursor?.x ?? 0, y: cursor?.y ?? 0, error: "failsafe triggered - user stopped automation" };
    }
    if (st.status === "PHYSICAL_MOVE") {
      stopAutomation("physical mouse movement detected - control returned to user");
      return { ok: false, action: "moveMouse", x: cursor?.x ?? 0, y: cursor?.y ?? 0, error: "physical mouse movement detected - control returned to user" };
    }

    const finalX = Number.isFinite(Number(st.tx)) ? Number(st.tx) : tx;
    const finalY = Number.isFinite(Number(st.ty)) ? Number(st.ty) : ty;
    if (finalX === null || finalY === null) {
      return { ok: false, action: "moveMouse", x: 0, y: 0, error: "Cursor move returned no target position." };
    }
    return {
      ok: true,
      action: "moveMouse",
      x: finalX,
      y: finalY,
      cursor, // real cursor position after the move (null when a test reader is injected)
      error: null,
      message: `Moved mouse smoothly to (${finalX}, ${finalY}).`,
    };
  } catch (err) {
    return { ok: false, action: "moveMouse", x: 0, y: 0, error: err?.message || String(err) };
  }
}

// Confirms the real cursor is on (x, y) before a click. If it is not, re-issues a short
// move (up to 2 corrections). Returns ok:false instead of clicking at the wrong place.
// `known` is the cursor position returned by the move itself, so the common case needs no extra
// PowerShell call. Retries re-issue a short move (up to verifyRetries) before cancelling.
async function ensureCursorAt(x, y, { runPs = runPowerShell, getCursorFn = null, known = null } = {}) {
  const tol = AUTO.verifyTolerancePx;
  const read = async () => withBounds(await cursorReader(getCursorFn)(runPs));
  let cur = known ?? (await read());
  for (let attempt = 0; ; attempt++) {
    if (Math.abs(cur.x - x) <= tol && Math.abs(cur.y - y) <= tol) {
      return { ok: true, x: cur.x, y: cur.y, error: null };
    }
    if (attempt >= AUTO.verifyRetries) break;
    const fix = await moveMouse({ x, y, duration: AUTO.correctionMoveSec, runPs, getCursorFn });
    if (!fix.ok) return { ok: false, x: cur.x, y: cur.y, error: fix.error };
    cur = fix.cursor ?? (await read());
  }
  return {
    ok: false,
    x: cur.x,
    y: cur.y,
    error: `Cursor is at (${cur.x}, ${cur.y}) but the target is (${x}, ${y}); click cancelled to avoid clicking the wrong place.`,
  };
}

export async function clickMouse({
  x = null,
  y = null,
  button = "left",
  clicks = 1,
  runPs = runPowerShell,
  getCursorFn = null,
} = {}) {
  try {
    if (!AUTO.enabled) {
      return { ok: false, action: "click", x: 0, y: 0, error: "Mouse automation is disabled in config (DELSHIV_MOUSE_AUTOMATION=0)." };
    }
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "click", x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }
    const btn = String(button || "left").toLowerCase().trim();
    if (!["left", "right", "middle"].includes(btn)) {
      return { ok: false, action: "click", x: 0, y: 0, error: `Invalid mouse button "${button}". Allowed: left, right, middle.` };
    }
    const nClicks = Number(clicks) === 2 ? 2 : 1;

    let finalX = 0;
    let finalY = 0;
    if (x !== null && x !== undefined && y !== null && y !== undefined) {
      const mv = await moveMouse({ x, y, duration: AUTO.clickMoveSec, runPs, getCursorFn });
      if (!mv.ok) return { ok: false, action: "click", x: mv.x, y: mv.y, error: mv.error };
      finalX = mv.x;
      finalY = mv.y;
      await sleep(AUTO.settleMs);
      if (STOP_SIGNAL.stopped) {
        return { ok: false, action: "click", x: finalX, y: finalY, error: STOP_SIGNAL.reason || "stopped by user" };
      }
      const at = await ensureCursorAt(finalX, finalY, { runPs, getCursorFn, known: mv.cursor });
      if (!at.ok) return { ok: false, action: "click", x: at.x, y: at.y, error: at.error };
    } else {
      const cur = withBounds(await cursorReader(getCursorFn)(runPs));
      if (isCornerFailSafe(cur)) {
        stopAutomation("failsafe triggered - user stopped automation");
        return { ok: false, action: "click", x: cur.x, y: cur.y, error: "failsafe triggered - user stopped automation" };
      }
      finalX = cur.x;
      finalY = cur.y;
    }

    const flags = btn === "right" ? ["0x0008", "0x0010"] : btn === "middle" ? ["0x0020", "0x0040"] : ["0x0002", "0x0004"];
    const oneClick = `[DelshivWin32]::mouse_event(${flags[0]},0,0,0,0); [DelshivWin32]::mouse_event(${flags[1]},0,0,0,0)`;
    const code = nClicks === 2 ? `${oneClick}; [System.Threading.Thread]::Sleep(60); ${oneClick}` : oneClick;
    if (useHelper(runPs)) {
      const [down, up] = btn === "right" ? [8, 16] : btn === "middle" ? [32, 64] : [2, 4];
      helperResult(await helperRequest({ cmd: "click", down, up, count: nClicks }, 10000));
    } else {
      await runPs(`${WIN32_TYPE}\n${code}`, { timeout: 10000 });
    }
    return { ok: true, action: nClicks === 2 ? "double_click" : "click", x: finalX, y: finalY, error: null, message: `${nClicks === 2 ? "Double-clicked" : "Clicked"} ${btn} at (${finalX}, ${finalY}).` };
  } catch (err) {
    return { ok: false, action: "click", x: 0, y: 0, error: err?.message || String(err) };
  }
}

export async function scrollMouse({ amount, x = null, y = null, runPs = runPowerShell, getCursorFn = getScreenAndCursorPs } = {}) {
  try {
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "scroll", x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user" };
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt === 0) {
      return { ok: false, action: "scroll", x: 0, y: 0, error: "Non-zero numeric scroll amount is required." };
    }
    let fx = 0; let fy = 0;
    if (x !== null && x !== undefined && y !== null && y !== undefined) {
      const mv = await moveMouse({ x, y, duration: 0.3, runPs, getCursorFn });
      if (!mv.ok) return { ok: false, action: "scroll", x: mv.x, y: mv.y, error: mv.error };
      fx = mv.x; fy = mv.y;
    }
    const wheelDelta = Math.round(amt * 120);
    await runPs(`${WIN32_TYPE}\n[DelshivWin32]::mouse_event(0x0800, 0, 0, ${wheelDelta}, 0)`, { timeout: 10000 });
    return { ok: true, action: "scroll", x: fx, y: fy, error: null, message: `Scrolled ${amt > 0 ? "up" : "down"} (${Math.abs(amt)}).` };
  } catch (err) {
    return { ok: false, action: "scroll", x: 0, y: 0, error: err?.message || String(err) };
  }
}

export async function dragMouse({ x1, y1, x2, y2, duration = 0.6, runPs = runPowerShell, getCursorFn = getScreenAndCursorPs } = {}) {
  try {
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "drag", x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user" };
    }
    const mv1 = await moveMouse({ x: x1, y: y1, duration: 0.3, runPs, getCursorFn });
    if (!mv1.ok) return { ok: false, action: "drag", x: mv1.x, y: mv1.y, error: mv1.error };
    await runPs(`${WIN32_TYPE}\n[DelshivWin32]::mouse_event(0x0002,0,0,0,0)`, { timeout: 8000 });
    const mv2 = await moveMouse({ x: x2, y: y2, duration: Math.max(0.3, Number(duration) || 0.6), runPs, getCursorFn });
    await runPs(`${WIN32_TYPE}\n[DelshivWin32]::mouse_event(0x0004,0,0,0,0)`, { timeout: 8000 });
    if (!mv2.ok) return { ok: false, action: "drag", x: mv2.x, y: mv2.y, error: mv2.error };
    return { ok: true, action: "drag", x: mv2.x, y: mv2.y, error: null, message: `Dragged from (${mv1.x}, ${mv1.y}) to (${mv2.x}, ${mv2.y}).` };
  } catch (err) {
    return { ok: false, action: "drag", x: 0, y: 0, error: err?.message || String(err) };
  }
}

async function checkSensitiveField({ screenCheckFn = describeScreen } = {}) {
  try {
    const scr = await screenCheckFn();
    if (!scr || typeof scr !== "object" || scr.ok === false) {
      return {
        sensitive: true,
        checkFailed: true,
        reason: "Refused: unable to verify screen is free of password/OTP fields. Typing blocked for safety.",
      };
    }
    const title = String(scr.title || "").trim();
    const ocr = String(scr.ocrSummary || "").trim();
    const summary = String(scr.summary || "").trim();
    if (!title && !ocr && !summary) {
      return {
        sensitive: true,
        checkFailed: true,
        reason: "Refused: active screen details unavailable for password/OTP verification. Typing blocked for safety.",
      };
    }
    const combined = `${title} ${ocr} ${summary}`;
    if (SENSITIVE_FIELD_RE.test(combined)) {
      return {
        sensitive: true,
        reason: "Refused: password, OTP, PIN, or card field detected on screen. Please type sensitive credentials yourself.",
      };
    }
    return { sensitive: false, title: title || "unknown" };
  } catch {
    return {
      sensitive: true,
      checkFailed: true,
      reason: "Refused: password/OTP screen check failed. Typing blocked for safety.",
    };
  }
}

export async function typeText({
  text,
  interval = 0.05,
  runPs = runPowerShell,
  screenCheckFn = describeScreen,
} = {}) {
  try {
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "typeText", chars: 0, error: STOP_SIGNAL.reason || "stopped by user" };
    }
    const raw = String(text ?? "");
    if (!raw) {
      return { ok: false, action: "typeText", chars: 0, error: "text is required for typeText." };
    }
    const guard = await checkSensitiveField({ screenCheckFn });
    if (guard.sensitive) {
      return { ok: false, action: "typeText", chars: 0, error: guard.reason };
    }

    const clampedIntervalMs = Math.round(Math.min(0.10, Math.max(0.03, Number(interval) || 0.05)) * 1000);
    const MAX_CHUNK = 2000;
    let totalTyped = 0;

    for (let offset = 0; offset < raw.length; offset += MAX_CHUNK) {
      if (STOP_SIGNAL.stopped) {
        return { ok: false, action: "typeText", chars: totalTyped, error: STOP_SIGNAL.reason || "stopped by user" };
      }
      const chunk = raw.slice(offset, offset + MAX_CHUNK);
      const isAsciiOnly = /^[\x20-\x7E\r\n\t]*$/.test(chunk);

      if (isAsciiOnly) {
        const b64 = Buffer.from(chunk, "utf-8").toString("base64");
        const ps = `
Add-Type -AssemblyName System.Windows.Forms
$txt = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
foreach ($ch in $txt.ToCharArray()) {
  $s = [string]$ch
  if ($s -eq "\`r") { continue }
  if ($s -eq "\`n") { $s = "{ENTER}" }
  elseif ($s -eq "\`t") { $s = "{TAB}" }
  elseif ($s -match '[+^%~(){}\\[\\]]') { $s = "{$s}" }
  [System.Windows.Forms.SendKeys]::SendWait($s)
  Start-Sleep -Milliseconds ${clampedIntervalMs}
}`;
        await runPs(ps, { timeout: Math.max(15000, chunk.length * (clampedIntervalMs + 15)) });
      } else {
        // Non-ASCII (Hindi, Urdu, Korean, Emoji): clipboard paste + restore previous clipboard text
        const b64 = Buffer.from(chunk, "utf-8").toString("base64");
        const ps = `
Add-Type -AssemblyName System.Windows.Forms
$prev = $null
try { if ([System.Windows.Forms.Clipboard]::ContainsText()) { $prev = [System.Windows.Forms.Clipboard]::GetText() } } catch {}
$txt = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
[System.Windows.Forms.Clipboard]::SetText($txt)
Start-Sleep -Milliseconds 40
[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 80
try {
  if ($null -ne $prev) { [System.Windows.Forms.Clipboard]::SetText($prev) }
  else { [System.Windows.Forms.Clipboard]::Clear() }
} catch {}`;
        await runPs(ps, { timeout: 15000 });
      }
      totalTyped += chunk.length;
    }

    return { ok: true, action: "typeText", chars: totalTyped, error: null, message: `Typed ${totalTyped} character(s).` };
  } catch (err) {
    return { ok: false, action: "typeText", chars: 0, error: err?.message || String(err) };
  }
}

function toVirtualKeyCodes(keys) {
  const parts = String(keys || "").toLowerCase().split("+").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error("keys is required (e.g. 'win+d', 'ctrl+c').");
  const vkMap = {
    win: 0x5b, windows: 0x5b, super: 0x5b, meta: 0x5b, lwin: 0x5b,
    ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10,
    tab: 0x09, enter: 0x0d, return: 0x0d, esc: 0x1b, escape: 0x1b,
    space: 0x20, backspace: 0x08, delete: 0x2e, del: 0x2e, insert: 0x2d,
    left: 0x25, up: 0x26, right: 0x27, down: 0x28,
    home: 0x24, end: 0x23, pgup: 0x21, pageup: 0x21, pgdn: 0x22, pagedown: 0x22,
    prtsc: 0x2c, printscreen: 0x2c, plus: 0xbb, minus: 0xbd,
    f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
    f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7a, f12: 0x7b,
  };
  const codes = [];
  for (const p of parts) {
    if (vkMap[p] !== undefined) {
      codes.push(vkMap[p]);
    } else if (/^[a-z0-9]$/.test(p)) {
      codes.push(p.toUpperCase().charCodeAt(0));
    } else {
      throw new Error(`Unsupported key "${p}" in Win32 hotkey "${keys}".`);
    }
  }
  return codes;
}

export async function pressKeys({ keys, runPs = runPowerShell } = {}) {
  try {
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "pressKeys", chars: 0, error: STOP_SIGNAL.reason || "stopped by user" };
    }
    const keyStr = Array.isArray(keys) ? keys.join("+") : String(keys || "");
    const hasWinMod = /\b(win|windows|super|meta|lwin)\b/i.test(keyStr);
    if (hasWinMod) {
      const codes = toVirtualKeyCodes(keyStr);
      const downCalls = codes.map((c) => `[DelshivKb]::keybd_event(${c}, 0, 0, [UIntPtr]::Zero)`).join("; ");
      const upCalls = [...codes].reverse().map((c) => `[DelshivKb]::keybd_event(${c}, 0, 2, [UIntPtr]::Zero)`).join("; ");
      const ps = `
if (-not ([System.Management.Automation.PSTypeName]'DelshivKb').Type) {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class DelshivKb {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@
}
${downCalls}
Start-Sleep -Milliseconds 35
${upCalls}`;
      await runPs(ps, { timeout: 10000 });
      return { ok: true, action: "pressKeys", chars: 0, error: null, message: `Pressed keys: ${keyStr}` };
    }
    const combo = toSendKeysCombo(keyStr).replace(/'/g, "''");
    await runPs(`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${combo}')`, { timeout: 10000 });
    return { ok: true, action: "pressKeys", chars: 0, error: null, message: `Pressed keys: ${keyStr}` };
  } catch (err) {
    return { ok: false, action: "pressKeys", chars: 0, error: err?.message || String(err) };
  }
}

export async function clearField({ runPs = runPowerShell, screenCheckFn = describeScreen } = {}) {
  try {
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "clearField", chars: 0, error: STOP_SIGNAL.reason || "stopped by user" };
    }
    const guard = await checkSensitiveField({ screenCheckFn });
    if (guard.sensitive) {
      return { ok: false, action: "clearField", chars: 0, error: guard.reason };
    }
    await runPs(`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^a{DELETE}')`, { timeout: 10000 });
    return { ok: true, action: "clearField", chars: 0, error: null, message: "Cleared focused field." };
  } catch (err) {
    return { ok: false, action: "clearField", chars: 0, error: err?.message || String(err) };
  }
}

function matchUiaElement(elements, query) {
  if (!Array.isArray(elements) || elements.length === 0) return null;
  const q = String(query || "").toLowerCase().trim();
  if (!q) return null;
  const stopWords = new Set(["the", "a", "an", "bar", "box", "field", "button", "btn", "icon", "in", "on", "me", "mein", "par", "pe", "click", "karo"]);
  const tokens = q.split(/\s+/).map((t) => t.replace(/[^a-z0-9]/g, "")).filter((t) => t && !stopWords.has(t));
  const wantsInput = /\b(search|address|url|omnibox|input|bar|box|field|type|enter|query)\b/i.test(q);
  const searchAliases = ["search", "address", "url", "type a url", "omnibox", "find", "query", "google"];

  let best = null;
  let bestScore = 0;
  const candidates = [];

  for (const el of elements) {
    const name = String(el?.name || "").toLowerCase().trim();
    const aid = String(el?.automationId || "").toLowerCase().trim();
    const type = String(el?.type || "");
    const hay = `${name} ${aid}`.trim();
    if (!hay && !wantsInput) continue;

    let score = 0;
    const hayWords = new Set(hay.split(/[^a-z0-9]+/).filter(Boolean));
    if (name === q) {
      score = 1.0;
    } else if (name && name.includes(q)) {
      score = 0.94;
    } else if (q.includes(name) && name.length >= 3) {
      score = 0.9;
    } else if (tokens.length > 0) {
      const exactWords = tokens.filter((t) => hayWords.has(t)).length;
      const prefixWords = exactWords === tokens.length ? exactWords : tokens.filter((t) => hayWords.has(t) || (t.length >= 4 && hay.includes(t))).length;
      if (exactWords === tokens.length) {
        score = 0.91;
      } else if (prefixWords > 0 && prefixWords / tokens.length >= 0.6) {
        score = 0.72 + (0.18 * prefixWords) / tokens.length;
      }
    }

    if (wantsInput && (type === "Edit" || type === "ComboBox")) {
      const hasSearchCue = searchAliases.some((a) => hay.includes(a));
      if (hasSearchCue) score = Math.max(score, 0.91);
      else if (score > 0) score = Math.min(0.99, score + 0.06);
    }

    // Never aim outside the element's own box (a centre off the box would miss the control).
    const box = Array.isArray(el?.box) && el.box.length === 4 ? el.box.map(Number) : null;
    const insideBox = !box || (el.centerX >= box[0] && el.centerX <= box[2] && el.centerY >= box[1] && el.centerY <= box[3]);
    if (!insideBox || typeof el?.centerX !== "number" || typeof el?.centerY !== "number") continue;

    if (score >= 0.85) {
      candidates.push({ element: el, score, area: (Number(el.width) || 0) * (Number(el.height) || 0) });
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || a.area - b.area);
  const top = candidates[0];
  const farSecond = candidates.find(
    (c) => Math.abs(c.element.centerX - top.element.centerX) > 24 || Math.abs(c.element.centerY - top.element.centerY) > 24
  );
  if (farSecond && Math.abs(top.score - farSecond.score) <= 0.02 && top.score < 0.99) {
    return {
      ambiguous: true,
      score: Number(top.score.toFixed(3)),
      candidates: [top.element, farSecond.element],
    };
  }
  return { element: top.element, score: Number(top.score.toFixed(3)) };
}

async function locateElement({
  templateNameOrText = "",
  window = null,
  threshold = 0.85,
  findOnScreenFn = findOnScreen,
  findTextOnScreenFn = findTextOnScreen,
  findUiElementsFn = null,
} = {}) {
  const query = String(templateNameOrText || "").trim();
  if (!query) {
    return { found: false, method: "none", x: 0, y: 0, error: "target template name or text is required" };
  }

  const tpl = await findOnScreenFn({ templateName: query, templatePath: query, window, threshold });
  if (tpl?.ambiguous) {
    return {
      found: false,
      ambiguous: true,
      method: "template",
      x: 0,
      y: 0,
      score: tpl.score || 0,
      error: tpl.error || `Multiple matches found on screen for "${query}". Please clarify which element to click.`,
    };
  }
  if (tpl?.found) {
    return {
      found: true,
      method: "template",
      x: tpl.x,
      y: tpl.y,
      box: tpl.box || null,
      score: tpl.score ?? 1,
      origin: tpl.origin || null,
    };
  }

  const isExplicitImage = /\.(png|jpe?g|bmp|webp)$/i.test(query);
  const templateWasEvaluated = typeof tpl?.score === "number" && tpl.score > 0;
  if (!isExplicitImage && !templateWasEvaluated) {
    const uiaFn = typeof findUiElementsFn === "function"
      ? findUiElementsFn
      : (findOnScreenFn === findOnScreen && findTextOnScreenFn === findTextOnScreen ? findUiElements : null);

    let visibleNames = [];
    if (uiaFn) {
      try {
        const uia = await uiaFn({ maxElements: 30, window });
        if (uia?.ok && Array.isArray(uia.elements)) {
          visibleNames = uia.elements.filter((e) => e.name).slice(0, 6).map((e) => `${e.type}:"${e.name}"`);
          const matched = matchUiaElement(uia.elements, query);
          if (matched?.ambiguous) {
            return {
              found: false,
              ambiguous: true,
              method: "uia",
              x: 0,
              y: 0,
              score: matched.score,
              error: `Multiple UI elements match "${query}" on screen. Please specify which one.`,
            };
          }
          if (matched?.element) {
            const el = matched.element;
            return {
              found: true,
              method: "uia",
              x: el.centerX,
              y: el.centerY,
              box: el.box || null,
              score: matched.score,
              origin: null,
            };
          }
        }
      } catch { /* fall back to OCR */ }
    }

    const ocr = await findTextOnScreenFn({ text: query, window });
    if (ocr?.ambiguous) {
      return {
        found: false,
        ambiguous: true,
        method: "ocr",
        x: 0,
        y: 0,
        error: ocr.error || `Multiple text matches found for "${query}". Please clarify which element to click.`,
      };
    }
    if (ocr?.found) {
      return {
        found: true,
        method: "ocr",
        x: ocr.x,
        y: ocr.y,
        box: ocr.box || null,
        score: ocr.confidence ? ocr.confidence / 100 : 0.8,
        origin: ocr.origin || null,
      };
    }
    const hint = visibleNames.length > 0 ? ` Visible UI elements: ${visibleNames.join(", ")}.` : "";
    return {
      found: false,
      method: "ocr",
      x: 0,
      y: 0,
      error: `Element "${query}" not found via UIA or OCR.${hint}`,
    };
  }

  return {
    found: false,
    method: "template",
    x: 0,
    y: 0,
    score: tpl?.score ?? 0,
    error: tpl?.error || `Template "${query}" did not meet threshold ${threshold}.`,
  };
}

export async function clickElement({
  templateNameOrText = "",
  target = "",
  templateName = "",
  text = "",
  button = "left",
  clicks = 1,
  window = null,
  threshold = 0.85,
  expectTemplate = null,
  expectText = null,
  findOnScreenFn = findOnScreen,
  findTextOnScreenFn = findTextOnScreen,
  findUiElementsFn = null,
  moveFn = moveMouse,
  clickFn = clickMouse,
  getCursorFn = getScreenAndCursorPs,
  waitMs = 120,
} = {}) {
  try {
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "clickElement", method: "none", x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }
    const query = String(templateNameOrText || templateName || text || target || "").trim();
    let loc = await locateElement({ templateNameOrText: query, window, threshold, findOnScreenFn, findTextOnScreenFn, findUiElementsFn });
    if (!loc.found) {
      return {
        ok: false,
        action: "clickElement",
        method: loc.method || "none",
        x: 0,
        y: 0,
        ambiguous: Boolean(loc.ambiguous),
        error: loc.error || `Element "${query}" not found.`,
      };
    }

    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "clickElement", method: loc.method, x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }

    let cur = { x: loc.x, y: loc.y };
    try {
      const c = await getCursorFn();
      if (c && typeof c.x === "number" && typeof c.y === "number") cur = c;
    } catch { /* fallback to short move */ }
    const dist = Math.hypot(loc.x - cur.x, loc.y - cur.y);
    const moveDuration = dist < 100 ? 0.08 : 0.3;

    const moveRes = await moveFn({ x: loc.x, y: loc.y, duration: moveDuration });
    if (!moveRes?.ok) {
      return { ok: false, action: "clickElement", method: loc.method, x: loc.x, y: loc.y, error: moveRes?.error || "moveMouse aborted" };
    }

    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "clickElement", method: loc.method, x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }

    if (window) {
      const reloc = await locateElement({ templateNameOrText: query, window, threshold, findOnScreenFn, findTextOnScreenFn });
      if (reloc.ambiguous) {
        return { ok: false, action: "clickElement", method: reloc.method, x: 0, y: 0, ambiguous: true, error: reloc.error };
      }
      if (reloc.found && (Math.abs(reloc.x - loc.x) > 4 || Math.abs(reloc.y - loc.y) > 4)) {
        loc = reloc;
        const adjustRes = await moveFn({ x: loc.x, y: loc.y, duration: 0.08 });
        if (!adjustRes?.ok) {
          return { ok: false, action: "clickElement", method: loc.method, x: loc.x, y: loc.y, error: adjustRes?.error || "moveMouse aborted" };
        }
      }
    }

    const clickRes = await clickFn({ x: loc.x, y: loc.y, button, clicks });
    if (!clickRes?.ok) {
      return { ok: false, action: "clickElement", method: loc.method, x: loc.x, y: loc.y, error: clickRes?.error || "clickMouse failed" };
    }

    const expected = String(expectTemplate || expectText || "").trim();
    if (expected) {
      // Verify only. Never click a second time automatically: a toggle such as Deactivate/Activate
      // would be switched back by a retry click.
      if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
      const verify = await locateElement({ templateNameOrText: expected, window, threshold, findOnScreenFn, findTextOnScreenFn });
      if (!verify.found) {
        return { ok: false, action: "clickElement", method: loc.method, x: loc.x, y: loc.y, error: `Post-click verification failed: "${expected}" did not appear.` };
      }
    }

    return {
      ok: true,
      action: "clickElement",
      method: loc.method,
      x: loc.x,
      y: loc.y,
      score: loc.score,
      error: null,
      message: `Clicked ${loc.method} match at (${loc.x}, ${loc.y}).`,
    };
  } catch (err) {
    return { ok: false, action: "clickElement", method: "none", x: 0, y: 0, error: err?.message || String(err) };
  }
}

// Moves the cursor onto a UI element WITHOUT clicking (hover / point at it, e.g. "move to the
// Deactivate button"). It never sends a mouse button event. The cursor is verified on the
// target, and small corrections are re-issued as moves only.
export async function moveToElement({
  templateNameOrText = "",
  target = "",
  templateName = "",
  text = "",
  window = null,
  threshold = 0.85,
  findOnScreenFn = findOnScreen,
  findTextOnScreenFn = findTextOnScreen,
  findUiElementsFn = null,
  moveFn = moveMouse,
  getCursorFn = null,
  runPs = runPowerShell,
} = {}) {
  try {
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "moveToElement", method: "none", x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }
    const query = String(templateNameOrText || templateName || text || target || "").trim();
    const loc = await locateElement({ templateNameOrText: query, window, threshold, findOnScreenFn, findTextOnScreenFn, findUiElementsFn });
    if (!loc.found) {
      return {
        ok: false,
        action: "moveToElement",
        method: loc.method || "none",
        x: 0,
        y: 0,
        ambiguous: Boolean(loc.ambiguous),
        error: loc.error || `Element "${query}" not found.`,
      };
    }
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "moveToElement", method: loc.method, x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }

    let cur = { x: loc.x, y: loc.y };
    try {
      const c = await (getCursorFn ?? getScreenAndCursorPs)(runPs);
      if (c && typeof c.x === "number" && typeof c.y === "number") cur = c;
    } catch { /* fall back to a short move */ }
    const dist = Math.hypot(loc.x - cur.x, loc.y - cur.y);
    const moveDuration = dist < 100 ? 0.08 : 0.3;

    const moveRes = await moveFn({ x: loc.x, y: loc.y, duration: moveDuration, runPs, getCursorFn });
    if (!moveRes?.ok) {
      return { ok: false, action: "moveToElement", method: loc.method, x: loc.x, y: loc.y, error: moveRes?.error || "moveMouse aborted" };
    }

    // Confirm the real cursor is on the element (moves only, no click).
    const at = await ensureCursorAt(moveRes.x, moveRes.y, { runPs, getCursorFn, known: moveRes.cursor });
    if (!at.ok) {
      return { ok: false, action: "moveToElement", method: loc.method, x: loc.x, y: loc.y, error: at.error };
    }

    return {
      ok: true,
      action: "moveToElement",
      method: loc.method,
      x: moveRes.x,
      y: moveRes.y,
      score: loc.score,
      clicked: false,
      error: null,
      message: `Moved mouse onto ${loc.method} match at (${moveRes.x}, ${moveRes.y}) without clicking.`,
    };
  } catch (err) {
    return { ok: false, action: "moveToElement", method: "none", x: 0, y: 0, error: err?.message || String(err) };
  }
}

export async function typeIntoElement({
  templateNameOrText = "",
  target = "",
  templateName = "",
  text = "",
  window = null,
  threshold = 0.85,
  interval = 0.05,
  findOnScreenFn = findOnScreen,
  findTextOnScreenFn = findTextOnScreen,
  findUiElementsFn = null,
  moveFn = moveMouse,
  clickFn = clickMouse,
  typeFn = typeText,
  screenCheckFn = describeScreen,
  getCursorFn = getScreenAndCursorPs,
  waitMs = 100,
} = {}) {
  try {
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "typeIntoElement", chars: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }
    const query = String(templateNameOrText || templateName || target || "").trim();
    if (SENSITIVE_FIELD_RE.test(query)) {
      return { ok: false, action: "typeIntoElement", chars: 0, error: "Refused: target looks like a sensitive field (password, OTP, PIN, or card)." };
    }

    const preGuard = await checkSensitiveField({ screenCheckFn });
    if (preGuard.sensitive) {
      return { ok: false, action: "typeIntoElement", chars: 0, error: preGuard.reason };
    }

    const clicked = await clickElement({
      templateNameOrText: query,
      window,
      threshold,
      findOnScreenFn,
      findTextOnScreenFn,
      findUiElementsFn,
      moveFn,
      clickFn,
      getCursorFn,
      waitMs: 0,
    });
    if (!clicked.ok) {
      return { ok: false, action: "typeIntoElement", chars: 0, error: clicked.error };
    }

    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
    if (STOP_SIGNAL.stopped) {
      return { ok: false, action: "typeIntoElement", chars: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }

    const typeRes = await typeFn({ text, interval, screenCheckFn });
    return {
      ok: Boolean(typeRes?.ok),
      action: "typeIntoElement",
      chars: Number(typeRes?.chars) || 0,
      x: clicked.x,
      y: clicked.y,
      error: typeRes?.error || null,
    };
  } catch (err) {
    return { ok: false, action: "typeIntoElement", chars: 0, error: err?.message || String(err) };
  }
}

export async function waitForElement({
  templateName = "",
  text = "",
  target = "",
  window = null,
  timeout = 5.0,
  threshold = 0.85,
  pollMs = 250,
  findOnScreenFn = findOnScreen,
  findTextOnScreenFn = findTextOnScreen,
} = {}) {
  const start = Date.now();
  const timeoutMs = Math.max(50, (Number(timeout) || 5.0) * 1000);
  const query = String(templateName || text || target || "").trim();
  if (!query) {
    return { ok: false, found: false, waited: 0, x: 0, y: 0, error: "templateName or text is required" };
  }

  while (true) {
    if (STOP_SIGNAL.stopped) {
      return { ok: false, found: false, waited: Number(((Date.now() - start) / 1000).toFixed(2)), x: 0, y: 0, error: STOP_SIGNAL.reason || "stopped by user (STOP_SIGNAL)" };
    }
    const loc = await locateElement({ templateNameOrText: query, window, threshold, findOnScreenFn, findTextOnScreenFn });
    const waited = Number(((Date.now() - start) / 1000).toFixed(2));
    if (loc.found) {
      return { ok: true, found: true, waited, method: loc.method, x: loc.x, y: loc.y, box: loc.box || null, score: loc.score ?? 1, error: null };
    }
    if (loc.ambiguous) {
      return { ok: false, found: false, ambiguous: true, waited, x: 0, y: 0, error: loc.error };
    }
    if (Date.now() - start >= timeoutMs) {
      return { ok: false, found: false, waited, x: 0, y: 0, error: `Timed out after ${waited}s waiting for "${query}".` };
    }
    await new Promise((r) => setTimeout(r, Math.max(20, Number(pollMs) || 250)));
  }
}

export async function automateInput({
  operation,
  x,
  y,
  x1,
  y1,
  x2,
  y2,
  amount,
  duration,
  interval,
  button = "left",
  clicks = 1,
  text = "",
  keys = "",
  target = "",
  templateName = "",
  templateNameOrText = "",
  window = null,
  threshold = 0.85,
  expectTemplate = null,
  expectText = null,
  timeout = 5.0,
  limit = 25,
} = {}) {
  let op = String(operation || "").toLowerCase().trim();
  const parenMatch = op.match(/^([a-z_]+)\s*\(([^)]*)\)$/);
  if (parenMatch) {
    op = parenMatch[1];
    const coords = parenMatch[2].split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n));
    if (coords.length >= 2 && x === undefined && y === undefined) {
      x = coords[0];
      y = coords[1];
    }
  }
  if (op === "stop") return stopAutomation("stopped via automateInput");
  if (op === "reset_stop") return resetAutomationStop();
  if (op === "move") return await moveMouse({ x, y, duration });
  if (op === "click") return await clickMouse({ x, y, button, clicks });
  if (op === "right_click") return await clickMouse({ x, y, button: "right", clicks: 1 });
  if (op === "double_click") return await clickMouse({ x, y, button, clicks: 2 });
  if (op === "scroll") return await scrollMouse({ amount, x, y });
  if (op === "drag") return await dragMouse({ x1, y1, x2, y2, duration });
  if (op === "type") return await typeText({ text, interval });
  if (op === "hotkey" || op === "press_keys") return await pressKeys({ keys: keys || target });
  if (op === "clear_field") return await clearField();
  if (op === "click_element") return await clickElement({ templateNameOrText, target, templateName, text, button, clicks, window, threshold, expectTemplate, expectText });
  if (op === "move_to_element" || op === "hover_element" || op === "hover") return await moveToElement({ templateNameOrText, target, templateName, text, window, threshold });
  if (op === "type_into_element") return await typeIntoElement({ templateNameOrText, target, templateName, text, window, threshold, interval });
  if (op === "wait_for_element") return await waitForElement({ templateName, text, target, window, timeout, threshold });
  if (op === "find_ui_elements" || op === "elements") return await findUiElements({ maxElements: limit, window });
  if (op === "live_state" || op === "live") return await getLiveScreenState({ window });
  if (op === "scan_now" || op === "scan") return await scanScreenNow({ window, maxElements: limit });
  if (op === "describe") return await describeScreen();
  if (op === "find_template" || op === "find_on_screen") return await findOnScreen({ templateName, templatePath: templateNameOrText || target, window, threshold });
  if (op === "find_text" || op === "find_text_on_screen") return await findTextOnScreen({ text: text || target, window });
  throw new Error(`Unsupported automateInput operation "${op}". Valid: move, move_to_element (hover only, never clicks), click, right_click, double_click, scroll, drag, type, hotkey, press_keys, clear_field, click_element, type_into_element, wait_for_element, find_ui_elements, live_state, scan_now, describe, stop, reset_stop.`);
}
