import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createBackupService } from "../src/tools/backup-service.js";
import { readAllowedUsersFromFile, isEmailWhitelistedWithFile } from "../src/config/whitelist.js";

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-authbk-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("backupService creates snapshots without secrets, lists details, and restores safely", () => {
  withTempDir((tmpDir) => {
    const rootDir = path.join(tmpDir, "data");
    const backupsDir = path.join(tmpDir, "backups");
    fs.mkdirSync(rootDir, { recursive: true });

    fs.writeFileSync(path.join(rootDir, "settings.json"), JSON.stringify({ voice: "Charon", theme: "cyan" }), "utf8");
    fs.writeFileSync(path.join(rootDir, "memories.json"), JSON.stringify([{ fact: "Likes dark UI" }]), "utf8");
    fs.writeFileSync(path.join(rootDir, "secrets.json"), JSON.stringify({ apiKey: "SECRET_KEY" }), "utf8");
    fs.writeFileSync(path.join(rootDir, "pin_lock.json"), JSON.stringify({ enabled: true, hash: "abc" }), "utf8");

    const svc = createBackupService({ rootDir, backupsDir });
    const snap = svc.runNow();
    assert.equal(snap.ok, true);
    assert.equal(snap.copiedCount, 2);

    // Secrets & PIN must never be copied into backup snapshot
    assert.equal(fs.existsSync(path.join(snap.dir, "secrets.json")), false);
    assert.equal(fs.existsSync(path.join(snap.dir, "pin_lock.json")), false);
    assert.equal(fs.existsSync(path.join(snap.dir, "manifest.json")), true);

    const names = svc.list();
    assert.deepEqual(names, [snap.name]);

    const details = svc.listDetails();
    assert.equal(details.length, 1);
    assert.equal(details[0].name, snap.name);
    assert.equal(details[0].copiedCount, 2);
    assert.ok(details[0].createdAt > 0);

    // Overwrite settings and delete memories, then restore
    fs.writeFileSync(path.join(rootDir, "settings.json"), JSON.stringify({ voice: "Kore" }), "utf8");
    fs.unlinkSync(path.join(rootDir, "memories.json"));

    const res = svc.restore(snap.name);
    assert.equal(res.ok, true);
    assert.equal(res.restoredCount, 2);
    assert.equal(JSON.parse(fs.readFileSync(path.join(rootDir, "settings.json"), "utf8")).voice, "Charon");
    assert.equal(JSON.parse(fs.readFileSync(path.join(rootDir, "memories.json"), "utf8"))[0].fact, "Likes dark UI");
    // Secrets file remains untouched
    assert.equal(JSON.parse(fs.readFileSync(path.join(rootDir, "secrets.json"), "utf8")).apiKey, "SECRET_KEY");

    // Reject path traversal and missing snapshots
    assert.equal(svc.restore("../evil").ok, false);
    assert.equal(svc.restore("19990101-000000").ok, false);
  });
});

test("whitelist allows open login when allowed_users.json is missing/empty, enforces when present, and fails closed when corrupted", () => {
  withTempDir((tmpDir) => {
    const missingPath = path.join(tmpDir, "missing_allowed_users.json");
    assert.deepEqual(readAllowedUsersFromFile(missingPath), []);
    assert.equal(isEmailWhitelistedWithFile("anyone@example.com", missingPath), true);
    assert.equal(isEmailWhitelistedWithFile("", missingPath), false);

    const emptyPath = path.join(tmpDir, "empty.json");
    fs.writeFileSync(emptyPath, "[]", "utf8");
    assert.equal(isEmailWhitelistedWithFile("user@example.com", emptyPath), true);

    const strictPath = path.join(tmpDir, "allowed_users.json");
    fs.writeFileSync(strictPath, JSON.stringify(["Boss@Example.com"]), "utf8");
    assert.equal(isEmailWhitelistedWithFile("boss@example.com", strictPath), true);
    assert.equal(isEmailWhitelistedWithFile("intruder@example.com", strictPath), false);

    const corruptPath = path.join(tmpDir, "corrupt.json");
    fs.writeFileSync(corruptPath, "{ not json", "utf8");
    let loggedErr = false;
    assert.equal(isEmailWhitelistedWithFile("boss@example.com", corruptPath, { onError: () => { loggedErr = true; } }), false);
    assert.equal(loggedErr, true);
  });
});
