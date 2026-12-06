// Checks that the program runs of the service stay within the four open runs that core allows a surface (core
// docs/spec/native-surfaces.md#program-runs, docs/spec/service.md#programs). The service reads every agent tab of the window when it
// starts, such as after a reload of the window, and follows the sessions with a watch that stays open; the tracker runs the real program
// session for an empty home, and the mock host of the surface refuses the fifth open run with the text of core.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createProgramSlots, RUNS_PER_SURFACE } from "../ui/program-slots.js";
import { createSessionTracker } from "../ui/sessions/tracker.js";

const SESSION = fileURLToPath(new URL("../bin/session.mjs", import.meta.url));
const runFile = promisify(execFile);

// The host of the surface: it runs the declared program session and refuses a run while four runs of the surface are open.
function mockHost() {
  let open = 0;
  const refused = [];
  const run = async (name, args, { signal } = {}) => {
    if (open >= RUNS_PER_SURFACE) {
      refused.push(args[0]);
      throw new Error("program run: 4 runs are open on surface service/main/agents");
    }
    open += 1;
    try {
      const { stdout } = await runFile(process.execPath, [SESSION, ...args], { signal });
      return { code: 0, stdout, stderr: "", truncated: { stdout: false, stderr: false } };
    } finally {
      open -= 1;
    }
  };
  return { run, refused };
}

// The grid of a window whose card shows five agent tabs, as the service finds it when it starts.
function grid() {
  const tabs = [1, 2, 3, 4, 5].map((n) => ({ tab: `tab-${n}`, active: n === 1, program: { app: "claude-code", pid: 900000 + n, state: "idle" } }));
  return { cards: [{ id: "card", tabs }], groups: [] };
}

async function follow(programRun) {
  const home = mkdtempSync(path.join(tmpdir(), "agents-slots-"));
  const tracker = createSessionTracker({
    run: async (args, options) => (await programRun("session", args, options)).stdout,
    homes: async () => [home],
    changed: () => {},
  });
  try {
    tracker.sync(grid());
    await tracker.settled();
    return grid().cards[0].tabs.map((tab) => tracker.row(tab.tab)?.error ?? null);
  } finally {
    tracker.close();
    rmSync(home, { recursive: true, force: true });
  }
}

test("the reads of five agent tabs and the watch of their sessions, run at once, pass the four open runs of a surface", async () => {
  const host = mockHost();
  await follow(host.run);
  assert.ok(host.refused.length > 0, "the host refused no run of the five tabs");
});

test("the runs of the service wait for an open run to end, so the host refuses none and every tab is read", async () => {
  const host = mockHost();
  const errors = await follow(createProgramSlots(host.run));
  assert.deepEqual(host.refused, []);
  assert.deepEqual(errors, [null, null, null, null, null]);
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
