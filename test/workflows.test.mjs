// A person starts the release (gh workflow run release.yml --ref main); the release runs ci.yml as its checks and the release
// gate of the kit (core docs/spec/plugins.md). ci.yml runs only when the release calls it or a person starts it, and checks the
// commits since the previous release tag; a push or a pull request starts nothing (core docs/spec/installation.md#release-checks).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");

test("a person starts the release, and the release runs the checks", { timeout: 1000 }, () => {
  const release = read("release.yml");
  assert.match(release, /^on:\n {2}workflow_dispatch:\n(?! )/m, "release.yml must start only on workflow_dispatch");
  assert.doesNotMatch(release, /^ {2}push:/m, "release.yml must not start on a push");
  assert.match(release, /^\s*uses: \.\/\.github\/workflows\/ci\.yml$/m, "release.yml must run ci.yml as its checks");
  assert.match(release, /sok-check release package\.json docs\/features\.md/, "release.yml must run the release gate");
});

test("ci.yml runs only when the release calls it or a person starts it, on the commits since the previous release tag (A184)", { timeout: 1000 }, () => {
  const ci = read("ci.yml");
  assert.match(ci, /^on:\n {2}workflow_call:\n {2}workflow_dispatch:\n(?! )/m, "ci.yml must start only when release.yml calls it or a person starts it");
  assert.doesNotMatch(ci, /github\.event/, "no step of ci.yml may depend on the event that started it");
  assert.match(ci, /^ +run: make check-range RANGE="\$\(git describe --tags --abbrev=0\)\.\.HEAD"$/m, "ci.yml must check the commits since the previous release tag");
});

test("no git hook runs at a push (A184)", { timeout: 1000 }, () => {
  assert.equal(existsSync(new URL("../.githooks/pre-push", import.meta.url)), false, "a pre-push hook runs checks at a push");
});
