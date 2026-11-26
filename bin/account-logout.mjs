#!/usr/bin/env node
// The program account-logout (docs/spec/definitions.md#account-homes): runs claude auth logout or codex logout in the home of an account.
import { LOGOUT, accountArguments, runForeground, runProgram } from "./account.mjs";

await runProgram("account-logout", async () => {
  const { kind, home } = accountArguments(process.argv.slice(2));
  return runForeground(kind, home, LOGOUT[kind]);
});
