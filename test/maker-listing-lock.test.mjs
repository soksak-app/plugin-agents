// Checks the lock of the maker listings (A72, docs/spec/makers.md#listing): the listings of one project run one at a time through the
// Web Locks API, and the listings of other projects do not wait for them. The lock manager is the real navigator.locks of the runtime.
import assert from "node:assert/strict";
import test from "node:test";
import { withProjectListing } from "../ui/maker-listing.js";

// Runs a listing that records its start and its end in events, and waits for the release of its gate before it ends.
function listing(events, name, gate) {
  return withProjectListing("/work/project", async () => {
    events.push(`start ${name}`);
    await gate;
    events.push(`end ${name}`);
  });
}

test("listings of one project run one at a time, in the order of their requests", async () => {
  const events = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const first = listing(events, "first", gate);
  const second = withProjectListing("/work/project", async () => { events.push("start second"); });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["start first"]);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(events, ["start first", "end first", "start second"]);
});

test("listings of other projects run without waiting for the lock of a project", async () => {
  const events = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const first = listing(events, "first", gate);
  await withProjectListing("/work/other", async () => { events.push("other"); });
  assert.deepEqual(events, ["start first", "other"]);
  release();
  await first;
});

test("a failing listing releases the lock and reports its error to its caller", async () => {
  await assert.rejects(withProjectListing("/work/project", async () => { throw new Error("accounts of the clis claude are not defined"); }), /accounts of the clis claude are not defined/);
  assert.equal(await withProjectListing("/work/project", async () => "next"), "next");
});
