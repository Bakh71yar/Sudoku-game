import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createCoachHandler } from "../server/coach.js";

// Hardcode loopback/demo endpoints so these checks cannot target hosted user data.
const auth = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:";
const database = "http://127.0.0.1:8080/v1/projects/demo-sudoku/databases/(default)/documents";
const documentRoot = "projects/demo-sudoku/databases/(default)/documents";
const options = (token) => ({
  "Content-Type": "application/json",
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

async function authenticate(operation, fields, status = 200) {
  const response = await fetch(`${auth}${operation}?key=demo`, {
    method: "POST",
    headers: options(),
    body: JSON.stringify({ ...fields, returnSecureToken: true }),
  });
  assert.equal(response.status, status, `Auth emulator ${operation}`);
  return response.json();
}

async function write(path, fields, token) {
  const response = await fetch(`${database}:commit`, {
    method: "POST",
    headers: options(token),
    body: JSON.stringify({
      writes: [{
        update: { name: `${documentRoot}/${path}`, fields },
        updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
      }],
    }),
  });
  await response.body?.cancel();
  return response.status;
}

async function read(path, token) {
  const response = await fetch(`${database}/${path}`, { headers: options(token) });
  await response.body?.cancel();
  return response.status;
}

const str = (stringValue) => ({ stringValue });
const int = (value) => ({ integerValue: String(value) });
const map = { mapValue: { fields: {} } };
const emailDetails = { email: `${randomUUID()}@example.test`, password: randomUUID() };
const registered = await authenticate("signUp", emailDetails);
const owner = await authenticate("signInWithPassword", emailDetails);
assert.equal(owner.localId, registered.localId, "password sign-in returns the registered user");
await authenticate("signInWithPassword", { ...emailDetails, password: randomUUID() }, 400);
const other = await authenticate("signUp", { email: `${randomUUID()}@example.test`, password: randomUUID() });
const anonymous = await authenticate("signUp", {});
const google = await authenticate("signInWithIdp", {
  requestUri: "http://127.0.0.1:9099",
  postBody: new URLSearchParams({
    providerId: "google.com",
    id_token: JSON.stringify({ sub: randomUUID(), email: `${randomUUID()}@example.test`, email_verified: true }),
  }).toString(),
});

const id = `email:${owner.localId}`;
const profilePath = `profiles/${id}`;
const profile = {
  id: str(id), name: str("Player"), city: str("Almaty"), method: str("email"), avatarId: str("mint"),
  pro: { booleanValue: false }, proSource: str(""), proTrialUntil: str(""), lastStreakDate: str(""),
  completedPuzzles: map, cleanNoHintPuzzles: map, dailyStats: map, dailyAiUsage: map,
  dailyHintUsage: map, dailyPuzzlePlays: map, xp: int(0), completed: int(0), averageSeconds: int(0),
  totalSeconds: int(0), accuracy: int(0), streak: int(0),
};
assert.equal(await write(profilePath, profile, owner.idToken), 200, "owner creates profile");
assert.equal(await read(profilePath, owner.idToken), 200, "owner reads profile");
assert.equal(await read(profilePath, other.idToken), 403, "other user cannot read profile");
assert.equal(await read(profilePath), 403, "guest cannot read profile");
assert.equal(await write(profilePath, { ...profile, xp: int(42) }, owner.idToken), 200, "owner updates progress");
assert.equal(await write(profilePath, { ...profile, password: str("fixture") }, owner.idToken), 403, "reject password field");
assert.equal(await write(profilePath, profile, other.idToken), 403, "other user cannot update profile");
const googleId = `google:${google.localId}`;
const googlePath = `profiles/${googleId}`;
assert.equal(await write(googlePath, { ...profile, id: str(googleId), method: str("google") }, google.idToken), 200, "Google user creates profile");
assert.equal(await read(googlePath, google.idToken), 200, "Google user reads profile");
assert.equal(await read(`profiles/email:${google.localId}`, google.idToken), 403, "profile provider must match the session");
assert.equal(await read(googlePath, anonymous.idToken), 403, "anonymous account cannot read profile");

const date = "2024-02-29";
const puzzleId = `daily:${date}:v2`;
const resultPath = `leaderboardResults/${date}_${puzzleId}_${id}`;
const result = {
  userId: str(id), date: str(date), puzzleId: str(puzzleId), level: str("medium"),
  name: str("Player"), city: str("Almaty"), seconds: int(120), mistakes: int(1),
  hints: int(0), accuracy: int(95), score: int(460), xp: int(460),
};
assert.equal(await write(resultPath, result, owner.idToken), 200, "owner publishes result");
assert.equal(await read(resultPath), 200, "guest reads public result");
assert.equal(await write(resultPath, result, other.idToken), 403, "other user cannot overwrite result");
assert.equal(await write(resultPath, { ...result, accuracy: int(101) }, owner.idToken), 403, "reject invalid score data");
assert.equal(await write(resultPath, { ...result, email: str("fixture@example.test") }, owner.idToken), 403, "reject extra personal data");
assert.equal(await write(resultPath, { ...result, city: str("fixture@example.test") }, owner.idToken), 403, "reject email in public city");
assert.equal(await write(resultPath, { ...result, name: str("Player\nfixture@example.test") }, owner.idToken), 403, "reject email in multiline display name");
assert.equal(await write(resultPath, { ...result, city: str("City\nfixture@example.test") }, owner.idToken), 403, "reject email in multiline city");
assert.equal(await read("dailyResults/legacy-row"), 403, "legacy collection stays private");

for (const limit of [500, 501]) {
  const response = await fetch(`${database}:runQuery`, {
    method: "POST",
    headers: options(),
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: "leaderboardResults" }], limit } }),
  });
  await response.body?.cancel();
  assert.equal(response.status, limit === 500 ? 200 : 403, `public query limit ${limit}`);
}
console.log("Auth and Firestore emulator checks passed.");

let providerCalls = 0;
const coach = createCoachHandler({
  apiKey: "test-only-provider-key",
  firebaseKey: "demo",
  fetchImpl: (resource, init) => {
    const url = new URL(resource);
    if (url.origin === "https://identitytoolkit.googleapis.com") {
      assert.equal(url.pathname, "/v1/accounts:lookup");
      return fetch(`${auth}lookup?key=demo`, init);
    }
    assert.equal(url.origin, "https://api.groq.com");
    providerCalls += 1;
    return Response.json({ choices: [{ message: { content: "Check the row first." } }] });
  },
});
for (const [label, token, status] of [
  ["email", owner.idToken, 200],
  ["Google", google.idToken, 200],
  ["anonymous", anonymous.idToken, 401],
  ["invalid", "invalid-test-token", 401],
]) {
  const response = await coach(new Request("http://127.0.0.1:8787/api/coach", {
    method: "POST",
    headers: options(token),
    body: JSON.stringify({ question: "Where should I look for a candidate?" }),
  }));
  assert.equal(response.status, status, `Coach verifies ${label} session`);
  if (status === 200) assert.deepEqual(await response.json(), { answer: "Check the row first." });
}
assert.equal(providerCalls, 2, "only supported authenticated users reach the provider");
console.log("AI Coach integration checks passed with the Auth emulator and a stubbed Groq provider.");
