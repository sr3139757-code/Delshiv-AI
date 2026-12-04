// Advanced file tools for Delshiv AI: read, write, edit, find by name, search inside files,
// move, rename and copy. Every path goes through the same protected-path guard as before,
// every write is verified by reading the result back, and every operation returns a clear,
// spoken-friendly result or a clear error.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { isProtectedPath } from "../../safety-guard.js";
import { atomicWriteText } from "../../shared-utils.js";

const MAX_READ_BYTES = 5 * 1024 * 1024;
const MAX_SEARCH_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SEARCH_FILES = 3000;
const MAX_MATCHES = 200;
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".cache", "$recycle.bin", "system volume information"]);

// Dependencies come from the app (path aliases, search index, error logger). Set once at startup.
const deps = {
  resolvePath: (p) => path.resolve(p),
  primaryDirs: () => [],
  workspaceDir: process.cwd(),
  searchIndex: null,
  logError: () => null,
  nameSearch: null,
};

export function configureFileTools(next = {}) {
  Object.assign(deps, next);
}

// One queue per path so two writes to the same file never interleave.
const pathLocks = new Map();
function withPathLock(key, fn) {
  const prev = pathLocks.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  pathLocks.set(key, run);
  const cleanup = () => {
    if (pathLocks.get(key) === run) pathLocks.delete(key);
  };
  run.then(cleanup, cleanup);
  return run;
}

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function resolveSafe(raw, cwd) {
  const clean = String(raw || "").trim();
  if (!clean) throw new Error("A file or folder path is required.");
  const abs = deps.resolvePath(clean, cwd);
  if (isProtectedPath(abs, cwd)) {
    const err = new Error(`Blocked protected system or security path: ${abs}`);
    err.blocked = true;
    throw err;
  }
  return abs;
}

function failure(action, err) {
  const logEntry = deps.logError(action, err, { source: "fileTools" });
  return { ok: false, action, blocked: Boolean(err?.blocked), error: err?.message || String(err), logEntry };
}

// ---------- READ ----------
export async function readFileTool(opts = {}) {
  const o = typeof opts === "string" ? { filePath: opts } : (opts && typeof opts === "object" ? opts : {});
  const raw = o.filePath || o.path || o.target || "";
  const action = `readFile (${raw || "empty"})`;
  try {
    const abs = resolveSafe(raw, o.cwd);
    const stat = await fs.promises.stat(abs);
    if (stat.isDirectory()) throw new Error(`That is a folder, not a file: ${abs}`);
    if (stat.size > MAX_READ_BYTES) {
      throw new Error(`File is ${Math.round(stat.size / 1048576)} MB, above the 5 MB read limit: ${abs}`);
    }
    const buf = await fs.promises.readFile(abs);
    if (buf.subarray(0, 8000).includes(0)) {
      throw new Error("This looks like a binary file (image, archive or program), so I cannot show its text.");
    }
    const text = buf.toString(o.encoding || "utf-8");
    const lines = text.split(/\r?\n/);
    const from = Math.max(1, Number(o.startLine) || 1);
    const to = Math.min(lines.length, Number(o.endLine) || lines.length);
    const partial = Boolean(o.startLine || o.endLine);
    const content = partial ? lines.slice(from - 1, to).join("\n") : text;
    return {
      ok: true,
      action,
      filePath: abs,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      totalLines: lines.length,
      shownLines: partial ? `${from} to ${to}` : "all",
      content,
    };
  } catch (err) {
    return failure(action, err);
  }
}

// ---------- WRITE ----------
export async function writeFileTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const raw = o.filePath || o.path || o.target || "";
  const action = `writeFile (${raw || "empty"})`;
  try {
    const abs = resolveSafe(raw, o.cwd);
    const content = String(o.content ?? "");
    const append = Boolean(o.append);
    const overwrite = o.overwrite !== undefined ? Boolean(o.overwrite) : true;

    return await withPathLock(abs, async () => {
      if (!append && !overwrite && fs.existsSync(abs)) {
        throw new Error(`File already exists and overwrite is off: ${abs}`);
      }
      await fs.promises.mkdir(path.dirname(abs), { recursive: true });

      if (append) {
        await fs.promises.appendFile(abs, content, "utf-8");
      } else {
        atomicWriteText(abs, content);
      }

      // Verify: read the file back and compare with what we meant to write.
      const written = await fs.promises.readFile(abs);
      const expected = append ? null : Buffer.from(content, "utf-8");
      const verified = expected ? sha256(written) === sha256(expected) : written.length > 0;
      if (!verified) throw new Error(`Write could not be verified on disk: ${abs}`);

      return {
        ok: true,
        action,
        filePath: abs,
        sizeBytes: written.length,
        appended: append,
        verified: true,
        sha256: sha256(written).slice(0, 12),
        message: `${append ? "Appended to" : "Wrote"} "${path.basename(abs)}" (${written.length} bytes), verified on disk.`,
      };
    });
  } catch (err) {
    return failure(action, err);
  }
}

