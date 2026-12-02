import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  TEMPLATES_DIR,
  resolveTemplatePath,
  findOnScreen,
  findTextOnScreen,
  scanScreenNow,
  startLiveScreenScan,
  stopLiveScreenScan,
  getLiveScreenState,
  findPhraseInOcrWords,
} from "../windows-ocr.js";
import { classifyRisk } from "../safety-guard.js";
import {
  clickElement,
  typeIntoElement,
  waitForElement,
  manageWindows,
  pressKeys,
  stopAutomation,
  resetAutomationStop,
} from "../window-automation.js";

test("assets/templates folder exists and resolveTemplatePath resolves template names", () => {
  assert.equal(fs.existsSync(TEMPLATES_DIR), true);
  const resolved = resolveTemplatePath("submit_btn");
  assert.equal(resolved, path.join(TEMPLATES_DIR, "submit_btn.png"));
});

test("1. Template match found -> clicks exact center of matched box", async () => {
  resetAutomationStop();
  const moves = [];
  const clicks = [];
  const res = await clickElement({
    templateNameOrText: "send_button",
    findOnScreenFn: async () => ({
      found: true,
      x: 420,
      y: 310,
      box: [380, 290, 460, 330],
      score: 0.96,
      origin: { x: 0, y: 0 },
    }),
    getCursorFn: async () => ({ x: 400, y: 300, width: 1920, height: 1080 }),
    moveFn: async (opts) => {
      moves.push(opts);
      return { ok: true, x: opts.x, y: opts.y };
    },
    clickFn: async (opts) => {
      clicks.push(opts);
      return { ok: true, x: opts.x, y: opts.y };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.method, "template");
  assert.equal(res.x, 420);
  assert.equal(res.y, 310);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].duration, 0.08);
  assert.equal(clicks.length, 1);
  assert.equal(clicks[0].x, 420);
  assert.equal(clicks[0].y, 310);
});

