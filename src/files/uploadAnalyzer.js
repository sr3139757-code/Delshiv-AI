// Secure File Upload Validation, Sandbox Storage, Multi-Format Parsing & RAG Chunking for Delshiv AI.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { tokenize } from "../../code-search.js";
import { redact } from "../../report-generator.js";
import { runPowerShell } from "../../shared-utils.js";
import { extractTextFromImage } from "../../windows-ocr.js";

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per file
const MAX_INLINE_GEMINI_BYTES = 12 * 1024 * 1024; // 12 MB inlineData cap
const MAX_STORED_UPLOADS = 40;

const ALLOWED_EXT_MIME = new Map([
  [".pdf", new Set(["application/pdf", "application/x-pdf"])],
  [".txt", new Set(["text/plain", ""])],
  [".log", new Set(["text/plain", ""])],
  [".md", new Set(["text/markdown", "text/plain", "text/x-markdown", ""])],
  [".markdown", new Set(["text/markdown", "text/plain", "text/x-markdown", ""])],
  [".csv", new Set(["text/csv", "application/csv", "application/vnd.ms-excel", "text/plain", ""])],
  [".tsv", new Set(["text/tab-separated-values", "text/plain", ""])],
  [".json", new Set(["application/json", "text/json", "text/plain", ""])],
  [".py", new Set(["text/x-python", "application/x-python-code", "text/plain", ""])],
  [".js", new Set(["text/javascript", "application/javascript", "application/x-javascript", "text/plain", ""])],
  [".mjs", new Set(["text/javascript", "application/javascript", "text/plain", ""])],
  [".cjs", new Set(["text/javascript", "application/javascript", "text/plain", ""])],
  [".ts", new Set(["application/typescript", "text/typescript", "text/plain", ""])],
  [".tsx", new Set(["text/tsx", "text/typescript", "text/plain", ""])],
  [".jsx", new Set(["text/jsx", "text/javascript", "text/plain", ""])],
  [".html", new Set(["text/html", "text/plain", ""])],
  [".css", new Set(["text/css", "text/plain", ""])],
  [".xml", new Set(["application/xml", "text/xml", "text/plain", ""])],
  [".yml", new Set(["text/yaml", "application/x-yaml", "text/plain", ""])],
  [".yaml", new Set(["text/yaml", "application/x-yaml", "text/plain", ""])],
  [".docx", new Set(["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/zip", ""])],
  [".xlsx", new Set(["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/zip", ""])],
  [".png", new Set(["image/png"])],
  [".jpg", new Set(["image/jpeg"])],
  [".jpeg", new Set(["image/jpeg"])],
  [".webp", new Set(["image/webp"])],
  [".gif", new Set(["image/gif"])],
]);

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const CODE_EXTS = new Set([".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".html", ".css", ".json", ".xml", ".yml", ".yaml"]);

const EXT_FALLBACK_MIME = {
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".json": "application/json",
  ".py": "text/x-python",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".jsx": "text/javascript",
  ".html": "text/html",
  ".css": "text/css",
  ".xml": "application/xml",
  ".yml": "text/yaml",
  ".yaml": "text/yaml",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

function hasExecutableSignature(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0x4d && buf[1] === 0x5a) return "Windows PE/EXE executable header (MZ)";
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return "ELF executable binary header";
  if ((buf[0] === 0xfe && buf[1] === 0xed && buf[2] === 0xfa && (buf[3] === 0xce || buf[3] === 0xcf)) ||
      (buf[0] === 0xcf && buf[1] === 0xfa && buf[2] === 0xed && buf[3] === 0xfe)) {
    return "Mach-O executable binary header";
  }
  if (buf[0] === 0xca && buf[1] === 0xfe && buf[2] === 0xba && buf[3] === 0xbe) return "Java class / Mach-O fat binary header";
  return null;
}

export function runSecurityScan(buf, ext, declaredMime = "") {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { safe: false, reason: "Uploaded file is empty (0 bytes)." };
  }
  if (buf.length > MAX_UPLOAD_BYTES) {
    return { safe: false, reason: `File exceeds maximum size limit of ${Math.round(MAX_UPLOAD_BYTES / 1048576)} MB.` };
  }

  const lowerExt = String(ext || "").toLowerCase();
  const allowedMimes = ALLOWED_EXT_MIME.get(lowerExt);
  if (!allowedMimes) {
    return { safe: false, reason: `File type "${lowerExt || "unknown"}" is not in the security allowlist.` };
  }

  const cleanMime = String(declaredMime || "").split(";")[0].trim().toLowerCase();
  if (cleanMime && cleanMime !== "application/octet-stream" && !allowedMimes.has(cleanMime)) {
    return { safe: false, reason: `MIME type "${cleanMime}" does not match allowed types for ${lowerExt}.` };
  }

  const execSig = hasExecutableSignature(buf);
  if (execSig) {
    return { safe: false, reason: `Security check blocked suspicious binary: ${execSig}.` };
  }

  // Magic-byte checks for binary formats
  if (lowerExt === ".pdf") {
    const head = buf.subarray(0, 1024).toString("latin1");
    if (!head.includes("%PDF-")) {
      return { safe: false, reason: "Invalid PDF signature (%PDF- header missing)." };
    }
  } else if (lowerExt === ".png") {
    if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
      return { safe: false, reason: "Invalid PNG magic bytes." };
    }
  } else if (lowerExt === ".jpg" || lowerExt === ".jpeg") {
    if (buf.length < 3 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
      return { safe: false, reason: "Invalid JPEG magic bytes." };
    }
  } else if (lowerExt === ".gif") {
    const head = buf.subarray(0, 6).toString("ascii");
    if (head !== "GIF87a" && head !== "GIF89a") {
      return { safe: false, reason: "Invalid GIF magic bytes." };
    }
  } else if (lowerExt === ".webp") {
    if (buf.length < 12 || buf.subarray(0, 4).toString("ascii") !== "RIFF" || buf.subarray(8, 12).toString("ascii") !== "WEBP") {
      return { safe: false, reason: "Invalid WebP magic bytes." };
    }
  } else if (lowerExt === ".docx" || lowerExt === ".xlsx") {
    if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      return { safe: false, reason: `Invalid Office archive signature for ${lowerExt}.` };
    }
  } else {
    // Plain text / code / markdown / csv must not contain NUL bytes
    const sample = buf.subarray(0, Math.min(buf.length, 65536));
    if (sample.includes(0x00)) {
      return { safe: false, reason: `Detected binary NUL bytes inside text file (${lowerExt}).` };
    }
  }

  return { safe: true, mimeType: cleanMime && cleanMime !== "application/octet-stream" ? cleanMime : (EXT_FALLBACK_MIME[lowerExt] || "application/octet-stream") };
}

