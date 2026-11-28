// The project window that the window checks of agents share (A3, A4, A6, A17). The check opens one project in its own window, adds an agents
// tab to the focused card, and returns the sidebar with the sections that the check names. Each check removes the windows and the project
// it opened. The checks run against the disposable configuration directory that make check-app fills through sok before the application
// starts. Every wait ends on a status, and no timer judges a check.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { open } from "@soksak/window-check/app.mjs";
import { cardSidebar, fresh } from "@soksak/window-check/start.mjs";

export const PLUGIN = "agents";
export const LIMIT = 300000;

/** The surface id of a section: `<space id>/<sidebar id>/<section id>`, found among the surfaces that core.surfaces lists. */
export async function sectionSurface(s, sidebar, section) {
  const surfaces = await s.get("core.surfaces");
  const found = surfaces.map((item) => item.surface).filter((surface) => surface.endsWith(`/${sidebar}/${section}`));
  assert.equal(found.length, 1, `section ${section} of sidebar ${sidebar} has ${found.length} surfaces: ${JSON.stringify(found)}`);
  return found[0];
}

/**
 * Opens a project in a second window and returns the check handles: the session of the application, the window of the project, the root
 * folder of the project, the focused card and the sidebar that holds the named sections of agents.
 */
export async function openProject(t, app, sections) {
  const s = await open(t, app);
  await fresh(s, {});

  const root = realpathSync(mkdtempSync(join(tmpdir(), "soksak-agents-check-")));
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

  await s.run("core.settings.set", { patch: { projectOpening: "windows" }, scope: "common" });
  await s.run("core.project.open", { root, color: "#7db4ff" });
  const projectWindow = (await s.windows(2, "the project window did not open")).find((w) => w.window !== s.window).window;
  const first = s.on(projectWindow);
  const focused = (await first.get("core.grid")).cards.find((card) => card.focused);
  assert.ok(focused, "the project window has no focused card");
  await first.run("core.card.add-tab", { card: focused.id, plugin: PLUGIN });
  const [sidebar] = await cardSidebar(first, { plugin: PLUGIN, sections });
  return { s, first, root, focused, sidebar };
}
