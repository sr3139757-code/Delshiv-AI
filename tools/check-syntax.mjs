import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = process.cwd();
const EXCLUDED_DIRS = new Set(["node_modules", "dist", ".git", "logs", "backups"]);
const CODE_EXTENSIONS = new Set([".js", ".cjs", ".mjs"]);

function collectFiles(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      collectFiles(path.join(dir, entry.name), results);
    } else if (entry.isFile() && CODE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      results.push(path.join(dir, entry.name));
    }
  }
  return results;
}

const files = collectFiles(ROOT).sort();
const failures = [];

for (const filePath of files) {
  try {
    execFileSync(process.execPath, ["--check", filePath], { stdio: "pipe" });
  } catch (err) {
    const rel = path.relative(ROOT, filePath);
    const stderr = err?.stderr ? String(err.stderr).trim() : err?.message || String(err);
    failures.push({ file: rel, error: stderr });
  }
}

let inlineScriptsChecked = 0;
const publicDir = path.join(ROOT, "public");
if (fs.existsSync(publicDir)) {
  const htmlFiles = fs.readdirSync(publicDir).filter((f) => f.toLowerCase().endsWith(".html")).sort();
  for (const htmlFile of htmlFiles) {
    const html = fs.readFileSync(path.join(publicDir, htmlFile), "utf8");
    const scriptRegex = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    let fileIdx = 0;
    while ((match = scriptRegex.exec(html)) !== null) {
      const code = match[1];
      try {
        new vm.Script(code, { filename: `public/${htmlFile}#script-${fileIdx}` });
      } catch (err) {
        failures.push({
          file: `public/${htmlFile}#script-${fileIdx}`,
          error: err?.stack || err?.message || String(err),
        });
      }
      fileIdx += 1;
      inlineScriptsChecked += 1;
    }
  }
}

if (failures.length > 0) {
  console.error(`Syntax check failed in ${failures.length} item(s):`);
  for (const fail of failures) {
    console.error(`\n--- ${fail.file} ---\n${fail.error}`);
  }
  process.exit(1);
}

console.log(`Syntax check passed: ${files.length} JS/CJS/MJS file(s) and ${inlineScriptsChecked} inline HTML script(s).`);
