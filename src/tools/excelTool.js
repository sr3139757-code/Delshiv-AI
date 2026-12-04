// Advanced Microsoft Excel Automation Tool for Delshiv AI.
// Combines live Excel COM automation (works directly on an open blank Excel workbook!)
// with a complete 75+ Excel keyboard shortcut engine and keyboard-entry fallback.
import fs from "fs";
import path from "path";
import { runPowerShell } from "../../shared-utils.js";
import { manageWindows, pressKeys, typeText } from "../../window-automation.js";
import { isProtectedPath } from "../../safety-guard.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Comprehensive Excel keyboard shortcut registry.
 * Supports single chords ("Ctrl+T") and multi-step Ribbon/dialog sequences (["Alt+H", "O", "I"]).
 */
export const EXCEL_SHORTCUTS = Object.freeze({
  // Navigation
  goto: { keys: "Ctrl+G", category: "navigation", description: "Open Go To dialog (jump to any cell/range)" },
  find: { keys: "Ctrl+F", category: "navigation", description: "Find text or values" },
  replace: { keys: "Ctrl+H", category: "navigation", description: "Find and Replace" },
  home: { keys: "Ctrl+Home", category: "navigation", description: "Jump to cell A1" },
  end_used: { keys: "Ctrl+End", category: "navigation", description: "Jump to last used cell" },
  row_start: { keys: "Home", category: "navigation", description: "Jump to beginning of current row" },
  jump_up: { keys: "Ctrl+Up", category: "navigation", description: "Jump to top edge of data region" },
  jump_down: { keys: "Ctrl+Down", category: "navigation", description: "Jump to bottom edge of data region" },
  jump_left: { keys: "Ctrl+Left", category: "navigation", description: "Jump to left edge of data region" },
  jump_right: { keys: "Ctrl+Right", category: "navigation", description: "Jump to right edge of data region" },
  next_sheet: { keys: "Ctrl+PgDn", category: "navigation", description: "Switch to next worksheet" },
  prev_sheet: { keys: "Ctrl+PgUp", category: "navigation", description: "Switch to previous worksheet" },

  // Selection
  select_all: { keys: "Ctrl+A", category: "selection", description: "Select current data region or entire sheet" },
  select_column: { keys: "Ctrl+Space", category: "selection", description: "Select entire column" },
  select_row: { keys: "Shift+Space", category: "selection", description: "Select entire row" },
  extend_down: { keys: "Ctrl+Shift+Down", category: "selection", description: "Extend selection to bottom of data" },
  extend_right: { keys: "Ctrl+Shift+Right", category: "selection", description: "Extend selection to right edge of data" },
  extend_up: { keys: "Ctrl+Shift+Up", category: "selection", description: "Extend selection to top of data" },
  extend_left: { keys: "Ctrl+Shift+Left", category: "selection", description: "Extend selection to left edge of data" },

  // Editing & Data
  copy: { keys: "Ctrl+C", category: "editing", description: "Copy selection" },
  cut: { keys: "Ctrl+X", category: "editing", description: "Cut selection" },
  paste: { keys: "Ctrl+V", category: "editing", description: "Paste" },
  paste_special: { keys: "Ctrl+Alt+V", category: "editing", description: "Open Paste Special dialog" },
  undo: { keys: "Ctrl+Z", category: "editing", description: "Undo last action" },
  redo: { keys: "Ctrl+Y", category: "editing", description: "Redo last action" },
  edit_cell: { keys: "F2", category: "editing", description: "Edit active cell inline" },
  fill_down: { keys: "Ctrl+D", category: "editing", description: "Fill down from top cell in selection" },
  fill_right: { keys: "Ctrl+R", category: "editing", description: "Fill right from leftmost cell in selection" },
  flash_fill: { keys: "Ctrl+E", category: "editing", description: "Flash Fill pattern automatically" },
  insert_row_col: { keys: "Ctrl+Shift+Plus", category: "editing", description: "Insert cells/rows/columns" },
  delete_row_col: { keys: "Ctrl+Minus", category: "editing", description: "Delete cells/rows/columns" },
  clear_all: { keys: ["Alt+H", "E", "A"], category: "editing", description: "Clear all contents & formatting" },
  insert_date: { keys: "Ctrl+;", category: "editing", description: "Insert current date" },
  insert_time: { keys: "Ctrl+Shift+;", category: "editing", description: "Insert current time" },
  newline_in_cell: { keys: "Alt+Enter", category: "editing", description: "Insert line break inside a cell" },
  repeat_last: { keys: "F4", category: "editing", description: "Repeat last command / toggle absolute reference in formula" },

  // Formatting
  bold: { keys: "Ctrl+B", category: "formatting", description: "Toggle Bold" },
  italic: { keys: "Ctrl+I", category: "formatting", description: "Toggle Italic" },
  underline: { keys: "Ctrl+U", category: "formatting", description: "Toggle Underline" },
  strikethrough: { keys: "Ctrl+5", category: "formatting", description: "Toggle Strikethrough" },
  format_cells: { keys: "Ctrl+1", category: "formatting", description: "Open Format Cells dialog" },
  currency_format: { keys: "Ctrl+Shift+4", category: "formatting", description: "Apply Currency format" },
  percent_format: { keys: "Ctrl+Shift+5", category: "formatting", description: "Apply Percentage format" },
  number_format: { keys: "Ctrl+Shift+1", category: "formatting", description: "Apply Number format (2 decimals)" },
  date_format: { keys: "Ctrl+Shift+3", category: "formatting", description: "Apply Date format" },
  general_format: { keys: "Ctrl+Shift+~", category: "formatting", description: "Apply General format" },
  outline_border: { keys: "Ctrl+Shift+7", category: "formatting", description: "Apply outline border" },
  remove_border: { keys: "Ctrl+Shift+Minus", category: "formatting", description: "Remove borders" },
  autofit_columns: { keys: ["Alt+H", "O", "I"], category: "formatting", description: "AutoFit column width" },
  autofit_rows: { keys: ["Alt+H", "O", "A"], category: "formatting", description: "AutoFit row height" },
  wrap_text: { keys: ["Alt+H", "W"], category: "formatting", description: "Toggle Wrap Text" },
  merge_center: { keys: ["Alt+H", "M", "C"], category: "formatting", description: "Merge & Center selected cells" },
  align_center: { keys: ["Alt+H", "A", "C"], category: "formatting", description: "Center align" },
  align_left: { keys: ["Alt+H", "A", "L"], category: "formatting", description: "Left align" },
  align_right: { keys: ["Alt+H", "A", "R"], category: "formatting", description: "Right align" },

  // Formulas
  auto_sum: { keys: "Alt+Plus", category: "formulas", description: "Insert AutoSum (=SUM(...))" },
  toggle_formulas: { keys: "Ctrl+`", category: "formulas", description: "Show/hide all formulas on sheet" },
  insert_function: { keys: "Shift+F3", category: "formulas", description: "Open Insert Function dialog" },
  calculate_now: { keys: "F9", category: "formulas", description: "Calculate all open workbooks" },
  calculate_sheet: { keys: "Shift+F9", category: "formulas", description: "Calculate active worksheet" },
  define_name: { keys: "Ctrl+F3", category: "formulas", description: "Open Name Manager" },

  // Tables, Sort & Filter
  create_table: { keys: "Ctrl+T", category: "data", description: "Convert range to formatted Excel Table" },
  toggle_filter: { keys: "Ctrl+Shift+L", category: "data", description: "Toggle AutoFilter on headers" },
  sort_asc: { keys: ["Alt+A", "S", "A"], category: "data", description: "Sort A to Z / Smallest to Largest" },
  sort_desc: { keys: ["Alt+A", "S", "D"], category: "data", description: "Sort Z to A / Largest to Smallest" },
  remove_duplicates: { keys: ["Alt+A", "M"], category: "data", description: "Open Remove Duplicates dialog" },
  data_validation: { keys: ["Alt+A", "V", "V"], category: "data", description: "Open Data Validation dialog" },

  // Charts & Pivot
  insert_chart: { keys: "Alt+F1", category: "charts", description: "Insert embedded chart on current sheet" },
  insert_chart_sheet: { keys: "F11", category: "charts", description: "Insert chart on new chart sheet" },
  insert_pivot: { keys: ["Alt+N", "V"], category: "charts", description: "Open Insert PivotTable dialog" },

  // Workbook & View
  new_workbook: { keys: "Ctrl+N", category: "workbook", description: "Create new blank workbook" },
  open_workbook: { keys: "Ctrl+O", category: "workbook", description: "Open workbook dialog" },
  save: { keys: "Ctrl+S", category: "workbook", description: "Save active workbook" },
  save_as: { keys: "F12", category: "workbook", description: "Open Save As dialog" },
  print: { keys: "Ctrl+P", category: "workbook", description: "Open Print preview" },
  new_sheet: { keys: "Shift+F11", category: "workbook", description: "Insert new worksheet" },
  freeze_panes: { keys: ["Alt+W", "F", "F"], category: "workbook", description: "Freeze/Unfreeze Panes at active cell" },
  close_workbook: { keys: "Ctrl+W", category: "workbook", description: "Close active workbook" },
});

