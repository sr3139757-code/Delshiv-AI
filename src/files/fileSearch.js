// OS-Level File Search, Glob/Regex Matching, Content Search & Dependency Discovery for Delshiv AI.
// Supports multi-location Windows special folders (Desktop + OneDrive Desktop + Public Desktop),
// fast directory caching, permission-safe async traversal, and secret-safe content redaction.
import fs from "fs";
import os from "os";
import path from "path";
import { isProtectedPath } from "../../safety-guard.js";
import { redact } from "../../report-generator.js";

const DEFAULT_SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  "__pycache__",
  ".venv",
  "venv",
  "env",
  "coverage",
  ".cache",
  "$recycle.bin",
  "system volume information",
  "windows",
  "programdata",
  "appdata",
]);

const SECRET_FILE_RE = /(^\.env(?:\.|$)|\.pem$|\.key$|\.pfx$|\.p12$|\.jks$|id_rsa|id_ed25519|\.npmrc|secrets?\.json$|credential|allowed_users\.json$|auth_session\.json$|pin_lock\.json$|delshiv_memory\.db)/i;

const APP_EXTS = new Set([".exe", ".lnk", ".url", ".appref-ms", ".msi", ".bat", ".cmd", ".ps1", ".vbs"]);
const TEXT_EXTS = new Set([
  ".js", ".cjs", ".mjs", ".jsx", ".ts", ".tsx", ".py", ".java", ".go", ".rs",
  ".c", ".cpp", ".h", ".hpp", ".cs", ".rb", ".php", ".html", ".htm", ".css",
  ".scss", ".less", ".json", ".jsonc", ".md", ".markdown", ".txt", ".csv", ".tsv",
  ".log", ".xml", ".svg", ".yml", ".yaml", ".toml", ".ini", ".cfg", ".conf",
  ".bat", ".cmd", ".ps1", ".vbs", ".sh", ".sql", ".env.example",
]);

const FILETYPE_GROUPS = {
  app: [".exe", ".lnk", ".url", ".appref-ms", ".msi", ".bat", ".cmd"],
  apps: [".exe", ".lnk", ".url", ".appref-ms", ".msi", ".bat", ".cmd"],
  code: [".js", ".cjs", ".mjs", ".jsx", ".ts", ".tsx", ".py", ".java", ".go", ".rs", ".c", ".cpp", ".cs", ".html", ".css", ".json"],
  doc: [".pdf", ".doc", ".docx", ".txt", ".md", ".rtf", ".odt", ".ppt", ".pptx", ".xls", ".xlsx", ".csv"],
  docs: [".pdf", ".doc", ".docx", ".txt", ".md", ".rtf", ".odt", ".ppt", ".pptx", ".xls", ".xlsx", ".csv"],
  image: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico", ".heic"],
  images: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico", ".heic"],
  video: [".mp4", ".mkv", ".avi", ".mov", ".wmv", ".webm"],
  audio: [".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"],
  archive: [".zip", ".rar", ".7z", ".tar", ".gz"],
};

const MAX_CONTENT_FILE_BYTES = 1_500_000;
const MAX_CACHE_ROOTS = 24;
const DEFAULT_CACHE_TTL_MS = 15_000;

const dirWalkCache = new Map(); // normalizedRoot -> { timestamp, entries }

export function clearFileSearchCache() {
  dirWalkCache.clear();
}

function dedupeExistingDirs(candidates = []) {
  const seenReal = new Set();
  const out = [];
  for (const raw of candidates) {
    if (!raw) continue;
    const norm = path.resolve(String(raw));
    try {
      if (!fs.existsSync(norm)) continue;
      const st = fs.statSync(norm);
      if (!st.isDirectory()) continue;
      let real = norm;
      try {
        real = typeof fs.realpathSync.native === "function"
          ? fs.realpathSync.native(norm)
          : fs.realpathSync(norm);
      } catch { /* fallback to norm */ }
      const key = process.platform === "win32" ? real.toLowerCase() : real;
      if (seenReal.has(key)) continue;
      seenReal.add(key);
      out.push(norm);
    } catch { /* unreadable dir */ }
  }
  return out;
}

