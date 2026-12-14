import assert from "node:assert/strict";
import test from "node:test";
import {
  RULES,
  STYLE,
  buildMindPrompt,
  createMind,
  createMindTracker,
  detectFlags,
  detectMood,
  detectTopic,
} from "../delshiv-mind.js";

test("delshiv-mind detects moods, topics, and flags across Hindi/Hinglish/English", () => {
  assert.equal(detectMood("aaj bahut tension aur stress hai"), "stressed");
  assert.equal(detectMood("aaj bahut kaam tha"), "tired");
  assert.equal(detectMood("main bahut khush hoon aaj"), "happy");
  assert.equal(detectMood("seene mein dard ho raha hai"), "emergency");
  assert.equal(detectMood("jeena nahi chahta"), "crisis");
  assert.equal(detectMood("sab normal chal raha hai"), "normal");

  assert.equal(detectTopic("react function mein error bug aa raha hai"), "code");
  assert.equal(detectTopic("youtube thumbnail design karna hai"), "youtube");
  assert.equal(detectFlags("shukriya bhai").thanked, true);
  assert.equal(detectFlags("abhi chup raho").stop, true);
});

test("createMind respects priority, cooldowns, focusMode, maxPerDay, mute, and memory prompt", async () => {
  let fakeNow = new Date(2026, 11, 14, 14, 0, 0).getTime(); // 2 PM
  let ctx = { mood: "normal", activeMin: 95, idleMin: 0, memoryText: "- User prefers dark mode", focusMode: false };
  const spoken = [];

  const mind = createMind({
    now: () => fakeNow,
    gapMin: 15,
    maxPerDay: 2,
    getContext: async () => ctx,
    speak: async (say, ruleId, meta) => {
      spoken.push({ say, ruleId, meta });
    },
  });

  // 1. Focus mode suppresses normal rules
  ctx.focusMode = true;
  assert.equal(await mind.tick(), null);
  assert.equal(spoken.length, 0);

  // 2. Crisis overrides focusMode (urgent >= 99)
  ctx.mood = "crisis";
  const crisisId = await mind.tick();
  assert.equal(crisisId, "crisis");
  assert.equal(spoken.length, 1);
  assert.match(spoken[0].meta.prompt, /Tele-MANAS 14416/);
  assert.match(spoken[0].meta.prompt, /User prefers dark mode/);
  assert.equal(spoken[0].meta.style, STYLE);

  // 3. Normal mode after gap fires break rule (pri 50)
  ctx.focusMode = false;
  ctx.mood = "normal";
  fakeNow += 16 * 60 * 1000;
  const secondId = await mind.tick();
  assert.equal(secondId, "break");
  assert.equal(spoken.length, 2);

  // 4. maxPerDay reached -> no further non-urgent speech
  ctx.battery = 10;
  ctx.charging = false;
  fakeNow += 20 * 60 * 1000;
  assert.equal(await mind.tick(), null);
  assert.equal(spoken.length, 2);

  // 5. Next day resets count, but mute() blocks non-urgent
  fakeNow += 24 * 60 * 60 * 1000;
  mind.mute(true, 30);
  assert.equal(await mind.tick(), null);
  mind.mute(false);
  assert.equal(await mind.tick(), "battery");
});

test("createMindTracker tracks session activation, repeat asks, and tool errors", () => {
  let fakeNow = 1_000_000;
  const tracker = createMindTracker({ now: () => fakeNow });
  tracker.setActive(true);
  assert.equal(tracker.isActive(), true);

  tracker.onUserMessage("python code error aa raha hai");
  tracker.onUserMessage("python code error aa raha hai");
  tracker.onUserMessage("python code error aa raha hai");
  tracker.onToolResult({ ok: false });
  tracker.onToolResult({ ok: false });

  fakeNow += 25 * 60 * 1000;
  const ctx = tracker.buildContext();
  assert.equal(ctx.topic, "code");
  assert.equal(ctx.repeatAsk, 2);
  assert.equal(ctx.lastToolFailed, true);
  assert.equal(ctx.errorCount, 2);
  assert.equal(ctx.activeMin, 25);
  assert.ok(RULES.length > 200);

  const p = buildMindPrompt({ say: "Test", ruleId: "test-1", cat: "humor", memoryText: "Loves chai", context: ctx });
  assert.match(p, /Loves chai/);
  assert.match(p, /rule="test-1"/);
});
