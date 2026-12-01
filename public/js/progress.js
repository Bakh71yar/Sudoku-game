export function calculateScore({ seconds, mistakes, hints, accuracy, level }) {
  const levelMultiplier = { easy: 1, medium: 1.35, hard: 1.8, expert: 2.25, master: 2.8 }[level] || 1;
  const base = 220 * levelMultiplier;
  const speedBonus = Math.max(0, 160 - seconds * 0.45);
  const accuracyBonus = accuracy * 1.15;
  const hintPenalty = hints * 35;
  const mistakePenalty = mistakes * 28;
  return Math.max(10, Math.round(base + speedBonus + accuracyBonus - hintPenalty - mistakePenalty));
}

export function bestDailyRows(results) {
  const byUser = new Map();
  results.forEach((result) => {
    if (!result.userId) return;
    const previous = byUser.get(result.userId);
    if (
      !previous ||
      (result.accuracy || 0) > (previous.accuracy || 0) ||
      ((result.accuracy || 0) === (previous.accuracy || 0) &&
        (result.hints || 0) < (previous.hints || 0)) ||
      ((result.accuracy || 0) === (previous.accuracy || 0) &&
        (result.hints || 0) === (previous.hints || 0) &&
        (result.seconds || 0) < (previous.seconds || 0))
    ) {
      byUser.set(result.userId, result);
    }
  });
  return [...byUser.values()].sort((a, b) => {
    if ((b.accuracy || 0) !== (a.accuracy || 0)) return (b.accuracy || 0) - (a.accuracy || 0);
    if ((a.hints || 0) !== (b.hints || 0)) return (a.hints || 0) - (b.hints || 0);
    if ((a.seconds || 0) !== (b.seconds || 0)) return (a.seconds || 0) - (b.seconds || 0);
    return (b.score || 0) - (a.score || 0);
  });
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
