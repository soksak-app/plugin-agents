import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateManifest } from "@soksak/plugin-api";

// The manifest passes the validation of core: the data key of the plugin scope follows the key rule of core,
// which accepts lowercase words joined by "-" (for example account-folder) and refuses camel case (accountFolder).
test("plugin.json passes validateManifest of core with the data key account-folder", () => {
  const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
  assert.doesNotThrow(() => validateManifest(manifest));
});
