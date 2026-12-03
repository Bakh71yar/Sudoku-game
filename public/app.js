import { cityLabelFor } from "./js/cities.js";
import { createPuzzle, dailyPuzzle, DIFFICULTIES } from "./js/sudoku.js";
import { accountIdFor, clearActiveUser, createUserProfile, findAccount, getAccounts, getLocalResults, getUser, purgeLegacyPasswords, saveLocalResult, saveUser } from "./js/storage.js";
import { bestArenaRows, bestDailyRows, calculateScore, todayKey, updateDailyStreak } from "./js/progress.js";
import { buildCoachContext, coachFallback, requestAiCoach } from "./js/coach.js";
import { getFirebaseServices, loadFirebaseResults, saveFirebaseProfile, saveFirebaseResult, signInOrCreateEmailUser, verifiedSession } from "./js/firebase.js";

const FREE_DAILY_HINT_LIMIT = 3;
const FREE_DAILY_AI_LIMIT = 3;
const FREE_DAILY_PUZZLE_LIMIT = 1;
const INVITES_FOR_PRO = 3;
const CLEAN_SOLVES_FOR_TRIAL = 10;
const PRO_TRIAL_DAYS = 7;


const state = {
  selected: null,
  puzzleKey: "medium",
  currentPuzzle: null,
  noteMode: false,
  timerId: null,
  seconds: 0,
  mistakes: 0,
  board: [],
  notes: {},
  hintLog: [],
  mistakeLog: [],
};

const AUTH_METHOD_LABELS = {
  google: "Google",
  email: "Email",
  guest: "Guest",
};

const AVATAR_LABELS = {
  mint: "🧠",
  blue: "⚡",
  gold: "👑",
  coral: "🔥",
  dark: "🌙",
  comet: "☄",
  mask: "◈",
  sharingan: "◉",
  infinity: "∞",
  straw: "☠",
  alchemy: "△",
  spirit: "✦",
};

const BASE_AVATARS = ["mint", "blue", "gold", "coral", "dark", "comet", "mask"];
const PRO_AVATARS = [
  ["sharingan", "Naruto: Sharingan"],
  ["infinity", "Jujutsu Kaisen: Infinity"],
  ["straw", "One Piece: Pirate Spirit"],
  ["alchemy", "Fullmetal Alchemist: Alchemy"],
  ["spirit", "Spirited Away: Spirit"],
];

function puzzleProgressKey(puzzle = state.currentPuzzle) {
  if (!puzzle || puzzle.id.startsWith("daily:")) return "";
  return `${puzzle.level}-${puzzle.index}`;
}

function isPuzzleCompleted(user, puzzle) {
  const key = puzzleProgressKey(puzzle);
  return Boolean(key && user.completedPuzzles?.[key]);
}

function focusRank(xp = 0) {
  if (xp >= 2500) return "Legend";
  if (xp >= 1200) return "Master";
  if (xp >= 600) return "Strategist";
  if (xp >= 250) return "Builder";
  if (xp >= 80) return "Starter";
  return "New Mind";
}

function avatarButtonMarkup(id, selected, locked = false, label = "") {
  return `
    <button
      class="avatar-option ${id} ${selected === id ? "active" : ""} ${locked ? "locked" : ""}"
      type="button"
      data-profile-avatar="${id}"
      ${locked ? "data-locked-avatar=\"true\"" : ""}
      title="${escapeHtml(label || id)}"
      aria-label="${escapeHtml(label || id)}"
    >
      ${AVATAR_LABELS[id] || "?"}
    </button>
  `;
}

function profileAvatarPickerMarkup(user) {
  const base = BASE_AVATARS.map((id) =>
    avatarButtonMarkup(id, user.avatarId, false, "Standard avatar"),
  ).join("");
  const pro = PRO_AVATARS.map(([id, label]) =>
    avatarButtonMarkup(id, user.avatarId, !isProUser(user), label),
  ).join("");
  return `
    <section class="card" style="grid-column: 1 / -1;">
      <h3>Choose an avatar</h3>
      <p>Demo Pro unlocks seven anime-inspired avatars.</p>
      <div class="avatar-picker profile-avatar-picker">
        ${base}
        ${pro}
      </div>
      ${isProUser(user) ? "" : `<p class="locked-note">Unlock demo Pro to use these avatars.</p>`}
    </section>
  `;
}

function earnProMarkup(user = getUser()) {
  const inviteCount = Math.min(INVITES_FOR_PRO, (user.invitedFriends || []).length);
  const cleanCount = Math.min(CLEAN_SOLVES_FOR_TRIAL, cleanSolveCount(user));
  return `
    <p class="eyebrow">Unlock Pro</p>
    <h3>${proStatusText(user)}</h3>
    <div class="earn-grid">
      <article>
        <strong>Invite ${INVITES_FOR_PRO} friends → Get Pro</strong>
        <p>Add three friends with your invite code to unlock demo Pro.</p>
        <div class="progress"><span style="width: ${(inviteCount / INVITES_FOR_PRO) * 100}%"></span></div>
        <span class="earn-count">${inviteCount}/${INVITES_FOR_PRO} friends</span>
        <div class="invite-row">
          <code>${referralCode(user)}</code>
          <input data-invite-friend type="text" placeholder="Friend's email or username">
          <button class="button accent" type="button" data-add-invite>Add friend</button>
        </div>
      </article>
      <article>
        <strong>10 puzzles without hints unlock a Pro trial</strong>
        <p>Complete 10 puzzles without hints to start a ${PRO_TRIAL_DAYS}-day Pro trial.</p>
        <div class="progress"><span style="width: ${(cleanCount / CLEAN_SOLVES_FOR_TRIAL) * 100}%"></span></div>
        <span class="earn-count">${cleanCount}/${CLEAN_SOLVES_FOR_TRIAL} clean solves</span>
        <a class="button secondary" href="difficulties.html">Browse difficulties</a>
      </article>
    </div>
  `;
}

function renderEarnProBlocks() {
  document.querySelectorAll("[data-earn-pro]").forEach((root) => {
    root.innerHTML = earnProMarkup(getUser());
  });
  bindEarnProActions();
}

function bindEarnProActions() {
  document.querySelectorAll("[data-add-invite]").forEach((button) => {
    if (button.dataset.bound === "true") return;
    button.dataset.bound = "true";
    button.addEventListener("click", () => {
      const container = button.closest("[data-earn-pro]") || button.closest(".card");
      const input = container?.querySelector("[data-invite-friend]");
      const friend = normalizeInvite(input?.value);
      if (!friend) {
        toast("Enter your friend's email or username.");
        return;
      }
      const user = getUser();
      user.invitedFriends = user.invitedFriends || [];
      if (user.invitedFriends.includes(friend)) {
        toast("This friend has already been counted.");
        return;
      }
      user.invitedFriends.push(friend);
      if (user.invitedFriends.length >= INVITES_FOR_PRO && !user.pro) {
        user.pro = true;
        user.proSource = "invite";
        toast("Three friends added. Demo Pro unlocked.");
      } else {
        toast(`Friend added: ${user.invitedFriends.length}/${INVITES_FOR_PRO}.`);
      }
      saveUser(user);
      saveFirebaseProfile(user);
      updateTopbar();
      renderProfile();
      renderEarnProBlocks();
    });
  });
}

function isValidAvatar(avatarId) {
  return BASE_AVATARS.includes(avatarId) || PRO_AVATARS.some(([id]) => id === avatarId);
}

function isProUser(user = getUser()) {
  return Boolean(user.pro || (user.proTrialUntil && new Date(user.proTrialUntil) > new Date()));
}

