// The window check of the account status error in the definition dialog (A43, docs/spec/definitions.md#account-status-in-the-definition-dialog).
// A claude account whose status program cannot start shows its error in the definition dialog, which writes the error to the
// application log as `error: agents.definition-dialog: <text>`.
//
// Precondition: the application runs already, as every window check drives an application that is open (app.mjs), and it was started
// with a disposable HOME whose shell profile (.zshrc) sets a PATH without claude. core starts the status program with the login shell
// environment (docs/spec/sidecars.md#processes-of-a-surface), so the status program cannot find `claude` and its status fails. The
// check creates the account and removes it at its end.
import assert from "node:assert/strict";
import test from "node:test";

import { APPS, open } from "@soksak/window-check/app.mjs";
import { currentEventOffsets, untilEventLine } from "@soksak/window-check/event-log.mjs";
import * as start from "@soksak/window-check/start.mjs";

const PLUGIN = "agents";
const GROUP = "fixture";
const ACCOUNT_NAME = "a43-missing";
const WHERE = "agents.definition-dialog";
const LIMIT = 300000;

for (const app of Object.values(APPS)) {
  test(`${app.name}: the definition dialog writes the status error of a claude account whose status program cannot start`, { timeout: LIMIT }, async (t) => {
    const s = await open(t, app);
    await start.fresh(s, {});

    const { id } = await s.run("core.accounts.add", { plugin: PLUGIN, name: ACCOUNT_NAME, kind: "claude" });
    s.cleanup(() => s.run("core.accounts.remove", { plugin: PLUGIN, id }));
    const failed = await s.until("core.accounts", (status) => status?.plugin === PLUGIN
      && status.accounts.some((account) => account.id === id && typeof account.error === "string" && account.error !== ""),
    `the status of account ${id} reported no error`);
    const error = failed.accounts.find((account) => account.id === id).error;

    const offsets = currentEventOffsets(s.app.configDir);
    s.step("open the definition dialog of the group");
    await s.run("agents.definition.open", { group: GROUP });
    const line = await untilEventLine(s.app.configDir, offsets, (text) => text.includes(`error: ${WHERE}: ${error}`),
      { ...start.reading(s.app, []), ended: s.client.ended });
    assert.ok(line.includes(`error: ${WHERE}: `), "the dialog wrote no error line of agents.definition-dialog");
  });
}
