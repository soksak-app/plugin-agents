// Checks the program home-prepare (A45, docs/spec/definitions.md#home-preparation), which a member start runs before its session opens:
// it writes the shared settings of a claude home, copies the folders agents, commands and skills of the person into the home, removes
// the files it copied before whose source is gone, and writes the memory line that imports the instructions of the person. The program
// runs as a real process with HOME set to a folder of the test, so no file of the real ~/.claude is read or written.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PROGRAM = fileURLToPath(new URL("../bin/home-prepare.mjs", import.meta.url));
const COPIED = "soksak-copied-files.json";

// A disposable person home with a claude folder, and an account home of the test, removed at the end of the test.
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "agents-home-prepare-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const person = join(root, "person");
  const home = join(root, "plugin-data/agents/accounts/work");
  mkdirSync(join(person, ".claude"), { recursive: true });
  mkdirSync(home, { recursive: true });
  return { person, home };
}

const put = (path, text) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

// The arguments are kind, home and the working folder of the member; the working folder is used only by codex.
const run = (kind, home, person, folder = "/work/project") => new Promise((resolve) => {
  execFile(PROGRAM, [kind, home, folder], { env: { ...process.env, HOME: person } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
});

test("home-prepare copies the agents, commands and skills folders of the person into a claude home, per start", async (t) => {
  const { person, home } = setup(t);
  put(join(person, ".claude/agents/reviewer.md"), "agent one\n");
  put(join(person, ".claude/commands/ship.md"), "command one\n");
  put(join(person, ".claude/skills/tool/SKILL.md"), "skill one\n");
  const reply = await run("claude", home, person);
  assert.equal(reply.code, 0, reply.stderr);
  assert.equal(readFileSync(join(home, "agents/reviewer.md"), "utf8"), "agent one\n");
  assert.equal(readFileSync(join(home, "commands/ship.md"), "utf8"), "command one\n");
  assert.equal(readFileSync(join(home, "skills/tool/SKILL.md"), "utf8"), "skill one\n");
  assert.deepEqual(JSON.parse(readFileSync(join(home, COPIED), "utf8")), ["agents/reviewer.md", "commands/ship.md", "skills/tool/SKILL.md"]);
  // a change at the source replaces the copy
  put(join(person, ".claude/skills/tool/SKILL.md"), "skill two\n");
  assert.equal((await run("claude", home, person)).code, 0);
  assert.equal(readFileSync(join(home, "skills/tool/SKILL.md"), "utf8"), "skill two\n");
});

test("home-prepare removes a copied file whose source is gone, and keeps a file the member made itself", async (t) => {
  const { person, home } = setup(t);
  put(join(person, ".claude/skills/old/SKILL.md"), "old skill\n");
  assert.equal((await run("claude", home, person)).code, 0);
  put(join(home, "skills/member/notes.md"), "made by the member\n");
  rmSync(join(person, ".claude/skills/old"), { recursive: true, force: true });
  const reply = await run("claude", home, person);
  assert.equal(reply.code, 0, reply.stderr);
  assert.equal(existsSync(join(home, "skills/old/SKILL.md")), false);
  assert.equal(readFileSync(join(home, "skills/member/notes.md"), "utf8"), "made by the member\n");
  assert.deepEqual(JSON.parse(readFileSync(join(home, COPIED), "utf8")), []);
});

test("home-prepare writes the memory line that imports the instructions of the person, only when it is absent or different", async (t) => {
  const { person, home } = setup(t);
  put(join(person, ".claude/CLAUDE.md"), "my instructions\n");
  assert.equal((await run("claude", home, person)).code, 0);
  const line = `@${person}/.claude/CLAUDE.md\n`;
  assert.equal(readFileSync(join(home, "CLAUDE.md"), "utf8"), line);
  put(join(home, "CLAUDE.md"), "changed by hand\n");
  assert.equal((await run("claude", home, person)).code, 0);
  assert.equal(readFileSync(join(home, "CLAUDE.md"), "utf8"), line);
});

test("home-prepare writes no memory line when the person has no instructions file", async (t) => {
  const { person, home } = setup(t);
  assert.equal((await run("claude", home, person)).code, 0);
  assert.equal(existsSync(join(home, "CLAUDE.md")), false);
});

test("home-prepare removes its memory line when the person has no instructions file, and reports a memory file of other content", async (t) => {
  const { person, home } = setup(t);
  put(join(person, ".claude/CLAUDE.md"), "my instructions\n");
  assert.equal((await run("claude", home, person)).code, 0);
  rmSync(join(person, ".claude/CLAUDE.md"));
  const removed = await run("claude", home, person);
  assert.equal(removed.code, 0, removed.stderr);
  assert.equal(existsSync(join(home, "CLAUDE.md")), false);
  put(join(home, "CLAUDE.md"), "kept by the member\n");
  const kept = await run("claude", home, person);
  assert.equal(kept.code, 0, kept.stderr);
  assert.equal(readFileSync(join(home, "CLAUDE.md"), "utf8"), "kept by the member\n");
  assert.equal(kept.stdout, `home-prepare: ${join(home, "CLAUDE.md")} holds other content and is left alone\n`);
});

test("home-prepare writes nothing into the folder of the person and makes no link", async (t) => {
  const { person, home } = setup(t);
  put(join(person, ".claude/agents/reviewer.md"), "agent one\n");
  put(join(person, ".claude/CLAUDE.md"), "my instructions\n");
  const before = readdirSync(join(person, ".claude"), { recursive: true }).sort();
  assert.equal((await run("claude", home, person)).code, 0);
  assert.deepEqual(readdirSync(join(person, ".claude"), { recursive: true }).sort(), before);
  assert.equal(readFileSync(join(home, "agents/reviewer.md"), "utf8"), "agent one\n");
});

test("home-prepare refuses a symbolic link in a copied folder of the person, and names it", async (t) => {
  const { person, home } = setup(t);
  put(join(person, "elsewhere/one.md"), "x\n");
  mkdirSync(join(person, ".claude/skills"), { recursive: true });
  symlinkSync(join(person, "elsewhere"), join(person, ".claude/skills/linked"));
  const reply = await run("claude", home, person);
  assert.equal(reply.code, 1);
  assert.equal(reply.stderr, `home-prepare: ${join(person, ".claude/skills/linked")} is a symbolic link, which a home does not copy\n`);
});

// A46 (docs/spec/definitions.md#home-preparation): a codex home receives the trust of the working folder of the member in its
// config.toml, as the table of the folder with trust_level "trusted", which codex reads as the trust of the folder.
test("home-prepare of a codex home writes the trust of the working folder into config.toml, once", async (t) => {
  const { person, home } = setup(t);
  const folder = join(person, "work", "project");
  assert.equal((await run("codex", home, person, folder)).code, 0);
  const table = `[projects."${folder}"]\ntrust_level = "trusted"\n`;
  assert.equal(readFileSync(join(home, "config.toml"), "utf8"), table);
  assert.equal((await run("codex", home, person, folder)).code, 0);
  assert.equal(readFileSync(join(home, "config.toml"), "utf8"), table);
});

test("home-prepare of a codex home keeps the other keys and tables, and sets trust_level of the table of the folder in place", async (t) => {
  const { person, home } = setup(t);
  const folder = "/work/project";
  put(join(home, "config.toml"), `model = "gpt-5"\n\n[projects."/other"]\ntrust_level = "untrusted"\n\n[projects."${folder}"]\ntrust_level = "untrusted"\nnotes = "kept"\n`);
  assert.equal((await run("codex", home, person, folder)).code, 0);
  assert.equal(readFileSync(join(home, "config.toml"), "utf8"),
    `model = "gpt-5"\n\n[projects."/other"]\ntrust_level = "untrusted"\n\n[projects."${folder}"]\ntrust_level = "trusted"\nnotes = "kept"\n`);
});

test("home-prepare of a codex home refuses a folder that config.toml names in another form, and names the file", async (t) => {
  const { person, home } = setup(t);
  put(join(home, "config.toml"), "[projects.'/work/project']\ntrust_level = 'untrusted'\n");
  const reply = await run("codex", home, person, "/work/project");
  assert.equal(reply.code, 1);
  assert.equal(reply.stderr, `home-prepare: ${join(home, "config.toml")} names /work/project in another form than [projects."/work/project"], and is left alone\n`);
  assert.equal(readFileSync(join(home, "config.toml"), "utf8"), "[projects.'/work/project']\ntrust_level = 'untrusted'\n");
});

test("home-prepare escapes a folder with a quote or a backslash in the table name", async (t) => {
  const { person, home } = setup(t);
  const folder = '/work/with "quote"';
  assert.equal((await run("codex", home, person, folder)).code, 0);
  assert.equal(readFileSync(join(home, "config.toml"), "utf8"), `[projects."/work/with \\"quote\\""]\ntrust_level = "trusted"\n`);
});

test("home-prepare refuses arguments without a working folder, and a folder that is not absolute", async (t) => {
  const { person, home } = setup(t);
  const bare = await new Promise((resolve) => execFile(PROGRAM, ["codex", home], { env: { ...process.env, HOME: person } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stderr })));
  assert.equal(bare.code, 1);
  assert.equal((await run("codex", home, person, "relative/folder")).code, 1);
  assert.equal(existsSync(join(home, "config.toml")), false);
});
