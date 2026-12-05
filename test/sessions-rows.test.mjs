// Checks the session rows of the running tree: a tab row of a followed session is named by its title and shows the state of the session.
import assert from "node:assert/strict";
import test from "node:test";
import { decorateTree, rowDetail, sessionStatus } from "../ui/sessions/rows.js";
import { verbOf } from "../ui/sessions/verbs.js";

const session = { tab: "t1", kind: "claude", session: "s1", title: "Fix a/b", subtitle: "a.js 편집 중", state: "unread", cwd: "/w", branch: "main", prs: [], unread: true, last: null, error: null };

test("decorateTree names a tab row of a followed session by its title and keeps the program name for its icon", () => {
  const tree = [{ kind: "card", id: "c1", name: "t1", children: [
    { kind: "tab", id: "t1", name: "claude", activity: null, program: { state: "idle", pid: 1, app: "claude-code" } },
    { kind: "tab", id: "t2", name: "codex", activity: null, program: { state: "working", pid: 2, app: "codex" } },
  ] }];
  const [card] = decorateTree(tree, (tab) => (tab === "t1" ? session : null));
  assert.equal(card.children[0].name, "Fix a∕b");
  assert.equal(card.children[0].agent, "claude");
  assert.equal(rowDetail(card.children[0]), "새 응답");
  assert.equal(card.children[1].name, "codex");
  assert.equal(rowDetail(card.children[1]), "working");
});

test("an idle session shows nothing at the end of its row, and the status holds the rows", () => {
  assert.equal(rowDetail({ session: { ...session, state: "idle" } }), null);
  // Each row holds input and wait, the input line and the box of its tab, null when no screen values are given.
  assert.deepEqual(sessionStatus([session, null]), [{ ...session, titleFallback: null, input: null, wait: null }]);
});

test("verbOf names the object and the verb of a tool call by its kind and state", () => {
  assert.equal(verbOf({ kind: "edit", name: "Edit", state: "running", input: { file_path: "/w/src/a.js" } }), "a.js 편집 중");
  assert.equal(verbOf({ kind: "bash", name: "Bash", state: "failed", input: { command: "npm test", description: "Run tests" } }), "Run tests 명령 실행함 · 실패");
  assert.equal(verbOf({ kind: "mcp", name: "mcp__files__read", state: "done", input: {} }), "files 도구 사용함");
  assert.equal(verbOf({ kind: "todo", name: "TodoWrite", state: "done", input: {} }), "할 일 정리함");
});
