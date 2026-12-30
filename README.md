# Morning Sudoku Arena

A browser-based Sudoku game with a shared daily puzzle, 250 numbered puzzles, local player progression, and an optional AI Coach. The application runs locally without a Firebase project or Groq account.

![The Daily Challenge in Chromium, using a local guest session](docs/daily-challenge.jpg)

## Features

- **Daily Challenge** gives every player the same puzzle for a UTC date.
- **Practice** offers 50 puzzles at each of five difficulties. Expert and Master unlock through the demo Pro flow. Players can use keyboard controls, pencil marks, and three levels of built-in guidance.
- **AI Coach** uses recent mistakes and hints from the current or latest game to explain strategies. Google and email users can send questions to hosted AI. Local coaching remains available to guests and during provider outages.
- **Progress and competition** include XP, streaks, accuracy, a calendar, daily and city-filtered leaderboards, light and dark themes, and demo Pro unlocks through invitations or clean solves.

## Quick start

Use Node.js 22 LTS. The minimum supported version is 20.12.

```sh
npm ci
npm start
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). This serves the UI and its API together. Guest profiles, progression, and local coaching work with no environment file. The game interface is in English.

### Optional cloud features

Use the [isolated live-integration runbook](docs/isolated-live-testing.md) to test Google sign-in, Firestore, and Groq with disposable projects and a loopback server. A missing or invalid Firebase configuration enables guest mode.

| Variable | Purpose |
| --- | --- |
| `FIREBASE_WEB_CONFIG` | Optional JSON with `apiKey`, `authDomain`, `projectId`, and `appId`. These Firebase web identifiers are returned by `GET /api/config`. Never use service-account credentials here. |
| `GROQ_API_KEY` | Server-only secret for hosted AI. Leave empty to use the built-in Coach. |
| `GROQ_MODEL` | Optional model override. Defaults to `openai/gpt-oss-20b`. |
| `PORT` | Local loopback port. Defaults to `8787`. |

The repository includes Vercel function entry points in `api/` and uses `public/` as its static output. Git-triggered deployments are disabled in `vercel.json`. Set environment variables in the host separately when a deployment is approved.

## Architecture

| Path | Responsibility |
| --- | --- |
| `public/app.js` | Page wiring, game controls, and UI rendering |
| `public/js/sudoku.js` | Seeded generation, clue removal, and bounded solution counting |
| `public/js/storage.js`, `progress.js` | Local profiles, legacy cleanup, scores, streaks, and daily ranking |
| `public/js/firebase.js`, `coach.js` | Firebase integration and the browser Coach client |
| `server/coach.js` | Coach request validation, Firebase account verification, rate limits, and the Groq call |
| `api/`, `ai-server.js` | Vercel API entry points and the local Node.js server |
| `firestore.rules` | Owner-only profiles and validated writes to public leaderboard rows |

The generator shuffles a valid solved grid using a seed, then removes clues while preserving exactly one solution. The solver tries the empty cell with the fewest candidates and stops counting when it finds a second solution. Numbered puzzle IDs remain stable to retain progress. Daily IDs include the generator version so older scores cannot appear beside results for a different grid. Difficulty uses clue-count targets as a heuristic. The configured catalog tests verify all five tiers against their targets.

The browser sends `POST /api/coach` with a Firebase ID token, a question, and up to ten recent hints and mistakes each. The server validates request size and shape, verifies the account through Firebase, rate-limits requests per verified user and per running instance, then sends the minimized context to Groq. Provider errors and timeouts reach the UI as a short status and local advice. The Firebase token is used only with Firebase and does not go to Groq.

Local profiles and attempt histories use browser storage. Firebase profiles are private to the owner. The public leaderboard stores a display name, city, Firebase-derived player identifier, puzzle metadata, and scores. Its rules reject extra fields and disallow email-like display names and cities. Daily replays retain the best result by accuracy, then fewest hints, then time. The Arena ranks players by XP first. The same ordering chooses which record to show when a player has several results. The new collection starts fresh, and the proposed rules deny client access to the legacy result collection.

## Testing

```sh
npm run check    # JavaScript syntax checks and automated tests
npm test         # Node.js test runner only
npm run test:http # Local loopback HTTP smoke checks
```

The automated suite checks puzzle validity, reproducibility, scoring, request limits, timeouts, credential isolation, storage cleanup, and coaching fallback. Firebase and Groq calls in the unit tests use mocked responses. The HTTP smoke test verifies that malformed Firebase settings leave the local app working.

Use Node.js 22 and JDK 21 for the Firebase emulators and Chromium checks.

```sh
npm install --no-save --package-lock=false --ignore-scripts --no-audit --no-fund playwright@1.58.2
npm exec -- playwright install chromium
npm exec --yes --package=firebase-tools@15.21.0 -- firebase emulators:exec --non-interactive --only auth,firestore --project demo-sudoku 'node scripts/check-firestore.js && node scripts/check-browser.js'
```

GitHub Actions also installs the Chromium system libraries with Playwright's `--with-deps` option. On macOS, if the Firestore emulator cannot open its loopback socket, retry the emulator command with `JAVA_TOOL_OPTIONS=-Djava.net.preferIPv4Stack=true`.

The emulator suite covers email sign-in, simulated Google sign-in, Firestore access and write restrictions, and authenticated Coach requests with a stubbed Groq response. Chromium checks guest and emulated email login, keyboard controls, hints, Daily completion and replay, city filtering, public ranking in a second browser context, and Coach fallback. Its browser requests are limited to the local app, the loopback emulators, and the static Firebase SDK.

## Credential incident response

1. Open [Groq Console → API Keys](https://console.groq.com/keys) and revoke the exposed key immediately. Treat any key previously committed to this public repository as compromised.
2. Check Groq usage for unexpected activity. Create a replacement key and store it only as `GROQ_API_KEY` in the server environment or a local ignored `.env` file. Use separate keys for development and production.
3. Verify the replacement with a test account in an approved environment. Older commits and builds can still contain the revoked value. If history cleanup is needed, coordinate it separately following [GitHub's sensitive-data removal guidance](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).

Earlier builds also kept the email password in browser storage. The upgraded app removes legacy password fields when it starts on the same origin. Advise affected email users to reset that password and rotate it anywhere else they reused it. To clear the old browser copy before the upgrade is available, remove site data for the old origin. This also removes local game progress on that device.

## Known limitations

- Firebase Auth authenticates the writer, but the scoreboard still accepts browser-reported time, XP, hints, and mistakes. It is a casual leaderboard without server-verified gameplay. Public reads are capped at 500 results per query.
- Pro and referral unlocks are local gameplay features. Invites are self-reported, and hosted AI quotas are per process. A shared rate limiter or provider-side spend caps would be needed for a multi-instance public service.
- Reloading a puzzle resets unfinished moves and its timer. Completed attempts and XP are saved on this browser. Signing in on another device restores totals, streak, and completed puzzles from the cloud profile; coach reviews and invites stay in the browser where they were created. Cloud leaderboard writes require a connection and receive no persistent offline retry.
- Google sign-in uses a pop-up only. Redirect sign-in is unreliable on this domain because browsers block third-party storage, so players must allow pop-ups.
- Profiles are merged with the cloud copy in a transaction. If two devices play offline at the same time, puzzle records are combined, but XP and totals come from the higher profile.
- The built-in Coach explains Sudoku constraints and can reveal a correct move. It does not generate a full human-technique solution path. Hosted answers can be incorrect.
