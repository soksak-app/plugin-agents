// Checks the program home-prepare (A45, docs/spec/definitions.md#home-preparation), which a member start runs before its session opens:
// it writes the shared settings of a claude home, copies the folders agents, commands and skills of the person into the home, removes
// the files it copied before whose source is gone, and writes the memory line that imports the instructions of the person. The program
// runs as a real process with HOME set to a folder of the test, so no file of the real ~/.claude is read or written.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fakeCodex } from "./mock/codex-catalog.mjs";

const PROGRAM = fileURLToPath(new URL("../bin/home-prepare.mjs", import.meta.url));
const COPIED = "soksak-copied-files.json";

// A disposable person home with a claude folder, and an account home of the test, removed at the end of the test.
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "agents-home-prepare-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const person = join(root, "person");
  const home = join(root, "soksak/accounts/agents/work");
  mkdirSync(join(person, ".claude"), { recursive: true });
  mkdirSync(home, { recursive: true });
  return { person, home };
}

const put = (path, text) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

// The arguments are kind, home and the working folder of the member; the working folder is used only by codex.
// codex is the codex of the test (fakeCodex), so no test depends on the catalog of an installed codex.
const run = (kind, home, person, folder = "/work/project", catalog = { models: [] }) => new Promise((resolve) => {
  execFile(PROGRAM, [kind, home, folder], { env: { ...process.env, HOME: person, PATH: `${fakeCodex(person, catalog)}:${process.env.PATH}` } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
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

// A157: a person who links skills from another folder, such as a repository of skills, has symbolic links below the copied folders. The
// home receives the content of each link target as regular files at the path of the link, so the home holds no link into a folder of the
// person; a link whose target holds a login or settings, contains the home of the person or contains the link itself is refused.
const linkedPerson = (t) => {
  const { person, home } = setup(t);
  put(join(person, ".agents/skills/brand/SKILL.md"), "linked skill\n");
  put(join(person, ".agents/skills/brand/references/notes.md"), "linked notes\n");
  put(join(person, ".claude/skills/own/SKILL.md"), "own skill\n");
  symlinkSync("../../.agents/skills/brand", join(person, ".claude/skills/brand"));
  return { person, home };
};

test("home-prepare copies the content of a linked skill folder as regular files at the path of the link, and makes no link", async (t) => {
  const { person, home } = linkedPerson(t);
  put(join(person, "shared/review.md"), "linked agent\n");
  mkdirSync(join(person, ".claude/agents"), { recursive: true });
  symlinkSync(join(person, "shared/review.md"), join(person, ".claude/agents/review.md"));
  const before = readdirSync(join(person, ".claude"), { recursive: true }).sort();
  const reply = await run("claude", home, person);
  assert.equal(reply.code, 0, reply.stderr);
  assert.equal(readFileSync(join(home, "skills/brand/SKILL.md"), "utf8"), "linked skill\n");
  assert.equal(readFileSync(join(home, "skills/brand/references/notes.md"), "utf8"), "linked notes\n");
  assert.equal(readFileSync(join(home, "agents/review.md"), "utf8"), "linked agent\n");
  for (const path of ["skills/brand", "skills/brand/SKILL.md", "agents/review.md"]) assert.equal(lstatSync(join(home, path)).isSymbolicLink(), false, path);
  assert.deepEqual(JSON.parse(readFileSync(join(home, COPIED), "utf8")),
    ["agents/review.md", "skills/brand/SKILL.md", "skills/brand/references/notes.md", "skills/own/SKILL.md"]);
  assert.deepEqual(readdirSync(join(person, ".claude"), { recursive: true }).sort(), before);
  // a change at the target replaces the copy, and a link that the person removes removes its copies
  put(join(person, ".agents/skills/brand/SKILL.md"), "linked skill two\n");
  assert.equal((await run("claude", home, person)).code, 0);
  assert.equal(readFileSync(join(home, "skills/brand/SKILL.md"), "utf8"), "linked skill two\n");
  rmSync(join(person, ".claude/skills/brand"));
  assert.equal((await run("claude", home, person)).code, 0);
  assert.equal(existsSync(join(home, "skills/brand")), false);
});

test("home-prepare copies a copied folder that is itself a link, with the same checks", async (t) => {
  const { person, home } = setup(t);
  put(join(person, "repo/skills/tool/SKILL.md"), "skill of a repository\n");
  symlinkSync(join(person, "repo/skills"), join(person, ".claude/skills"));
  const reply = await run("claude", home, person);
  assert.equal(reply.code, 0, reply.stderr);
  assert.equal(readFileSync(join(home, "skills/tool/SKILL.md"), "utf8"), "skill of a repository\n");
  assert.equal(lstatSync(join(home, "skills")).isSymbolicLink(), false);
  rmSync(join(person, ".claude/skills"));
  symlinkSync(person, join(person, ".claude/skills"));
  const refused = await run("claude", home, person);
  assert.equal(refused.code, 1);
  assert.equal(refused.stderr, `home-prepare: ${join(person, ".claude/skills")} is a symbolic link to a login, settings or the home of the person, which a home does not copy\n`);
});

test("home-prepare copies nothing of a link to nothing, reports it and removes its earlier copies", async (t) => {
  const { person, home } = linkedPerson(t);
  assert.equal((await run("claude", home, person)).code, 0);
  rmSync(join(person, ".agents"), { recursive: true });
  const reply = await run("claude", home, person);
  assert.equal(reply.code, 0, reply.stderr);
  assert.equal(reply.stdout, `home-prepare: ${join(person, ".claude/skills/brand")} is a symbolic link to nothing and is not copied\n`);
  assert.equal(existsSync(join(home, "skills/brand")), false);
  assert.equal(readFileSync(join(home, "skills/own/SKILL.md"), "utf8"), "own skill\n");
});

test("home-prepare refuses a link in a loop, to a folder that contains it or back to itself, and names it", async (t) => {
  const { person, home } = linkedPerson(t);
  symlinkSync("../..", join(person, ".agents/skills/brand/up"));
  const reply = await run("claude", home, person);
  assert.equal(reply.code, 1);
  assert.equal(reply.stderr, `home-prepare: ${join(person, ".claude/skills/brand/up")} is a symbolic link in a loop, which a home does not copy\n`);
  assert.equal(existsSync(join(home, COPIED)), false);
  rmSync(join(person, ".agents/skills/brand/up"));
  symlinkSync("again", join(person, ".agents/skills/brand/again"));
  const again = await run("claude", home, person);
  assert.equal(again.code, 1);
  assert.equal(again.stderr, `home-prepare: ${join(person, ".claude/skills/brand/again")} is a symbolic link in a loop, which a home does not copy\n`);
});

test("home-prepare refuses a link to a login or settings of the person or of an account, or to a folder that contains the home of the person", async (t) => {
  const cases = [
    [".claude/.credentials.json", (person) => join(person, ".claude/.credentials.json")],
    [".claude", (person) => join(person, ".claude")],
    [".claude.json", (person) => join(person, ".claude.json")],
    ["the person", (person) => person],
    ["an account", (person, home) => join(home, "../other")],
  ];
  for (const [name, target] of cases) {
    await t.test(name, async (t) => {
      const { person, home } = setup(t);
      put(join(person, ".claude/.credentials.json"), "login\n");
      put(join(person, ".claude.json"), "{}\n");
      put(join(home, "../other/.credentials.json"), "login\n");
      mkdirSync(join(person, ".claude/skills"), { recursive: true });
      const link = join(person, ".claude/skills/linked");
      symlinkSync(target(person, home), link);
      const reply = await run("claude", home, person);
      assert.equal(reply.code, 1, name);
      assert.equal(reply.stderr, `home-prepare: ${link} is a symbolic link to a login, settings or the home of the person, which a home does not copy\n`);
      assert.equal(existsSync(join(home, "skills/linked")), false);
    });
  }
});

test("home-prepare copies a link to another copied folder of the person", async (t) => {
  const { person, home } = setup(t);
  put(join(person, ".claude/skills/real/SKILL.md"), "real skill\n");
  symlinkSync("real", join(person, ".claude/skills/alias"));
  const reply = await run("claude", home, person);
  assert.equal(reply.code, 0, reply.stderr);
  assert.equal(readFileSync(join(home, "skills/alias/SKILL.md"), "utf8"), "real skill\n");
});

// A46 (docs/spec/definitions.md#home-preparation): a codex home receives the trust of the working folder of the member in its
// config.toml, as the table of the folder with trust_level "trusted", which codex reads as the trust of the folder.
test("home-prepare of a codex home writes the trust of the working folder into config.toml, once", async (t) => {
  const { person, home } = setup(t);
  const folder = join(person, "work", "project");
  assert.equal((await run("codex", home, person, folder)).code, 0);
  const table = `check_for_update_on_startup = false\n\n[projects."${folder}"]\ntrust_level = "trusted"\n`;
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
    `check_for_update_on_startup = false\nmodel = "gpt-5"\n\n[projects."/other"]\ntrust_level = "untrusted"\n\n[projects."${folder}"]\ntrust_level = "trusted"\nnotes = "kept"\n`);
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
  assert.equal(readFileSync(join(home, "config.toml"), "utf8"), `check_for_update_on_startup = false\n\n[projects."/work/with \\"quote\\""]\ntrust_level = "trusted"\n`);
});

test("home-prepare refuses arguments without a working folder, and a folder that is not absolute", async (t) => {
  const { person, home } = setup(t);
  const bare = await new Promise((resolve) => execFile(PROGRAM, ["codex", home], { env: { ...process.env, HOME: person } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stderr })));
  assert.equal(bare.code, 1);
  assert.equal((await run("codex", home, person, "relative/folder")).code, 1);
  assert.equal(existsSync(join(home, "config.toml")), false);
});

test("home-prepare of a codex home turns off the update question of the start, once, and sets an earlier top-level value in place", async (t) => {
  const { person, home } = setup(t);
  const path = join(home, "config.toml");
  put(path, 'model = "gpt-5"\ncheck_for_update_on_startup = true\n\n[tui]\nscreen_reader_detection_done = true\n');
  assert.equal((await run("codex", home, person, "/work/project")).code, 0);
  const expected = 'model = "gpt-5"\ncheck_for_update_on_startup = false\n\n[tui]\nscreen_reader_detection_done = true\n\n[projects."/work/project"]\ntrust_level = "trusted"\n';
  assert.equal(readFileSync(path, "utf8"), expected);
  assert.equal((await run("codex", home, person, "/work/project")).code, 0);
  assert.equal(readFileSync(path, "utf8"), expected);
});

test("home-prepare of a codex home keeps a key of that name inside a table and writes the top-level line before the tables", async (t) => {
  const { person, home } = setup(t);
  const path = join(home, "config.toml");
  put(path, '[profiles.x]\ncheck_for_update_on_startup = true\n');
  assert.equal((await run("codex", home, person, "/work/project")).code, 0);
  assert.equal(readFileSync(path, "utf8"),
    'check_for_update_on_startup = false\n\n[profiles.x]\ncheck_for_update_on_startup = true\n\n[projects."/work/project"]\ntrust_level = "trusted"\n');
});

// A206 (docs/spec/definitions.md#home-preparation): codex asks `Try new model` or `Use existing model` before its input line for a model
// whose catalog entry names an upgrade; the home holds the answer that codex writes itself for `Use existing model`.
const CATALOG = { models: [{ slug: "gpt-6-luna", upgrade: null }, { slug: "gpt-5.6-luna", upgrade: { model: "gpt-6-luna" } }, { slug: "gpt-5.5", upgrade: { model: "gpt-6-sol" } }] };

test("home-prepare of a codex home answers the model question for each model with an upgrade, once, and keeps the other tables", async (t) => {
  for (const kind of ["codex", "mesh-codex"]) {
    const { person, home } = setup(t);
    const path = join(home, "config.toml");
    put(path, '[projects."/other"]\ntrust_level = "untrusted"\n\n[notice.model_migrations]\n"gpt-5.5" = "gpt-6-luna"\n"gpt-4" = "gpt-5"\n\n[tui]\nscreen_reader_detection_done = true\n');
    const reply = await run(kind, home, person, "/work/project", CATALOG);
    assert.equal(reply.code, 0, reply.stderr);
    const text = readFileSync(path, "utf8");
    assert.ok(text.includes('[notice.model_migrations]\n"gpt-5.5" = "gpt-6-sol"\n"gpt-4" = "gpt-5"\n"gpt-5.6-luna" = "gpt-6-luna"\n\n[tui]\nscreen_reader_detection_done = true\n'), text);
    assert.ok(text.includes('[projects."/other"]\ntrust_level = "untrusted"\n'), text);
    assert.equal((await run(kind, home, person, "/work/project", CATALOG)).code, 0);
    assert.equal(readFileSync(path, "utf8"), text, "a second start leaves config.toml as it was");
  }
});

test("home-prepare of a codex home reports a codex that prints no catalog, and prepares the rest", async (t) => {
  for (const catalog of [null, { models: "none" }]) {
    const { person, home } = setup(t);
    const reply = await run("codex", home, person, "/work/project", catalog);
    assert.equal(reply.code, 0, reply.stderr);
    assert.match(reply.stdout, /^home-prepare: codex debug models --bundled .*; the model question of codex is not answered\n$/);
    assert.equal(readFileSync(join(home, "config.toml"), "utf8"), 'check_for_update_on_startup = false\n\n[projects."/work/project"]\ntrust_level = "trusted"\n');
  }
});
