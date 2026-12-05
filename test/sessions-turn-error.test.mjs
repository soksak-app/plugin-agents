// Checks the error of a failed turn (docs/spec/sessions.md#codex) on the replay of a recorded Codex session
// (test/mock/timelines/codex-error.jsonl): Codex started with a model that the account does not serve, took one line, and ended the turn
// with task_complete whose error names the refusal and whose last answer is null, while the program reported error.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

const TIMELINE = parseTimeline(readFileSync(new URL("./mock/timelines/codex-error.jsonl", import.meta.url), "utf8"));
const PROMPTS = TIMELINE.filter((entry) => entry.op === "step" && entry.step.type === "text").map((entry) => entry.step.text);
const REFUSAL = "The 'gpt-4.1' model is not supported when using Codex with a ChatGPT account.";

test("codex: a turn that ends with an error gives the error as a system item before the end of the turn", async () => {
  const window = createMockWindow(TIMELINE, { app: "codex" });
  try {
    assert.equal(await window.toPrompt(), PROMPTS[0]);
    await window.submit(PROMPTS[0]);
    const page = window.read({ count: 1000 });
    const prompt = page.items.findLastIndex((item) => item.kind === "user");
    assert.equal(page.items[prompt].text, PROMPTS[0]);
    const after = page.items.slice(prompt + 1);
    assert.deepEqual(after.map((item) => item.kind), ["system", "turn"], "the error and the end of the turn follow the prompt");
    assert.equal(after[0].subtype, "error");
    assert.equal(after[0].text, REFUSAL);
    assert.deepEqual(after[0].data, { status: null });
    assert.equal(window.tracker.stateOf("tab").turn, null, "the turn has ended");
    assert.equal(window.tracker.stateOf("tab").turns, 1);
  } finally {
    window.close();
  }
});
