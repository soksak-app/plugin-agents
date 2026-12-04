// The replay of a recorded timeline of an agent CLI (docs/spec/sessions.md#mock). A mock home is a folder with home/, tmp/ and project/;
// the replay applies the entries of a timeline to it one by one, in their recorded order, as the real program made them: a folder is made, a
// file is created with its mode, lines are appended to a session file, a small file is written again, a file is removed. The placeholders
// {project-path} and {project} of a cleaned timeline become the project folder of the mock home and its folder name, so the session program
// reads the mock home as it reads a real one.
//
// The replay is also the terminal of the session: the reports of the Program Status Protocol in the timeline give the program state of the
// tab, as the terminal gives it to core.grid. The process of a start of the CLI is the process whose entry in the home the start made, so a
// report names that process identifier.
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Reads the lines of a timeline text: {t, op, path?, ...}. */
export function parseTimeline(text) {
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line));
}

// The program state of a tab from the records of the session: a blocked record first, then a working record, then an error, else idle.
// A record is kept by its id, and clear removes it.
function programState(records) {
  const states = [...records.values()].map((record) => record.state);
  if (states.includes("blocked")) return "blocked";
  if (states.includes("working")) return "working";
  if (states.includes("error")) return "error";
  return "idle";
}

/**
 * Makes a mock home for the timeline and returns its replay. map rewrites the placeholders of a text; next applies the next entry and
 * returns it; until applies entries up to and including the first that test accepts and returns it; rest applies the remaining entries.
 * program is the program of the tab, {app, pid, state, kind}, or null while no process of the CLI runs.
 */
export function createReplay(timeline, { root = mkdtempSync(join(tmpdir(), "mock-home-")), app } = {}) {
  const home = join(root, "home");
  const project = join(root, "project");
  const tmp = join(root, "tmp");
  for (const folder of [home, project, tmp]) mkdirSync(folder, { recursive: true });
  const slug = project.replaceAll(/[^A-Za-z0-9]/gu, "-");
  // {home} is the home folder of the person who recorded the timeline; the mock root stands for it.
  const map = (text) => text.replaceAll("{project-path}", project).replaceAll("{project}", slug).replaceAll("{home}", root);
  const target = (path) => {
    const at = path.indexOf(":");
    const base = { home, tasks: tmp, project }[path.slice(0, at)];
    if (base === undefined) throw new Error(`timeline path ${path} names no root of home, tasks or project`);
    return join(base, map(path.slice(at + 1)));
  };
  let index = 0;
  let started = false;
  let pid = null;
  let records = new Map();
  let kind = null;
  const applied = [];

  function apply(entry) {
    if (entry.op === "process") {
      // The terminal knows the process from its start; the timeline names it at the entry that the process makes in the home.
      started = true;
      records = new Map();
      const made = timeline.slice(index).find((later) => later.op === "create" && /^home:sessions\/\d+\.json$/u.test(later.path ?? ""));
      pid = made === undefined ? null : Number(/(\d+)\.json$/u.exec(made.path)[1]);
      return;
    }
    if (entry.op === "program") {
      const record = entry.record;
      const id = record.id ?? "";
      if (record.state === "clear") records.delete(id);
      else records.set(id, record);
      kind = [...records.values()].find((value) => value.state === "blocked")?.kind ?? null;
      return;
    }
    if (entry.path === undefined) return;
    const registry = /^home:sessions\/(\d+)\.json$/u.exec(entry.path);
    if (registry !== null && entry.op === "remove" && pid === Number(registry[1])) {
      pid = null;
      started = false;
      records = new Map();
    }
    const path = target(entry.path);
    switch (entry.op) {
      case "mkdir":
        mkdirSync(path, { recursive: true });
        break;
      case "create":
        mkdirSync(dirname(path), { recursive: true });
        if (!existsSync(path)) writeFileSync(path, "");
        chmodSync(path, entry.mode ?? 0o644);
        break;
      case "append":
        mkdirSync(dirname(path), { recursive: true });
        appendFileSync(path, map(entry.text));
        break;
      case "write":
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, typeof entry.text === "string" ? map(entry.text) : Buffer.alloc(entry.size ?? 0));
        break;
      case "truncate":
        writeFileSync(path, map(entry.text ?? ""));
        break;
      case "remove":
        rmSync(path, { recursive: true, force: true });
        break;
      default:
        break;
    }
  }

  const replay = {
    root,
    home,
    project,
    tmp,
    map,
    applied,
    get done() {
      return index >= timeline.length;
    },
    get program() {
      if (pid === null) return null;
      return { app, pid, state: programState(records), kind };
    },
    next() {
      if (index >= timeline.length) return null;
      const entry = timeline[index];
      index += 1;
      apply(entry);
      applied.push(entry);
      return entry;
    },
    until(test) {
      while (index < timeline.length) {
        const entry = replay.next();
        if (test(entry)) return entry;
      }
      return null;
    },
    rest() {
      while (index < timeline.length) replay.next();
    },
    remove() {
      rmSync(root, { recursive: true, force: true });
    },
  };
  return replay;
}
