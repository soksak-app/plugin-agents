// A person starts the release (gh workflow run release.yml --ref main), and a push to main runs only ci.yml; the release runs
// ci.yml as its checks and the release gate of the kit (core docs/spec/plugins.md).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");

test("a person starts the release, and a push to main runs only the checks", { timeout: 1000 }, () => {
  const release = read("release.yml");
  assert.match(release, /^on:\n {2}workflow_dispatch:\n(?! )/m, "release.yml must start only on workflow_dispatch");
  assert.doesNotMatch(release, /^ {2}push:/m, "release.yml must not start on a push");
  assert.match(release, /^\s*uses: \.\/\.github\/workflows\/ci\.yml$/m, "release.yml must run ci.yml as its checks");
  assert.match(release, /sok-check release package\.json docs\/features\.md/, "release.yml must run the release gate");
  const ci = read("ci.yml");
  assert.match(ci, /^on:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_call:\n {2}pull_request:\n/m, "ci.yml must run on a push to main, a pull request and release.yml");
  assert.match(ci, /github\.event_name == 'push' && github\.event\.before/, "the pushed range step must run only on a push or a pull request");
});
