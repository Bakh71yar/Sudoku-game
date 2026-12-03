import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCoachContext, coachFallback, requestAiCoach } from "../public/js/coach.js";
import { bestArenaRows, bestDailyRows, calculateScore, todayKey, updateDailyStreak } from "../public/js/progress.js";
import { getLocalResults, getUser, purgeLegacyPasswords, saveLocalResult, saveUser } from "../public/js/storage.js";
import { firebaseConfig } from "../server/config.js";

test("legacy password cleanup keeps profiles and leaves unrelated values untouched", () => {
  const local = new Map([
    ["sudokuUser", JSON.stringify({ id: "email:uid", schemaVersion: 2, xp: 125, password: "legacy-fixture" })],
    ["sudokuAccounts", JSON.stringify({
      "email:uid": { id: "email:uid", xp: 125, password: "legacy-fixture" },
      "email:other": { id: "email:other", xp: 20, password: "another-fixture" },
      "guest:1": { id: "guest:1", xp: 35 },
    })],
    ["other", "preserve me"],
  ]);
  const storage = { getItem: (key) => local.get(key), setItem: (key, value) => local.set(key, value) };
  purgeLegacyPasswords(storage);
  purgeLegacyPasswords(storage);
  assert.equal(JSON.parse(local.get("sudokuUser")).xp, 125);
  assert.equal(JSON.parse(local.get("sudokuAccounts"))["guest:1"].xp, 35);
  assert.equal(local.get("other"), "preserve me");
  assert.doesNotMatch(JSON.stringify([...local]), /password|fixture/);
});

test("profiles tolerate malformed saves and never persist a password", (t) => {
  const local = new Map([["sudokuUser", "{"], ["sudokuAccounts", "broken"]]);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key) => local.get(key), setItem: (key, value) => local.set(key, value) },
  });
  t.after(() => { delete globalThis.localStorage; });
  assert.equal(getUser().method, "guest");
  saveUser({ schemaVersion: 2, id: "email:uid", xp: 90, password: "fixture" });
  assert.equal(getUser().xp, 90);
  assert.doesNotMatch(JSON.stringify([...local]), /password|fixture/);
});

test("UTC streaks are idempotent for the same day and reset across gaps", () => {
  assert.equal(todayKey(new Date("2024-03-01T00:10:00+01:00")), "2024-02-29");
  const user = { streak: 4, lastStreakDate: "2024-02-28" };
  assert.equal(updateDailyStreak(user, "2024-02-29"), 5);
  assert.equal(updateDailyStreak(user, "2024-02-29"), 5);
  assert.equal(updateDailyStreak(user, "2024-03-01"), 6);
  assert.equal(updateDailyStreak(user, "2024-03-03"), 1);
});

test("score rewards harder levels and penalizes hints and mistakes", () => {
  const attempt = { level: "easy", accuracy: 100, seconds: 60, hints: 0, mistakes: 0 };
  const score = calculateScore(attempt);
  assert.ok(calculateScore({ ...attempt, level: "master" }) > score);
  assert.equal(calculateScore({ ...attempt, hints: 1, mistakes: 1 }), score - 63);
  assert.equal(calculateScore({ ...attempt, hints: 50 }), 10);
});

test("daily ranking keeps each player's best accuracy, hint count and time", () => {
  const rows = [
    { userId: "b", accuracy: 90, hints: 0, seconds: 19 },
    { userId: "a", accuracy: 100, hints: 1, seconds: 30 },
    { userId: "a", accuracy: 100, hints: 0, seconds: 40 },
    { userId: "a", accuracy: 100, hints: 0, seconds: 35 },
    { userId: "c", accuracy: 100, hints: 0, seconds: 33 },
  ];
  assert.deepEqual(bestDailyRows(rows), [rows[4], rows[3], rows[0]]);
});

