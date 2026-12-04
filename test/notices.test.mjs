// Checks the notices of the followed sessions (docs/spec/sessions.md#notices) on the replay of the recorded Claude Code session
// (test/mock/timelines/claude.jsonl): a hidden tab gives a notice when its session ends a turn and when it waits for the person, and a
// shown tab gives none.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSessionNotices, sessionNotice } from "../ui/sessions/notices.js";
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

test("the wait of a hidden tab ends when the person answers the question, which the tracker reports for the tab and its card", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code", shown: false });
  try {
    for (;;) {
      const text = await window.toPrompt();
      assert.notEqual(text, null);
      if (text.startsWith("Use the AskUserQuestion")) {
        await window.submitUntil(text, (entry) => entry.op === "program" && entry.record.state === "blocked");
        break;
      }
      await window.submit(text);
    }
    // The waits before the question, such as a permission, ended before it.
    const before = window.answered.length;
    await window.rest();
    assert.deepEqual(window.answered.slice(before, before + 1), [{ tab: "tab", card: "card" }]);
  } finally {
    window.close();
  }
});

test("the notices of the sessions close the waiting notice of a tab when its wait ends, and leave the notice of a turn", async () => {
  const calls = [];
  let next = 0;
  const call = async (name, params) => {
    calls.push([name, params]);
    if (name === "core.notices.add") return { id: `n${(next += 1)}` };
    if (params.id === "n3") throw new Error("notice n3 is not shown");
    return null;
  };
  const errors = [];
  const notices = createSessionNotices(call, (error) => errors.push(error.message));
  await notices.add({ tab: "t1", card: "c1", kind: "claude", reason: "waiting", title: "a" });
  await notices.add({ tab: "t2", card: "c2", kind: "claude", reason: "turn", title: "b" });
  await notices.answered({ tab: "t1" });
  await notices.answered({ tab: "t2" });
  await notices.answered({ tab: "t1" });
  assert.deepEqual(calls.filter(([name]) => name === "core.notices.close"), [["core.notices.close", { id: "n1" }]]);
  // A notice that the person closed already is not shown, so its close is no error.
  await notices.add({ tab: "t3", card: "c3", kind: "claude", reason: "waiting", title: "c" });
  await notices.answered({ tab: "t3" });
  assert.deepEqual(errors, []);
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
