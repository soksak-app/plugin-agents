#!/usr/bin/env node
// The status line of a claude home (docs/spec/definitions.md#usage-of-claude): writes rate_limits of the JSON that Claude Code gives a
// status line to soksak-usage.json of the home of an account, keeps the input for its session (relay.mjs, docs/spec/sessions.md#relay),
// then runs the status line command of the person with the same input and prints its output. The command of the person is kept in
// soksak-status-line.json of the home of the person, where the install of the relay put it, or in soksak-shared-settings.json of the
// home of an account.
import { spawn } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { homeOf, recordStatus } from "./relay.mjs";

const fail = (message) => {
  process.stderr.write(`statusline: ${message}\n`);
  process.exit(1);
};

const account = typeof process.env.CLAUDE_CONFIG_DIR === "string" && process.env.CLAUDE_CONFIG_DIR !== "";
const home = homeOf(process.env);
if (home === null) fail("neither CLAUDE_CONFIG_DIR nor HOME is an absolute folder");
const input = await text(process.stdin);
let value;
try {
  value = JSON.parse(input);
} catch {
  fail("the input of the status line is not JSON");
}
// default: a session before its first response, or of an account without a subscription, gives no rate_limits.
if (account && value?.rate_limits !== undefined) {
  const path = join(home, "soksak-usage.json");
  const next = `${path}.${process.pid}.new`;
  writeFileSync(next, `${JSON.stringify(value.rate_limits)}\n`, { mode: 0o600 });
  renameSync(next, path);
}
// The home of the person keeps the input only inside soksak.
if (account || process.env.SOKSAK_CONFIG_DIR) {
  try {
    recordStatus(home, value);
  } catch (error) {
    process.stderr.write(`statusline: ${error.message}\n`);
  }
}
const readKept = (name) => {
  try {
    return JSON.parse(readFileSync(join(home, name), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") fail(`${join(home, name)}: ${error.message}`);
    return null;
  }
};
const kept = readKept("soksak-status-line.json") ?? readKept("soksak-shared-settings.json") ?? {};
const command = kept?.statusLine?.type === "command" ? kept.statusLine.command : null;
if (typeof command !== "string") process.exit(0);
const child = spawn("/bin/sh", ["-c", command], { stdio: ["pipe", "inherit", "inherit"] });
child.on("error", (error) => fail(`${command}: ${error.message}`));
child.on("close", (code, signal) => process.exit(signal === null ? code : 1));
child.stdin.end(input);
