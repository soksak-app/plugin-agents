// Checks the account status of the definition dialog (A43, docs/spec/definitions.md#account-status-in-the-definition-dialog): the error of the
// selected account is the text that the dialog shows, a missing login is no error, and a status of another plugin is refused.
import assert from "node:assert/strict";
import test from "node:test";
import { accountStatusError } from "../ui/account-status.js";

const status = (accounts, plugin = "agents") => ({ plugin, accounts });
const entry = (id, login, error) => ({ id, name: id, kind: "claude", login, until: null, usage: [], running: false, error });

test("the dialog shows the error of the selected account, the text of its last status run that failed", () => {
  const value = status([entry("account-1", null, "account-status exited with 1: token refused"), entry("account-2", true, null)]);
  assert.equal(accountStatusError(value, "account-1"), "account-status exited with 1: token refused");
});

test("a missing login is no error, so the dialog shows nothing for it", () => {
  assert.equal(accountStatusError(status([entry("account-1", false, null)]), "account-1"), null);
});

test("an account that the status does not list shows nothing, and no status yet shows nothing", () => {
  assert.equal(accountStatusError(status([entry("account-1", true, null)]), "account-9"), null);
  assert.equal(accountStatusError(null, "account-1"), null);
});

test("a status of another plugin is refused with the text of the rule", () => {
  assert.throws(() => accountStatusError(status([], "other"), "account-1"), /core.accounts status is for plugin other, not agents/);
});
