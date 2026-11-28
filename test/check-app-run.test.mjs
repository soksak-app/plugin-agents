// The window checks of e2e run one file at a time, and each file gets its own disposable HOME folder (A42, A43, and the checks that
// refuse the HOME of the user). The test judges the planning of the folders, not an application.
import assert from "node:assert/strict";
import { userInfo } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkFiles, checkHomes, HOME_PROFILES } from "../scripts/check-app-run.mjs";

const E2E = fileURLToPath(new URL("../e2e/", import.meta.url));
const WORK = "/work/check";

test("each window check file gets a HOME folder of its own, under the work folder", () => {
  const files = checkFiles(E2E);
  assert.ok(files.length >= 2, "the planning sees the check files of e2e");
  const homes = checkHomes(WORK, files);
  assert.equal(new Set(homes.values()).size, files.length, "no two checks share a HOME folder");
  for (const home of homes.values()) {
    assert.equal(home.startsWith(join(WORK, "home") + "/"), true, `${home} lies under the work folder`);
    assert.notEqual(home, userInfo().homedir, "no check gets the home folder of the user");
  }
});

test("the checks with a shell profile precondition name existing check files", () => {
  const files = new Set(checkFiles(E2E));
  for (const file of Object.keys(HOME_PROFILES)) assert.ok(files.has(file), `${file} is a check file of e2e`);
  assert.match(HOME_PROFILES["account-source.test.mjs"], /ANTHROPIC_API_KEY/, "A42 exports the placeholder key");
  assert.doesNotMatch(HOME_PROFILES["account-status-error.test.mjs"], /claude/, "A43 has a PATH without claude");
});
