import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  moveMouse,
  typeText,
  stopAutomation,
  resetAutomationStop,
} from "../window-automation.js";
import {
  describeScreen,
  findOnScreen,
  maskSensitiveOcr,
} from "../windows-ocr.js";

test("moveMouse clamps out-of-bounds coordinates to screen size without moving real mouse", async () => {
  resetAutomationStop();
  const mockCursor = async () => ({ x: 500, y: 500, width: 1920, height: 1080 });
  const mockPs = async () => "OK";

  const res = await moveMouse({
    x: -250,
    y: 9999,
    duration: 0.3,
    runPs: mockPs,
    getCursorFn: mockCursor,
  });
  assert.equal(res.ok, true);
  assert.equal(res.x, 0);
  assert.equal(res.y, 1079);
});

test("typeText refuses when password/OTP/PIN/card field check is positive", async () => {
  resetAutomationStop();
  const res = await typeText({
    text: "mysecret123",
    runPs: async () => { throw new Error("Should not execute PowerShell on password field"); },
    screenCheckFn: async () => ({ ok: true, title: "Sign in - Enter Password", ocrSummary: "Password field" }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.chars, 0);
  assert.match(res.error, /password|otp|pin|card/i);
});

test("findOnScreen returns found=false when match score is below threshold", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-tpl-"));
  const tplPath = path.join(tmpDir, "btn.png");
  const scrPath = path.join(tmpDir, "scr.png");
  // Minimal valid 1x1 PNG bytes
  const png1x1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
  );
  fs.writeFileSync(tplPath, png1x1);
  fs.writeFileSync(scrPath, png1x1);

  try {
    // Use real template file + mock captureFn pointing to scrPath; 1x1 template >= 1x1 screen yields score 0
    const res = await findOnScreen({
      templatePath: tplPath,
      threshold: 0.85,
      captureFn: async () => ({ ok: true, _internalPath: scrPath, width: 1, height: 1, cleanup: () => {} }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.found, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("STOP_SIGNAL halts automation action immediately", async () => {
  stopAutomation("user pressed stop");
  try {
    const mv = await moveMouse({ x: 100, y: 100, runPs: async () => "OK" });
    assert.equal(mv.ok, false);
    assert.match(mv.error, /stop/i);

    const tp = await typeText({ text: "hello", runPs: async () => "" });
    assert.equal(tp.ok, false);
    assert.match(tp.error, /stop/i);
  } finally {
    resetAutomationStop();
  }
});

test("describeScreen output is under 500 characters and masks 13+ digit card/account numbers", async () => {
  const longOcr = "Account 4532019283746512 Balance OK " + "word ".repeat(120);
  const masked = maskSensitiveOcr(longOcr);
  assert.equal(/\d{12,}/.test(masked), false);

  const res = await describeScreen({
    windowTitleFn: async () => "Delshiv Test Window",
    captureFn: async () => ({ ok: true, _internalPath: "mock.png", width: 1920, height: 1080, cleanup: () => {} }),
    ocrFn: async () => ({ ok: true, text: longOcr }),
    elementsFn: async () => ({ ok: true, count: 7, elements: [] }),
  });
  assert.equal(res.ok, true);
  assert.ok(res.summary.length > 0 && res.summary.length < 500);
  assert.equal(/\d{13,}/.test(res.summary), false);
  assert.match(res.summary, /\[MASKED_NUMBER\]/);
});
