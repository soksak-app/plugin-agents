// Checks the notices that an agent CLI shows only on its screen (docs/spec/sessions.md#screen-notices), on the rows of real screens that
// record/record.mjs recorded and record/screen.mjs cut and cleaned: Codex 0.174.0 started with a model that the account refuses, whose
// startup warning and warning count are on no record of its rollout, and Claude Code started with a model that does not exist, whose
// startup warning is in no record of its session file. The status line of the person under the input of claude is not a notice.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { screenNotices } from "../ui/sessions/screen-notices.js";

const screen = (name) => JSON.parse(readFileSync(new URL(`./mock/screens/${name}.json`, import.meta.url), "utf8"));

test("codex: the startup warning above the input and the warning count under it are notices", () => {
  assert.deepEqual(screenNotices("codex", screen("codex-warnings")), [
    { key: "warning:Your ChatGPT model list doesn't include `gpt-4.1`. Check the spelling or use /model to choose another model.",
      text: "Your ChatGPT model list doesn't include `gpt-4.1`. Check the spelling or use /model to choose another model.", data: { count: null } },
    { key: "count:3", text: "3 warnings · f2 to view", data: { count: 3 } },
  ]);
});

test("claude: the startup warning is a notice, and the status line of the person under the input is not", () => {
  assert.deepEqual(screenNotices("claude", screen("claude-warnings")), [
    { key: "warning:Model \"claude-nonexistent-9\" isn't recognized · context assumed to be 1m tokens · update Claude Code, or see the docs",
      text: "Model \"claude-nonexistent-9\" isn't recognized · context assumed to be 1m tokens · update Claude Code, or see the docs", data: { count: null } },
  ]);
});

test("a warning that wraps onto the rows under it is one notice with the rows joined", () => {
  const rows = ["⚠ Model \"x\" isn't recognized · context assumed to be 1m tokens · update Claude Code, or see", "  https://code.example/model-config", "", "───", "❯ ", "───", "  ⚠ the status line of the person"];
  assert.deepEqual(screenNotices("claude", rows).map((notice) => notice.text),
    ["Model \"x\" isn't recognized · context assumed to be 1m tokens · update Claude Code, or see https://code.example/model-config"]);
});

test("a screen without an input row gives no notice, because the transcript cannot be told from the footer", () => {
  assert.deepEqual(screenNotices("claude", ["⚠ something"]), []);
  assert.deepEqual(screenNotices("gemini", screen("claude-warnings")), []);
});

// The tracker holds the notices of the screen of a tab as warnings of its session, each once, with the time the screen first showed it
// (test/mock/timelines/codex-error.jsonl).
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

test("a notice of the screen becomes one warning of the session, which the screen drawn again does not repeat", async () => {
  const timeline = parseTimeline(readFileSync(new URL("./mock/timelines/codex-error.jsonl", import.meta.url), "utf8"));
  const window = createMockWindow(timeline, { app: "codex" });
  try {
    const notices = screenNotices("codex", screen("codex-warnings"));
    const prompt = await window.toPrompt();
    window.tracker.screenNoticed("tab", notices, "2026-12-05T05:56:47.000Z");
    await window.submit(prompt);
    window.tracker.screenNoticed("tab", notices, "2026-12-05T05:56:52.000Z");
    const warnings = window.read({ count: 1000 }).items.filter((item) => item.kind === "system" && item.subtype === "warning");
    assert.deepEqual(warnings.map((item) => [item.text, item.data, item.time]), [
      [notices[0].text, { count: null }, "2026-12-05T05:56:47.000Z"],
      [notices[1].text, { count: 3 }, "2026-12-05T05:56:47.000Z"],
    ], "each notice once, with the time the screen first showed it");
  } finally {
    window.close();
  }
});

import { screenEffort } from "../ui/sessions/screen-notices.js";

test("claude: the effort row above the input names the effort, which no record of the session file holds", () => {
  assert.equal(screenEffort("claude", screen("claude-warnings")), "high");
  assert.equal(screenEffort("codex", screen("codex-warnings")), null, "codex names its effort in its rollout");
  assert.equal(screenEffort("claude", ["● high · /effort"]), null, "a screen without an input row names none");
});

test("the effort of the screen is the effort of a session that no relay gives a status line", async () => {
  const timeline = parseTimeline(readFileSync(new URL("./mock/timelines/claude-error.jsonl", import.meta.url), "utf8"));
  const window = createMockWindow(timeline, { app: "claude-code" });
  try {
    await window.submit(await window.toPrompt());
    const rows = screen("claude-warnings");
    window.tracker.screenNoticed("tab", screenNotices("claude", rows), "2026-12-05T06:00:00.000Z", screenEffort("claude", rows));
    assert.equal(window.meta().status.effort, "high");
    assert.equal(window.read({ count: 1000 }).items.filter((item) => item.subtype === "warning").length, 1);
  } finally {
    window.close();
  }
});

// The items of a session only grow, so a reader that holds the items up to its count reads on from there; a change that is not an append,
// a session file read again from its start or an interrupt taken back, changes the generation of the read, so the reader starts over
// (docs/spec/sessions.md#commands). Claude names the session in its pid file before it writes the session file, at the first prompt.
test("a notice that the screen showed before the session file was written stays the first item, and the generation does not change", async () => {
  const timeline = parseTimeline(readFileSync(new URL("./mock/timelines/claude-error.jsonl", import.meta.url), "utf8"));
  const window = createMockWindow(timeline, { app: "claude-code" });
  try {
    const text = await window.toPrompt();
    window.tracker.screenNoticed("tab", screenNotices("claude", screen("claude-warnings")), "2026-12-05T06:00:00.000Z");
    const first = window.read({ count: 1000 });
    assert.deepEqual(first.items.map((item) => item.subtype), ["warning"]);
    await window.submit(text);
    const later = window.read({ count: 1000 });
    assert.equal(later.generation, first.generation);
    assert.equal(later.items[0].subtype, "warning", "the warning keeps its place");
    assert.equal(later.items.filter((item) => item.subtype === "warning").length, 1);
  } finally {
    window.close();
  }
});
