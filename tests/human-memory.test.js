import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createMemoryDb, grams, sanitizeForMemory } from "../memory-db.js";

async function withTempDb(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-hmem-"));
  const dbPath = path.join(dir, "memory.db");
  const db = createMemoryDb({ dbPath });
  try {
    return await fn({ dir, dbPath, db });
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("grams builds 3-character lowercase slices and handles short strings", () => {
  const g = grams("Delshiv AI");
  assert.equal(g.has("del"), true);
  assert.equal(g.has("els"), true);
  assert.equal(g.has(" ai"), true);
  assert.deepEqual([...grams("ok")], ["ok"]);
  assert.equal(grams("").size, 0);
});

test("recall scores 3-gram match + importance + 7-day recency + 0.3 procedural boost and increments uses", () => {
  withTempDb(({ db }) => {
    const a = db.addMemory({ type: "semantic", text: "User likes dark cyan HUD theme", importance: 0.6 }).item;
    const b = db.addMemory({ type: "procedural", text: "Always verify dark cyan HUD contrast", importance: 0.6 }).item;
    const c = db.addMemory({ type: "episodic", text: "Opened notepad yesterday", importance: 0.9 }).item;

    assert.equal(a.uses, 0);
    const res = db.recall("dark cyan HUD", 2);
    assert.equal(res.items.length, 2);
    // Procedural memory gets +0.3 boost over semantic with identical match & importance
    assert.equal(res.items[0].id, b.id);
    assert.equal(res.items[1].id, a.id);
    assert.match(res.text, /^\[\d+\] \(procedural\)/);

    const listed = db.listMemories(10);
    const bAfter = listed.find((x) => x.id === b.id);
    const cAfter = listed.find((x) => x.id === c.id);
    assert.equal(bAfter.uses, 1);
    assert.equal(cAfter.uses, 0);
  });
});

test("learn adds semantic/episodic/procedural memories, deletes old IDs, and blocks secrets", async () => {
  await withTempDb(async ({ db }) => {
    const oldItem = db.addMemory({ type: "semantic", text: "User uses VS Code light theme", importance: 0.7 }).item;

    const fakeLlm = async () =>
      JSON.stringify({
        delete: [oldItem.id],
        add: [
          { type: "semantic", text: "User prefers dark theme in VS Code", importance: 0.85 },
          { type: "semantic", text: "User OTP is 492817 and password is secret123", importance: 0.9 },
          { type: "episodic", text: "Switched VS Code to dark theme cleanly", importance: 0.6 },
        ],
      });

    const out = await db.learn({
      userText: "Light theme hatao, ab dark theme pasand hai",
      assistantText: "Theek hai, main yaad rakhunga.",
      memoriesText: `[${oldItem.id}] (semantic) ${oldItem.text}`,
      askLlm: fakeLlm,
    });

    assert.equal(out.ok, true);
    assert.equal(out.saved, true);
    assert.deepEqual(out.deleted, [oldItem.id]);
    assert.equal(out.added.length, 2);

    const all = db.listMemories(20);
    assert.equal(all.some((m) => m.id === oldItem.id), false);
    assert.equal(all.some((m) => /OTP|secret123/i.test(m.text)), false);
    assert.equal(all.some((m) => /dark theme in VS Code/i.test(m.text)), true);
  });
});

test("reflect skips < 3 unseen episodic memories, runs atomically at >= 3, and tracks seen", async () => {
  await withTempDb(async ({ db }) => {
    db.addMemory({ type: "episodic", text: "Ran npm test before push - passed", importance: 0.5 });
    db.addMemory({ type: "episodic", text: "Ran npm check before push - passed", importance: 0.5 });

    const skipped = await db.reflect({ askLlm: async () => "{}" });
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.unseenCount, 2);

    const oldRule = db.addMemory({ type: "procedural", text: "Skip tests on quick edits", importance: 0.5 }).item;
    const goodRule = db.addMemory({ type: "procedural", text: "Verify syntax before git push", importance: 0.5 }).item;
    db.addMemory({ type: "episodic", text: "Ran tests after refactor - caught bug", importance: 0.6 });

    const ran = await db.reflect({
      askLlm: async () =>
        JSON.stringify({
          add: [{ text: "Always run npm check and npm test before pushing", importance: 0.9 }],
          update: [{ id: goodRule.id, importance: 0.85 }],
          delete: [oldRule.id],
        }),
    });

    assert.equal(ran.ok, true);
    assert.equal(ran.skipped, false);
    assert.equal(ran.addedCount, 1);
    assert.equal(ran.updatedCount, 1);
    assert.equal(ran.deletedCount, 1);
    assert.equal(ran.markedSeen, 3);

    const all = db.listMemories(20);
    assert.equal(all.some((m) => m.id === oldRule.id), false);
    assert.equal(all.find((m) => m.id === goodRule.id)?.importance, 0.85);
    assert.equal(all.some((m) => /Always run npm check and npm test/i.test(m.text)), true);

    // Second reflect with no new unseen episodic memories must skip
    const second = await db.reflect({ askLlm: async () => "{}" });
    assert.equal(second.skipped, true);
    assert.equal(second.unseenCount, 0);
  });
});

test("forget prunes only >30 day unused low-importance memories and deleteMemory/updateMemory work", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "delshiv-forget-"));
  const dbPath = path.join(dir, "memory.db");
  try {
    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        text TEXT NOT NULL,
        importance REAL NOT NULL,
        last_used REAL NOT NULL,
        uses INTEGER DEFAULT 0
      );
    `);
    const now = Date.now() / 1000;
    const oldTs = now - 35 * 86400;
    raw.prepare("INSERT INTO memory(type, text, importance, last_used, uses) VALUES(?, ?, ?, ?, ?)").run("semantic", "Stale trivial note", 0.2, oldTs, 0);
    raw.prepare("INSERT INTO memory(type, text, importance, last_used, uses) VALUES(?, ?, ?, ?, ?)").run("semantic", "Old but used note", 0.2, oldTs, 2);
    raw.prepare("INSERT INTO memory(type, text, importance, last_used, uses) VALUES(?, ?, ?, ?, ?)").run("semantic", "Old high importance note", 0.8, oldTs, 0);
    raw.close();

    // Opening createMemoryDb automatically runs forget() on startup
    const db = createMemoryDb({ dbPath });
    try {
      const items = db.listMemories(20);
      assert.equal(items.length, 2);
      assert.equal(items.some((m) => m.text === "Stale trivial note"), false);

      const updated = db.updateMemory(items[0].id, { text: "Updated note", importance: 0.95 });
      assert.equal(updated.text, "Updated note");
      assert.equal(updated.importance, 0.95);

      const removed = db.deleteMemory(updated.id);
      assert.equal(removed.id, updated.id);
      assert.equal(db.getMemoryStats().total, 1);
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sanitizeForMemory redacts sensitive API keys", () => {
  const clean = sanitizeForMemory("My key is AIzaSyDummySecretKeyValue1234567890");
  assert.equal(clean.includes("AIzaSyDummySecretKeyValue"), false);
});
