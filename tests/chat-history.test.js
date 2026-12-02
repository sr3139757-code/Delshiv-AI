import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createMemoryDb } from "../memory-db.js";

test("SQLite chat history: listChatSessions, getSessionMessages & deleteChatSession", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-chathist-"));
  const dbPath = path.join(tmpDir, "test_memory.db");
  const db = createMemoryDb({ dbPath });

  try {
    db.saveMessage({ sessionId: "sess_alpha", role: "user", text: "Desktop par kitni files hain?" });
    db.saveMessage({ sessionId: "sess_alpha", role: "model", text: "Desktop par 5 files aur 2 folders hain." });
    db.saveMessage({ sessionId: "sess_beta", role: "user", text: "Open VS Code and GitHub" });
    db.saveMessage({ sessionId: "sess_beta", role: "model", text: "Opened VS Code and GitHub." });

    const sessions = db.listChatSessions(20);
    assert.equal(sessions.length, 2);
    assert.equal(sessions[0].sessionId, "sess_beta");
    assert.equal(sessions[0].messageCount, 2);
    assert.match(sessions[0].title, /Open VS Code/);

    const alphaMsgs = db.getSessionMessages("sess_alpha");
    assert.equal(alphaMsgs.length, 2);
    assert.equal(alphaMsgs[0].role, "user");
    assert.equal(alphaMsgs[1].role, "model");

    const delRes = db.deleteChatSession("sess_alpha");
    assert.equal(delRes.ok, true);
    assert.equal(delRes.deletedMessages, 2);

    const remaining = db.listChatSessions(20);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].sessionId, "sess_beta");
    assert.equal(db.getSessionMessages("sess_alpha").length, 0);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("parseHostCommandIntent routes Hindi/English chat history commands to manageChatHistory", () => {
  const html = fs.readFileSync(path.resolve("public/index.html"), "utf-8");
  const mapMatch = html.match(/const HINDI_APP_MAP\s*=\s*\{[\s\S]*?\};/);
  const fnMatch = html.match(/function parseHostCommandIntent\(userText\)\s*\{[\s\S]*?\n    \}/);
  assert.ok(mapMatch && fnMatch, "Expected HINDI_APP_MAP and parseHostCommandIntent in public/index.html");

  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${mapMatch[0]}\n${fnMatch[0]}`, ctx);

  const firstChat = ctx.parseHostCommandIntent("अब एक काम करो फर् स्ट चैट ओपन करो");
  assert.equal(firstChat?.tool, "manageChatHistory");
  assert.equal(firstChat?.operation, "open");
  assert.equal(firstChat?.index, 1);

  const secondChat = ctx.parseHostCommandIntent("second chat kholo");
  assert.equal(secondChat?.tool, "manageChatHistory");
  assert.equal(secondChat?.operation, "open");
  assert.equal(secondChat?.index, 2);

  const histPanel = ctx.parseHostCommandIntent("chat history dikhao");
  assert.equal(histPanel?.tool, "manageChatHistory");
  assert.equal(histPanel?.operation, "list");

  const newChat = ctx.parseHostCommandIntent("new chat start karo");
  assert.equal(newChat?.tool, "manageChatHistory");
  assert.equal(newChat?.operation, "new_chat");

  const external = ctx.parseHostCommandIntent("whatsapp me first chat open karo");
  assert.notEqual(external?.tool, "manageChatHistory");
});
