#!/usr/bin/env node
// The program account-login (docs/spec/definitions.md#account-homes): runs claude auth login or codex login in the home of an account,
// which opens the sign-in page in the default browser of the system, and writes the shared settings of a claude home after the login.
import { LOGIN, accountArguments, runForeground, runProgram } from "./account.mjs";
import { writeSharedSettings } from "./home-settings.mjs";

await runProgram("account-login", async () => {
  const { kind, home } = accountArguments(process.argv.slice(2));
  await runForeground(kind, home, LOGIN[kind]);
  if (kind === "claude") writeSharedSettings(home, process.env.HOME);
  return 0;
});
