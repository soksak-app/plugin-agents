// Checks the service of agents (docs/spec/service.md): each window runs ui/service.html whatever its layout, and the service serves the
// commands and the statuses that other pages read, so a window whose sidebars leave out the sections still serves agents.session.*. The
// sections serve only the commands that open their dialogs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openAgentsView, openService, PROJECT, statusOf } from "./service-window.mjs";

const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));

// The commands and the statuses that the service serves, and the commands that open a dialog, which only a section serves.
const SERVED = [
  "agents.running.select", "agents.session.show", "agents.session.seen", "agents.session.read", "agents.session.meta", "agents.session.submit",
  "agents.session.choices", "agents.session.answer", "agents.session.respond", "agents.session.draft", "agents.session.interrupt", "agents.session.clear", "agents.session.warnings", "agents.session.resume",
  "agents.session.history", "agents.session.relay", "agents.session.start", "agents.definition.launch", "agents.session.end",
  "agents.session.send", "agents.session.sendnow", "agents.group.create", "agents.definition.define", "agents.definition.change", "agents.definition.remove",
  "agents.group.leader",
];
const STATUSES = ["agents.session.list", "agents.session.status", "agents.groups", "agents.command.progress", "agents.programs"];
const DIALOG_OPENERS = ["agents.session.relay.open", "agents.group.open", "agents.definition.open"];

// The commands that the page registered with runtime.command.register, which the workbench routes to it.
const commandsOf = (view) => view.calls.filter(({ command }) => command === "runtime.command.register").map(({ params }) => params.name);

