// Checks the events of the records of a Claude Code session file and the state that the session model folds from them, with records
// written for these tests in the form of the session files.
import assert from "node:assert/strict";
import test from "node:test";
import { createReader, toolKind } from "../ui/sessions/claude/records.js";
import { apply, emptyState, rowState, subtitleOf, taskSummary, titleFallbackOf, titleOf } from "../ui/sessions/model.js";

const T = (n) => `2026-12-01T10:00:${String(n).padStart(2, "0")}.000Z`;
const base = (n, extra) => ({ uuid: `u${n}`, timestamp: T(n), cwd: "/work/app", gitBranch: "main", sessionId: "s1", isSidechain: false, ...extra });
const assistant = (n, content, extra = {}) => base(n, { type: "assistant", message: { model: "model-a", role: "assistant", content, usage: { input_tokens: 10, cache_creation_input_tokens: 200, cache_read_input_tokens: 3000, output_tokens: 5 } }, ...extra });
const result = (n, id, content, value, extra = {}) => base(n, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...extra }] }, toolUseResult: value });

const RECORDS = [
  { type: "permission-mode", permissionMode: "plan", sessionId: "s1" },
  base(1, { type: "attachment", attachment: { type: "environment", snapshot: { workingDirectory: "/work/app", isGitRepo: true, isWorktree: false, additionalWorkingDirectories: ["/work/lib"] } } }),
  base(2, { type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: ["mcp__files__read", "mcp__files__write", "Bash"], pendingMcpServers: ["mail"], failedMcpServers: ["chat"] } }),
  base(3, { type: "user", message: { role: "user", content: "Fix the parser\nand its tests" } }),
  assistant(4, [{ type: "thinking", thinking: "plan" }], { thinkingDurationMs: 2000 }),
  assistant(5, [{ type: "text", text: "Reading it." }, { type: "tool_use", id: "t1", name: "Read", input: { file_path: "/work/app/a.js" } }]),
  result(6, "t1", "1\tcode", { type: "text", file: { filePath: "/work/app/a.js", content: "code", numLines: 1, startLine: 1, totalLines: 1 } }),
  assistant(7, [{ type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/work/app/a.js" } }]),
  result(8, "t2", "ok", { filePath: "/work/app/a.js", structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-a", "+b"] }] }),
  assistant(9, [{ type: "tool_use", id: "t3", name: "Bash", input: { command: "npm test", run_in_background: true } }]),
  result(10, "t3", "started", { stdout: "", stderr: "", interrupted: false, backgroundTaskId: "b1" }),
  assistant(11, [{ type: "tool_use", id: "t4", name: "Bash", input: { command: "rm -rf /" } }]),
  result(12, "t4", "The user doesn't want to proceed with this tool use.", null, { is_error: true }),
  assistant(13, [{ type: "tool_use", id: "t5", name: "Agent", input: { description: "Survey", prompt: "p", run_in_background: true } }]),
  result(14, "t5", "launched", { isAsync: true, status: "async_launched", agentId: "a1", description: "Survey", resolvedModel: "model-b", outputFile: "/tmp/a1.output" }),
  { type: "queue-operation", operation: "enqueue", content: "and the docs", timestamp: T(15), sessionId: "s1" },
  base(16, { type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: "<task-notification>\n<task-id>b1</task-id>\n<status>failed</status>\n<summary>Tests failed</summary>\n</task-notification>" } }),
  { type: "pr-link", prNumber: 7, prUrl: "https://example.test/o/r/pull/7", prRepository: "o/r", timestamp: T(17), sessionId: "s1" },
  assistant(18, [{ type: "text", text: "Done: parser fixed.\nMore." }]),
  base(19, { type: "system", subtype: "turn_duration", durationMs: 19000, messageCount: 12 }),
  { type: "ai-title", aiTitle: "Parser fix", sessionId: "s1" },
  { type: "queue-operation", operation: "dequeue", timestamp: T(20), sessionId: "s1" },
  base(21, { type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto", preTokens: 150000, postTokens: 20000 } }),
  base(22, { type: "user", message: { role: "user", content: "<command-name>/model</command-name>\n<command-args>opus</command-args>" } }),
  base(23, { type: "user", isMeta: true, message: { role: "user", content: "hidden" } }),
  { type: "brand-new-record", sessionId: "s1" },
];

function fold(records) {
  const read = createReader();
  const state = emptyState("claude", "s1");
  for (const record of records) for (const event of read(record)) apply(state, event);
  return state;
}

test("toolKind names the kind of each tool, and every tool of an MCP server is mcp", () => {
  assert.equal(toolKind("Bash"), "bash");
  assert.equal(toolKind("MultiEdit"), "edit");
  assert.equal(toolKind("mcp__files__read"), "mcp");
  assert.equal(toolKind("Agent"), "agent");
  assert.equal(toolKind("SomethingNew"), "other");
});

test("the reader folds a session into its title, place, mode, environment, model and connectors", () => {
  const state = fold(RECORDS);
  assert.equal(titleOf(state), "Parser fix");
  assert.equal(state.cwd, "/work/app");
  assert.equal(state.branch, "main");
  assert.equal(state.permissionMode, "plan");
  assert.deepEqual(state.environment, { cwd: "/work/app", isGitRepo: true, isWorktree: false, directories: ["/work/lib"] });
  assert.equal(state.model, "model-a");
  assert.deepEqual(state.connectors, { pending: ["mail"], failed: ["chat"], connected: ["files"] });
  assert.deepEqual(state.context, { tokens: 3210 });
});

test("the reader gives each tool call its kind, state and result, and records the files that the session wrote", () => {
  const { tools, files } = fold(RECORDS);
  assert.deepEqual([tools.t1.kind, tools.t1.state, tools.t1.result.path, tools.t1.result.lines], ["read", "done", "/work/app/a.js", 1]);
  assert.equal(tools.t2.state, "done");
  assert.equal(tools.t2.result.patch.length, 1);
  assert.equal(tools.t3.result.background, "b1");
  assert.equal(tools.t4.state, "denied");
  assert.equal(tools.t5.result.background, true);
  assert.deepEqual(files, { "/work/app/a.js": { path: "/work/app/a.js", op: "update", time: T(8), count: 1 } });
});

test("background tasks start from their calls and end with the notification", () => {
  const state = fold(RECORDS);
  assert.equal(state.tasks.b1.state, "failed");
  assert.equal(state.tasks.b1.kind, "bash");
  assert.equal(state.tasks.a1.state, "running");
  assert.equal(state.tasks.a1.description, "Survey");
  const summary = taskSummary(state);
  assert.deepEqual([summary.running.map((task) => task.id), summary.finished, summary.failed], [["a1"], 1, 1]);
});

test("turns, the queue, the pull request, compaction and commands become items of the session", () => {
  const state = fold(RECORDS);
  assert.equal(state.turns, 1);
  assert.deepEqual(state.queue, []);
  assert.deepEqual(state.prs["https://example.test/o/r/pull/7"], { url: "https://example.test/o/r/pull/7", number: 7, repository: "o/r", time: T(17) });
  assert.equal(state.compactions, 1);
  const kinds = state.items.map((item) => item.kind);
  assert.deepEqual(kinds, ["user", "thinking", "text", "tool", "tool", "tool", "tool", "tool", "system", "text", "turn", "system", "user"]);
  assert.equal(state.items[1].durationMs, 2000);
  assert.equal(state.items.at(-1).command, "/model");
  assert.equal(state.lastAnswer, "Done: parser fixed.\nMore.");
  assert.deepEqual(state.unknown, { "brand-new-record": 1 });
});

test("the row of a session takes its state from the program state of the tab and its second line from the model", () => {
  const state = fold(RECORDS);
  const verb = (tool) => `running ${tool.name}`;
  assert.equal(rowState({ state: "blocked" }, false), "waiting");
  assert.equal(rowState({ state: "working" }, true), "working");
  assert.equal(rowState({ state: "idle" }, true), "unread");
  assert.equal(rowState(null, false), "idle");
  assert.equal(subtitleOf(state, { state: "blocked", message: "Allow Bash?" }, verb), "Allow Bash?");
  const working = fold([...RECORDS, assistant(30, [{ type: "tool_use", id: "t9", name: "Grep", input: { pattern: "x" } }])]);
  assert.equal(subtitleOf(working, { state: "working" }, verb), "running Grep");
  assert.equal(subtitleOf(state, { state: "idle" }, verb), "Done: parser fixed.");
});

test("the title falls back from the title of the person to the first prompt, and a folder or a live name is no title", () => {
  const read = createReader();
  const state = emptyState("claude", "s2");
  for (const event of read(base(1, { type: "user", message: { role: "user", content: "Make a plan\nnow" } }))) apply(state, event);
  assert.equal(titleOf(state), "Make a plan");
  for (const event of read({ type: "custom-title", customTitle: "Mine" })) apply(state, event);
  assert.equal(titleOf(state), "Mine");
  const empty = emptyState("claude", "s3");
  empty.cwd = "/work/app";
  assert.equal(titleOf(empty), null);
  assert.deepEqual(titleFallbackOf(empty), { text: "app", source: "folder" });
  // claude names its live session in its pid file, such as gui-a6y5p4-29, which is no title either.
  assert.deepEqual(titleFallbackOf(empty, { name: "gui-a6y5p4-29" }), { text: "gui-a6y5p4-29", source: "session-name" });
  assert.equal(titleFallbackOf(emptyState("claude", "s4")), null);
});

test("apply refuses an event that is not an event of the model", () => {
  assert.throws(() => apply(emptyState("claude", "s"), { type: "nope" }), /session event nope is not an event of the session model/);
});

// Claude Code 2.1.337 writes the text that the person typed into the field that Tab opens on `1. Yes` of a permission question as a text
// block of the record of the result, after the result block, as it wrote `then list the files` in a session answered through
// agents.session.respond.
test("the text of the field of an approved call is a line of the person after the result", () => {
  const read = createReader();
  read(assistant(1, [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "touch probe-file.txt" } }]));
  const events = read(base(2, { type: "user", message: { role: "user", content: [
    { type: "tool_result", tool_use_id: "t1", content: "(Bash completed with no output)", is_error: false },
    { type: "text", text: "then list the files" },
  ] }, toolUseResult: { stdout: "", stderr: "", interrupted: false } }));
  assert.deepEqual(events.map((event) => [event.type, event.text ?? event.state]), [["tool.result", "done"], ["user", "then list the files"]]);
});
