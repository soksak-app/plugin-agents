// Checks the declarations of plugin.json and package.json, and the files that they name, with literal expectations.
// The application validates plugin.json at installation; this test checks the declaration against the manifest rules of
// core docs/spec/plugins.md (plugin.json table, sections and extension points) without reading core.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { accountFolderOf, homeOf } from "../ui/accounts.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const exists = (path) => existsSync(new URL(`../${path}`, import.meta.url));
const manifest = JSON.parse(read("plugin.json"));
const pkg = JSON.parse(read("package.json"));

// The members that the manifest of this plugin declares. A member that core lists later is added here with its test.
const DECLARED_MEMBERS = ["id", "name", "description", "maker", "sections", "service", "dialogs", "requires", "settings", "extends", "data", "accounts", "programs", "exposes"];

test("plugin.json declares only the members of this skeleton, which include accounts and no settingsView", () => {
  assert.deepEqual(Object.keys(manifest).sort(), [...DECLARED_MEMBERS].sort());
  assert.equal(manifest.settingsView, undefined, "plugin.json declares settingsView");
});

test("plugin.json declares the identifier agents and a description of one to two hundred characters", () => {
  assert.equal(manifest.id, "agents");
  assert.match(manifest.id, /^[a-z][a-z0-9-]*$/);
  assert.equal(manifest.name, "에이전트");
  assert.ok(manifest.description.length >= 1 && manifest.description.length <= 200, "description length is outside 1 to 200");
});

test("plugin.json declares the running agents and the agent definitions as view sections, the definitions without section actions, and no accounts section", () => {
  assert.deepEqual(manifest.sections, [
    {
      id: "agents.running",
      name: "실행 중인 에이전트",
      composition: { kind: "view", page: "ui/running.html" },
      height: "fill",
    },
    {
      id: "agents.definitions",
      name: "혼",
      composition: { kind: "view", page: "ui/definitions.html" },
      height: "fill",
    },
  ]);
});

// The button 그룹 추가 is drawn by the page as the element agents.definitions.add-group, which runs agents.group.open (A81,
// docs/spec/definitions.md#controls-and-dialogs).
test("plugin.json declares the element agents.definitions.add-group, which the page registers for the button 그룹 추가", () => {
  assert.ok(manifest.exposes.element.some((entry) => entry.name === "agents.definitions.add-group"), "agents.definitions.add-group is not declared");
});

// The button 세션 중계 of the running agents section opens the relay dialog (docs/spec/sessions.md#relay), whose button and cancel are elements.
test("plugin.json declares the elements agents.running.relay, agents.relay-dialog.apply and agents.relay-dialog.cancel", () => {
  for (const name of ["agents.running.relay", "agents.relay-dialog.apply", "agents.relay-dialog.cancel"]) {
    assert.ok(manifest.exposes.element.some((entry) => entry.name === name), `${name} is not declared`);
  }
});

test("every section id starts with the plugin id and is unique, and every height is fill or a positive integer", () => {
  const ids = manifest.sections.map((section) => section.id);
  assert.equal(new Set(ids).size, ids.length, "a section id repeats");
  for (const section of manifest.sections) {
    assert.ok(section.id.startsWith(`${manifest.id}.`), `${section.id} does not start with ${manifest.id}.`);
    assert.ok(section.height === "fill" || (Number.isInteger(section.height) && section.height > 0), `${section.id} height`);
    for (const refused of ["status", "module", "fill"]) assert.equal(section[refused], undefined, `${section.id} declares ${refused}`);
  }
});

