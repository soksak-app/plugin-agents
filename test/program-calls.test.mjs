// Checks each program run of the pages against the programs of plugin.json: the host refuses a run whose count of arguments differs
// from the slots of its declaration, or whose argument does not equal its literal slot or match its pattern in full (core
// docs/spec/native-surfaces.md#program-runs). The test reads the calls in the source of ui/, so a call that no page test runs is checked
// too, and fails on a form of call that it cannot read, so a new form is added here with its check.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const programs = JSON.parse(readFileSync(path.join(root, "plugin.json"), "utf8")).programs;

function sources(folder) {
  const found = [];
  for (const entry of readdirSync(path.join(root, folder), { withFileTypes: true })) {
    const relative = `${folder}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== "vendor") found.push(...sources(relative));
    } else if (entry.name.endsWith(".js")) found.push(relative);
  }
  return found;
}

// The elements of an array literal at the top level of its brackets: a string literal as {text}, any other expression as {expression}.
function elements(list) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < list.length; i += 1) {
    const ch = list[i];
    if (quote !== null) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(list.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(list.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== "").map((part) => {
    const literal = /^"((?:[^"\\]|\\.)*)"$/u.exec(part);
    return literal ? { text: JSON.parse(`"${literal[1]}"`) } : { expression: part };
  });
}

// The refusal of the host for a run of name with the elements args, or null when the host takes it.
function refusal(name, args) {
  const declared = programs[name];
  if (declared === undefined) return `program ${name} is not declared`;
  const slots = declared.args ?? [];
  if (slots.length !== args.length) return `program ${name} takes ${slots.length} arguments, ${args.length} given`;
  for (const [index, slot] of slots.entries()) {
    const arg = args[index];
    if (arg.text === undefined) continue;
    if (typeof slot === "string" && arg.text !== slot) return `program ${name} argument ${index + 1} ${arg.text} does not equal its text`;
    if (typeof slot === "object" && !new RegExp(`^(?:${slot.pattern})$`, "u").test(arg.text)) return `program ${name} argument ${index + 1} ${arg.text} does not match its pattern`;
  }
  return null;
}

// The runs of the pages: a run of a declared name with an array literal; a wrapper (name, args) => program.run(name, args), or the one of
// the program slots of the service that passes its options too, whose calls, run(...) or runProgram(...), name the program; and the runner
// of the program session, runSession, whose calls in the session modules pass the array as run([...]).
const DIRECT = /program\.run\(\s*"([a-z][a-z0-9-]*)"\s*,\s*\[/gu;
const WRAPPER = /\(name, args(?:, options)?\) => bridge\.runtime\.program\.run\(name, args(?:, options)?\)/gu;
const SESSION_RUNNER = /program\.run\(\s*"session"\s*,\s*args\s*,/gu;
const WRAPPED = /(?<![.\w])(?:run|runProgram)\(\s*"([a-z][a-z0-9-]*)"\s*,\s*\[/gu;
const SESSION_CALL = /(?<![.\w])run\(\s*\[/gu;

// The text inside the array literal whose opening bracket ends the match.
function array(text, match) {
  const open = match.index + match[0].length;
  let depth = 1;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "[") depth += 1;
    else if (text[i] === "]" && (depth -= 1) === 0) return text.slice(open, i);
  }
  throw new Error(`an array literal at ${open} is not closed`);
}

function calls() {
  const found = [];
  const unread = [];
  for (const file of sources("ui")) {
    const text = readFileSync(path.join(root, file), "utf8");
    const total = [...text.matchAll(/program\.run\(/gu)].length;
    const read = [DIRECT, WRAPPER, SESSION_RUNNER].reduce((sum, form) => sum + [...text.matchAll(form)].length, 0);
    if (read !== total) unread.push(`${file}: ${total - read} program.run calls of another form`);
    for (const match of text.matchAll(DIRECT)) found.push({ file, name: match[1], args: elements(array(text, match)) });
    for (const match of text.matchAll(WRAPPED)) found.push({ file, name: match[1], args: elements(array(text, match)) });
    if (file.startsWith("ui/sessions/")) for (const match of text.matchAll(SESSION_CALL)) found.push({ file, name: "session", args: elements(array(text, match)) });
  }
  return { found, unread };
}

test("every program run of the pages is of a form that the test reads", () => {
  assert.deepEqual(calls().unread, []);
});

test("every program run of the pages passes the arguments that the slots of its declaration take", () => {
  const { found } = calls();
  const names = new Set(found.map((call) => call.name));
  // Each program that the pages run is read here: person-home, home-prepare, session and relay-install.
  for (const name of ["person-home", "home-prepare", "session", "relay-install"]) assert.ok(names.has(name), `no run of ${name} was read`);
  const refused = found.map((call) => ({ ...call, refusal: refusal(call.name, call.args) })).filter((call) => call.refusal !== null);
  assert.deepEqual(refused.map((call) => `${call.file}: ${call.refusal}`), []);
});
