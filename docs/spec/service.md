# Service

[한국어](service.ko.md)

The plugin declares the service `ui/service.html` in `plugin.json` (`service` of [plugins](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#services)). Each window that loads the plugin runs the service whatever its layout, its sidebars and the sidebar sets of `environment.json`, so the commands and the statuses that other pages, other plugins and agents read are served in every window. A request without `surface` for a name that the service registered takes the service ([choosing a surface](https://github.com/soksak-app/core/blob/main/docs/spec/exposure.md#choosing-a-surface)).

## Served names

The service serves every command and status of the plugin except the commands that open a dialog and the commands of the dialogs:

- The statuses `agents.session.list` ([rows](sessions.md#rows)), `agents.session.status` ([soul sessions](definitions.md#soul-sessions)) and `agents.groups` ([status](makers.md#status)).
- The commands of the followed sessions: `agents.running.select`, `agents.session.show`, `agents.session.seen`, `agents.session.read`, `agents.session.meta`, `agents.session.submit`, `agents.session.choices`, `agents.session.answer`, `agents.session.interrupt`, `agents.session.clear`, `agents.session.resume`, `agents.session.history` and `agents.session.relay` ([commands](sessions.md#commands)).
- The commands of the soul sessions: `agents.session.start`, `agents.definition.launch`, `agents.session.end` and `agents.session.send` ([soul sessions](definitions.md#soul-sessions)).
- The commands of the stored groups and definitions: `agents.group.create`, `agents.definition.define`, `agents.definition.change`, `agents.definition.remove` and `agents.group.leader` ([definitions](definitions.md)).

A service presents nothing, and core refuses it a dialog. So the running agents section serves `agents.session.relay.open`, and the definitions section serves `agents.group.open` and `agents.definition.open`; each dialog serves its own commands. The sections draw from the statuses of the service and run its commands: a row, an icon or a menu entry binds a command of its own document that runs the command of the plugin without `surface`, which the service answers. A section registers no other command and no status, because a name that a section registers is answered by the section for its own view calls.

## State

The service holds the state of the window once: one tracker of the agent tabs of `core.grid` ([tracker](sessions.md#tracker)), the notices of their sessions ([notices](sessions.md#notices)), the soul sessions that it started and the groups that it last read. A second tracker in a section would read the same session files again and give each notice twice, so the sections hold none. The service watches `core.grid`, `core.sessions`, `core.window.workbench` and `core.plugin-categories`.

## Owned sessions

The service opens the owned sessions of `agents.session.start`, so it is their owner ([owned sessions](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#owned-sessions)). A session ends when its owner surface closes, and a section surface closes when its sidebar no longer holds it; the service lives while the window shows the plugin, so a soul session stays open whichever sections the sidebars show. A resume opens no owned session: `agents.session.resume` opens a tab of the terminal plugin whose program runs the resume, and that tab owns its terminal session, so the session ends when the person closes the tab and no restart of the service ends it. A service has no size of its own, so a session opens with the content size and the backing scale of the window, `width`, `height` and `scale` of `core.window.workbench`, and the tab that shows it gives it the size of its card. A start before core reports that size is refused with `the size of the window is not known yet: core.window.workbench has no width, height and scale`.

## Project

The service starts with the project of the window, and core restarts it when the window shows another project. The stored groups and definitions belong to the project, so the service of a window without a project lists no maker group, publishes no `agents.groups` value, and refuses `agents.group.create`, `agents.definition.define`, `agents.definition.change`, `agents.definition.remove`, `agents.group.leader`, `agents.session.start` and `agents.definition.launch` with `the window shows no project`. The commands of the followed sessions need no project.

## Programs

The service runs the programs that `programs` of `plugin.json` declares: `person-home`, `session`, `relay-install` and `home-prepare`. Core gives the declarations of `programs` to every view surface of the plugin, the service included, so the service needs no declaration of its own. Core refuses the fifth open run of a surface with `program run: 4 runs are open on surface <surface>`, so the service holds at most four runs open, by structure: one `session watch` and one `session codex-watch`, each over every root of its kind, which stay open until a change ([tracker](sessions.md#tracker)); one other run, such as a read, a locate, `person-home` or `home-prepare`, which ends when its program answers; and one place for a watch that the service cancelled, at a change of its roots or when the last tab of its kind left, whose program core counts until it has reaped it while the next run of the watch already runs, because core sends no answer for a cancelled run. The other runs wait for their place and start in the order of the calls when the open one ends (`ui/program-slots.js`), so a read always runs once the run before it ends, however many roots the watches follow; a run whose signal aborts while it waits leaves the queue. The reads that start together, such as the reads of every agent tab when the service starts after a reload of the window, share one run of `person-home`.
