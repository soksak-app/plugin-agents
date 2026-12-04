// Checks the past sessions (docs/spec/sessions.md#past-sessions): the program session history lists the session files of a home newest
// first, a page at a time, reading only the head and the tail of each file, and the section merges the homes and resumes a past session.
// The sessions of test/mock/timelines/claude.jsonl, replayed in order, are the past sessions of the mock home.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { historyGroup, pastSessions, resumeParams } from "../ui/sessions/history.js";
import { parseTimeline } from "./mock/replay.mjs";
import { createMockWindow } from "./mock/window.mjs";

const PROGRAM = fileURLToPath(new URL("../bin/session.mjs", import.meta.url));
const history = (home, before = 0) => execFileSync(process.execPath, [PROGRAM, "history", home, String(before)], { encoding: "utf8" }).trim().split("\n").map((line) => JSON.parse(line));
const TIMELINE = parseTimeline(readFileSync(new URL("./mock/timelines/claude.jsonl", import.meta.url), "utf8"));

test("the past sessions of the replayed recording carry the titles, the folder and the first prompt that the tracker read", async () => {
  const window = createMockWindow(TIMELINE, { app: "claude-code" });
  try {
    const titles = new Map();
    let text;
    while ((text = await window.toPrompt()) !== null) {
      await window.submit(text);
      const row = window.row();
      if (row?.session) titles.set(row.session, row.title);
    }
    await window.rest();
    const out = history(window.replay.home);
    const tail = out.pop();
    assert.equal(tail.next, null);
    assert.equal(tail.total, out.length);
    const listed = new Map(out.map((entry) => [entry.session, entry]));
    for (const [session, title] of titles) {
      assert.ok(listed.has(session), `session ${session} is listed`);
      assert.equal(listed.get(session).title, title, `the title of ${session}`);
      assert.equal(listed.get(session).cwd, window.replay.project);
      assert.equal(listed.get(session).kind, "claude");
      assert.equal(listed.get(session).home, window.replay.home);
    }
    const times = out.map((entry) => entry.last);
    assert.deepEqual(times, [...times].sort().reverse(), "newest first");
  } finally {
    window.close();
  }
});

test("history pages a home of many sessions by the time before, and reads a title at the tail of a large file", (t) => {
  const home = mkdtempSync(join(tmpdir(), "agents-history-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const folder = join(home, "projects", "-work-app");
  mkdirSync(folder, { recursive: true });
  const base = Date.now() / 1000 - 100000;
  for (let index = 0; index < 1200; index += 1) {
    const file = join(folder, `s${index}.jsonl`);
    writeFileSync(file, `${JSON.stringify({ type: "user", cwd: "/work/app", message: { content: `prompt ${index}\nmore` } })}\n`);
    utimesSync(file, base + index, base + index);
  }
  const big = join(folder, "big.jsonl");
  const filler = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "x".repeat(1000) }] } });
  writeFileSync(big, `${JSON.stringify({ type: "user", isMeta: true, message: { content: "<note>" } })}\n${JSON.stringify({ type: "user", cwd: "/work/big", message: { content: "first" } })}\n${`${filler}\n`.repeat(500)}${JSON.stringify({ type: "custom-title", customTitle: "named" })}\n`);
  writeFileSync(join(folder, "empty.jsonl"), "");
  const first = history(home);
  const tail = first.pop();
  assert.equal(first.length, 50);
  assert.equal(tail.total, 1201, "an empty file is no past session");
  assert.deepEqual({ session: first[0].session, title: first[0].title, prompt: first[0].prompt, cwd: first[0].cwd }, { session: "big", title: "named", prompt: "first", cwd: "/work/big" });
  assert.equal(first[1].title, "prompt 1199");
  assert.ok(Number.isInteger(tail.next));
  const second = history(home, tail.next);
  assert.equal(second[0].session, "s1150");
  assert.equal(second.at(-1).total, 1151);
});

