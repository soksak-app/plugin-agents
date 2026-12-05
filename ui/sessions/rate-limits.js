// The rate limits of a session in the one shape of every kind (docs/spec/sessions.md#model): {plan, windows: [{name, minutes, usedPercent,
// resetsAt}]}, plan the plan of the account or null, each window with its name as the CLI names it, its length in minutes, the percent of
// it that the account used and the time of its reset as an ISO 8601 text. A page reads this shape alone, whatever kind wrote it.

const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const isoOf = (seconds) => (number(seconds) === null ? null : new Date(seconds * 1000).toISOString());

// The windows of the status line of Claude Code and their lengths.
const CLAUDE_WINDOWS = [["five_hour", 300], ["seven_day", 10080]];

/** The rate limits of the rate_limits of a status line input of Claude Code, or null when it names none. */
export function claudeRateLimits(raw) {
  if (raw === null || typeof raw !== "object") return null;
  const windows = [];
  for (const [name, minutes] of CLAUDE_WINDOWS) {
    const window = raw[name];
    if (window === null || typeof window !== "object") continue;
    windows.push({ name, minutes, usedPercent: number(window.used_percentage), resetsAt: isoOf(window.resets_at) });
  }
  return { plan: null, windows };
}

/** The rate limits of the rate_limits of a token_count event of a Codex rollout, or null when it names none. */
export function codexRateLimits(raw) {
  if (raw === null || typeof raw !== "object") return null;
  const windows = [];
  for (const name of ["primary", "secondary"]) {
    const window = raw[name];
    if (window === null || typeof window !== "object") continue;
    windows.push({ name, minutes: number(window.window_minutes), usedPercent: number(window.used_percent), resetsAt: isoOf(window.resets_at) });
  }
  return { plan: typeof raw.plan_type === "string" && raw.plan_type !== "" ? raw.plan_type : null, windows };
}
