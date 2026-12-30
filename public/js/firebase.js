import { compareDailyPerformance, mergeCloudProfile, todayKey } from "./progress.js";
import { findAccount, getUser, saveUser } from "./storage.js";

let servicesPromise;

export function getFirebaseServices() {
  servicesPromise ??= initializeServices().catch((error) => {
    servicesPromise = undefined;
    throw error;
  });
  return servicesPromise;
}

async function initializeServices() {
  const response = await fetch("/api/config", { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error("Firebase configuration unavailable");
  const { firebase } = await response.json();
  if (!firebase) throw Object.assign(new Error("Firebase is not configured"), { code: "app/firebase-unconfigured" });

  const [appModule, authModule, firestoreModule] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.12.4/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/10.12.4/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/10.12.4/firebase-firestore.js"),
  ]);
  const app = appModule.getApps()[0] || appModule.initializeApp(firebase);
  const auth = authModule.getAuth(app);
  auth.languageCode = "en";
  await authModule.setPersistence(auth, authModule.browserLocalPersistence);
  const provider = new authModule.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return { auth, provider, authModule, db: firestoreModule.getFirestore(app), firestoreModule };
}

export async function verifiedSession(profile) {
  if (!profile.firebaseUid || !["google", "email"].includes(profile.method)) return null;
  const services = await getFirebaseServices();
  await services.auth.authStateReady();
  return services.auth.currentUser?.uid === profile.firebaseUid ? services : null;
}

export async function signInEmailUser({ email, password, create }) {
  const { auth, authModule } = await getFirebaseServices();
  return create
    ? authModule.createUserWithEmailAndPassword(auth, email, password)
    : authModule.signInWithEmailAndPassword(auth, email, password);
}

export async function sendPasswordReset(email) {
  const { auth, authModule } = await getFirebaseServices();
  try {
    await authModule.sendPasswordResetEmail(auth, email);
  } catch (error) {
    // Do not reveal whether an address has an account.
    if (error?.code !== "auth/user-not-found") throw error;
  }
}

// Reads the cloud profile and merges it with the local one before writing, so
// signing in on a new device restores progress instead of overwriting it.
export async function saveFirebaseProfile(user) {
  try {
    const services = await verifiedSession(user);
    if (!services) return false;
    const { doc, runTransaction, serverTimestamp } = services.firestoreModule;
    const id = `${user.method}:${user.firebaseUid}`;
    const reference = doc(services.db, "profiles", id);
    const merged = await runTransaction(services.db, async (transaction) => {
      const saved = await transaction.get(reference);
      const merged = mergeCloudProfile(user, saved.exists() ? saved.data() : null);
      transaction.set(reference, {
        id,
        name: merged.name,
        city: merged.city,
        method: merged.method,
        avatarId: merged.avatarId,
        pro: Boolean(merged.pro),
        proSource: merged.proSource,
        proTrialUntil: merged.proTrialUntil,
        cleanNoHintPuzzles: merged.cleanNoHintPuzzles,
        xp: merged.xp,
        completedPuzzles: merged.completedPuzzles,
        dailyStats: merged.dailyStats,
        dailyHintUsage: merged.dailyHintUsage,
        dailyAiUsage: merged.dailyAiUsage,
        dailyPuzzlePlays: merged.dailyPuzzlePlays,
        lastStreakDate: merged.lastStreakDate,
        totalSeconds: merged.totalSeconds,
        completed: merged.completed,
        averageSeconds: merged.averageSeconds,
        streak: merged.streak,
        accuracy: merged.accuracy,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      return merged;
    });
    // The player may have continued or signed out while the request was running.
    const active = getUser();
    if (active.id === user.id && findAccount(user.id)) saveUser(mergeCloudProfile(active, merged));
    return true;
  } catch {
    console.warn("Firebase profile sync unavailable.");
    return false;
  }
}

export async function saveFirebaseResult(result, user) {
  try {
    const services = await verifiedSession(user);
    if (!services) return;
    const { doc, runTransaction, setDoc, serverTimestamp } = services.firestoreModule;
    const userId = `${user.method}:${user.firebaseUid}`;
    const id = `${result.date}_${result.puzzleId}_${userId}`;
    const reference = doc(services.db, "leaderboardResults", id);
    const fields = {
      userId,
      name: result.name,
      city: result.city,
      date: result.date,
      puzzleId: result.puzzleId,
      level: result.level,
      seconds: result.seconds,
      mistakes: result.mistakes,
      hints: result.hints,
      accuracy: result.accuracy,
      xp: result.xp,
      score: result.score,
      updatedAt: serverTimestamp(),
    };
    if (result.puzzleId.startsWith("daily:")) {
      await runTransaction(services.db, async (transaction) => {
        const previous = await transaction.get(reference);
        if (!previous.exists() || compareDailyPerformance(result, previous.data()) < 0) {
          transaction.set(reference, fields);
        }
      });
    } else {
      await setDoc(reference, fields);
    }
  } catch {
    console.warn("Firebase leaderboard sync unavailable.");
  }
}

export async function loadFirebaseResults(date = todayKey()) {
  try {
    const { db, firestoreModule } = await getFirebaseServices();
    const { collection, getDocs, query, where, limit } = firestoreModule;
    let timer;
    try {
      const snapshot = await Promise.race([
        getDocs(query(collection(db, "leaderboardResults"), where("date", "==", date), limit(500))),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Leaderboard timed out")), 3000);
        }),
      ]);
      return snapshot.docs.map((entry) => entry.data());
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}