// A view page begins with a doctype and holds no import map (core docs/spec/plugin-processes.md, rule 4); the host inserts the map.
test("each section page of plugin.json exists, begins with a doctype and holds no import map", () => {
  for (const section of manifest.sections) {
    const page = section.composition.page;
    assert.ok(exists(page), `${page} does not exist`);
    assert.match(read(page), /^<!doctype html>/i, `${page} has no doctype at its start`);
    assert.doesNotMatch(read(page), /<script\b[^>]*\btype\s*=\s*["']?importmap\b/i, `${page} holds an import map`);
  }
});

// The dialogs of the definitions section (A28, A31): each dialog is a page of the release, which the view opens with runtime.dialog.open.
// No dialog runs a login, so no dialog declares a region (docs/spec/definitions.md#settings-page).
test("plugin.json declares the dialogs group, definition and relay as dialog pages of the release, without regions", () => {
  assert.deepEqual(manifest.dialogs, {
    group: { page: "ui/group-dialog.html" },
    definition: { page: "ui/definition-dialog.html" },
    relay: { page: "ui/relay-dialog.html" },
  });
  for (const dialog of Object.values(manifest.dialogs)) {
    assert.ok(exists(dialog.page), `${dialog.page} does not exist`);
    assert.match(read(dialog.page), /^<!doctype html>/i, `${dialog.page} has no doctype at its start`);
  }
});

// The elements, statuses and commands of the removed settings view, the account commands and the status of the definition dialog
// accounts are absent: the settings tab draws the accounts through the declaration of core (docs/spec/definitions.md#settings-page).
test("plugin.json declares no status, element or command named agents.settings.*, agents.account.* or agents.definition-dialog.accounts", () => {
  const names = [
    ...manifest.exposes.status.map((entry) => entry.name),
    ...manifest.exposes.element.map((entry) => entry.name),
    ...manifest.exposes.commands.map((entry) => entry.name),
  ];
  assert.deepEqual(names.filter((name) => /^agents\.(settings|account)\./.test(name) || name === "agents.definition-dialog.accounts"), []);
});

test("plugin.json declares no surface, host page, state module or contribution yet", () => {
  for (const member of ["surface", "host", "hostOperations", "state", "contributes"]) {
    assert.equal(manifest[member], undefined, `plugin.json declares ${member}`);
  }
});

// The project data of the definitions section: the groups, one value per key (docs/spec/plugins.md#project-data, A4).
// The plugin requires a terminal plugin by its category (A71, core docs/spec/plugins.md#plugin-categories).
test("plugin.json requires the plugin category terminal and no other category", () => {
  assert.deepEqual(manifest.requires, ["terminal"]);
  assert.equal(manifest.categories, undefined, "plugin.json declares categories");
});

// The setting that names the plugin of each definition (A5, A71): a choice among the terminal plugins of core, with no default
// (docs/spec/plugins.md#plugin-categories).
test("plugin.json declares the setting terminalPlugin as a plugin of the category terminal, with no default", () => {
  const items = manifest.settings.flatMap((page) => page.sections.flatMap((section) => section.items));
  assert.equal(items.length, 1);
  assert.deepEqual({ component: items[0].component, key: items[0].key, category: items[0].category, default: items[0].default },
    { component: "Select", key: "terminalPlugin", category: "terminal", default: undefined });
  assert.equal(items[0].label, "터미널 플러그인");
  assert.equal(items[0].description, "에이전트 정의가 세션을 여는 터미널 플러그인. 새 정의는 이 값을 plugin으로 저장한다.");
});

// accounts is a plugin key, the same in every project and in a window without a project (A60, docs/spec/definitions.md#keys).
test("plugin.json declares the project data keys tab-sessions, groups of format 2 and definitions and the plugin keys accounts, account-folder and providers, whose defaults are empty", () => {
  assert.deepEqual(manifest.data, {
    "tab-sessions": { schema: { type: "object" }, default: {} },
    groups: { schema: { type: "object" }, default: {}, format: 2 },
    definitions: { schema: { type: "object" }, default: {} },
    accounts: { schema: { type: "array" }, default: [], scope: "plugin" },
    "account-folder": { schema: { type: ["string", "null"] }, default: null, scope: "plugin" },
    providers: { schema: { type: "array" }, default: [], scope: "plugin" },
  });
});

// The accounts of the plugin: the kinds of the agent CLIs and the programs that the settings tab runs for each account
// (docs/spec/definitions.md#settings-page, docs/spec/definitions.md#account-homes).
test("plugin.json declares the accounts of the kinds claude and codex with the programs status, login and logout", () => {
  // The custom providers are compared in test/providers.test.mjs.
  const { providers, ...accounts } = manifest.accounts;
  assert.ok(providers.length > 0);
  assert.deepEqual(accounts, {
    kinds: [{ value: "claude", label: "Claude Code" }, { value: "codex", label: "Codex" }],
    programs: { status: "account-status", login: "account-login", logout: "account-logout" },
  });
});

// The command that the definitions section runs to create an empty group (A4). Its parameters are the name only; the
// identifier is made by the page and returned in the result.
test("plugin.json declares no sidecar, because a maker group writes no file into the project (A37)", () => {
  assert.equal(Object.hasOwn(manifest, "dependencies"), false);
});

test("plugin.json declares the commands agents.group.create, agents.definition.define, agents.definition.remove, agents.running.select, agents.session.seen, the session read, meta, submit, choices, answer, respond, draft, interrupt, clear, resume, history, relay and relay.open commands, agents.session.start, agents.definition.launch, agents.session.end and agents.session.show with their parameters and results", () => {
  assert.deepEqual(manifest.exposes.commands, [
    {
      name: "agents.group.create",
      description: "Creates an empty group of the project with the given name and returns its identifier. A name that a group of the project already has is refused.",
      params: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      result: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
    {
      name: "agents.definition.define",
      description: "Defines a definition in a group: checks the group, the membership and the account, defines the role with core.role.define, then stores the definition with the plugin of the setting terminalPlugin and adds its identifier to the members of the group. The files are the absolute paths, one per line; cwd is an absolute path. Returns the identifier.",
      params: { type: "object", properties: { group: { type: "string" }, id: { type: "string" }, name: { type: "string" }, account: { type: "string" }, cwd: { type: "string" }, text: { type: "string" }, ko: { type: "string" }, files: { type: "string" } }, required: ["group", "id", "name", "account", "cwd", "text", "ko", "files"] },
      result: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
    {
      name: "agents.definition.change",
      description: "Changes the definition with the identifier, which is a member of the group: checks the group, the membership, the account and the record with the same rules as agents.definition.define, redefines the role with core.role.define under the same identifier, then stores the name, the account and the cwd. The plugin and the maker of the record stay as they are. The files are the absolute paths, one per line; cwd is an absolute path. Returns the identifier.",
      params: { type: "object", properties: { group: { type: "string" }, id: { type: "string" }, name: { type: "string" }, account: { type: "string" }, cwd: { type: "string" }, text: { type: "string" }, ko: { type: "string" }, files: { type: "string" } }, required: ["group", "id", "name", "account", "cwd", "text", "ko", "files"] },
      result: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
    {
      name: "agents.definition.open",
      description: "Opens the definition dialog of the window for the group. Without id the dialog adds a definition to the group; with id it shows the stored definition and its role for changing. The definitions section serves it, because a dialog opens from a page that presents.",
      params: { type: "object", properties: { group: { type: "string" }, id: { type: "string" } }, required: ["group"] },
      result: { type: "null" },
    },
    {
      name: "agents.definition.remove",
      description: "Removes a definition from a group: removes the role with core.role.remove, then removes the definition and its identifier from the members of the group.",
      params: { type: "object", properties: { group: { type: "string" }, id: { type: "string" } }, required: ["group", "id"] },
      result: { type: "null" },
    },
    {
      name: "agents.running.select",
      description: "Selects the tab of a running agent in the window, the tab that the row of the running agents section names.",
      params: { type: "object", properties: { tab: { type: "string" } }, required: ["tab"] },
      result: { type: "null" },
    },
    {
      name: "agents.session.seen",
      description: "Marks the session of the tab seen, so its row no longer shows a new answer. A page that shows the session of the tab, such as a tab of another plugin, runs it while the person sees the session. A tab whose session the service does not follow is refused.",
      params: { type: "object", properties: { tab: { type: "string" } }, required: ["tab"] },
      result: { type: "null" },
    },
    {"name": "agents.session.read", "description": "Returns a page of the conversation of the session of a followed tab from the item index from (default 0), at most count items (default 300, at most 1000): {tab, kind, session, title, generation, total, from, next, items, tools}, where tools holds the calls of the items of the page and every running call. The items only grow while generation stays; a reader that reads another generation reads the items again from 0. The rules are in docs/spec/sessions.md#commands.", "params": {"type": "object", "properties": {"tab": {"type": "string"}, "from": {"type": "integer"}, "count": {"type": "integer"}}, "required": ["tab"]}, "result": {"type": "object"}},
    {"name": "agents.session.meta", "description": "Returns the meta values of the session of a followed tab, with read, whether the session file of the tab is read; before it is, the values are those of a session without records and wait still holds the question box of the screen, such as the trust question of a new claude: its kind, session and home, which agents.session.resume takes, its place, environment, model, permission mode, context, cost, compactions, MCP servers, written files, pull requests, background tasks, queued prompts, turn, recap, the relayed status line values, the counts of unknown records, and wait: what the session waits for, the relayed wait with the question box that the screen of the tab shows, {kind, tool, message, title, question, lines, choices: [{index, text, current, amend, stays?}], input, form, links, actions: [{action, key, label}]}, form being the fields of a form that an MCP server asks and links the addresses of the box, and input, the input line that the screen draws, {text}, or null while it shows a question or no input line, or null; and screenError, the refusal of the read of the screen of the tab, such as a tab without a mounted surface, or null. The rules are in docs/spec/sessions.md#commands.", "params": {"type": "object", "properties": {"tab": {"type": "string"}}, "required": ["tab"]}, "result": {"type": "object"}},
    {"name": "agents.session.submit", "description": "Submits the text as one line to the session of the tab and answers whether the agent took it: refuses a screen that shows a question or no input line, clears an input line that holds other text, such as a prompt recalled with Up, as agents.session.clear does, pastes the line, waits until the input line draws it and types Enter, with core.session.input for the owned session that the tab shows, else with <plugin>.input of the terminal plugin of the setting terminalPlugin on the surface of a tab of that plugin. Returns {tab, taken: true} when the session gives the line as a prompt after Enter (the relayed prompt, a prompt of the session file or the rollout, a prompt that claude queued), or a command line that starts with / leaves the input line; {tab, taken: true, screen: {title, question}} when the CLI shows a box or another screen in place of the input line after a command line, such as the panel of /status; {tab, taken: false, reason} when a report of the program state after Enter is idle and a read of the screen after it still shows the line. After a line that is not a command, a box or another screen in place of the input line refuses the command, naming the screen, once a report after Enter is idle, and a question box drawn after Enter while a report after Enter is blocked, such as a permission question, answers {tab, taken: true, screen}. Waits on the changes of the screen and of the program state of the tab and on the prompts that the tracker reads, with no interval. For a tab of an owned session it needs runtime.session.watch of core 0.0.76 (F1873) and is refused before any key without it. Another tab and a text with CR or LF are refused. The rules are in docs/spec/sessions.md#commands.", "params": {"type": "object", "properties": {"tab": {"type": "string"}, "text": {"type": "string"}}, "required": ["tab", "text"]}, "result": {"type": "object", "properties": {"tab": {"type": "string"}, "taken": {"type": "boolean"}, "reason": {"type": "string"}, "screen": {"type": "object", "properties": {"title": {"type": ["string", "null"]}, "question": {"type": ["string", "null"]}}, "required": ["title", "question"]}}, "required": ["tab", "taken"]}},
    {"name": "agents.session.choices", "description": "Reads the screen of the session of the tab, with core.session.read for the owned session that the tab shows, else with <plugin>.screen.rows of the terminal plugin of the setting terminalPlugin on the surface of a tab of that plugin, and returns the choices {index, text, current} of the cursor list nearest the bottom of the screen, or none. Another tab is refused.", "params": {"type": "object", "properties": {"tab": {"type": "string"}}, "required": ["tab"]}, "result": {"type": "array", "items": {"type": "object"}}},
    {"name": "agents.session.answer", "description": "Selects the choice index of the cursor list that the session of the tab shows: reads the screen again, refuses a choice that the screen does not show or whose text differs from text when text is given, then types the arrow keys and Enter with core.session.input, or for a tab of the terminal plugin of the setting terminalPlugin with <plugin>.input on its surface. Returns {index, text}.", "params": {"type": "object", "properties": {"tab": {"type": "string"}, "index": {"type": "integer"}, "text": {"type": "string"}}, "required": ["tab", "index"]}, "result": {"type": "object"}},
    {"name": "agents.session.respond", "description": "Answers the question that the session of the tab shows, as the person answers it in the terminal: choose {index, text?} selects a choice; amend {index, text} answers a choice that takes a text with it, through Tab and its field for claude and, for the choice of codex that declines and asks what to do instead, by choosing it and submitting the text as the next prompt; text {text, index?} types the text into the field Type something. of a question of claude; form {values, submit} fills the form that an MCP server asks through elicitation, values mapping the labels of its fields to a text or a boolean, and presses accept or decline; cancel types Esc and key {key} a key that the row of keys of the question names. expect {title, question} refuses another question than the one the reader drew. Every action but key waits until the question is gone, on the changes of the screen of the tab, with no interval. Reads and writes the screen as agents.session.answer does and refuses a tab like it. Returns {tab, action, done, screen: {title, question}}, and for form values, the text that each filled field showed when the form took it, read from the screen: for codex each field before the Enter that takes it, for claude every field before Accept; the values that the MCP server received are not on the screen. Its progress shows in agents.command.progress while it runs. For a tab of an owned session it needs runtime.session.watch of core 0.0.76 (F1873) and is refused before any key without it. The rules are in docs/spec/sessions.md#commands.", "params": {"type": "object", "properties": {"tab": {"type": "string"}, "action": {"type": "string", "enum": ["choose", "amend", "text", "form", "cancel", "key"]}, "index": {"type": "integer"}, "text": {"type": "string"}, "key": {"type": "string"}, "values": {"type": "object"}, "submit": {"type": "string", "enum": ["accept", "decline"]}, "expect": {"type": "object", "properties": {"title": {"type": ["string", "null"]}, "question": {"type": ["string", "null"]}}}}, "required": ["tab", "action"]}, "result": {"type": "object", "properties": {"tab": {"type": "string"}, "action": {"type": "string"}, "done": {"type": "boolean"}, "screen": {"type": "object", "properties": {"title": {"type": ["string", "null"]}, "question": {"type": ["string", "null"]}}, "required": ["title", "question"]}, "values": {"type": "object"}}, "required": ["tab", "action", "done", "screen"]}},
    {"name": "agents.session.draft", "description": "Replaces the text of the input line of the agent CLI of the tab with text without submitting it, so a page and the terminal share one draft: refuses a screen that shows a question or no input line and, with expect {text}, a line that no longer reads expect.text; clears the line as agents.session.clear does, pastes text with bracketed paste, which keeps its line breaks, and waits until the screen draws the line reading text, its line breaks and runs of spaces read as one space. Returns {tab, text}. For a tab of an owned session it needs runtime.session.watch of core 0.0.76 (F1873) and is refused before any key without it. The rules are in docs/spec/sessions.md#commands.", "params": {"type": "object", "properties": {"tab": {"type": "string"}, "text": {"type": "string"}, "expect": {"type": "object", "properties": {"text": {"type": "string"}}}}, "required": ["tab", "text"]}, "result": {"type": "object", "properties": {"tab": {"type": "string"}, "text": {"type": "string"}}, "required": ["tab", "text"]}},
    {"name": "agents.session.interrupt", "description": "Stops the running turn of the agent session of the tab: types Escape, as the person presses it in the terminal, into the owned session that the tab shows with core.session.input, else with <plugin>.input of the terminal plugin of the setting terminalPlugin on the surface of a tab of that plugin. Returns {tab}.", "params": {"type": "object", "properties": {"tab": {"type": "string"}}, "required": ["tab"]}, "result": {"type": "object"}},
    {"name": "agents.session.clear", "description": "Clears the input line of the agent CLI of the tab, such as the prompt that claude puts back into it after an interrupt: reads the screen as agents.session.choices does, finds the input line of the kind of the tab (claude or codex), and when it is not empty and not the placeholder of an empty line types Ctrl+U, or Ctrl+C for a codex line of several lines, each key after the program drew the line that the key before changed, until the line reads empty. A line that Ctrl+U leaves as it is is the placeholder of an empty line. For a tab of an owned session it needs runtime.session.watch of core 0.0.76 (F1873) and is refused before any key without it. Refuses a tab like the other write commands, a tab that runs no agent CLI of a known kind, a screen that shows a list or no input line, and a line that still reads text. Returns {cleared, text} with the removed text.", "params": {"type": "object", "properties": {"tab": {"type": "string"}}, "required": ["tab"]}, "result": {"type": "object"}},
    {"name": "agents.session.warnings", "description": "Reads the warnings of the warnings panel of the codex of the tab, as the person reads them: reads the screen as agents.session.choices does, types F2, which opens the panel over the input line, reads each warning of the panel, moving with the arrow keys, and types F2 again, which closes the panel; then waits until the screen shows the input line with the text that it showed before; each key waits for the draw of its screen. Escape and k, which dismiss or keep a warning, are never typed. Refuses a tab like the other write commands, a tab that runs no codex, a program that works or waits, a screen without the input line of codex, a panel that F2 does not draw and a screen that does not come back to its input line. Returns {tab, warnings: [{index, category, text}]}. For a tab of an owned session it needs runtime.session.watch of core 0.0.76 (F1873) and is refused before any key without it. The rules are in docs/spec/sessions.md#commands.", "params": {"type": "object", "properties": {"tab": {"type": "string"}}, "required": ["tab"]}, "result": {"type": "object", "properties": {"tab": {"type": "string"}, "warnings": {"type": "array", "items": {"type": "object", "properties": {"index": {"type": "integer"}, "category": {"type": ["string", "null"]}, "text": {"type": "string"}}, "required": ["index", "category", "text"]}}}, "required": ["tab", "warnings"]}},
    {"name": "agents.session.resume", "description": "Resumes a past session of the kind in the terminal plugin of the setting terminalPlugin: without tab, opens a tab of the plugin in the current card whose program runs the resume arguments of the kind in the folder cwd, through /usr/bin/env with the home variable when home is not the default home of the person, and the tab owns its terminal session, so the session ends when the tab closes; with tab, types the command line cd <cwd> && <program> <args> of the same resume at the prompt of the shell of that tab, whose agent ended, so the tab follows the resumed session; a tab whose session ended with its agent starts the resume in the same tab, a tab of the terminal plugin with <plugin>.session.restart {program, args, directory}, and the tab of an owned session that the service started with a new owned session of its definition with the resume arguments, which the tab shows with <plugin>.session.restart {session}; refuses a tab that runs an agent, a program that works or waits and a shell that runs a command. Returns {card, tab}.", "params": {"type": "object", "properties": {"kind": {"type": "string"}, "session": {"type": "string"}, "cwd": {"type": "string"}, "home": {"type": "string"}, "tab": {"type": "string"}}, "required": ["kind", "session", "cwd", "home"]}, "result": {"type": "object"}},
    {"name": "agents.session.history", "description": "Returns the past sessions of the homes of the kind (default claude), newest first, without the sessions of the followed tabs: {sessions, next}, each session {kind, home, session, file, cwd, title, prompt, last, size}, at most limit (1 to 50, default 50) whose session file changed before the time before (milliseconds, default 0 for now); next is the before of the next page, or null. The rules are in docs/spec/sessions.md#past-sessions.", "params": {"type": "object", "properties": {"kind": {"type": "string"}, "limit": {"type": "integer"}, "before": {"type": "integer"}}}, "result": {"type": "object", "properties": {"sessions": {"type": "array", "items": {"type": "object"}}, "next": {"type": ["integer", "null"]}}, "required": ["sessions", "next"]}},
    {"name": "agents.session.relay", "description": "Reads, installs or removes the relay in the claude home of the person with the program relay-install: install keeps the status line of the person and adds the status line and the hooks of the plugin, remove puts the settings back. install and remove change the settings of the person, so they are refused without confirm true, which a caller sends only after the person agreed. Returns {home, installed}. The rules are in docs/spec/sessions.md#relay.", "params": {"type": "object", "properties": {"action": {"type": "string", "enum": ["state", "install", "remove"]}, "confirm": {"type": "boolean"}}, "required": ["action"]}, "result": {"type": "object", "properties": {"home": {"type": "string"}, "installed": {"type": "boolean"}}, "required": ["home", "installed"]}},
    {"name": "agents.session.relay.open", "description": "Opens the relay dialog of the window, which shows whether the claude home of the person relays its sessions and whose button installs or removes the relay with agents.session.relay and confirm true. The running agents section serves it, because a dialog opens from a page that presents.", "params": {"type": "object", "properties": {}}, "result": {"type": "null"}},
    {
      name: "agents.session.start",
      description: "Opens the owned session of a definition of the group, or of the leader of the group without a definition, with the input of its CLI. Sends the message as its first input when it is given, once the screen shows the empty input line of the CLI, and answers after a report of the program state after it is working or blocked; a CLI that stays idle with the message, a question before the input line and an ended session fail the command. The options acceptAll, agent and resume add to the arguments of the session. Returns the session. The rules are in docs/spec/definitions.md#soul-sessions.",
      params: { type: "object", properties: { group: { type: "string" }, definition: { type: "string" }, project: { type: "string" }, message: { type: "string" }, acceptAll: { type: "boolean" }, agent: { type: "string" }, resume: { type: "array", items: { type: "string" } } }, required: ["group", "project"] },
      result: { type: "object", properties: { session: { type: "string" } }, required: ["session"] },
    },
    {
      name: "agents.definition.launch",
      description: "Resolves the session of a definition as agents.session.start opens it, and returns {plugin, params, cwd, input} without opening a session: plugin is the terminal plugin of the definition, params {program, args, role, directory} the session parameters, cwd the working folder, input {steer, sendNow?} the input of its CLI in the table of CLI interfaces, which the caller passes to core.session.open, absent for a CLI without an entry. It takes the options of agents.session.start; isolation true adds the isolation arguments of claude, which only the caller that asks for them receives. The rules are in docs/spec/definitions.md#soul-sessions.",
      params: { type: "object", properties: { group: { type: "string" }, definition: { type: "string" }, project: { type: "string" }, acceptAll: { type: "boolean" }, agent: { type: "string" }, resume: { type: "array", items: { type: "string" } }, isolation: { type: "boolean" }, directory: { type: "string" } }, required: ["group", "project"] },
      result: { type: "object", properties: { plugin: { type: "string" }, params: { type: "object" }, cwd: { type: "string" }, input: { type: "object", properties: { steer: { type: "string" }, sendNow: { type: "string" } }, required: ["steer"] } }, required: ["plugin", "params", "cwd"] },
    },
    {
      name: "agents.session.end",
      description: "Ends a session that agents.session.start started, with core.session.end.",
      params: { type: "object", properties: { session: { type: "string" } }, required: ["session"] },
      result: { type: "null" },
    },
    {
      name: "agents.session.send",
      description: "Sends the text to a session that agents.session.start started, with core.session.send. A text with CR or LF is refused.",
      params: { type: "object", properties: { session: { type: "string" }, text: { type: "string" } }, required: ["session", "text"] },
      result: { type: "null" },
    },
    {
      name: "agents.session.show",
      description: "Shows a session that core.sessions lists as open in the current card of the window, with core.layout.open, so that the tab attaches to the session.",
      params: { type: "object", properties: { session: { type: "string" } }, required: ["session"] },
      result: { type: "null" },
    },
    {
      name: "agents.group.open",
      description: "Opens the group dialog of the window, whose add button runs agents.group.create with the name of the group. The definitions section serves it, because a dialog opens from a page that presents.",
      params: { type: "object", properties: {} },
      result: { type: "null" },
    },
    {"name": "agents.definition.save", "description": "Runs agents.definition.define, or agents.definition.change for a dialog of a stored definition, then closes the definition dialog with the identifier, which its opener receives. The save button of the dialog runs it; the close ends the call.", "params": {"type": "object", "properties": {"group": {"type": "string"}, "id": {"type": "string"}, "name": {"type": "string"}, "account": {"type": "string"}, "cwd": {"type": "string"}, "text": {"type": "string"}, "ko": {"type": "string"}, "files": {"type": "string"}}, "required": ["group", "id", "name", "account", "cwd", "text", "ko", "files"]}, "result": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}},
    {"name": "agents.group.add", "description": "Runs agents.group.create with the name, then closes the group dialog with the identifier, which its opener receives. Enter in the name field and the add button of the dialog run it; the close ends the call.", "params": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}, "result": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}},
    {
      name: "agents.dialog.cancel",
      description: "Closes the dialog of the calling page without a change.",
      params: { type: "object", properties: {} },
      result: { type: "null" },
    },
    {
      name: "agents.group.leader",
      description: "Makes the member id the leader of the group, which receives a message without a mention in a room of the group. Idempotent; a group that is not stored and an identifier that the group does not hold are refused.",
      params: { type: "object", properties: { group: { type: "string" }, id: { type: "string" } }, required: ["group", "id"] },
      result: { type: "null" },
    },
  ]);
});

// A25: the running agents section lists running sessions only; members are invited in the clubhouse room, so the section starts
// no definition.
test("the running agents section has no list of definitions to start", () => {
  const html = read("ui/running.html");
  assert.doesNotMatch(html, /id="definitions"|id="no-definitions"|정의 시작/);
});

// The extension point of the maker plugins (core docs/spec/plugins.md#extension-points): the provider declares it in extends,
// and an item of a maker contributes one group with the fields of the point schema; range and module are not schema fields.
test("plugin.json declares the extension point agents.makers in extends with its version and schema", () => {
  assert.deepEqual(manifest.extends, {
    makers: {
      version: "0.0.1",
      schema: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
        },
        required: ["id", "name"],
      },
    },
  });
});

