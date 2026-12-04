#!/usr/bin/env node
// The relay of a claude home (docs/spec/sessions.md#relay): Claude Code gives a status line command and each hook command a JSON input
// that names the session; the relay keeps it in <home>/soksak-sessions/<session>/, where the program session reads it. The status line
// keeps its last input in status.json, and the hooks of RELAYED_EVENTS append theirs to hooks.jsonl.
//   relay.mjs hook     reads one hook input on standard input and appends it; prints nothing and always exits 0, so a relay never
//                      blocks the agent
// A home is CLAUDE_CONFIG_DIR, or <HOME>/.claude when the variable is unset. Outside soksak, where SOKSAK_CONFIG_DIR is unset, a hook of
// the home of the person records nothing.
import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The hook events that the relay records: the ones whose input the model of a session uses.
export const RELAYED_EVENTS = [
  "SessionStart", "SessionEnd", "UserPromptSubmit", "Stop", "StopFailure", "Notification", "PermissionRequest", "SubagentStart",
  "SubagentStop", "TaskCreated", "TaskCompleted", "PreCompact", "PostCompact", "CwdChanged", "WorktreeCreate", "WorktreeRemove",
  "Elicitation", "ElicitationResult",
];

const SESSION = /^[A-Za-z0-9-]{1,128}$/;
// A hook input repeats long texts, such as the last answer of a turn; the relay keeps each text member to this length.
const TEXT_LIMIT = 4000;

/** The claude home of the process: CLAUDE_CONFIG_DIR, else <HOME>/.claude; null when neither is an absolute folder. */
export function homeOf(env) {
  if (typeof env.CLAUDE_CONFIG_DIR === "string" && env.CLAUDE_CONFIG_DIR.startsWith("/")) return env.CLAUDE_CONFIG_DIR;
  if (typeof env.HOME === "string" && env.HOME.startsWith("/")) return join(env.HOME, ".claude");
  return null;
}

/** The folder of the relayed input of the session in the home, or null for an input that names no session. */
export function sessionFolder(home, input) {
  const session = input?.session_id;
  if (typeof session !== "string" || !SESSION.test(session)) return null;
  return join(home, "soksak-sessions", session);
}

const clip = (value) => {
  if (typeof value === "string") return value.length > TEXT_LIMIT ? `${value.slice(0, TEXT_LIMIT)}…` : value;
  if (Array.isArray(value)) return value.map(clip);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, clip(member)]));
  return value;
};

/** Keeps the status line input of the session as status.json of its folder, replacing the last one. */
export function recordStatus(home, input) {
  const folder = sessionFolder(home, input);
  if (folder === null) return;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, "status.json");
  const next = `${path}.${process.pid}.new`;
  writeFileSync(next, `${JSON.stringify({ time: new Date().toISOString(), ...input })}\n`, { mode: 0o600 });
  renameSync(next, path);
}

/** Appends the hook input of a relayed event to hooks.jsonl of the folder of its session. */
export function recordHook(home, input) {
  if (!RELAYED_EVENTS.includes(input?.hook_event_name)) return;
  const folder = sessionFolder(home, input);
  if (folder === null) return;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  appendFileSync(join(folder, "hooks.jsonl"), `${JSON.stringify({ time: new Date().toISOString(), ...clip(input) })}\n`, { mode: 0o600 });
}

/** The hook settings that relay the events, as Claude Code reads them under hooks of a settings file. */
export function relayHooks(command) {
  return Object.fromEntries(RELAYED_EVENTS.map((event) => [event, [{ hooks: [{ type: "command", command }] }]]));
}

/** The command of the hooks of the relay. */
export const HOOK_COMMAND = `${JSON.stringify(fileURLToPath(import.meta.url))} hook`;

/** hooks with the hooks of the relay added to each event that does not hold them yet; the other hooks stay as they are. */
export function withRelayHooks(hooks, command = HOOK_COMMAND) {
  const result = hooks !== null && typeof hooks === "object" && !Array.isArray(hooks) ? structuredClone(hooks) : {};
  for (const [event, groups] of Object.entries(relayHooks(command))) {
    const list = Array.isArray(result[event]) ? result[event] : [];
    const held = list.some((group) => Array.isArray(group?.hooks) && group.hooks.some((hook) => hook?.command === command));
    result[event] = held ? list : [...list, ...groups];
  }
  return result;
}

/** hooks without the hooks of the relay; an event left without a group is removed. */
export function withoutRelayHooks(hooks, command = HOOK_COMMAND) {
  if (hooks === null || typeof hooks !== "object" || Array.isArray(hooks)) return hooks;
  const result = {};
  for (const [event, list] of Object.entries(hooks)) {
    if (!Array.isArray(list)) {
      result[event] = list;
      continue;
    }
    const kept = list
      .map((group) => (Array.isArray(group?.hooks) ? { ...group, hooks: group.hooks.filter((hook) => hook?.command !== command) } : group))
      .filter((group) => !Array.isArray(group?.hooks) || group.hooks.length > 0);
    if (kept.length > 0) result[event] = kept;
  }
  return result;
}

async function main() {
  if (process.argv[2] !== "hook") process.exit(0);
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  try {
    const home = homeOf(process.env);
    // The home of the person relays only inside soksak; a home of an account is used only by soksak.
    const own = typeof process.env.CLAUDE_CONFIG_DIR === "string" && process.env.CLAUDE_CONFIG_DIR !== "";
    if (home === null || (!own && !process.env.SOKSAK_CONFIG_DIR)) return;
    recordHook(home, JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch (error) {
    process.stderr.write(`relay: ${error?.message ?? error}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
