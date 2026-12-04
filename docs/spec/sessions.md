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
- `message {id, direction, channel, from, name, text, answers?}`: a message that another session sent to the session, with `channel` `session` for a message of another Claude session and `soksak` for a message of an agent of soksak, whose `answers` names the message that its report answers. A message that the session sends is a call of kind `message` with `message {channel, to, text}`: `SendMessage`, or a shell command `sok message send`. A request of the application is a `system` event `request`, and a notice of the delivery of a sent message is a `system` event `delivery` with `{to, delivered}`.
- `unknown {key}`: a record that the adapter does not know, counted in `state.unknown`.

`apply` refuses an event of another type with `session event <type> is not an event of the session model`.

The title of a session is the title of the person, then the title of the agent, then the name of the agent, then the first line of the first prompt, then the last name of the working folder.

## Claude

The adapter of `claude` (`ui/sessions/claude/records.js`) reads the records of a Claude Code session file. It keeps the names of the tool calls that it has read, because a result names only the identifier of its call. The records that hold no conversation, such as the snapshots of file history and the request records, give no event. A task starts at the result of a background shell command or a background agent and ends at its notification or at a stop; a file is recorded at the successful result of a call that writes it.

## Programs

A page reads no file, so the program `session` (`bin/session.mjs`, declared in `programs`) reads them:

- `session locate <pid> <home>` prints the session of the process `pid` in the home: `{pid, home, session, cwd, status, name, started, version, file}`, where `file` is the session file `<home>/projects/<folder>/<session>.jsonl`, or `null` when the home holds no entry of the process.
- `session read <file> <offset>` reads a session file that is not made yet as empty: a session file is made at the first prompt of its session, after the entry of its process. It prints the records of the session file from the byte offset, one per line, without the records and members that the model draws nothing of, then one line `{next, size, restarted}`. It stops at a complete line before 900000 bytes, below the output limit of a program run, and a last line without its newline is left for the next read. An offset past the end of a shorter file reads from the start and sets `restarted`.
- `session watch <root> <since>` exits when an entry of a process (`<home>/sessions/<pid>.json`), the session file of a running process or a session file of its subagents changed after `since`, milliseconds since the epoch, and else at the next such change; it prints `{changed, time}`. `root` is a home, or a folder of homes such as the folder of the account homes, whose homes it all follows.

## Homes

The homes of `claude` are `<HOME>/.claude` of the person, which the program `person-home` names, then the home of each account of the kind ([account homes](definitions.md#account-homes)). `locate` tries them in that order.

## Tracker

The running agents section follows each tab of `core.grid` whose program state names the app of an adapter, `claude-code` for `claude`, and has a process id (`ui/sessions/tracker.js`). For a new tab it locates the session of the process and reads its file to the end. A change of the program state of the tab reads the file again from the last offset, and a change of the session of the process, such as a cleared conversation, starts the new file from the start. While it follows a tab of a kind, the section also runs `session watch` for each root of the homes of the kind, the home of the person and the folder of the account homes, with the earliest start of its last reads as `since`, and reads every followed tab when the watch ends; so the answer that the program writes after it reports `done`, and the continued session that a new process names a moment after it starts, reach the row. A watch is cancelled when no tab of its kind is left, and the section runs no timer. A turn ends when the program state leaves `working`; when the tab is not the shown tab of its card at that moment, the session is unread until the tab is shown or `agents.session.seen {tab}` runs.

## Rows

A tab row of a followed session is named by the title of its session, with a slash drawn as the division slash, and keeps the icon of its program. Its end shows the state of the session: `응답 필요` while the program waits for the person, `작업 중` while it works, `새 응답` for an unread session and nothing while it rests. A row without a session keeps the program state at its end.

The state of a session is `waiting` for the program state `blocked`, `working` for `working`, `unread` for an unread session, else `idle`. The second line of a session is the wait message while it waits, the line of its last running call while it works, else the recap, the last answer or the last prompt.

The status `agents.session.list` holds one row for each followed tab, in the order the section first saw it: `{tab, kind, session, title, subtitle, state, cwd, branch, prs, unread, last, error}`, where `prs` holds `{url, number, repository}` and `error` is the text of the last failed read, or `null`.

## Commands

The running agents section serves these commands for the tabs that it follows:

- `agents.session.read {tab, from?, count?}` returns a page of the conversation: `{tab, kind, session, title, total, from, next, items, tools}`. `from` is an item index, default 0, and `count` is 1 to 1000, default 300; `tools` holds the calls of the items of the page and every running call.
- `agents.session.meta {tab}` returns the values of the panel and the status line of the session: place, environment, model, permission mode, context, cost, compactions, MCP servers, written files, pull requests, background tasks, the queued prompts of the person, the open turn, the number of turns, the recap and the counts of unknown records.
- `agents.session.submit {tab, text}` submits one line with `core.session.submit`.
- `agents.session.choices {tab}` reads the screen with `core.session.read` and returns the choices `{index, text, current}` of the cursor list that the program shows; a row of the list starts with `❯`, `›` or `>` at the cursor and in the same column at the other choices.
- `agents.session.answer {tab, index, text?}` reads the screen again, refuses a choice that the screen does not show or whose text differs from `text`, and types the arrow keys from the cursor to the choice and Enter with `core.session.input`.
- `agents.session.resume {kind, session, cwd, home}` opens an owned session of the terminal plugin of the setting `terminalPlugin` with the resume arguments of the kind, `claude --resume <session>`, in `cwd`, with `CLAUDE_CONFIG_DIR` set to `home` when it is not the default home of the person, and shows it in the current card.

A write goes through the terminal session of the tab, so `submit`, `choices` and `answer` need a tab that shows an owned session, such as one that a definition, a room or a resume opened; a tab of a terminal session of its own is refused with `tab <tab> shows no owned session, so the plugin cannot write to it; write in the tab`.

## Mock

The session tests run against the replay of a recorded session, not against answers made by hand (`test/mock/`):

- `record/record.mjs <scenario> <timeline>` runs the CLI that the scenario names in a terminal of its own (`record/pty.py`) in a new project folder and types the steps of the scenario: a line, keys, a wait for the end of a turn, an exit and a new start. It writes each change that the CLI makes to its home, to its task folder under `/tmp` and to the project, in the order in which it happens: a folder made, a file made with its mode, the lines appended to a session file, the text of a small file written again, a file removed. It also writes each report of the Program Status Protocol, which the relay answers as the terminal of soksak does. A file that the CLI keeps open is read again every 100 ms, because the watcher does not report each of its writes. A question that no answer of the scenario knows stops the recording, so no typed key chooses for the person.
- `record/clean.mjs <agent> <timeline>` keeps the entries of the recorded session and drops what other sessions of the person changed in the same home at that time. It keeps the prompts of the scenario, the calls and their results, and masks every other text letter by letter: the answers and the thinking of the model, the settings, the instructions, the listings of tools and skills, the account values and the hooks of the person. The project folder becomes `{project-path}` and `{project}`, and the home of the person `{home}`. `timelines/<agent>.jsonl` is its output.
- `replay.mjs` applies the entries of a timeline to a mock home in their order and gives the program of the tab from the reports, as the terminal gives `core.grid`.
- `window.mjs` is the mock window: the replay plays the CLI and its terminal, the host runs the program `session` on the mock home, and the tracker and the session commands follow the tab. `toPrompt` replays up to the next line that the recording typed, `submit` types it with `agents.session.submit` and replays the answer, and a change that the tracker follows must reach it through a watch.

