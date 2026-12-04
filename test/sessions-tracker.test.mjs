// Checks the session tracker: it follows the agent tabs of core.grid, finds their sessions through the session program, reads again when
// the program state of a tab changes, and marks a session unread when its turn ended while the tab was hidden.
import assert from "node:assert/strict";
import test from "node:test";
import { createSessionTracker } from "../ui/sessions/tracker.js";

const tab = (id, program, active = true) => ({ tab: id, plugin: "terminal", title: id, active, params: null, program });
const grid = (...tabs) => ({ cards: [{ id: "c1", parent: null, tabs }], groups: [] });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeRun(files) {
  const calls = [];
  const run = async (args) => {
    calls.push(args.join(" "));
    const [mode, first, second] = args;
    if (mode === "locate") {
      if (first === "77" && second === "/home/.claude") return `${JSON.stringify({ pid: 77, home: second, session: "s1", cwd: "/work/app", status: "busy", name: null, file: "/home/.claude/projects/-work-app/s1.jsonl" })}\n`;
      return "null\n";
    }
    const records = files["/home/.claude/projects/-work-app/s1.jsonl"];
    const offset = Number(second);
    const page = records.slice(offset).map((record) => JSON.stringify(record));
    return `${page.join("\n")}${page.length ? "\n" : ""}${JSON.stringify({ next: records.length, size: records.length, restarted: false })}\n`;
  };
  return { run, calls };
}

test("the tracker finds the session of an agent tab, reads it, and gives the row of the tab", async () => {
  const files = { "/home/.claude/projects/-work-app/s1.jsonl": [
    { type: "user", uuid: "a", timestamp: "2026-12-01T10:00:00Z", cwd: "/work/app", gitBranch: "main", message: { content: "Fix the build" } },
    { type: "ai-title", aiTitle: "Build fix" },
  ] };
  const { run, calls } = fakeRun(files);
  let changes = 0;
  const tracker = createSessionTracker({ run, homes: async () => ["/home/acct/claude", "/home/.claude"], changed: () => { changes += 1; } });
  tracker.sync(grid(tab("t1", { state: "working", pid: 77, app: "claude-code" }), tab("t2", { state: "idle", pid: 9, app: "other" })));
  await settle(); await settle(); await settle();
  assert.deepEqual(calls.slice(0, 3), ["locate 77 /home/acct/claude", "locate 77 /home/.claude", "read /home/.claude/projects/-work-app/s1.jsonl 0"]);
  const row = tracker.row("t1");
  assert.equal(row.kind, "claude");
  assert.equal(row.session, "s1");
  assert.equal(row.title, "Build fix");
  assert.equal(row.state, "working");
  assert.equal(row.cwd, "/work/app");
  assert.equal(tracker.row("t2"), null);
  assert.ok(changes > 0);
});

test("a turn that ends while the tab is hidden leaves the session unread until the tab is shown, and the change reads the file again", async () => {
  const files = { "/home/.claude/projects/-work-app/s1.jsonl": [{ type: "user", uuid: "a", timestamp: "2026-12-01T10:00:00Z", message: { content: "Go" } }] };
  const { run, calls } = fakeRun(files);
  const tracker = createSessionTracker({ run, homes: async () => ["/home/.claude"], changed: () => {} });
  tracker.sync(grid(tab("t1", { state: "working", pid: 77, app: "claude-code" }, false)));
  await settle(); await settle();
  files["/home/.claude/projects/-work-app/s1.jsonl"].push({ type: "assistant", uuid: "b", timestamp: "2026-12-01T10:00:05Z", message: { content: [{ type: "text", text: "All done" }] } });
  tracker.sync(grid(tab("t1", { state: "idle", pid: 77, app: "claude-code" }, false)));
  await settle(); await settle();
  assert.equal(tracker.row("t1").state, "unread");
  assert.equal(tracker.row("t1").subtitle, "All done");
  assert.ok(calls.filter((call) => call.startsWith("read")).length >= 2);
  tracker.sync(grid(tab("t1", { state: "idle", pid: 77, app: "claude-code" }, true)));
  assert.equal(tracker.row("t1").state, "idle");
});

test("a tab that leaves the grid is no longer followed, and seen and reread refuse a tab without an agent", async () => {
  const { run } = fakeRun({ "/home/.claude/projects/-work-app/s1.jsonl": [] });
  const tracker = createSessionTracker({ run, homes: async () => ["/home/.claude"], changed: () => {} });
  tracker.sync(grid(tab("t1", { state: "idle", pid: 77, app: "claude-code" })));
  tracker.sync(grid());
  assert.deepEqual(tracker.rows(), []);
  assert.throws(() => tracker.seen("t1"), /tab t1 runs no agent of a known kind/);
  assert.throws(() => tracker.reread("t1"), /tab t1 runs no agent of a known kind/);
});

test("a failed run is kept as the error of the row", async () => {
  const tracker = createSessionTracker({ run: async () => { throw new Error("program session: start failed"); }, homes: async () => ["/home/.claude"], changed: () => {} });
  tracker.sync(grid(tab("t1", { state: "idle", pid: 77, app: "claude-code" })));
  await settle(); await settle();
  assert.equal(tracker.row("t1").error, "program session: start failed");
});
