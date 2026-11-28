// The window check of the maker group listing in the definitions section (A17, docs/spec/makers.md): the connected maker group of the fixture
// appears in the definitions section with its definition and role. The group row is the first row and the role row of its agent is the second.
// Precondition: make check-app installs the maker fixture, whose group `fixture` holds one Claude agent, `Fixture Expert`.
import test from "node:test";

import { APPS } from "@soksak/window-check/app.mjs";
import { LIMIT, openProject, sectionSurface } from "./project-window.mjs";

const SECTION = "agents.definitions";
const STATUS = "agents.groups";
const MAKER_GROUP = "fixture";

for (const app of Object.values(APPS)) {
  test(`${app.name}: the definitions section lists the maker group of the fixture with its definition and role`, { timeout: LIMIT }, async (t) => {
    const { first, sidebar } = await openProject(t, app, [SECTION]);
    const surface = await sectionSurface(first, sidebar, SECTION);

    await first.until(STATUS, (value) => Array.isArray(value) && value.includes(MAKER_GROUP),
      `section ${SECTION} did not list the maker group ${MAKER_GROUP} in ${STATUS}`, { surface });
    // The rows follow the order of the listing: the group, then its definition.
    await first.rect("agents.definitions.row", 0, surface);
    await first.rect("agents.definitions.row", 1, surface);
  });
}