test("daily replays preserve the best stored result while practice keeps the latest", (t) => {
  const local = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key) => local.get(key), setItem: (key, value) => local.set(key, value) },
  });
  t.after(() => { delete globalThis.localStorage; });
  const clean = { userId: "guest:one", date: "2024-02-29", puzzleId: "daily:2024-02-29:v2", accuracy: 100, hints: 0, seconds: 40 };
  saveLocalResult(clean);
  saveLocalResult({ ...clean, accuracy: 95, seconds: 20 });
  assert.deepEqual(getLocalResults(), [clean]);
  const improved = { ...clean, seconds: 30 };
  saveLocalResult(improved);
  const practice = { ...clean, puzzleId: "medium-1", accuracy: 95 };
  saveLocalResult({ ...practice, accuracy: 100 });
  saveLocalResult(practice);
  assert.deepEqual(getLocalResults(), [improved, practice]);
});

test("invalid Firebase configuration never exports server credentials or prevents local mode", () => {
  const web = { apiKey: `AIza${"T".repeat(35)}`, authDomain: "demo-sudoku.firebaseapp.com", projectId: "demo-sudoku", appId: "1:123:web:abc" };
  assert.equal(firebaseConfig("invalid JSON"), null);
  assert.equal(firebaseConfig(JSON.stringify({ ...web, apiKey: "provider-secret-fixture" })), null);
  assert.deepEqual(firebaseConfig(JSON.stringify({ ...web, privateKey: "omitted" })), web);
});

test("Coach context sends only recent moves and selected fields", () => {
  const hints = Array.from({ length: 13 }, (_, cell) => ({ cell, value: "4", explanation: "omit" }));
  const context = buildCoachContext("  Explain this  ", {
    title: "Daily",
    hints,
    mistakes: [{ cell: 8, tried: "6", correct: "2", reason: "omit" }],
    email: "omit",
  }, "Review");
  assert.equal(context.question, "Explain this");
  assert.equal(context.hints.length, 10);
  assert.deepEqual(context.hints[0], { cell: 3, value: "4" });
  assert.deepEqual(context.mistakes, [{ cell: 8, tried: "6", correct: "2" }]);
  assert.doesNotMatch(JSON.stringify(context), /omit|email/);
});

test("Coach client uses only its authenticated same-origin endpoint", async () => {
  const context = { question: "Help" };
  const result = await requestAiCoach(context, {
    getToken: async () => "test-token",
    fetchImpl: async (url, options) => {
      assert.equal(url, "/api/coach");
      assert.equal(options.headers.Authorization, "Bearer test-token");
      assert.deepEqual(JSON.parse(options.body), context);
      return Response.json({ answer: " Check the row. " });
    },
  });
  assert.deepEqual(result, { answer: "Check the row." });
});

test("Coach client returns local fallback states for guests, throttling and network failure", async () => {
  const context = { question: "Help" };
  assert.deepEqual(await requestAiCoach(context, {
    getToken: async () => null,
    fetchImpl: async () => { assert.fail("guest calls must stay local"); },
  }), { status: 401 });
  assert.deepEqual(await requestAiCoach(context, {
    getToken: async () => "test-token",
    fetchImpl: async () => Response.json({}, { status: 429 }),
  }), { status: 429 });
  assert.deepEqual(await requestAiCoach(context, {
    getToken: async () => "test-token",
    fetchImpl: async () => { throw new Error("offline"); },
  }), { status: 503 });
  assert.match(coachFallback(503, "Local advice."), /Local advice\.$/);
});


test("Arena picks each player's strongest row using the same order as the ranking", () => {
  const best = { userId: "a", xp: 900, completed: 3, seconds: 100, accuracy: 98, mistakes: 1 };
  const fast = { ...best, xp: 200, seconds: 10, accuracy: 100 };
  const older = { ...best, completed: 2, seconds: 10 };
  const runnerUp = { ...best, userId: "b", completed: 2 };
  const rows = [best, runnerUp, fast, older];
  assert.deepEqual(bestArenaRows(rows), [best, runnerUp]);
  assert.deepEqual(bestArenaRows(rows.toReversed()), [best, runnerUp]);
});
