# Isolated Google OAuth and Groq test

Use disposable Firebase and Groq projects, a separate browser profile, a Google test account you control, and synthetic puzzle data. The app runs on loopback. Get approval for the disposable cloud resources before configuring them.

1. In Firebase Console, create a test project and record its project ID. Register a Web app under Project settings. Copy `apiKey`, `authDomain`, `projectId`, and `appId` from the generated web configuration. Keep the generated `PROJECT_ID.firebaseapp.com` auth domain. [Firebase Web setup](https://firebase.google.com/docs/web/setup)
2. Under **Authentication → Sign-in method**, enable Google and select a support email for the test project. Under **Authentication → Settings → Authorized domains**, explicitly add `localhost`. If the Google OAuth audience is set to Testing, add the dedicated account under **Google Auth Platform → Audience → Test users**. If the project uses a manually managed web OAuth client, verify that the redirect URIs include `https://PROJECT_ID.firebaseapp.com/__/auth/handler`. [Google provider setup](https://firebase.google.com/docs/auth/web/google-signin) · [OAuth troubleshooting](https://firebase.google.com/docs/auth/faq-and-troubleshooting)
3. Create the default Firestore database in Production mode in the **disposable** project. In **Firestore Database → Rules**, paste [`firestore.rules`](../firestore.rules), double-check the project ID, and publish there. Keep the web API key restricted to Firebase APIs. The app server also uses that key for `accounts:lookup`, so a browser HTTP-referrer restriction on the shared key would block the server. [Firestore rules](https://firebase.google.com/docs/firestore/security/get-started) · [Firebase API key restrictions](https://firebase.google.com/docs/projects/api-keys)
4. Create and select a dedicated test project in Groq Console. Create a key under **API Keys**, choose an available model, and apply a low project rate limit if available. [Groq projects and limits](https://console.groq.com/docs/projects) · [Supported models](https://console.groq.com/docs/models)

## Serve the reviewed code

From a clean checkout, copy the example to the ignored `.env` file and install the locked application dependencies.

```sh
cp .env.example .env
npm ci
```

Fill the file using the disposable projects' values. The Firebase configuration goes on one line.

```dotenv
FIREBASE_WEB_CONFIG={"apiKey":"<firebase-web-key>","authDomain":"<project-id>.firebaseapp.com","projectId":"<project-id>","appId":"<web-app-id>"}
GROQ_API_KEY=<groq-test-key>
GROQ_MODEL=<available-model-id>
PORT=8787
```

Use a dedicated terminal process and clear inherited settings before launching.

```sh
unset FIREBASE_WEB_CONFIG GROQ_API_KEY GROQ_MODEL PORT
npm start
```

Open [localhost:8787/login.html](http://localhost:8787/login.html) in the separate browser profile and allow popups for that origin. Use the popup in this smoke test. Firebase's redirect flow has additional browser-storage and hosting requirements. [Firebase redirect guidance](https://firebase.google.com/docs/auth/web/redirect-best-practices)

## Verify the integrations

1. Choose **Google**, enter a synthetic nickname and city, and sign in with the dedicated account. Verify the app lands on **Profile**, the session survives refresh, and **Authentication → Users** in the disposable project shows the correct account.
2. Solve **Daily**. In the disposable Firebase console, verify the private `profiles` document and the public `leaderboardResults` row. Open **Leaderboard** as a guest in a second browser profile, select **All cities**, and verify the row and its displayed fields.
3. As the signed-in test user, ask **AI Coach** a synthetic Sudoku question. In the browser's Network panel check that `POST /api/coach` has a bearer header and returns `200` with an `answer`. Do not copy the header value. The browser should make zero direct requests to `api.groq.com`. In Groq Console, verify the request counted under the dedicated test project.
4. Stop the local server, set `GROQ_API_KEY=` in the test `.env`, and run `npm start` again. Repeat the question while signed in. Expect `503` and built-in advice. Sign out and confirm that a guest gets built-in advice without an API request.

After the test, stop the server. Remove the sandbox key from `.env`, revoke it in the Groq test project, and clean up disposable data when the project owner approves cleanup.
