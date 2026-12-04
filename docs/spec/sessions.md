# Agent sessions

[한국어](sessions.ko.md)

An agent CLI that runs in a terminal tab writes its conversation to session files in its home. The plugin reads those files for each agent tab of the window, so the running agents section names a tab by the title of its session and shows what the session does, whichever way the CLI was started: by a definition, by a room or by a person in a shell. The plugin writes no file of the CLI, and the terminal stays the only writer of the session.

## Model

The session model (`ui/sessions/model.js`) is the same for every agent kind. An adapter of a kind turns each record of a session file into events, and `apply` folds the events into one plain state object:

- `title {source, text}`: `person` for the title that the person gave, `agent` for the title that the agent gave, `name` for the name of the agent of the session.
- `place {cwd, branch}`, `environment {cwd, isGitRepo, isWorktree, directories}`, `model {model}`, `mode {mode}` for the permission mode.
- `user {id, text, command?, images?}`: a prompt of the person, a command such as `/model`, or a shell line (`command` `!`).
- `assistant {block, id, text, durationMs?}` with `block` `text` or `thinking`.
- `tool.call {id, name, kind, input}` and `tool.result {id, state, result}`. `kind` is one of `bash`, `read`, `edit`, `search`, `web`, `mcp`, `agent`, `todo`, `plan`, `question`, `message`, `skill` and `other`; `state` is `done`, `failed`, `stopped` or `denied`, and a call without a result is `running`.
- `turn.end {durationMs}`, `system {subtype, text, data}` for compaction (`compact`), the recap of a session (`recap`), a command output, a notice, an error, a scheduled run, a hook error, the plan mode and a goal.
- `queue {op, text}` with `op` `enqueue`, `dequeue`, `remove` or `clear`: the prompts that wait for the end of a turn. An entry may be queued without its text; a removal takes the entry with its text, else an entry without one.
- `task {id, taskKind, description, state, output}`: a background task, `bash` or `agent`, `running`, `completed`, `failed` or `stopped`.
- `file {path, op}` for each file that a call of the session created or changed, `pr {url, number, repository}` for each pull request of the session.
- `connectors {pending, failed, connected}`: the MCP servers of the session.
- `cost {cost}` and `context {context}`: the cost and line counts of the session, and the input tokens of its last request.
- `unknown {key}`: a record that the adapter does not know, counted in `state.unknown`.

`apply` refuses an event of another type with `session event <type> is not an event of the session model`.

The title of a session is the title of the person, then the title of the agent, then the name of the agent, then the first line of the first prompt, then the last name of the working folder.

## Claude

The adapter of `claude` (`ui/sessions/claude/records.js`) reads the records of a Claude Code session file. It keeps the names of the tool calls that it has read, because a result names only the identifier of its call. The records that hold no conversation, such as the snapshots of file history and the request records, give no event. A task starts at the result of a background shell command or a background agent and ends at its notification or at a stop; a file is recorded at the successful result of a call that writes it.

## Programs

A page reads no file, so the program `session` (`bin/session.mjs`, declared in `programs`) reads them:

- `session locate <pid> <home>` prints the session of the process `pid` in the home: `{pid, home, session, cwd, status, name, started, version, file}`, where `file` is the session file `<home>/projects/<folder>/<session>.jsonl`, or `null` when the home holds no entry of the process.
- `session read <file> <offset>` prints the records of the session file from the byte offset, one per line, without the records and members that the model draws nothing of, then one line `{next, size, restarted}`. It stops at a complete line before 900000 bytes, below the output limit of a program run, and a last line without its newline is left for the next read. An offset past the end of a shorter file reads from the start and sets `restarted`.
- `session wait <file> <offset>` exits when the size of the file differs from the offset or the file is gone.

## Homes

The homes of `claude` are `<HOME>/.claude` of the person, which the program `person-home` names, then the home of each account of the kind ([account homes](definitions.md#account-homes)). `locate` tries them in that order.

## Tracker

The running agents section follows each tab of `core.grid` whose program state names the app of an adapter, `claude-code` for `claude`, and has a process id (`ui/sessions/tracker.js`). For a new tab it locates the session of the process and reads its file to the end. A change of the program state of the tab reads the file again from the last offset, and a change of the session of the process, such as a cleared conversation, starts the new file from the start; the section runs no timer. A turn ends when the program state leaves `working`; when the tab is not the shown tab of its card at that moment, the session is unread until the tab is shown or `agents.session.seen {tab}` runs.

## Rows

A tab row of a followed session is named by the title of its session, with a slash drawn as the division slash, and keeps the icon of its program. Its end shows the state of the session: `응답 필요` while the program waits for the person, `작업 중` while it works, `새 응답` for an unread session and nothing while it rests. A row without a session keeps the program state at its end.

The state of a session is `waiting` for the program state `blocked`, `working` for `working`, `unread` for an unread session, else `idle`. The second line of a session is the wait message while it waits, the line of its last running call while it works, else the recap, the last answer or the last prompt.

The status `agents.session.list` holds one row for each followed tab, in the order the section first saw it: `{tab, kind, session, title, subtitle, state, cwd, branch, prs, unread, last, error}`, where `prs` holds `{url, number, repository}` and `error` is the text of the last failed read, or `null`.
