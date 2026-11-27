# Agent definitions and accounts

[한국어](definitions.ko.md)

The agents plugin stores three data keys (`plugin.json` `data`) in the stored form `{format, value}` that the workbench writes: `accounts` is a plugin key (`"scope": "plugin"`, [plugin data](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#plugin-data)), because an account is a login of a person that is the same in every project and in a window without a project, and `definitions` and `groups` are project keys ([project data](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#project-data)), because a definition names a working folder of its project. `accounts` and `definitions` have format 1, the default when omitted, and `groups` has format 2.

## Keys

- `accounts`: the accounts of the plugin in the form that core defines, an array of `{id, name, kind}` with the kind `claude` or `codex` ([accounts](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#accounts)). Core stores and checks the records and creates and removes the home of each account; the plugin reads them.
- `account-folder`: a plugin key, the absolute folder that holds the homes of the accounts, `<dataFolder>/accounts`, or `null` before the view `agents.definitions` first starts. The view stores it at its start when the stored value differs, because only a view of this plugin has the data folder of the plugin in its start values and the clubhouse room starts a member in the home of its account ([readers](#readers)).
- `definitions`: an object, default `{}`, of definition identifier to `{name, account, plugin, role, cwd}` with the optional members `maker` and `launch`. `name` is 1 to 40 characters; `account` names an account of `accounts`; `plugin` is the plugin that runs the session, the value of the setting `terminalPlugin` when the definition was made ([terminal plugin](#terminal-plugin)); `role` is the core role identifier, equal to the definition identifier; `cwd` is an absolute path. `maker`, when present, is the identifier of the maker group whose listing stored the definition ([makers](makers.md#listing)); a definition that the person defines has no `maker`, and defining an identifier again keeps its `maker`. `launch`, present exactly when `maker` is, is `{args, env}`: `args` an array of text and `env` an object of variable name, matching `^[A-Za-z_][A-Za-z0-9_]{0,127}$`, to text, the arguments and variables that the listing gives a session of the maker folder ([makers](makers.md#listing)). Changing a definition keeps its `launch`.
- `groups`: an object, default `{}`, of group identifier to `{name, members, leader}`. The identifier matches `^[a-z][a-z0-9-]{0,39}$`; `name` is 1 to 40 characters and unique among the groups; `members` is an array of definition identifiers, each in one group at most; `leader` is a member of the group, and `null` exactly when `members` is empty ([leader](#leader)). A group of another form, such as the format 1 form `{name, members}`, is refused with the identifier of the group and the members it found.

## Terminal plugin

The plugin requires a plugin of the category `terminal` ([plugin categories](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#plugin-categories)), declared as `requires` in `plugin.json`. Core does not load the plugin while no loaded and enabled terminal plugin exists. The setting `terminalPlugin` has the type `plugin`, the category `terminal` and no default. Its value is a terminal plugin that core lists; while no value is stored, core gives the value of the only terminal plugin of the window, and otherwise the person chooses one in the settings tab. A definition stores the value that is read when the definition is made, and a later change of the setting does not change the stored plugin of a definition.

## Leader

Each group has exactly one leader, a member of the group. A room that takes a group sends a message without a mention to the leader, so the leader is part of the group and not of a room. The first member that a group receives becomes its leader; the removal of the leader makes the first remaining member the leader, and the removal of the last member leaves `leader` `null`. `agents.group.leader {group, id}` makes the member `id` the leader of the group `group`; it is idempotent, and it refuses a group that is not stored with `group <group> is not defined` and an identifier that the group does not hold with `role <id> is not a member of group <group>`.

## Accounts created by a listing

When a maker group is listed ([makers](makers.md#listing)) and no account has the kind of an agent `cli`, the listing runs `core.accounts.add {plugin: "agents", name: <cli>, kind: <cli>}` and reads the accounts again before it stores a definition. A refusal of core, such as a name that an account of the other kind holds, fails the listing with its text. No other account is created by a listing.

## Account homes

An agent CLI keeps its login and settings in a configuration home, so two accounts of one CLI hold two logins only when each has its own home. The home of an account is `<account-folder>/<id>`, which core creates with the account and removes with it. `claude` reads its home from the variable `CLAUDE_CONFIG_DIR` and `codex` from `CODEX_HOME`, and the program of a kind is its name, `claude` or `codex`, which the `PATH` of the session resolves.

`plugin.json` declares `accounts` with the kinds `claude` (label `Claude Code`) and `codex` (label `Codex`) and the programs `account-status`, `account-login` and `account-logout`, `plugin:bin/account-status.mjs`, `plugin:bin/account-login.mjs` and `plugin:bin/account-logout.mjs` with the arguments `<kind> <home>`. Each program runs the documented commands of the CLI with the variable of the home set to the home, prints no secret and reads no file of a token:

- `account-status` prints `{login, until, usage}`. For `claude` it runs `claude auth status --json`, which exits 0 with `loggedIn` `true` and 1 with `loggedIn` `false`: `login` is `loggedIn` and `until` is `loginExpiresAt`. A `configDirectory` other than the home is an error that names both folders, because the CLI then reads another login. For `codex` it runs `codex login status`, whose exit status 0 is `true` and 1 is `false`, and `until` is `null`.
- `usage` of a logged-in `codex` account holds the windows `primary` and `secondary` of the request `account/rateLimits/read` of `codex app-server`, which the program sends after `initialize` on the standard input of the server; `used` is `usedPercent` and `resets` is `resetsAt` as an ISO 8601 text. `usage` of a `claude` account holds the windows `five_hour` and `seven_day` of `rate_limits` that the status line of the last session of the account received ([usage of claude](#usage-of-claude)), without a window whose `resets_at` has passed. A logged-out account has the usage `[]`.
- The label of a window is its length: `<n>시간` for a length of whole hours below a day and `<n>일` for whole days, so the windows of both CLIs have one form.
- `account-login` runs `claude auth login` or `codex login`, which opens the sign-in page in the default browser of the system, and exits with the status of the CLI; a signal that ends the program ends the CLI first. After a finished login of `claude` it writes the [shared settings](#shared-settings) of the home.
- `account-logout` runs `claude auth logout` or `codex logout`.
- Another exit status of a CLI is an error of the program with the last line of the error output of the CLI.

Reasons: the sign-in page opens in the browser of the system, as OAuth for native applications requires (RFC 8252: no embedded user agent for an authorization request), and soksak holds no token; neither CLI documents a usage command outside a session except the request of the codex app server, and the status line of claude is its documented interface for the limits.

### Usage of claude

The home receives the status line `plugin:bin/statusline.mjs` of the plugin through its shared settings. The program writes `rate_limits` of the JSON that Claude Code gives a status line to `<home>/soksak-usage.json`, as a new file with the mode `0600` that it renames over the path, then runs the status line command of the person, kept in `soksak-shared-settings.json` of the home, with the same input, and prints its output. A home whose session has not received a response yet has no usage.

### Shared settings

A home receives the settings of the person, so a member does not ask what the person already answered, such as the warning of the mode that bypasses permissions. `account-login` copies the keys of the settings file of the person, `$HOME/.claude/settings.json`, into `<home>/settings.json`, except the keys of authentication (`apiKeyHelper`, `awsAuthRefresh`, `awsCredentialExport`, `forceLoginMethod`, `forceLoginOrgUUID`) and each variable of `env` whose name contains `KEY`, `TOKEN`, `SECRET` or `PASSWORD`; `statusLine` of the home is the status line of the plugin. It keeps the copied values in `<home>/soksak-shared-settings.json` and replaces a key of the home only when the value of the person differs from the kept value, so a change made inside the home stays until the person changes that key; a key that the person removed is removed from the home when the home still holds the kept value. It writes each file as a new file with the mode `0600` that it renames over the path, writes nothing into `$HOME/.claude` and makes no link. A home of `codex` receives no settings. A settings file of the person that is absent is an empty set of settings; a file that is not a JSON object is refused with `account-login: <path> is not a JSON object`.

## Resolution

A definition's program and arguments are not stored. A reader resolves them from its account and the stored `account-folder`: `program` is `env` and `args` is `["<variable>=<account-folder>/<id>", <kind>, ...]`, so the CLI starts in the home of the account and uses its login. A definition with `launch` adds the entries of `launch.env`, sorted by name, as `<name>=<value>` after the home variable, and appends `launch.args`. A definition whose account is not defined, or a resolution while `account-folder` is `null`, is refused, not resolved to a default.

## Refusals

A reader refuses a stored value of another form with an error that names `agents project data`, the key and the rule: for example `agents project data definitions: definition <id> must have the members account, cwd, name, plugin and role, and maker with launch or neither`. No value is converted.

## Readers

The clubhouse room reads the keys `accounts`, `account-folder` and `definitions` through `runtime.data.get {key, plugin: "agents"}` (core F1075) and applies the resolution above. It holds a copy of the resolution rule because no clause lets a dependency import this plugin's module.

## Settings page

The plugin page of agents in the settings window shows the accounts through the declaration of core: the group 계정 with a row per account, its login and usage, and the buttons of core ([accounts](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#accounts)). The plugin has no settings view and no command or status of its own for an account.

## Controls and dialogs

The definitions section, named `혼` (souls) in the sidebar, lists the groups with their definitions. Its controls run declared commands, and the forms that add a group or a definition, or change one, are dialogs of the window (`dialogs` of `plugin.json`, [dialogs](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#dialogs)).

- The section declares the action `그룹 추가` with the icon `plus`, which core draws at the right end of the section header; it runs `agents.group.open`, which opens the dialog `group`. While there is no group the section shows the text `그룹이 없어요.` at its top.
- The group dialog has a name field, which holds `default` while no stored group is named `default` and is empty otherwise, and an add button. Enter in the field and the add button run `agents.group.add {name}`, which runs `agents.group.create {name}` and then closes the dialog with the identifier of the group. A name that a group already has is refused, and the dialog shows the refusal and stores nothing. A stored group is added and the dialog closes with the identifier of the group. `agents.group.create` and `agents.definition.define` and `agents.definition.change` on a dialog store and answer their caller with the identifier and leave the dialog open, because a close ends every call that waits on the dialog with `surface-closed`; only the add and save commands end the dialog, explicitly.
- The `+` at the right end of a group row (element `agents.definitions.add-definition`) runs `agents.definition.open {group}`, which opens the dialog `definition` without an identifier, to add a definition to the group.
- The icon of a definition row (element `agents.definitions.leader`) shows the robot emoji, or the icon of its program, and the star emoji (U+2B50) on the row of the leader of its group. A press on the icon runs `agents.group.leader {group, id}` with the group and the identifier of the row and selects no row, so a press on the icon of another member moves the star to it.
- A double click on a definition row runs `agents.definition.open {group, id}`, which opens the dialog `definition` with the identifier. The dialog shows the stored record and the role of `core.roles` with that identifier: the name, the account, the working folder, the role text, the Korean role text and the role files. Its save runs `agents.definition.change` and closes the dialog.
- The dialog `definition` has the fields name, account (a select of the stored accounts in the order of their names, each option labeled `<name> (<kind label>)`), working folder, role text, Korean role text and role files, one absolute path per line. Its save button runs `agents.definition.save {group, id, name, account, cwd, text, ko, files}`, where `id` is a new identifier made when the dialog opens; it runs `agents.definition.define`, or `agents.definition.change` for a stored definition, and then closes the dialog with the identifier. An account is chosen here and added, logged in to and removed in the [settings page](#settings-page).
- A refusal of a save or of an add is shown on the dialog page, its error display, with the text of the refusal, and recorded at that moment through `runtime.error`; the dialog stays open and the stored values are unchanged. Each field marks the save command with the parameter that it gives, so the fields are connected controls. The cancel button and Escape run `agents.dialog.cancel`, which closes the dialog without a change. A dialog page registers the cancel button, Escape and `agents.dialog.cancel` before every other start step, such as the read of its parameters, its composition and its stored values; a start step that fails is shown and recorded as a refusal, and the cancel button and Escape still close the dialog.

`agents.definition.change` runs the checks of `agents.definition.define`, requires the identifier to be a member of the group and a stored definition, redefines the role with `core.role.define` under the same identifier, and stores the name, the account and the working folder. The plugin, the maker and the launch of the record stay as they are.

The commands run in the document of the dialog that binds them, because a page runs only the commands it registers. The dialogs and the section share the rules in `ui/definition-commands.js`, and the pure rules of the forms are in `ui/dialog-rules.js`.
