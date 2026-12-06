// Checks that the program runs of the service stay within the four open runs that core allows a surface (core
// docs/spec/native-surfaces.md#program-runs, docs/spec/service.md#programs). The service reads every agent tab of the window when it
// starts, such as after a reload of the window, and follows the sessions with watches that stay open until a change; the tracker runs the
// real program session for homes of the test, and the mock host of the surface refuses the fifth open run with the text of core.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createProgramSlots, createServiceRuns, RUNS_PER_SURFACE, SHORT_RUNS, WATCH_RUNS } from "../ui/program-slots.js";
import { createSessionTracker } from "../ui/sessions/tracker.js";

const SESSION = fileURLToPath(new URL("../bin/session.mjs", import.meta.url));
const runFile = promisify(execFile);
const WATCHES = new Set(["watch", "codex-watch"]);

// The host of the surface: it runs the declared program session, refuses a run while limit runs of the surface are open (four in core),
// counts the most watches that were open at once, and tells each change of its open runs to the test.
function mockHost(limit = RUNS_PER_SURFACE) {
  const open = new Map();
  const refused = [];
  const listeners = new Set();
  let next = 0;
  let watches = 0;
  const changed = () => { for (const listener of [...listeners]) listener(); };
  const run = async (name, args, { signal } = {}) => {
    if (open.size >= limit) {
      refused.push(args[0]);
      throw new Error("program run: 4 runs are open on surface service/main/agents");
    }
    const id = (next += 1);
    open.set(id, args[0]);
    watches = Math.max(watches, [...open.values()].filter((mode) => WATCHES.has(mode)).length);
    changed();
    try {
      const { stdout } = await runFile(process.execPath, [SESSION, ...args], { signal });
      return { code: 0, stdout, stderr: "", truncated: { stdout: false, stderr: false } };
    } finally {
      open.delete(id);
      changed();
    }
  };
  // Resolves when test(the modes of the open runs) holds, judged at each change of the open runs.
  const until = (check) => new Promise((resolve) => {
    const look = () => {
      if (!check([...open.values()])) return;
      listeners.delete(look);
      resolve();
    };
    listeners.add(look);
    look();
  });
  return { run, refused, until, open: () => [...open.values()], watches: () => watches };
}

// The folders of a window that follows claude and codex: for each kind the home of the person and the folder of the account homes,
// with two account homes in it.
function folders() {
  const top = mkdtempSync(path.join(tmpdir(), "agents-slots-"));
  const made = (...parts) => {
    const folder = path.join(top, ...parts);
    mkdirSync(folder, { recursive: true });
    return folder;
  };
  made(".claude", "sessions");
  made(".codex", "thread-writer-locks");
  for (const account of ["one", "two"]) {
    made("accounts", account, "sessions");
    made("codex-accounts", account, "thread-writer-locks");
  }
  return {
    top,
    homes: { claude: [path.join(top, ".claude"), path.join(top, "accounts", "one"), path.join(top, "accounts", "two")], codex: [path.join(top, ".codex"), path.join(top, "codex-accounts", "one"), path.join(top, "codex-accounts", "two")] },
    roots: { claude: [path.join(top, ".claude"), path.join(top, "accounts")], codex: [path.join(top, ".codex"), path.join(top, "codex-accounts")] },
  };
}

// The grid of a window whose card shows five claude tabs and two codex tabs, as the service finds it when it starts.
function grid() {
  const tabs = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ tab: `tab-${n}`, active: n === 1, program: { app: n <= 5 ? "claude-code" : "codex", pid: 900000 + n, state: "idle" } }));
  return { cards: [{ id: "card", tabs }], groups: [] };
}

function tracker(programRun, place) {
  return createSessionTracker({
    run: async (args, options) => (await programRun("session", args, options)).stdout,
    homes: async (kind) => place.homes[kind],
    roots: async (kind) => place.roots[kind],
    changed: () => {},
  });
}

test("the watches of the sessions of claude and codex, with an account folder each, stay below the four open runs of a surface", async () => {
  const place = folders();
  // A host without a limit, so the test counts every watch that the tracker opens.
  const host = mockHost(Infinity);
  const followed = tracker(host.run, place);
  try {
    followed.sync(grid());
    await followed.settled();
    // The watches of both kinds are open when the reads have ended.
    await host.until((modes) => modes.filter((mode) => WATCHES.has(mode)).length >= WATCH_RUNS);
    await followed.settled();
    assert.equal(host.watches(), WATCH_RUNS, "one watch for each kind, whatever its roots");
  } finally {
    followed.close();
    rmSync(place.top, { recursive: true, force: true });
  }
});

