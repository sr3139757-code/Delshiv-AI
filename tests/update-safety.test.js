import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import {
  beginStartupHealthCheck,
  markHealthyStart,
  markPendingUpdate,
  getRollbackReleaseUrl,
} from "../src/updater/updateSafety.js";

function tempGuard() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-guard-"));
  return { dir, guardFile: path.join(dir, "update_guard.json") };
}

test("getRollbackReleaseUrl builds a tagged release link and falls back to the releases page", () => {
  assert.equal(
    getRollbackReleaseUrl("v1.2.3"),
    "https://github.com/sr3139757-code/Delshiv-AI/releases/tag/v1.2.3"
  );
  assert.equal(
    getRollbackReleaseUrl("1.0.0"),
    "https://github.com/sr3139757-code/Delshiv-AI/releases/tag/v1.0.0"
  );
  assert.equal(
    getRollbackReleaseUrl(""),
    "https://github.com/sr3139757-code/Delshiv-AI/releases"
  );
});

test("a stable boot with no pending update is not treated as verifying", () => {
  const { dir, guardFile } = tempGuard();
  try {
    const result = beginStartupHealthCheck({ guardFile, currentVersion: "1.0.0" });
    assert.equal(result.verifying, false);
    assert.equal(result.rollbackNeeded, false);
    assert.equal(result.failures, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a pending update that keeps crashing triggers rollback at the threshold", () => {
  const { dir, guardFile } = tempGuard();
  try {
    markHealthyStart({ guardFile, currentVersion: "1.0.0" });
    markPendingUpdate({ guardFile, fromVersion: "1.0.0", toVersion: "1.1.0", backupDir: "bk" });

    const first = beginStartupHealthCheck({ guardFile, currentVersion: "1.1.0" });
    assert.equal(first.verifying, true);
    assert.equal(first.failures, 1);
    assert.equal(first.rollbackNeeded, false);
    assert.equal(first.previousVersion, "1.0.0");

    const second = beginStartupHealthCheck({ guardFile, currentVersion: "1.1.0" });
    assert.equal(second.failures, 2);
    assert.equal(second.rollbackNeeded, false);

    const third = beginStartupHealthCheck({ guardFile, currentVersion: "1.1.0" });
    assert.equal(third.failures, 3);
    assert.equal(third.rollbackNeeded, true);
    assert.equal(third.backupDir, "bk");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("markHealthyStart clears the crash counter after a successful boot", () => {
  const { dir, guardFile } = tempGuard();
  try {
    markHealthyStart({ guardFile, currentVersion: "1.0.0" });
    markPendingUpdate({ guardFile, fromVersion: "1.0.0", toVersion: "1.1.0", backupDir: "bk" });
    beginStartupHealthCheck({ guardFile, currentVersion: "1.1.0" });
    markHealthyStart({ guardFile, currentVersion: "1.1.0" });

    const state = JSON.parse(fs.readFileSync(guardFile, "utf-8"));
    assert.equal(state.consecutiveBootFailures, 0);
    assert.equal(state.pendingUpdate, null);
    assert.equal(state.lastKnownGoodVersion, "1.1.0");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
