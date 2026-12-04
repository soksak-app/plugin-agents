// Checks that the tree library draws the rows of an agents section in the order of the tree, not in the order of their names: the running
// agents tree lists the cards in drawn order and the group 지난 세션 after them (docs/spec/sessions.md#past-sessions), so a card whose name
// sorts after 지난 세션, such as a card of the tabs 탭 2 · GUI 탭 3, stays above the past sessions and in the viewport of the section.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { prepareFileTreeInput } from "@pierre/trees";
import { decorateTree } from "../ui/sessions/rows.js";
import { historyGroup } from "../ui/sessions/history.js";
import { runningTree } from "../ui/running.js";
import { pathOrder, runningNodes, treePaths } from "../ui/tree-paths.js";

// The status values of a window with two cards that run agents: a GUI tab beside a terminal tab that resumed an owned session, and a
// terminal tab of codex, with twenty past sessions.
const terminal = (tab, title, params, app) => ({ tab, title, plugin: "terminal", params, program: { state: "idle", pid: 7, app } });
const grid = {
  cards: [
    { id: "c1", parent: null, x: 0, y: 0, w: 1, h: 1, tabs: [terminal("t2", "탭 2", {}, null), { tab: "g3", title: "GUI 탭 3", plugin: "agent-gui", params: { tab: "t4" }, program: null }, terminal("t4", "PINEAPPLE", { session: "s1" }, "claude-code")] },
    { id: "c2", parent: null, x: 0, y: 1, w: 1, h: 1, tabs: [terminal("t5", "탭 5", {}, "codex")] },
  ],
  groups: [],
};
const sessions = [{ session: "s1", plugin: "terminal", owner: "agents.running", shownBy: "t4", program: { state: "idle" }, params: { program: "claude", args: ["--resume", "a"], directory: "/p" } }];
const past = Array.from({ length: 20 }, (_, index) => ({ kind: "claude", home: "/h/.claude", session: `p${index}`, file: `/h/p${index}.jsonl`, cwd: "/p", title: `Say ok ${index}`, prompt: null, last: "2026-12-04T00:00:00Z", size: 1 }));

function drawn(sort = null) {
  const tree = [...decorateTree(runningTree(grid, {}, sessions), () => null), ...historyGroup(past)];
  const { paths } = treePaths(runningNodes(tree));
  // The library orders the paths with the sort option of the tree before it draws them, as prepareFileTreeInput does.
  return { paths, rows: prepareFileTreeInput(paths, sort ? { sort: sort(paths) } : {}).paths };
}

test("the tree library sorts siblings by name by default, so the card of 탭 2 · GUI 탭 3 falls below the twenty past sessions", () => {
  const { rows } = drawn();
  assert.equal(rows.indexOf("탭 2 · GUI 탭 3 · PINEAPPLE/"), 21);
});

test("the tree library draws the cards of the running agents above the group 지난 세션, in the order of the tree", () => {
  const { paths, rows } = drawn(pathOrder);
  assert.deepEqual(rows, paths);
  assert.deepEqual(rows.slice(0, 2), ["탭 2 · GUI 탭 3 · PINEAPPLE/", "탭 2 · GUI 탭 3 · PINEAPPLE/claude"]);
});

test("the tree view gives the tree library the order of the paths that it shows", () => {
  const source = readFileSync(new URL("../ui/tree-view.js", import.meta.url), "utf8");
  assert.match(source, /sort: \(left, right\) => order\(left, right\)/u);
  assert.match(source, /order = pathOrder\(next\.paths\)/u);
});
