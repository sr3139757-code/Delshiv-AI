import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBm25Index, tokenJaccard, tokenizeForRank } from "../src/memory/bm25.js";
import { findDuplicateGroups, reinforcedImportance } from "../src/memory/consolidate.js";

test("tokenizer keeps Latin, Devanagari and Urdu tokens and drops single characters", () => {
  assert.deepEqual(tokenizeForRank("Shivam ka channel: The Sadhu Trader"), ["shivam", "ka", "channel", "the", "sadhu", "trader"]);
  assert.ok(tokenizeForRank("नमस्ते दोस्त").length === 2);
  assert.ok(tokenizeForRank("میرا نام شیوم ہے").includes("شیوم"));
});

test("BM25 ranks the document with the rare query term above common-term matches", () => {
  const idx = buildBm25Index([
    { id: 1, text: "user likes tea in the morning" },
    { id: 2, text: "user has a cat named Biscuit" },
    { id: 3, text: "user works on the delshiv project" },
  ]);
  const s = idx.score("Biscuit cat");
  assert.equal(s.get(2), 1);
  assert.ok(!s.has(3));
});

test("BM25 returns empty for unknown query terms and normalises scores to [0,1]", () => {
  const idx = buildBm25Index([
    { id: "a", text: "stock market basics and share listing" },
    { id: "b", text: "share price chart reading" },
  ]);
  assert.equal(idx.score("zebra").size, 0);
  for (const v of idx.score("share market").values()) {
    assert.ok(v > 0 && v <= 1);
  }
});

test("BM25 favours shorter documents when term frequency is equal", () => {
  const idx = buildBm25Index([
    { id: "long", text: "delshiv memory project notes about voice tools screen automation reminders calendar weather news music search files" },
    { id: "short", text: "delshiv memory note" },
  ]);
  const s = idx.score("delshiv");
  assert.ok(s.get("short") > s.get("long"));
});

test("tokenJaccard is 1 for identical meaning-words and 0 for disjoint text", () => {
  assert.equal(tokenJaccard("likes green tea", "green tea likes"), 1);
  assert.equal(tokenJaccard("cat sleeps", "stock market"), 0);
});

test("findDuplicateGroups keeps the most important fact and marks the rephrasings for removal", () => {
  const facts = [
    { id: 1, fact: "Shivam likes green tea in the morning", importance: 3, access_count: 1, created_at: "2026-11-01" },
    { id: 2, fact: "Shivam likes green tea in the morning.", importance: 5, access_count: 0, created_at: "2026-11-02" },
    { id: 3, fact: "Shivam owns a Delshiv project folder", importance: 4, access_count: 2, created_at: "2026-11-03" },
  ];
  const groups = findDuplicateGroups(facts);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].keep, 2);
  assert.deepEqual(groups[0].drop, [1]);
});

test("findDuplicateGroups returns nothing when all facts are distinct", () => {
  const groups = findDuplicateGroups([
    { id: 1, fact: "cat sleeps all day", importance: 3 },
    { id: 2, fact: "stock market opens at nine", importance: 3 },
  ]);
  assert.deepEqual(groups, []);
});

test("reinforcedImportance rises by one only after repeated recall and never exceeds five", () => {
  assert.equal(reinforcedImportance(3, { recalledCount: 2 }), 3);
  assert.equal(reinforcedImportance(3, { recalledCount: 6 }), 4);
  assert.equal(reinforcedImportance(5, { recalledCount: 50 }), 5);
  assert.equal(reinforcedImportance(undefined, { recalledCount: 0 }), 3);
});
