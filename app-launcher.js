// Application launcher helpers for Delshiv AI: understands app names in English / Hinglish and
// builds one PowerShell script that finds an INSTALLED desktop app (Start Menu & Desktop shortcuts,
// App Paths registry, then Microsoft Store apps) and launches the best match.
// The caller opens the web version only when this returns found=false.

// Common spoken names -> the name the installed app is usually registered under.
export const APP_ALIASES = Object.freeze({
  "vs code": "code",
  "vscode": "code",
  "visual studio code": "code",
  "google chrome": "chrome",
  "chrome browser": "chrome",
  "ms word": "word",
  "microsoft word": "word",
  "ms excel": "excel",
  "microsoft excel": "excel",
  "ms powerpoint": "powerpoint",
  "powerpoint": "powerpoint",
  "file explorer": "explorer",
  "windows explorer": "explorer",
  "this pc": "explorer",
  "my computer": "explorer",
  "calc": "calculator",
  "whatsapp desktop": "whatsapp",
  "wa": "whatsapp",
  "spotify app": "spotify",
  "paint app": "paint",
  "task manager app": "task manager",
  "camera app": "camera",
  "settings app": "settings",
});

// Words that carry no app name (English, Hinglish, Hindi transliteration, politeness).
const FILLER = new Set([
  "please", "pls", "kindly", "karo", "kar", "do", "dijiye", "de", "mere", "mera", "meri", "mujhe",
  "ko", "ki", "ka", "ke", "me", "mein", "pe", "par", "sir", "bhai", "boss", "now", "abhi", "jaldi",
  "app", "application", "program", "software", "the", "a", "an", "open", "kholo", "khol", "kholna",
  "launch", "start", "chalu", "chalao", "run", "desktop", "pc", "laptop", "computer", "wala", "wali",
  "khol", "do", "karna", "kardo", "kar do", "khol do", "chalu karo", "start karo", "launch karo",
]);

