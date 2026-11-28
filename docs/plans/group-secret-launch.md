# Group secret values at session launch

Status: proposal, awaiting review. No code is changed by this document.
Checklist: A75 (agents), with the terminal and vt sidecar changes listed in section 6.
Korean version: [group-secret-launch.ko.md](group-secret-launch.ko.md)

## 1. Problem

A maker group (docs/spec/makers.md) starts an agent CLI with environment variables. A variable that holds a secret, such as an API key,
must reach the CLI process and no other record. Today the definition launch (ui/definition-records.js, lines 101 to 110) passes every
`launch.env` entry as an argument of the program `env`, which puts the value into argv and into the tab parameters. Both leak the value:
argv is visible to other processes, and tab parameters are stored in the layout file (projects.json).

## 2. Decision basis

The secret is stored by core (docs/spec/settings.md#secret-settings) and read only by its consumer plugin through
`core.settings.secret.read {plugin, key}`. This proposal keeps that rule: agents is the only reader, and the value exists in memory
only between the read and the process start.

## 3. Value path

Each step names the data it carries. A step may carry only the data listed for it.

| Step | Holder | Carries | Stored | Leaves memory |
| --- | --- | --- | --- | --- |
| a. Read | agents page | the secret value, read with `core.settings.secret.read {plugin: "agents", key}` | nowhere | when the stage call returns |
| b. Stage | terminal view page (in memory) | variable names and values, under one handle | nowhere (page memory only) | on redeem, on expiry, or on page unload |
| c. Launch request | agents to core | program, args, role, and the handle (no value) | layout tab params | never holds a value |
| d. Redeem | terminal view page | the handle is looked up and deleted; the values pass to the sidecar open request | nowhere | after the open request is sent |
| e. Spawn | vt sidecar | the values as the environment of the child process only | child process environment | with the process |

### a. Read (agents)

- agents calls `core.settings.secret.read {plugin: "agents", key}` for each secret key of the group, at launch time only.
- The definition record stores the reference `{secret: "<key>"}` for the variable, never the value. The reference is what
  docs/spec/makers.md documents for `variables`.
- The read value is held only in the launch function and is dropped when the stage call returns.

### b. Stage (terminal)

- agents calls a new declared command of the terminal plugin (name fixed in the implementation unit) with
  `{variables: [{name, value}, ...]}`.
- The terminal view page keeps the variables in a map keyed by a handle. The handle is 128 random bits from `crypto.getRandomValues`.
- The command returns `{handle}` only. The handle carries no value and identifies nothing outside the page.
- An entry expires after 60 seconds if it is not redeemed. The expiry is a timer because no event source reports "staged and never
  redeemed"; the timer only removes memory and writes one status record when it fires.
- The stage command rejects a value that is not text, and rejects a variable name that is not a valid environment name, with an error
  that names the variable and never its value.

### c. Launch request (agents to core)

- agents calls `core.layout.open` for the terminal plugin with `params: {program, args, role, handle}`.
- The layout stores the params. It holds the handle only. A handle is useless after redeem or expiry, so a stored handle carries no secret.
- No value, no variable map, and no env list is placed in params.

### d. Redeem (terminal)

- At session start, `launchOf(tab.params)` (ui/terminal.js) reads `handle`. The terminal removes the entry from its map before it uses
  it, so one handle opens at most one session. A missing or expired handle is refused with the text `session handle is not staged`,
  and no session opens.
- The terminal builds `target = {program, args, env}` where `env` is the list of `{name, value}` from the entry.
- The open request sent through `viewSidecar.send` (ui/view-sidecar.js) carries `env`. The request body is the only place the value is
  sent to the sidecar.

### e. Spawn (vt sidecar)

- `open_launch` (vt-core/src/protocol.rs) accepts an optional `env` array of `{name, value}` with both members text. It refuses other
  shapes with an error that names the member and the index, never the value.
- `open_program` and `open_shell` (vt-core/src/pty.rs) receive the list and apply each entry with `CommandBuilder::env` on the one child.
  The service-level environment (`with_environment`) is not changed, so the value is never in a shared environment.
- The value is not placed in argv, not in the replay input, not in a trace file, and not in an error text.

## 4. Leak points and the rule for each

| Leak point | Rule | Check |
| --- | --- | --- |
| argv of the program | the value never reaches argv; the launch uses the env list | a Red test: the open body with env, read the child argv, value absent |
| tab params and layout (projects.json) | params hold the handle only | a test that the stored params after launch contain no variable value |
| status values | agents and terminal publish the launch as `pending` and `started` with no value | a test that scans every status value for the value |
| application log and diagnostic events | the stage command, the open request and its errors carry no value; sidecar error texts name the variable only | a test that scans the log after a launch for the value |
| command call record | the core command runtime must not record the parameters of the stage command | to verify before code: read the core call log path; if it records parameters, the stage command is declared with a parameter that is not logged (core change, separate unit) |
| sidecar trace (SOKSAK_VT_TRACE_DIR) | the trace writes the `env` member as a fixed mark, not its value | a test that a trace of an open with env does not contain the value |
| replay input and events | the open body is not a replay input | events.json has no event that carries the open body |
| project file of the definition | records hold `{secret: key}` only | a test that a saved definition holds no value |
| memory of the terminal page after launch | the entry is deleted on redeem; the page does not keep the list | a test that a second redeem of the handle is refused |

## 5. Residual exposure (decision needed)

- The child process environment is readable by processes of the same user. This is the same exposure as any environment variable set
  for a CLI. The exposure is accepted only if the lead agrees; the alternative is a program-specific file or stdin read, which the maker
  CLIs do not provide.
- The value stays in the child environment for the life of the process. It is not rewritten or removed by soksak.

## 6. Changed files

### plugins/agents (A75)

- ui/makers.js: `launchOf` resolves `{secret: key}` variables through `core.settings.secret.read` and returns the handle request.
- ui/definition-records.js: stores `{secret: key}` for secret variables; the program `env` route keeps only non-secret variables.
- ui/definitions.js: the launch command stages the values (command b) and opens with the handle (command c).
- docs/spec/makers.md and docs/spec/makers.ko.md: the secret variable form and the launch rule.
- docs/spec/definitions.md and docs/spec/definitions.ko.md: the stored form of a secret reference.
- docs/features.md and docs/features.ko.md: A75 rows.
- CHANGELOG.md and CHANGELOG.ko.md: one entry.
- tests of the agents launch (exact file names in the Red unit).

### plugins/terminal

- ui/terminal.js: `launchOf` reads `handle`; the redeem step; the open target carries `env`; the refusal for a missing handle.
- ui/session-handles.js (new): the one-time map, the 60 second expiry, and the stage function.
- ui/terminal-view.js: registers the stage command and passes the map to the session start (the view page owns the map).
- ui/view-sidecar.js: the open body includes `env`; the port itself is unchanged.
- plugin.json: declares the stage command.
- docs/spec/session-environment.md and docs/spec/session-environment.ko.md (new): the handle contract, the redeem rule and the leak rules.
- docs/features.md, docs/features.ko.md, CHANGELOG.md, CHANGELOG.ko.md.

### sidecars/vt (vt-alacritty and vt-core)

- sidecars/vt/vt-core/src/protocol.rs: `open_launch` parses `env`; the `open` handler passes it on; error texts name the variable only.
- sidecars/vt/vt-core/src/pty.rs: `open_shell` and `open_program` take the env list and apply it to the one child.
- sidecars/vt/vt-core/tests (new Red test file): spawn with env, argv and status checks, trace redaction.
- sidecars/vt/vt-alacritty/events.json: no change expected; confirmed by the events test.

### core (documentation only, owned by core)

- core docs/spec/agent-roles.md and its .ko.md: the `open` request gains `env` (section start-parameters, line 76 today).
- core docs/spec/settings.md and its .ko.md: the reader list, if the consumer rule needs the agents name.

## 7. Open checks before code

1. Read the core command call log and confirm whether it stores parameters. If it does, the stage command needs the unlogged
   declaration in section 4 before code.
2. Confirm that the sidecar trace writes request bodies. If it does, the `env` redaction is part of the vt unit.
3. Confirm that the runtime status path never copies a launch parameter into a status value.

## 8. Review requested

The lead reviews each leak point in section 4, the residual exposure in section 5, and the file list in section 6. Code starts after
approval.
