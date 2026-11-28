// The window check of the owned agent sessions (A6, docs/spec/definitions.md#soul-sessions): the leader of the maker group of the fixture
// starts a session that no tab holds, the status agents.session.status reports it running, and the command agents.session.show attaches
// a terminal tab of the card to it. Precondition: make check-app installs the maker fixture, so the group `fixture` is stored.
import assert from "node:assert/strict";
import test from "node:test";

import { APPS } from "@soksak/window-check/app.mjs";
import { LIMIT, openProject, sectionSurface } from "./project-window.mjs";

const SECTION = "agents.running";
const STATUS = "agents.session.status";
const MAKER_GROUP = "fixture";

for (const app of Object.values(APPS)) {
  test(`${app.name}: an owned session of the maker group starts unshown and a command attaches it to a tab`, { timeout: LIMIT }, async (t) => {
    const { first, root, sidebar } = await openProject(t, app, [SECTION]);
    const surface = await sectionSurface(first, sidebar, SECTION);

    // The session of the leader of the group, which no tab holds after the start.
    const { session } = await first.run("agents.session.start", { group: MAKER_GROUP, project: root });
    await first.until(STATUS, (value) => Array.isArray(value) && value.some((item) => item.session === session && item.state === "running"),
      `section ${SECTION} did not report the session ${session} as running in ${STATUS}`, { surface });

    // The command attaches a tab of the card to the session, and the layout then holds that session.
    await first.run("agents.session.show", { session });
    await first.until("core.grid", (grid) => JSON.stringify(grid).includes(session),
      `the layout does not hold a tab attached to the session ${session}`);
  });
}
