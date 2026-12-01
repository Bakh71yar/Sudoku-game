import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { createCoachHandler } from "../server/coach.js";

const endpoint = "https://arena.example/api/coach";

function request({ body = { question: "What should I do next?" }, headers = {}, method = "POST" } = {}) {
  return new Request(endpoint, {
    method,
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-token", ...headers },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
}

function fixture(options = {}) {
  const calls = [];
  const handler = createCoachHandler({
    apiKey: "server-key-fixture",
    firebaseKey: "firebase-fixture",
    ...options,
    fetchImpl: async (url, init) => {
      const outbound = { url: new URL(url), body: JSON.parse(init.body), headers: init.headers };
      calls.push(outbound);
      if (outbound.url.hostname === "identitytoolkit.googleapis.com") {
        return options.auth?.(outbound, init) ?? Response.json({
          users: [{ localId: "player-1", providerUserInfo: [{ providerId: "password" }] }],
        });
      }
      return options.groq?.(outbound, init) ?? Response.json({
        choices: [{ message: { content: "Check the row first." } }],
      });
    },
  });
  return { handler, calls };
}

test("validates method, origin, auth header, content type, size and JSON before provider calls", async () => {
  const { handler, calls } = fixture();
  assert.equal((await handler(request({ method: "GET" }))).status, 405);
  assert.equal((await handler(request({ headers: { Origin: "https://other.example" } }))).status, 403);
  assert.equal((await handler(request({ headers: { Authorization: "" } }))).status, 401);
  assert.equal((await handler(request({ headers: { "Content-Type": "text/plain" } }))).status, 415);
  assert.equal((await handler(request({ body: "x".repeat(13 * 1024) }))).status, 413);
  assert.equal((await handler(request({ body: "{" }))).status, 400);
  assert.equal((await handler(request({ body: { question: "x".repeat(801) } }))).status, 400);
  assert.equal((await handler(request({ body: { question: "Help", hints: [{ cell: 81, value: "2" }] } }))).status, 400);
  assert.equal(calls.length, 0);
});

test("configuration absence returns a generic 503", async () => {
  const result = await createCoachHandler()(request());
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), { error: "Hosted AI is unavailable." });
});

test("verifies Firebase before sending a minimized context and only server credentials to Groq", async () => {
  const { handler, calls } = fixture();
  const response = await handler(request({
    headers: { Origin: "https://arena.example" },
    body: { question: "Help", email: "omit", hints: [{ cell: 12, value: "8", explanation: "omit" }] },
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { answer: "Check the row first." });
  assert.equal(calls[0].url.searchParams.get("key"), "firebase-fixture");
  assert.deepEqual(calls[0].body, { idToken: "test-token" });
  assert.equal(calls[1].url.hostname, "api.groq.com");
  assert.equal(calls[1].headers.Authorization, "Bearer server-key-fixture");
  assert.deepEqual(JSON.parse(calls[1].body.messages[1].content), {
    question: "Help",
    hints: [{ cell: 12, value: "8" }],
  });
  assert.doesNotMatch(JSON.stringify(calls[1]), /test-token|firebase-fixture|omit/);
});

test("invalid credentials and unsupported accounts never reach Groq", async () => {
  const invalid = fixture({ auth: () => Response.json({ error: "invalid" }, { status: 400 }) });
  const unsupported = fixture({ auth: () => Response.json({ users: [{ localId: "anonymous" }] }) });
  for (const { handler, calls } of [invalid, unsupported]) {
    assert.equal((await handler(request())).status, 401);
    assert.equal(calls.length, 1);
  }
});

test("auth network failure never reaches Groq", async () => {
  const { handler, calls } = fixture({ auth: () => { throw new Error("private upstream error"); } });
  const response = await handler(request());
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private/);
  assert.equal(calls.length, 1);
});

test("maps upstream errors and invalid response bodies to a sanitized 502", async () => {
  const providers = [
    () => Response.json({ error: "private details" }, { status: 500 }),
    () => Response.json({ choices: [{ message: { content: " " } }] }),
    () => new Response("malformed"),
    () => new Response("x".repeat(65 * 1024)),
  ];
  for (const groq of providers) {
    const { handler } = fixture({ groq });
    const result = await handler(request());
    assert.equal(result.status, 502);
    assert.deepEqual(await result.json(), { error: "Coach provider is unavailable." });
  }
});

test("aborts a slow provider call and returns 504", async () => {
  const { handler } = fixture({
    timeoutMs: 10,
    groq: async (_, { signal }) => {
      await wait(250, undefined, { signal });
      return Response.json({});
    },
  });
  assert.equal((await handler(request())).status, 504);
});

test("timeout also covers a response body that stalls after returning headers", async () => {
  const { handler } = fixture({
    timeoutMs: 10,
    groq: () => new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode("{"));
    } })),
  });
  // The standard timeout signal is unref'ed. Keep this test alive independently.
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    assert.equal((await handler(request())).status, 504);
  } finally {
    clearTimeout(keepAlive);
  }
});

test("rate limits by verified user ID and resets the limit after one minute", async () => {
  let time = 0;
  const { handler, calls } = fixture({ now: () => time });
  const responses = await Promise.all(Array.from({ length: 7 }, () => handler(request())));
  assert.equal(responses.filter((response) => response.status === 200).length, 6);
  const limited = responses.find((response) => response.status === 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  assert.equal(calls.filter((call) => call.url.hostname === "api.groq.com").length, 6);
  time = 60_001;
  assert.equal((await handler(request())).status, 200);
});
