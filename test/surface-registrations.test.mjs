// Checks the registrations of the surfaces of the tabs (ui/sessions/surface-registrations.js), through which the service reads and follows
// the screen of a terminal tab: by the values of core.surfaces and core.grid that a reload of the window gives, where the view of a shown
// tab registers its statuses a moment after it mounts and a tab that its card does not show has no surface until it is shown.
import assert from "node:assert/strict";
import test from "node:test";
import { createSurfaceRegistrations, followRegistered } from "../ui/sessions/surface-registrations.js";

const SCREEN = ["status terminal.screen"];
const READ = ["status terminal.session", "command terminal.screen.rows"];
const TERMINAL = ["status terminal.screen", "status terminal.session", "command terminal.screen.rows"];
const grid = (tabs, active) => ({ cards: [{ id: "c", active, tabs: tabs.map((tab) => ({ tab, plugin: "terminal" })) }], groups: [] });
const surface = (id, exposes) => ({ surface: id, kind: "tab", exposes });
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("a read of a shown tab waits until its view registered the screen, not for a time", async () => {
  const registrations = createSurfaceRegistrations();
  registrations.grid(grid(["a"], "a"));
  registrations.surfaces([surface("a", ["status core.surface.input"])]);
  let read = false;
  const waiting = registrations.when("a", READ).then(() => { read = true; });
  await turn();
  assert.equal(read, false);
  registrations.surfaces([surface("a", ["status core.surface.input", "status terminal.session"])]);
  await turn();
  assert.equal(read, false);
  registrations.surfaces([surface("a", ["status core.surface.input", ...TERMINAL])]);
  await waiting;
  assert.equal(read, true);
});

test("a tab that its card does not show since the window loaded has no surface, and a read of it is refused with its name", async () => {
  const registrations = createSurfaceRegistrations();
  registrations.grid(grid(["hidden", "shown"], "shown"));
  registrations.surfaces([surface("shown", TERMINAL)]);
  await assert.rejects(registrations.when("hidden", READ),
    /^Error: tab hidden is not mounted: its card does not show it since the window loaded, so its screen cannot be read until it is shown$/u);
});

test("a read that waits is refused when its tab leaves the window", async () => {
  const registrations = createSurfaceRegistrations();
  registrations.grid(grid(["a"], "a"));
  registrations.surfaces([]);
  const waiting = registrations.when("a", READ);
  registrations.grid(grid([], null));
  await assert.rejects(waiting, /^Error: tab a is not in the window$/u);
});

test("the screen of a tab is followed from each registration of its view, and each start reads it once", async () => {
  const registrations = createSurfaceRegistrations();
  registrations.grid(grid(["a"], "a"));
  registrations.surfaces([surface("a", [])]);
  const log = [];
  const stop = followRegistered(registrations, "a", SCREEN, () => {
    log.push("watch and read");
    return () => log.push("end");
  });
  await turn();
  assert.deepEqual(log, []);
  registrations.surfaces([surface("a", TERMINAL)]);
  registrations.surfaces([surface("a", TERMINAL)]);
  assert.deepEqual(log, ["watch and read"]);
  // A reload of the page of the tab: its view leaves and registers again.
  registrations.surfaces([]);
  registrations.surfaces([surface("a", TERMINAL)]);
  assert.deepEqual(log, ["watch and read", "end", "watch and read"]);
  stop();
  assert.deepEqual(log, ["watch and read", "end", "watch and read", "end"]);
});

test("a surface that already registered its screen is followed at once", async () => {
  const registrations = createSurfaceRegistrations();
  registrations.grid(grid(["a"], "a"));
  registrations.surfaces([surface("a", TERMINAL)]);
  const log = [];
  followRegistered(registrations, "a", SCREEN, () => { log.push("watch and read"); return () => {}; });
  await turn();
  assert.deepEqual(log, ["watch and read"]);
});

test("a hidden tab whose surface is listed without the entries is refused as not mounted, not waited for", async () => {
  const registrations = createSurfaceRegistrations();
  registrations.grid(grid(["hidden", "shown"], "shown"));
  registrations.surfaces([surface("hidden", ["status core.surface.input"]), surface("shown", TERMINAL)]);
  await assert.rejects(registrations.when("hidden", READ), /^Error: tab hidden is not mounted/u);
});
