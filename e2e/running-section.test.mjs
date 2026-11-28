// The window check of the running agents section (A3): a tab of the terminal plugin that runs a program appears as a
// row of the section, named by its role. The check starts a shell that waits, so the tab stays open until the project closes.
import assert from "node:assert/strict";
import test from "node:test";

import { APPS } from "@soksak/window-check/app.mjs";
import { LIMIT, openProject, sectionSurface } from "./project-window.mjs";

const SECTION = "agents.running";
const ROLE = "check-running-agent";

for (const app of Object.values(APPS)) {
  test(`${app.name}: the running agents section lists a tab of a program by its role`, { timeout: LIMIT }, async (t) => {
    const { first, focused, root, sidebar } = await openProject(t, app, [SECTION]);
    const surface = await sectionSurface(first, sidebar, SECTION);

    // The tab that runs the program: the terminal plugin opens it with the program, its arguments and the role.
    await first.run("core.layout.open", {
      card: focused.id,
      plugin: "terminal",
      params: { program: "/bin/sh", args: ["-c", "sleep 600"], role: ROLE, directory: root },
    });

    // The tab is in the layout before the section draws its row, so the wait ends on the layout status.
    await first.until("core.grid", (grid) => JSON.stringify(grid).includes(ROLE),
      `the layout does not hold the tab of role ${ROLE}`);

    // The section draws one row of the tab as an element of the section.
    const row = await first.rect("agents.running.row", 0, surface);
    assert.ok(row, `section ${SECTION} draws no agents.running.row for the tab of role ${ROLE}`);
  });
}