function proStatusText(user = getUser()) {
  if (user.pro) return user.proSource === "invite" ? "Pro unlocked through invites" : "Pro active";
  if (isProUser(user)) {
    return `Pro trial until ${new Date(user.proTrialUntil).toLocaleDateString("en-US")}`;
  }
  return "Free";
}

function cleanSolveCount(user = getUser()) {
  return Object.keys(user.cleanNoHintPuzzles || {}).length;
}

function referralCode(user = getUser()) {
  return `MS-${String(user.id || user.name || "PLAYER").replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase() || "PLAYER"}`;
}

function normalizeInvite(value) {
  return String(value || "").trim().toLowerCase();
}

function trialEndDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

function nextPuzzleUrl(puzzle = state.currentPuzzle) {
  if (!puzzle || puzzle.id.startsWith("daily:")) return "difficulties.html";
  const nextIndex = puzzle.index >= 50 ? 1 : puzzle.index + 1;
  const nextLevel =
    puzzle.index >= 50
      ? Object.keys(DIFFICULTIES)[
          (Object.keys(DIFFICULTIES).indexOf(puzzle.level) + 1) %
            Object.keys(DIFFICULTIES).length
        ]
      : puzzle.level;
  return `daily.html?level=${nextLevel}&task=${nextIndex}`;
}

let firebaseReady = false;

function firebaseAuthErrorMessage(error) {
  const code = error?.code || "";
  const message = error?.message || "Unknown Firebase error";
  if (code === "auth/popup-blocked") {
    return "Your browser blocked the pop-up. Sign-in will continue in this tab.";
  }
  if (
    code === "auth/popup-closed-by-user" ||
    code === "auth/cancelled-popup-request"
  ) {
    return "The Google sign-in window was closed before you signed in.";
  }
  if (code === "auth/operation-not-allowed") {
    return "This sign-in method is disabled in Firebase Authentication.";
  }
  if (code === "auth/email-already-in-use") return "Incorrect email or password.";
  if (code === "auth/wrong-password" || code === "auth/invalid-credential") return "Incorrect email or password.";
  if (code === "auth/weak-password") return "Use a password with at least six characters.";
  if (code === "auth/unauthorized-domain") {
    return "This domain is not authorized in Firebase Authentication.";
  }
  if (code === "auth/configuration-not-found") {
    return "Firebase Authentication has not been configured for this project.";
  }
  if (message.includes("Failed to fetch") || message.includes("network")) {
    return "Firebase failed to load. Check your connection and try again.";
  }
  return "Sign-in is unavailable. Check the Firebase configuration and try again.";
}

async function signInWithGoogleProfile({ name, city, avatarId }) {
  const services = await getFirebaseServices();
  const pending = {
    name,
    city,
    avatarId,
    startedAt: new Date().toISOString(),
  };
  localStorage.setItem("sudokuPendingGoogleProfile", JSON.stringify(pending));
  try {
    setAuthStatus("Opening Google sign-in...");
    const result = await services.authModule.signInWithPopup(
      services.auth,
      services.provider,
    );
    await applyFirebaseGoogleUser(result.user);
  } catch (error) {
    if (error?.code !== "auth/popup-blocked") throw error;
    setAuthStatus("Pop-up blocked. Continuing in this tab...");
    await services.authModule.signInWithRedirect(
      services.auth,
      services.provider,
    );
  }
}

function profileFromFirebaseUser(firebaseUser, pending = {}) {
  const id = `google:${firebaseUser.uid}`;
  const user =
    findAccount(id) ||
    createUserProfile({
      id,
      name: pending.name || firebaseUser.displayName || "Google Player",
      city: pending.city || "Алматы",
      method: "google",
      email: firebaseUser.email || "",
      avatarId: pending.avatarId || "mint",
    });
  user.name = (pending.name || user.name || firebaseUser.displayName || "Google Player").slice(0, 40);
  user.city = pending.city || user.city || "Алматы";
  user.method = "google";
  user.email = firebaseUser.email || user.email || "";
  user.avatarId = pending.avatarId || user.avatarId || "mint";
  user.firebaseUid = firebaseUser.uid;
  return user;
}

async function finishGoogleRedirectIfNeeded() {
  if (document.body.dataset.page !== "login") return;
  try {
    const services = await getFirebaseServices();
    const result = await services.authModule.getRedirectResult(services.auth);
    if (result?.user) await applyFirebaseGoogleUser(result.user);
  } catch (error) {
    if (localStorage.getItem("sudokuPendingGoogleProfile")) {
      localStorage.removeItem("sudokuPendingGoogleProfile");
      toast(firebaseAuthErrorMessage(error));
    }
  }
}

async function applyFirebaseGoogleUser(firebaseUser) {
  let pending = {};
  try {
    pending = JSON.parse(localStorage.getItem("sudokuPendingGoogleProfile") || "{}") || {};
  } catch {
    // A stale or malformed pending profile does not block Google sign-in.
  }
  localStorage.removeItem("sudokuPendingGoogleProfile");
  const user = profileFromFirebaseUser(firebaseUser, pending);
  if (user.name.includes("@")) user.name = "Google Player";
  setAuthStatus(`Creating ${user.name}'s profile...`);
  saveUser(user);
  updateTopbar();
  toast("Signed in with Google.");
  void saveFirebaseProfile(user);
  window.setTimeout(() => (location.href = "profile.html"), 700);
}

function localResultsFromAccounts(date = null) {
  const rows = [];
  Object.values(getAccounts()).forEach((account) => {
    Object.entries(account.completedPuzzles || {}).forEach(([puzzleId, stat]) => {
      const completedDate = stat.completedAt?.slice(0, 10);
      if (date && completedDate !== date) return;
      rows.push({
        userId: account.id,
        name: account.name,
        city: account.city,
        avatarId: account.avatarId,
        date,
        puzzleId,
        level: puzzleId.split("-")[0],
        seconds: stat.seconds || account.averageSeconds || 0,
        mistakes: stat.mistakes || 0,
        hints: stat.hints || 0,
        accuracy: stat.accuracy || account.accuracy || 0,
        xp: account.xp || stat.xp || 0,
        score: stat.xp || 0,
        completedAt: stat.completedAt,
      });
    });
  });
  return rows;
}

function profileLeaderboardRows() {
  return Object.values(getAccounts())
    .filter((account) => account.completed > 0 || Object.keys(account.completedPuzzles || {}).length > 0)
    .map((account) => ({
      userId: account.id,
      name: account.name,
      city: account.city,
      avatarId: account.avatarId,
      seconds: account.averageSeconds || account.totalSeconds || 0,
      mistakes: 0,
      accuracy: account.accuracy || 0,
      completed: account.completed || Object.keys(account.completedPuzzles || {}).length,
      xp: account.xp || 0,
    }));
}

function updateTopbar() {
  const user = getUser();
  if (!isValidAvatar(user.avatarId)) {
    user.avatarId = "mint";
    saveUser(user);
  }
  const initials =
    AVATAR_LABELS[user.avatarId] ||
    user.name.trim().slice(0, 2).toUpperCase() ||
    "U";
  document.querySelectorAll("[data-user-name]").forEach((el) => {
    el.textContent = user.signedIn ? user.name : "Sign in";
  });
  document.querySelectorAll("[data-user-initials]").forEach((el) => {
    el.textContent = initials;
    el.className = `avatar ${user.avatarId || ""}`.trim();
  });
  document.querySelectorAll(".profile-button").forEach((el) => {
    el.setAttribute("href", user.signedIn ? "profile.html" : "login.html");
  });
  injectLogoutButton(user);
}

