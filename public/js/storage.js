import { compareDailyPerformance } from "./progress.js";

function createBlankStats() {
  return {
    totalSeconds: 0,
    completed: 0,
    leaderboardRank: 0,
    averageSeconds: 0,
    streak: 0,
    accuracy: 0,
    xp: 0,
    pro: false,
    proSource: "",
    proTrialUntil: "",
    invitedFriends: [],
    cleanNoHintPuzzles: {},
    lastStreakDate: "",
    theme: "light",
    completedPuzzles: {},
    aiReviewLog: [],
    dailyStats: {},
    dailyHintUsage: {},
    dailyAiUsage: {},
    dailyPuzzlePlays: {},
  };
}

export function createUserProfile({ id, name, city, method, email, avatarId }) {
  return {
    schemaVersion: 2,
    id,
    name,
    city,
    method,
    email,
    avatarId,
    signedIn: true,
    createdAt: new Date().toISOString(),
    ...createBlankStats(),
  };
}

function normalizeUser(raw) {
  // Older browser profiles accidentally included the login password.
  if (raw) {
    const { password, ...profile } = raw;
    raw = profile;
  }
  if (!raw || raw.schemaVersion !== 2) {
    return {
      schemaVersion: 2,
      id: "guest-local",
      name: raw?.name || "Guest",
      city: raw?.city || "Алматы",
      method: raw?.signedIn ? "email" : "guest",
      email: raw?.email || "",
      avatarId: raw?.avatarId || "mint",
      signedIn: Boolean(raw?.signedIn),
      createdAt: raw?.createdAt || new Date().toISOString(),
      ...createBlankStats(),
    };
  }
  return {
    ...createUserProfile({
      id: raw.id || "guest-local",
      name: raw.name || "Guest",
      city: raw.city || "Алматы",
      method: raw.method || "guest",
      email: raw.email || "",
      avatarId: raw.avatarId || "mint",
    }),
    ...raw,
    name: raw.method === "guest" && raw.name === "Гость" ? "Guest" : raw.name || "Guest",
    dailyStats: raw.dailyStats || {},
    dailyHintUsage: raw.dailyHintUsage || {},
    dailyAiUsage: raw.dailyAiUsage || {},
    dailyPuzzlePlays: raw.dailyPuzzlePlays || {},
    completedPuzzles: raw.completedPuzzles || {},
    aiReviewLog: raw.aiReviewLog || [],
    xp: raw.xp || 0,
    pro: Boolean(raw.pro),
    proSource: raw.proSource || "",
    proTrialUntil: raw.proTrialUntil || "",
    invitedFriends: Array.isArray(raw.invitedFriends) ? raw.invitedFriends : [],
    cleanNoHintPuzzles: raw.cleanNoHintPuzzles || {},
    lastStreakDate: raw.lastStreakDate || "",
    theme: raw.theme || "light",
  };
}


function read(storage, key, fallback) {
  try {
    return JSON.parse(storage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function purgeLegacyPasswords(storage = localStorage) {
  const active = read(storage, "sudokuUser", null);
  if (isRecord(active) && Object.hasOwn(active, "password")) {
    delete active.password;
    storage.setItem("sudokuUser", JSON.stringify(active));
  }

  const accounts = read(storage, "sudokuAccounts", {});
  if (!isRecord(accounts)) return;
  let changed = false;
  for (const account of Object.values(accounts)) {
    if (!isRecord(account) || !Object.hasOwn(account, "password")) continue;
    delete account.password;
    changed = true;
  }
  if (changed) storage.setItem("sudokuAccounts", JSON.stringify(accounts));
}

export function getUser() {
  return normalizeUser(read(localStorage, "sudokuUser", null));
}

export function getAccounts() {
  const accounts = read(localStorage, "sudokuAccounts", {});
  return isRecord(accounts) ? Object.assign(Object.create(null), accounts) : Object.create(null);
}

export function findAccount(id) {
  return getAccounts()[id] || null;
}

export function saveUser(user) {
  const normalized = normalizeUser(user);
  const accounts = getAccounts();
  accounts[normalized.id] = normalized;
  localStorage.setItem("sudokuUser", JSON.stringify(normalized));
  localStorage.setItem("sudokuAccounts", JSON.stringify(accounts));
  localStorage.setItem("sudokuCurrentAccountId", normalized.id);
}

export function clearActiveUser() {
  localStorage.removeItem("sudokuUser");
  localStorage.removeItem("sudokuCurrentAccountId");
}

export function accountIdFor(method, email) {
  if (method === "guest") return `guest:${crypto.randomUUID?.() ?? Date.now()}`;
  return `${method}:${email.trim().toLowerCase()}`;
}

export function getLocalResults() {
  const results = read(localStorage, "sudokuResults", []);
  return Array.isArray(results) ? results.filter(isRecord) : [];
}

export function saveLocalResult(result) {
  let best = result;
  const isDaily = result.puzzleId?.startsWith("daily:");
  const results = getLocalResults().filter((item) => {
    if (item.userId !== result.userId || item.date !== result.date || item.puzzleId !== result.puzzleId) return true;
    if (isDaily && compareDailyPerformance(item, best) <= 0) best = item;
    return false;
  });
  results.push(best);
  localStorage.setItem("sudokuResults", JSON.stringify(results));
}
