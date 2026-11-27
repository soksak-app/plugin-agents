#!/usr/bin/env node
// The program home-prepare <kind> <absolute home> <absolute folder> (docs/spec/definitions.md#home-preparation), which the launch of a member runs before
// its session opens, so each start gets the current settings, folders and instructions of the person. For a claude home it writes the
// shared settings (home-settings.mjs), copies the folders agents, commands and skills of the person into the home, removes the copied
// files whose source is gone, and writes the memory line that imports the instructions of the person. For a codex home it writes the trust
// of the working folder of the member into config.toml of the home, as the table [projects."<folder>"] with trust_level "trusted".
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

// The table of a folder in config.toml, in the form that codex writes: the folder in a basic TOML string, with \\ and \" escaped.
const tableOf = (folder) => `[projects."${folder.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"]`;

// The folder that a table header names, from the header of a basic or literal TOML string; null for another line.
function keyOf(line) {
  const match = /^\s*\[\s*projects\s*\.\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*\]\s*$/.exec(line);
  if (match === null) return null;
  return match[2] ?? match[1].replace(/\\(.)/g, "$1");
}

// Sets trust_level of the table of folder in config.toml of the home to "trusted", in place; a table that is absent is appended. A folder
// that the file names in another form is refused, and the file is left alone, because a second table of the folder makes the file invalid.
function writeCodexTrust(home, folder) {
  const path = join(home, "config.toml");
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const header = tableOf(folder);
  const lines = text === "" ? [] : text.replace(/\n$/, "").split("\n");
  const others = lines.some((line) => line.trim() !== header && (keyOf(line) === folder || (/^\s*projects\s*[.=]/.test(line) && line.includes(folder))));
  if (others) fail(`${path} names ${folder} in another form than ${header}, and is left alone`);
  const start = lines.findIndex((line) => line.trim() === header);
  let next;
  if (start === -1) {
    next = [...lines, ...(lines.length === 0 ? [] : [""]), header, 'trust_level = "trusted"'];
  } else {
    let end = start + 1;
    while (end < lines.length && !/^\s*\[/.test(lines[end])) end += 1;
    const key = lines.slice(start + 1, end).findIndex((line) => /^\s*trust_level\s*=/.test(line));
    next = [...lines];
    if (key === -1) next.splice(start + 1, 0, 'trust_level = "trusted"');
    else next[start + 1 + key] = 'trust_level = "trusted"';
  }
  const value = `${next.join("\n")}\n`;
  if (value === text) return;
  const pending = `${path}.${process.pid}.new`;
  writeFileSync(pending, value, { mode: 0o600 });
  renameSync(pending, path);
}

await runProgram("home-prepare", async () => {
  const [kind, home, folder, ...rest] = process.argv.slice(2);
  accountArguments([kind, home]);
  if (typeof folder !== "string" || !folder.startsWith("/") || rest.length > 0) {
    fail("the arguments must be <claude|codex> <absolute home> <absolute folder>");
  }
  if (kind === "codex") {
    writeCodexTrust(home, folder);
    return 0;
  }
  const person = process.env.HOME;
  if (typeof person !== "string" || !person.startsWith("/")) fail("HOME is not an absolute folder");
  writeSharedSettings(home, person);
  copyFolders(home, person);
  writeMemoryLine(home, person);
  return 0;
});