const VALID_EXCEL_OPS = new Set([
  "status",
  "open",
  "launch",
  "list_shortcuts",
  "shortcut",
  "read_range",
  "write_cell",
  "write_range",
  "apply_formula",
  "format_range",
  "create_table",
  "sort_filter",
  "conditional_format",
  "data_validation",
  "insert_chart",
  "create_pivot",
  "manage_sheet",
  "find_replace",
  "build_sheet",
  "save",
  "export_pdf",
  "list_headers",
  "run_steps",
]);

// Normalise a header/field name for matching: trims, lowercases, collapses spaces.
// (Used by resolveField below; keep in sync with list_headers output.)
const normName = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

// Resolve a requested field name against real headers. Returns the exact header or throws
// with the list of available headers, so the model can correct itself.
function resolveField(requested, headers, role) {
  const want = normName(typeof requested === "string" ? requested : requested?.field);
  const hit = headers.find((h) => normName(h) === want);
  if (hit !== undefined) return hit;
  const soft = headers.find((h) => normName(h).includes(want) || want.includes(normName(h)));
  if (soft !== undefined && want) return soft;
  throw new Error(`Pivot ${role} field '${requested}' not found. Available headers: ${headers.join(", ")}.`);
}

// True only when no Excel instance is running. Keyboard fallback is allowed
// for this case alone; any other COM error (bad range, wrong sheet) must surface
// instead of typing into whatever window happens to be focused.
function isNoExcelError(err) {
  return /No active Microsoft Excel instance/i.test(String(err?.message || err || ""));
}

function assertSafeFilePath(rawPath, resolvePath = null) {
  const p = String(rawPath || "").trim();
  if (!p) return "";
  const abs = typeof resolvePath === "function" ? resolvePath(p) : path.resolve(p);
  if (isProtectedPath(abs)) {
    throw new Error(`Refusing protected path: ${abs}`);
  }
  return abs;
}

/**
 * Runs a PowerShell script with a JSON payload encoded as UTF-8 Base64
 * so formulas, Unicode (₹, Hindi), and quotes are passed losslessly to Excel COM.
 */
async function runExcelComPs(payload, psBody, { timeout = 30000 } = {}) {
  const b64 = Buffer.from(JSON.stringify(payload || {}), "utf-8").toString("base64");
  const ps = `
$ErrorActionPreference = 'Stop'
$jsonStr = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
$P = $jsonStr | ConvertFrom-Json

function Parse-HexBgr([string]$hex) {
  if (-not $hex) { return $null }
  $h = $hex.Trim().TrimStart('#')
  if ($h.Length -eq 3) { $h = "$($h[0])$($h[0])$($h[1])$($h[1])$($h[2])$($h[2])" }
  if ($h.Length -ne 6) { return $null }
  $r = [Convert]::ToInt32($h.Substring(0,2), 16)
  $g = [Convert]::ToInt32($h.Substring(2,2), 16)
  $b = [Convert]::ToInt32($h.Substring(4,2), 16)
  return ($b -shl 16) -bor ($g -shl 8) -bor $r
}

function Get-ActiveExcel([bool]$launchIfMissing = $false) {
  $xl = $null
  try {
    $xl = [Runtime.Interopservices.Marshal]::GetActiveObject("Excel.Application")
  } catch {
    if (-not $launchIfMissing) {
      throw "No active Microsoft Excel instance found. Open Excel (even a blank workbook) or call excelTool(operation='open')."
    }
    $xl = New-Object -ComObject Excel.Application
    $xl.Visible = $true
  }
  if ($xl.Workbooks.Count -eq 0) {
    [void]$xl.Workbooks.Add()
  }
  $xl.Visible = $true
  return $xl
}

function Resolve-Sheet($xl, [string]$sheetName) {
  $wb = $xl.ActiveWorkbook
  if ($sheetName) {
    foreach ($s in $wb.Worksheets) {
      if ($s.Name -eq $sheetName) { return $s }
    }
    throw "Worksheet '$sheetName' not found in '$($wb.Name)'."
  }
  return $xl.ActiveSheet
}

${psBody}
`;
  const raw = await runPowerShell(ps, { timeout });
  if (!raw) return { ok: true };
  try {
    return JSON.parse(raw);
  } catch {
    return { ok: true, raw };
  }
}

