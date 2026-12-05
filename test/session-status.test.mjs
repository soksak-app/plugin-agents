// Checks the common status of a session for both kinds (docs/spec/sessions.md#model): the effort and the rate limits in one shape,
// {plan, windows: [{name, minutes, usedPercent, resetsAt}]}, from the status line of claude and from the rollout of codex
// (test/mock/timelines/codex.jsonl and claude-relay.jsonl).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { claudeRateLimits, codexRateLimits } from "../ui/sessions/rate-limits.js";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

test("the rate limits of claude and of codex take one shape", () => {
  assert.deepEqual(claudeRateLimits({ five_hour: { used_percentage: 12, resets_at: 1796659200 }, seven_day: { used_percentage: 67, resets_at: 1796659200 } }), {
    plan: null,
    windows: [
      { name: "five_hour", minutes: 300, usedPercent: 12, resetsAt: "2026-12-07T16:00:00.000Z" },
      { name: "seven_day", minutes: 10080, usedPercent: 67, resetsAt: "2026-12-07T16:00:00.000Z" },
    ],
  });
  assert.deepEqual(codexRateLimits({ primary: { used_percent: 28, window_minutes: 43200, resets_at: 1797850890 }, secondary: null, plan_type: "plus" }), {
    plan: "plus",
    windows: [{ name: "primary", minutes: 43200, usedPercent: 28, resetsAt: "2026-12-21T11:01:30.000Z" }],
  });
  assert.equal(claudeRateLimits(null), null);
  assert.equal(codexRateLimits(undefined), null);
});

test("codex: the meta values hold the effort of its turns and the rate limits of its rollout", async () => {
  const timeline = parseTimeline(readFileSync(new URL("./mock/timelines/codex.jsonl", import.meta.url), "utf8"));
  const window = createMockWindow(timeline, { app: "codex" });
  try {
    let text;
    let status = null;
    while ((text = await window.toPrompt()) !== null) {
      await window.submit(text);
      status = window.meta().status;
    }
    assert.equal(status.effort, "high");
    assert.equal(status.rateLimits.windows[0].name, "primary");
    assert.equal(status.rateLimits.windows[0].minutes, 43200);
    assert.equal(typeof status.rateLimits.windows[0].usedPercent, "number");
    assert.match(status.rateLimits.windows[0].resetsAt, /^\d{4}-\d\d-\d\dT/u);
    assert.equal(typeof status.rateLimits.plan, "string");
  } finally {
    window.close();
  }
});

test("claude: the rate limits of its status line take the common shape", async () => {
  const timeline = parseTimeline(readFileSync(new URL("./mock/timelines/claude-relay.jsonl", import.meta.url), "utf8"));
  const window = createMockWindow(timeline, { app: "claude-code" });
  try {
    let text;
    let meta = null;
    while ((text = await window.toPrompt()) !== null) {
      await window.submit(text);
      meta = window.meta();
    }
    assert.deepEqual(meta.status.rateLimits, { plan: null, windows: [{ name: "seven_day", minutes: 10080, usedPercent: 12, resetsAt: "2026-12-07T23:00:00.000Z" }] });
  } finally {
    window.close();
  }
});

// Claude writes each request to the API in its session file, with the model and the effort that the request asks for; the requests of
// the main thread, not those of a subagent, name the effort and the model of the session without the relay.
test("claude without the relay: the requests of its main thread name the effort and the model", async () => {
  for (const [name, effort, model] of [["claude-error", "high", "claude-nonexistent-9"], ["claude", "medium", null]]) {
    const timeline = parseTimeline(readFileSync(new URL(`./mock/timelines/${name}.jsonl`, import.meta.url), "utf8"));
    const window = createMockWindow(timeline, { app: "claude-code" });
    try {
      const text = await window.toPrompt();
      await window.submit(text);
      const status = window.meta().status;
      assert.equal(status?.effort, effort, name);
      if (model !== null) assert.equal(status.model.id, model, name);
      assert.equal(status.at ?? null, null, "no status line gave it");
    } finally {
      window.close();
    }
  }
});