test("package.json declares the core range of the plugin, the files of its release and the bin programs of the accounts, the statusline, the relay and the session", () => {
  // Core 0.0.72 runs the service of a plugin in each window (core F1831), which serves the commands and the statuses of agents (A116).
  assert.deepEqual(pkg.engines, { soksak: "^0.0.76" });
  assert.deepEqual(pkg.files, ["plugin.json", "ui", "bin"]);
  // The pack keeps the executable mode only of the files that bin names, and the host runs each program file as an executable.
  assert.deepEqual(pkg.bin, {
    "sok-agents-account-status": "bin/account-status.mjs",
    "sok-agents-account-login": "bin/account-login.mjs",
    "sok-agents-account-logout": "bin/account-logout.mjs",
    "sok-agents-home-prepare": "bin/home-prepare.mjs",
    "sok-agents-statusline": "bin/statusline.mjs",
    "sok-agents-relay": "bin/relay.mjs",
    "sok-agents-relay-install": "bin/relay-install.mjs",
    "sok-agents-session": "bin/session.mjs",
  });
  for (const file of Object.values(pkg.bin)) assert.ok(exists(file), `${file} does not exist`);
  assert.equal(pkg.private, true);
});

// The statuses of the settings view and of the definition dialog accounts are removed: the room reads the stored definitions and
// accounts (F1075), and the settings tab draws the accounts through core. The statuses of the plugin are agents.groups, which each
// section publishes with the maker groups it last read (A77, docs/spec/makers.md#status), and agents.session.status, the state of the
// sessions that the section started (docs/spec/definitions.md#soul-sessions).
// agents.session.list holds the rows of the sessions that the running section follows (docs/spec/sessions.md#rows).
// agents.command.progress holds the progress of each write command (docs/spec/sessions.md#command-progress), and agents.programs the
// program runs of the service, open and waiting (docs/spec/service.md#programs).
test("plugin.json declares the statuses agents.groups, agents.session.status, agents.session.list, agents.command.progress and agents.programs, with their schemas", () => {
  assert.deepEqual(manifest.exposes.status.map((entry) => entry.name), ["agents.groups", "agents.session.status", "agents.session.list", "agents.command.progress", "agents.programs"]);
  assert.deepEqual(manifest.exposes.status[3].schema.items.required, ["id", "tab", "command", "kind", "state", "step", "waiting", "sent", "screen", "result", "error", "started", "ended"]);
  assert.deepEqual(manifest.exposes.status[3].schema.items.properties.command.enum, ["submit", "respond", "draft", "clear", "warnings"]);
  assert.deepEqual(manifest.exposes.status[3].schema.items.properties.state.enum, ["running", "done", "failed"]);
  assert.deepEqual(manifest.exposes.status[4].schema.required, ["limit", "places", "open", "waiting", "cancelled"]);
  assert.deepEqual(manifest.exposes.status[4].schema.properties.waiting.items.required, ["id", "program", "args", "purpose", "place", "state", "since"]);
  assert.deepEqual(manifest.exposes.status[2].schema.items.required, ["tab", "kind", "session", "title", "subtitle", "state", "cwd", "branch", "prs", "unread", "last", "error", "input", "wait", "titleFallback"]);
  assert.deepEqual(manifest.exposes.status[2].schema.items.properties.input, { type: ["object", "null"], properties: { text: { type: "string" } } });
  assert.deepEqual(manifest.exposes.status[2].schema.items.properties.state.enum, ["waiting", "working", "failed", "unread", "idle"]);
  assert.deepEqual(manifest.exposes.status[0].schema, { type: ["array", "null"], items: { type: "string" } });
  assert.deepEqual(manifest.exposes.status[1].schema, {
    type: ["array", "null"],
    items: { type: "object", properties: { session: { type: "string" }, state: { type: "string", enum: ["running", "ended"] } }, required: ["session", "state"] },
  });
});

