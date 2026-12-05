# 에이전트 세션

[English](sessions.md)

터미널 탭에서 도는 에이전트 CLI는 자기 홈의 세션 파일에 대화를 쓴다. plugin의 [서비스](service.ko.md)는 창의 에이전트 탭마다 그 파일을 읽으므로, 실행 중인 에이전트 섹션은 탭을 세션의 제목으로 부르고 세션이 하는 일을 보여 준다. CLI를 정의가 띄웠든, 방이 띄웠든, 사람이 셸에서 띄웠든 같다. plugin은 CLI의 파일을 쓰지 않으며, 세션에 쓰는 쪽은 터미널 하나다.

## 모델

세션 모델(`ui/sessions/model.js`)은 모든 에이전트 종류에 같다. 종류의 어댑터가 세션 파일의 레코드를 이벤트로 바꾸고, `apply`가 이벤트를 하나의 평범한 상태 객체로 접는다.

- `title {source, text}`: 사람이 준 제목은 `person`, 에이전트가 준 제목은 `agent`, 세션 에이전트의 이름은 `name`.
- `place {cwd, branch}`, `environment {cwd, isGitRepo, isWorktree, directories}`, `model {model}`, 권한 모드 `mode {mode}`.
- `user {id, text, command?, images?}`: 사람의 프롬프트, `/model` 같은 명령, 셸 줄(`command` `!`).
- `assistant {block, id, text, durationMs?}`, `block`은 `text` 또는 `thinking`.
- `tool.call {id, name, kind, input}`과 `tool.result {id, state, result}`. `kind`는 `bash`, `read`, `edit`, `search`, `web`, `mcp`, `agent`, `todo`, `plan`, `question`, `message`, `skill`, `other` 중 하나이고, `state`는 `done`, `failed`, `stopped`, `denied`이며, 결과가 없는 호출은 `running`이다.
- `turn.end {durationMs}`, 화면 알림(`warning`, [화면 알림](#화면-알림)), 압축(`compact`), 세션 복귀 요약(`recap`), 중단(`interrupt`), 명령 출력, 안내, 오류, 예약 실행, 훅 오류, 플랜 모드, 목표의 `system {subtype, text, data}`.
- `queue {op, text}`, `op`은 `enqueue`, `dequeue`, `remove`, `clear`: 턴이 끝나기를 기다리는 프롬프트. 항목은 텍스트 없이 들어올 수 있고, 제거는 그 텍스트의 항목을, 없으면 텍스트 없는 항목을 뺀다.
- `task {id, taskKind, description, state, output}`: 백그라운드 작업, `bash` 또는 `agent`, `running`, `completed`, `failed`, `stopped`.
- 세션의 호출이 만들거나 바꾼 파일마다 `file {path, op}`, 세션의 풀 리퀘스트마다 `pr {url, number, repository}`.
- `connectors {pending, failed, connected}`: 세션의 MCP 서버.
- `cost {cost}`와 `context {context}`: 세션의 비용과 줄 수, 마지막 요청의 입력 토큰.
- `message {id, direction, channel, from, name, text, answers?}`: 다른 세션이 이 세션에 보낸 메시지. `channel`은 다른 Claude 세션의 메시지면 `session`, soksak 에이전트의 메시지면 `soksak`이고, `answers`는 그 보고가 답하는 메시지를 부른다. 세션이 보내는 메시지는 `message {channel, to, text}`를 가진 `message` 종류의 호출이다. `SendMessage`나 셸 명령 `sok message send`다. 애플리케이션의 요청은 `system` 이벤트 `request`, 보낸 메시지의 전달 안내는 `{to, delivered}`를 가진 `system` 이벤트 `delivery`다.
- `status {model, effort, thinking, fastMode, outputStyle, version, name, contextWindow, cost, rateLimits, workspace, worktree, pr}`: 세션의 상태. 각 status 이벤트는 자기가 부르는 member를 바꾼다. `claude`는 [중계](#중계)만 주는 세션의 마지막 status line 입력이 모든 member를 부른다. `contextWindow`는 `{size, usedPercentage, remainingPercentage, inputTokens, outputTokens}`, `cost`는 `{usd, durationMs, apiDurationMs, linesAdded, linesRemoved}`를 담고, `worktree`, `pr`은 입력이 준 그대로 둔다. 중계가 없으면 Claude Code가 세션 파일에 쓰는 main thread의 각 요청, 곧 `querySource`가 `repl_main_thread`인 `api-request`가 `params.model`에서 `model {id, name: null}`을, `params.output_config.effort`에서 `effort`를 주고, claude가 입력 위 규칙선 위에 그리는 행 `<표시> <effort> · /effort`도 effort를 준다([화면 알림](#화면-알림)). 요청 레코드를 쓰지 않고 effort 행도 그리지 않는 Claude Code 버전은 둘 다 `null`로 둔다. 세션 파일 읽기는 요청에서 이 member만 지키며, subagent나 압축의 요청은 뺀다. `codex`는 rollout의 각 `turn_context`의 `effort`와 각 `token_count`의 `rate_limits`가 `effort`와 `rateLimits`를 준다. `effort`는 `high` 같은 텍스트이거나 null이다. `rateLimits`는 두 종류가 같은 모양 `{plan, windows: [{name, minutes, usedPercent, resetsAt}]}`이다. `plan`은 codex의 `plan_type`이고 status line이 이름을 주지 않는 claude는 `null`이다. 각 창은 그 CLI가 붙인 이름, 곧 claude의 `five_hour`(300분)와 `seven_day`(10080분), codex의 `primary`와 `secondary`와 그 `window_minutes`, 쓴 비율, ISO 8601 시각의 재설정을 담는다(`ui/sessions/rate-limits.js`). `state.status`이며 status 이벤트 전에는 `null`이다.
- `wait {kind, tool, message}`와 `wait.end`: 중계된 훅에서 읽은, 세션이 기다리는 것. 호출과 함께 `permission`(예: `Bash: touch notes.txt`), 첫 질문과 함께 `question`, `elicitation`, 또는 알림의 종류(`permission`, `idle`, `question`, `notice`)다. 다음 프롬프트, 턴의 끝, elicitation 결과, 세션의 끝까지 `state.wait`이다.
- `unknown {key}`: 어댑터가 모르는 레코드, `state.unknown`에 센다.

턴의 중단은 `subtype` `interrupt`, `text` `null`, `data {reason, message}`인 `system` 이벤트이고, 그 뒤에 `turn.end`가 온다. 중단이 멈춘 턴이 그곳에서 끝나기 때문이다. `reason`은 사람이 중단했으면 `interrupted`이고, 멈춘 턴의 다른 끝이면 에이전트가 주는 그 이유다. `message`는 중단이 멈춘 메시지의 식별자이고, 에이전트가 부르지 않으면 `null`이다. 중단은 사람의 프롬프트도 안내도 아니므로 마지막 프롬프트와 제목을 바꾸지 않는다. 페이지는 그것을 멈춘 턴의 끝으로, 항목 `{kind: "system", subtype: "interrupt", time, text: null, data: {reason, message}}`과 그 뒤의 항목 `{kind: "turn", time, durationMs}`로 그린다. 다음 프롬프트가 새 턴을 연다.

`apply`는 다른 종류의 이벤트를 `session event <type> is not an event of the session model`로 거부한다.

세션의 제목은 사람의 제목, 에이전트의 제목, 에이전트의 이름, 첫 프롬프트의 첫 줄, 작업 폴더의 마지막 이름 순이다.

## Claude

`claude` 어댑터(`ui/sessions/claude/records.js`)는 Claude Code 세션 파일의 레코드를 읽는다. 결과는 호출의 식별자만 부르므로, 읽은 도구 호출의 이름을 기억한다. 파일 이력 스냅샷이나 요청 레코드처럼 대화가 없는 레코드는 이벤트를 내지 않는다. 작업은 백그라운드 셸 명령이나 백그라운드 에이전트의 결과에서 시작해 알림이나 중지에서 끝나고, 파일은 그 파일을 쓰는 호출이 성공한 결과에서 기록한다. 사람이 턴을 중단하면 Claude Code는 텍스트가 `[Request interrupted by user]`이고 `interruptedMessageId`가 멈춘 메시지를 부르는 자기 user 레코드(`rowSource` `harness`)를 쓴다. 어댑터는 그것을 프롬프트가 아니라 그 `message`의 중단으로 읽는다. 에이전트가 중단 전에 흘려 쓴 답은 그 앞에 쓰이므로 페이지에 남는다. 에이전트가 턴의 기록을 하나도 쓰기 전의 중단에는 그런 레코드가 없으며, tracker는 그것을 중계에서 읽는다([중단](#중단)). 존재하지 않는 모델의 요청(`error` `model_not_found`)처럼 서비스가 거절한 요청은 `isApiErrorMessage`를 가진 assistant 레코드로 쓰인다. 턴은 그 거절로 끝나므로 어댑터는 그것을 답이 아니라 `system {subtype: "error", text: <그 텍스트>, data: {status: <apiErrorStatus>}}`와 `turn.end`로 읽는다.

## Codex

`codex` 어댑터(`ui/sessions/codex/records.js`)는 Codex rollout `<home>/sessions/<year>/<month>/<day>/rollout-<time>-<thread>.jsonl`의 레코드를 한 줄에 하나씩 읽는다.

- `session_meta`는 스레드와 그 폴더, 버전을 부른다. 서브에이전트의 스레드는 `parent_thread_id`로 부모를 부른다.
- `turn_context`는 턴의 모델과 샌드박스를 준다. 샌드박스가 권한 모드이며 `workspace-write` 같은 값이다.
- `event_msg` `item_completed`는 프롬프트(`UserMessage`), 답(`AgentMessage`), reasoning 요약(`Reasoning`), 그리고 호출이 돌린 명령(`CommandExecution`), 파일 변경(`FileChange`), 서브에이전트(`CollabAgentToolCall`)를 준다. 프롬프트는 Codex가 덧붙이는 맥락이 없는 텍스트를 가진 그 항목에서 읽는다.
- `response_item`은 호출(`custom_tool_call`, `function_call`)과 그 출력을 준다. code mode에서 모델은 도구 `exec` 하나를 부르고, 그 JavaScript가 Codex의 도구를 부른다. 호출의 이름은 코드가 처음 부르는 도구(`exec_command`, `apply_patch`, `multi_agent_v1__spawn_agent` 등)이고, 종류도 그 도구를 따른다. 코드가 돌린 항목은 호출과 그 출력 사이에 오며 결과를 채운다. 셸 명령의 출력, 종료 코드와 명령, 패치의 파일, 시작한 서브에이전트다. 출력의 첫 줄이 상태를 준다. `Script completed`는 `done`, `Script failed`와 `Script error`는 `failed`, `Script terminated`와, 중단이 멈춘 호출의 `aborted by user`로 시작하는 출력은 `stopped`다.
- `event_msg` `task_complete`는 턴을 끝낸다. 계정이 제공하지 않는 모델의 턴처럼 실패한 턴은 `last_agent_message`가 `null`이고 `error {message}`를 담는데, 이는 Codex가 답 대신 쓰는 서비스의 거절이다. 그 턴은 `turn.end` 앞에 Claude Code의 거절된 요청도 주는 오류인 `system {subtype: "error", text: <message>, data: {status: null}}`를 준다. `token_count`는 마지막 요청의 입력 토큰과 컨텍스트 창을 주며, `compacted`는 압축이다.
- `event_msg` `turn_aborted`는 멈춘 턴을 끝낸다. 그 `reason`(사람이 중단했으면 `interrupted`)과 `message` `null`의 중단이고, 그 `turn.end`는 레코드의 `duration_ms`를 담는다. Codex는 멈춘 턴에서 흘려 쓴 텍스트를 rollout에 쓰지 않으므로, 에이전트가 중단 전에 쓴 답은 이벤트에 없다. 페이지는 그 턴의 프롬프트, 호출, reasoning, 그리고 중단을 담는다. Codex는 모델이 답하기 전, 프롬프트 바로 뒤의 중단에도 `turn_aborted`를 쓰므로 그런 턴은 자기 레코드로 끝난다. 프롬프트 0.2초 뒤의 중단은 Codex가 프롬프트를 쓰기 전에 오므로, 페이지는 프롬프트 없이 중단을 담는다.
- 서브에이전트는 시작부터, 부모의 대기나 `<subagent_notification>` 안내가 주는 끝까지 `agent` 종류의 작업이다. 파일은 완료된 변경에서 기록한다.

지침, 도구 목록, Codex가 보내는 세계 상태, 요청마다의 토큰 레코드는 이벤트를 내지 않는다.

Codex는 프로세스별 항목을 남기지 않는다. codex 프로세스는 자기가 쓰는 스레드마다 잠금 `<home>/thread-writer-locks/<thread>.lock`을 스레드의 시작이나 재개부터 프로세스가 끝날 때까지 열어 둔다. 세션의 스레드, 그 뒤 `/new`가 시작한 스레드, 각 서브에이전트의 스레드이며, 프로세스가 끝나면 잠금을 지운다. rollout은 스레드의 첫 프롬프트에서 만들어지고, 프로세스는 쓰는 동안 그것을 열어 둔다. 그래서 프로세스의 스레드는 프로세스 자신에서 읽는다. 시스템이 그 프로세스가 연 파일을 나열하고(`/proc/<pid>/fd`, 없으면 `lsof -p <pid>`), 세션의 스레드는 연 스레드 가운데 서브에이전트가 아닌 가장 새 스레드다. 새 순서는 잠금이 만들어진 시각, 그다음 식별자이며, 식별자는 앞 비트가 시작 시각인 UUID 버전 7이다. 파일 시각만으로, 또는 `history.jsonl`의 마지막 줄로 고른 스레드는 같은 홈의 다른 프로세스의 스레드일 수 있지만, 그 프로세스가 연 잠금이나 rollout은 그럴 수 없다. daemon과 함께 시작한 Codex는 스레드를 터미널의 프로세스가 아니라 daemon 프로세스에서 쓰므로 `locate`가 스레드를 찾지 못한다. codex 탭은 soksak 세션이 시작하듯 Codex가 `--no-daemon`으로 돌 때 따라간다.

Codex가 스레드에 붙인 이름은 `<home>/session_index.jsonl`에서 그 스레드의 마지막 항목이다. `codex-locate`가 그것을 `title`로 부르고, tracker는 에이전트의 제목으로 준다.

## 프로그램

페이지는 파일을 읽지 않으므로 프로그램 `session`(`bin/session.mjs`, `programs`에 선언)이 읽는다.

- `session locate <pid> <home>`은 홈에서 프로세스 `pid`의 세션 `{pid, home, session, cwd, status, name, started, version, file}`을 출력한다. `file`은 세션 파일 `<home>/projects/<folder>/<session>.jsonl`이고, 홈에 그 프로세스의 항목이 없으면 `null`을 출력한다.
- `session read <file> <offset>`은 아직 만들어지지 않은 세션 파일을 빈 파일로 읽는다. 세션 파일은 프로세스 항목보다 뒤, 세션의 첫 프롬프트에서 만들어진다. 세션 파일의 레코드를 바이트 offset부터 한 줄에 하나씩, 모델이 그리지 않는 레코드와 멤버를 뺀 채 출력하고, 마지막에 `{next, size, restarted}` 한 줄을 출력한다. 프로그램 실행의 출력 한도보다 작은 900000바이트 전의 완전한 줄에서 멈추고, 줄바꿈이 없는 마지막 줄은 다음 읽기로 남긴다. 더 짧아진 파일의 끝을 넘는 offset은 처음부터 읽고 `restarted`를 켠다.
- `session watch <root> <since>`는 프로세스 항목(`<home>/sessions/<pid>.json`), 실행 중인 프로세스의 세션 파일, 그 서브에이전트의 세션 파일이나 세션의 중계된 입력(`hooks.jsonl`과 `status.json`)이 `since`(epoch 이후 밀리초) 뒤에 바뀌었으면 바로, 아니면 다음 변경에서 끝나며 `{changed, time}`을 출력한다. `root`는 홈이거나, 계정 홈 폴더처럼 홈을 담은 폴더이며 그 안의 홈을 모두 따라간다. 에이전트가 만들고 아직 쓰지 않은 항목은 세션을 부르지 않으며 watch를 끝내지 않는다. 시스템의 감시는 만들어지고 잠시 뒤에야, 부하가 걸린 기계에서는 더 늦게 변경을 알리고 시작하기 전의 변경은 알리지 않으므로, 감시를 먼저 시작한 뒤 시각을 비교하고 실행하는 동안 250 ms마다 다시 비교한다. 그래서 `since` 뒤의 변경은 감시가 알리든 알리지 않든 보고되고, 시작할 때 있던 항목이 사라지면 변경으로 보고되며, 홈을 담은 폴더나 시작할 때 없던 root에 나중에 생긴 홈은 다음 비교부터 따라간다. watch는 root가 아직 없을 때도 그런 변경까지 아무것도 출력하지 않고 계속 실행한다. 첫 프롬프트의 `projects`나 첫 중계 입력의 `soksak-sessions`처럼 홈이 나중에 만드는 폴더는 홈이 바뀔 때 본다.
- `session relay <folder> <offset>`은 세션의 중계된 입력 `<home>/soksak-sessions/<session>`을 읽는다. `hooks.jsonl`의 훅 레코드를 바이트 offset부터 한 줄에 하나씩 출력하고, 마지막에 `{next, size, restarted, status}` 한 줄을 출력한다. `status`는 `status.json`의 status line 입력이거나 `null`이다. 줄바꿈이 없는 마지막 줄은 다음 읽기로 남긴다.
- `session history <home> <before>`는 홈의 지난 세션, 즉 비어 있지 않은 세션 파일 `<home>/projects/<folder>/<session>.jsonl`을 마지막으로 바뀐 시각이 새로운 순서로 나열하되, `before`(epoch 이후 밀리초) 전에 바뀐 것만, `0`이면 모두 나열한다. 한 줄에 하나씩 `{kind, home, session, file, cwd, title, prompt, last, size}`로 최대 50개의 한 쪽을 출력하고, 마지막에 `{next, total}` 한 줄을 출력한다. `next`는 다음 쪽의 `before`로, 쪽의 마지막 세션 시각과 같거나 그 뒤의 정수 밀리초이며 다음 쪽이 그 세션을 되풀이할 수 있고, 없으면 `null`이다. `total`은 `before` 전의 세션 수다. 폴더는 시각과 함께 나열하고 그 쪽의 파일만, 그것도 처음과 마지막 65536바이트만 열므로, 세션이 수천 개인 홈도 한 번에 나열한다. `title`은 그 바이트가 부르는 사람의 제목, 에이전트의 제목, 에이전트의 이름, 첫 프롬프트, 마지막 프롬프트 순이고, `prompt`는 사람의 첫 프롬프트의 첫 줄, `cwd`는 작업 폴더를 부르는 첫 레코드의 폴더다.
- `session codex-locate <pid> <home>`은 codex 홈에서 codex 프로세스 `pid`의 스레드를 `locate`처럼 출력하며, 스레드 이름 `title`과 rollout `file`을 함께 준다. `file`은 첫 프롬프트 전이면 `null`이고, 프로세스가 그 홈의 잠금을 열지 않았으면 `null`을 출력한다([codex](#codex)). rollout은 스레드 시각의 로컬 날짜 폴더와 그 앞뒤 날짜에서 찾는다.
- `session codex-watch <root> <since>`는 root의 codex 홈에서 잠금 폴더, 잠금, 실행 중인 스레드의 rollout, `session_index.jsonl`이 `since` 뒤에 바뀌었거나, 본 잠금이 사라지면 끝나며 `{changed, time}`을 출력한다. rollout을 열어 둔 채 덧붙이는 프로세스는 모든 시스템의 파일 이벤트가 쓰기마다 알리지 않으므로, 이 파일들의 시각을 100 ms마다 읽는다.

`read`는 rollout을 모델이 그리지 않는 레코드 없이 읽는다. `world_state`, `token_usage_record`, `thread_settings_applied`, 도구 목록, developer 메시지, 암호화된 reasoning, `session_meta`의 기본 지침, 압축이 남기는 이력이다.

## 홈

`claude`의 홈은 프로그램 `person-home`이 부르는 사람의 `<HOME>/.claude`, 그다음 그 종류의 각 계정 홈이다([계정 홈](definitions.ko.md#계정-home)). `codex`의 홈은 `<HOME>/.codex`, 그다음 `codex`의 각 계정 홈이다. `locate`와 `codex-locate`는 이 순서로 찾는다.

## 중계

세션 파일에는 Claude Code의 status line 입력만 부르는 컨텍스트 창의 크기, 사용 한도, effort, worktree도, 훅만 부르는 세션이 기다리는 것도 없다. Claude Code는 status line 명령과 각 훅 명령에 `session_id`를 부르는 JSON 입력을 준다. 중계는 그 입력을 `<home>/soksak-sessions/<session>/`에 두고, 프로그램 `session relay`가 읽는다.

- plugin의 status line `bin/statusline.mjs`는 입력을 `status.json`에 지난 것을 바꿔 쓰고, 같은 입력으로 사람의 status line 명령을 돌려 그 출력을 출력한다. 사람의 명령은 사람의 홈에서는 `soksak-status-line.json`에, 계정 홈에서는 `soksak-shared-settings.json`에 둔다.
- plugin의 훅 `bin/relay.mjs hook`은 이벤트 `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `Stop`, `StopFailure`, `Notification`, `PermissionRequest`, `SubagentStart`, `SubagentStop`, `TaskCreated`, `TaskCompleted`, `PreCompact`, `PostCompact`, `CwdChanged`, `WorktreeCreate`, `WorktreeRemove`, `Elicitation`, `ElicitationResult`의 입력을 시각과 함께 `hooks.jsonl`에 덧붙이고, 텍스트마다 4000자까지 둔다. 아무것도 출력하지 않고 늘 0으로 끝나므로 에이전트를 막지 않으며, `[A-Za-z0-9-]{1,128}` 꼴의 세션을 부르지 않는 입력은 두지 않는다.

홈은 `CLAUDE_CONFIG_DIR`, 없으면 `<HOME>/.claude`다. 계정 홈은 soksak만 쓰므로 늘 중계하고, 사람의 홈은 `SOKSAK_CONFIG_DIR`이 있을 때만 중계하므로 사람이 soksak 밖에서 띄운 claude는 아무것도 기록하지 않는다.

계정 홈은 로그인이 사람의 설정을 복사할 때 중계의 status line과 훅을 받는다([Shared settings](definitions.ko.md#shared-settings)). 사람의 홈은 사람의 것이므로, 프로그램 `relay-install <install|remove|state> <home>`은 요청이 있을 때만 바꾼다. `install`은 사람의 status line을 `soksak-status-line.json`에 두고 plugin의 status line을 놓으며, 사람의 훅 뒤에 중계의 훅을 더한다. `remove`는 사람의 status line을 되돌리고 중계의 훅과 둔 파일을 지운다. 둘 다 `{installed}`를 출력하고 다른 설정은 그대로 두며, 두 번째 `install`은 아무것도 바꾸지 않는다.

`agents.session.relay {action, confirm?}`은 사람의 홈에 그 프로그램을 `action` `state`, `install`, `remove`로 돌리고 `{home, installed}`를 돌려준다. `install`과 `remove`는 사람의 설정을 바꾸므로, `confirm: true`가 없으면 프로그램을 돌리기 전에 `<action> changes the settings of the person in <home>/settings.json; ask the person, then run it again with confirm true, or open the dialog with agents.session.relay.open`으로 거부한다. 실행 중인 에이전트 섹션 머리의 버튼 `세션 중계`는 `agents.session.relay.open`을 돌려 중계 대화상자를 연다. 대화상자는 설치가 바꾸는 것을 말하고 `설치되어 있어요.`나 `설치되어 있지 않아요.`를 보이며, 버튼 `설치`나 `제거`가 `confirm: true`로 `agents.session.relay`를 돌리므로 사람이 누른 것이 확인이다.

tracker는 세션 파일을 읽을 때마다 `session relay`로 마지막 읽기의 offset부터 중계된 입력을 읽는다. 훅마다 어댑터의 `wait` 이벤트를 내고, 지난 것과 다른 status line 입력은 `status` 이벤트를 낸다. `claude` 어댑터(`ui/sessions/claude/relay.js`)는 `PermissionRequest`, `Notification`, `Elicitation`에 `wait`를, `UserPromptSubmit`, `Stop`, `StopFailure`, `ElicitationResult`, `SessionEnd`에 `wait.end`를 낸다.

### 중단

에이전트가 턴의 기록을 하나도 쓰기 전에, 곧 모델이 아직 답하지 않았을 때 Escape처럼 사람이 턴을 중단하면, Claude Code는 프롬프트만 쓰고 중단 기록은 쓰지 않으며 `Stop`도 `StopFailure`도 실행하지 않는다. tracker는 그 끝을 중계와 탭의 프로그램에서 읽는다. 중계된 훅이 `UserPromptSubmit`으로 턴을 열고 `Stop`, `StopFailure`, `SessionEnd` 어느 것으로도 닫지 않았고, 모델이 그 프롬프트의 열린 턴을 지니며, `core.grid`에서 탭의 program state가 `idle`이면, tracker는 읽은 시각에 중단 기록이 끝내듯 `data {reason: "interrupted", message: null}`의 `system` 이벤트 `interrupt`와 `durationMs` `null`의 `turn.end`로 턴을 끝낸다. 에이전트가 답한 턴은 프로그램이 `idle`을 알리기 전에 `Stop`이나 `StopFailure`로 끝나므로 이 중단을 받지 않는다.

프로그램은 Claude Code가 나중에 멈춘 턴의 기록, 곧 스트리밍한 답과 중단 기록을 쓰기 조금 전에 `idle`을 알리므로, tracker가 주는 중단은 잠정적이다. 그 턴에 속하는 세션 파일의 다음 기록, 곧 답, 호출, 결과, 중단 기록이나 턴의 끝은 적용되기 전에 그 중단을 거둔다. 그래서 턴은 자기 기록으로 한 번 끝나고 답이 끝보다 앞에 온다. 다음 턴을 시작하는 사람의 프롬프트는 그 중단을 남긴다. 중계가 없으면 tracker는 그런 중단을 알 수 없고, 턴은 다음 기록까지 열려 있다.

## 지난 세션

`agents.session.history {kind?, limit?, before?}`는 종류(기본 `claude`)의 홈마다 `session history`를, `codex`면 `session codex-history`를 돌려 쪽을 새로운 순서로 합치고, 따라가는 탭의 세션을 빼서 `{sessions, next}`를 돌려준다. 세션은 최대 `limit`개(1부터 50, 기본 50)이고, `next`는 다음 쪽의 `before`이거나, 더 오래된 세션을 가진 홈이 없으면 `null`이다. 다른 종류는 `the past sessions of kind <kind> are not listed`로 거부한다.

`session codex-history <home> <before>`는 `<home>/sessions/` 아래 rollout을 마지막으로 바뀐 시각의 새로운 순서로 나열하고, 서브에이전트의 thread(`thread_source` `subagent`이거나 `parent_thread_id`가 있는 것)는 뺀다. 항목의 세션은 그 thread이고, 폴더는 `session_meta`의 `cwd`, 제목은 `<home>/session_index.jsonl`에서 그 thread의 마지막 `thread_name`이며 없으면 첫 프롬프트다. rollout의 첫 레코드가 thread의 지침을 담으므로 머리를 1 MiB까지 읽는다.

실행 중인 에이전트 섹션은 트리 끝, 카드들 뒤에 그룹 `지난 세션`을 둔다. 트리 라이브러리는 행을 이름순으로 정렬하지 않고 트리의 순서로 그리므로, 카드 이름이 무엇이든 카드가 앞에 온다. 모든 종류의 가장 새로운 지난 세션 20개이고, 행마다 제목으로 부르며 끝에 마지막으로 바뀐 날과 시각을 보인다. `agents.session.list`가 처음 값을 가질 때와, 세션이 끝날 때처럼 그 세션의 집합이 바뀔 때 `agents.session.history`로 다시 읽는다. 행을 누르면 `agents.session.resume {kind, session, cwd, home}`이 돌아 그 종류의 재개 인자와 홈으로 터미널 탭에서 세션을 연다. 파일이 작업 폴더를 부르지 않는 세션은 아무것도 돌리지 않는다.

## 추적

[서비스](service.ko.md)는 program state가 어댑터의 app(`claude`는 `claude-code`, `codex`는 `codex`)을 부르고 process id가 있는 `core.grid`의 탭을 따라간다(`ui/sessions/tracker.js`). 새 탭은 프로세스의 세션을 찾아 파일을 끝까지 읽는다. 탭의 program state가 바뀌면 마지막 offset부터 다시 읽고, 대화를 지운 경우처럼 프로세스의 세션이 바뀌면 새 파일을 처음부터 읽는다. 어떤 종류의 탭을 따라가는 동안 서비스는 그 종류의 홈 root, 즉 사람의 홈과 계정 홈 폴더마다 `session watch`(`codex`는 `session codex-watch`)를 마지막 읽기의 가장 이른 시작을 `since`로 하여 돌리고, watch가 끝나면 따라가는 탭을 모두 읽는다. 그래서 프로그램이 `done`을 알린 뒤에 쓰는 답과, 새 프로세스가 시작하고 잠시 뒤 부르는 이어 연 세션이 행에 닿는다. 그 종류의 탭이 남지 않으면 watch를 취소하며, 서비스는 타이머를 돌리지 않는다. 턴은 program state가 `working`을 떠날 때 끝나고, 그때 세션이 보이지 않으면 세션은 보이거나 `agents.session.seen {tab}`이 실행될 때까지 미확인이다. 세션은 자기 탭이 카드에서 보이는 탭인 동안 보이며, 사람이 그 탭 위에 그려진 페이지를 볼 때도 그렇다. 다른 plugin의 탭처럼 터미널 탭의 세션을 자기 탭에 보여 주는 페이지는, 자기 탭이 보일 때와 보이는 동안 세션 행이 미확인이 될 때마다 그 터미널 탭으로 `agents.session.seen {tab}`을 실행한다. 터미널 탭이 숨어 있어도 사람은 그곳에서 세션을 보기 때문이다.

## 알림

따라가는 탭의 세션이 보이지 않을 때 그 program state가 `blocked`가 되거나 `working`에서 `blocked`가 아닌 상태로 바뀌면, 서비스는 `core.notices.add {card, kind, title, text, system: true, action}`으로 탭의 카드에 알림을 준다. 사람을 기다리는 세션은 텍스트 `응답이 필요해요.`의 `warning`, 끝난 턴은 `턴을 마쳤어요.`의 `info`다. 제목은 120자로 자른 세션 제목이고, 없으면 종류다. 동작 `탭 보기`는 `agents.running.select {tab}`을 돌린다. `system`이 있으므로 호스트는 알림을 시스템 알림으로도 올린다. 보이는 세션은 알리지 않고 서비스만 알림을 부르며, 알림은 plugin의 페이지가 아니라 에이전트 탭의 카드에 속한다. 사람이 탭에서나 `agents.session.answer`로 답해 탭의 program state가 `blocked`를 벗어나면, 서비스는 `core.notices.add`가 돌려준 `id`로 `core.notices.close {id}`를 불러 탭의 기다림 알림을 닫는다. 그래서 카드와 토스트가 더는 답을 청하지 않는다. 알림 센터의 항목은 남고, 사람이 이미 닫은 것처럼 더는 보이지 않는 알림은 그대로 둔다.

## 행

따라가는 세션의 탭 행은 세션 제목으로 부르고(슬래시는 나눗셈 슬래시로 그림), 프로그램 아이콘을 유지한다. 행은 이름을 모든 공백과 함께 보여 준다. 트리 라이브러리는 이름을 두 반쪽으로 나눠 각자의 상자에 그리고, 트리 스타일은 각 상자의 처음과 끝 공백을 지키므로(`ui/tree-text.js`) `Return PONG` 같은 제목이 그대로 읽힌다. 행 끝은 세션 상태를 보여 준다. 프로그램이 사람을 기다리면 `응답 필요`, 일하면 `작업 중`, 미확인이면 `새 응답`, 쉬면 아무것도 없다. 세션이 없는 행은 끝에 program state를 그대로 둔다.

세션 상태는 program state `blocked`이면 `waiting`, `working`이면 `working`, 미확인이면 `unread`, 아니면 `idle`이다. 기다리는 동안 행의 `wait`는 중계된 대기의 종류(`permission`, `question` 등)이고, 중계가 없으면 `person`이다. 세션의 둘째 줄은 기다리는 동안 program state의, 없으면 중계된 대기의 메시지, 일하는 동안 마지막으로 실행 중인 호출의 줄, 아니면 복귀 요약, 마지막 답, 마지막 프롬프트다.

status `agents.session.list`는 따라가는 탭마다 서비스가 처음 본 순서로 한 행 `{tab, kind, session, title, subtitle, state, cwd, branch, prs, unread, last, error}`를 담는다. `prs`는 `{url, number, repository}`를 담고, `error`는 마지막으로 실패한 읽기의 텍스트이거나 `null`이다.

## 명령

서비스는 따라가는 탭에 이 명령을 제공한다.

- `agents.session.read {tab, from?, count?}`는 대화의 한 쪽 `{tab, kind, session, title, generation, total, from, next, items, tools}`를 돌려준다. `from`은 항목 번호로 기본 0, `count`는 1부터 1000, 기본 300이며, `tools`는 그 쪽 항목의 호출과 실행 중인 모든 호출을 담는다. `generation`이 그대로인 동안 세션의 항목은 늘기만 한다. 항목은 읽거나 본 때, 화면 알림도 그때 덧붙고 그 번호를 지키므로, `next`까지 항목을 가진 독자는 거기서 이어 읽는다. `generation`은 끝 앞의 항목이 바뀔 때 바뀌는 정수다. 세션 파일이 잘리거나 바뀌어 처음부터 다시 읽을 때, 그리고 턴의 레코드가 tracker가 준 중단을 거둘 때다([중단](#중단)). 다른 `generation`을 읽은 독자는 항목을 0부터 다시 읽는다. Claude가 세션을 부른 뒤 첫 프롬프트에서 쓰는 세션 파일은 같은 항목으로 읽히고 generation을 지킨다.
- `agents.session.meta {tab}`은 세션의 패널과 상태줄 값을 돌려준다. 장소, 환경, 모델, 권한 모드, 컨텍스트, 비용, 압축 수, MCP 서버, 쓴 파일, 풀 리퀘스트, 백그라운드 작업, 사람이 대기열에 넣은 프롬프트, 열린 턴, 턴 수, 복귀 요약, 중계된 `status`와 `wait`([중계](#중계), 중계가 없으면 `null`), 모르는 레코드 수다.
- `agents.session.submit {tab, text}`는 한 줄을 보낸다.
- `agents.session.choices {tab}`은 화면을 읽고, 프로그램이 보이는 커서 목록의 선택지 `{index, text, current}`를 돌려준다. 커서 행은 `❯`, `›`, `>`로 시작하고, 목록은 화면 맨 아래에 가장 가까우면서 선택지가 둘 이상인 커서 행의 목록이다. 그 위의 사람 프롬프트도 같은 표시로 시작하기 때문이다. 선택지는 커서 행의 글자 열에서 시작하고, 번호 목록에서는 그 열에서 `2.` 같은 번호로 시작하는 행이 모두 선택지다. 더 들여 쓴 행은 위 선택지를 잇는다. 첫 단어가 화면의 열 수 안에서 위 행에 들어가지 못한 줄바꿈 행은 글자에 이어 붙이는데, 위 행이 `/`나 `-`로 끝나면 바로, 아니면 공백 하나를 두고 붙인다. 설명 같은 다른 깊은 행은 글자에 들지 않는다. 빈 행이나 글자 열보다 앞에서 시작하는 행은 목록을 끝낸다.
- `agents.session.answer {tab, index, text?}`는 화면을 다시 읽고, 화면에 없는 선택지나 텍스트가 `text`와 다른 선택지를 거부한 뒤, 커서에서 선택지까지 화살표 키와 Enter를 친다.
- `agents.session.interrupt {tab}`은 진행 중인 턴을 멈춘다. 탭의 터미널 세션에 사람이 터미널에서 누르듯 Escape를 친다.
- `agents.session.clear {tab}`은 탭의 에이전트 CLI 입력 줄을 비우고 지운 글을 담아 `{cleared, text}`를 돌려준다. claude는 중단 뒤 중단된 프롬프트를 입력 줄에 되돌려 놓고 다음에 제출한 줄은 그 뒤에 붙으므로, 페이지는 중단 뒤 첫 줄 앞에 입력 줄을 비운다. codex는 중단 뒤 입력 칸을 비워 둔다. 종류는 `core.grid`에서 탭 프로그램의 app이 가리키는 종류로, claude는 `claude-code`, codex는 `codex`이며, 다른 탭은 `tab <tab> runs no agent CLI of a known kind`로 거절한다. 명령은 `choices`처럼 화면을 읽고 커서 목록을 보이는 화면은 거절한다. claude는 입력 줄을 화면의 마지막 두 구분선, 곧 첫 열부터 `─`로 된 행 사이에 `❯`로 시작하는 행부터 그린다. codex는 기록의 프롬프트도 같은 표시로 시작하므로 `›`로 시작하는 가장 아래 행에 입력 칸을 그린다. 첫 행 아래에서 두 칸 들여 쓴 행은 같은 줄이고, 글은 표시와 들여쓰기를 뺀 행을 공백으로 잇는다. 그런 줄이 없는 화면은 `the session of tab <tab> shows no input line of <kind>`로 거절한다. 빈 줄에는 키를 치지 않는다. 아니면 사람이 누르듯 Ctrl+U를 치고 줄이 바뀔 때까지 화면을 다시 읽으며, 줄이 비지 않은 동안 줄의 행 수보다 한 번 더까지 되풀이한다. claude는 한 번 누를 때마다 줄의 한 행을, codex는 줄 전체를 지운다. Ctrl+U로 바뀌지 않는 줄은 claude의 `Try "…"`나 `Ask Codex to do anything`처럼 CLI가 빈 줄에 그리는 자리 표시 글이고, 키를 친 뒤에도 다른 글이 남은 줄은 거절한다. 빈 줄에서 CLI의 다른 화면을 열 수 있으므로 Escape는 치지 않는다.
- `agents.session.warnings {tab}`는 탭의 codex 경고 패널의 경고를 사람이 읽듯 읽어 `{tab, warnings: [{index, category, text}]}`를 돌려준다. Codex 0.174.0은 F2로 입력 줄 위에 패널을 연다. 제목 행 `Warnings · <i> of <n> · <category>`(`Startup` 같은), 경고 `i`의 행, 그리고 키 행 `k keep & next · esc dismiss & close · ⌃o copy · ←/→ warning`이다. →와 ←는 다음과 이전 경고를 보이고, F2는 패널을 닫아 입력 줄과 그 텍스트를 그대로 둔다. 명령은 다른 쓰기 명령처럼 탭을 거절하고, codex를 돌리지 않는 탭(claude는 경고 패널이 없고 그 경고는 대화의 항목이다), `working`이나 `blocked`를 알리는 프로그램, codex 입력 줄이 없거나 패널이 열린 화면을 거절한다. 그다음 F2를 입력하고 제목 행과 키 행이 그려질 때까지 화면을 읽으며, 그려지지 않으면 거절한다. 입력 줄이 그 텍스트를 그대로 보이면 `it shows no warning`으로, 아니면 화면이 바뀌었다고 말한다. 각 쪽을 읽되 ←로 첫 경고까지, →로 마지막 경고까지 입력하고 제목이 다음 번호를 부를 때까지 화면을 읽으며, 경고의 행은 공백으로 합친다. F2를 입력하고 패널이 사라지고 입력 줄이 전과 같은 텍스트를 보일 때까지 화면을 읽으며, 아니면 그렇게 말하며 거절한다. 경고를 버리거나 지켜 세션의 경고를 바꾸는 Escape와 `k`는 입력하지 않는다.
- `agents.session.resume {kind, session, cwd, home}`은 설정 `terminalPlugin`의 터미널 plugin 탭을 카테고리 `terminal`의 매개변수로 `core.layout.open {card: "current", plugin, params: {program, args, directory}}`를 실행해 현재 카드에 연다. 그 종류의 프로그램과 재개 인자 `claude --resume <session>`나 `codex --no-daemon resume <thread>`를 폴더 `cwd`에서 실행한다. `home`이 사람의 기본 홈이 아니면 프로그램은 `/usr/bin/env`이고 인자는 `CLAUDE_CONFIG_DIR=<home>`이나 `CODEX_HOME=<home>`과 그 종류의 프로그램으로 시작하므로, env가 홈 변수를 두고 자기 대신 그 프로그램을 실행한다. 그 탭의 `{card, tab}`을 돌려준다. 탭이 자기 터미널 세션을 소유하므로 세션은 사람이 탭을 닫을 때 끝나고 agents의 어떤 페이지도 그것을 갖지 않는다([소유 세션](service.ko.md#소유-세션)). `core.layout.open`은 매개변수가 같은 카드의 탭, 곧 같은 세션을 앞서 재개한 탭을 골라 그 안에서 아무것도 시작하지 않는다. 그 탭이 열기 전에 창에 있었고 그 `<plugin>.session`의 `exited`가 true이면, 명령은 `<plugin>.session.restart {program, args, directory}`로 그 안에서 재개를 다시 시작한다. 열기가 만든 탭은 읽지 않는다.
- `agents.session.resume {kind, session, cwd, home, tab}`은 claude가 셸로 나간 탭처럼 에이전트가 끝난 탭 `tab`에서 세션을 재개한다. 사람이 그 셸의 프롬프트에서 하듯이, 같은 프로그램과 인자의 명령줄 `cd <cwd> && <program> <args>`를 입력한다. 각 단어는 글자, 숫자, `_/.,:@%+=-`만 담으면 그대로, 아니면 작은따옴표로 감싸고 작은따옴표 하나를 `'\''`로 써서, 모든 POSIX 셸이 그 단어로 읽는다. 줄은 쓰기처럼 탭의 세션으로 간다. 탭이 보이는 소유 세션에는 `core.session.submit`, 아니면 탭의 surface에서 `<plugin>.submit {text}`이다. 그래서 탭과 그 위에 그려진 모든 페이지([탭 오버레이](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.ko.md#탭-오버레이))가 같은 탭에서 에이전트가 시작하는 재개된 세션을 따라간다. 그 탭의 `{card, tab}`을 돌려준다. 에이전트가 프로그램이던 탭이 에이전트와 함께 끝나듯 세션이 끝난 탭에는 줄을 받을 셸이 없으므로, 재개는 그 탭에서 같은 탭으로 시작한다. `<plugin>.session`의 `exited`가 true인 터미널 plugin의 탭이면, 탭의 surface에서 `<plugin>.session.restart {program, args, directory}`가 재개의 프로그램과 인자를 셸 없이, 그래서 따옴표 없이, 폴더 `cwd`에서 탭의 새 세션의 프로그램으로 시작하며, 탭의 role은 유지된다. `core.sessions`가 더 이상 나열하지 않는 소유 세션의 탭이면, 서비스가 그 세션의 정의를 시작 옵션과 대화의 재개 인자(`claude`는 `--resume <session>`, `codex`는 `resume <session>`)로 새 소유 세션으로 다시 시작하고([혼 세션](definitions.ko.md#soul-session)), 탭의 surface에서 `<plugin>.session.restart {session}`(`<plugin>`은 탭의 plugin)이 탭이 그것을 보이게 한다. 이때 `cwd`와 `home`은 정의의 것이다. 서비스가 시작하지 않은 세션은 `session <id> was not started by agents`로, 정의의 계정과 다른 종류의 대화는 `session <id> runs a <kind> account, not <kind>`로 거부하고, 거부된 restart는 새 세션을 끝내며 명령의 거부가 된다. 아무것도 입력하거나 시작하기 전에, program state가 앱을 담은 탭은 `tab <tab> runs <app>; resume in a tab whose agent ended`로, program state가 `idle`이 아니면 `tab <tab> runs a program that is <state>; resume at the prompt of its shell`로, `<plugin>.state`의 `state`가 `running`인 셸은 `tab <tab> runs a command; resume at the prompt of its shell`로 거부한다. 쓸 수 없는 탭은 쓰기가 거부하듯 거부하고, 터미널 plugin의 거부는 명령의 거부다.

쓰기는 탭의 터미널 세션을 거친다. 정의나 방이 연 것처럼 소유 세션을 보이는 탭에서 `submit`, `choices`, `answer`, `interrupt`, `clear`는 `core.session.submit`, `core.session.read`, `core.session.input`을 쓴다. 사람이 셸에서 띄운 claude처럼 설정 `terminalPlugin`이 부르는 터미널 plugin의 다른 탭에서는, view가 카테고리 설정의 plugin 명령을 돌리듯 그 plugin의 선언된 명령을 탭의 surface, 곧 `core.grid`의 탭 식별자에서 돌린다. 한 줄은 `<plugin>.submit {text}`, 키는 `<plugin>.input {bytes}`, 화면은 `<plugin>.screen.rows {screen, from, count}`이고, 그 `text`는 행마다 `core.session.read`의 행처럼 글자가 없는 셀을 공백으로 주고, 넓은 글자 뒤의 너비 0 셀은 더하지 않으며, 끝의 공백은 두지 않는다. 화면은 터미널이 지금 보이는 화면에 대해 간직한 행이고, surface의 상태 `<plugin>.session`에서 읽는다. `alternate.active`이면 `alternate`, 아니면 `primary`이고, 그 화면의 `dropped + history`부터 `rows`개를 읽으므로 프로그램에 입력을 보내지 않고 사람이 viewport를 어디로 스크롤했는지와 무관하다. 다른 plugin의 탭은 `tab <tab> shows no owned session and is not a tab of the terminal plugin <plugin>; write in the tab`으로, 설정이 plugin을 부르지 않을 때 소유 세션이 없는 탭은 `tab <tab> shows no owned session, and no terminal plugin is set to write to it; write in the tab`으로 거부한다.

## 화면 알림

에이전트 CLI는 어떤 알림을 화면에만 보이고, 세션 파일의 레코드에도 훅에도 두지 않는다. 계정이 제공하지 않는 모델에 대한 Codex의 시작 경고 `⚠ Your ChatGPT model list doesn't include …`와 입력 아래의 경고 개수 `⚠ 3 warnings · f2 to view`(자세한 내용은 터미널에서 그 패널이 보인다), 그리고 모르는 모델에 대한 Claude Code의 시작 경고 `⚠ Model "…" isn't recognized …`이다. 서비스는 에이전트 탭마다 그 프로그램이 알리는 상태가 바뀔 때 화면을 한 번에 하나씩 읽고, 읽는 동안의 변화는 그 뒤에 한 번 더 읽는다(`ui/sessions/screen-reads.js`). 읽기는 [명령](#명령)의 화면 읽기로, 터미널이 보이는 화면의 `<plugin>.screen.rows`이거나 서비스가 시작한 소유 세션이면 `core.session.read`이다. `screenNotices(kind, rows)`(`ui/sessions/screen-notices.js`)는 행을 종류의 입력에서 나눈다. `claude`는 `❯`로 시작하는 마지막 행의 위 규칙선 아래, `codex`는 `› `로 시작하는 마지막 행이다. 그 위 대화 행 중 `⚠`로 시작하는 행은 경고이며, 두 칸 들여 쓴 아래 행이 이어 가면 합친다. `codex`의 입력 아래 행 `⚠ <n> warnings · f2 to view`는 텍스트가 개수 `<n> warnings`를 말하는 경고다. 그것이 세는 경고는 codex의 경고 패널에 있고, 사람이 요청하면 `agents.session.warnings`가 읽는다([명령](#명령)). `claude`의 입력 아래 행, 곧 사람의 status line과 모드는 읽지 않는다. tracker는 각 알림을 화면이 처음 보인 시각과 함께 `system {subtype: "warning", text, data: {count}}`로 탭의 세션에 한 번 준다. `count`는 개수 행의 경고 수이고 경고는 `null`이므로, 페이지는 `count`가 수인 항목에서 패널 읽기를 내놓는다. 알림은 텍스트로, 개수 행은 개수로 이름 지어지므로 다시 그린 화면은 아무것도 되풀이하지 않고 새 개수는 새 경고다. 세션을 찾기 전에 화면이 보인 알림은 세션을 기다린다.

## 재개 액션

서비스는 자기가 따라간 에이전트 탭마다 마지막 세션, 곧 행의 `{kind, session, cwd, home}`을 기억하고 탭별로 프로젝트 데이터 `tab-sessions`에 두므로, 서비스를 다시 불러오거나 애플리케이션을 다시 시작한 뒤의 새 서비스가 자기가 시작하기 전에 에이전트가 끝난 탭의 세션을 찾는다. 프로젝트가 없는 창은 메모리에만 둔다. 레이아웃이 더 이상 탭을 담지 않으면 그 탭의 기록은 지운다. 서비스는 기록이 있는 탭마다 그 surface에서 `<plugin>.session`과 `<plugin>.actions`를 따른다(`<plugin>`은 탭의 plugin). 탭의 세션이 끝나면, 곧 `<plugin>.session`의 `exited`가 true이거나 소유 세션의 탭이면 `core.sessions`의 값이 그것을 더 이상 나열하지 않으면, 서비스는 탭의 `<plugin>.actions` 첫 값이 온 뒤에 `<plugin>.action.set`으로 label `재개`, owner `agents`의 액션 `agents.resume`을 둔다. 애플리케이션을 다시 시작한 뒤처럼 서비스보다 늦게 시작한 탭의 페이지는 그때에야 액션을 받기 때문이다. 페이지가 거부한 설정은 탭 세션의 다음 값에서 다시 둔다. 그 누름, 곧 서비스가 마지막으로 다룬 것보다 `seq`가 큰 `<plugin>.actions`의 누름은 `agents.session.resume {kind, session, cwd, home, tab}`으로 탭에서 기록의 세션을 재개한다([명령](#명령)). 서비스가 탭을 따르기 전에 온 첫 값의 누름은 다루지 않는다. 탭이 다시 돌면 서비스는 `<plugin>.action.clear`로 액션을 지운다. 실패는 서비스의 오류로 알린다.

## Mock

세션 테스트는 손으로 만든 답이 아니라 기록된 세션의 재생으로 돈다(`test/mock/`).

- `record/record.mjs <scenario> <timeline>`은 시나리오가 부르는 CLI를 새 프로젝트 폴더에서 자기 터미널(`record/pty.py`)로 돌리고 시나리오의 단계를 입력한다. 한 줄, 키, `working` 뒤 `done`, `error`, `idle` 보고에서 끝나는 턴 끝 대기, 종료, 새 시작이다. CLI가 홈, `/tmp` 아래 작업 폴더, 프로젝트에 하는 모든 변경을 일어난 순서대로 쓴다. 만든 폴더, 모드와 함께 만든 파일, 세션 파일에 덧붙인 줄, 다시 쓴 작은 파일의 텍스트, 지운 파일이다. Program Status Protocol 보고도 쓰며, 중계기는 soksak 터미널처럼 그 질의에 답한다. CLI가 열어 둔 파일은 감시가 쓰기마다 알리지 않으므로 100 ms마다 다시 읽는다. 질문은 `Esc to cancel`, `Enter to select`, `Press enter to continue` 같은 키 행을 그린 뒤에만, 화면이 그 pattern과 맞는 시나리오 답의 키로만 답한다. 시나리오의 답이 모르는 질문은 권한 요청이라도 기록을 멈추므로, 시나리오가 말하지 않은 키가 호출을 승인하거나 사람 대신 고르는 일이 없다(`record/answers.mjs`). CLI는 바뀐 칸만 다시 그리므로, 질문은 같은 크기의 터미널에 그린 지금의 화면에서 읽는다. 답한 뒤에는 화면에서 그 답이 가리킨 질문이 사라져야 하고, 키, 한 줄, 종료는 화면에 질문이 없을 때만 입력한다. 그렇지 않으면 기록을 멈춘다. 한 줄 뒤의 Enter는 화면이 그 줄을 다 그리고 잠시 지난 뒤에만 누른다. CLI가 줄과 함께 읽은 Enter는 붙여넣은 줄의 일부가 되어 아무것도 보내지 않기 때문이다. 턴 끝 대기에서 시간 안에 턴이 시작하지 않거나 끝나지 않으면 기록을 멈추고, 종료 뒤 끝나지 않는 프로그램도 기록을 멈춘다. 그래서 시나리오가 그리지 않은 세션에 다음 단계를 입력하지 않는다. 타임라인이 담은 각 답은 그 시나리오의 답의 키다.
- `agent.relay`가 true인 시나리오는 CLI를 `--settings`로 [중계](#중계)의 status line과 훅을 주고 `SOKSAK_CONFIG_DIR`을 둔 채 시작하므로, 중계가 soksak 안에서처럼 홈에 입력을 두고 타임라인은 그 파일을 순서대로 담는다. 타임라인은 더한 설정 없이 시나리오의 인자를 부른다. `scenarios/claude-relay.json`은 기본 권한 모드에서 권한 요청과 질문을 기록한다. `scenarios/claude-interrupt.json`과 `scenarios/codex-interrupt.json`은 에이전트가 호출을 돌리거나 생각하는 동안 한 번, 답을 쓰는 동안 한 번, 두 턴을 Escape로 중단한 뒤 턴이 끝나는 줄을 입력한다. `scenarios/claude-interrupt-early.json`은 중계와 함께, 모델이 답하기 전인 프롬프트 1.3초 뒤와 2.4초 뒤의 중단, 호출이 도는 프롬프트 8초 뒤의 중단을 기록한 뒤 턴이 끝나는 줄을 입력한다. `scenarios/codex-interrupt-early.json`은 프롬프트 0.2초 뒤와 0.8초 뒤에 두 턴을 중단한다. `scenarios/codex-error.json`은 계정이 제공하지 않는 모델로 Codex를 시작하므로, 그 한 턴은 오류로 끝난다. `scenarios/claude-error.json`은 존재하지 않는 모델로 Claude Code를 시작하므로, 그 한 요청은 거절된다.
- `record/clean.mjs <agent> <timeline>`은 기록된 세션의 항목만 남기고, 같은 시각 같은 홈에서 사람의 다른 세션이 바꾼 것을 버린다. 시나리오의 프롬프트와 호출, 그 결과는 남기고, 다른 텍스트는 글자마다 가린다. 모델의 답과 thinking, 설정, 지침, 도구와 스킬 목록, 계정 값, 사람의 훅이다. 중계된 입력에서는 이벤트 이름, 식별자, 모드, 모델, 폴더, 시나리오의 프롬프트를 남기고, 호출의 인자는 호출의 규칙대로 둔다. 프로젝트 폴더는 `{project-path}`와 `{project}`, 사람의 홈은 `{home}`이 된다. `codex`는 `session_meta`가 프로젝트 폴더를 부르는 스레드와 그 잠금, 그 스레드를 부르는 `history.jsonl`과 `session_index.jsonl`의 줄을 남기고, 호출의 코드는 남기되 모델이 서브에이전트, 목표, 계획에 준 말은 가리며, 서브에이전트의 프롬프트를 가리고, Claude Code가 `isApiErrorMessage` assistant 메시지로 쓰는 요청의 거절과 Codex가 쓰는 실패한 `task_complete`의 `error`는 남기며, 남긴 텍스트의 한글 글자를 가린다. 그 출력이 `timelines/<agent>.jsonl`이다.
- `record/screen.mjs <timeline.screen> <shown> <kept> [<bytes>]`는 `record.mjs`가 타임라인 옆에 쓴 터미널 기록을 녹화와 같은 크기의 터미널에서 재생하고, 녹화기의 답이 바꾸기 전 `shown`에 맞는 마지막 화면의 행을 출력한다. `bytes`가 있으면 녹화의 한 키 앞까지처럼 기록의 앞 bytes만 재생하고, 그 화면은 `shown`에 맞아야 한다. 프로젝트 폴더는 `{project-path}`가 되고, 사람의 hook 출력, 계정의 요금제, 모델의 글처럼 `kept`에 맞지 않는 행은 글자마다 가린다. `screens/claude-question.json`은 `scenarios/claude-question.json`의 AskUserQuestion 질문을, `screens/codex-approval.json`은 `scenarios/codex-approval.json`의 승인을 담고, 커서 목록의 선택지는 이 행들로 시험한다. 화면 `claude-input-*`와 `codex-input-*`는 `scenarios/claude-input-clear.json`, `claude-input-placeholder.json`, `codex-input-clear.json`, `codex-input-interrupt.json`의 입력 줄을 녹화의 각 Ctrl+U 앞뒤로 담고, `clear`의 시험은 그 순서대로 재생한다.
- `replay.mjs`는 타임라인의 항목을 순서대로 mock 홈에 적용하고, 터미널이 `core.grid`에 주듯 보고로부터 탭의 프로그램을 준다. Codex처럼 프로세스별 항목이 없는 CLI는 시작마다 mock 프로세스를 돌려, 그 시작이 만들거나 덧붙이는 잠금과 rollout을 열고 파일이 지워지거나 프로세스가 끝나면 닫는다. 그래서 `codex-locate`는 CLI의 파일처럼 그 프로세스의 파일을 읽는다. 프로세스는 항목이 지워질 때, 아니면 종료 다음 단계에서 끝난다.
- `window.mjs`는 mock 창이다. 재생이 CLI와 터미널을 맡고, 호스트는 mock 홈에서 프로그램 `session`을 돌리며, tracker와 세션 명령이 탭을 따라간다. `toPrompt`는 기록이 입력한 다음 줄까지 재생하고, `submit`은 그 줄을 `agents.session.submit`으로 입력한 뒤 답을 재생하며, tracker가 따라가는 변경은 watch를 거쳐 닿아야 한다.

