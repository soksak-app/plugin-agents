// Checks agents.session.seen {tab} (docs/spec/sessions.md#tracker): a page that shows the session of a terminal tab in a tab of its own, such
// as a tab of another plugin, marks the session seen with the terminal tab, so its row is no longer unread while the terminal tab is hidden.
// The service serves the command in every window.
import assert from "node:assert/strict";
import test from "node:test";
import { openService, statusOf } from "./service-window.mjs";

const tab = (id, program, active = false) => ({ tab: id, plugin: "terminal", title: id, active, params: {}, label: null, notice: null, footer: null, modified: false, error: null, program });
const gridOf = (...tabs) => ({ cards: [{ id: "c1", parent: null, x: 0, y: 0, w: 1, h: 1, leader: true, focused: true, tabs }], groups: [] });
const WORKBENCH = { start: "s", startedAt: 0, readyState: "complete", visibility: "visible", scheme: "dark", background: false, scale: 2, width: 1200, height: 800 };

// The value of agents.session.list once it passes the test.
async function until(view, accept) {
  for (let turn = 0; turn < 500; turn += 1) {
    const rows = await statusOf(view, "agents.session.list");
    if (accept(rows)) return rows;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("agents.session.list did not reach the value");
}

test("the service follows the agent tabs of core.grid, and agents.session.seen marks a session seen that a page of another plugin shows", { timeout: 60000 }, async () => {
  const working = gridOf(tab("t1", { state: "working", pid: 4242, app: "claude-code" }));
  const service = await openService({ statuses: { "core.grid": working, "core.sessions": [], "core.window.workbench": WORKBENCH } });
  try {
    await until(service.view, (rows) => rows.length === 1);
    // The turn ends while the terminal tab is not the shown tab of its card, so the session is unread.
    await service.view.change.status("core.grid", gridOf(tab("t1", { state: "idle", pid: 4242, app: "claude-code" })));
    const unread = await until(service.view, (rows) => rows[0]?.unread === true);
    assert.deepEqual(unread.map(({ tab: id, kind, state, unread: mark }) => ({ tab: id, kind, state, unread: mark })), [{ tab: "t1", kind: "claude", state: "unread", unread: true }]);
    // The page that shows the session of the tab, such as a tab of another plugin, tells the service that the person sees it.
    assert.equal(await service.view.request("agents.session.seen", { tab: "t1" }), null);
    const seen = await until(service.view, (rows) => rows[0]?.unread === false);
    assert.deepEqual(seen.map(({ state, unread: mark }) => ({ state, unread: mark })), [{ state: "idle", unread: false }]);
    await assert.rejects(service.view.request("agents.session.seen", { tab: "t9" }), /tab t9 runs no agent of a known kind/u);
    await service.view.change.status("core.grid", gridOf());
  } finally {
    await service.close();
  }
});
