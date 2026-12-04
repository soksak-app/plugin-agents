// Checks the release file that `make pack` writes: each file that a program of plugin.json names as plugin:<path> is packed with an
// execute bit, because the installation refuses a declared program that is not a regular executable file (core docs/spec/plugins.md).
// pnpm pack sets the mode of a file from package.json and not from the checkout, so the test packs the repository and reads the modes
// of the packed files.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(path.join(root, "plugin.json"), "utf8"));

test("the packed release holds every plugin: program of plugin.json as a file with an execute bit", () => {
  const out = mkdtempSync(path.join(tmpdir(), "agents-pack-"));
  try {
    execFileSync("pnpm", ["pack", "--pack-destination", out], { cwd: root, stdio: ["ignore", "ignore", "pipe"] });
    const [file] = readdirSync(out).filter((name) => name.endsWith(".tgz"));
    assert.ok(file, "pnpm pack wrote no release file");
    // tar -tvzf lists each entry as `<mode> ... package/<path>`.
    const modes = new Map();
    for (const line of execFileSync("tar", ["-tvzf", path.join(out, file)], { encoding: "utf8" }).split("\n")) {
      const match = /^(\S+)\s.*\spackage\/(.+)$/u.exec(line);
      if (match) modes.set(match[2], match[1]);
    }
    const programs = Object.entries(manifest.programs).filter(([, entry]) => entry.program.startsWith("plugin:"));
    assert.ok(programs.length > 0, "plugin.json declares no plugin: program");
    const wrong = programs
      .map(([name, entry]) => ({ name, file: entry.program.slice("plugin:".length) }))
      .filter(({ file }) => !/^-..x/u.test(modes.get(file) ?? ""))
      .map(({ name, file }) => `${name} ${file} ${modes.get(file) ?? "is not packed"}`);
    assert.deepEqual(wrong, []);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
