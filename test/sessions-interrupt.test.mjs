// Checks the interrupt of a turn (docs/spec/sessions.md#model) on the replays of recorded sessions in which the person pressed Escape twice:
// once while the agent ran a call or thought, once while it wrote its answer (test/mock/timelines/claude-interrupt.jsonl and
// codex-interrupt.jsonl). Each interrupt is a system event interrupt that ends the turn, not a prompt of the person and not a notice, and
// the next line of the person starts a new turn.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

const timeline = (name) => parseTimeline(readFileSync(new URL(`./mock/timelines/${name}.jsonl`, import.meta.url), "utf8"));

// Plays the whole recording and gives the page, the row and the model state after the answer to the last line of the person, before the
// CLI exits, with the prompts that the recording typed.
async function play(name, app) {
  const TIMELINE = timeline(name);
  const prompts = TIMELINE.filter((entry) => entry.op === "step" && entry.step.type === "text").map((entry) => entry.step.text);
  const window = createMockWindow(TIMELINE, { app });
  try {
    let text;
    let last = null;
    while ((text = await window.toPrompt()) !== null) {
      await window.submit(text);
      last = { prompts, page: window.read({ count: 1000 }), row: window.row(), state: structuredClone(window.tracker.stateOf("tab")) };
    }
    return last;
  } finally {
    window.close();
  }
}

for (const [name, app] of [["claude-interrupt", "claude-code"], ["codex-interrupt", "codex"]]) {
  test(`${name}: each interrupt is a system event interrupt that ends its turn, and the prompts are only the lines of the person`, async () => {
    const { prompts, page, row, state } = await play(name, app);
    const users = page.items.filter((item) => item.kind === "user");
    assert.deepEqual(users.map((item) => item.text), prompts, "the prompts are the lines that the person typed");
    const interrupts = page.items.filter((item) => item.kind === "system" && item.subtype === "interrupt");
    assert.equal(interrupts.length, 2, "two interrupts");
    for (const item of interrupts) {
      assert.equal(item.data.reason, "interrupted");
      assert.equal(typeof item.time, "string");
      // The interrupt ends the turn of the prompt before it, and the turn mark follows it.
      const at = page.items.indexOf(item);
      assert.equal(page.items[at + 1]?.kind, "turn", "the turn ends at the interrupt");
    }
    assert.ok(page.items.every((item) => !(item.kind === "system" && item.subtype === "notice" && /interrupt/u.test(item.text ?? ""))), "no notice of the interrupt");
    // Each interrupt follows the prompt that it stopped and comes before the next prompt.
    const order = page.items.filter((item) => item.kind === "user" || (item.kind === "system" && item.subtype === "interrupt")).map((item) => item.kind);
    assert.deepEqual(order, ["user", "system", "user", "system", "user"]);
    // Three turns: two interrupted and the last one, which ended; none is open.
    assert.equal(state.turns, 3);
    assert.equal(state.turn, null);
    assert.equal(state.lastPrompt, prompts.at(-1));
    assert.equal(row.state, "idle");
  });
}

test("claude-interrupt: the interrupt names the message that it stopped, and the answer written before the interrupt stays on the page", async () => {
  const { page } = await play("claude-interrupt", "claude-code");
  const interrupts = page.items.filter((item) => item.kind === "system" && item.subtype === "interrupt");
  for (const item of interrupts) assert.match(item.data.message, /^msg_/u);
  const second = page.items.indexOf(interrupts[1]);
  const prompt = page.items.findLastIndex((item, index) => index < second && item.kind === "user");
  assert.ok(page.items.slice(prompt, second).some((item) => item.kind === "text" && item.text !== ""), "the streamed answer before the interrupt");
});

test("codex-interrupt: the interrupt holds the duration of the turn, and the call that it stopped is stopped", async () => {
  const { page, state } = await play("codex-interrupt", "codex");
  const interrupts = page.items.filter((item) => item.kind === "system" && item.subtype === "interrupt");
  for (const item of interrupts) assert.equal(item.data.message, null);
  const turns = page.items.filter((item, index) => item.kind === "turn" && page.items[index - 1]?.subtype === "interrupt");
  assert.ok(turns.every((item) => Number.isInteger(item.durationMs) && item.durationMs > 0), "the turn mark of an interrupt holds its duration");
  const stopped = Object.values(state.tools).filter((tool) => tool.end !== null && tool.end <= interrupts[0].time);
  assert.ok(stopped.length >= 1, "a call ran before the first interrupt");
  assert.equal(stopped.at(-1).state, "stopped");
});
