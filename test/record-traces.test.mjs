// Checks that a recording (test/mock/record/record.mjs, docs/spec/sessions.md#mock) leaves no trace of its project folder outside its
// timeline, whether it ends or stops: the folder, its entry in ~/.claude.json, the folder of its sessions in ~/.claude/projects, the folder
// of its tasks under /tmp and its trust in ~/.codex/config.toml are removed, and every other entry of those files stays as it was. The CLI
// of the recording is trace-cli.mjs, which leaves those traces as Claude Code and Codex leave them, in a home of the check.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const RECORD = fileURLToPath(new URL("./mock/record/record.mjs", import.meta.url));
const CLI = fileURLToPath(new URL("./mock/record/trace-cli.mjs", import.meta.url));
const CLAUDE = `${JSON.stringify({ numStartups: 3, projects: { "/keep": { allowedTools: ["Read"] } }, theme: "dark" }, null, 2)}`;
const CODEX = `model = "gpt"\n\n[projects."/keep"]\ntrust_level = "trusted"\n`;

function record(t, args) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agents-record-traces-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const temporary = join(root, "tmp");
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(temporary);
  writeFileSync(join(home, ".claude.json"), CLAUDE);
  writeFileSync(join(home, ".codex", "config.toml"), CODEX);
  const scenario = join(root, "scenario.json");
  writeFileSync(scenario, JSON.stringify({
    agent: { program: CLI, home: ".claude", ignored: "^$", answers: [] },
    steps: [{ type: "start", args, ms: 1500 }, { type: "exit" }],
  }));
  const timeline = join(root, "timeline.jsonl");
  const run = spawnSync(process.execPath, [RECORD, scenario, timeline], { env: { ...process.env, HOME: home, TMPDIR: `${temporary}/` }, encoding: "utf8", timeout: 60000 });
  const begin = readFileSync(timeline, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).find((entry) => entry.op === "begin");
  return { run, home, temporary, project: begin.project };
}

function assertNoTraces({ home, temporary, project }) {
  const slug = project.replaceAll(/[^A-Za-z0-9]/gu, "-");
  assert.deepEqual(readdirSync(temporary), [], "the project folder is removed");
  assert.equal(readFileSync(join(home, ".claude.json"), "utf8"), CLAUDE, "only the entry of the project leaves ~/.claude.json");
  assert.equal(readFileSync(join(home, ".codex", "config.toml"), "utf8"), CODEX, "only the trust of the project leaves ~/.codex/config.toml");
  assert.deepEqual(readdirSync(join(home, ".claude", "projects")), [], "the folder of its sessions is removed");
  assert.equal(existsSync(join("/tmp", `claude-${process.getuid()}`, slug)), false, "the folder of its tasks is removed");
}

test("a recording that ends removes the traces of its project folder and keeps the other entries of the homes", (t) => {
  const recorded = record(t, []);
  assert.equal(recorded.run.status, 0, recorded.run.stderr);
  assertNoTraces(recorded);
});

test("a recording that stops at a question that its scenario does not answer removes the traces of its project folder too", (t) => {
  const recorded = record(t, ["question"]);
  assert.equal(recorded.run.status, 2, recorded.run.stderr);
  assertNoTraces(recorded);
});
