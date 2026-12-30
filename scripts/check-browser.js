import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { createPuzzle, dailyPuzzle } from "../public/js/sudoku.js";

const scratch = await mkdtemp(join(tmpdir(), "sudoku-browser-"));
const servers = [];
const errors = [];
const firebase = {
  apiKey: "AIza" + "T".repeat(35), authDomain: "demo-sudoku.firebaseapp.com",
  projectId: "demo-sudoku", appId: "1:123:web:abc",
};

// Forward same-origin emulator requests without buffering Firestore streams.
function browserEmulatorProxy(appPort) {
  return createServer((incoming, outgoing) => {
    const path = new URL(incoming.url, "http://127.0.0.1").pathname;
    let port = appPort;
    if (/^\/(?:identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|emulator)\//.test(path)) {
      port = 9099;
    } else if (path.startsWith("/google.firestore.v1.Firestore/") || path.startsWith("/v1/projects/demo-sudoku/")) {
      port = 8080;
    }
    const upstream = request({
      hostname: "127.0.0.1", port, path: incoming.url,
      method: incoming.method, headers: incoming.headers,
    }, (response) => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    });
    upstream.on("error", () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });
    outgoing.on("close", () => upstream.destroy());
    incoming.pipe(upstream);
  });
}

async function startServer(port, config) {
  const child = spawn(process.execPath, [resolve("ai-server.js")], {
    cwd: scratch, env: { ...process.env, PORT: String(port), FIREBASE_WEB_CONFIG: config, GROQ_API_KEY: "" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  servers.push(child);
  await Promise.race([
    once(child.stdout, "data", { signal: AbortSignal.timeout(6000) }),
    once(child, "exit").then(([code]) => { throw new Error("App server exited with status " + code); }),
  ]);
  return "http://127.0.0.1:" + port;
}

async function setupContext(browser, base, useEmulators) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: "block" });
  context.setDefaultTimeout(12000);
  context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (useEmulators && url.origin === "https://www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
      return route.continue();
    }
    if (url.origin !== base) return route.abort();

    // Connect the actual browser SDK to demo emulators without shipping test
    // switches or looser CSP directives in the application.
    if (useEmulators && url.pathname === "/js/firebase.js") {
      const response = await route.fetch();
      const source = await response.text();
      const auth = "const auth = authModule.getAuth(app);";
      const firestore = "db: firestoreModule.getFirestore(app)";
      assert.ok(source.includes(auth) && source.includes(firestore), "Firebase startup changed");
      const body = source.replace(auth, [
        auth,
        "authModule.connectAuthEmulator(auth, location.origin, { disableWarnings: true });",
        "const db = firestoreModule.getFirestore(app);",
        "firestoreModule.connectFirestoreEmulator(db, location.hostname, Number(location.port));",
      ].join("\n")).replace(firestore, "db");
      const headers = response.headers();
      delete headers["content-length"];
      return route.fulfill({ response, headers, body });
    }
    return route.continue();
  });
  return context;
}

function visibleText(locator, text) {
  return locator.filter({ hasText: text }).waitFor();
}

function cell(page, index) {
  return page.locator('[data-index="' + index + '"]');
}

async function checkGrid(page, puzzle) {
  const cells = page.locator(".sudoku-cell");
  await cells.last().waitFor();
  assert.equal(await cells.count(), 81);
  assert.equal((await cells.allTextContents()).map((value) => value || "0").join(""), puzzle.puzzle);
}

async function solve(page, puzzle) {
  await page.evaluate(({ clue, solution }) => {
    for (let i = 0; i < 81; i += 1) {
      if (clue[i] !== "0") continue;
      document.querySelector('[data-index="' + i + '"]').click();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: solution[i], bubbles: true }));
    }
  }, { clue: puzzle.puzzle, solution: puzzle.solution });
  await page.locator("[data-win-modal]").waitFor();
}

async function askCoach(page, base, fallbackText) {
  await page.goto(base + "/ai-coach.html");
  await page.locator("[data-ai-question]").fill("How do I find the next move?");
  await page.locator("[data-ai-ask-page]").click();
  await visibleText(page.locator("[data-ai-answer]"), fallbackText);
}

