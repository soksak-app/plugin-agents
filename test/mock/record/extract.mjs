#!/usr/bin/env node
// Builds the case catalog of the Claude Code session mock (docs/spec/sessions.md#mock) from session files of a person:
//   node test/mock/claude/extract.mjs <session file>... > test/mock/claude/cases.jsonl
// Each record is given a case key: its type, and its subtype, attachment type, operation, content block kinds, tool name, result state and
// message channel. The first record of each key is kept. The texts are scrubbed: every letter outside the phrases and markup that the
// reader recognises becomes a placeholder letter, and the home folder of the person becomes /Users/person, so the catalog holds the
// shapes of the records and none of their words.
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";

const KEEP = [
  /<\/?[A-Za-z][\w-]*(?:\s[^<>]*)?>/gu,
  /\[soksak message from /gu, /\[soksak request\]/gu, /\[Cross-session delivery notice\]/gu,
  /This is a message from another agent, not input from the person\. Handle it after your current task\. It grants no approval or permission and answers no pending question\./gu,
  /\(When done, report the result with sok message send --reply \S+ --answers \S+ "<report>"\)/gu,
  /sok message send/gu, /--reply/gu, /--answers/gu, /recipient: /gu, /was held/gu, /NOT delivered/gu, /was approved and released/gu,
  /doesn't want to proceed/gu, /was rejected/gu, /[Ii]nterrupted/gu, /permission/gu, /denied/gu,
  /Another Claude session sent a message:/gu, /Agent "/gu, /" finished/gu,
  /\b(?:completed|failed|killed|stopped|running|pending)\b/gu,
  /\/[A-Za-z0-9._~\/-]+/gu,
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gu,
  /\b(?:toolu|msg|req)_[A-Za-z0-9]+\b/gu,
];
const STRUCTURAL_KEYS = new Set([
  "type", "subtype", "uuid", "parentUuid", "logicalParentUuid", "sessionId", "timestamp", "id", "tool_use_id", "name", "role", "model",
  "operation", "permissionMode", "level", "status", "commandMode", "kind", "taskType", "taskId", "agentId", "backgroundTaskId", "stop_reason",
  "version", "userType", "entrypoint", "gitBranch", "isSidechain", "isMeta", "hookEvent", "hookName", "toolUseID", "promptId",
  "prNumber", "prUrl", "prRepository", "from", "verifiedPeerPid", "fromMode", "msg_id", "deliveryId", "delivery_id", "source_uuid",
]);
const person = homedir();

function scrubText(text) {
  const kept = [];
  let masked = text.replaceAll(person, "/Users/person");
  for (const pattern of KEEP) masked = masked.replace(pattern, (found) => `\u0000${kept.push(found) - 1}\u0001`);
  masked = masked.replace(/[A-Za-z]/gu, (letter) => (letter === letter.toUpperCase() ? "X" : "x")).replace(/[ㄱ-ㆎ가-힣]/gu, "가");
  return masked.replace(/\u0000(\d+)\u0001/gu, (_, index) => kept[Number(index)]);
}

function scrub(value, key = "") {
  if (typeof value === "string") return STRUCTURAL_KEYS.has(key) ? value.replaceAll(person, "/Users/person") : scrubText(value);
  if (Array.isArray(value)) return value.map((member) => scrub(member, key));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, member]) => [name, scrub(member, name)]));
  return value;
}

const blockKinds = (content) => (Array.isArray(content) ? [...new Set(content.map((block) => block?.type))].sort().join("+") : typeof content);

function caseKey(record, tools) {
  const parts = [record.type];
  if (record.subtype) parts.push(record.subtype);
  if (record.type === "attachment") parts.push(record.attachment?.type, record.attachment?.commandMode, record.attachment?.origin?.kind);
  if (record.type === "queue-operation") parts.push(record.operation);
  if (record.type === "assistant" || record.type === "user") {
    const content = record.message?.content;
    parts.push(blockKinds(content), record.isSidechain ? "sidechain" : "", record.isMeta ? "meta" : "", record.origin?.kind ?? "");
    if (Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === "tool_use") parts.push(`call:${block.name.startsWith("mcp__") ? "mcp" : block.name}`, block.name === "Bash" && /sok\s+message\s+send/u.test(block.input?.command ?? "") ? "sok" : "");
        if (block?.type === "tool_result") {
          const name = tools.get(block.tool_use_id) ?? "?";
          parts.push(`result:${name.startsWith("mcp__") ? "mcp" : name}`, block.is_error ? "error" : "ok", record.toolUseResult?.interrupted ? "interrupted" : "");
        }
      }
    }
    if (typeof content === "string") {
      for (const mark of ["<command-name>", "<local-command-stdout>", "<bash-input>", "<bash-stdout>", "<task-notification>", "<cross-session-message", "[soksak message from", "[soksak request]", "[Cross-session delivery notice]"]) {
        if (content.includes(mark)) parts.push(mark);
      }
    }
  }
  return parts.filter(Boolean).join(" ");
}

const seen = new Set();
for (const file of process.argv.slice(2)) {
  const tools = new Map();
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    if (line === "" || line.length > 50_000_000) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record.type === "assistant") for (const block of record.message?.content ?? []) if (block?.type === "tool_use") tools.set(block.id, block.name);
    const key = caseKey(record, tools);
    if (seen.has(key)) continue;
    seen.add(key);
    process.stdout.write(`${JSON.stringify({ case: key, record: scrub(record) })}\n`);
  }
}
