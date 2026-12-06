// Checks the follow of the screens of the tabs that the write commands wait on (ui/sessions/screen-follow.js,
// docs/spec/sessions.md#screen-waits): a terminal tab is followed through the statuses <plugin>.screen and <plugin>.session of its surface,
// an owned session through runtime.session.watch of a mock host of a core that has it, and a core without it refuses an owned session before
// any key, with no read at an interval.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearSession } from "../ui/sessions/commands.js";
import { createScreenFollow } from "../ui/sessions/screen-follow.js";

const screen = (name) => JSON.parse(readFileSync(new URL(`./mock/screens/${name}.json`, import.meta.url), "utf8"));
const grid = {
  cards: [{ id: "c", tabs: [
    { tab: "shell", plugin: "terminal", params: {}, program: { state: "idle", app: "claude-code" } },
    { tab: "owned", plugin: "terminal", params: { session: "o1" }, program: { state: "idle", app: "claude-code" } },
  ] }],
  groups: [],
};

// The host of the window: the statuses of the surfaces and the screen watches of the owned sessions, each a set of listeners.
function host({ sessionWatch = true } = {}) {
  const statuses = new Map();
  const sessions = new Map();
  const listen = (map, key, fn) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(fn);
    const stop = () => map.get(key).delete(fn);
    stop.ready = Promise.resolve();
    return stop;
  };
  let value = grid;
  const follow = createScreenFollow({
    grid: () => value,
    watchStatus: (name, surface, fn) => listen(statuses, `${name} ${surface}`, fn),
    watchSession: sessionWatch ? (session, fn) => listen(sessions, session, fn) : null,
  });
  return {
    follow,
    status: (name, surface, payload) => { for (const fn of [...(statuses.get(`${name} ${surface}`) ?? [])]) fn(payload); },
    screen: (session) => { for (const fn of [...(sessions.get(session) ?? [])]) fn({ session }); },
    setGrid: (next) => { value = next; follow.grid(next); },
    listeners: () => [...statuses.values(), ...sessions.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

test("a terminal tab is followed through its screen, program state and session statuses, and ends when its session ends", () => {
  const window = host();
  const told = [];
  const stop = window.follow.follow({ surface: "shell", tab: "shell" }, { change: () => told.push("change"), end: (reason) => told.push(reason), program: (state) => told.push(`program ${state}`) });
  window.status("terminal.program-state", "shell", { state: "idle", pid: 1, app: "claude-code" });
  window.status("terminal.program-state", "shell", { state: "working", pid: 1, app: "claude-code" });
  window.status("terminal.screen", "shell", []);
  window.status("terminal.session", "shell", { exited: false });
  window.status("terminal.session", "shell", { exited: true });
  assert.deepEqual(told, ["program working", "change", "the session of tab shell ended"]);
  stop();
  assert.equal(window.listeners(), 0);
});

test("a follow ends when its tab closes or its program is no longer the agent that it ran", () => {
  const window = host();
  const told = [];
  window.follow.follow({ surface: "shell", tab: "shell" }, { change: () => {}, end: (reason) => told.push(reason) });
  window.setGrid({ ...grid, cards: [{ id: "c", tabs: [{ ...grid.cards[0].tabs[0], program: { state: "idle", app: null } }, grid.cards[0].tabs[1]] }] });
  window.setGrid({ ...grid, cards: [{ id: "c", tabs: [grid.cards[0].tabs[1]] }] });
  assert.deepEqual(told, ["the agent of tab shell ended", "tab shell closed"]);
});

test("an owned session is followed through runtime.session.watch of core and ends when core.sessions no longer lists it", () => {
  const window = host();
  const told = [];
  const stop = window.follow.follow({ session: "o1", tab: "owned" }, { change: () => told.push("change"), end: (reason) => told.push(reason), program: (state) => told.push(`program ${state}`) });
  const tabs = grid.cards[0].tabs;
  window.setGrid({ ...grid, cards: [{ id: "c", tabs: [tabs[0], { ...tabs[1], program: { state: "working", app: "claude-code" } }] }] });
  window.screen("o1");
  window.screen("o2");
  window.follow.sessions([{ session: "o1" }]);
  window.follow.sessions([]);
  assert.deepEqual(told, ["program working", "change", "the session of tab owned ended"]);
  stop();
  assert.equal(window.listeners(), 0);
});

test("clear waits on runtime.session.watch for an owned session, and a core without it refuses before any key", async () => {
  const screens = ["claude-input-restored", "claude-input-row-erased", "claude-input-empty"].map(screen);
  const window = host();
  let at = 0;
  const keys = [];
  const call = async (name, params) => {
    if (name === "core.session.read") return { rows: screens[at] };
    keys.push(params.text);
    at += 1;
    // The sidecar tells the owner the change of the screen after the program drew it.
    queueMicrotask(() => window.screen("o1"));
    return {};
  };
  assert.equal((await clearSession(call, grid, { tab: "owned" }, null, { follow: window.follow.follow })).cleared, true);
  assert.equal(keys.length, 2);
  const old = host({ sessionWatch: false });
  at = 0;
  keys.length = 0;
  await assert.rejects(clearSession(call, grid, { tab: "owned" }, null, { follow: old.follow.follow }), /tells no change of the screen of the owned session of tab owned \(runtime\.session\.watch\)/u);
  assert.deepEqual(keys, []);
});

test("a follow of a terminal tab ends when the terminal reports a sidecar error of its surface", () => {
  const window = host();
  const told = [];
  const stop = window.follow.follow({ surface: "shell", tab: "shell" }, { change: () => told.push("change"), end: (reason) => told.push(reason) });
  window.status("terminal.session", "shell", { exited: false, sidecarError: null });
  window.status("terminal.session", "shell", { exited: false, sidecarError: "invalidParams: message of surface shell has no root" });
  assert.deepEqual(told, ["the terminal of tab shell reports the sidecar error invalidParams: message of surface shell has no root; reload the tab"]);
  stop();
});

test("a write command ends with the sidecar error of its tab instead of waiting for a screen that the sidecar no longer tells", async () => {
  const window = host();
  const keys = [];
  const terminal = {
    plugin: "terminal",
    session: async () => ({ rows: 24, cols: 80, scrollback: { history: 0, dropped: 0 }, alternate: { active: false, history: 0, dropped: 0 } }),
    command: async (name, params) => {
      if (name === "terminal.screen.rows") return { text: screen("claude-input-restored") };
      keys.push(params.bytes);
      // The sidecar refused the answer to its frame: it tells no change of the screen any more, and the terminal reports the refusal.
      queueMicrotask(() => window.status("terminal.session", "shell", { exited: false, sidecarError: "invalidParams: message of surface shell has no root" }));
      return null;
    },
  };
  const outcome = await Promise.race([
    clearSession(async () => { throw new Error("no core call"); }, grid, { tab: "shell" }, terminal, { follow: window.follow.follow }).then(
      (value) => ({ value }), (error) => ({ error: error.message })),
    new Promise((resolve) => setTimeout(() => resolve({ waiting: true }), 1000)),
  ]);
  assert.deepEqual(outcome, { error: "the terminal of tab shell reports the sidecar error invalidParams: message of surface shell has no root; reload the tab" });
  assert.equal(keys.length, 1);
});