const tab = (id, program, active = false) => ({ tab: id, plugin: "terminal", title: id, active, params: {}, label: null, notice: null, footer: null, modified: false, error: null, program });
const gridOf = (...tabs) => ({ cards: [{ id: "c1", parent: null, x: 0, y: 0, w: 1, h: 1, leader: true, focused: true, tabs }], groups: [] });
// The value of agents.session.list once it passes the test.
async function until(view, accept) {
  for (let turn = 0; turn < 500; turn += 1) {
    const rows = await statusOf(view, "agents.session.list");
    if (accept(rows)) return rows;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("agents.session.list did not reach the value");
}
const WORKBENCH = { start: "s", startedAt: 0, readyState: "complete", visibility: "visible", scheme: "dark", background: false, scale: 2, width: 1200, height: 800 };

test("plugin.json declares the service ui/service.html, and the service registers every command and status that other pages read", { timeout: 60000 }, async () => {
  assert.deepEqual(manifest.service, { page: "ui/service.html" });
  const service = await openService({ statuses: { "core.grid": gridOf(), "core.sessions": [], "core.window.workbench": WORKBENCH } });
  try {
    assert.deepEqual(commandsOf(service.view).sort(), [...SERVED].sort());
    assert.deepEqual(service.view.registered("status").sort(), [...STATUSES].sort());
    assert.deepEqual(service.view.registered("element"), []);
    assert.deepEqual(await statusOf(service.view, "agents.session.list"), []);
    assert.deepEqual(await statusOf(service.view, "agents.session.status"), []);
    // The program runs of the service: the limit and the places of core, and no run left open or waiting in a window without agent tabs.
    const programs = await statusOf(service.view, "agents.programs");
    assert.deepEqual({ limit: programs.limit, places: programs.places, waiting: programs.waiting }, { limit: 4, places: { watch: 2, short: 1, cancelled: 1 }, waiting: [] });
  } finally {
    await service.close();
  }
});

test("the service follows the agent tabs of core.grid in agents.session.list, one row for each tab", { timeout: 60000 }, async () => {
  const service = await openService({ statuses: { "core.grid": gridOf(tab("t1", { state: "working", pid: 4242, app: "claude-code" }), tab("t2", null)), "core.sessions": [], "core.window.workbench": WORKBENCH } });
  try {
    const rows = await until(service.view, (value) => value.length === 1);
    assert.deepEqual(rows.map(({ tab: id, kind, state }) => ({ tab: id, kind, state })), [{ tab: "t1", kind: "claude", state: "working" }]);
    await service.view.change.status("core.grid", gridOf());
    await until(service.view, (value) => value.length === 0);
  } finally {
    await service.close();
  }
});

test("agents.session.resume opens a terminal tab that owns the resumed session, so no restart of the service ends it", { timeout: 60000 }, async () => {
  const opened = [];
  const commands = { "core.layout.open": async (params) => { opened.push(params); return { card: "c1", tab: "t2" }; } };
  const service = await openService({ statuses: { "core.grid": gridOf(), "core.sessions": [] }, commands });
  try {
    const result = await service.view.request("agents.session.resume", { kind: "claude", session: "abc-1", cwd: "/projects/p1", home: `${service.home}/.claude` });
    assert.deepEqual(result, { card: "c1", tab: "t2" });
    assert.deepEqual(opened, [{ card: "current", plugin: "terminal", params: { program: "claude", args: ["--resume", "abc-1"], directory: "/projects/p1" } }]);
    // The service opens no owned session for a resume.
    assert.deepEqual(service.view.observed.commands.map(({ name }) => name).filter((name) => name !== "core.notices.add"), ["core.layout.open"]);
  } finally {
    await service.close();
  }
});

test("agents.session.resume with tab types the resume into that tab, whose agent ended, and opens no tab", { timeout: 60000 }, async () => {
  const calls = [];
  const record = (name) => async (params) => { calls.push([name, params]); return name === "core.layout.open" ? { card: "c1", tab: "t9" } : null; };
  const commands = { "core.layout.open": record("core.layout.open"), "core.session.send": record("core.session.send") };
  const owned = { ...tab("t2", null), params: { session: "o1" } };
  const service = await openService({ statuses: { "core.grid": gridOf(tab("t1", { state: "idle", pid: 4242, app: "claude-code" }), owned), "core.sessions": [{ session: "o1" }] }, commands });
  try {
    const resume = { kind: "claude", session: "abc-1", cwd: "/projects/p1", home: `${service.home}/.claude` };
    assert.deepEqual(await service.view.request("agents.session.resume", { ...resume, tab: "t2" }), { card: "c1", tab: "t2" });
    await assert.rejects(service.view.request("agents.session.resume", { ...resume, tab: "t1" }), /tab t1 runs claude-code; resume in a tab whose agent ended/);
    assert.deepEqual(calls, [["core.session.send", { session: "o1", text: "cd /projects/p1 && claude --resume abc-1" }]]);
  } finally {
    await service.close();
  }
});

// The owned session of a tab that core.sessions no longer lists has ended; one that the service did not start is refused before anything
// starts (docs/spec/sessions.md#commands).
test("agents.session.resume with the tab of an ended owned session that the service did not start is refused", { timeout: 60000 }, async () => {
  const calls = [];
  const record = (name) => async (params) => { calls.push([name, params]); return null; };
  const commands = { "core.session.open": record("core.session.open"), "core.session.send": record("core.session.send") };
  const owned = { ...tab("t2", null), params: { session: "o1" } };
  const service = await openService({ statuses: { "core.grid": gridOf(owned), "core.sessions": [] }, commands });
  try {
    const resume = { kind: "claude", session: "abc-1", cwd: "/projects/p1", home: `${service.home}/.claude`, tab: "t2" };
    await assert.rejects(service.view.request("agents.session.resume", resume), /session o1 was not started by agents/);
    assert.deepEqual(calls, []);
  } finally {
    await service.close();
  }
});

test("the service of a window without a project serves the session commands and refuses the commands of the stored groups", { timeout: 60000 }, async () => {
  const { serviceStart } = await import("@soksak/plugin-api/testing");
  const service = await openAgentsView({ start: serviceStart("agents"), page: "ui/service.html", extra: { project: null, statuses: { "core.grid": gridOf(), "core.sessions": [] } } });
  try {
    assert.deepEqual(commandsOf(service.view).sort(), [...SERVED].sort());
    await assert.rejects(service.view.request("agents.group.create", { name: "team" }), /the window shows no project/u);
  } finally {
    await service.close();
  }
});

// A section serves only the commands that open its dialogs; its rows run the commands of the service.
for (const [section, page, openers] of [
  ["agents.running", "ui/running.html", ["agents.session.relay.open"]],
  ["agents.definitions", "ui/definitions.html", ["agents.group.open", "agents.definition.open"]],
]) {
  test(`the section ${section} registers only the commands that open its dialogs`, { timeout: 60000 }, async () => {
    const start = { surface: `space/sidebar/${section}`, params: null, origin: { directory: null }, project: PROJECT, section: { id: section, sidebar: "sidebar", card: null }, dialog: null };
    const view = await openAgentsView({ start, page, extra: { statuses: { "core.grid": gridOf(), "core.sessions": [], "core.activity": { tabs: {} }, "core.roles": [] } } });
    try {
      assert.deepEqual(commandsOf(view.view).sort(), [...openers].sort());
      assert.ok(openers.every((name) => DIALOG_OPENERS.includes(name)));
      assert.deepEqual(view.view.registered("status"), []);
    } finally {
      await view.close();
    }
  });
}