function toSendKeysToken(chord) {
  const str = String(chord || "").trim();
  if (!str) return "";
  // Support raw SendKeys or human-readable "Ctrl+Shift+L", "Alt+=", "Alt+H"
  if (/[+^%~]/.test(str) && !str.includes("+") && !/ctrl|alt|shift/i.test(str)) {
    return str;
  }
  const parts = str.split("+").map((p) => p.trim()).filter(Boolean);
  let mods = "";
  const rest = [];
  for (const p of parts) {
    const low = p.toLowerCase();
    if (low === "ctrl" || low === "control") mods += "^";
    else if (low === "alt") mods += "%";
    else if (low === "shift") mods += "+";
    else if (low === "enter" || low === "return") rest.push("{ENTER}");
    else if (low === "tab") rest.push("{TAB}");
    else if (low === "esc" || low === "escape") rest.push("{ESC}");
    else if (low === "space") rest.push(" ");
    else if (low === "home") rest.push("{HOME}");
    else if (low === "end") rest.push("{END}");
    else if (low === "pgup" || low === "pageup") rest.push("{PGUP}");
    else if (low === "pgdn" || low === "pagedown") rest.push("{PGDN}");
    else if (low === "up") rest.push("{UP}");
    else if (low === "down") rest.push("{DOWN}");
    else if (low === "left") rest.push("{LEFT}");
    else if (low === "right") rest.push("{RIGHT}");
    else if (low === "plus") rest.push("{+}");
    else if (low === "minus") rest.push("{-}");
    else if (/^f([1-9]|1[0-2])$/i.test(low)) rest.push(`{${low.toUpperCase()}}`);
    else if (p.length === 1) rest.push(/[+^%~(){}[\]]/.test(p) ? `{${p}}` : p.toLowerCase());
    else rest.push(`{${p.toUpperCase()}}`);
  }
  return mods + rest.join("");
}

async function focusExcelWindow() {
  const res = await manageWindows({ operation: "focus", target: "Excel" }).catch(() => null);
  if (res?.ok) return true;
  // Also try common spreadsheet titles (LibreOffice Calc / WPS / browser Excel)
  for (const alt of ["EXCEL", "Spreadsheet", "Calc"]) {
    const r = await manageWindows({ operation: "focus", target: alt }).catch(() => null);
    if (r?.ok) return true;
  }
  return false;
}