function injectLogoutButton(user = getUser()) {
  let button = document.querySelector("[data-logout]");
  if (!user.signedIn) {
    button?.remove();
    return;
  }
  if (!button) {
    button = document.createElement("button");
    button.className = "logout-button";
    button.type = "button";
    button.dataset.logout = "true";
    button.textContent = "Sign out";
    button.addEventListener("click", logoutUser);
  }
  const actions = topActionsContainer();
  if (actions && button.parentElement !== actions) actions.appendChild(button);
}

async function logoutUser() {
  if (getUser().firebaseUid) {
    try {
      const services = await getFirebaseServices();
      await services.authModule.signOut(services.auth);
    } catch {
      toast("Could not sign out. Please try again.");
      return;
    }
  }
  clearActiveUser();
  updateTopbar();
  applyTheme("light");
  toast("Signed out.");
  if (document.body.dataset.page === "profile") {
    window.setTimeout(() => (location.href = "login.html"), 500);
  }
}

function applyTheme(theme = getUser().theme || "light") {
  document.documentElement.dataset.theme = theme;
  const toggle = document.querySelector("[data-theme-toggle]");
  if (toggle) toggle.textContent = theme === "dark" ? "Light mode" : "Dark mode";
}

function injectThemeToggle() {
  if (document.querySelector("[data-theme-toggle]")) return;
  const actions = topActionsContainer();
  if (!actions) return;
  const button = document.createElement("button");
  button.className = "theme-toggle";
  button.type = "button";
  button.dataset.themeToggle = "true";
  button.addEventListener("click", () => {
    const user = getUser();
    user.theme = user.theme === "dark" ? "light" : "dark";
    saveUser(user);
    applyTheme(user.theme);
  });
  const profile = actions.querySelector(".profile-button");
  actions.insertBefore(button, profile || null);
  applyTheme();
}

function topActionsContainer() {
  const topbar = document.querySelector(".topbar");
  if (!topbar) return null;
  let actions = topbar.querySelector(".top-actions");
  if (!actions) {
    actions = document.createElement("div");
    actions.className = "top-actions";
    topbar.appendChild(actions);
  }
  const profile = topbar.querySelector(".profile-button");
  if (profile && profile.parentElement !== actions) actions.appendChild(profile);
  return actions;
}

function setActiveNav() {
  const file = location.pathname.split("/").pop() || "index.html";
  document.querySelectorAll(".nav a").forEach((link) => {
    const href = link.getAttribute("href");
    link.classList.toggle(
      "active",
      href === file || (file === "" && href === "index.html"),
    );
  });
}

