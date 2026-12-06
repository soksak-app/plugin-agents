// Checks the resume action of an ended agent tab (docs/spec/sessions.md#resume-action): the service remembers the last session of each
// agent tab, keeps it in the project data so a new service finds it, sets the action 재개 on the tab when its session ended, resumes the
// session in the tab at a press, and removes the action when the tab runs again.
import assert from "node:assert/strict";
import test from "node:test";
import { createResumeActions } from "../ui/sessions/resume-actions.js";

const CLAUDE = { kind: "claude", session: "0b1c2d3e-aaaa-4bbb-8ccc-1234567890ab", cwd: "/work/app", home: "/home/.claude" };
const gridOf = (...tabs) => ({ cards: [{ id: "c", tabs }], groups: [] });
const terminalTab = { tab: "t", plugin: "terminal", params: { program: "claude" }, program: null };
const ownedTab = { tab: "o", plugin: "terminal", params: { session: "owned-1" }, program: null };

function harness(stored = {}) {
  const calls = [];
  const watches = new Map();
  const resumed = [];
  let data = structuredClone(stored);
  const actions = createResumeActions({
    read: async () => structuredClone(data),
    write: async (change) => { data = change(structuredClone(data)); },
    command: async (name, params, surface) => { calls.push([name, params, surface]); return null; },
    watch: (name, surface, fn) => {
      watches.set(`${name}@${surface}`, fn);
      return () => watches.delete(`${name}@${surface}`);
    },
    resume: async (tab, record) => { resumed.push([tab, record]); },
    report: (error) => { throw error; },
  });
  const emit = (name, surface, value) => watches.get(`${name}@${surface}`)(value);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { actions, calls, watches, resumed, emit, settle, data: () => data };
}

test("an agent tab whose session ended gets the action 재개, a press resumes it in the tab, and a new run removes the action", async () => {
  const h = harness();
  await h.actions.start();
  h.actions.remember([{ tab: "t", ...CLAUDE }]);
  h.actions.sync(gridOf(terminalTab), []);
  await h.settle();
  assert.deepEqual(h.data(), { t: CLAUDE }, "the session of the tab is kept in the project data");
  // The first value of the actions of the tab names the presses before the action, which are not presses of this end.
  h.emit("terminal.actions", "t", { actions: [], presses: [{ tab: "t", id: "x.other", owner: "x", seq: 4, at: 1 }], sequence: 4 });
  h.emit("terminal.session", "t", { exited: false });
  await h.settle();
  assert.deepEqual(h.calls, [], "a running tab has no action");
  h.emit("terminal.session", "t", { exited: true });
  await h.settle();
  assert.deepEqual(h.calls, [["terminal.action.set", { tab: "t", id: "agents.resume", label: "재개", owner: "agents" }, "t"]]);
  h.emit("terminal.actions", "t", { actions: [], presses: [{ tab: "t", id: "agents.resume", owner: "agents", seq: 5, at: 2 }], sequence: 5 });
  await h.settle();
  assert.deepEqual(h.resumed, [["t", CLAUDE]]);
  // The same press again in a later value is handled once.
  h.emit("terminal.actions", "t", { actions: [], presses: [{ tab: "t", id: "agents.resume", owner: "agents", seq: 5, at: 2 }], sequence: 5 });
  h.emit("terminal.session", "t", { exited: false });
  await h.settle();
  assert.deepEqual(h.resumed.length, 1);
  assert.deepEqual(h.calls.at(-1), ["terminal.action.clear", { tab: "t", id: "agents.resume" }, "t"]);
});

test("a new service finds the session of an ended tab in the project data", async () => {
  const h = harness({ t: CLAUDE, gone: CLAUDE });
  await h.actions.start();
  h.actions.sync(gridOf(terminalTab), []);
  h.emit("terminal.actions", "t", { actions: [], presses: [], sequence: 0 });
  h.emit("terminal.session", "t", { exited: true });
  await h.settle();
  assert.deepEqual(h.calls, [["terminal.action.set", { tab: "t", id: "agents.resume", label: "재개", owner: "agents" }, "t"]]);
  assert.deepEqual(h.data(), { t: CLAUDE }, "a tab that the layout no longer holds leaves the data");
});

test("the tab of an owned session that core.sessions no longer lists gets the action, and a listed session removes it", async () => {
  const h = harness();
  await h.actions.start();
  h.actions.remember([{ tab: "o", ...CLAUDE }]);
  h.actions.sync(gridOf(ownedTab), [{ session: "owned-1" }]);
  h.emit("terminal.actions", "o", { actions: [], presses: [], sequence: 0 });
  await h.settle();
  assert.deepEqual(h.calls, []);
  h.actions.sync(gridOf(ownedTab), []);
  await h.settle();
  assert.deepEqual(h.calls, [["terminal.action.set", { tab: "o", id: "agents.resume", label: "재개", owner: "agents" }, "o"]]);
  h.actions.sync(gridOf({ ...ownedTab, params: { session: "owned-2" } }), [{ session: "owned-2" }]);
  await h.settle();
  assert.deepEqual(h.calls.at(-1), ["terminal.action.clear", { tab: "o", id: "agents.resume" }, "o"]);
});

test("a tab without a known session gets no action", async () => {
  const h = harness();
  await h.actions.start();
  h.actions.sync(gridOf(terminalTab), []);
  await h.settle();
  assert.equal(h.watches.size, 0, "a tab with no known session is not followed");
  assert.deepEqual(h.calls, []);
});

