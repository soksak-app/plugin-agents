#!/usr/bin/env node
// The program relay-install <install|remove> <home> (docs/spec/sessions.md#relay) for the claude home of the person, which no account
// prepares: install keeps the status line command of the person in soksak-status-line.json of the home, sets the status line of the
// plugin, which runs it, and adds the relay hooks beside the hooks of the person; remove puts the status line of the person back and
// removes the relay hooks. Both print {installed} and leave every other setting as it is.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOOK_COMMAND, withoutRelayHooks, withRelayHooks } from "./relay.mjs";

const STATUS_LINE = { type: "command", command: JSON.stringify(fileURLToPath(new URL("./statusline.mjs", import.meta.url))) };

function fail(text) {
  process.stderr.write(`relay-install: ${text}\n`);
  process.exit(1);
}

function readObject(path) {
  if (!existsSync(path)) return {};
  let value;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    fail(`${path} is not a JSON object`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(`${path} is not a JSON object`);
  return value;
}

function writeObject(path, value) {
  const next = `${path}.${process.pid}.new`;
  writeFileSync(next, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(next, path);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function install(home) {
  const settingsPath = join(home, "settings.json");
  const keptPath = join(home, "soksak-status-line.json");
  const settings = readObject(settingsPath);
  if (!same(settings.statusLine, STATUS_LINE)) {
    writeObject(keptPath, settings.statusLine === undefined ? {} : { statusLine: settings.statusLine });
    settings.statusLine = STATUS_LINE;
  }
  settings.hooks = withRelayHooks(settings.hooks, HOOK_COMMAND);
  writeObject(settingsPath, settings);
}

export function remove(home) {
  const settingsPath = join(home, "settings.json");
  const keptPath = join(home, "soksak-status-line.json");
  const settings = readObject(settingsPath);
  if (same(settings.statusLine, STATUS_LINE)) {
    const kept = readObject(keptPath);
    if (kept.statusLine === undefined) delete settings.statusLine;
    else settings.statusLine = kept.statusLine;
  }
  const hooks = withoutRelayHooks(settings.hooks, HOOK_COMMAND);
  if (hooks === undefined || (hooks !== null && typeof hooks === "object" && Object.keys(hooks).length === 0)) delete settings.hooks;
  else settings.hooks = hooks;
  writeObject(settingsPath, settings);
  rmSync(keptPath, { force: true });
}

export function installed(home) {
  const settings = readObject(join(home, "settings.json"));
  return same(settings.statusLine, STATUS_LINE);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [action, home] = process.argv.slice(2);
  if (typeof home !== "string" || !home.startsWith("/")) fail("the home must be an absolute folder");
  if (action === "install") install(home);
  else if (action === "remove") remove(home);
  else if (action !== "state") fail("the action is install, remove or state");
  process.stdout.write(`${JSON.stringify({ installed: installed(home) })}\n`);
}
