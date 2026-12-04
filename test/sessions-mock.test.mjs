// Checks the following of agent sessions against the replay of a recorded Claude Code session (docs/spec/sessions.md#mock): the mock window
// plays the CLI and its terminal from test/mock/timelines/claude.jsonl, the session program reads the mock home as the host runs it, and the
// tracker and the session commands follow the tab. Each line that the recording typed is typed with agents.session.submit, and the window
// replays the answer of the CLI to it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

const TIMELINE = parseTimeline(readFileSync(new URL("./mock/timelines/claude.jsonl", import.meta.url), "utf8"));
const PROMPTS = TIMELINE.filter((entry) => entry.op === "step" && entry.step.type === "text").map((entry) => entry.step.text);

// Plays the whole recording back and forth and gives what the tab showed: the row and the page of the conversation before each line that
// the person types and after the CLI answered it, and each state of the row as it changed.
async function play(options) {
  const window = createMockWindow(TIMELINE, { app: "claude-code", ...options });
  const turns = [];
  const states = new Set();
  const look = () => {
    const row = window.row();
    let page = null;
    try {
      page = window.read();
    } catch {
      // The session is not read before its process made its entry.
    }
    return { row, page };
  };
  try {
    let text;
    while ((text = await window.toPrompt()) !== null) {
      const before = look();
      await window.submit(text);
      turns.push({ text, before, after: look() });
      if (before.row) states.add(before.row.state);
    }
    await window.rest();
    return { turns, states, end: window.row(), window };
  } finally {
    window.close();
  }
}

test("the person types every line of the recording through agents.session.submit, and each answer reaches the row and the page", async () => {
  const { turns, end } = await play();
  assert.deepEqual(turns.map((turn) => turn.text), PROMPTS);
  for (const turn of turns.filter((entry) => !entry.text.startsWith("/"))) {
    assert.equal(turn.after.row.state, "idle", `${turn.text}: the row rests after the answer`);
    assert.ok(turn.after.page.total > (turn.before.page?.total ?? 0), `${turn.text}: the page grows`);
    // The answer of the CLI is read even when it is written after the program reported done.
    assert.ok(turn.after.page.items.some((item) => item.kind === "text" && item.time >= turn.after.page.items.findLast((entry) => entry.kind === "user").time), `${turn.text}: the answer is on the page`);
  }
  assert.equal(end, null, "the row leaves with the process");
});

test("the row is named by the agent title, then the title of /rename, and a clear starts a new session that keeps the title", async () => {
  const { turns } = await play();
  const at = (text) => turns.find((turn) => turn.text === text);
  const first = at(PROMPTS[0]);
  assert.notEqual(first.after.row.title, null);
  assert.equal(at("/compact").before.row.title, "mock title");
  const cleared = at("Say hello in one word.");
  assert.notEqual(cleared.before.row.session, at("/clear").before.row.session);
  // The new session holds only the clear itself, none of the conversation before it.
  assert.ok(cleared.before.page.items.every((item) => item.kind !== "tool" && item.kind !== "text"));
  assert.equal(cleared.after.row.title, "mock title");
});

test("a session continued in a new process shows its conversation before the first line of the person", async () => {
  const { turns } = await play();
  const last = turns.at(-1);
  const cleared = turns.find((turn) => turn.text === "Say hello in one word.");
  assert.equal(last.before.row.session, cleared.after.row.session);
  assert.ok(last.before.page.total >= cleared.after.page.total);
});

test("the conversation holds the calls of the recording: shell, files, a background task, a subagent and a question", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code" });
  try {
    let text;
    const kinds = new Set();
    const waits = new Set();
    while ((text = await window.toPrompt()) !== null) {
      await window.submit(text);
      const page = window.read({ count: 1000 });
      for (const tool of Object.values(window.tracker.stateOf("tab").tools)) kinds.add(tool.kind);
      if (text.startsWith("Use the AskUserQuestion")) waits.add(page.items.length);
      if (text.startsWith("Run `sleep 8")) {
        const tasks = Object.values(window.tracker.stateOf("tab").tasks);
        assert.deepEqual(new Set(tasks.map((task) => task.kind)), new Set(["bash", "agent"]));
        assert.ok(tasks.every((task) => task.state === "completed"), "both background tasks completed");
      }
    }
    for (const kind of ["bash", "edit", "read", "agent", "question"]) assert.ok(kinds.has(kind), `a ${kind} call`);
  } finally {
    window.close();
  }
});

test("a turn that ends while the tab is hidden leaves the session unread until the tab is shown", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code", shown: false });
  try {
    await window.submit(await window.toPrompt());
    assert.equal(window.row().unread, true);
    assert.equal(window.row().state, "unread");
    await window.show(true);
    assert.equal(window.row().unread, false);
  } finally {
    window.close();
  }
});

test("the row waits for the person while the question of the recording is open", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code" });
  try {
    let text;
    let waited = null;
    while ((text = await window.toPrompt()) !== null && waited === null) {
      await window.submit(text);
    }
    // Replays again from the start and stops at the report of the question.
    const again = createMockWindow(TIMELINE, { app: "claude-code" });
    try {
      for (;;) {
        const prompt = await again.toPrompt();
        if (prompt === null) break;
        if (!prompt.startsWith("Use the AskUserQuestion")) {
          await again.submit(prompt);
          continue;
        }
        await again.submitUntil(prompt, (entry) => entry.op === "program" && entry.record.state === "blocked");
        waited = again.row();
        break;
      }
    } finally {
      again.close();
    }
    assert.equal(waited.state, "waiting");
    assert.equal(waited.wait, "person");
  } finally {
    window.close();
  }
});

test("the meta of a followed tab names the kind, the session and the home that a resume of the session takes", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code" });
  try {
    await window.submit(await window.toPrompt());
    const meta = window.meta();
    assert.equal(meta.kind, "claude");
    assert.equal(meta.session, window.row().session);
    assert.equal(meta.home, window.replay.home);
    assert.ok(meta.cwd.startsWith("/"));
  } finally {
    window.close();
  }
});

