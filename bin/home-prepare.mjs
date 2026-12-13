#!/usr/bin/env node
// The program home-prepare <kind> <absolute home> <absolute folder> (docs/spec/definitions.md#home-preparation), which the launch of a member runs before
// its session opens, so each start gets the current settings, folders and instructions of the person. For a claude home it writes the
// shared settings (home-settings.mjs), copies the folders agents, commands and skills of the person into the home, with the content of
// each symbolic link as regular files, removes the copied
// files whose source is gone, and writes the memory line that imports the instructions of the person. For a codex home it writes the trust
// of the working folder of the member into config.toml of the home, as the table [projects."<folder>"] with trust_level "trusted", and
// turns off the update question of its start.
// The home of a provider account of claude receives nothing of the person, and a codex home also holds the answer to the model question.
// The copies are recorded in soksak-copied-files.json of the home, so a file that the member made itself is never removed.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { accountArguments, runCli, runProgram } from "./account.mjs";
import { PROVIDERS, codexProviderConfig } from "../ui/accounts.js";
import { writeProviderSettings, writeSharedSettings } from "./home-settings.mjs";

// The folders of the person that a claude home receives, each relative to the folder .claude of the person.
const FOLDERS = ["agents", "commands", "skills"];
const RECORD = "soksak-copied-files.json";

function fail(text) {
  throw new Error(text);
}

// A path is inside a folder when it is the folder or lies below it.
const inside = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const realOf = (path) => (existsSync(path) ? realpathSync(path) : resolve(path));

// What a link below the copied folders must not reach: the login and settings of the person (the folder .claude outside the copied folders,
// and .claude.json) and the folder of the account homes, which a home receives only through the shared settings, without their keys of
// authentication; and a folder that contains the home of the person, which holds all of them.
function guardsOf(home, person) {
  const claude = realOf(join(person, ".claude"));
  return {
    person: realOf(person),
    held: [claude, realOf(join(person, ".claude.json")), realOf(dirname(home))],
    copied: FOLDERS.map((folder) => join(claude, folder)),
  };
}

const heldTarget = (target, guards) => inside(guards.person, target)
  || guards.held.some((held) => inside(held, target) || (inside(target, held) && !guards.copied.some((folder) => inside(target, folder))));

// The entry at path: a folder with its real path, a regular file, or null for anything else. A symbolic link is followed to its target,
// so the home receives the content that the link names as regular files at the path of the link and holds no link into a folder of the
// person. A link to nothing is reported and copies nothing. A link in a loop, which leads back to itself or to a folder that contains it
// (one of the real folders of visited), and a link to what guardsOf names are refused with the path of the link.
function entryOf(path, visited, guards) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info === undefined) return null;
  if (!info.isSymbolicLink()) return info.isDirectory() ? { folder: realpathSync(path) } : info.isFile() ? { file: true } : null;
  let target;
  try {
    target = realpathSync(path);
  } catch (error) {
    if (error.code === "ENOENT") {
      process.stdout.write(`home-prepare: ${path} is a symbolic link to nothing and is not copied\n`);
      return null;
    }
    if (error.code === "ELOOP") fail(`${path} is a symbolic link in a loop, which a home does not copy`);
    throw error;
  }
  if (heldTarget(target, guards)) fail(`${path} is a symbolic link to a login, settings or the home of the person, which a home does not copy`);
  const stat = statSync(target);
  if (stat.isDirectory()) {
    if (visited.some((folder) => inside(folder, target))) fail(`${path} is a symbolic link in a loop, which a home does not copy`);
    return { folder: target };
  }
  return stat.isFile() ? { file: true } : null;
}

// The regular files below folder, as paths relative to it, sorted, with the content of each symbolic link at the path of the link.
function filesOf(folder, guards) {
  const found = [];
  const visit = (directory, visited) => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const entry = entryOf(path, visited, guards);
      if (entry?.folder !== undefined) visit(path, [...visited, entry.folder]);
      else if (entry?.file) found.push(relative(folder, path));
    }
  };
  const root = entryOf(folder, [], guards);
  if (root?.folder !== undefined) visit(folder, [root.folder]);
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
  const guards = guardsOf(home, person);
  keepCopies(home, source, FOLDERS.flatMap((folder) => filesOf(join(source, folder), guards).map((file) => join(folder, file))));
}

