#!/usr/bin/env node
// The program home-prepare <kind> <absolute home> (docs/spec/definitions.md#home-preparation), which the launch of a member runs before
// its session opens, so each start gets the current settings, folders and instructions of the person. For a claude home it writes the
// shared settings (home-settings.mjs), copies the folders agents, commands and skills of the person into the home, removes the copied
// files whose source is gone, and writes the memory line that imports the instructions of the person. A codex home changes nothing here.
// The copies are recorded in soksak-copied-files.json of the home, so a file that the member made itself is never removed.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { accountArguments, runProgram } from "./account.mjs";
import { writeSharedSettings } from "./home-settings.mjs";

// The folders of the person that a claude home receives, each relative to the folder .claude of the person.
const FOLDERS = ["agents", "commands", "skills"];
const RECORD = "soksak-copied-files.json";

function fail(text) {
  throw new Error(text);
}

// The regular files below folder, as paths relative to it, sorted. A symbolic link is refused with its path, because a copy of a link
// would follow it to a file the person did not name.
function filesOf(folder) {
  const found = [];
  const visit = (directory) => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) fail(`${path} is a symbolic link, which a home does not copy`);
      if (info.isDirectory()) visit(path);
      else if (info.isFile()) found.push(relative(folder, path));
    }
  };
  if (existsSync(folder)) visit(folder);
  return found;
}

// The paths that the previous start copied into the home, or none before the first start.
function copiedBefore(home) {
  const path = join(home, RECORD);
  if (!existsSync(path)) return [];
  let value;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    fail(`${path} is not a JSON list of paths`);
  }
  if (!Array.isArray(value) || !value.every((one) => typeof one === "string")) fail(`${path} is not a JSON list of paths`);
  return value;
}

// Copies each file of the person whose content differs from the home, and removes the copies of the previous start that the person no
// longer has. Returns the paths that the home holds from the person now.
function copyFolders(home, person) {
  const source = join(person, ".claude");
  const current = FOLDERS.flatMap((folder) => filesOf(join(source, folder)).map((file) => join(folder, file)));
  for (const file of current) {
    const from = join(source, file);
    const to = join(home, file);
    if (existsSync(to) && readFileSync(to).equals(readFileSync(from))) continue;
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
  const next = new Set(current);
  for (const file of copiedBefore(home)) {
    if (next.has(file)) continue;
    const path = join(home, file);
    if (existsSync(path)) rmSync(path);
    for (let directory = dirname(path); directory !== home && directory.startsWith(home); directory = dirname(directory)) {
      if (readdirSync(directory).length > 0) break;
      rmdirSync(directory);
    }
  }
  const record = join(home, RECORD);
  const next_ = `${record}.${process.pid}.new`;
  writeFileSync(next_, `${JSON.stringify(current, null, 2)}\n`, { mode: 0o600 });
  renameSync(next_, record);
}

// Writes the line that imports the instructions of the person, when the person has an instructions file; the line replaces any other
// content of the memory file of the home, and an existing line that is the same is not written again. When the person has no
// instructions file, the memory file of the home is removed if it holds exactly the line, so no line points at a missing file; any other
// content is left alone and reported on the output.
function writeMemoryLine(home, person) {
  const instructions = join(person, ".claude", "CLAUDE.md");
  const line = `@${instructions}\n`;
  const path = join(home, "CLAUDE.md");
  if (!existsSync(instructions)) {
    if (!existsSync(path)) return;
    if (readFileSync(path, "utf8") === line) rmSync(path);
    else process.stdout.write(`home-prepare: ${path} holds other content and is left alone\n`);
    return;
  }
  if (existsSync(path) && readFileSync(path, "utf8") === line) return;
  writeFileSync(path, line);
}

await runProgram("home-prepare", async () => {
  const { kind, home } = accountArguments(process.argv.slice(2));
  if (kind !== "claude") return 0;
  const person = process.env.HOME;
  if (typeof person !== "string" || !person.startsWith("/")) fail("HOME is not an absolute folder");
  writeSharedSettings(home, person);
  copyFolders(home, person);
  writeMemoryLine(home, person);
  return 0;
});
