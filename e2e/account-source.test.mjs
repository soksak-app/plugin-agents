// The window check of the source of a login in the settings account row (A42, docs/spec/definitions.md#account-homes,
// docs/spec/settings.md#plugin-page). A claude account whose login comes from an environment authentication shows the source that
// covers its login as the element core.settings-tab.account-source, drawn after the login badge core.settings-tab.account-state.
//
// Precondition: the application runs already, as every window check drives an application that is open (app.mjs), and it was started
// with a disposable HOME whose shell profile (.zshrc) exports ANTHROPIC_API_KEY as a placeholder that is no credential. core starts the
// status program with the login shell environment (docs/spec/sidecars.md#processes-of-a-surface), and `claude auth status --json` then
// reports authMethod `api_key` with apiKeySource `ANTHROPIC_API_KEY` and makes no network use. The configuration holds no other account
// of the agents plugin. The check creates its account and removes it at its end.
import assert from "node:assert/strict";
import test from "node:test";

import { APPS, open } from "@soksak/window-check/app.mjs";
import * as start from "@soksak/window-check/start.mjs";

const PLUGIN = "agents";
const ACCOUNT_NAME = "a42-api-key";
// The apiKeySource that claude reports for the environment variable of the precondition.
const SOURCE = "ANTHROPIC_API_KEY";
const LIMIT = 300000;

for (const app of Object.values(APPS)) {
  test(`${app.name}: the account row shows the source of an api key login after its login badge`, { timeout: LIMIT }, async (t) => {
    const s = await open(t, app);
    await start.fresh(s, {});

    const { id } = await s.run("core.accounts.add", { plugin: PLUGIN, name: ACCOUNT_NAME, kind: "claude" });
    s.cleanup(() => s.run("core.accounts.remove", { plugin: PLUGIN, id }));
    const status = await s.until("core.accounts", (value) => value?.plugin === PLUGIN
      && value.accounts.some((account) => account.id === id && account.login === true && account.source === SOURCE),
    `account ${id} did not report the login of ${SOURCE}`);
    assert.equal(status.accounts.length, 1, "the check needs a configuration whose only account of agents is the check's account");

    s.step("show the settings page of the plugin agents");
    await s.run("core.settings.open", {});
    await s.run("core.settings-tab.nav", { page: "installed" });
    await s.run("core.settings-tab.plugin", { plugin: PLUGIN });

    const badge = await s.rect("core.settings-tab.account-state", 0);
    const source = await s.rect("core.settings-tab.account-source", 0);
    assert.ok(source.width > 0 && source.height > 0, "the source caption of the account row is not drawn");
    assert.ok(source.y >= badge.y + badge.height, `the source caption (y ${source.y}) is not below the login badge (bottom ${badge.y + badge.height})`);
  });
}