// Makes current, paths relative to source, the copies of the home: none for the home of a provider account.
function keepCopies(home, source, current) {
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
    removeMemoryLine(path, line);
    return;
  }
  if (existsSync(path) && readFileSync(path, "utf8") === line) return;
  writeFileSync(path, line);
}

// Removes the memory file that holds exactly the line; another content is left alone and reported.
function removeMemoryLine(path, line) {
  if (!existsSync(path)) return;
  if (readFileSync(path, "utf8") === line) rmSync(path);
  else process.stdout.write(`home-prepare: ${path} holds other content and is left alone\n`);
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

// Sets check_for_update_on_startup of config.toml of the home to false, so the start of codex asks no update question to a session without a
// person at its prompt (#home-preparation). A top-level line of the key, before the first table, is set in place; else the line is written as
// the first line, apart from a table that follows by a blank line. A key of that name inside a table is another key and is kept.
const UPDATE_CHECK = "check_for_update_on_startup = false";

function writeCodexUpdateCheck(home) {
  const path = join(home, "config.toml");
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const lines = text === "" ? [] : text.replace(/\n$/, "").split("\n");
  const tables = lines.findIndex((line) => /^\s*\[/.test(line));
  const top = lines.slice(0, tables === -1 ? lines.length : tables);
  const at = top.findIndex((line) => /^\s*check_for_update_on_startup\s*=/.test(line));
  const next = [...lines];
  if (at !== -1) next[at] = UPDATE_CHECK;
  else next.unshift(UPDATE_CHECK, ...(tables === 0 ? [""] : []));
  const value = `${next.join("\n")}\n`;
  if (value === text) return;
  const pending = `${path}.${process.pid}.new`;
  writeFileSync(pending, value, { mode: 0o600 });
  renameSync(pending, path);
}

// Writes the provider table of a codex home of a custom provider at the start of config.toml, in place of an earlier one, and keeps the tables
// of the folders. The table names the variable of the key (env_key) and never holds the key.
function writeCodexProvider(home, base) {
  const path = join(home, "config.toml");
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const start = text.indexOf("[projects.");
  const rest = start === -1 ? "" : text.slice(start);
  const kept = text.startsWith(`${UPDATE_CHECK}\n`) ? `${UPDATE_CHECK}\n` : "";
  const value = `${kept}${codexProviderConfig(base)}${rest === "" ? "" : `\n${rest}`}`;
  if (value === text) return;
  const pending = `${path}.${process.pid}.new`;
  writeFileSync(pending, value, { mode: 0o600 });
  renameSync(pending, path);
}

// The models of the installed codex whose catalog entry names an upgrade, as [slug, upgrade], or null with the reason on the output when
// codex gives no catalog: a question that codex then asks fails the start with its title (#first-message).
async function codexUpgrades(home) {
  const args = ["debug", "models", "--bundled"];
  let reason;
  try {
    const reply = await runCli("codex", home, args);
    const models = reply.code === 0 ? JSON.parse(reply.stdout)?.models : undefined;
    if (Array.isArray(models)) {
      return models.filter((model) => typeof model?.slug === "string" && typeof model.upgrade?.model === "string").map((model) => [model.slug, model.upgrade.model]);
    }
    reason = reply.code === 0 ? "printed no list of models" : `exited with ${reply.code}`;
  } catch (error) {
    reason = error instanceof SyntaxError ? "printed no JSON" : `did not run (${error.message})`;
  }
  process.stdout.write(`home-prepare: codex ${args.join(" ")} ${reason}; the model question of codex is not answered\n`);
  return null;
}

// Sets the answer `Use existing model` of each upgrade in the table [notice.model_migrations] of config.toml of the home, as codex writes it
// (#home-preparation). A line of another model and every other table are kept; an absent table is appended.
const MIGRATIONS = "[notice.model_migrations]";

function writeCodexMigrations(home, upgrades) {
  if (upgrades === null || upgrades.length === 0) return;
  const path = join(home, "config.toml");
  const text = readFileSync(path, "utf8");
  const lines = text.replace(/\n$/, "").split("\n");
  let start = lines.findIndex((line) => line.trim() === MIGRATIONS);
  if (start === -1) start = lines.push("", MIGRATIONS) - 1;
  for (const [slug, target] of upgrades) {
    let end = start + 1;
    while (end < lines.length && lines[end].trim() !== "" && !/^\s*\[/.test(lines[end])) end += 1;
    const line = `${JSON.stringify(slug)} = ${JSON.stringify(target)}`;
    const at = lines.slice(start + 1, end).findIndex((one) => one.trim().startsWith(`${JSON.stringify(slug)} =`));
    if (at === -1) lines.splice(end, 0, line);
    else lines[start + 1 + at] = line;
  }
  const value = `${lines.join("\n")}\n`;
  if (value === text) return;
  const pending = `${path}.${process.pid}.new`;
  writeFileSync(pending, value, { mode: 0o600 });
  renameSync(pending, path);
}

// Writes into .claude.json of a claude home of a custom provider the values that claude writes itself when the person finishes its first-run
// setup and trusts the folder in a login tab, which a provider account does not have: hasCompletedOnboarding and hasTrustDialogAccepted of
// the working folder (#providers). The folder is named by its real path when it exists, as claude names the folder that it runs in. The other
// keys are kept, and the file is written only when it changes, in the JSON form that claude writes; it never holds the key.
function writeClaudeOnboarding(home, folder) {
  const path = join(home, ".claude.json");
  let value = {};
  if (existsSync(path)) {
    try {
      value = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      value = null;
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) fail(`${path} is not a JSON object`);
  }
  const key = realOf(folder);
  const projects = value.projects !== null && typeof value.projects === "object" && !Array.isArray(value.projects) ? value.projects : {};
  const entry = projects[key] !== null && typeof projects[key] === "object" && !Array.isArray(projects[key]) ? projects[key] : {};
  if (value.hasCompletedOnboarding === true && entry.hasTrustDialogAccepted === true) return;
  const next = { ...value, hasCompletedOnboarding: true, projects: { ...projects, [key]: { ...entry, hasTrustDialogAccepted: true } } };
  const pending = `${path}.${process.pid}.new`;
  writeFileSync(pending, JSON.stringify(next, null, 2), { mode: 0o600 });
  renameSync(pending, path);
}

await runProgram("home-prepare", async () => {
  const [kind, home, folder, ...rest] = process.argv.slice(2);
  // A provider kind is prepared as the home of its interface, so its arguments are checked as those of the interface.
  accountArguments([Object.hasOwn(PROVIDERS, kind) ? PROVIDERS[kind].interface : kind, home]);
  if (typeof folder !== "string" || !folder.startsWith("/") || rest.length > 0) {
    fail("the arguments must be <claude|codex|provider> <absolute home> <absolute folder>");
  }
  // An account of a custom provider is prepared as a home of its interface; a codex home also names the gateway (A203).
  const provider = Object.hasOwn(PROVIDERS, kind) ? PROVIDERS[kind] : null;
  const cli = provider === null ? kind : provider.interface;
  if (cli === "codex") {
    if (provider !== null) writeCodexProvider(home, provider.base);
    writeCodexTrust(home, folder);
    writeCodexUpdateCheck(home);
    writeCodexMigrations(home, await codexUpgrades(home));
    return 0;
  }
  const person = process.env.HOME;
  if (typeof person !== "string" || !person.startsWith("/")) fail("HOME is not an absolute folder");
  if (provider !== null) {
    writeProviderSettings(home);
    writeClaudeOnboarding(home, folder);
    keepCopies(home, join(person, ".claude"), []);
    removeMemoryLine(join(home, "CLAUDE.md"), `@${join(person, ".claude", "CLAUDE.md")}\n`);
    return 0;
  }
  writeSharedSettings(home, person);
  copyFolders(home, person);
  writeMemoryLine(home, person);
  return 0;
});
