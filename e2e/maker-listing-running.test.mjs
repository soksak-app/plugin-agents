// The window check of the maker group listing in a window whose sidebars hold only the running agents section (A72): the listing runs in
// each page that a window starts, so the running agents section publishes the maker group of the fixture without the definitions section.
// The check runs against the disposable configuration directory that make check-app fills through sok before the application starts.
// Every wait ends on a status, and no timer judges the check.
import test from "node:test";

import { APPS } from "@soksak/window-check/app.mjs";
import { LIMIT, openProject, sectionSurface } from "./project-window.mjs";

const SECTION = "agents.running";
const STATUS = "agents.groups";
// The group id of the maker fixture (e2e/fixtures/maker/maker.js) that make check-app installs.
const MAKER_GROUP = "fixture";

for (const app of Object.values(APPS)) {
  test(`${app.name}: the running agents section alone publishes the maker group of the fixture`, { timeout: LIMIT }, async (t) => {
    const { first, sidebar } = await openProject(t, app, [SECTION]);
    const surface = await sectionSurface(first, sidebar, SECTION);

    await first.until(STATUS, (value) => Array.isArray(value) && value.includes(MAKER_GROUP),
      `section ${SECTION} did not publish the maker group ${MAKER_GROUP} in ${STATUS}`, { surface });
  });
}
