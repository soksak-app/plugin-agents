// Checks the views of a session (docs/spec/sessions.md#views) on the replay of the recorded Claude Code session
// (test/mock/timelines/claude.jsonl): a tab of another plugin in the card of the terminal tab declares that it shows the session of the
// terminal tab. While that tab is the shown tab of its card, the session is shown: it gives no notice and is not unread. While it is hidden,
// and after it closed, the session gives its notices as a hidden terminal tab does.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

const TIMELINE = parseTimeline(readFileSync(new URL("./mock/timelines/claude.jsonl", import.meta.url), "utf8"));
const QUESTION = "Use the AskUserQuestion";

// Replays the recording with the terminal tab hidden and the tab viewer in its card, runs before(window) at the first line of the person,
// and returns the notices from then up to the question of the recording, with the row then. The notice of the question of the folder trust
// at the start of the CLI comes before.
async function noticesOf(viewer, before) {
  const window = createMockWindow(TIMELINE, { app: "claude-code", shown: false, viewer });
  try {
    let first = true;
    let from = 0;
    for (;;) {
      const text = await window.toPrompt();
      assert.notEqual(text, null);
      if (first) {
        await before(window);
        from = window.notices.length;
      }
      first = false;
      if (text.startsWith(QUESTION)) {
        await window.submitUntil(text, (entry) => entry.op === "program" && entry.record.state === "blocked");
        return { notices: window.notices.slice(from).map(({ reason }) => reason), row: window.row() };
      }
      await window.submit(text);
    }
  } finally {
    window.close();
  }
}

test("a shown view of the session gives no notice, and the session is not unread", async () => {
  const { notices, row } = await noticesOf("shown", (window) => window.tracker.view("viewer", "tab"));
  assert.deepEqual(notices, []);
  assert.equal(row.unread, false);
  assert.equal(row.state, "waiting");
});

test("a hidden view of the session gives the notices of a hidden tab, and the session is unread", async () => {
  const hidden = await noticesOf("hidden", (window) => window.tracker.view("viewer", "tab"));
  assert.ok(hidden.notices.filter((reason) => reason === "turn").length >= 2, "a notice at the end of each turn");
  assert.equal(hidden.notices.at(-1), "waiting");
  // The view shows again and the session is seen.
  const shownAgain = createMockWindow(TIMELINE, { app: "claude-code", shown: false, viewer: "hidden" });
  try {
    await shownAgain.toPrompt();
    shownAgain.tracker.view("viewer", "tab");
    await shownAgain.submit(TIMELINE.find((entry) => entry.op === "step" && entry.step.type === "text").step.text);
    assert.equal(shownAgain.row().unread, true);
    await shownAgain.viewer("shown");
    assert.equal(shownAgain.row().unread, false);
  } finally {
    shownAgain.close();
  }
});

test("the view ends when its tab closes, so the same tab that opens again shows nothing until it declares again", async () => {
  const closed = await noticesOf("shown", async (window) => {
    window.tracker.view("viewer", "tab");
    await window.viewer(null);
    await window.viewer("shown");
  });
  assert.ok(closed.notices.filter((reason) => reason === "turn").length >= 2, "a notice at the end of each turn");
  assert.equal(closed.notices.at(-1), "waiting");
});

test("a view of no session ends the view of its tab", async () => {
  const ended = await noticesOf("shown", (window) => {
    window.tracker.view("viewer", "tab");
    window.tracker.view("viewer", null);
  });
  assert.equal(ended.notices.at(-1), "waiting");
});

test("a view is refused for a viewer that is not a tab of the window and for a tab whose session is not followed", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code", shown: false, viewer: "shown" });
  try {
    await window.toPrompt();
    assert.throws(() => window.tracker.view("elsewhere", "tab"), /viewer elsewhere is not a tab of the window/u);
    assert.throws(() => window.tracker.view("viewer", "t9"), /tab t9 runs no agent of a known kind/u);
  } finally {
    window.close();
  }
});