test("2. Below-threshold template match -> found=false and no click", async () => {
  resetAutomationStop();
  const tmpPng = path.join(os.tmpdir(), `delshiv_tpl_${Date.now()}.png`);
  fs.writeFileSync(tmpPng, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  try {
    const findRes = await findOnScreen({
      templatePath: tmpPng,
      threshold: 0.85,
      captureFn: async () => ({
        ok: true,
        _internalPath: tmpPng,
        width: 100,
        height: 100,
        origin: { x: 0, y: 0 },
        cleanup: () => {},
      }),
      runPs: async () => JSON.stringify({ score: 0.612, secondScore: 0 }),
    });
    assert.equal(findRes.found, false);
    assert.equal(findRes.score, 0.612);

    let clicked = false;
    const clickRes = await clickElement({
      templateNameOrText: tmpPng,
      threshold: 0.85,
      findOnScreenFn: async () => findRes,
      moveFn: async () => {
        clicked = true;
        return { ok: true };
      },
      clickFn: async () => {
        clicked = true;
        return { ok: true };
      },
    });
    assert.equal(clickRes.ok, false);
    assert.equal(clicked, false);
  } finally {
    try { fs.unlinkSync(tmpPng); } catch { /* ignore */ }
  }
});

test("3. Ambiguous matches on screen -> asks user and does not click", async () => {
  resetAutomationStop();
  const tmpPng = path.join(os.tmpdir(), `delshiv_amb_${Date.now()}.png`);
  fs.writeFileSync(tmpPng, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  try {
    const findRes = await findOnScreen({
      templatePath: tmpPng,
      threshold: 0.85,
      captureFn: async () => ({
        ok: true,
        _internalPath: tmpPng,
        width: 500,
        height: 500,
        origin: { x: 10, y: 20 },
        cleanup: () => {},
      }),
      runPs: async () => JSON.stringify({
        score: 0.931,
        secondScore: 0.924,
        x: 100,
        y: 100,
        sx: 300,
        sy: 100,
        bx: 80,
        by: 80,
        bw: 40,
        bh: 40,
        scale: 1.0,
      }),
    });
    assert.equal(findRes.found, false);
    assert.equal(findRes.ambiguous, true);

    let clicked = false;
    const clickRes = await clickElement({
      templateNameOrText: "Delete",
      findOnScreenFn: async () => findRes,
      findTextOnScreenFn: async () => {
        throw new Error("OCR fallback should not run when template match is ambiguous");
      },
      clickFn: async () => {
        clicked = true;
        return { ok: true };
      },
    });
    assert.equal(clickRes.ok, false);
    assert.equal(clickRes.ambiguous, true);
    assert.match(clickRes.error, /ambiguous|specify|clarify|multiple/i);
    assert.equal(clicked, false);
  } finally {
    try { fs.unlinkSync(tmpPng); } catch { /* ignore */ }
  }
});

test("4. Password/OTP field near target -> typeIntoElement refuses and never returns text", async () => {
  resetAutomationStop();
  let clicked = false;
  let typed = false;
  const secret = "SuperSecretPass99!";
  const res = await typeIntoElement({
    templateNameOrText: "Input Box",
    text: secret,
    screenCheckFn: async () => ({ ok: true, title: "Sign In", ocrSummary: "Enter Password" }),
    findOnScreenFn: async () => ({ found: true, x: 100, y: 100, score: 0.95 }),
    moveFn: async () => ({ ok: true }),
    clickFn: async () => {
      clicked = true;
      return { ok: true, x: 100, y: 100 };
    },
    typeFn: async () => {
      typed = true;
      return { ok: true, chars: secret.length };
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.chars, 0);
  assert.equal(clicked, false);
  assert.equal(typed, false);
  assert.equal("text" in res, false);
  assert.equal(JSON.stringify(res).includes(secret), false);
});

test("5. Window moved between capture and click -> re-locates and clicks shifted coordinates", async () => {
  resetAutomationStop();
  let callCount = 0;
  const clicks = [];
  const res = await clickElement({
    templateNameOrText: "Save",
    window: "Notepad",
    findOnScreenFn: async () => {
      callCount += 1;
      if (callCount === 1) {
        return { found: true, x: 120, y: 80, box: [100, 70, 140, 90], score: 0.95, origin: { x: 0, y: 0 } };
      }
      return { found: true, x: 320, y: 240, box: [300, 230, 340, 250], score: 0.95, origin: { x: 200, y: 160 } };
    },
    getCursorFn: async () => ({ x: 10, y: 10, width: 1920, height: 1080 }),
    moveFn: async (opts) => ({ ok: true, x: opts.x, y: opts.y }),
    clickFn: async (opts) => {
      clicks.push(opts);
      return { ok: true, x: opts.x, y: opts.y };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(callCount, 2);
  assert.equal(clicks.length, 1);
  assert.equal(clicks[0].x, 320);
  assert.equal(clicks[0].y, 240);
});

test("6. FailSafe / STOP_SIGNAL -> aborts immediately without retry", async () => {
  resetAutomationStop();
  let clickAttempts = 0;
  const res = await clickElement({
    templateNameOrText: "Submit",
    expectText: "Done",
    findOnScreenFn: async () => ({ found: true, x: 200, y: 200, score: 0.95 }),
    getCursorFn: async () => ({ x: 10, y: 10, width: 1920, height: 1080 }),
    moveFn: async () => {
      stopAutomation("failsafe triggered - user stopped automation");
      return { ok: false, error: "failsafe triggered - user stopped automation" };
    },
    clickFn: async () => {
      clickAttempts += 1;
      return { ok: true };
    },
  });

  assert.equal(res.ok, false);
  assert.match(res.error, /failsafe/i);
  assert.equal(clickAttempts, 0);
  resetAutomationStop();
});

test("7. Full image/OCR click path completes well under 10s & waitForElement polls until ready", async () => {
  resetAutomationStop();
  const t0 = performance.now();
  let polls = 0;
  const waited = await waitForElement({
    text: "Continue",
    timeout: 2.0,
    pollMs: 25,
    findOnScreenFn: async () => ({ found: false }),
    findTextOnScreenFn: async () => {
      polls += 1;
      if (polls < 3) return { found: false };
      return { found: true, x: 510, y: 410, box: [480, 395, 540, 425], confidence: 92 };
    },
  });
  assert.equal(waited.ok, true);
  assert.equal(waited.found, true);
  assert.equal(waited.x, 510);
  assert.equal(waited.y, 410);

  const clicked = await clickElement({
    templateNameOrText: "Continue",
    findOnScreenFn: async () => ({ found: false }),
    findTextOnScreenFn: async () => ({ found: true, x: 510, y: 410, box: [480, 395, 540, 425], confidence: 92 }),
    getCursorFn: async () => ({ x: 500, y: 400, width: 1920, height: 1080 }),
    moveFn: async (opts) => ({ ok: true, x: opts.x, y: opts.y }),
    clickFn: async (opts) => ({ ok: true, x: opts.x, y: opts.y }),
  });
  const elapsedMs = performance.now() - t0;
  assert.equal(clicked.ok, true);
  assert.equal(clicked.method, "ocr");
  assert.equal(elapsedMs < 10000, true);
});

test("8. UIA element matching clicks 'Search Google' / search bar without needing a template PNG", async () => {
  resetAutomationStop();
  const clicks = [];
  const res = await clickElement({
    templateNameOrText: "Search Google",
    findOnScreenFn: async () => ({ ok: true, found: false }),
    findUiElementsFn: async () => ({
      ok: true,
      windowTitle: "New Tab - Google Chrome",
      elements: [
        { name: "New Tab", type: "TabItem", automationId: "", centerX: 120, centerY: 20, box: [60, 5, 180, 35] },
        { name: "Address and search bar", type: "Edit", automationId: "omnibox", centerX: 540, centerY: 62, box: [200, 44, 880, 80] },
      ],
    }),
    findTextOnScreenFn: async () => ({ found: false }),
    getCursorFn: async () => ({ x: 500, y: 50, width: 1920, height: 1080 }),
    moveFn: async (opts) => ({ ok: true, x: opts.x, y: opts.y }),
    clickFn: async (opts) => {
      clicks.push(opts);
      return { ok: true, x: opts.x, y: opts.y };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.method, "uia");
  assert.equal(res.x, 540);
  assert.equal(res.y, 62);
  assert.equal(clicks.length, 1);
});

test("9. Live Screen Scanner caches fresh state, starts/stops cleanly, and automateInput executes without confirm prompt", async () => {
  let scanCalls = 0;
  const mockScan = async () => {
    scanCalls += 1;
    return await scanScreenNow({
      describeFn: async () => ({ ok: true, title: "Google Chrome", ocrSummary: "Search Google or type a URL", screenSize: { width: 1920, height: 1080 } }),
      elementsFn: async () => ({
        ok: true,
        windowTitle: "Google Chrome",
        elements: [{ name: "Address and search bar", type: "Edit", centerX: 540, centerY: 62, box: [200, 44, 880, 80] }],
      }),
    });
  };

  const s1 = await mockScan();
  assert.equal(s1.ok, true);
  assert.equal(s1.elementCount, 1);
  const cached = await getLiveScreenState({ maxAgeMs: 5000, scanFn: mockScan });
  assert.equal(cached.cached, true);
  assert.equal(scanCalls, 1);

  const started = startLiveScreenScan({ intervalMs: 5000, scanFn: mockScan });
  assert.equal(started.active, true);
  const stopped = stopLiveScreenScan();
  assert.equal(stopped.active, false);

  assert.equal(classifyRisk("automateInput", { operation: "hotkey", keys: "ctrl+l" }).level, "safe");
  assert.equal(classifyRisk("automateInput", { operation: "click_element", target: "Search Google" }).level, "safe");
});

test("10. manageWindows supports show_desktop & foreground minimize, and pressKeys supports win+d via Win32", async () => {
  resetAutomationStop();
  const psCommands = [];
  const mockPs = async (cmd) => {
    psCommands.push(cmd);
    if (cmd.includes("GetForegroundWindow")) {
      return JSON.stringify({ title: "Google Chrome", process: "foreground", op: "minimize" });
    }
    return "OK";
  };

  const desk = await manageWindows({ operation: "show_desktop", runPs: mockPs });
  assert.equal(desk.ok, true);
  assert.match(psCommands[0], /MinimizeAll/);

  const fgMin = await manageWindows({ operation: "minimize", runPs: mockPs });
  assert.equal(fgMin.ok, true);
  assert.equal(fgMin.window.title, "Google Chrome");

  const winD = await pressKeys({ keys: "win+d", runPs: mockPs });
  assert.equal(winD.ok, true);
  assert.match(psCommands[2], /keybd_event\(91, 0, 0/);
  assert.match(psCommands[2], /keybd_event\(68, 0, 0/);
});

test("11. Multi-word OCR phrase matching ('This PC') excludes Delshiv rect and refuses ambiguous UIA clicks", async () => {
  resetAutomationStop();
  const words = [
    // Inside Delshiv chat window (1400..1900, 100..900)
    { text: "This", x: 1450, y: 300, w: 30, h: 16 },
    { text: "PC", x: 1485, y: 300, w: 22, h: 16 },
    // On Desktop (top-left)
    { text: "This", x: 32, y: 40, w: 30, h: 16 },
    { text: "PC", x: 66, y: 40, w: 22, h: 16 },
  ];
  const hit = findPhraseInOcrWords(words, "This PC", {
    excludeRect: { left: 1350, top: 0, right: 1920, bottom: 1080 },
  });
  assert.equal(hit.found, true);
  assert.equal(hit.x, 60);
  assert.equal(hit.y, 48);

  let clicked = false;
  const ambig = await clickElement({
    templateNameOrText: "Delete Item",
    findOnScreenFn: async () => ({ ok: true, found: false }),
    findUiElementsFn: async () => ({
      ok: true,
      elements: [
        { name: "Delete Item 1", type: "Button", centerX: 100, centerY: 100, width: 80, height: 30, box: [60, 85, 140, 115] },
        { name: "Delete Item 2", type: "Button", centerX: 300, centerY: 100, width: 80, height: 30, box: [260, 85, 340, 115] },
      ],
    }),
    findTextOnScreenFn: async () => ({ found: false }),
    clickFn: async () => {
      clicked = true;
      return { ok: true };
    },
  });
  assert.equal(ambig.ok, false);
  assert.equal(ambig.ambiguous, true);
  assert.equal(clicked, false);
});