async function fillEmailForm(page, email, password, name, create = false) {
  await page.locator('[data-auth-method="email"]').click();
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#name").fill(name);
  await page.locator("#city").selectOption("Астана");
  await page.locator(create ? "[data-auth-create]" : "[data-auth-submit]").click();
}

async function checkGuest(browser, base, daily) {
  const context = await setupContext(browser, base, false);
  const page = await context.newPage();
  let coachCalls = 0;
  page.on("request", (request) => { if (request.url() === base + "/api/coach") coachCalls += 1; });
  await page.goto(base + "/login.html");
  await page.locator('[data-auth-method="guest"].active').waitFor();
  assert.equal(await page.locator('[data-auth-method="google"]').isDisabled(), true);
  assert.equal(await page.locator('[data-auth-method="email"]').isDisabled(), true);
  await page.locator("#name").fill("Browser Guest");
  await page.locator("[data-auth-submit]").click();
  await page.waitForURL("**/profile.html");
  await visibleText(page.locator("[data-profile] h3").first(), "Browser Guest");

  await page.goto(base + "/daily.html?level=easy&task=1");
  const practice = createPuzzle("easy", 1);
  await checkGrid(page, practice);
  const first = practice.puzzle.indexOf("0");
  const given = practice.puzzle.search(/[1-9]/);
  await cell(page, given).click();
  await page.keyboard.press("1");
  assert.equal(await cell(page, given).textContent(), practice.puzzle[given]);
  await cell(page, first).click();
  await page.locator("[data-note]").click();
  await page.keyboard.press("2");
  assert.equal(await cell(page, first).locator(".notes").textContent(), "2");
  await page.locator("[data-note]").click();
  await page.keyboard.press(practice.solution[first] === "1" ? "2" : "1");
  assert.match(await cell(page, first).getAttribute("class"), /error/);
  assert.equal(await page.locator("[data-mistakes]").textContent(), "1");
  await page.keyboard.press("Backspace");
  assert.equal(await cell(page, first).textContent(), "");
  await page.locator("[data-coach-small]").click();
  await visibleText(page.locator("[data-coach]"), /Small hint/);
  await page.locator("[data-coach-logic]").click();
  await page.locator("[data-coach-next]").click();
  assert.equal(await cell(page, first).textContent(), practice.solution[first]);
  await page.locator("[data-reset]").click();
  assert.equal(await page.locator("[data-mistakes]").textContent(), "0");
  await solve(page, practice);

  await page.goto(base + "/daily.html");
  await checkGrid(page, daily);
  await solve(page, daily);
  await page.reload();
  await page.locator("[data-daily-limit]").waitFor();
  await page.goto(base + "/leaderboard.html");
  const dailyRows = page.locator("[data-daily-leaderboard] .leader-row");
  await visibleText(dailyRows, "Browser Guest");
  await visibleText(page.locator("[data-leaderboard] .leader-row"), "Browser Guest");
  await page.locator("[data-city-filter]").selectOption("Астана");
  await dailyRows.waitFor({ state: "detached" });
  await page.locator("[data-city-filter]").selectOption("Алматы");
  await visibleText(dailyRows, "Browser Guest");
  await visibleText(dailyRows, "Almaty");
  await visibleText(page.locator("[data-city-label]"), "Top players in Almaty");
  await askCoach(page, base, /Sign in with Google or email/);
  assert.equal(coachCalls, 0);
  await context.close();
  console.log("Browser: guest sign-in, practice controls, Daily completion and lock, city filter, and guest Coach fallback passed.");
}