async function sendShortcutSequence(steps, { delayMs = 140 } = {}) {
  const list = Array.isArray(steps) ? steps : [steps];
  for (const step of list) {
    const s = String(step || "").trim();
    if (!s) continue;
    if (/^(ctrl|alt|shift|f\d+|enter|tab|esc|home|end|pgup|pgdn|up|down|left|right|space)(\+|$)/i.test(s) || s.includes("+")) {
      const token = toSendKeysToken(s).replace(/'/g, "''");
      await runPowerShell(
        `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${token}')`,
        { timeout: 10000 }
      );
    } else {
      await typeText({ text: s, intervalMs: 12 });
    }
    await sleep(delayMs);
  }
}

export function listExcelShortcuts({ category = "", query = "" } = {}) {
  const cat = String(category || "").toLowerCase().trim();
  const q = String(query || "").toLowerCase().trim();
  const items = Object.entries(EXCEL_SHORTCUTS)
    .map(([name, info]) => ({ name, ...info }))
    .filter((item) => (!cat || item.category === cat))
    .filter((item) => (!q || item.name.includes(q) || item.description.toLowerCase().includes(q) || String(item.keys).toLowerCase().includes(q)));
  return {
    ok: true,
    action: "excelTool (list_shortcuts)",
    count: items.length,
    categories: [...new Set(Object.values(EXCEL_SHORTCUTS).map((s) => s.category))],
    shortcuts: items,
  };
}

export async function excelTool(opts = {}) {
  const p = opts && typeof opts === "object" ? opts : {};
  const op = String(p.operation || p.op || "status").toLowerCase().trim();
  if (!VALID_EXCEL_OPS.has(op)) {
    throw new Error(`Unsupported excelTool operation '${op}'. Valid: ${[...VALID_EXCEL_OPS].join(", ")}.`);
  }

  if (op === "list_shortcuts") {
    return listExcelShortcuts({ category: p.category, query: p.query });
  }

  if (op === "status") {
    try {
      const res = await runExcelComPs({}, `
$xl = Get-ActiveExcel $false
$wb = $xl.ActiveWorkbook
$sh = $xl.ActiveSheet
$sheets = @($wb.Worksheets | ForEach-Object { $_.Name })
$used = $sh.UsedRange
$selAddr = ""
try { $selAddr = $xl.Selection.Address($false, $false) } catch {}
@{
  ok = $true
  running = $true
  workbook = $wb.Name
  fullName = $wb.FullName
  saved = [bool]$wb.Saved
  activeSheet = $sh.Name
  sheets = $sheets
  usedRange = $used.Address($false, $false)
  selection = $selAddr
} | ConvertTo-Json -Compress -Depth 4
`);
      return { action: "excelTool (status)", ...res };
    } catch (err) {
      if (isNoExcelError(err)) {
        return {
          ok: true,
          action: "excelTool (status)",
          running: false,
          message: "Excel is not currently running.",
        };
      }
      // Any other failure is a real problem and must not be reported as success.
      return {
        ok: false,
        action: "excelTool (status)",
        running: true,
        error: err?.message || String(err),
      };
    }
  }

  if (op === "open" || op === "launch") {
    const filePath = assertSafeFilePath(p.filePath || p.path || "", p.resolvePath);
    if (filePath && !fs.existsSync(filePath)) {
      throw new Error(`Excel file not found: ${filePath}`);
    }
    const res = await runExcelComPs({ filePath }, `
$xl = Get-ActiveExcel $true
$wb = if ($P.filePath) { $xl.Workbooks.Open($P.filePath) } else { $xl.ActiveWorkbook }
$sh = $xl.ActiveSheet
@{
  ok = $true
  workbook = $wb.Name
  activeSheet = $sh.Name
  message = "Excel is open and ready on '$($wb.Name)' ($($sh.Name))."
} | ConvertTo-Json -Compress
`);
    await focusExcelWindow();
    return { action: "excelTool (open)", ...res };
  }

  if (op === "shortcut") {
    const focused = await focusExcelWindow();
    if (!focused) {
      throw new Error("Excel window is not open. Open a blank Excel sheet or call excelTool(operation='open') first.");
    }
    const targetCell = String(p.targetCell || p.cell || "").trim();
    if (targetCell) {
      // Try COM Range.Select first for precision, fallback to Ctrl+G
      try {
        await runExcelComPs({ targetCell, sheetName: p.sheetName || "" }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$sh.Activate()
$sh.Range($P.targetCell).Select() | Out-Null
@{ ok = $true } | ConvertTo-Json -Compress
`);
      } catch (selErr) {
        if (!isNoExcelError(selErr)) throw selErr;
        await sendShortcutSequence(["Ctrl+G", targetCell, "Enter"], { delayMs: 120 });
      }
    }

    const rawShortcut = p.shortcut || p.keys || p.key || "";
    const named = EXCEL_SHORTCUTS[String(rawShortcut).toLowerCase().trim()];
    const steps = named ? named.keys : rawShortcut;
    if (!steps || (Array.isArray(steps) && !steps.length)) {
      throw new Error("shortcut (named shortcut or key combo like 'Ctrl+T') is required.");
    }
    await sendShortcutSequence(steps, { delayMs: Number(p.delayMs) || 140 });
    return {
      ok: true,
      action: `excelTool (shortcut: ${rawShortcut})`,
      shortcut: named ? { name: String(rawShortcut).toLowerCase(), ...named } : { keys: steps },
      targetCell: targetCell || undefined,
      message: `Executed Excel shortcut: ${Array.isArray(steps) ? steps.join(" -> ") : steps}`,
    };
  }

  if (op === "read_range") {
    const res = await runExcelComPs({ range: p.range || "", sheetName: p.sheetName || "" }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = if ($P.range) { $sh.Range($P.range) } else { $sh.UsedRange }
$rows = $rng.Rows.Count
$cols = $rng.Columns.Count
$maxR = [Math]::Min($rows, 200)
$maxC = [Math]::Min($cols, 50)
$out = @()
for ($r = 1; $r -le $maxR; $r++) {
  $rowArr = @()
  for ($c = 1; $c -le $maxC; $c++) {
    $cell = $rng.Item($r, $c)
    $rowArr += [string]$cell.Text
  }
  $out += ,$rowArr
}
@{
  ok = $true
  workbook = $xl.ActiveWorkbook.Name
  sheet = $sh.Name
  address = $rng.Address($false, $false)
  rowCount = $rows
  colCount = $cols
  truncated = ($rows -gt $maxR -or $cols -gt $maxC)
  values = $out
} | ConvertTo-Json -Compress -Depth 5
`);
    return { action: "excelTool (read_range)", ...res };
  }

  if (op === "write_cell" || op === "write_range") {
    const startCell = String(p.startCell || p.cell || "A1").trim();
    const values = op === "write_cell"
      ? [[p.formula || (p.value ?? "")]]
      : (Array.isArray(p.values) ? p.values : Array.isArray(p.rows) ? p.rows : []);
    if (!values.length) {
      throw new Error("values (2D array) or value/formula is required.");
    }
    try {
      const res = await runExcelComPs({ startCell, values, sheetName: p.sheetName || "", autoFit: p.autoFit !== false }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$sh.Activate()
$start = $sh.Range($P.startCell)
$r0 = $start.Row
$c0 = $start.Column
$rCount = $P.values.Count
$maxCols = 1
for ($i = 0; $i -lt $rCount; $i++) {
  $row = @($P.values[$i])
  if ($row.Count -gt $maxCols) { $maxCols = $row.Count }
  for ($j = 0; $j -lt $row.Count; $j++) {
    $val = $row[$j]
    $cell = $sh.Cells.Item($r0 + $i, $c0 + $j)
    if ($null -eq $val) { $cell.Value2 = "" }
    elseif ($val -is [string] -and $val.StartsWith("=")) { $cell.Formula = $val }
    else { $cell.Value2 = $val }
  }
}
$end = $sh.Cells.Item($r0 + $rCount - 1, $c0 + $maxCols - 1)
$writtenRange = $sh.Range($start, $end)
if ($P.autoFit) { [void]$writtenRange.EntireColumn.AutoFit() }
@{
  ok = $true
  sheet = $sh.Name
  range = $writtenRange.Address($false, $false)
  rowsWritten = $rCount
  colsWritten = $maxCols
} | ConvertTo-Json -Compress
`);
      return { action: `excelTool (${op})`, ...res };
    } catch (comErr) {
      // Keyboard fallback only when no Excel instance exists at all (e.g. Excel Online / WPS).
      // A real COM error (bad range, wrong sheet) is thrown, never typed into another window.
      if (!isNoExcelError(comErr)) throw comErr;
      const focused = await focusExcelWindow();
      if (!focused) throw comErr;
      await sendShortcutSequence(["Ctrl+G", startCell, "Enter"], { delayMs: 120 });
      for (let r = 0; r < values.length; r++) {
        const row = Array.isArray(values[r]) ? values[r] : [values[r]];
        for (let c = 0; c < row.length; c++) {
          await typeText({ text: String(row[c] ?? ""), intervalMs: 10 });
          await pressKeys({ keys: c < row.length - 1 ? "Tab" : "Enter" });
          await sleep(50);
        }
        if (r < values.length - 1 && row.length > 1) {
          await pressKeys({ keys: "Home" });
          await sleep(40);
        }
      }
      return { action: `excelTool (${op} keyboard-fallback)`, ok: true, startCell, rowsWritten: values.length };
    }
  }

  if (op === "apply_formula") {
    const targetRange = String(p.range || p.cell || "").trim();
    const formula = String(p.formula || "").trim();
    if (!targetRange || !formula) throw new Error("range (or cell) and formula are required.");
    const normalizedFormula = formula.startsWith("=") ? formula : `=${formula}`;
    const res = await runExcelComPs({ targetRange, formula: normalizedFormula, sheetName: p.sheetName || "" }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = $sh.Range($P.targetRange)
$rng.Formula = $P.formula
@{
  ok = $true
  sheet = $sh.Name
  range = $rng.Address($false, $false)
  formula = $P.formula
} | ConvertTo-Json -Compress
`);
    return { action: "excelTool (apply_formula)", ...res };
  }

  if (op === "format_range") {
    const targetRange = String(p.range || "").trim();
    if (!targetRange) throw new Error("range (e.g. 'A1:F1') is required for format_range.");
    const res = await runExcelComPs({ ...p, range: targetRange }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = $sh.Range($P.range)
if ($null -ne $P.bold) { $rng.Font.Bold = [bool]$P.bold }
if ($null -ne $P.italic) { $rng.Font.Italic = [bool]$P.italic }
if ($null -ne $P.underline) { $rng.Font.Underline = if ([bool]$P.underline) { 2 } else { -4142 } }
if ($P.fontSize) { $rng.Font.Size = [double]$P.fontSize }
if ($P.fontName) { $rng.Font.Name = [string]$P.fontName }
$fc = Parse-HexBgr $P.fontColor
if ($null -ne $fc) { $rng.Font.Color = $fc }
$bc = Parse-HexBgr $P.bgColor
if ($null -ne $bc) { $rng.Interior.Color = $bc }
if ($P.numberFormat) { $rng.NumberFormat = [string]$P.numberFormat }
if ($P.align) {
  $a = [string]$P.align.ToLower()
  $rng.HorizontalAlignment = if ($a -eq 'center') { -4108 } elseif ($a -eq 'right') { -4152 } else { -4131 }
}
if ($P.vAlign) {
  $va = [string]$P.vAlign.ToLower()
  $rng.VerticalAlignment = if ($va -eq 'top') { -4160 } elseif ($va -eq 'bottom') { -4107 } else { -4108 }
}
if ($null -ne $P.wrapText) { $rng.WrapText = [bool]$P.wrapText }
if ($P.merge -eq $true) { $rng.Merge() }
if ($P.borders) {
  $bMode = [string]$P.borders.ToLower()
  if ($bMode -eq 'none') {
    $rng.Borders.LineStyle = -4142
  } else {
    $weight = if ($bMode -eq 'medium') { -4138 } else { 2 }
    if ($bMode -eq 'outline') {
      [void]$rng.BorderAround(1, $weight)
    } else {
      $rng.Borders.LineStyle = 1
      $rng.Borders.Weight = $weight
    }
  }
}
if ($P.columnWidth) { $rng.ColumnWidth = [double]$P.columnWidth }
if ($P.rowHeight) { $rng.RowHeight = [double]$P.rowHeight }
if ($P.autoFit -eq $true) { [void]$rng.EntireColumn.AutoFit(); [void]$rng.EntireRow.AutoFit() }
@{
  ok = $true
  sheet = $sh.Name
  range = $rng.Address($false, $false)
} | ConvertTo-Json -Compress
`);
    return { action: "excelTool (format_range)", ...res };
  }

  if (op === "create_table") {
    const targetRange = String(p.range || "").trim();
    const res = await runExcelComPs({
      range: targetRange,
      tableName: p.tableName || "",
      tableStyle: p.tableStyle || "TableStyleMedium2",
      sheetName: p.sheetName || "",
    }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = if ($P.range) { $sh.Range($P.range) } else { $sh.UsedRange }
$tbl = $sh.ListObjects.Add(1, $rng, $null, 1)
if ($P.tableName) { try { $tbl.Name = $P.tableName } catch {} }
if ($P.tableStyle) { try { $tbl.TableStyle = $P.tableStyle } catch {} }
[void]$rng.EntireColumn.AutoFit()
@{
  ok = $true
  sheet = $sh.Name
  tableName = $tbl.Name
  range = $tbl.Range.Address($false, $false)
  style = $tbl.TableStyle.Name
} | ConvertTo-Json -Compress
`);
    return { action: "excelTool (create_table)", ...res };
  }

  if (op === "sort_filter") {
    const res = await runExcelComPs({
      range: p.range || "",
      sortColumn: Number(p.sortColumn) || 0,
      sortOrder: String(p.sortOrder || "asc").toLowerCase(),
      filterColumn: Number(p.filterColumn) || 0,
      filterCriteria: p.filterCriteria || "",
      clearFilter: Boolean(p.clearFilter),
      sheetName: p.sheetName || "",
    }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = if ($P.range) { $sh.Range($P.range) } else { $sh.UsedRange }
if ($P.clearFilter) {
  if ($sh.AutoFilterMode) { $sh.AutoFilterMode = $false }
}
if ($P.filterColumn -gt 0 -and $P.filterCriteria) {
  [void]$rng.AutoFilter($P.filterColumn, $P.filterCriteria)
}
if ($P.sortColumn -gt 0) {
  $order = if ($P.sortOrder -eq 'desc') { 2 } else { 1 }
  $keyCell = $rng.Item(1, $P.sortColumn)
  [void]$rng.Sort($keyCell, $order, $null, $null, 1, $null, 1, 1)
}
@{
  ok = $true
  sheet = $sh.Name
  range = $rng.Address($false, $false)
} | ConvertTo-Json -Compress
`);
    return { action: "excelTool (sort_filter)", ...res };
  }

  if (op === "conditional_format") {
    const targetRange = String(p.range || "").trim();
    if (!targetRange) throw new Error("range is required for conditional_format.");
    const res = await runExcelComPs({
      range: targetRange,
      ruleType: String(p.ruleType || "data_bars").toLowerCase(),
      value1: p.value1 ?? "",
      value2: p.value2 ?? "",
      bgColor: p.bgColor || "#FEE2E2",
      fontColor: p.fontColor || "#991B1B",
      sheetName: p.sheetName || "",
    }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = $sh.Range($P.range)
$rt = $P.ruleType
if ($rt -eq 'data_bars') {
  [void]$rng.FormatConditions.AddDatabar()
} elseif ($rt -eq 'color_scale') {
  [void]$rng.FormatConditions.AddColorScale(3)
} elseif ($rt -eq 'duplicates') {
  $fc = $rng.FormatConditions.AddUniqueValues()
  $fc.DupeUnique = 1
  $bg = Parse-HexBgr $P.bgColor; if ($null -ne $bg) { $fc.Interior.Color = $bg }
  $fg = Parse-HexBgr $P.fontColor; if ($null -ne $fg) { $fc.Font.Color = $fg }
} elseif ($rt -eq 'text_contains') {
  $tl = $rng.Item(1,1).Address($false,$false)
  $needle = ([string]$P.value1).Replace('"','""')
  $fc = $rng.FormatConditions.Add(2, $null, "=ISNUMBER(SEARCH(""$needle"",$tl))")
  $bg = Parse-HexBgr $P.bgColor; if ($null -ne $bg) { $fc.Interior.Color = $bg }
  $fg = Parse-HexBgr $P.fontColor; if ($null -ne $fg) { $fc.Font.Color = $fg }
} else {
  $opCode = if ($rt -eq 'less_than') { 6 } elseif ($rt -eq 'equal') { 3 } elseif ($rt -eq 'between') { 1 } else { 5 }
  $fc = if ($opCode -eq 1) { $rng.FormatConditions.Add(1, $opCode, [string]$P.value1, [string]$P.value2) } else { $rng.FormatConditions.Add(1, $opCode, [string]$P.value1) }
  $bg = Parse-HexBgr $P.bgColor; if ($null -ne $bg) { $fc.Interior.Color = $bg }
  $fg = Parse-HexBgr $P.fontColor; if ($null -ne $fg) { $fc.Font.Color = $fg }
}
@{
  ok = $true
  sheet = $sh.Name
  range = $rng.Address($false, $false)
  ruleType = $rt
} | ConvertTo-Json -Compress
`);
    return { action: "excelTool (conditional_format)", ...res };
  }

  if (op === "data_validation") {
    const targetRange = String(p.range || "").trim();
    const items = Array.isArray(p.items) ? p.items.map(String) : String(p.items || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!targetRange || !items.length) throw new Error("range and items (list of dropdown values) are required.");
    // Excel's list validation uses commas as separators, so an item containing a comma would split wrongly.
    const badItem = items.find((it) => it.includes(","));
    if (badItem) throw new Error(`Dropdown item "${badItem}" contains a comma, which Excel cannot store in a list. Remove the comma.`);
    const res = await runExcelComPs({ range: targetRange, formula1: items.join(","), sheetName: p.sheetName || "" }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = $sh.Range($P.range)
$rng.Validation.Delete()
$rng.Validation.Add(3, 1, 1, $P.formula1)
$rng.Validation.InCellDropdown = $true
@{
  ok = $true
  sheet = $sh.Name
  range = $rng.Address($false, $false)
  items = $P.formula1
} | ConvertTo-Json -Compress
`);
    return { action: "excelTool (data_validation)", ...res };
  }

  if (op === "insert_chart") {
    const dataRange = String(p.dataRange || p.range || "").trim();
    const chartType = String(p.chartType || "column").toLowerCase().trim();
    const typeMap = {
      column: 51,   // xlColumnClustered
      bar: 57,      // xlBarClustered
      line: 4,      // xlLine
      pie: 5,       // xlPie
      area: 1,      // xlArea
      scatter: -4169, // xlXYScatter
    };
    const xlType = typeMap[chartType] ?? 51;
    const res = await runExcelComPs({
      dataRange,
      xlType,
      title: String(p.title || ""),
      left: Number(p.left) || 380,
      top: Number(p.top) || 20,
      width: Number(p.width) || 460,
      height: Number(p.height) || 290,
      sheetName: p.sheetName || "",
    }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = if ($P.dataRange) { $sh.Range($P.dataRange) } else { $sh.UsedRange }
$co = $sh.ChartObjects().Add($P.left, $P.top, $P.width, $P.height)
$ch = $co.Chart
$ch.ChartType = [int]$P.xlType
$ch.SetSourceData($rng)
if ($P.title) {
  $ch.HasTitle = $true
  $ch.ChartTitle.Text = $P.title
}
@{
  ok = $true
  sheet = $sh.Name
  chartName = $co.Name
  dataRange = $rng.Address($false, $false)
  title = $P.title
} | ConvertTo-Json -Compress
`);
    return { action: "excelTool (insert_chart)", ...res };
  }

  if (op === "list_headers") {
    const res = await runExcelComPs({ sourceRange: p.range || p.sourceRange || "", sheetName: p.sheetName || "" }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = if ($P.sourceRange) { $sh.Range($P.sourceRange).CurrentRegion } else { $sh.UsedRange.CurrentRegion }
$hdr = @()
for ($c = 1; $c -le $rng.Columns.Count; $c++) { $hdr += [string]$rng.Item(1, $c).Text }
@{
  ok = $true
  sheet = $sh.Name
  range = $rng.Address($false, $false)
  rows = [int]($rng.Rows.Count - 1)
  headers = $hdr
} | ConvertTo-Json -Compress
`);
    return { action: "excelTool (list_headers)", ...res };
  }

  if (op === "create_pivot") {
    // 1. Read the real headers of the source block, so every field name is checked before Excel is touched.
    const info = await runExcelComPs({ sourceRange: p.sourceRange || p.range || "", sheetName: p.sheetName || "" }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = if ($P.sourceRange) { $sh.Range($P.sourceRange).CurrentRegion } else { $sh.UsedRange.CurrentRegion }
$hdr = @()
for ($c = 1; $c -le $rng.Columns.Count; $c++) { $hdr += [string]$rng.Item(1, $c).Text }
@{ ok = $true; sheet = $sh.Name; range = $rng.Address($false, $false); headers = $hdr; rows = [int]($rng.Rows.Count - 1) } | ConvertTo-Json -Compress
`);
    const headers = (info.headers || []).map((h) => String(h));
    if (!headers.length || headers.every((h) => !h.trim())) {
      throw new Error("Pivot source has no headers in row 1. Add column titles first, then retry.");
    }
    if ((info.rows || 0) < 1) throw new Error("Pivot source has a header but no data rows.");

    // 2. Map every requested field to a real header (case and spacing do not matter).
    const rowFields = (Array.isArray(p.rowFields) ? p.rowFields : []).map((f) => resolveField(f, headers, "row"));
    const columnFields = (Array.isArray(p.columnFields) ? p.columnFields : []).map((f) => resolveField(f, headers, "column"));
    const valueFields = (Array.isArray(p.valueFields) ? p.valueFields : []).map((vf) => {
      const name = resolveField(vf, headers, "value");
      const func = typeof vf === "object" && vf?.func ? String(vf.func).toLowerCase() : "sum";
      return { field: name, func };
    });
    if (!rowFields.length && !valueFields.length) {
      throw new Error("Pivot needs at least one row field or one value field.");
    }

    const aggCode = (f) => ({ sum: -4157, count: -4112, average: -4106, max: -4136, min: -4139 }[f] ?? -4157);
    const aggWord = (f) => ({ sum: "Sum of", count: "Count of", average: "Average of", max: "Max of", min: "Min of" }[f] ?? "Sum of");

    const res = await runExcelComPs({
      sourceRange: info.range,
      sheetName: info.sheet,
      destSheet: p.destSheet || "PivotSummary",
      destCell: p.destCell || "A3",
      rowFields,
      columnFields,
      valueFields: valueFields.map((v) => ({ field: v.field, agg: aggCode(v.func), label: aggWord(v.func) })),
    }, `
$xl = Get-ActiveExcel $false
$wb = $xl.ActiveWorkbook
$srcSheet = Resolve-Sheet $xl $P.sheetName
$srcRng = $srcSheet.Range($P.sourceRange)
$destSh = $null
foreach ($s in $wb.Worksheets) { if ($s.Name -eq $P.destSheet) { $destSh = $s; break } }
if (-not $destSh) { $destSh = $wb.Worksheets.Add(); $destSh.Name = $P.destSheet }
$destSh.Activate()
$cache = $wb.PivotCaches().Create(1, $srcRng, 6)
$name = "DelshivPivot_" + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$pt = $cache.CreatePivotTable($destSh.Range($P.destCell), $name, $true, 6)
foreach ($rf in $P.rowFields) { $pt.PivotFields([string]$rf).Orientation = 1 }
foreach ($cf in $P.columnFields) { $pt.PivotFields([string]$cf).Orientation = 2 }
foreach ($vf in $P.valueFields) {
  $df = $pt.AddDataField($pt.PivotFields([string]$vf.field), "$($vf.label) $($vf.field)", [int]$vf.agg)
}
$pt.RefreshTable() | Out-Null
[void]$destSh.Columns.AutoFit()
@{
  ok = $true
  pivotName = $pt.Name
  destSheet = $destSh.Name
  sourceRange = $srcRng.Address($false, $false)
  rowFields = $P.rowFields
  columnFields = $P.columnFields
  valueFields = @($P.valueFields | ForEach-Object { "$($_.label) $($_.field)" })
} | ConvertTo-Json -Compress -Depth 4
`);
    return { action: "excelTool (create_pivot)", ...res };
  }

  if (op === "run_steps") {
    // Run an ordered chain of excelTool operations in one command. Stops at the first failure by default,
    // and reports exactly which step succeeded or failed.
    let steps = p.steps;
    if (typeof steps === "string") {
      try { steps = JSON.parse(steps); } catch { throw new Error("run_steps: 'steps' must be a JSON array of operations."); }
    }
    if (!Array.isArray(steps) || !steps.length) throw new Error("run_steps needs a non-empty 'steps' array.");
    if (steps.length > 40) throw new Error("run_steps allows at most 40 steps per call.");
    const stopOnError = p.stopOnError !== false;
    const results = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i] && typeof steps[i] === "object" ? steps[i] : {};
      const stepOp = String(s.operation || s.op || "").toLowerCase().trim();
      if (stepOp === "run_steps") {
        results.push({ step: i + 1, operation: stepOp, ok: false, error: "Nested run_steps is not allowed." });
        if (stopOnError) break;
        continue;
      }
      try {
        const r = await excelTool({ ...s, resolvePath: p.resolvePath });
        const ok = r?.ok !== false;
        results.push({ step: i + 1, operation: stepOp, ok, result: r });
        if (!ok && stopOnError) break;
      } catch (err) {
        results.push({ step: i + 1, operation: stepOp, ok: false, error: err?.message || String(err) });
        if (stopOnError) break;
      }
    }
    const done = results.filter((r) => r.ok).length;
    return {
      ok: done === steps.length,
      action: "excelTool (run_steps)",
      completed: done,
      total: steps.length,
      stoppedAt: results.find((r) => !r.ok)?.step ?? null,
      results,
    };
  }

  if (op === "manage_sheet") {
    const sub = String(p.subOperation || p.action || "list").toLowerCase().trim();
    const res = await runExcelComPs({
      sub,
      sheetName: p.sheetName || "",
      newName: p.newName || "",
      freezeCell: p.freezeCell || "",
    }, `
$xl = Get-ActiveExcel $false
$wb = $xl.ActiveWorkbook
if ($P.sub -eq 'add') {
  $s = $wb.Worksheets.Add()
  if ($P.newName) { $s.Name = $P.newName }
  $s.Activate()
} elseif ($P.sub -eq 'rename') {
  $s = Resolve-Sheet $xl $P.sheetName
  if (-not $P.newName) { throw "newName is required for rename." }
  $s.Name = $P.newName
} elseif ($P.sub -eq 'switch') {
  $s = Resolve-Sheet $xl $P.sheetName
  $s.Activate()
} elseif ($P.sub -eq 'delete') {
  $s = Resolve-Sheet $xl $P.sheetName
  $xl.DisplayAlerts = $false
  try { $s.Delete() } finally { $xl.DisplayAlerts = $true }
} elseif ($P.sub -eq 'freeze_panes') {
  $s = Resolve-Sheet $xl $P.sheetName
  $s.Activate()
  $xl.ActiveWindow.FreezePanes = $false
  $cell = if ($P.freezeCell) { $P.freezeCell } else { "A2" }
  $s.Range($cell).Select() | Out-Null
  $xl.ActiveWindow.FreezePanes = $true
}
$names = @($wb.Worksheets | ForEach-Object { $_.Name })
@{
  ok = $true
  activeSheet = $xl.ActiveSheet.Name
  sheets = $names
} | ConvertTo-Json -Compress
`);
    return { action: `excelTool (manage_sheet:${sub})`, ...res };
  }

  if (op === "find_replace") {
    const findText = String(p.find || p.query || "");
    const replaceText = String(p.replace ?? "");
    if (!findText) throw new Error("find text is required for find_replace.");
    const res = await runExcelComPs({
      findText,
      replaceText,
      range: p.range || "",
      sheetName: p.sheetName || "",
    }, `
$xl = Get-ActiveExcel $false
$sh = Resolve-Sheet $xl $P.sheetName
$rng = if ($P.range) { $sh.Range($P.range) } else { $sh.UsedRange }
$ok = $rng.Replace($P.findText, $P.replaceText, 2)
@{
  ok = $true
  sheet = $sh.Name
  replaced = [bool]$ok
} | ConvertTo-Json -Compress
`);
    return { action: "excelTool (find_replace)", ...res };
  }

  if (op === "build_sheet") {
    const headers = Array.isArray(p.headers) ? p.headers : [];
    const rows = Array.isArray(p.rows) ? p.rows : [];
    const startCell = String(p.startCell || "A1").trim();
    const savePath = assertSafeFilePath(p.savePath || "", p.resolvePath);
    if (!headers.length && !rows.length) {
      throw new Error("headers and/or rows are required for build_sheet.");
    }
    const allRows = headers.length ? [headers, ...rows] : rows;
    const res = await runExcelComPs({
      sheetName: p.sheetName || "",
      newSheetName: p.newSheetName || "",
      startCell,
      allRows,
      hasHeaders: headers.length > 0,
      headerBg: p.headerBg || "#0F172A",
      headerColor: p.headerColor || "#38BDF8",
      columnFormats: (() => {
        if (!p.columnFormats) return {};
        if (typeof p.columnFormats === "string") {
          try {
            const parsed = JSON.parse(p.columnFormats);
            return parsed && typeof parsed === "object" ? parsed : {};
          } catch {
            return {};
          }
        }
        return typeof p.columnFormats === "object" ? p.columnFormats : {};
      })(),
      totalsRow: Array.isArray(p.totalsRow) ? p.totalsRow : null,
      createTable: p.createTable !== false,
      tableStyle: p.tableStyle || "TableStyleMedium2",
      freezeHeader: p.freezeHeader !== false,
      autoFit: p.autoFit !== false,
      chart: p.chart && typeof p.chart === "object" ? p.chart : null,
      savePath,
    }, `
$xl = Get-ActiveExcel $true
$sh = Resolve-Sheet $xl $P.sheetName
$sh.Activate()
if ($P.newSheetName) { try { $sh.Name = $P.newSheetName } catch {} }
$start = $sh.Range($P.startCell)
$r0 = $start.Row
$c0 = $start.Column
$rCount = $P.allRows.Count
$maxCols = 1
for ($i = 0; $i -lt $rCount; $i++) {
  $row = @($P.allRows[$i])
  if ($row.Count -gt $maxCols) { $maxCols = $row.Count }
  for ($j = 0; $j -lt $row.Count; $j++) {
    $val = $row[$j]
    $cell = $sh.Cells.Item($r0 + $i, $c0 + $j)
    if ($null -eq $val) { $cell.Value2 = "" }
    elseif ($val -is [string] -and $val.StartsWith("=")) { $cell.Formula = $val }
    else { $cell.Value2 = $val }
  }
}
$end = $sh.Cells.Item($r0 + $rCount - 1, $c0 + $maxCols - 1)
$dataRng = $sh.Range($start, $end)

if ($P.hasHeaders) {
  $hdrRng = $sh.Range($start, $sh.Cells.Item($r0, $c0 + $maxCols - 1))
  $hdrRng.Font.Bold = $true
  $hBg = Parse-HexBgr $P.headerBg; if ($null -ne $hBg) { $hdrRng.Interior.Color = $hBg }
  $hFg = Parse-HexBgr $P.headerColor; if ($null -ne $hFg) { $hdrRng.Font.Color = $hFg }
  $hdrRng.HorizontalAlignment = -4108
}

if ($P.createTable -and $P.hasHeaders -and $rCount -ge 2) {
  # Excel refuses a table that overlaps an existing one; skip the table instead of failing the whole build.
  $overlap = $false
  foreach ($lo in $sh.ListObjects) {
    if ($null -ne $xl.Intersect($lo.Range, $dataRng)) { $overlap = $true; break }
  }
  if (-not $overlap) {
    $tbl = $sh.ListObjects.Add(1, $dataRng, $null, 1)
    try { $tbl.TableStyle = $P.tableStyle } catch {}
  }
}

if ($P.columnFormats) {
  foreach ($prop in $P.columnFormats.PSObject.Properties) {
    $colIdx = [int]$prop.Name
    if ($colIdx -ge 1 -and $colIdx -le $maxCols) {
      $colRng = $sh.Range($sh.Cells.Item($r0 + 1, $c0 + $colIdx - 1), $sh.Cells.Item($r0 + $rCount - 1, $c0 + $colIdx - 1))
      $colRng.NumberFormat = [string]$prop.Value
    }
  }
}

if ($P.totalsRow -and $P.totalsRow.Count -gt 0) {
  $totRowIdx = $r0 + $rCount
  for ($j = 0; $j -lt $P.totalsRow.Count; $j++) {
    $val = $P.totalsRow[$j]
    $cell = $sh.Cells.Item($totRowIdx, $c0 + $j)
    if ($val -is [string] -and $val.StartsWith("=")) { $cell.Formula = $val }
    elseif ($null -ne $val) { $cell.Value2 = $val }
  }
  $totRng = $sh.Range($sh.Cells.Item($totRowIdx, $c0), $sh.Cells.Item($totRowIdx, $c0 + $maxCols - 1))
  $totRng.Font.Bold = $true
  $totRng.Borders.Item(8).LineStyle = 1
  $totRng.Borders.Item(9).LineStyle = -4119
}

if ($P.freezeHeader -and $P.hasHeaders) {
  $xl.ActiveWindow.FreezePanes = $false
  $sh.Cells.Item($r0 + 1, $c0).Select() | Out-Null
  $xl.ActiveWindow.FreezePanes = $true
}

if ($P.autoFit) { [void]$dataRng.EntireColumn.AutoFit() }

if ($P.chart) {
  $cMap = @{ column = 51; bar = 57; line = 4; pie = 5; area = 1 }
  $ct = [string]$P.chart.type
  $xlT = if ($cMap.ContainsKey($ct)) { $cMap[$ct] } else { 51 }
  $cRng = if ($P.chart.dataRange) { $sh.Range($P.chart.dataRange) } else { $dataRng }
  $co = $sh.ChartObjects().Add(420, 20, 460, 290)
  $co.Chart.ChartType = $xlT
  $co.Chart.SetSourceData($cRng)
  if ($P.chart.title) { $co.Chart.HasTitle = $true; $co.Chart.ChartTitle.Text = [string]$P.chart.title }
}

if ($P.savePath) {
  $dir = Split-Path -Parent $P.savePath
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $xl.DisplayAlerts = $false
  try { $xl.ActiveWorkbook.SaveAs($P.savePath) } finally { $xl.DisplayAlerts = $true }
}

@{
  ok = $true
  workbook = $xl.ActiveWorkbook.Name
  sheet = $sh.Name
  range = $dataRng.Address($false, $false)
  rows = $rCount
  cols = $maxCols
} | ConvertTo-Json -Compress
`, { timeout: 45000 });
    return { action: "excelTool (build_sheet)", ...res };
  }

  if (op === "save" || op === "export_pdf") {
    const filePath = assertSafeFilePath(p.filePath || p.path || "", p.resolvePath);
    const res = await runExcelComPs({ op, filePath }, `
$xl = Get-ActiveExcel $false
$wb = $xl.ActiveWorkbook
# Stop Excel from opening a dialog (overwrite prompt / Save As) that would hang until timeout.
$xl.DisplayAlerts = $false
if ($P.op -eq 'save' -and -not $P.filePath -and [string]::IsNullOrEmpty($wb.Path)) {
  $xl.DisplayAlerts = $true
  throw "This workbook has never been saved. Give a filePath (e.g. C:\\Users\\...\\Desktop\\file.xlsx) to save it."
}
if ($P.op -eq 'export_pdf') {
  if (-not $P.filePath) { throw "filePath (.pdf) is required for export_pdf." }
  $dir = Split-Path -Parent $P.filePath
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $wb.ExportAsFixedFormat(0, $P.filePath)
  @{ ok = $true; pdf = $P.filePath } | ConvertTo-Json -Compress
} else {
  if ($P.filePath) {
    $dir = Split-Path -Parent $P.filePath
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $wb.SaveAs($P.filePath)
  } else {
    $wb.Save()
  }
  @{ ok = $true; workbook = $wb.Name; fullName = $wb.FullName } | ConvertTo-Json -Compress
}
$xl.DisplayAlerts = $true
`);
    return { action: `excelTool (${op})`, ...res };
  }

  throw new Error(`Unhandled excelTool operation: ${op}`);
}