test("through the runs of the service the host refuses no run, every tab is read, and a read still finds a place while both watches are open", async () => {
  const place = folders();
  const host = mockHost();
  const followed = tracker(createServiceRuns(host.run), place);
  try {
    followed.sync(grid());
    await followed.settled();
    await host.until((modes) => modes.filter((mode) => WATCHES.has(mode)).length === WATCH_RUNS);
    // Both watches stay open; a read of every tab runs again beside them.
    for (const tab of grid().cards[0].tabs) followed.reread(tab.tab);
    await followed.settled();
    assert.deepEqual(host.refused, []);
    assert.deepEqual(grid().cards[0].tabs.map((tab) => followed.row(tab.tab)?.error ?? null), [null, null, null, null, null, null, null]);
  } finally {
    followed.close();
    rmSync(place.top, { recursive: true, force: true });
  }
});

test("one run of session watch follows every root of its kind and exits at a change in any of them", async () => {
  const place = folders();
  try {
    const since = Date.now();
    const watch = runFile(process.execPath, [SESSION, "watch", place.roots.claude.join("\n"), String(since)]);
    // An entry of a process appears in a home of the second root, the folder of the account homes.
    writeFileSync(path.join(place.top, "accounts", "two", "sessions", "4242.json"), "{}");
    const { stdout } = await watch;
    assert.ok(JSON.parse(stdout).changed.some((file) => file.endsWith(path.join("accounts", "two", "sessions", "4242.json"))));
  } finally {
    rmSync(place.top, { recursive: true, force: true });
  }
});

test("a run that waits for a place leaves the queue when its signal aborts, and the next run takes the place", async () => {
  const ends = [];
  const run = createProgramSlots((name, args, { signal } = {}) => new Promise((resolve, reject) => {
    ends.push(() => resolve(args[0]));
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  }), 1);
  const first = run("session", ["first"]);
  const control = new AbortController();
  const aborted = run("session", ["aborted"], { signal: control.signal });
  const third = run("session", ["third"]);
  control.abort(new Error("cancelled"));
  await assert.rejects(aborted, /cancelled/u);
  ends[0]();
  assert.equal(await first, "first");
  // The aborted run never started: the place goes to the third run.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ends.length, 2);
  ends[1]();
  assert.equal(await third, "third");
});

test("the state of the runs of the service names who holds each place and who waits, and a cancelled open run stays named", async () => {
  const ends = new Map();
  const run = (name, args, { signal } = {}) => new Promise((resolve, reject) => {
    ends.set(args[0] === "locate" ? `locate ${args[1]}` : args[0], () => resolve({ code: 0, stdout: "", stderr: "" }));
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  let clock = 0;
  const runs = createServiceRuns(run, () => `t${(clock += 1)}`);
  const states = [];
  const stop = runs.subscribe((value) => states.push(value));
  const watch = new AbortController();
  runs("session", ["watch", "/home/.claude", "1"], { signal: watch.signal }).catch(() => {});
  runs("session", ["codex-watch", "/home/.codex", "1"]);
  runs("session", ["locate", "101"]);
  runs("session", ["locate", "102"]);
  runs("person-home", ["HOME"]);
  const full = runs.state();
  assert.deepEqual({ limit: full.limit, places: full.places }, { limit: RUNS_PER_SURFACE, places: { watch: WATCH_RUNS, short: SHORT_RUNS, cancelled: 1 } });
  assert.deepEqual(full.open.map((item) => [item.program, item.args[0], item.place, item.state]), [["session", "watch", "watch", "open"], ["session", "codex-watch", "watch", "open"], ["session", "locate", "short", "open"]]);
  assert.deepEqual(full.waiting.map((item) => [item.program, item.args.join(" "), item.state]), [["session", "locate 102", "waiting"], ["person-home", "HOME", "waiting"]]);
  assert.equal(full.open[2].purpose, "find the claude session of a process");
  assert.ok(full.waiting.every((item) => typeof item.since === "string"));
  // The read that holds the short place answers: the first waiting run takes the place, and the status tells it.
  ends.get("locate 101")();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(runs.state().open.map((item) => item.args.join(" ")), ["watch /home/.claude 1", "codex-watch /home/.codex 1", "locate 102"]);
  assert.deepEqual(runs.state().waiting.map((item) => item.program), ["person-home"]);
  // A watch cancelled while open leaves the open runs and stays named as cancelled, since core counts it until it has reaped it.
  watch.abort(new Error("roots changed"));
  await new Promise((resolve) => setImmediate(resolve));
  const after = runs.state();
  assert.deepEqual(after.open.map((item) => item.args[0]), ["codex-watch", "locate"]);
  assert.deepEqual(after.cancelled.map((item) => [item.args[0], item.state, typeof item.openSince]), [["watch", "cancelled", "string"]]);
  assert.deepEqual(states.at(-1), after);
  stop();
});
