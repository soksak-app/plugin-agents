// Checks that a row of the trees keeps every space of its name (docs/spec/sessions.md#rows). The tree library draws a name of five
// characters or more as two halves, each in a box of its own whose white space is not kept at its start and its end, so the row of the
// codex session "Return PONG" read "ReturnPONG" while agents.session.list said "Return PONG". The library is the vendored bundle; its
// split rule and its style are read from it, so the test follows the library that the pages draw with.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ROW_TEXT } from "../ui/tree-text.js";

const bundle = readFileSync(new URL("../ui/vendor/trees.js", import.meta.url), "utf8");

// The split rule of the library for the names of the rows, `split: "extension"` of the row content.
function librarySplit() {
  const start = bundle.indexOf("var splitExtension = (contents) => {");
  assert.notEqual(start, -1, "the bundle has no splitExtension");
  const end = bundle.indexOf("\n};", start) + 3;
  // The text is the function of the vendored library, which the test runs as the library runs it.
  return new Function(`${bundle.slice(start, end)}; return splitExtension;`)();
}

test("the tree library draws a title as two halves, so a space at the split starts the second half", () => {
  assert.ok(bundle.includes('split: "extension",\n        children: row.name'), "the row content splits its name by extension");
  assert.deepEqual(librarySplit()("Return PONG"), ["Return", " PONG"]);
  assert.match(bundle, /\[data-truncate-content='visible'\] \{\\n {4}white-space: nowrap;/u, "the library draws the halves without keeping their white space");
});

test("the style of the trees keeps the white space of both copies of each half, so the row shows Return PONG", () => {
  const rules = Object.fromEntries([...ROW_TEXT.matchAll(/(\[data-truncate-content='(visible|overflow)'\])\s*\{([^}]*)\}/gu)].map((match) => [match[2], match[3].trim()]));
  assert.deepEqual(rules, { visible: "white-space: pre;", overflow: "white-space: pre-wrap;" });
  const [first, second] = librarySplit()("Return PONG");
  // A box whose white space is kept shows its text as it is, so the two halves join to the title.
  assert.equal(first + second, "Return PONG");
});

test("the end of a row keeps its whole text, and the name gives way to it", () => {
  assert.ok(bundle.includes("[data-item-section='decoration'] {\\n        flex: 1 1 0;") || /data-item-section='decoration'\] \{\\n\s*flex: 1 1 0;/u.test(bundle), "the library gives the end of a row only the room that the name leaves");
  assert.match(ROW_TEXT, /\[data-item-section='decoration'\]\{flex: 1 0 auto;\}/u);
});

test("the running agents section gives its tree the style that keeps the spaces of the names", { timeout: 60000 }, async () => {
  const { openAgentsView, PROJECT } = await import("./service-window.mjs");
  const tab = { tab: "t1", plugin: "terminal", title: "t1", active: true, params: {}, label: null, notice: null, footer: null, modified: false, error: null, program: { state: "idle", pid: 5, app: "codex" } };
  const row = { tab: "t1", kind: "codex", session: "s1", title: "Return PONG", subtitle: null, state: "idle", cwd: null, branch: null, prs: [], unread: false, last: null, error: null };
  const start = { surface: "space/sidebar/agents.running", params: null, origin: { directory: null }, project: PROJECT, section: { id: "agents.running", sidebar: "sidebar", card: null }, dialog: null };
  const section = await openAgentsView({ start, page: "ui/running.html", extra: {
    statuses: { "core.grid": { cards: [{ id: "c1", parent: null, x: 0, y: 0, w: 1, h: 1, leader: true, focused: true, tabs: [tab] }], groups: [] }, "core.sessions": [], "core.activity": { tabs: {} }, "agents.session.list": [row] },
    commands: { "agents.session.history": async () => ({ sessions: [], next: null }) },
  } });
  try {
    await section.view.settled();
    const document = section.view.window.document;
    // The tree is drawn: the empty text is hidden.
    assert.equal(document.getElementById("empty").hidden, true);
    const roots = [...document.getElementById("tree").querySelectorAll("*")].map((element) => element.shadowRoot).filter((root) => root !== null);
    assert.equal(roots.length, 1);
    const styles = [...roots[0].querySelectorAll("style")].map((style) => style.textContent).join("\n");
    assert.ok(styles.includes(ROW_TEXT.trim()), "the shadow root of the tree holds the style of the names");
  } finally {
    await section.close();
  }
});