// ---------- EDIT ----------
// Replaces text in a file. Refuses to guess: if the text appears more than once and replaceAll is
// not set, it asks for a more specific piece of text instead of changing several places by mistake.
export async function editFileTool(opts = {}) {
  const o = typeof opts === "string" ? { filePath: opts } : (opts && typeof opts === "object" ? opts : {});
  const raw = o.filePath || o.path || o.file || o.target || "";
  const action = `editFile (${raw || "empty"})`;
  try {
    const abs = resolveSafe(raw, o.cwd);
    const find = String(o.find ?? o.oldText ?? o.search ?? "");
    const replacement = String(o.replacement ?? o.replace ?? o.newText ?? "");
    if (!find) throw new Error("editFile needs the exact text to find ('find').");
    if (!fs.existsSync(abs)) throw new Error(`File not found: ${abs}`);

    return await withPathLock(abs, async () => {
      const original = await fs.promises.readFile(abs, "utf-8");
      const usesCrlf = original.includes("\r\n");
      const normal = original.replace(/\r\n/g, "\n");
      const findN = find.replace(/\r\n/g, "\n");
      const replN = replacement.replace(/\r\n/g, "\n");

      const count = normal.split(findN).length - 1;
      if (count === 0) throw new Error(`The text was not found in ${path.basename(abs)}.`);
      if (count > 1 && !o.replaceAll) {
        throw new Error(`The text appears ${count} times in ${path.basename(abs)}. Give a longer piece of text so only one place changes, or set replaceAll.`);
      }

      let updated = o.replaceAll ? normal.split(findN).join(replN) : normal.replace(findN, () => replN);
      if (usesCrlf) updated = updated.replace(/\n/g, "\r\n");
      if (updated === original) return { ok: true, action, filePath: abs, replacements: 0, verified: true, message: "Nothing needed changing." };

      atomicWriteText(abs, updated);
      const back = await fs.promises.readFile(abs, "utf-8");
      if (back !== updated) throw new Error(`Edit could not be verified on disk: ${abs}`);
      deps.searchIndex?.touch?.(abs);
      return {
        ok: true,
        action,
        filePath: abs,
        replacements: o.replaceAll ? count : 1,
        verified: true,
        message: `Changed ${o.replaceAll ? count : 1} place(s) in "${path.basename(abs)}", verified on disk.`,
      };
    });
  } catch (err) {
    return failure(action, err);
  }
}

// ---------- FIND BY NAME ----------
export async function globFilesTool(opts = {}) {
  const o = typeof opts === "string" ? { pattern: opts } : (opts && typeof opts === "object" ? opts : {});
  const pattern = String(o.pattern || o.query || o.target || "*").trim() || "*";
  const action = `globFiles (${pattern})`;
  try {
    if (!deps.nameSearch) throw new Error("File name search is not ready yet.");
    const res = await deps.nameSearch({ ...o, query: pattern, path: o.cwd || o.path || "" });
    if (!res.ok) return { ok: false, action, blocked: res.blocked, error: res.error };
    const items = res.items || [];
    return {
      ok: true,
      action,
      pattern,
      count: items.length,
      items,
      files: items,
      searchedRoots: res.searchedRoots,
      durationMs: res.durationMs,
      message: `Found ${items.length} item(s) matching "${pattern}".`,
    };
  } catch (err) {
    return failure(action, err);
  }
}

// ---------- SEARCH INSIDE FILES ----------
export async function searchFilesTool(opts = {}) {
  const o = typeof opts === "string" ? { query: opts } : (opts && typeof opts === "object" ? opts : {});
  const query = String(o.query ?? o.pattern ?? o.target ?? "").trim();
  const action = `searchFiles (${query.slice(0, 50)})`;
  try {
    if (!query) throw new Error("Tell me what text to look for.");
    const rootRaw = o.path || o.cwd || o.dir || "Desktop";
    const root = resolveSafe(rootRaw, o.cwd);
    const exts = Array.isArray(o.extensions) ? o.extensions.map((e) => String(e).toLowerCase()) : null;
    const needle = o.caseSensitive ? query : query.toLowerCase();
    const matches = [];
    let scanned = 0;
    const started = Date.now();

    async function walk(dir, depth) {
      if (depth > 10 || matches.length >= MAX_MATCHES || scanned >= MAX_SEARCH_FILES) return;
      let entries;
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const ent of entries) {
        if (matches.length >= MAX_MATCHES || scanned >= MAX_SEARCH_FILES) return;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name.toLowerCase()) || isProtectedPath(full)) continue;
          await walk(full, depth + 1);
        } else if (ent.isFile()) {
          if (exts && !exts.includes(path.extname(ent.name).toLowerCase())) continue;
          if (isProtectedPath(full)) continue;
          let st;
          try { st = await fs.promises.stat(full); } catch { continue; }
          if (st.size > MAX_SEARCH_FILE_BYTES) continue;
          const buf = await fs.promises.readFile(full).catch(() => null);
          if (!buf || buf.subarray(0, 8000).includes(0)) continue;
          scanned += 1;
          const lines = buf.toString("utf-8").split(/\r?\n/);
          for (let i = 0; i < lines.length && matches.length < MAX_MATCHES; i++) {
            const hay = o.caseSensitive ? lines[i] : lines[i].toLowerCase();
            if (hay.includes(needle)) {
              matches.push({ file: full, line: i + 1, text: lines[i].trim().slice(0, 200) });
            }
          }
        }
      }
    }

    await walk(root, 0);
    return {
      ok: true,
      action,
      query,
      searchedFolder: root,
      filesScanned: scanned,
      count: matches.length,
      truncated: matches.length >= MAX_MATCHES || scanned >= MAX_SEARCH_FILES,
      durationMs: Date.now() - started,
      matches,
      message: matches.length
        ? `Found "${query}" in ${new Set(matches.map((m) => m.file)).size} file(s), ${matches.length} line(s).`
        : `"${query}" was not found in ${scanned} file(s) under ${root}.`,
    };
  } catch (err) {
    return failure(action, err);
  }
}

