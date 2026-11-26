#!/usr/bin/env node
// The program account-status (docs/spec/definitions.md#account-homes): prints {login, until, usage} of the home of an account.
import { accountArguments, runProgram, statusOf } from "./account.mjs";

await runProgram("account-status", async () => {
  const { kind, home } = accountArguments(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(await statusOf(kind, home))}\n`);
  return 0;
});
