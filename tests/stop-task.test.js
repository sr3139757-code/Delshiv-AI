import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { runPowerShellDetailed } from "../shared-utils.js";

test("runPowerShellDetailed returns aborted immediately for pre-aborted signal", async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  const res = await runPowerShellDetailed("Write-Output 'SHOULD_NOT_RUN'", { signal: ctrl.signal });
  assert.equal(res.ok, false);
  assert.equal(res.aborted, true);
  assert.equal(res.message, "Task stopped by user.");
});

test("runPowerShellDetailed kills a running PowerShell command immediately on AbortSignal", { skip: process.platform !== "win32" }, async () => {
  const ctrl = new AbortController();
  const startedAt = Date.now();
  const timer = setTimeout(() => ctrl.abort(), 300);

  try {
    const res = await runPowerShellDetailed("Start-Sleep -Seconds 20; Write-Output 'FINISHED'", {
      timeout: 25000,
      signal: ctrl.signal,
    });
    const elapsedMs = Date.now() - startedAt;
    assert.ok(elapsedMs < 5000, `Expected abort in <5000ms, took ${elapsedMs}ms`);
    assert.equal(res.ok, false);
    assert.equal(res.aborted, true);
    assert.equal(res.message, "Task stopped by user.");
    assert.equal(String(res.stdout || "").includes("FINISHED"), false);
  } finally {
    clearTimeout(timer);
  }
});

test("TaskStopLayer.isStopPhrase and parseHostCommandIntent detect multilingual stop phrases", () => {
  const html = fs.readFileSync(path.resolve("public/index.html"), "utf-8");
  const mapMatch = html.match(/const HINDI_APP_MAP\s*=\s*\{[\s\S]*?\};/);
  const fnMatch = html.match(/function parseHostCommandIntent\(userText\)\s*\{[\s\S]*?\n    \}/);
  const stopLayerMatch = html.match(/const TaskStopLayer\s*=\s*\{[\s\S]*?\n    \};/);

  assert.ok(mapMatch && fnMatch, "Expected HINDI_APP_MAP and parseHostCommandIntent in public/index.html");
  assert.ok(stopLayerMatch, "Expected TaskStopLayer in public/index.html");

  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(`${mapMatch[0]}\n${fnMatch[0]}\n${stopLayerMatch[0]}\nthis.__TaskStopLayer = TaskStopLayer;`, ctx);

  const stopPhrases = [
    "stop task",
    "task stop",
    "cancel task",
    "ruk jao",
    "task band karo",
    "टास्क रोको",
    "रुक जाओ",
  ];

  for (const phrase of stopPhrases) {
    assert.equal(ctx.__TaskStopLayer.isStopPhrase(phrase), true, `Expected isStopPhrase("${phrase}") === true`);
    const intent = ctx.parseHostCommandIntent(phrase);
    assert.equal(intent?.tool, "stopTask", `Expected parseHostCommandIntent("${phrase}") -> stopTask`);
  }

  const targeted = ctx.parseHostCommandIntent("stop task build-1");
  assert.equal(targeted?.tool, "backgroundTask");
  assert.equal(targeted?.operation, "cancel");
  assert.equal(targeted?.target, "build-1");

  assert.equal(ctx.__TaskStopLayer.isStopPhrase("open chrome"), false);
});