function toast(message) {
  let el = document.querySelector(".toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("show");
  window.setTimeout(() => el.classList.remove("show"), 2400);
}

function setAuthStatus(message) {
  const el = document.querySelector("[data-auth-status]");
  if (el) el.textContent = message;

}

function formatTime(total) {
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function cellName(index) {
  return `R${Math.floor(index / 9) + 1}C${(index % 9) + 1}`;
}

function cellPeersText(index) {
  const row = Math.floor(index / 9) + 1;
  const col = (index % 9) + 1;
  const boxRow = Math.floor((row - 1) / 3) + 1;
  const boxCol = Math.floor((col - 1) / 3) + 1;
  return `row ${row}, column ${col}, box ${boxRow}-${boxCol}`;
}

function coachExplanation(index, value) {
  const label = cellName(index);
  const candidates = coachCandidates(index);
  if (candidates.length === 1 && candidates[0] === value) {
    return `${label}: ${value} is the only candidate after checking the row, column, and 3×3 box.`;
  }
  if (!candidates.includes(value)) {
    return `${label}: the solution has ${value} here. First correct any mistakes in the row, column, or 3×3 box.`;
  }
  return `${label}: the solution has ${value} here. There are several candidates. Look for a cell with one candidate, or check where else this number could go in the box.`;
}

function coachWeaknessSummary() {
  const hints = state.hintLog.length;
  const mistakes = state.mistakeLog.length;
  if (!hints && !mistakes) {
    return "You solved the puzzle without hints or mistakes. Keep that pace and try a harder difficulty.";
  }
  const parts = [];
  if (hints) parts.push(`Hints used: ${hints}. Practise looking for cells with a single candidate.`);
  if (mistakes) parts.push(`Mistakes: ${mistakes}. Check the row, column, and 3×3 box before entering a number.`);
  parts.push("Scan the 3×3 boxes first, then rows with at least five filled cells. Use pencil notes for anything still unclear.");
  return parts.join(" ");
}

function monthDays() {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const total = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Array.from({ length: total }, (_, index) => {
    const day = index + 1;
    return {
      day,
      key: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    };
  });
}

function loadPuzzle(puzzle) {
  state.puzzleKey = puzzle.level;
  state.currentPuzzle = puzzle;
  state.board = puzzle.puzzle.split("").map((value, index) => ({
    value: value === "0" ? "" : value,
    solution: puzzle.solution[index],
    given: value !== "0",
    error: false,
  }));
  state.notes = {};
  state.selected = null;
  state.completed = false;
  state.locked = false;
  state.seconds = 0;
  state.mistakes = 0;
  state.hintLog = [];
  state.mistakeLog = [];
}

function currentPuzzleForPage() {
  const params = new URLSearchParams(location.search);
  const level = params.get("level");
  const task = Number(params.get("task"));
  if (Object.hasOwn(DIFFICULTIES, level)) {
    return createPuzzle(level, Number.isInteger(task) && task >= 1 && task <= 50 ? task : 1);
  }
  if (document.body.dataset.page === "daily") return dailyPuzzle();
  return createPuzzle("medium", 1);
}

function renderBoard() {
  const board = document.querySelector("[data-sudoku-board]");
  if (!board) return;
  board.innerHTML = "";
  state.board.forEach((cell, index) => {
    const button = document.createElement("button");
    button.className = "sudoku-cell";
    button.type = "button";
    button.dataset.index = index;
    if (cell.given) button.classList.add("given");
    if (cell.error) button.classList.add("error");
    if (state.selected === index) button.classList.add("selected");
    if (state.selected !== null && isRelated(index, state.selected))
      button.classList.add("related");
    if (cell.value === cell.solution && !cell.given)
      button.classList.add("complete");
    if (cell.value) {
      button.textContent = cell.value;
    } else if (state.notes[index]) {
      const notes = document.createElement("span");
      notes.className = "notes";
      for (let n = 1; n <= 9; n += 1) {
        const part = document.createElement("span");
        part.textContent = state.notes[index].includes(String(n)) ? n : "";
        notes.appendChild(part);
      }
      button.appendChild(notes);
    }
    button.addEventListener("click", () => {
      state.selected = index;
      renderBoard();
    });
    board.appendChild(button);
  });
}

function isRelated(a, b) {
  if (a === b) return false;
  const ar = Math.floor(a / 9);
  const br = Math.floor(b / 9);
  const ac = a % 9;
  const bc = b % 9;
  const ab = Math.floor(ar / 3) * 3 + Math.floor(ac / 3);
  const bb = Math.floor(br / 3) * 3 + Math.floor(bc / 3);
  return ar === br || ac === bc || ab === bb;
}

function placeNumber(number) {
  if (state.completed || state.locked) return;
  if (state.selected === null) {
    toast("Select a cell on the board.");
    return;
  }
  const cell = state.board[state.selected];
  if (cell.given) {
    toast("Given numbers cannot be changed.");
    return;
  }
  if (state.noteMode) {
    const existing = state.notes[state.selected] || [];
    state.notes[state.selected] = existing.includes(number)
      ? existing.filter((item) => item !== number)
      : [...existing, number].sort();
    renderBoard();
    return;
  }
  cell.value = number;
  cell.error = number !== cell.solution;
  if (cell.error) {
    state.mistakes += 1;
    state.mistakeLog.push({
      cell: state.selected,
      tried: number,
      correct: cell.solution,
      at: state.seconds,
      reason: `${cellName(state.selected)}: the solution has ${cell.solution} here. Check ${cellPeersText(state.selected)}.`,
    });
    coach();
  }
  delete state.notes[state.selected];
  updateGameStats();
  renderBoard();
  if (isSolved()) completeGame();
}

function eraseCell() {
  if (state.completed || state.locked) return;
  if (state.selected === null) return;
  const cell = state.board[state.selected];
  if (cell.given) return;
  cell.value = "";
  cell.error = false;
  delete state.notes[state.selected];
  renderBoard();
}

function hint() {
  if (state.completed || state.locked) return;
  const user = getUser();
  const dayKey = todayKey();
  const usedToday = user.dailyHintUsage?.[dayKey] || 0;
  if (!isProUser(user) && usedToday >= FREE_DAILY_HINT_LIMIT) {
    toast(`You have used all ${FREE_DAILY_HINT_LIMIT} free hints for today. Demo Pro raises this allowance.`);
    window.setTimeout(() => (location.href = "pro.html"), 900);
    return;
  }
  const index = state.board.findIndex(
    (cell) => !cell.given && cell.value !== cell.solution,
  );
  if (index === -1) return;
  const value = state.board[index].solution;
  const explanation = coachExplanation(index, value);
  state.selected = index;
  user.dailyHintUsage = user.dailyHintUsage || {};
  user.dailyHintUsage[dayKey] = usedToday + 1;
  saveUser(user);
  updateGameStats();
  state.hintLog.push({
    cell: index,
    value,
    at: state.seconds,
    explanation,
  });
  state.board[index].value = value;
  state.board[index].error = false;
  delete state.notes[index];
  renderBoard();
  if (isSolved()) completeGame();
  showCoachMessage(explanation);
}

function coach() {
  const index =
    state.selected ??
    state.board.findIndex((cell) => !cell.given && !cell.value);
  if (index === -1) {
    showCoachMessage("The board is almost complete. Check for mistakes before finishing.");
    return;
  }
  const cell = state.board[index];
  state.selected = index;
  showCoachMessage(coachExplanation(index, cell.solution));
  renderBoard();
}

function nextCoachCellIndex() {
  if (state.selected !== null) {
    const selected = state.board[state.selected];
    if (selected && !selected.given && selected.value !== selected.solution) {
      return state.selected;
    }
  }
  return state.board.findIndex((cell) => !cell.given && cell.value !== cell.solution);
}

function coachCandidates(index) {
  const used = new Set(
    state.board.flatMap((cell, peer) =>
      peer !== index && isRelated(index, peer) && cell.value ? [cell.value] : [],
    ),
  );
  return [..."123456789"].filter((digit) => !used.has(digit));
}

function coachSmallHint() {
  const index = nextCoachCellIndex();
  if (index === -1) {
    showCoachMessage("All cells appear filled. Check for mistakes to finish the puzzle.");
    return;
  }
  state.selected = index;
  showCoachMessage(
    `Small hint: look at ${cellName(index)}. Current candidates: ${coachCandidates(index).join(", ") || "none"}. Check the row, column, and 3×3 box.`,
  );
  renderBoard();
}

function coachExplainLogic() {
  if (state.completed || state.locked) return;
  const index = nextCoachCellIndex();
  if (index === -1) {
    showCoachMessage("There are no moves left to review. If the puzzle is incomplete, check for a mistake.");
    return;
  }
  const value = state.board[index].solution;
  state.selected = index;
  state.hintLog.push({
    cell: index,
    value,
    at: state.seconds,
    mode: "logic",
    explanation: coachExplanation(index, value),
  });
  showCoachMessage(coachExplanation(index, value));
  renderBoard();
}

function coachNextMove() {
  hint();
}

function showCoachMessage(message) {
  const box = document.querySelector("[data-coach]");
  if (!box) return;
  box.textContent = message;
}

function openAiCoachWindow() {
  const existing = document.querySelector("[data-ai-window]");
  existing?.remove();
  const user = getUser();
  const modal = document.createElement("div");
  modal.className = "modal-backdrop";
  modal.dataset.aiWindow = "true";
  modal.innerHTML = `
    <section class="win-modal ai-window" role="dialog" aria-modal="true" aria-label="AI Coach">
      <p class="eyebrow">AI Coach</p>
      <h2>Strategy review</h2>
      <div class="coach-box" data-ai-answer>${escapeHtml(user.aiReviewLog?.[0]?.summary || "Ask AI Coach about this puzzle, a mistake, or a strategy.")}</div>
      <div class="field">
        <label for="ai-question">Your question</label>
        <input id="ai-question" data-ai-question type="text" maxlength="800" placeholder="For example, how can I avoid mistakes in 3×3 boxes?">
      </div>
      <p>Your question and move history may be sent to Groq. Avoid entering personal information.</p>
      <div class="actions">
        <button class="button accent" type="button" data-ai-ask>Ask the coach</button>
        <button class="button secondary" type="button" data-ai-close>Close</button>
      </div>
    </section>
  `;
  document.body.appendChild(modal);
  modal.querySelector("[data-ai-close]").addEventListener("click", () => modal.remove());
  modal.querySelector("[data-ai-ask]").addEventListener("click", () => askAiCoach(modal));
}

async function askAiCoach(modal) {
  const user = getUser();
  const advice = coachWeaknessSummary();
  const activity = { title: state.currentPuzzle?.title, hints: state.hintLog, mistakes: state.mistakeLog };
  await submitCoach(
    modal.querySelector("[data-ai-ask]"),
    modal.querySelector("[data-ai-answer]"),
    modal.querySelector("[data-ai-question]"),
    buildCoachContext(modal.querySelector("[data-ai-question]").value, activity, user.aiReviewLog[0]?.summary),
    advice,
  );
}

async function submitCoach(button, output, input, context, advice, onUsage) {
  if (button.disabled) return;
  if (!context.question || context.question.length > 800) {
    output.textContent = "Enter a question between 1 and 800 characters.";
    input.focus();
    return;
  }
  const user = getUser();
  const day = todayKey();
  if (!isProUser(user) && (user.dailyAiUsage[day] || 0) >= FREE_DAILY_AI_LIMIT) {
    output.textContent = "You have reached today's AI Coach limit. Built-in hints are still available.";
    return;
  }
  button.disabled = true;
  output.textContent = "Waiting for the coach...";
  try {
    const result = await requestAiCoach(context, {
      getToken: async () => {
        const services = await verifiedSession(user);
        return services?.auth.currentUser?.getIdToken();
      },
    });
    output.textContent = result.answer || coachFallback(result.status, advice);
    const current = getUser();
    if (result.answer && current.id === user.id) {
      current.dailyAiUsage[day] = (current.dailyAiUsage[day] || 0) + 1;
      saveUser(current);
      onUsage?.(current);
    }
  } finally {
    button.disabled = false;
  }
}

function isSolved() {
  return state.board.every((cell) => cell.value === cell.solution);
}

function completeGame() {
  if (state.completed || state.locked) return;
  state.completed = true;
  window.clearInterval(state.timerId);
  const user = getUser();
  const playedSeconds = state.seconds;
  const solvedAccuracy = Math.max(0, Math.round(100 - state.mistakes * 5));
  const puzzleKey = puzzleProgressKey();
  const wasCompleted = isPuzzleCompleted(user, state.currentPuzzle);
  let earnedTrial = false;
  const xpEarned = calculateScore({
    seconds: playedSeconds,
    mistakes: state.mistakes,
    hints: state.hintLog.length,
    accuracy: solvedAccuracy,
    level: state.currentPuzzle.level,
  });
  const dayKey = state.currentPuzzle.date || todayKey();
  const previousDay = user.dailyStats[dayKey] || {
    games: 0,
    completed: 0,
    seconds: 0,
    bestSeconds: 0,
    mistakes: 0,
    accuracyTotal: 0,
  };
  user.completed += 1;
  if (puzzleKey && !wasCompleted) {
    user.completedPuzzles[puzzleKey] = {
      completedAt: new Date().toISOString(),
      seconds: playedSeconds,
      accuracy: solvedAccuracy,
      mistakes: state.mistakes,
      hints: state.hintLog.length,
      xp: xpEarned,
    };
  }
  user.aiReviewLog.unshift({
    puzzleId: state.currentPuzzle.id,
    title: state.currentPuzzle.title,
    date: new Date().toISOString(),
    hints: state.hintLog,
    mistakes: state.mistakeLog,
    summary: coachWeaknessSummary(),
  });
  user.aiReviewLog = user.aiReviewLog.slice(0, 20);
  user.totalSeconds += playedSeconds;
  user.averageSeconds = Math.round(user.totalSeconds / user.completed);
  updateDailyStreak(user);
  user.accuracy = Math.round(
    (user.accuracy * (user.completed - 1) + solvedAccuracy) / user.completed,
  );
  user.leaderboardRank = calculateRank(
    user.accuracy,
    user.completed,
  );
  user.xp += wasCompleted ? Math.round(xpEarned / 4) : xpEarned;
  user.dailyStats[dayKey] = {
    games: previousDay.games + 1,
    completed: previousDay.completed + 1,
    seconds: previousDay.seconds + playedSeconds,
    bestSeconds: previousDay.bestSeconds
      ? Math.min(previousDay.bestSeconds, playedSeconds)
      : playedSeconds,
    mistakes: previousDay.mistakes + state.mistakes,
    accuracyTotal: previousDay.accuracyTotal + solvedAccuracy,
  };
  if (state.currentPuzzle.id.startsWith("daily:")) {
    user.dailyPuzzlePlays = user.dailyPuzzlePlays || {};
    user.dailyPuzzlePlays[dayKey] = (user.dailyPuzzlePlays[dayKey] || 0) + 1;
  }
  if (!state.hintLog.length && puzzleKey && !wasCompleted) {
    user.cleanNoHintPuzzles = user.cleanNoHintPuzzles || {};
    user.cleanNoHintPuzzles[puzzleKey] = {
      completedAt: new Date().toISOString(),
      seconds: playedSeconds,
      level: state.currentPuzzle.level,
    };
    if (!isProUser(user) && cleanSolveCount(user) >= CLEAN_SOLVES_FOR_TRIAL) {
      user.proTrialUntil = trialEndDate(PRO_TRIAL_DAYS);
      user.proSource = "clean-trial";
      earnedTrial = true;
      toast(`You solved ${CLEAN_SOLVES_FOR_TRIAL} puzzles without hints and earned a ${PRO_TRIAL_DAYS}-day Pro trial.`);
    }
  }
  saveUser(user);
  const result = {
    userId: user.id,
    name: user.name,
    city: user.city,
    avatarId: user.avatarId,
    date: dayKey,
    puzzleId: state.currentPuzzle.id,
    level: state.currentPuzzle.level,
    seconds: playedSeconds,
    mistakes: state.mistakes,
    hints: state.hintLog.length,
    accuracy: solvedAccuracy,
    xp: user.xp,
    score: wasCompleted ? Math.round(xpEarned / 4) : xpEarned,
    completedAt: new Date().toISOString(),
  };
  saveLocalResult(result);
  saveFirebaseProfile(user);
  saveFirebaseResult(result, user);
  updateTopbar();
  showWinModal({ user, solvedAccuracy, xpEarned, wasCompleted, earnedTrial });
}

function calculateRank(accuracy, completed) {
  if (!completed) return 0;
  const penalty = accuracy < 95 ? 2 : 0;
  return Math.max(1, 1 + penalty);
}

function showWinModal({ user, solvedAccuracy, xpEarned, wasCompleted, earnedTrial = false }) {
  const existing = document.querySelector("[data-win-modal]");
  existing?.remove();
  const nextUrl = nextPuzzleUrl();
  const modal = document.createElement("div");
  modal.className = "modal-backdrop";
  modal.dataset.winModal = "true";
  modal.innerHTML = `
    <section class="win-modal" role="dialog" aria-modal="true" aria-label="Puzzle complete">
      <p class="eyebrow">Puzzle complete</p>
      <h2>${earnedTrial ? "You earned a Pro trial!" : "Nice work!"}</h2>
      <p class="lead">You finished ${state.currentPuzzle.title} in ${formatTime(state.seconds)} with ${solvedAccuracy}% accuracy.</p>
      <div class="reward-grid">
        <div><span>XP</span><strong>+${wasCompleted ? Math.round(xpEarned / 4) : xpEarned}</strong></div>
        <div><span>Focus Rank</span><strong>${focusRank(user.xp)}</strong></div>
        <div><span>Streak</span><strong>${user.streak}</strong></div>
      </div>
      <div class="coach-review">
        <h3>Coach review</h3>
        <p>${escapeHtml(coachWeaknessSummary())}</p>
      </div>
      ${
        earnedTrial
          ? `<div class="trial-earned">
              <p class="eyebrow">Clean solve reward</p>
              <h3>${PRO_TRIAL_DAYS}-day Pro trial unlocked</h3>
              <p>You solved ${CLEAN_SOLVES_FOR_TRIAL} puzzles without hints. The trial unlocks Expert, Master, and additional avatars and coach requests.</p>
              <a class="button accent" href="pro.html">Explore Pro</a>
            </div>`
          : ""
      }
      ${
        isProUser(user)
          ? ""
          : `<div class="pro-nudge">
              <strong>Want to see where you lost time?</strong>
              <span>Review your solve and try extra coaching with demo Pro.</span>
              <a class="button secondary" href="pro.html">Explore coaching</a>
            </div>`
      }
      <div class="actions">
        <a class="button accent" href="${nextUrl}">Next puzzle</a>
        <a class="button secondary" href="${state.currentPuzzle.level}.html">Back to practice</a>
      </div>
    </section>
  `;
  document.body.appendChild(modal);
}

function updateGameStats() {
  const timer = document.querySelector("[data-timer]");
  const mistakes = document.querySelector("[data-mistakes]");
  const level = document.querySelector("[data-level]");
  const streak = document.querySelector("[data-streak-count]");
  const hintsLeft = document.querySelector("[data-hints-left]");
  const user = getUser();
  if (timer) timer.textContent = formatTime(state.seconds);
  if (mistakes) mistakes.textContent = state.mistakes;
  if (level)
    level.textContent =
      state.currentPuzzle?.title || DIFFICULTIES[state.puzzleKey].title;
  if (streak) streak.textContent = `${user.streak || 0} ${user.streak === 1 ? "day" : "days"}`;
  if (hintsLeft) {
    const used = user.dailyHintUsage?.[todayKey()] || 0;
    hintsLeft.textContent = isProUser(user) ? "∞" : `${Math.max(0, FREE_DAILY_HINT_LIMIT - used)}/${FREE_DAILY_HINT_LIMIT}`;
  }
}

function startTimer() {
  window.clearInterval(state.timerId);
  state.timerId = window.setInterval(() => {
    state.seconds += 1;
    updateGameStats();
  }, 1000);
}

function resetPuzzle() {
  if (!state.currentPuzzle || state.locked) return;
  loadPuzzle(state.currentPuzzle);
  renderBoard();
  updateGameStats();
  startTimer();
  showCoachMessage("Puzzle restarted. Hints and mistakes have been reset for this attempt.");
}

function initGame() {
  if (!document.querySelector("[data-sudoku-board]")) return;
  loadPuzzle(currentPuzzleForPage());
  const user = getUser();
  const isDaily = state.currentPuzzle?.id?.startsWith("daily:");
  if (DIFFICULTIES[state.puzzleKey].pro && !isProUser(user)) {
    location.replace("pro.html");
    return;
  }
  const dailyPlays = user.dailyPuzzlePlays?.[todayKey()] || 0;
  if (isDaily && !isProUser(user) && dailyPlays >= FREE_DAILY_PUZZLE_LIMIT) {
    state.locked = true;
    showDailyLimitOverlay();
  }
  document.querySelectorAll("[data-number]").forEach((button) => {
    button.addEventListener("click", () => placeNumber(button.dataset.number));
  });
  document.querySelector("[data-erase]")?.addEventListener("click", eraseCell);
  document.querySelector("[data-hint]")?.addEventListener("click", hint);
  document.querySelector("[data-reset]")?.addEventListener("click", resetPuzzle);
  document.querySelector("[data-coach-small]")?.addEventListener("click", coachSmallHint);
  document.querySelector("[data-coach-logic]")?.addEventListener("click", coachExplainLogic);
  document.querySelector("[data-coach-next]")?.addEventListener("click", coachNextMove);
  document.querySelector("[data-coach-ai]")?.addEventListener("click", openAiCoachWindow);
  document.querySelector("[data-note]")?.addEventListener("click", (event) => {
    state.noteMode = !state.noteMode;
    event.currentTarget.classList.toggle("active", state.noteMode);
  });
  document.addEventListener("keydown", (event) => {
    if (event.target.closest?.("input, textarea, [contenteditable]") || document.querySelector("[data-ai-window], [data-win-modal], [data-daily-limit]")) return;
    if (/^[1-9]$/.test(event.key)) placeNumber(event.key);
    if (event.key === "Backspace" || event.key === "Delete") eraseCell();
  });
  renderBoard();
  updateGameStats();
  if (!state.locked) startTimer();
}

function showDailyLimitOverlay() {
  const existing = document.querySelector("[data-daily-limit]");
  existing?.remove();
  const modal = document.createElement("div");
  modal.className = "modal-backdrop";
  modal.dataset.dailyLimit = "true";
  modal.innerHTML = `
    <section class="win-modal" role="dialog" aria-modal="true" aria-label="Daily Challenge limit">
      <p class="eyebrow">Free play limit</p>
      <h2>You already played today's Daily Challenge</h2>
      <p class="lead">Free play includes ${FREE_DAILY_PUZZLE_LIMIT} Daily Challenge per day. Demo Pro lets you replay the challenge.</p>
      <div class="actions">
        <a class="button accent" href="pro.html">Explore Pro</a>
        <a class="button secondary" href="difficulties.html">Browse difficulties</a>
      </div>
    </section>
  `;
  document.body.appendChild(modal);
}

function renderVisualBoard() {
  const board = document.querySelector("[data-visual-board]");
  if (!board) return;
  const puzzle = createPuzzle("medium", 1).puzzle;
  board.innerHTML = "";
  puzzle.split("").forEach((value) => {
    const cell = document.createElement("div");
    cell.textContent = value === "0" ? "" : value;
    board.appendChild(cell);
  });
}

function renderDifficulties() {
  const root = document.querySelector("[data-difficulties]");
  if (!root) return;
  const user = getUser();
  root.innerHTML = Object.entries(DIFFICULTIES)
    .map(
      ([key, meta]) => {
        const completed = Object.keys(user.completedPuzzles).filter((id) => id.startsWith(`${key}-`)).length;
        const locked = meta.pro && !isProUser(user);
        return `
    <article class="card difficulty-card ${locked ? "locked" : ""}">
      <div>
        <h3>${meta.title}${meta.pro ? " · Pro" : ""}</h3>
        <p>${meta.description}</p>
      </div>
      <div class="difficulty-meta">
        <span class="tag">50 unique puzzles</span>
        <span class="tag">${meta.target}</span>
        <span class="tag">${completed}/50 completed</span>
        ${meta.pro ? `<span class="tag">Pro</span>` : ""}
      </div>
      <div class="progress"><span style="width: ${(completed / 50) * 100}%"></span></div>
      <a class="button" href="${locked ? "pro.html" : `${key}.html`}">${locked ? "Unlock Pro" : "Browse puzzles"}</a>
    </article>
  `;
      },
    )
    .join("");
}

function renderDifficultyLevelPage() {
  const root = document.querySelector("[data-level-list]");
  if (!root) return;
  const level = document.body.dataset.level;
  const meta = DIFFICULTIES[level];
  const user = getUser();
  if (meta?.pro && !isProUser(user)) {
    root.innerHTML = `
      <article class="card pro-lock-card">
        <h3>${meta.title} is available with Pro</h3>
        <p>Unlock demo Pro to play 50 unique puzzles at this difficulty.</p>
        <a class="button accent" href="pro.html">Unlock Pro</a>
      </article>
    `;
    return;
  }
  const indexes = Array.from({ length: 50 }, (_, index) => index + 1);
  const completed = indexes.filter((index) => user.completedPuzzles[`${level}-${index}`]).length;
  document.querySelectorAll("[data-level-title]").forEach((el) => {
    el.textContent = meta.title;
  });
  document.querySelectorAll("[data-level-summary]").forEach((el) => {
    el.textContent = `${completed}/50 puzzles completed · ${focusRank(user.xp)} · ${Number(user.xp) || 0} XP`;
  });
  root.innerHTML = indexes
    .map((index) => {
      const done = Boolean(user.completedPuzzles[`${level}-${index}`]);
      return `
        <a class="level-tile ${done ? "done" : ""}" href="daily.html?level=${level}&task=${index}" aria-label="${meta.title} puzzle ${index}">
          <strong>${index}</strong>
          <span>${done ? "Completed" : "New"}</span>
        </a>
      `;
    })
    .join("");
}

let leaderboardRender = 0;

async function renderLeaderboard() {
  const arenaRoot = document.querySelector("[data-leaderboard]");
  const dailyRoot = document.querySelector("[data-daily-leaderboard]");
  if (!arenaRoot && !dailyRoot) return;
  if (arenaRoot) arenaRoot.innerHTML = `<p style="color: var(--muted);">Loading Arena rankings...</p>`;
  if (dailyRoot) dailyRoot.innerHTML = `<p style="color: var(--muted);">Loading Daily results...</p>`;
  const date = todayKey();
  const dateLabel = document.querySelector("[data-daily-date]");
  if (dateLabel) dateLabel.textContent = new Date().toLocaleDateString("en-US", { timeZone: "UTC" });
  bindLeaderboardCityFilter();
  const city = selectedLeaderboardCity();
  const render = ++leaderboardRender;
  const firebaseResults = await loadFirebaseResults(date);
  if (render !== leaderboardRender) return;
  const localResults = getLocalResults();
  const accountResults = localResultsFromAccounts();
  const profileRows = profileLeaderboardRows();

  if (dailyRoot) {
    const dailyRows = bestDailyRows(
      [...firebaseResults, ...localResults].filter(
        (result) =>
          result.date === date &&
          result.puzzleId === `daily:${date}:v2` &&
          cityMatches(result, city),
      ),
    );
    dailyRoot.innerHTML = dailyRows.length
      ? dailyRows
          .map(
            (player, index) => `
        <div class="leader-row">
          <span class="rank">${index + 1}</span>
          <div>
            <strong>${escapeHtml(player.name || "Player")}</strong>
            <div style="color: var(--muted); font-size: 13px;">${escapeHtml(cityLabelFor(player.city) || "No city listed")}</div>
          </div>
          <strong>${formatTime(player.seconds || 0)}</strong>
          <strong class="accuracy">${Number(player.accuracy) || 0}%</strong>
        </div>
      `,
          )
          .join("")
      : `<p style="color: var(--muted);">No Daily results yet${city === "all" ? "" : ` in ${escapeHtml(cityLabelFor(city))}`}. Be the first to finish the Daily Challenge.</p>`;
  }

  if (!arenaRoot) return;
  const rows = bestArenaRows(
    [...firebaseResults, ...localResults, ...accountResults, ...profileRows]
      .filter((result) => cityMatches(result, city)),
  );
  const cityLabel = document.querySelector("[data-city-label]");
  if (cityLabel) cityLabel.textContent = city === "all" ? "All cities" : `Top players in ${cityLabelFor(city)}`;
  if (!rows.length) {
    const user = getUser();
    arenaRoot.innerHTML = user.signedIn
      ? `<p style="color: var(--muted);">Signed in as ${escapeHtml(user.name)}. Complete a puzzle to join the leaderboard${city === "all" ? "" : ` for ${escapeHtml(cityLabelFor(city))}`}.</p>`
      : `<p style="color: var(--muted);">Sign in and complete a puzzle to join the leaderboard.</p>`;
    return;
  }
  arenaRoot.innerHTML = rows
    .map(
      (player, index) => `
    <div class="leader-row">
      <span class="rank">${index + 1}</span>
      <div>
        <strong>${escapeHtml(player.name)}</strong>
        <div style="color: var(--muted); font-size: 13px;">${escapeHtml(cityLabelFor(player.city))}</div>
      </div>
      <strong>${formatTime(player.seconds)}</strong>
      <strong class="accuracy">${Number(player.xp) || 0}</strong>
    </div>
  `,
    )
    .join("");
}

function selectedLeaderboardCity() {
  const select = document.querySelector("[data-city-filter]");
  const stored = localStorage.getItem("sudokuLeaderboardCity");
  if (select) {
    const value = stored || select.value || "all";
    select.value = [...select.options].some((option) => option.value === value) ? value : "all";
    return select.value;
  }
  return stored || "all";
}

function bindLeaderboardCityFilter() {
  const select = document.querySelector("[data-city-filter]");
  if (!select || select.dataset.bound === "true") return;
  const user = getUser();
  const stored = localStorage.getItem("sudokuLeaderboardCity");
  if (!stored && user.city) select.value = user.city;
  if (stored) select.value = stored;
  select.dataset.bound = "true";
  select.addEventListener("change", () => {
    localStorage.setItem("sudokuLeaderboardCity", select.value);
    renderLeaderboard();
  });
}

function cityMatches(result, city) {
  return city === "all" || (result.city || "") === city;
}

function renderProfile() {
  const root = document.querySelector("[data-profile]");
  if (!root) return;
  const user = getUser();
  const selectedDay = root.dataset.selectedDay || todayKey();
  const calendar = monthDays()
    .map(({ day, key }) => {
      const stat = user.dailyStats[key];
      const averageAccuracy = stat
        ? Math.round(stat.accuracyTotal / stat.games)
        : 0;
      return `
      <button class="calendar-day ${stat ? "played" : ""} ${key === selectedDay ? "active" : ""}" type="button" data-day="${key}">
        <strong>${day}</strong>
        <span>${stat ? `${stat.completed} solved · ${averageAccuracy}%` : "0 solved"}</span>
      </button>
    `;
    })
    .join("");
  const dayStat = user.dailyStats[selectedDay];
  const dayDetail = dayStat
    ? `
    <div class="day-detail" data-day-detail>
      <strong>${selectedDay}</strong>
      <div class="metric"><span>Puzzles solved</span><strong>${dayStat.completed}</strong></div>
      <div class="metric"><span>Time played</span><strong>${formatTime(dayStat.seconds)}</strong></div>
      <div class="metric"><span>Fastest solve</span><strong>${formatTime(dayStat.bestSeconds)}</strong></div>
      <div class="metric"><span>Average accuracy</span><strong>${Math.round(dayStat.accuracyTotal / dayStat.games)}%</strong></div>
    </div>
  `
    : `
    <div class="day-detail" data-day-detail>
      <strong>${selectedDay}</strong>
      <p style="margin: 8px 0 0; color: var(--muted);">No puzzles played on this day.</p>
    </div>
  `;
  root.innerHTML = `
    <section class="card">
      <div class="profile-identity">
        <span class="avatar ${user.avatarId || ""}">${AVATAR_LABELS[user.avatarId] || "MS"}</span>
        <div>
          <h3>${escapeHtml(user.name)}</h3>
          <p>${escapeHtml(cityLabelFor(user.city))} · ${AUTH_METHOD_LABELS[user.method] || "Guest"}</p>
        </div>
      </div>
      <div class="metric"><span>Time played</span><strong>${formatTime(user.totalSeconds)}</strong></div>
      <div class="metric"><span>Puzzles solved</span><strong>${user.completed}</strong></div>
      <div class="metric"><span>Leaderboard position</span><strong>${user.leaderboardRank ? `#${user.leaderboardRank}` : "0"}</strong></div>
    </section>
    <section class="card">
      <h3>Solve times and streak</h3>
      <div class="metric"><span>Average solve time</span><strong>${formatTime(user.averageSeconds)}</strong></div>
      <div class="metric"><span>Streak</span><strong>${user.streak}</strong></div>
      <div class="metric"><span>Accuracy</span><strong>${user.accuracy}%</strong></div>
    </section>
    <section class="card" style="grid-column: 1 / -1;" data-earn-pro>
      ${earnProMarkup(user)}
    </section>
    ${profileAvatarPickerMarkup(user)}
    <section class="card" style="grid-column: 1 / -1;">
      <h3>Progress calendar</h3>
      <div class="calendar">${calendar}</div>
      ${dayDetail}
    </section>
    <section class="card" style="grid-column: 1 / -1;">
      <h3>Coach review</h3>
      <p>${escapeHtml(user.aiReviewLog?.[0]?.summary || "Finish a game to see a review of your hints, mistakes, and strategy.")}</p>
    </section>
  `;
  root.querySelectorAll("[data-day]").forEach((button) => {
    button.addEventListener("click", () => {
      root.dataset.selectedDay = button.dataset.day;
      renderProfile();
    });
  });
  root.querySelectorAll("[data-profile-avatar]").forEach((button) => {
    button.addEventListener("click", () => {
      const freshUser = getUser();
      const avatarId = button.dataset.profileAvatar;
      if (button.dataset.lockedAvatar === "true") {
        toast("This avatar requires demo Pro.");
        window.setTimeout(() => (location.href = "pro.html"), 700);
        return;
      }
      freshUser.avatarId = avatarId;
      saveUser(freshUser);
      saveFirebaseProfile(freshUser);
      updateTopbar();
      toast("Avatar updated.");
      renderProfile();
    });
  });
  bindEarnProActions();
}

function renderAiCoachPage() {
  if (document.body.dataset.page !== "ai-coach") return;
  const limit = document.querySelector("[data-ai-limit]");
  const advice = document.querySelector("[data-ai-advice]");

  function showUsage(user) {
    if (!limit) return;
    const left = Math.max(0, FREE_DAILY_AI_LIMIT - (user.dailyAiUsage[todayKey()] || 0));
    limit.innerHTML = isProUser(user)
      ? `<strong>Pro active</strong><span>Higher in-app Coach allowance</span>`
      : `<strong>${left} / ${FREE_DAILY_AI_LIMIT}</strong><span>free Coach questions remaining today</span><a href="pro.html">Unlock Pro</a>`;
  }

  const user = getUser();
  showUsage(user);
  const review = user.aiReviewLog[0]?.summary;
  if (advice) {
    advice.innerHTML = `
      <strong>Latest review and tips</strong>
      <span>${escapeHtml(review || "Finish a puzzle to get tips for your next solve.")}</span>
    `;
  }
  const button = document.querySelector("[data-ai-ask-page]");
  const output = document.querySelector("[data-ai-answer]");
  const input = document.querySelector("[data-ai-question]");
  button?.addEventListener("click", () => {
    const latest = getUser().aiReviewLog[0];
    const context = buildCoachContext(input.value, latest, latest?.summary);
    const fallback = latest?.summary || "Start with the box that has the fewest empty cells.";
    void submitCoach(button, output, input, context, fallback, showUsage);
  });
}

function initAuth() {
  const form = document.querySelector("[data-auth-form]");
  if (!form) return;
  const methodInput = form.querySelector("[data-auth-method-input]");
  const emailField = form.querySelector("[data-email-field]");
  const passwordField = form.querySelector("[data-password-field]");
  const emailInput = form.querySelector("#email");
  const passwordInput = form.querySelector("#password");
  const submit = form.querySelector("[data-auth-submit]");
  const avatarInput = form.querySelector("[data-avatar-input]");

  function setMethod(method) {
    methodInput.value = method;
    form.querySelectorAll("[data-auth-method]").forEach((button) => {
      button.classList.toggle("active", button.dataset.authMethod === method);
    });
    emailField.style.display = method === "email" ? "grid" : "none";
    passwordField.style.display = method === "email" ? "grid" : "none";
    emailInput.required = method === "email";
    passwordInput.required = method === "email";
    submit.textContent =
      method === "google"
        ? firebaseReady
          ? "Continue with Google"
          : "Preparing Google sign-in..."
        : method === "email"
          ? "Sign in or create an account"
          : "Continue as a guest";
    submit.disabled = method === "google" && !firebaseReady;
  }

  form.querySelectorAll("[data-auth-method]").forEach((button) => {
    button.addEventListener("click", () =>
      setMethod(button.dataset.authMethod),
    );
  });

  form.querySelectorAll("[data-avatar-id]").forEach((button) => {
    button.addEventListener("click", () => {
      avatarInput.value = button.dataset.avatarId;
      form.querySelectorAll("[data-avatar-id]").forEach((item) => {
        item.classList.toggle("active", item === button);
      });
    });
  });

  setMethod(methodInput.value);
  setAuthStatus(
    "Connecting to Firebase Authentication...",
  );
  getFirebaseServices()
    .then(() => {
      firebaseReady = true;
      setAuthStatus("Firebase Authentication is ready. You can sign in with Google.");
      if (methodInput.value === "google") setMethod("google");
    })
    .catch((error) => {
      if (error?.code === "app/firebase-unconfigured") {
        form.querySelectorAll('[data-auth-method="google"], [data-auth-method="email"]').forEach((button) => {
          button.disabled = true;
        });
        setMethod("guest");
        setAuthStatus("Guest play is available in local mode.");
        return;
      }
      if (methodInput.value === "google") {
        submit.disabled = true;
        submit.textContent = "Google sign-in unavailable";
      }
      setAuthStatus(firebaseAuthErrorMessage(error));
      toast(firebaseAuthErrorMessage(error));
    });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const method = data.get("method").toString();
    const email = data.get("email").toString().trim().toLowerCase();
    const password = data.get("password").toString();
    const name = data.get("name").toString().trim().slice(0, 40);
    if (!name || name.includes("@")) {
      toast("Enter a public name without an email address.");
      return;
    }
    const city = data.get("city").toString();
    const avatarId = data.get("avatarId").toString();
    const accounts = getAccounts();
    const id = method === "google" ? "" : accountIdFor(method, email);
    const nicknameTaken = Object.values(accounts).some((account) => {
      const sameEmailAccount =
        method === "email" &&
        account.email?.toLowerCase() === email;
      return (
        account.name.toLowerCase() === name.toLowerCase() &&
        account.id !== id &&
        !sameEmailAccount
      );
    });

    if (method !== "google" && nicknameTaken) {
      toast("This nickname is already taken. Choose another.");
      return;
    }

    if (method === "email" && password.length < 6) {
      toast("Use a password with at least six characters.");
      return;
    }

    if (method === "google") {
      try {
        submit.disabled = true;
        submit.textContent = "Opening Google...";
        setAuthStatus("Starting Google redirect...");
        await signInWithGoogleProfile({ name, city, avatarId });
      } catch (error) {
        localStorage.removeItem("sudokuPendingGoogleProfile");
        setAuthStatus(firebaseAuthErrorMessage(error));
        toast(firebaseAuthErrorMessage(error));
        submit.disabled = false;
        setMethod("google");
      }
      return;
    }

    if (method === "guest" && getUser().firebaseUid) {
      try {
        const services = await getFirebaseServices();
        await services.authModule.signOut(services.auth);
      } catch {
        toast("Could not end the previous session. Please try again.");
        return;
      }
    }
    let firebaseEmailUser = null;
    if (method === "email") {
      try {
        submit.disabled = true;
        submit.textContent = "Checking your email...";
        const credential = await signInOrCreateEmailUser({ email, password });
        firebaseEmailUser = credential.user;
      } catch (error) {
          toast(firebaseAuthErrorMessage(error));
        submit.disabled = false;
        setMethod("email");
        return;
      }
    }

    const emailId = firebaseEmailUser ? `email:${firebaseEmailUser.uid}` : id;
    const existing = findAccount(emailId) || findAccount(id);

    const user =
      existing ||
      createUserProfile({
        id: emailId,
        name,
        city,
        method,
        email,
        avatarId,
      });

    user.name = name;
    user.city = city;
    user.method = method;
    user.email = email;
    user.avatarId = avatarId;
    user.signedIn = true;
    if (firebaseEmailUser) user.firebaseUid = firebaseEmailUser.uid;
    saveUser(user);
    saveFirebaseProfile(user);
    updateTopbar();
    toast(
      existing
        ? "Signed in."
        : "Account created. Your stats start at zero.",
    );
    window.setTimeout(() => (location.href = "profile.html"), 700);
  });
}

function initProButtons() {
  document.querySelectorAll("[data-pro]").forEach((button) => {
    button.addEventListener("click", () => {
      location.href = "pro.html";
    });
  });
}

function boot() {
  purgeLegacyPasswords();
  localStorage.removeItem("sudokuAuthDebug");
  injectThemeToggle();
  applyTheme();
  updateTopbar();
  setActiveNav();
  renderVisualBoard();
  renderDifficulties();
  renderDifficultyLevelPage();
  renderLeaderboard();
  renderProfile();
  renderEarnProBlocks();
  renderAiCoachPage();
  initAuth();
  void finishGoogleRedirectIfNeeded();
  initGame();
  initProButtons();
}

document.addEventListener("DOMContentLoaded", boot);
