export function calculateScore({ seconds, mistakes, hints, accuracy, level }) {
  const levelMultiplier = { easy: 1, medium: 1.35, hard: 1.8, expert: 2.25, master: 2.8 }[level] || 1;
  const base = 220 * levelMultiplier;
  const speedBonus = Math.max(0, 160 - seconds * 0.45);
  const accuracyBonus = accuracy * 1.15;
  const hintPenalty = hints * 35;
  const mistakePenalty = mistakes * 28;
  return Math.max(10, Math.round(base + speedBonus + accuracyBonus - hintPenalty - mistakePenalty));
}

export function compareDailyPerformance(a, b) {
  return (b.accuracy || 0) - (a.accuracy || 0)
    || (a.hints || 0) - (b.hints || 0)
    || (a.seconds || 0) - (b.seconds || 0);
}

export function bestDailyRows(results) {
  const byUser = new Map();
  results.forEach((result) => {
    if (!result.userId) return;
    const previous = byUser.get(result.userId);
    if (!previous || compareDailyPerformance(result, previous) < 0) {
      byUser.set(result.userId, result);
    }
  });
  return [...byUser.values()].sort((a, b) => compareDailyPerformance(a, b) || (b.score || 0) - (a.score || 0));
}


function compareArena(a, b) {
  return (b.xp || 0) - (a.xp || 0)
    || (b.completed || 0) - (a.completed || 0)
    || (b.accuracy || 0) - (a.accuracy || 0)
    || (a.seconds ?? Infinity) - (b.seconds ?? Infinity)
    || (a.mistakes ?? Infinity) - (b.mistakes ?? Infinity);
}

export function bestArenaRows(results) {
  const byUser = new Map();
  for (const result of results) {
    if (!result.userId) continue;
    const previous = byUser.get(result.userId);
    if (!previous || compareArena(result, previous) < 0) byUser.set(result.userId, result);
  }
  return [...byUser.values()].sort(compareArena);
}

export function todayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function updateDailyStreak(user, dayKey = todayKey()) {
  if (user.lastStreakDate === dayKey) return user.streak || 1;
  const day = new Date(`${dayKey}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  user.streak = user.lastStreakDate === todayKey(day) ? (user.streak || 0) + 1 : 1;
  user.lastStreakDate = dayKey;
  return user.streak;
}

function mergeRecords(local, cloud, choose) {
  const merged = { ...cloud, ...local };
  for (const key of Object.keys(merged)) {
    if (local?.[key] !== undefined && cloud?.[key] !== undefined) merged[key] = choose(local[key], cloud[key]);
  }
  return merged;
}

/**
 * Combine this browser's profile with the saved cloud profile. Repeating the
 * merge changes nothing, and neither side can reset the other to zero.
 */
export function mergeCloudProfile(local, cloud) {
  if (!cloud) return local;
  const earliest = (a, b) => ((b.completedAt || "") < (a.completedAt || "") ? b : a);
  const busiest = (a, b) => ((b.games || 0) > (a.games || 0) ? b : a);
  const highest = (a, b) => Math.max(a || 0, b || 0);

  // Averages only make sense with the totals they were calculated from.
  const cloudLeads = (cloud.completed || 0) - (local.completed || 0) || (cloud.xp || 0) - (local.xp || 0);
  const totals = cloudLeads > 0 ? cloud : local;
  const localDay = local.lastStreakDate || "";
  const cloudDay = cloud.lastStreakDate || "";
  const streak = localDay === cloudDay
    ? highest(local.streak, cloud.streak)
    : (cloudDay > localDay ? cloud : local).streak || 0;

  return {
    ...local,
    xp: highest(local.xp, cloud.xp),
    completed: totals.completed || 0,
    totalSeconds: totals.totalSeconds || 0,
    averageSeconds: totals.averageSeconds || 0,
    accuracy: totals.accuracy || 0,
    streak,
    lastStreakDate: cloudDay > localDay ? cloudDay : localDay,
    pro: Boolean(local.pro || cloud.pro),
    proSource: local.proSource || cloud.proSource || "",
    proTrialUntil: [local.proTrialUntil || "", cloud.proTrialUntil || ""].sort()[1],
    completedPuzzles: mergeRecords(local.completedPuzzles, cloud.completedPuzzles, earliest),
    cleanNoHintPuzzles: mergeRecords(local.cleanNoHintPuzzles, cloud.cleanNoHintPuzzles, earliest),
    dailyStats: mergeRecords(local.dailyStats, cloud.dailyStats, busiest),
    dailyHintUsage: mergeRecords(local.dailyHintUsage, cloud.dailyHintUsage, highest),
    dailyAiUsage: mergeRecords(local.dailyAiUsage, cloud.dailyAiUsage, highest),
    dailyPuzzlePlays: mergeRecords(local.dailyPuzzlePlays, cloud.dailyPuzzlePlays, highest),
  };
}