// The programs of the account homes (docs/spec/definitions.md#account-homes): the person home and the three programs of the accounts, and
// home-prepare, which a member start runs for the home of its account (docs/spec/definitions.md#home-preparation).
// Each program takes the kind and the home of the account, and each argument is a pattern that keeps the home in the folder of the homes
// of the plugin in the shared root of core, <shared root>/agents (core docs/spec/plugins.md#account-homes).
// The program session reads the session files of the homes (docs/spec/sessions.md#programs): its mode, then a process id or the path of a
// session file, then a home folder or a byte offset. The program relay-install takes its action and the claude home of the person only
// (docs/spec/sessions.md#relay).
test("plugin.json declares the programs person-home, account-status, account-login, account-logout, home-prepare, session and relay-install, whose account arguments stay in the account homes", () => {
  const kind = { pattern: "(claude|codex)" };
  const home = { pattern: "/.+/accounts/agents/[a-z0-9_-]{1,40}" };
  const folder = { pattern: "/.+" };
  assert.deepEqual(manifest.programs, {
    "person-home": { program: "/usr/bin/printenv", args: ["HOME"] },
    "account-status": { program: "plugin:bin/account-status.mjs", args: [kind, home] },
    "account-login": { program: "plugin:bin/account-login.mjs", args: [kind, home] },
    "account-logout": { program: "plugin:bin/account-logout.mjs", args: [kind, home] },
    // A provider account has no login programs, but its home is prepared like the home of its interface (A203).
    "home-prepare": { program: "plugin:bin/home-prepare.mjs", args: [{ pattern: `(claude|codex|${manifest.accounts.providers.map((provider) => provider.id).join("|")})` }, home, folder] },
    session: { program: "plugin:bin/session.mjs", args: [{ pattern: "(locate|read|watch|relay|history|codex-locate|codex-watch|codex-history)" }, { pattern: "([1-9][0-9]{0,9}|/.+(\\n/.+)*)" }, { pattern: "(/.+|0|[1-9][0-9]{0,15})" }] },
    "relay-install": { program: "plugin:bin/relay-install.mjs", args: [{ pattern: "(install|remove|state)" }, { pattern: "/.+/\\.claude" }] },
  });
  const [action, claudeHome] = manifest.programs["relay-install"].args.map((arg) => new RegExp(`^(?:${arg.pattern})$`));
  for (const accepted of ["install", "remove", "state"]) assert.ok(action.test(accepted), `relay-install refuses ${accepted}`);
  assert.ok(claudeHome.test("/Users/p/.claude"), "relay-install refuses the claude home of the person");
  assert.ok(!claudeHome.test("/Users/p/Library/Application Support/soksak/accounts/agents/account-1"), "relay-install accepts an account home");
  for (const name of ["account-status", "account-login", "account-logout", "home-prepare"]) {
    const program = manifest.programs[name].program.slice("plugin:".length);
    assert.ok(exists(program), `${program} does not exist`);
    const [kindArg, homeArg] = manifest.programs[name].args.map((arg) => new RegExp(`^(?:${arg.pattern})$`));
    for (const accepted of ["claude", "codex"]) assert.ok(kindArg.test(accepted), `${name} refuses ${accepted}`);
    assert.ok(!kindArg.test("gemini"), `${name} accepts gemini`);
    assert.ok(homeArg.test("/Users/p/Library/Application Support/soksak/accounts/agents/account-1"), `${name} refuses an account home`);
    assert.ok(!homeArg.test("/Users/p/Library/Application Support/soksak/accounts/terminal/account-1"), `${name} accepts a home of another plugin`);
    assert.ok(!homeArg.test("/Users/p/Library/Application Support/soksak/plugin-data/agents/accounts/account-1"), `${name} accepts a home of the earlier layout`);
  }
});