export function parseCsvToStructured(text, delimiter = ",", maxRows = 250) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const s = String(text || "");

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" && s[i + 1] === "\n") {
      row.push(field.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
    if (rows.length > maxRows + 5) break;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== "")) rows.push(row);
  }

  if (!rows.length) {
    return { headers: [], totalRows: 0, records: [], numericStats: {} };
  }

  const headers = rows[0].map((h, i) => h || `col_${i + 1}`);
  const dataRows = rows.slice(1);
  const records = dataRows.slice(0, maxRows).map((r) => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = r[i] ?? "";
    }
    return obj;
  });

  const numericStats = {};
  for (const h of headers) {
    const nums = [];
    for (const rec of records) {
      const val = String(rec[h] ?? "").replace(/,/g, "").trim();
      if (val !== "" && /^-?\d+(?:\.\d+)?$/.test(val)) {
        nums.push(Number(val));
      }
    }
    if (nums.length >= 2 && nums.length >= records.length * 0.5) {
      const sum = nums.reduce((a, b) => a + b, 0);
      numericStats[h] = {
        count: nums.length,
        min: Math.min(...nums),
        max: Math.max(...nums),
        avg: Math.round((sum / nums.length) * 100) / 100,
      };
    }
  }

  return { headers, totalRows: dataRows.length, records, numericStats };
}