// Turns "chrome ko kholo", "please open VS Code", "whatsapp chalu karo" into "chrome", "code", "whatsapp".
export function normalizeAppTarget(raw) {
  let s = String(raw || "")
    .toLowerCase()
    .replace(/["'`“”‘’]/g, "")
    .replace(/[.!?,:;]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  if (APP_ALIASES[s]) return APP_ALIASES[s];
  const words = s.split(" ").filter((w) => !FILLER.has(w));
  let name = words.join(" ").trim();
  // Multi-word aliases after filler removal (e.g. "vs code app" -> "vs code").
  if (APP_ALIASES[name]) return APP_ALIASES[name];
  name = name.replace(/[^a-z0-9 +#.\-]/g, "").replace(/\s+/g, " ").trim();
  return name.slice(0, 60);
}

// ---- Fast lookup in Node (no PowerShell): Start Menu / Desktop shortcuts and App Paths. ----
// Typically 50-300 ms. Returns { name, via, target } or null. Store apps are handled separately.
import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";

const SKIP_NAME = /uninstall|uninstaller|readme|release notes|documentation|help|setup|update/i;

function scoreName(cn, nk) {
  if (!cn) return 0;
  if (cn === nk) return 100;
  if (cn.startsWith(nk)) return 60;
  if (cn.includes(nk) && nk.length >= 4) return 40;
  if (nk.includes(cn) && cn.length >= 4) return 30;
  return 0;
}

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

async function walkLnk(dir, out, depth = 0) {
  if (depth > 6) return;
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walkLnk(full, out, depth + 1);
    else if (e.isFile() && /\.lnk$/i.test(e.name)) out.push({ name: e.name.replace(/\.lnk$/i, ""), target: full });
  }
}

function readAppPaths(hive) {
  return new Promise((resolve) => {
    execFile("reg", ["query", `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths`, "/s"],
      { windowsHide: true, timeout: 4000, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => {
        const out = [];
        let current = null;
        for (const raw of String(stdout || "").split(/\r?\n/)) {
          const line = raw.trim();
          if (!line) continue;
          if (line.startsWith("HKEY_")) {
            const m = line.match(/\\([^\\]+?)\.exe$/i);
            current = m ? m[1] : null;
          } else if (current && /^\(Default\)\s+REG_SZ\s+/i.test(line)) {
            const val = line.replace(/^\(Default\)\s+REG_SZ\s+/i, "").replace(/^"|"$/g, "").trim();
            if (val) out.push({ name: current, target: val });
            current = null;
          }
        }
        resolve(out);
      });
  });
}

export async function findInstalledAppFast(rawKey) {
  const key = normalizeAppTarget(rawKey);
  const nk = norm(key);
  if (!nk) return null;
  const lnkRoots = [
    path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs"),
    path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs"),
    path.join(os.homedir(), "Desktop"),
    path.join(process.env.PUBLIC || "C:\\Users\\Public", "Desktop"),
  ];
  const lnks = [];
  await Promise.all(lnkRoots.map((d) => walkLnk(d, lnks)));
  const apps = [
    ...(await Promise.all([readAppPaths("HKLM"), readAppPaths("HKCU")])).flat().map((a) => ({ ...a, via: "apppath" })),
    ...lnks.map((l) => ({ ...l, via: "shortcut" })),
  ];
  const rank = { shortcut: 3, apppath: 2 };
  let best = null;
  let bestScore = -1;
  for (const a of apps) {
    if (SKIP_NAME.test(a.name)) continue;
    const cn = norm(a.name);
    const base = scoreName(cn, nk);
    if (!base) continue;
    const score = base + rank[a.via] - Math.min(9, Math.floor(cn.length / 10));
    if (score > bestScore) { best = a; bestScore = score; }
  }
  // Only a strong match is trusted without the Store list (a partial match could be the wrong app).
  if (!best || bestScore < 60 + 2) return null;
  return { name: best.name, via: best.via, target: best.target };
}

const PROCESS_TOKEN_MAP = Object.freeze({
  calc: ["calculator", "calculatorapp", "applicationframehost"],
  calculator: ["calculator", "calculatorapp", "applicationframehost"],
  notepad: ["notepad"],
  paint: ["mspaint"],
  mspaint: ["mspaint"],
  cmd: ["cmd", "windowsterminal", "openconsole"],
  terminal: ["cmd", "windowsterminal", "openconsole"],
  powershell: ["powershell", "pwsh", "windowsterminal"],
  explorer: ["explorer"],
  "file explorer": ["explorer"],
  desktop: ["explorer"],
  "task manager": ["taskmgr"],
  taskmgr: ["taskmgr"],
  "control panel": ["control", "explorer"],
  settings: ["systemsettings", "applicationframehost"],
  camera: ["windowscamera", "applicationframehost"],
  code: ["code"],
  vscode: ["code"],
  "vs code": ["code"],
  edge: ["msedge"],
  "microsoft edge": ["msedge"],
  chrome: ["chrome"],
  "google chrome": ["chrome"],
  word: ["winword"],
  excel: ["excel"],
  powerpoint: ["powerpnt"],
  outlook: ["outlook", "olk"],
  whatsapp: ["whatsapp"],
  "whatsapp desktop": ["whatsapp"],
  spotify: ["spotify"],
  telegram: ["telegram"],
  discord: ["discord"],
  store: ["winstore"],
  "microsoft store": ["winstore"],
  photos: ["photos", "microsoftphotos"],
  clock: ["time", "applicationframehost"],
});

export function deriveAppVerificationTokens(rawKey, extraName = "", targetPath = "") {
  const tokens = new Set();
  const addToken = (val) => {
    const clean = norm(val);
    if (clean.length >= 2) tokens.add(clean);
  };
  const keyLower = String(rawKey || "").toLowerCase().trim();
  const normalizedKey = normalizeAppTarget(rawKey);
  for (const mapped of [
    ...(PROCESS_TOKEN_MAP[keyLower] || []),
    ...(PROCESS_TOKEN_MAP[normalizedKey] || []),
  ]) {
    addToken(mapped);
  }
  addToken(keyLower);
  addToken(normalizedKey);
  if (extraName) addToken(extraName);
  if (targetPath) {
    const base = path.basename(String(targetPath), path.extname(String(targetPath)));
    addToken(base);
  }
  return [...tokens];
}

export async function verifyAppRunning({
  key,
  expectedName = "",
  targetPath = "",
  runPs,
  attempts = 2,
  delayMs = 600,
} = {}) {
  const tokens = deriveAppVerificationTokens(key, expectedName, targetPath);
  if (!tokens.length || typeof runPs !== "function") {
    return { verified: false, error: "Verification check unavailable." };
  }
  const psScript = "Get-Process | Select-Object Name, Id, MainWindowTitle | ConvertTo-Json -Compress";
  const maxTries = Math.max(1, Number(attempts) || 2);

  for (let attempt = 0; attempt < maxTries; attempt++) {
    if (attempt > 0 && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    try {
      const raw = await runPs(psScript);
      const trimmed = String(raw || "").trim();
      if (!trimmed) continue;
      let list = JSON.parse(trimmed);
      if (!Array.isArray(list)) list = list ? [list] : [];
      for (const proc of list) {
        const pname = norm(proc?.Name);
        const title = norm(proc?.MainWindowTitle);
        const matched = tokens.some((tok) => {
          if (pname && (pname === tok || pname.startsWith(tok) || (tok.length >= 4 && pname.includes(tok)))) return true;
          if (title && tok.length >= 4 && title.includes(tok)) return true;
          return false;
        });
        if (matched) {
          return {
            verified: true,
            processName: String(proc.Name || ""),
            pid: Number(proc.Id) || null,
            windowTitle: String(proc.MainWindowTitle || ""),
          };
        }
      }
    } catch {
      /* retry on next attempt */
    }
  }
  return {
    verified: false,
    error: `"${key || expectedName || "app"}" launch command chala, lekin koi running process ya window nahi mila.`,
  };
}

// Store-app lookup only (Get-StartApps, ~1.5-2 s). Prints one JSON line: {"found":...,"name":...,"appId":...}
export function buildStoreLaunchPs(rawKey) {
  const keyLit = normalizeAppTarget(rawKey).replace(/'/g, "");
  return `
$key = '${keyLit}'
$norm = { param($s) (([string]$s).ToLower() -replace '[^a-z0-9]', '') }
$nk = & $norm $key
$best = $null; $bs = -1
foreach ($a in (Get-StartApps -ErrorAction SilentlyContinue)) {
  $cn = & $norm $a.Name
  if (-not $cn) { continue }
  $score = 0
  if ($cn -eq $nk) { $score = 100 } elseif ($cn.StartsWith($nk)) { $score = 60 } elseif ($cn.Contains($nk) -and $nk.Length -ge 4) { $score = 40 }
  if ($score -gt $bs) { $best = $a; $bs = $score }
}
if ($best -and $bs -ge 60) { @{ found = $true; name = $best.Name; appId = $best.AppID } | ConvertTo-Json -Compress } else { '{"found":false}' }
`;
}

// Builds the PowerShell that finds and starts the best installed match. Prints one JSON line:
//   {"found":true,"name":"...","via":"shortcut|apppath|store"}  or  {"found":false}
export function buildFindLaunchPs(rawKey) {
  const key = normalizeAppTarget(rawKey).replace(/'/g, "");
  const keyLit = key.replace(/'/g, "''");
  return `
$key = '${keyLit}'
$norm = { param($s) (([string]$s).ToLower() -replace '[^a-z0-9]', '') }
$nk = & $norm $key
if (-not $nk) { Write-Output '{"found":false}'; return }
$skip = 'uninstall|uninstaller|readme|release notes|documentation|help|setup|update'
$cands = New-Object System.Collections.ArrayList
$lnkDirs = @(
  (Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs'),
  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'),
  [Environment]::GetFolderPath('Desktop'),
  [Environment]::GetFolderPath('CommonDesktopDirectory')
)
foreach ($d in $lnkDirs) {
  if ($d -and (Test-Path $d)) {
    Get-ChildItem -Path $d -Recurse -Filter *.lnk -File -ErrorAction SilentlyContinue | ForEach-Object {
      [void]$cands.Add([pscustomobject]@{ name = $_.BaseName; via = 'shortcut'; target = $_.FullName })
    }
  }
}
foreach ($reg in @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths')) {
  Get-ChildItem -Path $reg -ErrorAction SilentlyContinue | ForEach-Object {
    $exeName = $_.PSChildName -replace '\\.exe$', ''
    $p = (Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue).'(default)'
    if ($p) { [void]$cands.Add([pscustomobject]@{ name = $exeName; via = 'apppath'; target = $p.Trim('"') }) }
  }
}
$rank = @{ shortcut = 3; apppath = 2; store = 1 }
function Find-Best($list) {
  $b = $null; $bs = -1
  foreach ($c in $list) {
    if ($c.name -match $skip) { continue }
    $cn = & $norm $c.name
    if (-not $cn) { continue }
    $score = 0
    if ($cn -eq $nk) { $score = 100 }
    elseif ($cn.StartsWith($nk)) { $score = 60 }
    elseif ($cn.Contains($nk) -and $nk.Length -ge 4) { $score = 40 }
    elseif ($nk.Contains($cn) -and $cn.Length -ge 4) { $score = 30 }
    if ($score -eq 0) { continue }
    $score = $score + $rank[$c.via] - [Math]::Min(9, [int]($cn.Length / 10))
    if ($score -gt $bs) { $b = $c; $bs = $score }
  }
  return $b
}
# Desktop shortcuts and App Paths are cheap to read. The Store list (Get-StartApps, ~1.5-2 s) is
# only queried when those give no good match, so the common case stays fast.
$best = Find-Best $cands
if (-not $best -or $best.name.Length -eq 0 -or -not (& $norm $best.name).StartsWith($nk)) {
  try {
    Get-StartApps -ErrorAction SilentlyContinue | ForEach-Object {
      [void]$cands.Add([pscustomobject]@{ name = $_.Name; via = 'store'; target = $_.AppID })
    }
  } catch { Write-Verbose "Get-StartApps unavailable; continuing with other sources" }
  $best = Find-Best $cands
}
if (-not $best) { Write-Output '{"found":false}'; return }
if ($best.via -eq 'store') {
  Start-Process ('shell:AppsFolder\\' + $best.target)
} else {
  Start-Process -FilePath $best.target
}
@{ found = $true; name = $best.name; via = $best.via } | ConvertTo-Json -Compress
`;
}