async function checkEmail(browser, base, daily) {
  const account = await setupContext(browser, base, true);
  const page = await account.newPage();
  await page.goto(base + "/login.html");
  await page.locator("[data-auth-submit]:enabled").waitFor();
  const email = randomUUID() + "@example.test";
  const password = randomUUID();
  const name = "<b>Browser " + email.slice(0, 8) + "</b>";
  await fillEmailForm(page, email, password, name, true);
  await page.waitForURL("**/profile.html");
  await visibleText(page.locator("[data-profile] h3").first(), name);
  assert.equal(await page.locator("[data-profile] h3 b").count(), 0);
  assert.equal(await page.evaluate((value) => Object.values(localStorage).some((item) => item.includes(value)), password), false);

  await page.goto(base + "/daily.html");
  await checkGrid(page, daily);
  const cloudWrite = page.waitForResponse((response) =>
    response.url().startsWith(base) && /documents:commit/i.test(response.url()));
  await solve(page, daily);
  assert.equal((await cloudWrite).status(), 200);
  const reader = await setupContext(browser, base, true);
  const ranking = await reader.newPage();
  const row = ranking.locator("[data-daily-leaderboard] .leader-row").filter({ hasText: name });
  await ranking.goto(base + "/leaderboard.html");
  await ranking.locator("[data-city-filter]").selectOption("all");
  await visibleText(row, "100%");
  assert.equal(await row.locator("strong b").count(), 0);

  await page.reload();
  await page.evaluate(() => {
    const profile = JSON.parse(localStorage.getItem("sudokuUser"));
    profile.pro = true; // Exercise the demo Pro replay path with this account.
    localStorage.setItem("sudokuUser", JSON.stringify(profile));
  });
  await page.reload();
  await checkGrid(page, daily);
  const empty = daily.puzzle.indexOf("0");
  await cell(page, empty).click();
  await page.keyboard.press(daily.solution[empty] === "1" ? "2" : "1");
  const cloudRead = page.waitForResponse((response) =>
    response.url().startsWith(base) && /documents:batchGet/i.test(response.url()));
  await solve(page, daily);
  assert.equal((await cloudRead).status(), 200);
  await ranking.reload();
  await visibleText(row, "100%");
  const localAccuracy = await page.evaluate(() => JSON.parse(localStorage.getItem("sudokuResults")).at(-1).accuracy);
  assert.equal(localAccuracy, 100);

  const coachResponse = page.waitForResponse((response) => response.url() === base + "/api/coach");
  await askCoach(page, base, /AI Coach is unavailable/);
  const response = await coachResponse;
  assert.equal(response.status(), 503);
  assert.match((await response.request().allHeaders()).authorization, /^Bearer [\w.-]+$/);
  await page.goto(base + "/profile.html");
  await page.locator("[data-logout]").click();
  await page.waitForURL("**/login.html");
  await fillEmailForm(page, email, password + "wrong", name);
  await visibleText(page.locator(".toast"), /Incorrect email or password/);
  assert.match(page.url(), /login\.html$/);
  await fillEmailForm(page, email, password, name);
  await page.waitForURL("**/profile.html");
  await visibleText(page.locator("[data-profile] h3").first(), name);

  // A second device starts with empty storage and must restore, not reset, progress.
  const progress = (target) => target.evaluate(() => {
    const { xp, completed, totalSeconds, accuracy, streak } = JSON.parse(localStorage.getItem("sudokuUser"));
    return { xp, completed, totalSeconds, accuracy, streak };
  });
  const expected = await progress(page);
  assert.ok(expected.xp > 0 && expected.completed === 2);
  const device = await setupContext(browser, base, true);
  const second = await device.newPage();
  await second.goto(base + "/login.html");
  await second.locator("[data-auth-submit]:enabled").waitFor();
  await fillEmailForm(second, email, password, name);
  await second.waitForURL("**/profile.html");
  assert.deepEqual(await progress(second), expected);
  await device.close();
  await reader.close();
  await account.close();
  console.log("Browser: emulated email sign-up and sign-in, wrong password, logout, progress on a second device, public Firestore ranking, best replay, and authenticated Coach fallback passed.");
}

let browser;
const proxy = browserEmulatorProxy(18790);
try {
  const local = await startServer(18789, "");
  await startServer(18790, JSON.stringify(firebase));
  proxy.listen(18791, "127.0.0.1");
  await once(proxy, "listening");
  browser = await chromium.launch({ executablePath: process.env.SUDOKU_CHROMIUM });
  const daily = dailyPuzzle();
  await checkGuest(browser, local, daily);
  await checkEmail(browser, "http://127.0.0.1:18791", daily);
  assert.deepEqual(errors, [], "no unhandled browser exceptions");
} finally {
  await browser?.close();
  proxy.closeAllConnections();
  await new Promise((resolve) => proxy.close(resolve));
  await Promise.all(servers.map(async (server) => {
    if (server.exitCode !== null || server.signalCode !== null) return;
    server.kill();
    await once(server, "exit");
  }));
  await rm(scratch, { recursive: true, force: true });
}
