// Offline Windows Built-in OCR (Windows.Media.Ocr) & Live Screen Analysis for Delshiv AI.
// Extracts text/word boxes, finds UI elements/templates, and summarizes the active screen safely.
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { isProtectedPath } from "./safety-guard.js";
import { runPowerShell } from "./shared-utils.js";
import { nativeAvailable, nativeCapture, nativeFrameHash, nativeMatch, nativeOcr, nativeOcrAvailable, nativeRegions, nativeUia, nativeUiaAvailable } from "./native-image.js";

// Native path (compiled DelshivImage.exe) is used for the real screen; tests that inject a
// runPs mock keep using the PowerShell path so their expectations stay exact.
function useNative(runPs) {
  return runPs === runPowerShell && nativeAvailable();
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TEMPLATES_DIR = path.join(__dirname, "assets", "templates");
const TEMPLATE_CACHE = new Map(); // absPath -> { mtimeMs, path }

export function resolveTemplatePath(templateNameOrPath) {
  const raw = String(templateNameOrPath || "").trim().replace(/^["']|["']$/g, "");
  if (!raw) return "";
  if (fs.existsSync(raw) && fs.statSync(raw).isFile()) return path.resolve(raw);
  const candidate1 = path.join(TEMPLATES_DIR, raw);
  if (fs.existsSync(candidate1) && fs.statSync(candidate1).isFile()) return candidate1;
  const candidate2 = raw.toLowerCase().endsWith(".png") ? candidate1 : `${candidate1}.png`;
  if (fs.existsSync(candidate2) && fs.statSync(candidate2).isFile()) return candidate2;
  return path.isAbsolute(raw) ? path.normalize(raw) : candidate2;
}

export function maskSensitiveOcr(text) {
  return String(text || "")
    .replace(/\b(?:\d[ -]?){11,}\d\b/g, "[MASKED_NUMBER]")
    .replace(/\d{12,}/g, "[MASKED_NUMBER]");
}

function getScreenTempDir() {
  const dir = path.join(os.tmpdir(), "stonic_screen");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function captureScreen({ window = null, region = null, saveToTemp = false, runPs = runPowerShell, format = "png" } = {}) {
  const dir = getScreenTempDir();
  // BMP is written much faster than PNG; only the native capture path can write it.
  const ext = format === "bmp" && useNative(runPs) && !window ? "bmp" : "png";
  const outPath = path.join(dir, `cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`);
  const safeOut = outPath.replace(/'/g, "''");
  const winFilter = window ? String(window).trim().replace(/'/g, "''") : "";
  const hasRegion = region && typeof region === "object" && Number.isFinite(Number(region.width)) && Number.isFinite(Number(region.height));
  const rx = hasRegion ? Math.max(0, Math.round(Number(region.x) || 0)) : 0;
  const ry = hasRegion ? Math.max(0, Math.round(Number(region.y) || 0)) : 0;
  const rw = hasRegion ? Math.max(1, Math.round(Number(region.width))) : 0;
  const rh = hasRegion ? Math.max(1, Math.round(Number(region.height))) : 0;

  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class DelshivDpiCap {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
[DelshivDpiCap]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$x = ${hasRegion ? rx : "$b.X"}
$y = ${hasRegion ? ry : "$b.Y"}
$w = ${hasRegion ? rw : "$b.Width"}
$h = ${hasRegion ? rh : "$b.Height"}
$winTitle = ""
${winFilter ? `
$proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and ($_.MainWindowTitle -like "*${winFilter}*" -or $_.ProcessName -like "*${winFilter}*") } | Select-Object -First 1
if (-not $proc) { throw "Window matching '${winFilter}' not found." }
[DelshivDpiCap]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
[DelshivDpiCap]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 60
$rc = New-Object DelshivDpiCap+RECT
if ([DelshivDpiCap]::GetWindowRect($proc.MainWindowHandle, [ref]$rc)) {
  $x = $rc.Left; $y = $rc.Top
  $w = [Math]::Max(1, $rc.Right - $rc.Left)
  $h = [Math]::Max(1, $rc.Bottom - $rc.Top)
  $winTitle = $proc.MainWindowTitle
}` : ""}
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  $bmp.Save('${safeOut}', [System.Drawing.Imaging.ImageFormat]::Png)
  @{ originX = $x; originY = $y; width = $w; height = $h; screenWidth = $b.Width; screenHeight = $b.Height; windowTitle = $winTitle } | ConvertTo-Json -Compress
} finally {
  $g.Dispose()
  $bmp.Dispose()
}`;
  try {
    let meta;
    if (!window && useNative(runPs)) {
      meta = await nativeCapture(outPath, hasRegion ? { x: rx, y: ry, width: rw, height: rh } : null);
    } else {
      const raw = await runPs(ps, { timeout: 15000 });
      meta = raw ? JSON.parse(raw) : { originX: rx, originY: ry, width: rw, height: rh };
    }
    return {
      ok: true,
      action: "captureScreen",
      tempPath: saveToTemp ? outPath : null,
      _internalPath: outPath,
      origin: { x: Number(meta.originX) || 0, y: Number(meta.originY) || 0 },
      width: meta.width || 0,
      height: meta.height || 0,
      windowTitle: meta.windowTitle || "",
      cleanup: () => {
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch { /* ignore */ }
      },
    };
  } catch (err) {
    try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch { /* ignore */ }
    return { ok: false, action: "captureScreen", error: err?.message || String(err) };
  }
}

export async function findOnScreen({
  templateName = "",
  templatePath = "",
  window = null,
  threshold = 0.85,
  captureFn = captureScreen,
  runPs = runPowerShell,
} = {}) {
  const rawRef = String(templateName || templatePath || "").trim();
  if (!rawRef) return { ok: false, found: false, action: "findOnScreen", error: "templateName or templatePath is required." };
  const absTpl = resolveTemplatePath(rawRef);
  if (isProtectedPath(absTpl)) return { ok: false, found: false, action: "findOnScreen", error: `Refusing protected path: ${absTpl}` };
  if (!fs.existsSync(absTpl) || !fs.statSync(absTpl).isFile()) {
    return { ok: false, found: false, action: "findOnScreen", error: `Template image not found: ${absTpl}` };
  }

  const stat = fs.statSync(absTpl);
  if (!TEMPLATE_CACHE.has(absTpl) || TEMPLATE_CACHE.get(absTpl).mtimeMs !== stat.mtimeMs) {
    TEMPLATE_CACHE.set(absTpl, { mtimeMs: stat.mtimeMs, path: absTpl });
  }

  const thr = Math.min(1, Math.max(0.1, Number(threshold) || 0.85));
  const cap = await captureFn({ window });
  if (!cap?.ok || !cap._internalPath) {
    return { ok: false, found: false, action: "findOnScreen", error: cap?.error || "Failed to capture screen." };
  }
  const ox = Number(cap.origin?.x) || 0;
  const oy = Number(cap.origin?.y) || 0;

  try {
    const safeScreen = cap._internalPath.replace(/'/g, "''");
    const safeTpl = absTpl.replace(/'/g, "''");
    const ps = `
Add-Type -AssemblyName System.Drawing
$scr = New-Object System.Drawing.Bitmap('${safeScreen}')
$tplOrig = New-Object System.Drawing.Bitmap('${safeTpl}')
try {
  $bestScore = -1.0; $bestX = 0; $bestY = 0; $bestW = $tplOrig.Width; $bestH = $tplOrig.Height; $bestScale = 1.0
  $secondScore = -1.0; $secondX = 0; $secondY = 0
  $scales = @(1.0, 0.9, 1.1, 0.8, 1.2)
  foreach ($sc in $scales) {
    $tw = [Math]::Max(4, [int]($tplOrig.Width * $sc))
    $th = [Math]::Max(4, [int]($tplOrig.Height * $sc))
    if ($tw -ge $scr.Width -or $th -ge $scr.Height) { continue }
    $tpl = if ($sc -eq 1.0) { $tplOrig } else { New-Object System.Drawing.Bitmap($tplOrig, $tw, $th) }
    $step = [Math]::Max(2, [int]([Math]::Min($tw, $th) / 6))
    $pts = New-Object System.Collections.Generic.List[object]
    for ($py = 0; $py -lt $th; $py += $step) {
      for ($px = 0; $px -lt $tw; $px += $step) {
        $c = $tpl.GetPixel($px, $py)
        $pts.Add(@($px, $py, (0.299 * $c.R + 0.587 * $c.G + 0.114 * $c.B)))
      }
    }
    $n = $pts.Count
    if ($n -eq 0) { if ($sc -ne 1.0) { $tpl.Dispose() }; continue }
    $meanT = ($pts | ForEach-Object { $_[2] } | Measure-Object -Average).Average
    $varT = 0.0
    foreach ($p in $pts) { $d = $p[2] - $meanT; $varT += $d * $d }
    $scanStep = 4
    for ($y = 0; $y -le ($scr.Height - $th); $y += $scanStep) {
      for ($x = 0; $x -le ($scr.Width - $tw); $x += $scanStep) {
        $sVals = New-Object double[] $n
        $sumS = 0.0
        for ($i = 0; $i -lt $n; $i++) {
          $scCol = $scr.GetPixel($x + $pts[$i][0], $y + $pts[$i][1])
          $lum = 0.299 * $scCol.R + 0.587 * $scCol.G + 0.114 * $scCol.B
          $sVals[$i] = $lum
          $sumS += $lum
        }
        $meanS = $sumS / $n
        $num = 0.0; $varS = 0.0
        for ($i = 0; $i -lt $n; $i++) {
          $ds = $sVals[$i] - $meanS
          $dt = $pts[$i][2] - $meanT
          $num += $ds * $dt
          $varS += $ds * $ds
        }
        $den = [Math]::Sqrt($varT * $varS)
        $score = if ($den -gt 0.0001) { $num / $den } else { 0.0 }
        if ($score -gt $bestScore) {
          if ([Math]::Abs($x - $bestX) -gt 24 -or [Math]::Abs($y - $bestY) -gt 24) {
            $secondScore = $bestScore; $secondX = $bestX; $secondY = $bestY
          }
          $bestScore = $score; $bestX = $x; $bestY = $y; $bestW = $tw; $bestH = $th; $bestScale = $sc
        } elseif ($score -gt $secondScore -and ([Math]::Abs($x - $bestX) -gt 24 -or [Math]::Abs($y - $bestY) -gt 24)) {
          $secondScore = $score; $secondX = $x; $secondY = $y
        }
      }
    }
    if ($sc -ne 1.0) { $tpl.Dispose() }
    if ($bestScore -ge ${thr}) { break }
  }
  @{ score = [Math]::Round($bestScore, 4); secondScore = [Math]::Round($secondScore, 4); x = [int]($bestX + $bestW / 2); y = [int]($bestY + $bestH / 2); sx = [int]($secondX + $bestW / 2); sy = [int]($secondY + $bestH / 2); bx = $bestX; by = $bestY; bw = $bestW; bh = $bestH; scale = $bestScale } | ConvertTo-Json -Compress
} finally {
  $tplOrig.Dispose(); $scr.Dispose()
}`;
    let parsed;
    if (useNative(runPs)) {
      parsed = await nativeMatch(cap._internalPath, absTpl, thr);
    } else {
      const raw = await runPs(ps, { timeout: 25000 });
      parsed = raw ? JSON.parse(raw) : { score: 0 };
    }
    const score = Number(parsed.score) || 0;
    const secondScore = Number(parsed.secondScore) || 0;

    if (score < thr) {
      return { ok: true, found: false, action: "findOnScreen", score, box: null, error: null };
    }

    if (secondScore >= thr && Math.abs(score - secondScore) <= 0.02) {
      return {
        ok: true,
        found: false,
        ambiguous: true,
        needsClarification: true,
        action: "findOnScreen",
        score,
        candidates: [
          { x: ox + parsed.x, y: oy + parsed.y, score },
          { x: ox + parsed.sx, y: oy + parsed.sy, score: secondScore },
        ],
        error: `Ambiguous match: two strong candidates found (${score.toFixed(2)} vs ${secondScore.toFixed(2)}). Please specify which one.`,
      };
    }

    const left = ox + parsed.bx;
    const top = oy + parsed.by;
    const right = left + parsed.bw;
    const bottom = top + parsed.bh;
    return {
      ok: true,
      found: true,
      action: "findOnScreen",
      x: ox + parsed.x,
      y: oy + parsed.y,
      score,
      scale: parsed.scale,
      origin: { x: ox, y: oy },
      box: [left, top, right, bottom],
      error: null,
    };
  } catch (err) {
    return { ok: false, found: false, action: "findOnScreen", error: err?.message || String(err) };
  } finally {
    cap.cleanup?.();
  }
}

function normalizeOcrPhrase(s) {
  return String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function findPhraseInOcrWords(words, needle, { excludeRect = null } = {}) {
  const q = normalizeOcrPhrase(needle);
  if (!q || !Array.isArray(words) || words.length === 0) return { found: false };

  const cleanWords = words
    .map((w) => ({
      text: String(w?.text || "").trim(),
      x: Number(w?.x) || 0,
      y: Number(w?.y) || 0,
      w: Number(w?.w) || 0,
      h: Number(w?.h) || 0,
    }))
    .filter((w) => w.text && w.w > 0 && w.h > 0);

  if (!cleanWords.length) return { found: false };

  // Group words into visual lines by vertical center proximity
  const sorted = [...cleanWords].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2) || a.x - b.x);
  const lines = [];
  for (const w of sorted) {
    const cy = w.y + w.h / 2;
    const line = lines.find((l) => Math.abs(l.cy - cy) <= Math.max(12, l.avgH * 0.7));
    if (line) {
      line.words.push(w);
      line.avgH = (line.avgH * (line.words.length - 1) + w.h) / line.words.length;
      line.cy = (line.cy * (line.words.length - 1) + cy) / line.words.length;
    } else {
      lines.push({ cy, avgH: w.h, words: [w] });
    }
  }

  const candidates = [];
  for (const line of lines) {
    line.words.sort((a, b) => a.x - b.x);
    const n = line.words.length;
    for (let i = 0; i < n; i++) {
      let combined = "";
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let j = i; j < Math.min(n, i + 8); j++) {
        const w = line.words[j];
        combined = combined ? `${combined} ${w.text}` : w.text;
        minX = Math.min(minX, w.x);
        minY = Math.min(minY, w.y);
        maxX = Math.max(maxX, w.x + w.w);
        maxY = Math.max(maxY, w.y + w.h);

        const norm = normalizeOcrPhrase(combined);
        const stripped = norm.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
        let score = 0;
        if (norm === q || stripped === q) {
          score = 1.0;
        } else if (q.length >= 3 && (norm.includes(q) || stripped.includes(q))) {
          // Prefer tight spans over overly long spans
          const lenRatio = Math.min(1, q.length / Math.max(1, stripped.length));
          score = 0.84 + 0.12 * lenRatio;
        }

        if (score > 0) {
          const cx = Math.round((minX + maxX) / 2);
          const cy = Math.round((minY + maxY) / 2);
          if (
            excludeRect &&
            cx >= excludeRect.left &&
            cx <= excludeRect.right &&
            cy >= excludeRect.top &&
            cy <= excludeRect.bottom
          ) {
            continue;
          }
          candidates.push({
            text: combined,
            x: cx,
            y: cy,
            bx: Math.round(minX),
            by: Math.round(minY),
            bw: Math.round(maxX - minX),
            bh: Math.round(maxY - minY),
            score,
          });
        }
      }
    }
  }

  if (!candidates.length) return { found: false };
  candidates.sort((a, b) => b.score - a.score || a.bw - b.bw);

  const best = candidates[0];
  const farSecond = candidates.find(
    (c) => Math.abs(c.x - best.x) > 28 || Math.abs(c.y - best.y) > 20
  );
  if (farSecond && Math.abs(best.score - farSecond.score) <= 0.02 && best.score < 0.99) {
    return {
      found: false,
      ambiguous: true,
      candidates: [best, farSecond],
      error: `Multiple OCR matches found for "${needle}" on screen. Please specify which one.`,
    };
  }

  return { found: true, ...best };
}

export async function findTextOnScreen({ text, window = null, minConf = 60, captureFn = captureScreen, runPs = runPowerShell } = {}) {
  const needle = String(text || "").trim();
  if (!needle) return { ok: false, found: false, action: "findTextOnScreen", error: "text is required." };
  const cap = await captureFn({ window });
  if (!cap?.ok || !cap._internalPath) {
    return { ok: false, found: false, action: "findTextOnScreen", error: cap?.error || "Failed to capture screen." };
  }
  const ox = Number(cap.origin?.x) || 0;
  const oy = Number(cap.origin?.y) || 0;
  try {
    const safeImg = cap._internalPath.replace(/'/g, "''");
    const ps = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
$stream = $null; $bitmap = $null
try {
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('${safeImg}')) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $engine) { throw 'Windows OCR language pack is unavailable.' }
  $res = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $wordsList = New-Object System.Collections.ArrayList
  foreach ($line in $res.Lines) {
    foreach ($w in $line.Words) {
      $r = $w.BoundingRect
      [void]$wordsList.Add([PSCustomObject]@{ text = $w.Text; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height })
    }
  }
  @{ words = @($wordsList.ToArray()) } | ConvertTo-Json -Depth 3 -Compress
} finally {
  if ($bitmap) { $bitmap.Dispose() }
  if ($stream) { $stream.Dispose() }
}`;
    let parsed;
    if (runPs === runPowerShell && nativeOcrAvailable()) {
      const ocr = await nativeOcr(cap._internalPath);
      parsed = findPhraseInOcrWords(ocr.words || [], needle);
    } else {
      const raw = await runPs(ps, { timeout: 20000 });
      const rawObj = raw ? JSON.parse(raw) : { found: false };
      if (Array.isArray(rawObj?.words)) {
        parsed = findPhraseInOcrWords(rawObj.words, needle);
      } else {
        parsed = rawObj;
      }
    }
    if (parsed?.ambiguous) {
      return {
        ok: true,
        found: false,
        ambiguous: true,
        action: "findTextOnScreen",
        candidates: (parsed.candidates || []).map((c) => ({ ...c, x: ox + c.x, y: oy + c.y })),
        error: parsed.error || `Multiple matches found for "${needle}".`,
      };
    }
    if (!parsed?.found) {
      return { ok: true, found: false, action: "findTextOnScreen", score: 0, box: null, error: null };
    }
    const left = ox + parsed.bx;
    const top = oy + parsed.by;
    const right = left + parsed.bw;
    const bottom = top + parsed.bh;
    return {
      ok: true,
      found: true,
      action: "findTextOnScreen",
      text: maskSensitiveOcr(parsed.text),
      x: ox + parsed.x,
      y: oy + parsed.y,
      score: parsed.score || Math.max(0.8, Number(minConf) / 100),
      origin: { x: ox, y: oy },
      box: [left, top, right, bottom],
      error: null,
    };
  } catch (err) {
    return { ok: false, found: false, action: "findTextOnScreen", error: err?.message || String(err) };
  } finally {
    cap.cleanup?.();
  }
}

export async function findUiElements({ maxElements = 25, window = null, captureFn = captureScreen, runPs = runPowerShell } = {}) {
  const limit = Math.min(40, Math.max(1, Number(maxElements) || 25));
  const safeWin = String(window || "").replace(/'/g, "''");
  try {
    const uiaPs = `
# Physical pixels (same as the mouse helper and screenshots); without this, rectangles are
# logical and clicks overshoot/undershoot on scaled displays.
Add-Type @"
using System.Runtime.InteropServices;
public class DelshivUiaDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[void][DelshivUiaDpi]::SetProcessDPIAware()
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class DelshivUiaWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
}
"@
$rootEl = $null
$winTitle = ""
$needle = '${safeWin}'
if ($needle) {
  $procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$needle*" } | Select-Object -First 1
  if ($procs) {
    $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($procs.MainWindowHandle)
    $winTitle = $procs.MainWindowTitle
  } else {
    throw "Window matching '$needle' not found."
  }
}
if (-not $rootEl) {
  $fg = [DelshivUiaWin]::GetForegroundWindow()
  if ($fg -ne [IntPtr]::Zero) {
    $sb = New-Object System.Text.StringBuilder 256
    [void][DelshivUiaWin]::GetWindowText($fg, $sb, 256)
    $winTitle = $sb.ToString()
    if ($winTitle -like "Delshiv AI*") {
      $alt = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and $_.MainWindowTitle -notlike 'Delshiv AI*' } | Select-Object -First 1
      if ($alt) {
        $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($alt.MainWindowHandle)
        $winTitle = $alt.MainWindowTitle
      } else {
        $rootEl = [System.Windows.Automation.AutomationElement]::RootElement
        $winTitle = "Desktop"
      }
    } else {
      $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($fg)
    }
  }
}
$items = New-Object System.Collections.ArrayList
if ($rootEl) {
  $types = @(
    [System.Windows.Automation.ControlType]::Edit,
    [System.Windows.Automation.ControlType]::ComboBox,
    [System.Windows.Automation.ControlType]::Button,
    [System.Windows.Automation.ControlType]::MenuItem,
    [System.Windows.Automation.ControlType]::TabItem,
    [System.Windows.Automation.ControlType]::ListItem,
    [System.Windows.Automation.ControlType]::Hyperlink,
    [System.Windows.Automation.ControlType]::Document,
    [System.Windows.Automation.ControlType]::CheckBox
  )
  # Breadth-first walk with a node budget. FindAll(Descendants) enumerates the whole UI tree of
  # big apps (browsers: thousands of nodes, ~5 s); the walk stops as soon as enough items are found.
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue($rootEl)
  $visited = 0
  while ($queue.Count -gt 0 -and $visited -lt 1500 -and $items.Count -lt ${limit}) {
    $el = $queue.Dequeue()
    $visited++
    $ch = $walker.GetFirstChild($el)
    while ($ch -ne $null) { $queue.Enqueue($ch); $ch = $walker.GetNextSibling($ch) }
    try {
      if (-not ($types -contains $el.Current.ControlType)) { continue }
      $c = $el.Current
      if ($c.IsOffscreen) { continue }
      $r = $c.BoundingRectangle
      if ($r.Width -lt 8 -or $r.Height -lt 8 -or [double]::IsInfinity($r.Left) -or [double]::IsNaN($r.Left)) { continue }
      $name = if ($c.Name) { $c.Name.Trim() } else { "" }
      $aid = if ($c.AutomationId) { $c.AutomationId.Trim() } else { "" }
      $ctrl = if ($c.ControlType -and $c.ControlType.ProgrammaticName) { $c.ControlType.ProgrammaticName.Replace("ControlType.", "") } else { "Control" }
      if (-not $name -and -not $aid -and $ctrl -ne "Edit" -and $ctrl -ne "ComboBox") { continue }
      $lx = [int][Math]::Round($r.Left)
      $ty = [int][Math]::Round($r.Top)
      $w = [int][Math]::Round($r.Width)
      $h = [int][Math]::Round($r.Height)
      $cx = [int][Math]::Round($lx + ($w / 2.0))
      $cy = [int][Math]::Round($ty + ($h / 2.0))
      [void]$items.Add([PSCustomObject]@{
        name = $name
        type = $ctrl
        automationId = $aid
        x = $lx
        y = $ty
        width = $w
        height = $h
        centerX = $cx
        centerY = $cy
        box = @($lx, $ty, ($lx + $w), ($ty + $h))
      })
      if ($items.Count -ge ${limit}) { break }
    } catch {}
  }
}
@{ windowTitle = $winTitle; elements = @($items.ToArray()) } | ConvertTo-Json -Depth 4 -Compress`;
    const raw = runPs === runPowerShell && nativeUiaAvailable()
      ? JSON.stringify(await nativeUia(limit, window || ""))
      : await runPs(uiaPs, { timeout: 12000 });
    if (raw) {
      const parsed = JSON.parse(raw);
      const rawElems = Array.isArray(parsed?.elements) ? parsed.elements : (parsed?.elements ? [parsed.elements] : []);
      const elements = rawElems.slice(0, limit).map((e) => ({
        name: maskSensitiveOcr(String(e.name || "")).slice(0, 120),
        type: String(e.type || "Control"),
        automationId: String(e.automationId || "").slice(0, 80),
        x: Number(e.x) || 0,
        y: Number(e.y) || 0,
        width: Number(e.width) || 0,
        height: Number(e.height) || 0,
        centerX: Number(e.centerX) || 0,
        centerY: Number(e.centerY) || 0,
        box: Array.isArray(e.box) ? e.box.map(Number) : [Number(e.x) || 0, Number(e.y) || 0, (Number(e.x) || 0) + (Number(e.width) || 0), (Number(e.y) || 0) + (Number(e.height) || 0)],
      }));
      if (elements.length > 0) {
        return {
          ok: true,
          action: "findUiElements",
          windowTitle: maskSensitiveOcr(String(parsed?.windowTitle || "")),
          count: elements.length,
          elements,
          error: null,
        };
      }
    }
  } catch { /* fall back to pixel scan */ }

  const cap = await captureFn({ window });
  if (!cap?.ok || !cap._internalPath) {
    return { ok: false, action: "findUiElements", elements: [], error: cap?.error || "Failed to capture screen." };
  }
  const ox = Number(cap.origin?.x) || 0;
  const oy = Number(cap.origin?.y) || 0;
  try {
    const safeImg = cap._internalPath.replace(/'/g, "''");
    const ps = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap('${safeImg}')
try {
  $cell = 16
  $cols = [int]($bmp.Width / $cell)
  $rows = [int]($bmp.Height / $cell)
  $boxes = New-Object System.Collections.ArrayList
  for ($r = 1; $r -lt $rows - 1; $r += 2) {
    for ($c = 1; $c -lt $cols - 1; $c += 3) {
      $x = $c * $cell; $y = $r * $cell
      $c1 = $bmp.GetPixel($x, $y)
      $c2 = $bmp.GetPixel([Math]::Min($bmp.Width - 1, $x + $cell), $y)
      $c3 = $bmp.GetPixel($x, [Math]::Min($bmp.Height - 1, $y + $cell))
      $diff = [Math]::Abs($c1.R - $c2.R) + [Math]::Abs($c1.G - $c2.G) + [Math]::Abs($c1.B - $c2.B) + [Math]::Abs($c1.R - $c3.R)
      if ($diff -gt 55) {
        $w = 96; $h = 32
        [void]$boxes.Add([PSCustomObject]@{ name = ""; type = "Region"; x = ($x + ${ox}); y = ($y + ${oy}); width = $w; height = $h; centerX = [int]($x + ${ox} + $w / 2); centerY = [int]($y + ${oy} + $h / 2) })
        if ($boxes.Count -ge ${limit}) { break }
      }
    }
    if ($boxes.Count -ge ${limit}) { break }
  }
  @{ elements = @($boxes.ToArray()) } | ConvertTo-Json -Depth 4 -Compress
} finally { $bmp.Dispose() }`;
    let parsed;
    if (useNative(runPs)) {
      const nat = await nativeRegions(cap._internalPath, limit);
      parsed = {
        elements: (nat.elements || []).map((e) => ({
          name: "", type: "Region",
          x: e.x + ox, y: e.y + oy, width: e.width, height: e.height,
          centerX: e.x + ox + Math.floor(e.width / 2), centerY: e.y + oy + Math.floor(e.height / 2),
        })),
      };
    } else {
      const raw = await runPs(ps, { timeout: 15000 });
      parsed = raw ? JSON.parse(raw) : { elements: [] };
    }
    const rawList = Array.isArray(parsed?.elements) ? parsed.elements : (parsed?.elements ? [parsed.elements] : []);
    const elements = rawList.slice(0, limit);
    return { ok: true, action: "findUiElements", count: elements.length, elements, error: null };
  } catch (err) {
    return { ok: false, action: "findUiElements", elements: [], error: err?.message || String(err) };
  } finally {
    cap.cleanup?.();
  }
}

export async function describeScreen({
  ocrFn = extractTextFromImage,
  captureFn = captureScreen,
  elementsFn = findUiElements,
  windowTitleFn = null,
} = {}) {
  let title = "unknown";
  let screenSize = { width: 1920, height: 1080 };
  let ocrText = "";
  let elementCount = 0;

  try {
    if (typeof windowTitleFn === "function") {
      const wt = await windowTitleFn();
      if (wt) title = String(wt);
    } else {
      const ps = `
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class DelshivFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
}
"@
Add-Type -AssemblyName System.Windows.Forms
$sb = New-Object System.Text.StringBuilder 256
$h = [DelshivFg]::GetForegroundWindow()
[void][DelshivFg]::GetWindowText($h, $sb, 256)
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
@{ title = $sb.ToString(); width = $b.Width; height = $b.Height } | ConvertTo-Json -Compress`;
      const raw = await runPowerShell(ps, { timeout: 8000 });
      if (raw) {
        const info = JSON.parse(raw);
        if (info.title) title = String(info.title).trim() || "unknown";
        if (info.width && info.height) screenSize = { width: Number(info.width), height: Number(info.height) };
      }
    }

    const cap = await captureFn();
    if (cap?.ok && cap._internalPath) {
      if (cap.width && cap.height) screenSize = { width: cap.width, height: cap.height };
      try {
        const ocr = await ocrFn({ filePath: cap._internalPath });
        if (ocr?.ok && ocr.text) {
          ocrText = maskSensitiveOcr(ocr.text.replace(/\s+/g, " ").trim());
        }
      } catch { /* OCR optional */ }
      finally {
        cap.cleanup?.();
      }
    }

    let elements = [];
    try {
      const elems = await elementsFn({ maxElements: 20 });
      if (elems?.ok) {
        elementCount = Number(elems.count) || 0;
        elements = Array.isArray(elems.elements) ? elems.elements.slice(0, 15) : [];
      }
    } catch { /* ignore */ }

    const maskedTitle = maskSensitiveOcr(title).slice(0, 90);
    const snippet = ocrText.slice(0, 260);
    let summary = `Window: "${maskedTitle}" | Screen: ${screenSize.width}x${screenSize.height} | UI elements: ${elementCount}${snippet ? ` | Text: ${snippet}` : ""}`;
    if (summary.length > 495) summary = summary.slice(0, 492) + "...";

    return {
      ok: true,
      action: "describeScreen",
      title: maskedTitle,
      screenSize,
      elementCount,
      elements,
      ocrSummary: snippet,
      summary,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      action: "describeScreen",
      title,
      screenSize,
      elementCount,
      summary: "",
      error: err?.message || String(err),
    };
  }
}

export async function extractTextFromImage({ filePath = "", resolvePath = null } = {}) {
  let targetPath = String(filePath || "").trim();
  let isTemp = false;

  if (targetPath) {
    targetPath = typeof resolvePath === "function" ? resolvePath(targetPath) : path.resolve(targetPath);
    if (isProtectedPath(targetPath)) throw new Error(`Refusing to read protected location: ${targetPath}`);
    if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) throw new Error(`Image file not found: ${targetPath}`);
  } else {
    targetPath = path.join(os.tmpdir(), `delshiv_ocr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.png`);
    isTemp = true;
    const safeOut = targetPath.replace(/'/g, "''");
    const capturePs = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class DelshivDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[DelshivDpi]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save('${safeOut}', [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  $g.Dispose()
  $bmp.Dispose()
}`;
    if (nativeAvailable()) {
      await nativeCapture(targetPath);
    } else {
      await runPowerShell(capturePs, { timeout: 15000 });
    }
  }

  try {
    const safeImg = targetPath.replace(/'/g, "''");
    const ps = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}

$stream = $null
$bitmap = $null
try {
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('${safeImg}')) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $engine) { throw 'Windows OCR language pack is unavailable.' }
  $ocrResult = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $ocrResult.Text
} finally {
  if ($bitmap) { $bitmap.Dispose() }
  if ($stream) { $stream.Dispose() }
}`;

    let text;
    if (nativeOcrAvailable()) {
      text = (await nativeOcr(targetPath)).text;
    } else {
      text = await runPowerShell(ps, { timeout: 20000 });
    }
    return {
      ok: true,
      source: isTemp ? "Primary Screen" : targetPath,
      text: text || "",
      message: text ? `Extracted ${text.length} character(s) via Windows OCR.` : "No readable text detected in image.",
    };
  } finally {
    if (isTemp) {
      try { if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath); } catch { /* ignore */ }
    }
  }
}

// ── Real-Time Live Screen Scanner ────────────────────────────────────────────
const LIVE_SCREEN_STATE = {
  active: false,
  scanning: false,
  intervalMs: 3000,
  updatedAt: 0,
  title: "unknown",
  screenSize: { width: 1920, height: 1080 },
  elements: [],
  ocrSummary: "",
  summary: "",
  error: null,
};
let _liveScanTimer = null;

// Live scan tuning. The frame itself is refreshed on every scan (fast: one BMP capture + hash).
// The heavy analysis (UI Automation + OCR, ~2 s of PowerShell) runs only when the screen changed
// and at most every heavyMinMs, so the elements shown are never more than ~heavyMinMs old.
export const LIVE_TUNING = Object.freeze({
  minIntervalMs: 500,
  maxIntervalMs: 15000,
  defaultIntervalMs: 1000,
  heavyMinMs: 1500,
  freshMaxAgeMs: 1000,
});
const LIVE_FRAME = { hash: "", heavyAt: 0 };

export async function scanScreenNow({
  window = null,
  maxElements = 25,
  elementsFn = findUiElements,
  describeFn = describeScreen,
  captureFn = captureScreen,
} = {}) {
  if (LIVE_SCREEN_STATE.scanning) {
    return { ...LIVE_SCREEN_STATE, cached: true };
  }
  LIVE_SCREEN_STATE.scanning = true;
  let cap = null;
  try {
    cap = await captureFn({ window, format: "bmp" });
    if (!cap?.ok || !cap._internalPath) {
      throw new Error(cap?.error || "Failed to capture screen.");
    }
    const now = Date.now();
    LIVE_SCREEN_STATE.frameAt = now;

    let hash = "";
    if (!window && nativeAvailable()) {
      hash = await nativeFrameHash(cap._internalPath).catch(() => "");
    }
    const unchanged = Boolean(hash) && hash === LIVE_FRAME.hash;
    const heavyDue = now - LIVE_FRAME.heavyAt >= LIVE_TUNING.heavyMinMs;

    if (unchanged || !heavyDue) {
      // Screen identical to the last analysed frame, or analysis is throttled: keep elements.
      LIVE_SCREEN_STATE.elementsStale = !unchanged;
      LIVE_SCREEN_STATE.updatedAt = now;
      LIVE_SCREEN_STATE.error = null;
      return { ok: true, action: "liveScreenScan", cached: false, unchanged, updatedAt: now, elementCount: LIVE_SCREEN_STATE.elements.length, elements: LIVE_SCREEN_STATE.elements, title: LIVE_SCREEN_STATE.title, screenSize: LIVE_SCREEN_STATE.screenSize, ocrSummary: LIVE_SCREEN_STATE.ocrSummary, summary: LIVE_SCREEN_STATE.summary, elementsStale: LIVE_SCREEN_STATE.elementsStale, error: null };
    }

    // Heavy analysis on the SAME frame (one capture shared by OCR and UI Automation).
    const sharedCap = { ...cap, cleanup: () => {} };
    const [desc, elems] = await Promise.all([
      describeFn({ captureFn: async () => sharedCap, elementsFn: async () => ({ ok: true, count: 0, elements: [] }) }).catch((e) => ({ ok: false, error: e?.message || String(e) })),
      elementsFn({ maxElements, window, captureFn: async () => sharedCap }).catch((e) => ({ ok: false, elements: [], error: e?.message || String(e) })),
    ]);
    LIVE_FRAME.hash = hash;
    LIVE_FRAME.heavyAt = Date.now();
    LIVE_SCREEN_STATE.elementsAt = LIVE_FRAME.heavyAt;
    LIVE_SCREEN_STATE.elementsStale = false;

    const title = elems?.windowTitle || desc?.title || "unknown";
    const elements = Array.isArray(elems?.elements) ? elems.elements : [];
    const ocrSummary = desc?.ocrSummary || "";
    const screenSize = desc?.screenSize || { width: 1920, height: 1080 };
    const topLabels = elements
      .filter((e) => e.name)
      .slice(0, 10)
      .map((e) => `${e.type}:"${e.name.slice(0, 35)}"@(${e.centerX},${e.centerY})`)
      .join(", ");

    let summary = `Window: "${title}" | Elements(${elements.length}): ${topLabels || "none"}`;
    if (ocrSummary) summary += ` | OCR: ${ocrSummary.slice(0, 180)}`;

    LIVE_SCREEN_STATE.updatedAt = Date.now();
    LIVE_SCREEN_STATE.title = title;
    LIVE_SCREEN_STATE.screenSize = screenSize;
    LIVE_SCREEN_STATE.elements = elements;
    LIVE_SCREEN_STATE.ocrSummary = ocrSummary;
    LIVE_SCREEN_STATE.summary = summary;
    LIVE_SCREEN_STATE.error = null;

    return {
      ok: true,
      action: "liveScreenScan",
      active: LIVE_SCREEN_STATE.active,
      updatedAt: LIVE_SCREEN_STATE.updatedAt,
      title,
      screenSize,
      elementCount: elements.length,
      elements,
      ocrSummary,
      summary,
      error: null,
    };
  } catch (err) {
    LIVE_SCREEN_STATE.error = err?.message || String(err);
    return { ok: false, action: "liveScreenScan", error: LIVE_SCREEN_STATE.error };
  } finally {
    cap?.cleanup?.();
    LIVE_SCREEN_STATE.scanning = false;
  }
}

export function startLiveScreenScan({ intervalMs = LIVE_TUNING.defaultIntervalMs, scanFn = scanScreenNow } = {}) {
  const ms = Math.max(LIVE_TUNING.minIntervalMs, Math.min(LIVE_TUNING.maxIntervalMs, Number(intervalMs) || LIVE_TUNING.defaultIntervalMs));
  LIVE_SCREEN_STATE.intervalMs = ms;
  LIVE_SCREEN_STATE.active = true;
  if (_liveScanTimer) clearInterval(_liveScanTimer);
  _liveScanTimer = setInterval(() => {
    if (!LIVE_SCREEN_STATE.scanning) {
      scanFn().catch(() => {});
    }
  }, ms);
  if (typeof _liveScanTimer.unref === "function") _liveScanTimer.unref();
  // Kick off an immediate non-blocking scan so state is ready quickly
  if (!LIVE_SCREEN_STATE.scanning) scanFn().catch(() => {});
  return { ok: true, action: "startLiveScreenScan", active: true, intervalMs: ms };
}

export function stopLiveScreenScan() {
  LIVE_SCREEN_STATE.active = false;
  if (_liveScanTimer) {
    clearInterval(_liveScanTimer);
    _liveScanTimer = null;
  }
  return { ok: true, action: "stopLiveScreenScan", active: false };
}

export async function getLiveScreenState({ maxAgeMs = LIVE_TUNING.freshMaxAgeMs, window = null, scanFn = scanScreenNow } = {}) {
  const age = Date.now() - (LIVE_SCREEN_STATE.updatedAt || 0);
  if (!window && LIVE_SCREEN_STATE.updatedAt > 0 && age <= maxAgeMs && LIVE_SCREEN_STATE.elements.length > 0) {
    return {
      ok: true,
      action: "getLiveScreenState",
      cached: true,
      ageMs: age,
      active: LIVE_SCREEN_STATE.active,
      updatedAt: LIVE_SCREEN_STATE.updatedAt,
      title: LIVE_SCREEN_STATE.title,
      screenSize: LIVE_SCREEN_STATE.screenSize,
      elementCount: LIVE_SCREEN_STATE.elements.length,
      elements: LIVE_SCREEN_STATE.elements,
      ocrSummary: LIVE_SCREEN_STATE.ocrSummary,
      summary: LIVE_SCREEN_STATE.summary,
      error: null,
    };
  }
  return await scanFn({ window });
}