test("pastSessions merges the homes newest first, leaves out the followed sessions, and names the next page", async () => {
  const pages = {
    "/p/.claude": [{ session: "a", last: "2026-12-04T10:00:00.000Z" }, { session: "b", last: "2026-12-04T08:00:00.000Z" }, { next: null, total: 2 }],
    "/data/accounts/w": [{ session: "c", last: "2026-12-04T09:00:00.000Z" }, { next: 1, total: 60 }],
  };
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    return pages[args[1]].map((line) => JSON.stringify(line)).join("\n");
  };
  const result = await pastSessions(run, Object.keys(pages), { limit: 2, exclude: ["a"] });
  assert.deepEqual(result.sessions.map((entry) => entry.session), ["c", "b"]);
  assert.equal(result.next, Date.parse("2026-12-04T08:00:00.000Z") + 1);
  assert.deepEqual(calls, [["history", "/p/.claude", "0"], ["history", "/data/accounts/w", "0"]]);
  await assert.rejects(pastSessions(run, [], { kind: "other" }), /the past sessions of kind other are not listed/);
  await assert.rejects(pastSessions(run, [], { limit: 0 }), /limit must be an integer from 1 to 50/);
});

test("the group 지난 세션 holds a row for each past session, whose press resumes it in its folder and home", () => {
  const past = { kind: "claude", home: "/p/.claude", session: "s1", cwd: "/work/app", title: "fix", last: "2026-12-04T10:00:00.000Z" };
  assert.deepEqual(historyGroup([]), []);
  const [group] = historyGroup([past, { ...past, session: "s2", title: null }]);
  assert.equal(group.name, "지난 세션");
  assert.deepEqual(group.children.map((node) => [node.kind, node.name]), [["past", "fix"], ["past", "s2"]]);
  assert.deepEqual(resumeParams(past), { kind: "claude", session: "s1", cwd: "/work/app", home: "/p/.claude" });
  assert.equal(resumeParams({ ...past, cwd: null }), null);
});

test("the past threads of the replayed codex recording leave out the subagent and carry the thread names of the index", () => {
  const timeline = parseTimeline(readFileSync(new URL("./mock/timelines/codex.jsonl", import.meta.url), "utf8"));
  const window = createMockWindow(timeline, { app: "codex" });
  try {
    window.replay.rest();
    const out = execFileSync(process.execPath, [PROGRAM, "codex-history", window.replay.home, "0"], { encoding: "utf8" }).trim().split("\n").map((line) => JSON.parse(line));
    const tail = out.pop();
    assert.equal(tail.next, null);
    const metas = timeline.filter((entry) => entry.op === "append" && /rollout-.*\.jsonl$/u.test(entry.path ?? ""))
      .flatMap((entry) => entry.text.split("\n")).filter((line) => line.includes('"session_meta"')).map((line) => JSON.parse(line).payload);
    const threads = metas.filter((meta) => meta.thread_source !== "subagent").map((meta) => meta.id);
    assert.ok(metas.some((meta) => meta.thread_source === "subagent"), "the recording has a subagent thread");
    assert.deepEqual(new Set(out.map((entry) => entry.session)), new Set(threads));
    assert.equal(tail.total, metas.length);
    const names = new Map(timeline.filter((entry) => /session_index\.jsonl$/u.test(entry.path ?? "") && typeof entry.text === "string")
      .flatMap((entry) => entry.text.split("\n")).filter(Boolean).map((line) => JSON.parse(line)).map((record) => [record.id, record.thread_name]));
    for (const entry of out) {
      assert.equal(entry.kind, "codex");
      assert.equal(entry.cwd, window.replay.project);
      assert.equal(entry.home, window.replay.home);
      if (names.has(entry.session)) assert.equal(entry.title, names.get(entry.session));
      assert.deepEqual(resumeParams(entry), { kind: "codex", session: entry.session, cwd: window.replay.project, home: window.replay.home });
    }
  } finally {
    window.close();
  }
});
