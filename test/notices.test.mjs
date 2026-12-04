// Checks the notices of the followed sessions (docs/spec/sessions.md#notices) on the replay of the recorded Claude Code session
// (test/mock/timelines/claude.jsonl): a hidden tab gives a notice when its session ends a turn and when it waits for the person, and a
// shown tab gives none.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sessionNotice } from "../ui/sessions/notices.js";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

const TIMELINE = parseTimeline(readFileSync(new URL("./mock/timelines/claude.jsonl", import.meta.url), "utf8"));

async function noticesOf(shown, until) {
  const window = createMockWindow(TIMELINE, { app: "claude-code", shown });
  try {
    for (;;) {
      const text = await window.toPrompt();
      assert.notEqual(text, null);
      if (text.startsWith(until)) {
        await window.submitUntil(text, (entry) => entry.op === "program" && entry.record.state === "blocked");
        return window.notices.map(({ reason, tab, card }) => ({ reason, tab, card }));
      }
      await window.submit(text);
    }
  } finally {
    window.close();
  }
}

test("a hidden tab gives a notice at the end of each turn and when the session waits for the answer of its question", async () => {
  const notices = await noticesOf(false, "Use the AskUserQuestion");
  assert.deepEqual(notices.at(-1), { reason: "waiting", tab: "tab", card: "card" });
  assert.ok(notices.filter((notice) => notice.reason === "turn").length >= 2, "the turns before the question each ended with a notice");
  assert.ok(notices.every((notice) => notice.tab === "tab" && notice.card === "card"));
});

test("a shown tab gives no notice", async () => {
  assert.deepEqual(await noticesOf(true, "Use the AskUserQuestion"), []);
});

test("the notice of a session names the card, its title and what happened, and goes to the system notifications with the tab to show", () => {
  assert.deepEqual(sessionNotice({ tab: "t1", card: "c1", kind: "claude", reason: "waiting", title: "fix the build" }), {
    card: "c1", kind: "warning", title: "fix the build", text: "응답이 필요해요.", system: true,
    action: { label: "탭 보기", command: "agents.running.select", params: { tab: "t1" } },
  });
  assert.deepEqual(sessionNotice({ tab: "t1", card: "c1", kind: "claude", reason: "turn", title: null }), {
    card: "c1", kind: "info", title: "claude", text: "턴을 마쳤어요.", system: true,
    action: { label: "탭 보기", command: "agents.running.select", params: { tab: "t1" } },
  });
  assert.equal(sessionNotice({ tab: "t1", card: "c1", kind: "claude", reason: "turn", title: "x".repeat(200) }).title.length, 120);
});
