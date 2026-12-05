// Checks that the checks leave no folder in the temporary folder of the system: each check file that makes a folder there, or runs a mock
// window or a recording that makes one, runs in a temporary folder of its own, which is empty when the file ends.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TESTS = fileURLToPath(new URL(".", import.meta.url));
const SELF = "temporary-folders.test.mjs";
// The compile cache of Node, which Node keeps in the temporary folder across runs.
const NODE = new Set(["node-compile-cache"]);
const MAKES = /mkdtempSync|createReplay|createMockWindow|service-window\.mjs|record\.mjs/u;

const files = readdirSync(TESTS).filter((name) => name.endsWith(".test.mjs") && name !== SELF && MAKES.test(readFileSync(join(TESTS, name), "utf8")));

test("the check files that make temporary folders find some", () => {
  assert.ok(files.length > 5, files.join(", "));
});

for (const name of files) {
  test(`${name} leaves no folder in the temporary folder`, (t) => {
    const temporary = realpathSync(mkdtempSync(join(tmpdir(), "agents-temporary-folders-")));
    t.after(() => rmSync(temporary, { recursive: true, force: true }));
    // The file runs as a run of its own, not as a part of this run, whose context the runner gives its children.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT"));
    const run = spawnSync(process.execPath, ["--test", "--test-timeout=120000", join(TESTS, name)], { env: { ...env, TMPDIR: `${temporary}/` }, encoding: "utf8" });
    assert.equal(run.status, 0, run.stdout.slice(-2000));
    assert.deepEqual(readdirSync(temporary).filter((entry) => !NODE.has(entry)), []);
  });
}
