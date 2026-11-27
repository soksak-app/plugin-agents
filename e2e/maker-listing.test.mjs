// The window check of the maker group listing (A72, A77, docs/spec/makers.md#status): in the project window, the running agents section
// and the definitions section of the card sidebar publish the status agents.groups with the maker group of the fixture. A project is shown
// in one window (docs/spec/plugins.md#sections), so the check does not open a second window of the project. The check runs against the
// disposable configuration directory that make check-app fills through sok before the application starts.
// Every wait ends on a status, and no timer judges the check.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { APPS, open } from "@soksak/window-check/app.mjs";
import { cardSidebar, fresh } from "@soksak/window-check/start.mjs";

const PLUGIN = "agents";
const SECTIONS = ["agents.running", "agents.definitions"];
const STATUS = "agents.groups";
// The group id of the maker fixture (e2e/fixtures/maker/maker.js) that make check-app installs.
const MAKER_GROUP = "fixture";
const LIMIT = 300000;

/** The surface id of a section: `<space id>/<sidebar id>/<section id>`, found among the surfaces that core.surfaces lists. */
async function sectionSurface(s, sidebar, section) {
  const surfaces = await s.get("core.surfaces");
  const found = surfaces.map((item) => item.surface).filter((surface) => surface.endsWith(`/${sidebar}/${section}`));
  assert.equal(found.length, 1, `section ${section} of sidebar ${sidebar} has ${found.length} surfaces: ${JSON.stringify(found)}`);
  return found[0];
}

/** Waits until the section publishes agents.groups with the maker group of the fixture, and returns the value. */
function groupsOf(window, surface, section) {
  return window.until(STATUS, (value) => Array.isArray(value) && value.includes(MAKER_GROUP),
    `section ${section} did not publish the maker group ${MAKER_GROUP} in ${STATUS}`, { surface });
}

for (const app of Object.values(APPS)) {
  test(`${app.name}: the sections of agents publish the maker group of the fixture in the project window`, { timeout: LIMIT }, async (t) => {
    const s = await open(t, app);
    await fresh(s, {});

    const root = realpathSync(mkdtempSync(join(tmpdir(), "soksak-agents-listing-")));
    s.cleanup(() => rmSync(root, { recursive: true, force: true }));
    s.cleanupSteps(
      async () => {
        for (const window of await s.get("host.windows")) {
          if (window.window !== s.window) await s.on(window.window).close();
        }
        await s.windows(1, "the check left an extra window");
      },
      async () => {
        for (const project of await s.get("core.projects")) {
          if (project.root === root) await s.run("core.project.close", { id: project.id });
        }
        await s.run("core.projects.flush");
      },
    );

    // The first window shows the project; the sidebar of its focused card holds the two sections of agents.
    await s.run("core.settings.set", { patch: { projectOpening: "windows" }, scope: "common" });
    await s.run("core.project.open", { root, color: "#7db4ff" });
    const projectWindow = (await s.windows(2, "the project window did not open")).find((w) => w.window !== s.window).window;
    const first = s.on(projectWindow);
    const focused = (await first.get("core.grid")).cards.find((card) => card.focused);
    assert.ok(focused, "the project window has no focused card");
    await first.run("core.card.add-tab", { card: focused.id, plugin: PLUGIN });
    const [sidebar] = await cardSidebar(first, { plugin: PLUGIN, sections: SECTIONS });

    // Each section surface publishes its own value of agents.groups.
    for (const section of SECTIONS) {
      const surface = await sectionSurface(first, sidebar, section);
      await groupsOf(first, surface, section);
    }
  });
}
