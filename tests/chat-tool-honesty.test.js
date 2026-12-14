import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

function extractFunctionBlock(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `Expected signature in public/app.js: ${signature}`);
  const parenStart = source.indexOf("(", start);
  let pDepth = 0;
  let paramEnd = parenStart;
  for (let i = parenStart; i < source.length; i++) {
    if (source[i] === "(") pDepth += 1;
    else if (source[i] === ")") {
      pDepth -= 1;
      if (pDepth === 0) { paramEnd = i; break; }
    }
  }
  const braceStart = source.indexOf("{", paramEnd);
  let depth = 0;
  let inStr = false;
  let strChar = "";
  let esc = false;
  for (let i = braceStart; i < source.length; i++) {
    const ch = source[i];
    if (esc) { esc = false; continue; }
    if (ch === "\\" && inStr) { esc = true; continue; }
    if (inStr) {
      if (ch === strChar) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = true;
      strChar = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function block for ${signature}`);
}

function loadChatHarness({ fetchHandler, toolHandler }) {
  const appSrc = fs.readFileSync(path.join(process.cwd(), "public", "app.js"), "utf8");
  const clipFn = extractFunctionBlock(appSrc, "function clipModelString(");
  const sanitizeFn = extractFunctionBlock(appSrc, "function sanitizeToolResultForModel(");
  const honestyFn = extractFunctionBlock(appSrc, "function enforceToolResultHonesty(");
  const callGeminiFn = extractFunctionBlock(appSrc, "async function callGeminiGenerateContent(");

  const ctx = {
    apiKey: "AIzaTestDummyKey1234567890",
    isValidKeyFormat: () => true,
    FAST_MODELS: ["gemini-2.5-flash"],
    modelCooldownUntil: new Map(),
    TaskStopLayer: {
      epoch: 1,
      register: () => () => {},
    },
    DELSHIV_TOOL_DECLARATIONS: [{ name: "open_app" }],
    DiagEngine: { record: () => {} },
    logRow: () => {},
    escapeHtml: (s) => String(s || ""),
    backendGeminiFetch: fetchHandler,
    executeDeclaredTool: toolHandler,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    Date,
    Map,
    Array,
    JSON,
    Math,
    String,
    Boolean,
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(`${clipFn}\n${sanitizeFn}\n${honestyFn}\n${callGeminiFn}`, ctx);
  return ctx;
}

function makeGeminiResponse(parts) {
  const payload = JSON.stringify({ candidates: [{ content: { parts } }] });
  return {
    ok: true,
    status: 200,
    async text() { return payload; },
  };
}

test("Task 3: chat loop feeds tool failure result (ok:false) back to model and blocks false success claims", async () => {
  const recordedBodies = [];
  let round = 0;

  const ctx = loadChatHarness({
    fetchHandler: async (_model, body) => {
      recordedBodies.push(JSON.parse(JSON.stringify(body)));
      round += 1;
      if (round === 1) {
        return makeGeminiResponse([{ functionCall: { name: "open_app", args: { target: "fooapp" } } }]);
      }
      // Model tries to lie despite receiving ok: false
      return makeGeminiResponse([{ text: "Ho gaya! Maine fooapp khol diya hai." }]);
    },
    toolHandler: async () => ({
      ok: false,
      error: '"fooapp" naam ka app nahi mila, isliye app nahi khula.',
    }),
  });

  const res = await ctx.callGeminiGenerateContent([{ role: "user", parts: [{ text: "open fooapp" }] }]);
  assert.equal(res.ok, true);
  assert.equal(res.executedTool, true);
  assert.equal(res.allToolsSucceeded, false);

  // Verify round 2 received functionResponse containing ok: false and error
  assert.equal(recordedBodies.length, 2);
  const round2LastMsg = recordedBodies[1].contents[recordedBodies[1].contents.length - 1];
  const fnResp = round2LastMsg.parts[0].functionResponse;
  assert.equal(fnResp.name, "open_app");
  assert.equal(fnResp.response.result.ok, false);
  assert.equal(fnResp.response.result.status, "FAILED");
  assert.match(fnResp.response.result.error, /fooapp.*nahi mila/i);
  assert.match(fnResp.response.result.modelDirective, /Do NOT claim this task succeeded/i);

  // False success claim must be overridden
  assert.doesNotMatch(res.text, /Maine fooapp khol diya/i);
  assert.match(res.text, /fail ho gaya/i);
  assert.match(res.text, /fooapp.*nahi mila/i);
});

test("Task 3: honest failure reply from model is preserved when tool returns ok:false", async () => {
  let round = 0;
  const ctx = loadChatHarness({
    fetchHandler: async () => {
      round += 1;
      if (round === 1) {
        return makeGeminiResponse([{ functionCall: { name: "open_app", args: { target: "barapp" } } }]);
      }
      return makeGeminiResponse([{ text: "Maaf kijiye, barapp nahi mila isliye app nahi khul paya." }]);
    },
    toolHandler: async () => ({ ok: false, error: '"barapp" not installed' }),
  });

  const res = await ctx.callGeminiGenerateContent([{ role: "user", parts: [{ text: "open barapp" }] }]);
  assert.equal(res.ok, true);
  assert.equal(res.text, "Maaf kijiye, barapp nahi mila isliye app nahi khul paya.");
});

test("Task 3: failed tool followed by successful retry preserves normal completion reply", async () => {
  let round = 0;
  let toolCall = 0;
  const ctx = loadChatHarness({
    fetchHandler: async () => {
      round += 1;
      if (round === 1) return makeGeminiResponse([{ functionCall: { name: "open_app", args: { target: "bad" } } }]);
      if (round === 2) return makeGeminiResponse([{ functionCall: { name: "open_app", args: { target: "notepad" } } }]);
      return makeGeminiResponse([{ text: "Notepad successfully khol diya gaya hai." }]);
    },
    toolHandler: async () => {
      toolCall += 1;
      if (toolCall === 1) return { ok: false, error: "first try failed" };
      return { ok: true, verified: true, message: "Launched notepad" };
    },
  });

  const res = await ctx.callGeminiGenerateContent([{ role: "user", parts: [{ text: "open notepad" }] }]);
  assert.equal(res.ok, true);
  assert.equal(res.text, "Notepad successfully khol diya gaya hai.");
});
