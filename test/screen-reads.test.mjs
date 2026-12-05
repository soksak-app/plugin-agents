// Checks the reads of the screens of the agent tabs for their notices (docs/spec/sessions.md#screen-notices): a tab is read when the state
// that its program reports changes, one read at a time, and a change during a read reads it once more after it.
import assert from "node:assert/strict";
import test from "node:test";
import { createScreenReads } from "../ui/sessions/screen-reads.js";

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a tab is read at each change of the state of its program, and a change during a read reads it once more", async () => {
  const reads = [];
  let release = null;
  const taken = [];
  const screens = createScreenReads({
    read: (tab) => { reads.push(tab); return new Promise((resolve) => { release = () => resolve([`rows of ${tab} ${reads.length}`]); }); },
    take: (tab, kind, rows) => taken.push([tab, kind, rows]),
    report: (error) => { throw error; },
  });
  screens.sync([{ tab: "t", kind: "codex", program: { state: "idle", pid: 1 } }]);
  await settle();
  assert.deepEqual(reads, ["t"], "the same state reads once");
  screens.sync([{ tab: "t", kind: "codex", program: { state: "working", pid: 1 } }]);
  await settle();
  assert.deepEqual(reads, ["t"], "a change during a read waits for it");
  release();
  await settle();
  assert.deepEqual(reads, ["t", "t"], "the change reads once more after the read");
  release();
  await settle();
  assert.deepEqual(taken, [["t", "codex", ["rows of t 1"]], ["t", "codex", ["rows of t 2"]]]);
  screens.sync([]);
  screens.sync([{ tab: "t", kind: "codex", program: { state: "working", pid: 1 } }]);
  await settle();
  assert.equal(reads.length, 3, "a tab that left and came back is read again");
});
