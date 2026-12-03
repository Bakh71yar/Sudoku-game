export function buildCoachContext(question, activity = {}, review = "") {
  return {
    question: question.trim(),
    puzzle: activity.title,
    hints: (activity.hints || []).slice(-10).map(({ cell, value }) => ({ cell, value })),
    mistakes: (activity.mistakes || []).slice(-10).map(({ cell, tried, correct }) => ({ cell, tried, correct })),
    review: review.slice(0, 500),
  };
}

export function coachFallback(status, advice) {
  let message = "AI Coach is unavailable. Built-in hints are still available.";
  if (status === 401) message = "Sign in with Google or email to use AI Coach.";
  if (status === 429) message = "Too many AI Coach requests. Try again in a minute.";
  return `${message} ${advice}`.trim();
}

export async function requestAiCoach(context, { getToken, fetchImpl = fetch } = {}) {
  try {
    const token = await getToken();
    if (!token) return { status: 401 };
    const response = await fetchImpl("/api/coach", {
      method: "POST",
      signal: AbortSignal.timeout(14_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(context),
    });
    if (!response.ok) return { status: response.status };
    const data = await response.json();
    return typeof data?.answer === "string" && data.answer.trim()
      ? { answer: data.answer.trim() }
      : { status: 502 };
  } catch {
    return { status: 503 };
  }
}
