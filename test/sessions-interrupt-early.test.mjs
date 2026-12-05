// Checks the interrupt of a turn that the agent had not answered (docs/spec/sessions.md#interrupts) on the replay of a recorded claude
// session with the relay (test/mock/timelines/claude-interrupt-early.jsonl): the person pressed Escape 1.3 s and 2.4 s after two prompts,
// before the model answered, and Claude Code wrote the prompt and no interrupt record and ran no Stop hook; then Escape 8 s after a prompt
// whose call ran, and Claude Code wrote the stopped result and the interrupt record after the program reported idle; then a line whose
// turn ended with Stop.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

const timeline = (name) => parseTimeline(readFileSync(new URL(`./mock/timelines/${name}.jsonl`, import.meta.url), "utf8"));
const TIMELINE = timeline("claude-interrupt-early");
const PROMPTS = TIMELINE.filter((entry) => entry.op === "step" && entry.step.type === "text").map((entry) => entry.step.text);
const idle = (entry) => entry.op === "program" && entry.record.state === "idle";
const interrupts = (page) => page.items.filter((item) => item.kind === "system" && item.subtype === "interrupt");

test("an interrupt before the answer ends the turn when the program is idle, and a later interrupt record of the same turn ends it once", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code" });
  try {
    // The two prompts that the person interrupted before the model answered end at the report idle, with no record of the session file.
    for (const at of [0, 1]) {
      assert.equal(await window.toPrompt(), PROMPTS[at]);
      await window.submitUntil(PROMPTS[at], idle);
      const state = window.tracker.stateOf("tab");
      assert.equal(state.turn, null, `the turn of prompt ${at + 1} ends at idle`);
      const page = window.read({ count: 1000 });
      assert.deepEqual(interrupts(page).map((item) => item.data), Array.from({ length: at + 1 }, () => ({ reason: "interrupted", message: null })));
      assert.deepEqual(page.items.slice(-2).map((item) => item.kind), ["system", "turn"], "the interrupt and the end of the turn follow the prompt");
      const prompt = page.items.findLastIndex((item) => item.kind === "user");
      assert.equal(page.items[prompt].text, PROMPTS[at]);
      assert.ok(page.items.slice(prompt).every((item) => !["text", "thinking", "tool"].includes(item.kind)), "no answer before the interrupt");
      assert.equal(window.row().state, "idle");
    }
    // The third prompt ran a call: the program reports idle before Claude Code writes the stopped result and the interrupt record, so the
    // turn ends at idle first, and the record then ends it once, after the result, with the message that it stopped.
    assert.equal(await window.toPrompt(), PROMPTS[2]);
    await window.submitUntil(PROMPTS[2], idle);
    assert.equal(window.tracker.stateOf("tab").turn, null, "the turn of the call ends at idle");
    const ended = window.read({ count: 1000 });
    assert.equal(await window.toPrompt(), PROMPTS[3]);
    const page = window.read({ count: 1000 });
    // The record takes the interrupt at idle back, which removes items before the end, so the generation of the read changes.
    assert.equal(page.generation, ended.generation + 1, "an interrupt taken back changes the generation");
    const ends = interrupts(page);
    assert.equal(ends.length, 3, "one interrupt for each interrupted turn");
    assert.match(ends[2].data.message, /^msg_/u, "the record names the stopped message");
    const third = page.items.indexOf(ends[2]);
    assert.equal(page.items[third + 1].kind, "turn");
    assert.equal(page.items.slice(page.items.findLastIndex((item) => item.kind === "user"), third).filter((item) => item.kind === "tool").length, 1, "the call comes before the end");
    assert.equal(page.items.filter((item) => item.kind === "turn").length, 3, "each interrupted turn ends once");
    // The last line ends with Stop and gets no interrupt.
    await window.submit(PROMPTS[3]);
    const last = window.read({ count: 1000 });
    assert.equal(interrupts(last).length, 3, "a turn that ends with Stop gets no interrupt");
    assert.deepEqual(last.items.filter((item) => item.kind === "user").map((item) => item.text), PROMPTS);
    assert.equal(window.tracker.stateOf("tab").turns, 4);
  } finally {
    window.close();
  }
});

test("codex: an interrupt 0.2 s and 0.8 s after a prompt ends the turn by the turn_aborted that Codex writes", async () => {
  const codex = timeline("codex-interrupt-early");
  const prompts = codex.filter((entry) => entry.op === "step" && entry.step.type === "text").map((entry) => entry.step.text);
  const window = createMockWindow(codex, { app: "codex" });
  try {
    for (const at of [0, 1, 2]) {
      assert.equal(await window.toPrompt(), prompts[at]);
      // Before the next line of the person, the turn that the person interrupted has ended.
      if (at > 0) {
        assert.equal(window.tracker.stateOf("tab").turn, null, `the turn of prompt ${at} ends`);
        assert.equal(interrupts(window.read({ count: 1000 })).length, at);
      }
      await window.submit(prompts[at]);
    }
    const page = window.read({ count: 1000 });
    assert.equal(interrupts(page).length, 2, "the turn that ends gets no interrupt");
    // Codex aborted the turn 0.2 s after its prompt before it wrote the prompt to the rollout, so the page holds the interrupt of that turn
    // without its prompt.
    assert.deepEqual(page.items.filter((item) => item.kind === "user").map((item) => item.text), prompts.slice(1));
    assert.equal(window.tracker.stateOf("tab").turns, 3);
  } finally {
    window.close();
  }
});
