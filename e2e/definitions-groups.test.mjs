// The window check of the agent definitions section (A4): the section lists the groups of the project, a group that the command
// agents.group.create adds appears in the status agents.groups of the section, and a second group with the same name is refused.
import assert from "node:assert/strict";
import test from "node:test";

import { APPS } from "@soksak/window-check/app.mjs";
import { LIMIT, openProject, sectionSurface } from "./project-window.mjs";

const SECTION = "agents.definitions";
const STATUS = "agents.groups";
const NAME = "Check group";

for (const app of Object.values(APPS)) {
  test(`${app.name}: the definitions section lists a group that the command adds and refuses its duplicate`, { timeout: LIMIT }, async (t) => {
    const { first, sidebar } = await openProject(t, app, [SECTION]);
    const surface = await sectionSurface(first, sidebar, SECTION);

    const { id } = await first.run("agents.group.create", { name: NAME });
    // The section publishes the identifier of the group after it reads the stored groups again.
    await first.until(STATUS, (value) => Array.isArray(value) && value.includes(id),
      `section ${SECTION} did not publish the group ${id} in ${STATUS}`, { surface });
    // The group row is the first row of the section.
    assert.ok(await first.rect("agents.definitions.row", 0, surface), `section ${SECTION} draws no row for the group ${id}`);

    // A name that a group of the project already has is refused, and no second group is stored.
    await assert.rejects(first.run("agents.group.create", { name: NAME }));
  });
}