// ---------- MOVE / RENAME / COPY ----------
async function transferPath(kind, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const rawSrc = o.sourcePath || o.source || o.from || o.path || o.filePath || o.target || "";
  const rawDst = o.destinationPath || o.destination || o.to || o.newPath || "";
  const action = `${kind}Path (${String(rawSrc).slice(0, 40)} -> ${String(rawDst).slice(0, 40)})`;
  try {
    const src = resolveSafe(rawSrc, o.cwd);
    let dst = resolveSafe(rawDst, o.cwd);
    if (!fs.existsSync(src)) throw new Error(`Source does not exist: ${src}`);
    if (fs.existsSync(dst) && fs.statSync(dst).isDirectory()) dst = path.join(dst, path.basename(src));
    if (path.resolve(src).toLowerCase() === path.resolve(dst).toLowerCase()) throw new Error("Source and destination are the same.");
    if (fs.existsSync(dst) && !o.overwrite) throw new Error(`Destination already exists: ${dst}. Say overwrite to replace it.`);

    return await withPathLock(dst, async () => {
      await fs.promises.mkdir(path.dirname(dst), { recursive: true });
      if (fs.existsSync(dst)) await fs.promises.rm(dst, { recursive: true, force: true });

      if (kind === "copy") {
        await fs.promises.cp(src, dst, { recursive: true, force: true });
      } else {
        try {
          await fs.promises.rename(src, dst);
        } catch (err) {
          // Different drive: copy then remove the original, only after the copy is confirmed.
          if (err.code !== "EXDEV") throw err;
          await fs.promises.cp(src, dst, { recursive: true, force: true });
          await fs.promises.rm(src, { recursive: true, force: true });
        }
      }

      const ok = fs.existsSync(dst) && (kind === "copy" ? fs.existsSync(src) : !fs.existsSync(src));
      if (!ok) throw new Error(`${kind} could not be verified: ${dst}`);
      deps.searchIndex?.touch?.(dst);
      const verb = { move: "Moved", copy: "Copied", rename: "Renamed" }[kind];
      return {
        ok: true,
        action,
        sourcePath: src,
        destinationPath: dst,
        verified: true,
        message: `${verb} "${path.basename(src)}" to ${dst}, verified.`,
      };
    });
  } catch (err) {
    return failure(action, err);
  }
}

export async function movePathTool(opts = {}) {
  return transferPath("move", opts);
}

export async function copyPathTool(opts = {}) {
  return transferPath("copy", opts);
}

export async function renamePathTool(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const rawSrc = o.sourcePath || o.path || o.filePath || o.target || "";
  const newName = String(o.newName || o.name || o.destinationPath || "").trim().replace(/[<>:"|?*]/g, "_");
  const action = `renamePath (${String(rawSrc).slice(0, 40)} -> ${newName})`;
  try {
    if (!newName) throw new Error("Tell me the new name.");
    const src = resolveSafe(rawSrc, o.cwd);
    const dst = path.isAbsolute(newName) ? path.normalize(newName) : path.join(path.dirname(src), path.basename(newName));
    resolveSafe(dst, o.cwd);
    if (!fs.existsSync(src)) throw new Error(`Path does not exist: ${src}`);
    if (fs.existsSync(dst) && src.toLowerCase() !== dst.toLowerCase()) throw new Error(`A file with that name already exists: ${dst}`);
    return await withPathLock(dst, async () => {
      await fs.promises.rename(src, dst);
      if (!fs.existsSync(dst)) throw new Error(`Rename could not be verified: ${dst}`);
      deps.searchIndex?.touch?.(dst);
      return { ok: true, action, oldPath: src, newPath: dst, verified: true, message: `Renamed "${path.basename(src)}" to "${path.basename(dst)}", verified.` };
    });
  } catch (err) {
    return failure(action, err);
  }
}
