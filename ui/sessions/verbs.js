// The Korean line that names what a tool call does, for the second line of a session row and for the rows of a conversation
// (docs/spec/sessions.md#verbs). The verb follows the kind of the tool, so every agent kind reads the same; the object of the verb is
// the file, the command, the pattern or the description of the call.

const base = (path) => (typeof path === "string" ? path.split("/").filter(Boolean).pop() ?? path : null);
const short = (text, max = 60) => {
  if (typeof text !== "string") return null;
  const line = text.trim().split("\n")[0];
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

// The object of a call: what the verb acts on.
export function objectOf(tool) {
  const input = tool.input ?? {};
  switch (tool.kind) {
    case "bash":
      return short(input.description) ?? short(input.command);
    case "read":
    case "edit":
      return base(input.file_path ?? input.notebook_path ?? input.path);
    case "search":
      return short(input.pattern ?? input.query);
    case "web":
      return short(input.url ?? input.query);
    case "agent":
      return short(input.description);
    case "mcp":
      return tool.name.split("__")[1] ?? null;
    case "skill":
      return short(input.skill ?? input.name);
    case "message":
      return short(tool.message?.summary ?? tool.message?.to ?? input.to);
    default:
      return null;
  }
}

const RUNNING = {
  bash: "명령 실행 중", read: "읽는 중", edit: "편집 중", search: "검색 중", web: "웹 확인 중", mcp: "도구 사용 중",
  agent: "서브에이전트 실행 중", todo: "할 일 정리 중", plan: "계획 제안 중", question: "질문 중", message: "메시지 보내는 중",
  skill: "스킬 사용 중", other: "도구 사용 중",
};
const DONE = {
  bash: "명령 실행함", read: "읽음", edit: "편집함", search: "검색함", web: "웹 확인함", mcp: "도구 사용함",
  agent: "서브에이전트 실행함", todo: "할 일 정리함", plan: "계획 제안함", question: "질문함", message: "메시지 보냄",
  skill: "스킬 사용함", other: "도구 사용함",
};
const FAILED = { failed: "실패", stopped: "중단됨", denied: "거절됨" };

/** The line of a call: its object, then the verb of its state. */
export function verbOf(tool) {
  const object = objectOf(tool);
  const running = tool.state === "running" || tool.state === "waiting";
  const verb = running ? RUNNING[tool.kind] : FAILED[tool.state] !== undefined ? `${DONE[tool.kind]} · ${FAILED[tool.state]}` : DONE[tool.kind];
  return object === null ? verb : `${object} ${verb}`;
}