export function collectSpecialFolderRoots(aliasName, { primaryDirs = {}, workspaceDir = process.cwd() } = {}) {
  const k = String(aliasName || "").toLowerCase().trim();
  const home = os.homedir();
  const oneDriveRoots = [
    process.env.OneDrive,
    process.env.OneDriveConsumer,
    process.env.OneDriveCommercial,
    path.join(home, "OneDrive"),
  ].filter(Boolean);

  if (k === "workspace" || k === "project" || k === "repo") {
    return dedupeExistingDirs([workspaceDir]);
  }
  if (k === "home" || k === "~") {
    return dedupeExistingDirs([home]);
  }
  if (k === "onedrive") {
    return dedupeExistingDirs(oneDriveRoots);
  }
  if (k === "desktop") {
    const publicDesktop = process.env.PUBLIC
      ? path.join(process.env.PUBLIC, "Desktop")
      : "C:\\Users\\Public\\Desktop";
    return dedupeExistingDirs([
      primaryDirs.desktop,
      ...oneDriveRoots.map((od) => path.join(od, "Desktop")),
      ...oneDriveRoots.map((od) => path.join(od, "문서", "Desktop")),
      path.join(home, "Desktop"),
      publicDesktop,
    ]);
  }

  const map = {
    downloads: "Downloads",
    download: "Downloads",
    documents: "Documents",
    document: "Documents",
    pictures: "Pictures",
    picture: "Pictures",
    videos: "Videos",
    video: "Videos",
    music: "Music",
  };
  const folderName = map[k];
  if (!folderName) return [];
  const primary = primaryDirs[folderName.toLowerCase()];
  return dedupeExistingDirs([
    primary,
    ...oneDriveRoots.map((od) => path.join(od, folderName)),
    path.join(home, folderName),
  ]);
}

/**
 * Splits a leading special folder alias from a query or path, e.g. "Desktop/*.txt" -> { alias: "desktop", rest: "*.txt" }
 */
