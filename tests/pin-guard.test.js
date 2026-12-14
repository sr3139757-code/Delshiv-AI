import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createPinGuard } from "../pin-guard.js";

function withTempPinFile(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-pin-"));
  const filePath = path.join(dir, "pin_lock.json");
  try {
    return fn({ dir, filePath });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("unconfigured pinGuard starts disabled and unlocked", () => {
  withTempPinFile(({ filePath }) => {
    const guard = createPinGuard({ filePath });
    const st = guard.status();
    assert.equal(st.enabled, false);
    assert.equal(st.disabledByUser, false);
    assert.equal(st.unlocked, true);
    assert.equal(guard.needsUnlock(), false);
    assert.equal(guard.verify("anything"), true);
  });
});

test("setPin validates format, persists salted scrypt hash without plaintext, and reloads locked", () => {
  withTempPinFile(({ filePath }) => {
    const guard = createPinGuard({ filePath });

    for (const bad of ["123", "123456789", "abcd", ""]) {
      assert.throws(() => guard.setPin(bad), /4 to 8 digits/i);
    }

    const res = guard.setPin("654321");
    assert.equal(res.enabled, true);

    const raw = fs.readFileSync(filePath, "utf-8");
    assert.equal(raw.includes("654321"), false);
    const parsed = JSON.parse(raw);
    assert.equal(parsed.enabled, true);
    assert.ok(typeof parsed.salt === "string" && parsed.salt.length >= 16);
    assert.match(parsed.hash, /^[0-9a-f]{64}$/i);

    const reloaded = createPinGuard({ filePath });
    assert.equal(reloaded.status().enabled, true);
    assert.equal(reloaded.needsUnlock(), true);
  });
});

test("unlockSession persists across lock check until lockNow, and 5 wrong attempts trigger lockout", () => {
  withTempPinFile(({ filePath }) => {
    const guard = createPinGuard({ filePath });
    guard.setPin("654321");
    guard.lockNow();
    assert.equal(guard.needsUnlock(), true);

    assert.equal(guard.verify("654321"), true);
    assert.equal(guard.unlockSession(), true);
    assert.equal(guard.needsUnlock(), false);
    assert.equal(guard.status().unlocked, true);
    assert.match(guard.status().message, /unlocked for this session/i);

    guard.lockNow();
    assert.equal(guard.needsUnlock(), true);
    assert.equal(guard.status().unlocked, false);

    for (let i = 0; i < 5; i++) {
      assert.equal(guard.verify("000000"), false);
    }
    assert.throws(() => guard.verify("000000"), /Too many incorrect PIN attempts/i);
    assert.ok(guard.status().lockoutRemainingSec > 0);
  });
});

test("disable requires PIN when locked and succeeds without re-entry when session-unlocked", () => {
  withTempPinFile(({ filePath }) => {
    const guard = createPinGuard({ filePath });
    guard.setPin("654321");
    guard.lockNow();

    assert.throws(() => guard.disable("000000"), /Current PIN required/i);
    const disabledLocked = guard.disable("654321");
    assert.equal(disabledLocked.enabled, false);
    assert.equal(disabledLocked.disabledByUser, true);
    assert.equal(JSON.parse(fs.readFileSync(filePath, "utf-8")).enabled, false);
    assert.equal(JSON.parse(fs.readFileSync(filePath, "utf-8")).disabledByUser, true);

    const reloadedDisabled = createPinGuard({ filePath });
    assert.equal(reloadedDisabled.status().enabled, false);
    assert.equal(reloadedDisabled.status().disabledByUser, true);

    guard.setPin("654321");
    assert.equal(guard.status().disabledByUser, false);
    guard.lockNow();
    assert.equal(guard.verify("654321"), true);
    assert.equal(guard.unlockSession(), true);
    const disabledSession = guard.disable();
    assert.equal(disabledSession.enabled, false);
    assert.equal(disabledSession.disabledByUser, true);
    assert.equal(guard.needsUnlock(), false);
  });
});

test("corrupted pin_lock.json fails closed", () => {
  withTempPinFile(({ filePath }) => {
    fs.writeFileSync(filePath, "{ invalid json", "utf-8");
    const invalidJsonGuard = createPinGuard({ filePath });
    assert.equal(invalidJsonGuard.status().enabled, true);
    assert.equal(invalidJsonGuard.status().corrupted, true);
    assert.equal(invalidJsonGuard.needsUnlock(), true);
    assert.throws(() => invalidJsonGuard.verify("123456"), /corrupted/i);

    fs.writeFileSync(filePath, JSON.stringify({ enabled: true, salt: "short", hash: "bad" }), "utf-8");
    const badSchemaGuard = createPinGuard({ filePath });
    assert.equal(badSchemaGuard.status().enabled, true);
    assert.equal(badSchemaGuard.status().corrupted, true);
    assert.equal(badSchemaGuard.needsUnlock(), true);
    assert.throws(() => badSchemaGuard.verify("123456"), /corrupted/i);
  });
});
