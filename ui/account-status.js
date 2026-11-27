// The account status of the definition dialog (A43, docs/spec/definitions.md#account-status-in-the-definition-dialog): core.accounts
// lists the accounts of the plugin agents with the error of the last status run of each account. The error of the selected account is
// the text that the dialog shows; a missing login has no error.

/**
 * Returns the error of the account with the identifier, or null. The status is null before core publishes one, and an account that the
 * status does not list has no error. Throws with the text of the rule when the status belongs to another plugin.
 */
export function accountStatusError(status, id) {
  if (status === null) return null;
  if (status.plugin !== "agents") throw new Error(`core.accounts status is for plugin ${status.plugin}, not agents`);
  const account = status.accounts.find((entry) => entry.id === id);
  return account?.error ?? null;
}
