// Checks the following of agent sessions against the replay of a recorded Codex session (docs/spec/sessions.md#codex): the mock window
// plays the CLI and its terminal from test/mock/timelines/codex.jsonl, a mock process holds open the thread locks and rollouts that the CLI
// held, the session program finds the thread of that process and reads the mock home as the host runs it, and the tracker and the session
// commands follow the tab. Each line that the recording typed is typed with agents.session.submit, and the window replays the answer of the
// CLI to it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

const TIMELINE = parseTimeline(readFileSync(new URL("./mock/timelines/codex.jsonl", import.meta.url), "utf8"));
const PROMPTS = TIMELINE.filter((entry) => entry.op === "step" && entry.step.type === "text").map((entry) => entry.step.text);
const SUBAGENT = "01a2400a-e17b-7763-9436-156a562074e8";

// Plays the whole recording back and forth and gives what the tab showed before each line that the person types and after the CLI
// answered it, with the model state after the answer.
async function play(options) {
  const window = createMockWindow(TIMELINE, { app: "codex", ...options });
  const turns = [];
  const look = () => {
    const row = window.row();
    let page = null;
    let meta = null;
    try {
      page = window.read({ count: 1000 });
      meta = window.meta();
    } catch {
      // The thread is not read before the process holds its lock.
    }
    return { row, page, meta, state: structuredClone(window.tracker.stateOf("tab")) };
  };
  try {
    let text;
    while ((text = await window.toPrompt()) !== null) {
      const before = look();
      await window.submit(text);
      turns.push({ text, before, after: look() });
    }
    await window.rest();
    return { turns, end: window.row(), runs: window.runs };
  } finally {
    window.close();
  }
}

const played = play();
const at = async (text) => (await played).turns.find((turn) => turn.text === text);

test("the person types every line of the recording through agents.session.submit, and each answer reaches the row and the page", async () => {
  const { turns, end, runs } = await played;
  assert.deepEqual(turns.map((turn) => turn.text), PROMPTS);
  for (const turn of turns.filter((entry) => !entry.text.startsWith("/"))) {
    assert.equal(turn.after.row.kind, "codex");
    assert.equal(turn.after.row.state, "idle", `${turn.text}: the row rests after the answer`);
    assert.ok(turn.after.page.total > (turn.before.page?.total ?? 0), `${turn.text}: the page grows`);
    const prompt = turn.after.page.items.findLast((item) => item.kind === "user");
    assert.equal(prompt.text, turn.text, `${turn.text}: the prompt is on the page`);
    assert.ok(turn.after.page.items.some((item) => item.kind === "text" && item.time >= prompt.time), `${turn.text}: the answer is on the page`);
  }
  assert.equal(end, null, "the row leaves with the process");
  // The session program ran its codex modes, and its watch reported the changes of the thread.
  assert.ok(runs.some((args) => args[0] === "codex-locate"));
  assert.ok(runs.some((args) => args[0] === "codex-watch"));
});

test("the row is named by the name that Codex gave the thread, and the model and sandbox of the turn reach the meta values", async () => {
  const first = await at(PROMPTS[0]);
  assert.equal(first.after.row.title, "Create and update notes.txt");
  assert.equal(first.after.meta.model, "gpt-5.6-luna");
  assert.equal(first.after.meta.permissionMode, "workspace-write");
  assert.ok(first.after.meta.context.tokens > 0);
  assert.equal(first.after.meta.cwd, first.after.row.cwd);
});

test("the first turn holds a shell command, two patches and the written file", async () => {
  const { after } = await at(PROMPTS[0]);
  const tools = Object.values(after.state.tools);
  assert.deepEqual(tools.map((tool) => [tool.kind, tool.state]), [["bash", "done"], ["edit", "done"], ["edit", "done"], ["bash", "done"]]);
  assert.equal(tools[0].input.command, "ls -la");
  assert.equal(tools[3].result.stdout, "hi\n");
  assert.equal(tools[3].result.exitCode, 0);
  assert.deepEqual(Object.values(after.state.files).map((file) => [file.path.split("/").pop(), file.op, file.count]), [["notes.txt", "create", 2]]);
  assert.equal(after.state.turns, 1);
});

test("a goal of the plan turn and a subagent that ends are read as calls and a completed task", async () => {
  const plan = await at(PROMPTS[1]);
  assert.ok(Object.values(plan.after.state.tools).some((tool) => tool.kind === "plan" && tool.name === "create_goal"));
  const spawn = await at(PROMPTS[2]);
  const agents = Object.values(spawn.after.state.tools).filter((tool) => tool.kind === "agent");
  assert.deepEqual(agents.map((tool) => tool.name), ["multi_agent_v1__spawn_agent", "multi_agent_v1__wait_agent"]);
  assert.deepEqual(agents[0].result.agents, [SUBAGENT]);
  assert.equal(spawn.after.state.tasks[SUBAGENT].state, "completed");
  // The rollout of the subagent is not the session of the tab.
  assert.equal(spawn.after.row.session, plan.after.row.session);
});

test("/compact adds a compaction, and /new starts a new thread whose page holds none of the conversation before it", async () => {
  const compact = await at("/compact");
  assert.equal(compact.after.state.compactions, 1);
  const fresh = await at("Say hello in one word.");
  const before = await at("/new");
  assert.notEqual(fresh.before.row.session, before.before.row.session, "the thread of the process changed at /new");
  assert.equal(fresh.before.row.file, null, "the new thread has no rollout before its first prompt");
  assert.notEqual(fresh.after.row.file, null);
  assert.ok(fresh.after.page.items.every((item) => item.kind !== "tool"));
});

test("codex resume in a new process shows the conversation of the thread before the first line of the person", async () => {
  const fresh = await at("Say hello in one word.");
  const last = await at(PROMPTS.at(-1));
  assert.equal(last.before.row.session, fresh.after.row.session);
  assert.ok(last.before.page.total >= fresh.after.page.total);
  assert.ok(last.before.page.items.some((item) => item.kind === "user" && item.text === "Say hello in one word."));
});

test("a turn that ends while the tab is hidden leaves the session unread until the tab is shown", async () => {
  const window = createMockWindow(TIMELINE, { app: "codex", shown: false });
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
