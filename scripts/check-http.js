import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cwd = await mkdtemp(join(tmpdir(), "sudoku-http-"));
const port = 18787;
const server = spawn(process.execPath, [resolve("ai-server.js")], {
  cwd,
  env: { ...process.env, PORT: String(port), FIREBASE_WEB_CONFIG: "invalid configuration fixture", GROQ_API_KEY: "" },
  stdio: ["ignore", "pipe", "inherit"],
});

try {
  await Promise.race([
    once(server.stdout, "data", { signal: AbortSignal.timeout(5000) }),
    once(server, "exit").then(([code]) => { throw new Error(`Local server exited: ${code}`); }),
  ]);
  const base = `http://127.0.0.1:${port}`;
  const get = (path, options) => fetch(base + path, { signal: AbortSignal.timeout(5000), ...options });
  const pages = ["/", "/daily.html", "/difficulties.html", "/easy.html", "/medium.html",
    "/hard.html", "/expert.html", "/master.html", "/ai-coach.html", "/leaderboard.html",
    "/login.html", "/profile.html", "/pro.html"];
  for (const path of pages) {
    const result = await get(path);
    assert.equal(result.status, 200, path);
    assert.match(result.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    const html = await result.text();
    assert.match(html, /<html lang="en">/, path);
    assert.match(html, /<script type="module" src="app\.js"/);
  }
  for (const path of ["/app.js", "/js/cities.js", "/js/coach.js", "/js/sudoku.js", "/styles.css"]) {
    const result = await get(path, { method: "HEAD" });
    assert.equal(result.status, 200, path);
    assert.equal(await result.text(), "");
  }
  for (const path of ["/.env", "/.git/config", "/server/coach.js", "/package.json"]) {
    const result = await get(path);
    assert.equal(result.status, 404, path);
    await result.body?.cancel();
  }
  assert.deepEqual(await (await get("/api/config")).json(), { firebase: null });
  const coach = await get("/api/coach", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "Help" }),
  });
  assert.equal(coach.status, 503);
  assert.deepEqual(await coach.json(), { error: "Hosted AI is unavailable." });
  console.log("Local HTTP smoke checks passed.");
} finally {
  if (server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  await rm(cwd, { recursive: true, force: true });
}