function decodePdfLiteralString(raw) {
  return String(raw || "")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\([()\\])/g, "$1")
    .replace(/\\([0-7]{1,3})/g, (_m, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function extractPdfOperatorsText(chunkStr) {
  const parts = [];
  // (text) Tj
  for (const m of chunkStr.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g)) {
    const txt = decodePdfLiteralString(m[1]).trim();
    if (txt) parts.push(txt);
  }
  // [(text) -12 (more)] TJ
  for (const m of chunkStr.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
    const inner = [];
    for (const sm of m[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)) {
      inner.push(decodePdfLiteralString(sm[1]));
    }
    const joined = inner.join("").trim();
    if (joined) parts.push(joined);
  }
  return parts.join(" ");
}

export function extractPdfTextLocal(buf) {
  const latin = buf.toString("latin1");
  const pieces = [];

  // 1. Direct uncompressed operators
  const direct = extractPdfOperatorsText(latin);
  if (direct) pieces.push(direct);

  // 2. Inflate FlateDecode streams safely
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  let inflatedCount = 0;
  while ((match = streamRe.exec(latin)) !== null && inflatedCount < 150) {
    const rawStream = Buffer.from(match[1], "latin1");
    if (rawStream.length < 4 || rawStream.length > 4 * 1024 * 1024) continue;
    try {
      const dec = zlib.inflateSync(rawStream);
      inflatedCount++;
      const str = dec.toString("latin1");
      const txt = extractPdfOperatorsText(str);
      if (txt) pieces.push(txt);
    } catch { /* non-flate or image stream */ }
  }

  return pieces.join("\n").replace(/[ \t]{2,}/g, " ").trim();
}

function extractStructure(text, ext) {
  const lines = String(text || "").split(/\r?\n/);
  const lower = String(ext || "").toLowerCase();
  if (lower === ".md" || lower === ".markdown") {
    return lines
      .map((l, i) => {
        const m = l.match(/^(#{1,4})\s+(.+)/);
        return m ? { line: i + 1, level: m[1].length, label: m[2].trim() } : null;
      })
      .filter(Boolean)
      .slice(0, 60);
  }
  if (CODE_EXTS.has(lower)) {
    const declRe = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?|class|def|func)\s+([A-Za-z_$][\w$]*)|^(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|^\s*ipcMain\.handle\(\s*["']([^"']+)["']/;
    return lines
      .map((l, i) => {
        const m = l.match(declRe);
        const sym = m ? (m[1] || m[2] || m[3]) : null;
        return sym ? { line: i + 1, label: sym } : null;
      })
      .filter(Boolean)
      .slice(0, 80);
  }
  return [];
}

function chunkDocumentText(text, chunkLines = 30, overlap = 5) {
  const lines = String(text || "").split(/\r?\n/);
  const chunks = [];
  const step = Math.max(5, chunkLines - overlap);
  for (let i = 0; i < lines.length; i += step) {
    const slice = lines.slice(i, i + chunkLines).join("\n").trim();
    if (!slice) continue;
    const redacted = redact(slice);
    chunks.push({
      index: chunks.length,
      startLine: i + 1,
      endLine: Math.min(lines.length, i + chunkLines),
      text: redacted,
      tokens: new Set(tokenize(redacted)),
    });
    if (i + chunkLines >= lines.length) break;
  }
  return chunks;
}

async function extractDocxTextLocal(filePath) {
  const safePath = filePath.replace(/'/g, "''");
  const ps = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead('${safePath}')
try {
  $entry = $zip.GetEntry('word/document.xml')
  if (-not $entry) { throw 'Invalid DOCX: word/document.xml not found.' }
  $sr = New-Object System.IO.StreamReader($entry.Open(), [System.Text.Encoding]::UTF8)
  $xml = [xml]$sr.ReadToEnd()
  $sr.Dispose()
  $ns = New-Object System.Xml.XmlNamespaceManager($xml.NameTable)
  $ns.AddNamespace('w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
  $paras = $xml.SelectNodes('//w:p', $ns)
  $out = foreach ($p in $paras) {
    $texts = $p.SelectNodes('.//w:t', $ns) | ForEach-Object { $_.'#text' }
    ($texts -join '')
  }
  ($out | Where-Object { $_ -ne '' }) -join "\`n"
} finally {
  $zip.Dispose()
}`;
  return (await runPowerShell(ps, { timeout: 12000 })).trim();
}

async function extractXlsxTextLocal(filePath) {
  const safePath = filePath.replace(/'/g, "''");
  const ps = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead('${safePath}')
try {
  $shared = @()
  $ssEntry = $zip.GetEntry('xl/sharedStrings.xml')
  if ($ssEntry) {
    $sr = New-Object System.IO.StreamReader($ssEntry.Open(), [System.Text.Encoding]::UTF8)
    $sxml = [xml]$sr.ReadToEnd()
    $sr.Dispose()
    $shared = @($sxml.sst.si | ForEach-Object {
      if ($_.t) { if ($_.t -is [string]) { $_.t } else { $_.t.'#text' } }
      elseif ($_.r) { ($_.r | ForEach-Object { if ($_.t -is [string]) { $_.t } else { $_.t.'#text' } }) -join '' }
      else { '' }
    })
  }
  $sheets = $zip.Entries | Where-Object { $_.FullName -match '^xl/worksheets/sheet\\d+\\.xml$' } | Sort-Object { [int]([regex]::Match($_.Name, '\\d+').Value) }
  $lines = New-Object System.Collections.Generic.List[string]
  foreach ($sh in $sheets) {
    $lines.Add("=== $($sh.Name) ===")
    $sr = New-Object System.IO.StreamReader($sh.Open(), [System.Text.Encoding]::UTF8)
    $xml = [xml]$sr.ReadToEnd()
    $sr.Dispose()
    foreach ($row in $xml.worksheet.sheetData.row) {
      $cells = @()
      foreach ($c in $row.c) {
        $val = ''
        if ($c.t -eq 's' -and $null -ne $c.v) {
          $idx = [int]$c.v
          if ($idx -ge 0 -and $idx -lt $shared.Count) { $val = $shared[$idx] }
        } elseif ($null -ne $c.v) {
          $val = [string]$c.v
        } elseif ($c.is.t) {
          $val = [string]$c.is.t
        }
        $cells += $val
      }
      if (($cells -join '').Trim() -ne '') { $lines.Add(($cells -join ' | ')) }
    }
  }
  $lines -join "\`n"
} finally {
  $zip.Dispose()
}`;
  return (await runPowerShell(ps, { timeout: 15000 })).trim();
}

export function createUploadAnalyzer({ uploadsDir, onError = () => {} } = {}) {
  if (!uploadsDir) throw new Error("createUploadAnalyzer requires uploadsDir.");
  const sandboxRoot = path.resolve(uploadsDir);
  const store = new Map(); // uploadId -> record

  function ensureSandbox() {
    fs.mkdirSync(sandboxRoot, { recursive: true });
  }

  function sanitizeUploadTarget(ext) {
    ensureSandbox();
    const rand = crypto.randomBytes(8).toString("hex");
    const safeExt = String(ext || "").toLowerCase().replace(/[^a-z0-9.]/g, "");
    const fileName = `upl_${Date.now()}_${rand}${safeExt}`;
    const fullPath = path.resolve(sandboxRoot, fileName);
    const rel = path.relative(sandboxRoot, fullPath);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error("Path traversal blocked in upload sandbox.");
    }
    return { uploadId: `upl_${rand}`, storedName: fileName, sandboxPath: fullPath };
  }

  function trimOldRecords() {
    if (store.size <= MAX_STORED_UPLOADS) return;
    const oldestKey = store.keys().next().value;
    if (oldestKey) void removeUpload(oldestKey);
  }

  async function cleanupStaleFiles(maxAgeMs = 24 * 3600 * 1000) {
    try {
      if (!fs.existsSync(sandboxRoot)) return 0;
      const now = Date.now();
      let removed = 0;
      for (const name of await fs.promises.readdir(sandboxRoot)) {
        const full = path.join(sandboxRoot, name);
        try {
          const st = await fs.promises.stat(full);
          if (st.isFile() && now - st.mtimeMs > maxAgeMs) {
            await fs.promises.unlink(full);
            removed++;
          }
        } catch { /* ignore */ }
      }
      return removed;
    } catch {
      return 0;
    }
  }

  async function analyzeUpload({
    fileName = "",
    filePath = "",
    base64Data = "",
    mimeType = "",
  } = {}) {
    let rawName = String(fileName || "").trim();
    if (!rawName && filePath) rawName = path.basename(String(filePath));
    rawName = path.basename(rawName || "upload.txt");
    const ext = path.extname(rawName).toLowerCase();

    let buf;
    try {
      if (base64Data) {
        const stripped = String(base64Data).replace(/^data:[^;]+;base64,/, "");
        buf = Buffer.from(stripped, "base64");
      } else if (filePath) {
        const absSrc = path.resolve(String(filePath));
        const st = await fs.promises.stat(absSrc);
        if (!st.isFile()) throw new Error("Selected upload target is not a file.");
        if (st.size > MAX_UPLOAD_BYTES) {
          throw new Error(`File exceeds maximum size limit of ${Math.round(MAX_UPLOAD_BYTES / 1048576)} MB.`);
        }
        buf = await fs.promises.readFile(absSrc);
      } else {
        throw new Error("Upload requires either filePath or file data.");
      }
    } catch (err) {
      return { ok: false, fileName: rawName, error: err?.message || String(err) };
    }

    const scan = runSecurityScan(buf, ext, mimeType);
    if (!scan.safe) {
      return { ok: false, fileName: rawName, blocked: true, error: scan.reason };
    }

    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const { uploadId, storedName, sandboxPath } = sanitizeUploadTarget(ext);
    await fs.promises.writeFile(sandboxPath, buf, { mode: 0o600 });

    let kind = "text";
    let extractedText = "";
    let structuredData = null;
    let hierarchy = [];
    let ocrText = "";
    let inlinePart = null;
    let previewDataUrl = "";
    let parserNote = "";

    try {
      if (IMAGE_EXTS.has(ext)) {
        kind = "image";
        if (buf.length <= MAX_INLINE_GEMINI_BYTES) {
          const b64 = buf.toString("base64");
          inlinePart = { inlineData: { mimeType: scan.mimeType, data: b64 } };
          if (buf.length <= 2 * 1024 * 1024) {
            previewDataUrl = `data:${scan.mimeType};base64,${b64}`;
          }
        }
        try {
          const ocr = await extractTextFromImage({ filePath: sandboxPath });
          if (ocr?.ok && ocr.text) {
            ocrText = redact(ocr.text.trim());
            extractedText = ocrText;
          }
        } catch (ocrErr) {
          onError("uploadAnalyzer:ocr", ocrErr);
          parserNote = "OCR unavailable; multimodal vision active.";
        }
      } else if (ext === ".pdf") {
        kind = "pdf";
        if (buf.length <= MAX_INLINE_GEMINI_BYTES) {
          inlinePart = { inlineData: { mimeType: "application/pdf", data: buf.toString("base64") } };
        }
        extractedText = redact(extractPdfTextLocal(buf));
        if (!extractedText) {
          parserNote = inlinePart
            ? "Compressed/scanned PDF attached as multimodal PDF stream for Gemini analysis."
            : "Compressed PDF text could not be extracted locally.";
        }
      } else if (ext === ".csv" || ext === ".tsv") {
        kind = "tabular";
        extractedText = buf.toString("utf-8");
        structuredData = parseCsvToStructured(extractedText, ext === ".tsv" ? "\t" : ",");
        parserNote = `${structuredData.totalRows} row(s), ${structuredData.headers.length} column(s)`;
      } else if (ext === ".docx") {
        kind = "document";
        extractedText = redact(await extractDocxTextLocal(sandboxPath));
      } else if (ext === ".xlsx") {
        kind = "tabular";
        extractedText = redact(await extractXlsxTextLocal(sandboxPath));
      } else {
        kind = CODE_EXTS.has(ext) ? "code" : "text";
        extractedText = redact(buf.toString("utf-8"));
        hierarchy = extractStructure(extractedText, ext);
        if (ext === ".json") {
          try {
            structuredData = JSON.parse(buf.toString("utf-8"));
          } catch { /* invalid json still readable as text */ }
        }
      }
    } catch (parseErr) {
      onError(`uploadAnalyzer:parse (${rawName})`, parseErr);
      parserNote = `Parser warning: ${parseErr?.message || String(parseErr)}`;
    }

    const chunks = extractedText ? chunkDocumentText(extractedText) : [];
    const previewText = extractedText
      ? extractedText.slice(0, 6000)
      : (structuredData ? JSON.stringify(structuredData, null, 2).slice(0, 6000) : parserNote || "Binary/visual file ready for multimodal analysis.");

    const record = {
      id: uploadId,
      fileName: rawName,
      storedName,
      sandboxPath,
      ext,
      mimeType: scan.mimeType,
      kind,
      sizeBytes: buf.length,
      sha256,
      lineCount: extractedText ? extractedText.split(/\r?\n/).length : 0,
      charCount: extractedText.length,
      chunkCount: chunks.length,
      hierarchy,
      structuredData,
      ocrText,
      parserNote,
      previewText,
      previewDataUrl,
      inlinePart,
      chunks,
      createdAt: new Date().toISOString(),
    };

    store.set(uploadId, record);
    trimOldRecords();

    return {
      ok: true,
      upload: {
        id: record.id,
        fileName: record.fileName,
        ext: record.ext,
        mimeType: record.mimeType,
        kind: record.kind,
        sizeBytes: record.sizeBytes,
        sha256: record.sha256.slice(0, 16),
        sandboxPath: record.sandboxPath,
        lineCount: record.lineCount,
        charCount: record.charCount,
        chunkCount: record.chunkCount,
        hierarchy: record.hierarchy.slice(0, 20),
        structuredSummary: record.kind === "tabular" && structuredData
          ? { headers: structuredData.headers, totalRows: structuredData.totalRows, numericStats: structuredData.numericStats }
          : null,
        parserNote: record.parserNote,
        previewText: record.previewText,
        previewDataUrl: record.previewDataUrl,
        hasInlineMedia: Boolean(record.inlinePart),
      },
    };
  }

  function getUploadRecord(uploadId) {
    return store.get(String(uploadId || "")) || null;
  }

  function listUploads() {
    return [...store.values()].map((r) => ({
      id: r.id,
      fileName: r.fileName,
      kind: r.kind,
      sizeBytes: r.sizeBytes,
      chunkCount: r.chunkCount,
      createdAt: r.createdAt,
    }));
  }

  async function removeUpload(uploadId) {
    const id = String(uploadId || "");
    const rec = store.get(id);
    if (!rec) return { ok: false, error: "Upload record not found." };
    store.delete(id);
    try {
      if (rec.sandboxPath && fs.existsSync(rec.sandboxPath)) {
        await fs.promises.unlink(rec.sandboxPath);
      }
    } catch { /* ignore */ }
    return { ok: true, id };
  }

  function buildUploadContextForPrompt(uploadIds = [], query = "", { maxCharsPerDoc = 14000, maxChunksPerDoc = 6 } = {}) {
    const ids = Array.isArray(uploadIds) ? uploadIds.filter(Boolean) : [];
    const qTokens = [...new Set(tokenize(String(query || "")))];
    const textBlocks = [];
    const inlineParts = [];
    const usedFiles = [];

    for (const id of ids) {
      const rec = store.get(String(id));
      if (!rec) continue;
      usedFiles.push({ id: rec.id, fileName: rec.fileName, kind: rec.kind, sizeBytes: rec.sizeBytes });

      if (rec.inlinePart) {
        inlineParts.push(rec.inlinePart);
      }

      const headerLines = [
        `=== ATTACHED FILE: "${rec.fileName}" (${rec.kind}, ${rec.ext}, ${rec.sizeBytes} bytes, ${rec.lineCount} lines) ===`,
      ];
      if (rec.hierarchy.length) {
        headerLines.push(`Structure: ${rec.hierarchy.slice(0, 15).map((h) => `L${h.line}: ${h.label}`).join(" | ")}`);
      }
      if (rec.kind === "tabular" && rec.structuredData && rec.structuredData.headers) {
        headerLines.push(`Columns (${rec.structuredData.totalRows} rows): ${rec.structuredData.headers.join(", ")}`);
        if (Object.keys(rec.structuredData.numericStats || {}).length) {
          headerLines.push(`Numeric Summary: ${JSON.stringify(rec.structuredData.numericStats)}`);
        }
        headerLines.push(`Structured JSON Sample: ${JSON.stringify(rec.structuredData.records.slice(0, 25)).slice(0, 4500)}`);
      }

      if (rec.chunks.length) {
        let selected;
        if (!qTokens.length || rec.chunks.length <= maxChunksPerDoc) {
          selected = rec.chunks.slice(0, maxChunksPerDoc);
        } else {
          const scored = rec.chunks.map((c) => {
            let hits = 0;
            for (const t of qTokens) if (c.tokens.has(t)) hits++;
            return { c, hits };
          });
          scored.sort((a, b) => b.hits - a.hits || a.c.index - b.c.index);
          selected = scored.slice(0, maxChunksPerDoc).map((s) => s.c).sort((a, b) => a.index - b.index);
        }
        let body = selected.map((c) => `[Lines ${c.startLine}-${c.endLine}]\n${c.text}`).join("\n\n");
        if (body.length > maxCharsPerDoc) body = body.slice(0, maxCharsPerDoc) + "\n... [truncated]";
        headerLines.push(body);
      } else if (rec.parserNote) {
        headerLines.push(rec.parserNote);
      }

      textBlocks.push(headerLines.join("\n"));
    }

    return {
      ok: true,
      usedFiles,
      promptContext: textBlocks.join("\n\n"),
      inlineParts,
    };
  }

  return {
    sandboxRoot,
    analyzeUpload,
    getUploadRecord,
    listUploads,
    removeUpload,
    buildUploadContextForPrompt,
    cleanupStaleFiles,
  };
}
