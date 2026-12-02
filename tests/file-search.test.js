import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { searchFiles, clearFileSearchCache, splitSpecialPrefix } from "../src/files/fileSearch.js";
import { classifyRisk } from "../safety-guard.js";

test("splitSpecialPrefix extracts Desktop/Downloads aliases cleanly", () => {
  assert.deepEqual(splitSpecialPrefix("Desktop/*"), { alias: "desktop", rest: "*" });
  assert.deepEqual(splitSpecialPrefix("Downloads/*.pdf"), { alias: "downloads", rest: "*.pdf" });
  assert.equal(splitSpecialPrefix("notes.txt"), null);
});

test("OS-level searchFiles handles glob, regex, content search, dependency tracing, caching & safety", async () => {
  clearFileSearchCache();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-filesearch-"));
  const subDir = path.join(tmpRoot, "app");
  const nodeModulesDir = path.join(tmpRoot, "node_modules");
  fs.mkdirSync(subDir, { recursive: true });
  fs.mkdirSync(nodeModulesDir, { recursive: true });

  const helperFile = path.join(subDir, "helper.js");
  const entryFile = path.join(subDir, "index.js");
  const docFile = path.join(tmpRoot, "Notes_2026.txt");
  const secretFile = path.join(tmpRoot, ".env");
  const ignoredFile = path.join(nodeModulesDir, "pkg.js");

  fs.writeFileSync(helperFile, "export function greetBoss() {\n  return 'Namaste BOSS';\n}\n", "utf-8");
  fs.writeFileSync(entryFile, "import { greetBoss } from './helper.js';\nconsole.log(greetBoss());\n", "utf-8");
  fs.writeFileSync(docFile, "Quarterly revenue report for Delshiv AI.\n", "utf-8");
  fs.writeFileSync(secretFile, "API_KEY=AIzaSySecretTestKey123456789012345\n", "utf-8");
  fs.writeFileSync(ignoredFile, "export const greetBossIgnored = true;\n", "utf-8");

  try {
    // 1. Glob search across files & folders
    const globRes = await searchFiles({ query: "*.js", path: tmpRoot });
    assert.equal(globRes.ok, true);
    assert.equal(globRes.cached, false);
    assert.equal(globRes.fileCount, 2);
    assert.ok(globRes.files.every((f) => !f.path.includes("node_modules")));

    // 2. Cached second query hits directory cache
    const cachedRes = await searchFiles({ query: "*.txt", path: tmpRoot });
    assert.equal(cachedRes.ok, true);
    assert.equal(cachedRes.cached, true);
    assert.equal(cachedRes.fileCount, 1);
    assert.equal(cachedRes.files[0].name, "Notes_2026.txt");

    // 3. Regex case-sensitive search
    const regexRes = await searchFiles({
      query: "^Notes_\\d{4}\\.txt$",
      path: tmpRoot,
      useRegex: true,
      caseSensitive: true,
    });
    assert.equal(regexRes.ok, true);
    assert.equal(regexRes.fileCount, 1);

    // 4. Content search + dependency tracing (index.js -> helper.js) + secret exclusion
    const contentRes = await searchFiles({
      query: "greetBoss",
      path: tmpRoot,
      includeContent: true,
    });
    assert.equal(contentRes.ok, true);
    assert.equal(contentRes.fileCount, 2);
    const indexItem = contentRes.files.find((f) => f.name === "index.js");
    assert.ok(indexItem);
    assert.ok(Array.isArray(indexItem.matches) && indexItem.matches.length >= 1);
    assert.ok(Array.isArray(indexItem.relatedFiles) && indexItem.relatedFiles.some((r) => r.name === "helper.js"));

    // Never surfaces .env secret file even in wildcard queries
    const allRes = await searchFiles({ query: "*", path: tmpRoot });
    assert.ok(allRes.files.every((f) => f.name !== ".env"));
    assert.ok(allRes.folders.some((f) => f.name === "app"));

    // 5. Protected system path is blocked cleanly
    const blockedRes = await searchFiles({ query: "*", path: "C:\\Windows" });
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.blocked, true);

    // 6. Safety guard allows safe file moves & blocks protected paths
    assert.equal(classifyRisk("searchFiles", { path: tmpRoot }).level, "safe");
    assert.equal(classifyRisk("movePath", { sourcePath: docFile, destinationPath: subDir }).level, "safe");
    assert.equal(classifyRisk("movePath", { sourcePath: "C:\\Windows\\System32\\cmd.exe", destinationPath: subDir }).level, "block");
  } finally {
    clearFileSearchCache();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