// A page that starts again, after a restart of the application, registers its statuses and commands after the service follows its tab:
// the action waits for the first value of <plugin>.actions, and a set that the page refuses is set again at the next value.
test("the action waits for the actions of the tab, and a refused set is set again at the next value of the session", async () => {
  const h = harness({ t: CLAUDE });
  let refuse = true;
  const calls = [];
  const actions = createResumeActions({
    read: async () => ({ t: CLAUDE }),
    write: async () => {},
    command: async (name, params, surface) => {
      calls.push([name, params, surface]);
      if (refuse) throw new Error("surface t has not registered command terminal.action.set");
      return null;
    },
    watch: (name, surface, fn) => {
      h.watches.set(`${name}@${surface}`, fn);
      return () => h.watches.delete(`${name}@${surface}`);
    },
    resume: async () => {},
    report: () => {},
  });
  await actions.start();
  actions.sync(gridOf(terminalTab), []);
  h.emit("terminal.session", "t", { exited: true });
  await h.settle();
  assert.deepEqual(calls, [], "no action before the tab gives its actions");
  h.emit("terminal.actions", "t", { actions: [], presses: [], sequence: 0 });
  await h.settle();
  assert.equal(calls.length, 1);
  refuse = false;
  h.emit("terminal.session", "t", { exited: true });
  await h.settle();
  assert.deepEqual(calls.at(-1), ["terminal.action.set", { tab: "t", id: "agents.resume", label: "재개", owner: "agents" }, "t"]);
  assert.equal(calls.length, 2, "the refused set is set again once");
});

// A reload of the view of a tab ends its registrations, and the new view registers its statuses before its commands: the action is set
// again only after the new view registered the statuses and the commands of the action and gave its first value of <plugin>.actions,
// so no command reaches a view that has not registered it.
test("after a reload of the view of the tab the action waits for the registration of its commands by the new view", async () => {
  const calls = [];
  // The entries that the view of the tab registered, and the following of each watch: {entries, fn, lost, live}.
  const registered = new Set();
  const followers = new Set();
  const settleFollowers = () => {
    for (const follower of followers) {
      const holds = follower.entries.every((entry) => registered.has(entry));
      if (holds === follower.live) continue;
      follower.live = holds;
      if (!holds) follower.lost?.();
    }
  };
  const actions = createResumeActions({
    read: async () => ({ t: CLAUDE }),
    write: async () => {},
    command: async (name, params, surface) => {
      if (!registered.has(`command ${name}`)) throw new Error(`surface ${surface} has not registered command ${name}`);
      calls.push([name, params, surface]);
      return null;
    },
    watch: (name, surface, fn, options = {}) => {
      const follower = { name, entries: [`status ${name}`, ...(options.requires ?? [])], fn, lost: options.lost, live: false };
      followers.add(follower);
      settleFollowers();
      return () => followers.delete(follower);
    },
    resume: async () => {},
    report: (error) => { throw error; },
  });
  const register = (...entries) => { for (const entry of entries) registered.add(entry); settleFollowers(); };
  const emit = (name, value) => { for (const follower of followers) if (follower.name === name && follower.live) follower.fn(value); };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const all = ["status terminal.session", "status terminal.actions", "command terminal.action.set", "command terminal.action.clear"];
  await actions.start();
  register(...all);
  actions.sync(gridOf(terminalTab), []);
  emit("terminal.actions", { actions: [], presses: [], sequence: 0 });
  emit("terminal.session", { exited: true });
  await settle();
  assert.deepEqual(calls, [["terminal.action.set", { tab: "t", id: "agents.resume", label: "재개", owner: "agents" }, "t"]]);
  // The reload: the old view leaves, and the new view registers its statuses first and reports a session that has not exited yet.
  registered.clear();
  settleFollowers();
  register("status terminal.session", "status terminal.actions");
  emit("terminal.session", { exited: false });
  emit("terminal.session", { exited: true });
  await settle();
  assert.equal(calls.length, 1, "no command reaches the new view before it registered the commands of the action");
  register("command terminal.action.set", "command terminal.action.clear");
  emit("terminal.actions", { actions: [], presses: [{ tab: "t", id: "agents.resume", owner: "agents", seq: 1, at: 1 }], sequence: 1 });
  await settle();
  assert.deepEqual(calls.slice(1), [["terminal.action.set", { tab: "t", id: "agents.resume", label: "재개", owner: "agents" }, "t"]],
    "the new view gets the action once it registered its commands; the presses of its first value are not presses of this end");
});

// The watch of a status gives null when the view that produced it ended, which can come before core.surfaces lists the end of its
// registrations: null is no value of the session, so it sends no command, and it ends the readiness of the old page.
test("a null value of the session or of the actions, from a view that ended, sends no command and waits for the new view", async () => {
  const h = harness({ t: CLAUDE });
  await h.actions.start();
  h.actions.sync(gridOf(terminalTab), []);
  h.emit("terminal.actions", "t", { actions: [], presses: [], sequence: 0 });
  h.emit("terminal.session", "t", { exited: true });
  await h.settle();
  assert.equal(h.calls.length, 1, "the action is set on the ended tab");
  h.emit("terminal.session", "t", null);
  h.emit("terminal.actions", "t", null);
  await h.settle();
  assert.equal(h.calls.length, 1, "the end of the view sends no clear");
  // The new view gives its session, then its first actions.
  h.emit("terminal.session", "t", { exited: true });
  await h.settle();
  assert.equal(h.calls.length, 1, "nothing is set before the first actions of the new view");
  h.emit("terminal.actions", "t", { actions: [], presses: [], sequence: 0 });
  await h.settle();
  assert.deepEqual(h.calls.slice(1), [["terminal.action.set", { tab: "t", id: "agents.resume", label: "재개", owner: "agents" }, "t"]]);
});
