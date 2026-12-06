// Checks the answers of the recorder to the questions of a CLI (docs/spec/sessions.md#mock): a question is answered only with the keys of
// an answer of the scenario, once the question has drawn the line of its keys, and a question that no answer of the scenario knows stops
// the recording, so no key that the scenario did not state approves anything.
import assert from "node:assert/strict";
import test from "node:test";
import { answerOf, showsLine } from "./mock/record/answers.mjs";

const PERMISSION = "Bash command touch probe-file.txt Do you want to proceed? ❯ 1. Yes 2. Yes, and always allow 3. No Esc to cancel · Tab to amend";
const SCENARIO = [{ pattern: "Do you want to proceed\\?[\\s\\S]*Esc to cancel", keys: "\u001b[B\u001b[B\r" }];

test("the answer of the scenario to a permission question is typed, not Enter", () => {
  assert.deepEqual(answerOf(PERMISSION, SCENARIO, "blocked"), { keys: "\u001b[B\u001b[B\r", pattern: SCENARIO[0].pattern });
});

test("a question that has not drawn the line of its keys is waited for", () => {
  assert.equal(answerOf("Bash command touch probe-file.txt", SCENARIO, "blocked"), null);
});

test("a drawn question that no answer of the scenario knows stops the recording, and nothing is typed", () => {
  assert.deepEqual(answerOf(PERMISSION, [], "blocked"), { stop: "unknown question" });
  assert.deepEqual(answerOf(PERMISSION, [], "done"), { stop: "unknown question" });
});

test("a screen without a question gives nothing", () => {
  assert.equal(answerOf("❯ Try \"fix lint errors\"", SCENARIO, "idle"), null);
});

// The rows of a typed line as codex wraps it at 120 columns and indents its second row.
const LINE = "Run exactly this shell command and nothing else, asking me for the permission it needs: mkdir -p /tmp/approval-check-x/a . Then reply ok.";
const WRAPPED = "› Run exactly this shell command and nothing else, asking me for the permission it needs: mkdir -p /tmp/approval-check-\n x/a . Then reply ok.";

test("Enter waits until the screen shows the whole typed line, also wrapped", () => {
  assert.equal(showsLine(WRAPPED, LINE), true);
  assert.equal(showsLine("› Run exactly this shell command and nothing else, asking me", LINE), false);
});

// Each answer that a recorded timeline holds is the keys of an answer of its scenario, typed in the order that the timeline holds them.
import { readdirSync, readFileSync, existsSync } from "node:fs";

test("every answer of a recorded timeline is an answer that its scenario states", () => {
  const timelines = new URL("./mock/timelines/", import.meta.url);
  for (const name of readdirSync(timelines).filter((file) => file.endsWith(".jsonl"))) {
    const scenario = new URL(`./mock/scenarios/${name.replace(/\.jsonl$/u, ".json")}`, import.meta.url);
    if (!existsSync(scenario)) continue;
    const stated = new Set((JSON.parse(readFileSync(scenario, "utf8")).agent.answers ?? []).map((answer) => answer.keys));
    const typed = readFileSync(new URL(name, timelines), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.op === "answer");
    for (const answer of typed) assert.ok(stated.has(answer.keys), `${name} holds the answer ${JSON.stringify(answer.keys)}, which its scenario does not state`);
  }
});

test("an answer with wait leaves the question to a later step, such as the visit of the address of a sign-in", () => {
  const SIGN_IN = "Authenticate with signin Waiting for you to sign in with your browser… > Enter to submit · Esc to go back";
  assert.deepEqual(answerOf(SIGN_IN, [{ pattern: "Authenticate with signin", wait: true }], "blocked"), { wait: true, pattern: "Authenticate with signin" });
  assert.deepEqual(answerOf(SIGN_IN, [], "blocked"), { stop: "unknown question" });
});

test("an answer with writes gives its writes, each typed as one sequence (scenarios/codex-form-typed.json)", () => {
  const FIELD = "Field 2/3 (1 required unanswered) Name › Type your answer enter to submit answer | ⌃p / ⌃n change field | f6 to decline | esc to cancel";
  assert.deepEqual(answerOf(FIELD, [{ pattern: "Field 2/3[\\s\\S]*enter to submit answer", writes: ["ada", "\r"] }], "blocked"), { keys: undefined, writes: ["ada", "\r"], pattern: "Field 2/3[\\s\\S]*enter to submit answer" });
});