export function splitSpecialPrefix(input) {
  const clean = String(input || "").trim().replace(/^["']|["']$/g, "");
  const m = clean.match(/^(desktop|downloads?|documents?|pictures?|videos?|music|onedrive|workspace|project|home|~)(?:[\\/](.*))?$/i);
  if (!m) return null;
  return { alias: m[1].toLowerCase(), rest: (m[2] || "").trim() };
}

export function resolveAuthorizedSearchRoots({
  pathArg = "",
  query = "",
  primaryDirs = {},
  workspaceDir = process.cwd(),
} = {}) {
  let effectiveQuery = String(query || "").trim();
  const rawPath = String(pathArg || "").trim().replace(/^["']|["']$/g, "");

  // If user omitted pathArg (or passed workspace default) but prefixed query with "Desktop/*" or "Downloads/*.pdf"
  const queryPrefix = !rawPath ? splitSpecialPrefix(effectiveQuery) : null;
  if (queryPrefix) {
    const aliasRoots = collectSpecialFolderRoots(queryPrefix.alias, { primaryDirs, workspaceDir });
    if (aliasRoots.length > 0) {
      effectiveQuery = queryPrefix.rest || "*";
      return { roots: aliasRoots, effectiveQuery, targetHint: queryPrefix.alias };
    }
  }

  if (!rawPath) {
    return { roots: dedupeExistingDirs([workspaceDir]), effectiveQuery, targetHint: "workspace" };
  }

  if (rawPath.toLowerCase() === "all" || rawPath.toLowerCase() === "user") {
    const allRoots = dedupeExistingDirs([
      ...collectSpecialFolderRoots("desktop", { primaryDirs, workspaceDir }),
      ...collectSpecialFolderRoots("downloads", { primaryDirs, workspaceDir }),
      ...collectSpecialFolderRoots("documents", { primaryDirs, workspaceDir }),
      ...collectSpecialFolderRoots("pictures", { primaryDirs, workspaceDir }),
      ...collectSpecialFolderRoots("videos", { primaryDirs, workspaceDir }),
      ...collectSpecialFolderRoots("music", { primaryDirs, workspaceDir }),
      workspaceDir,
    ]);
    return { roots: allRoots, effectiveQuery, targetHint: "all" };
  }

  const pathPrefix = splitSpecialPrefix(rawPath);
  if (pathPrefix) {
    const baseRoots = collectSpecialFolderRoots(pathPrefix.alias, { primaryDirs, workspaceDir });
    if (pathPrefix.rest) {
      const subRoots = dedupeExistingDirs(baseRoots.map((r) => path.join(r, pathPrefix.rest)));
      if (subRoots.length > 0) {
        return { roots: subRoots, effectiveQuery, targetHint: rawPath };
      }
      // If rest looks like a glob pattern accidentally put in pathArg, keep baseRoots
    }
    if (baseRoots.length > 0) {
      return { roots: baseRoots, effectiveQuery, targetHint: pathPrefix.alias };
    }
  }

  const abs = path.isAbsolute(rawPath) ? path.normalize(rawPath) : path.resolve(workspaceDir, rawPath);
  return { roots: [abs], effectiveQuery, targetHint: abs };
}

export function isAuthorizedSearchRoot(absRoot, { workspaceDir = process.cwd() } = {}) {
  const resolved = path.resolve(absRoot);
  if (isProtectedPath(resolved)) return false;

  // Disallow raw drive roots (e.g. C:\) to prevent scanning OS system directories by accident
  if (/^[a-z]:\\?$/i.test(resolved) || resolved === "/") return false;

  const home = path.resolve(os.homedir()).toLowerCase();
  const ws = path.resolve(workspaceDir).toLowerCase();
  const lc = resolved.toLowerCase();
  const publicDir = path.resolve(process.env.PUBLIC || "C:\\Users\\Public").toLowerCase();

  // Always allow user home subtree, Public subtree, workspace subtree, or non-C user data drives
  if (
    lc === home ||
    lc.startsWith(home + path.sep) ||
    lc === ws ||
    lc.startsWith(ws + path.sep) ||
    lc === publicDir ||
    lc.startsWith(publicDir + path.sep)
  ) {
    return true;
  }

  // Non-system Windows drives (D:\Work, E:\Projects, etc.) or temp dirs used in tests are allowed if not protected
  if (/^[d-z]:\\/i.test(resolved)) return true;
  const tmpDir = path.resolve(os.tmpdir()).toLowerCase();
  if (lc === tmpDir || lc.startsWith(tmpDir + path.sep)) return true;

  return false;
}

export function globToRegExp(globPattern, caseSensitive = false) {
  const clean = String(globPattern || "*").trim().replace(/\\/g, "/");
  let regexStr = "^";
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (c === "*") {
      if (clean[i + 1] === "*") {
        if (clean[i + 2] === "/") {
          regexStr += "(?:.*/)?";
          i += 2;
        } else {
          regexStr += ".*";
          i++;
        }
      } else {
        regexStr += "[^/]*";
      }
    } else if (c === "?") {
      regexStr += "[^/]";
    } else if (".+^$()|[]{}\\".includes(c)) {
      regexStr += "\\" + c;
    } else {
      regexStr += c;
    }
  }
  regexStr += "$";
  return new RegExp(regexStr, caseSensitive ? "" : "i");
}

function compilePathMatcher(query, { useRegex = false, caseSensitive = false } = {}) {
  const q = String(query || "").trim();
  if (!q || q === "*" || q === "**/*") {
    return { matchAll: true, test: () => true };
  }
  const flags = caseSensitive ? "" : "i";
  if (useRegex) {
    const re = new RegExp(q, flags);
    return {
      matchAll: false,
      test: (name, rel) => re.test(name) || re.test(rel),
    };
  }

  const hasGlob = /[*?]/.test(q);
  if (hasGlob) {
    const hasSlash = q.includes("/") || q.includes("\\");
    const relRe = globToRegExp(hasSlash ? q : `**/${q}`, caseSensitive);
    const nameRe = globToRegExp(q, caseSensitive);
    return {
      matchAll: false,
      test: (name, rel) => relRe.test(rel) || (!hasSlash && nameRe.test(name)),
    };
  }

  // Plain keyword / substring match on filename or relative path
  const needle = caseSensitive ? q : q.toLowerCase();
  const tokens = needle.split(/\s+/).filter(Boolean);
  return {
    matchAll: false,
    test: (name, rel) => {
      const hayName = caseSensitive ? name : name.toLowerCase();
      const hayRel = caseSensitive ? rel : rel.toLowerCase();
      if (hayName.includes(needle) || hayRel.includes(needle)) return true;
      return tokens.length > 1 && tokens.every((t) => hayRel.includes(t));
    },
  };
}

function parseFileTypeFilter(fileType) {
  if (!fileType) return { exts: null, kinds: null };
  const rawList = Array.isArray(fileType) ? fileType : String(fileType).split(/[,;\s]+/);
  const exts = new Set();
  const kinds = new Set();
  for (const item of rawList) {
    const clean = String(item || "").trim().toLowerCase();
    if (!clean) continue;
    if (clean === "folder" || clean === "folders" || clean === "dir" || clean === "directory") {
      kinds.add("folder");
      continue;
    }
    if (clean === "file" || clean === "files") {
      kinds.add("file");
      kinds.add("app");
      continue;
    }
    if (FILETYPE_GROUPS[clean]) {
      for (const e of FILETYPE_GROUPS[clean]) exts.add(e);
      continue;
    }
    exts.add(clean.startsWith(".") ? clean : `.${clean}`);
  }
  return {
    exts: exts.size ? exts : null,
    kinds: kinds.size ? kinds : null,
  };
}

function parseDateBound(val) {
  if (val === undefined || val === null || val === "") return null;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const parsed = Date.parse(String(val));
  return Number.isNaN(parsed) ? null : parsed;
}

async function traverseRootCached(root, {
  maxDepth = 8,
  maxScanEntries = 6000,
  includeIgnored = false,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
} = {}) {
  const cacheKey = `${path.resolve(root)}|d=${maxDepth}|ign=${includeIgnored ? 1 : 0}`;
  const now = Date.now();
  const cachedHit = dirWalkCache.get(cacheKey);
  if (cachedHit && now - cachedHit.timestamp < cacheTtlMs) {
    return { entries: cachedHit.entries, skippedPermissionErrors: cachedHit.skippedPermissionErrors, cached: true };
  }

  const entries = [];
  const visitedDirs = new Set();
  let skippedPermissionErrors = 0;

  async function walk(dir, depth) {
    if (entries.length >= maxScanEntries || depth > maxDepth) return;
    let realDir = dir;
    try {
      realDir = await fs.promises.realpath(dir);
    } catch {
      skippedPermissionErrors++;
      return;
    }
    const dirKey = process.platform === "win32" ? realDir.toLowerCase() : realDir;
    if (visitedDirs.has(dirKey)) return;
    visitedDirs.add(dirKey);

    let dirents;
    try {
      dirents = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err && (err.code === "EACCES" || err.code === "EPERM" || err.code === "EBUSY")) {
        skippedPermissionErrors++;
      }
      return;
    }

    const subDirs = [];
    for (const d of dirents) {
      if (entries.length >= maxScanEntries) break;
      const fullPath = path.join(dir, d.name);
      if (isProtectedPath(fullPath)) continue;

      const relPath = path.relative(root, fullPath).replace(/\\/g, "/");
      const lowerName = d.name.toLowerCase();

      if (d.isDirectory()) {
        const shouldSkip = !includeIgnored && (DEFAULT_SKIP_DIRS.has(lowerName) || (d.name.startsWith(".") && lowerName !== ".github"));
        let st = null;
        try { st = await fs.promises.stat(fullPath); } catch { /* ignore */ }
        entries.push({
          kind: "folder",
          name: d.name,
          ext: "",
          path: fullPath,
          relativePath: relPath,
          root,
          size: 0,
          modifiedMs: st ? st.mtimeMs : 0,
          createdMs: st ? (st.birthtimeMs || st.ctimeMs || 0) : 0,
        });
        if (!shouldSkip) subDirs.push(fullPath);
      } else {
        const ext = path.extname(d.name).toLowerCase();
        if (!includeIgnored && SECRET_FILE_RE.test(d.name)) continue;
        let st = null;
        try {
          st = await fs.promises.stat(fullPath);
        } catch (err) {
          if (err && (err.code === "EACCES" || err.code === "EPERM")) skippedPermissionErrors++;
          continue;
        }
        if (st.isDirectory()) {
          // Symlinked directory
          entries.push({
            kind: "folder",
            name: d.name,
            ext: "",
            path: fullPath,
            relativePath: relPath,
            root,
            size: 0,
            modifiedMs: st.mtimeMs,
            createdMs: st.birthtimeMs || st.ctimeMs || 0,
          });
          if (includeIgnored || !DEFAULT_SKIP_DIRS.has(lowerName)) subDirs.push(fullPath);
          continue;
        }
        const kind = APP_EXTS.has(ext) ? "app" : "file";
        entries.push({
          kind,
          name: d.name,
          ext,
          path: fullPath,
          relativePath: relPath,
          root,
          size: st.size,
          modifiedMs: st.mtimeMs,
          createdMs: st.birthtimeMs || st.ctimeMs || 0,
        });
      }
    }

    for (const sub of subDirs) {
      if (entries.length >= maxScanEntries) break;
      await walk(sub, depth + 1);
    }
  }

  await walk(root, 0);

  if (dirWalkCache.size >= MAX_CACHE_ROOTS) {
    const oldest = dirWalkCache.keys().next().value;
    if (oldest !== undefined) dirWalkCache.delete(oldest);
  }
  dirWalkCache.set(cacheKey, { timestamp: now, entries, skippedPermissionErrors });
  return { entries, skippedPermissionErrors, cached: false };
}

function isReadableTextCandidate(entry) {
  if (entry.kind === "folder") return false;
  if (SECRET_FILE_RE.test(entry.name)) return false;
  if (entry.size <= 0 || entry.size > MAX_CONTENT_FILE_BYTES) return false;
  if (TEXT_EXTS.has(entry.ext)) return true;
  if (!entry.ext && entry.size < 65536) return true;
  return false;
}

async function searchFileContent(entry, query, { useRegex = false, caseSensitive = false, maxSnippets = 4 } = {}) {
  if (!isReadableTextCandidate(entry)) return [];
  let text;
  try {
    text = await fs.promises.readFile(entry.path, "utf-8");
  } catch {
    return [];
  }
  if (!text || text.includes("\u0000")) return [];

  let lineRe = null;
  if (useRegex) {
    lineRe = new RegExp(query, caseSensitive ? "" : "i");
  }
  const needle = caseSensitive ? query : query.toLowerCase();
  const lines = text.split(/\r?\n/);
  const matches = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let matched = false;
    let col = 1;
    if (lineRe) {
      const m = line.match(lineRe);
      if (m) {
        matched = true;
        col = (m.index || 0) + 1;
      }
    } else {
      const hay = caseSensitive ? line : line.toLowerCase();
      const idx = hay.indexOf(needle);
      if (idx !== -1) {
        matched = true;
        col = idx + 1;
      }
    }
    if (matched) {
      const trimmed = line.trim();
      matches.push({
        line: i + 1,
        column: col,
        text: redact(trimmed.length > 200 ? `${trimmed.slice(0, 200)}...` : trimmed),
      });
      if (matches.length >= maxSnippets) break;
    }
  }
  return matches;
}

const DEP_PATTERNS = [
  { re: /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?["']([^"'\r\n]+)["']/g, relation: "esm-import" },
  { re: /\brequire\s*\(\s*["']([^"'\r\n]+)["']\s*\)/g, relation: "cjs-require" },
  { re: /\bimport\s*\(\s*["']([^"'\r\n]+)["']\s*\)/g, relation: "dynamic-import" },
  { re: /<(?:script|img|video|audio|source)[^>]+?\bsrc\s*=\s*["']([^"'\r\n]+)["']/gi, relation: "html-src" },
  { re: /<link[^>]+?\bhref\s*=\s*["']([^"'\r\n]+)["']/gi, relation: "html-href" },
  { re: /@import\s+(?:url\()?["']([^"'\r\n]+)["']\)?/gi, relation: "css-import" },
];

const RESOLVE_EXTS = ["", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".json", ".css", ".html"];

export async function traceRelatedDependencies(filePath, { maxRelated = 10 } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  if (![".js", ".cjs", ".mjs", ".jsx", ".ts", ".tsx", ".html", ".htm", ".css", ".scss", ".md"].includes(ext)) {
    return [];
  }
  let text = "";
  try {
    const st = await fs.promises.stat(filePath);
    if (st.size > MAX_CONTENT_FILE_BYTES) return [];
    text = await fs.promises.readFile(filePath, "utf-8");
  } catch {
    return [];
  }

  const dir = path.dirname(filePath);
  const found = [];
  const seen = new Set();

  for (const { re, relation } of DEP_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const ref = String(m[1] || "").trim().split(/[?#]/)[0];
      if (!ref || /^(?:https?:|data:|blob:|mailto:|node:)/i.test(ref)) continue;
      if (!ref.startsWith(".") && !ref.includes("/") && relation !== "html-src" && relation !== "html-href") continue;

      const baseTarget = path.resolve(dir, ref);
      for (const tryExt of RESOLVE_EXTS) {
        const cand = tryExt ? `${baseTarget}${tryExt}` : baseTarget;
        const candIndex = !tryExt ? path.join(baseTarget, "index.js") : "";
        for (const p of [cand, candIndex]) {
          if (!p || isProtectedPath(p)) continue;
          const key = p.toLowerCase();
          if (seen.has(key)) continue;
          try {
            if (fs.existsSync(p) && fs.statSync(p).isFile()) {
              seen.add(key);
              found.push({ path: p, name: path.basename(p), relation, ref });
              break;
            }
          } catch { /* ignore */ }
        }
        if (found.length >= maxRelated) break;
      }
      if (found.length >= maxRelated) break;
    }
    if (found.length >= maxRelated) break;
  }

  return found;
}

/**
 * Primary OS-level asynchronous file, folder, application & content search API.
 */
export async function searchFiles(opts = {}) {
  const startedAt = Date.now();
  const o = typeof opts === "string" ? { query: opts } : (opts && typeof opts === "object" ? opts : {});
  const rawQuery = String(o.query ?? o.pattern ?? o.target ?? "*").trim() || "*";
  const includeContent = Boolean(o.includeContent);
  const useRegex = Boolean(o.useRegex);
  const caseSensitive = Boolean(o.caseSensitive);
  const includeIgnored = Boolean(o.includeIgnored);
  const maxResults = Math.min(500, Math.max(1, Number(o.maxResults) || 100));
  const maxDepth = Math.min(16, Math.max(1, Number(o.maxDepth) || 8));

  const primaryDirs = o.primaryDirs || {};
  const workspaceDir = o.workspaceDir || process.cwd();

  const { roots: candidateRoots, effectiveQuery } = resolveAuthorizedSearchRoots({
    pathArg: o.path ?? o.cwd ?? o.dir ?? "",
    query: rawQuery,
    primaryDirs,
    workspaceDir,
  });

  const authorizedRoots = [];
  const rejectedRoots = [];
  for (const r of candidateRoots) {
    if (!fs.existsSync(r)) continue;
    if (!isAuthorizedSearchRoot(r, { workspaceDir })) {
      rejectedRoots.push(r);
      continue;
    }
    try {
      if (fs.statSync(r).isDirectory()) authorizedRoots.push(r);
    } catch { /* ignore */ }
  }

  if (!authorizedRoots.length) {
    const errMsg = rejectedRoots.length
      ? `Refusing to search protected or unauthorized location(s): ${rejectedRoots.join(", ")}`
      : `No accessible directory found for search path "${o.path || "workspace"}".`;
    return {
      ok: false,
      query: rawQuery,
      searchedRoots: [],
      error: errMsg,
      blocked: rejectedRoots.length > 0,
      count: 0,
      files: [],
      folders: [],
      items: [],
      relatedFiles: [],
      durationMs: Date.now() - startedAt,
    };
  }

  let matcher;
  try {
    matcher = compilePathMatcher(effectiveQuery, { useRegex, caseSensitive });
  } catch (reErr) {
    return {
      ok: false,
      query: rawQuery,
      searchedRoots: authorizedRoots,
      error: `Invalid regular expression: ${reErr?.message || String(reErr)}`,
      count: 0,
      files: [],
      folders: [],
      items: [],
      relatedFiles: [],
      durationMs: Date.now() - startedAt,
    };
  }

  const { exts: allowedExts, kinds: allowedKinds } = parseFileTypeFilter(o.fileType);
  const includeFolders = o.includeFolders !== undefined
    ? Boolean(o.includeFolders)
    : (!includeContent && !allowedExts);

  const minSize = o.minSize !== undefined && o.minSize !== null && o.minSize !== "" ? Number(o.minSize) : null;
  const maxSize = o.maxSize !== undefined && o.maxSize !== null && o.maxSize !== "" ? Number(o.maxSize) : null;
  const modifiedAfter = parseDateBound(o.modifiedAfter);
  const modifiedBefore = parseDateBound(o.modifiedBefore);

  let anyCached = false;
  let skippedPermissionErrors = 0;
  const allEntries = [];
  const seenPaths = new Set();

  for (const root of authorizedRoots) {
    const walked = await traverseRootCached(root, { maxDepth, includeIgnored });
    if (walked.cached) anyCached = true;
    skippedPermissionErrors += walked.skippedPermissionErrors;
    for (const entry of walked.entries) {
      const k = process.platform === "win32" ? entry.path.toLowerCase() : entry.path;
      if (seenPaths.has(k)) continue;
      seenPaths.add(k);
      allEntries.push(entry);
    }
  }

  const matchedItems = [];
  const hasContentNeedle = includeContent && effectiveQuery && effectiveQuery !== "*" && effectiveQuery !== "**/*";

  for (const entry of allEntries) {
    if (matchedItems.length >= maxResults) break;

    if (entry.kind === "folder" && !includeFolders) continue;
    if (allowedKinds && !allowedKinds.has(entry.kind)) continue;
    if (allowedExts && (entry.kind === "folder" || !allowedExts.has(entry.ext))) continue;

    if (entry.kind !== "folder") {
      if (minSize !== null && Number.isFinite(minSize) && entry.size < minSize) continue;
      if (maxSize !== null && Number.isFinite(maxSize) && entry.size > maxSize) continue;
    }
    if (modifiedAfter !== null && entry.modifiedMs < modifiedAfter) continue;
    if (modifiedBefore !== null && entry.modifiedMs > modifiedBefore) continue;

    const nameHit = matcher.test(entry.name, entry.relativePath);
    let contentMatches = [];

    if (hasContentNeedle) {
      contentMatches = await searchFileContent(entry, effectiveQuery, { useRegex, caseSensitive });
      if (!nameHit && !contentMatches.length) continue;
    } else if (!nameHit) {
      continue;
    }

    matchedItems.push({
      kind: entry.kind,
      name: entry.name,
      path: entry.path,
      relativePath: entry.relativePath,
      root: entry.root,
      ext: entry.ext,
      sizeBytes: entry.size,
      modifiedAt: entry.modifiedMs ? new Date(entry.modifiedMs).toISOString() : null,
      createdAt: entry.createdMs ? new Date(entry.createdMs).toISOString() : null,
      matchSource: contentMatches.length && nameHit ? "name+content" : contentMatches.length ? "content" : "name",
      ...(contentMatches.length ? { matches: contentMatches } : {}),
    });
  }

  // Trace dependency / related files for top matched code/web files
  const relatedMap = new Map();
  const traceTargets = matchedItems.filter((it) => it.kind !== "folder").slice(0, 12);
  for (const item of traceTargets) {
    const deps = await traceRelatedDependencies(item.path, { maxRelated: 8 });
    if (deps.length) {
      item.relatedFiles = deps;
      for (const dep of deps) {
        const key = dep.path.toLowerCase();
        if (!relatedMap.has(key)) relatedMap.set(key, { ...dep, referencedBy: item.path });
      }
    }
  }

  const files = matchedItems.filter((it) => it.kind !== "folder");
  const folders = matchedItems.filter((it) => it.kind === "folder");
  const relatedFiles = [...relatedMap.values()];

  return {
    ok: true,
    query: rawQuery,
    effectiveQuery,
    searchedRoots: authorizedRoots,
    cached: anyCached,
    skippedPermissionErrors,
    count: matchedItems.length,
    fileCount: files.length,
    folderCount: folders.length,
    files,
    folders,
    items: matchedItems,
    relatedFiles,
    durationMs: Date.now() - startedAt,
  };
}