// The home that the page passes to an account program is the home that core names: <accountsFolder>/<id>, with accountsFolder the
// start value <shared root>/agents and id an identifier of core (^[a-z0-9_-]{1,40}$, core docs/spec/plugins.md#account-homes). The
// host refuses a run whose argument the declared pattern does not match, so each home that core names on each system, and with
// SOKSAK_ACCOUNTS_DIR, must match the home pattern of every account program, and an identifier that core refuses must not.
test("the home pattern of every account program accepts each home that core names for an account of agents", () => {
  const roots = [
    "/Users/p/Library/Application Support/soksak/accounts",
    "/home/p/.local/share/soksak/accounts",
    "/run/user data/soksak/accounts",
  ];
  const accepted = ["a", "9", "_", "-", "work_2-b", "shared-claude", "a".repeat(40)];
  const refused = ["", "Account", "a.b", "a/b", "../x", "a".repeat(41)];
  for (const name of ["account-status", "account-login", "account-logout", "home-prepare"]) {
    const homeArg = new RegExp(`^(?:${manifest.programs[name].args[1].pattern})$`);
    for (const root of roots) {
      const folder = accountFolderOf({ accountsFolder: `${root}/agents` });
      for (const id of accepted) {
        const home = homeOf({ id, kind: "claude" }, folder).folder;
        assert.ok(homeArg.test(home), `${name} refuses the home ${home} that core names`);
      }
      for (const id of refused) assert.ok(!homeArg.test(`${folder}/${id}`), `${name} accepts the identifier ${JSON.stringify(id)} that core refuses`);
    }
  }
});

// A54 (docs/spec/definitions.md#leader): the icon of a definition row is the control that moves the leader.
test("plugin.json declares the icon of a definition row as the element agents.definitions.leader", () => {
  const element = manifest.exposes.element.find((entry) => entry.name === "agents.definitions.leader");
  assert.deepEqual(element, { name: "agents.definitions.leader", description: "The icon of a definition row of the definitions tree, the star on the row of the leader of its group; a press runs agents.group.leader with the group and the identifier of the row.", many: true });
});
