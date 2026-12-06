# Local development

[한국어](local-development.ko.md)

agents is developed and proved on local builds, in disposable application instances, before anything is released. A release ends up
installed in fixed places. Local development builds the plugin, the terminal plugin and the VT sidecar that its sessions run in, and core
from their local sources, and puts each output directly into those places of an instance, with the files, layout and records that an
installation of the same versions leaves. No local registry index and no `file:` release stands in for an installation.

## Installed places

`<config dir>` is the folder given to the application with `--config-dir`; each disposable instance has its own.

| Part | Built output | Installed place |
| --- | --- | --- |
| agents | `pnpm pack` | `<config dir>/plugins/agents/<version>/`: the `package/` entries of the pack (`package.json`, `plugin.json`, `ui/`, `bin/`, `README.md`, `README.ko.md`, `LICENSE`), in a folder of mode 0700 |
| terminal | `pnpm pack` of terminal | `<config dir>/plugins/terminal/<version>/` |
| VT sidecar | the release build of the sidecar | `<config dir>/sidecars/soksak-sidecar-vt-alacritty/<version>/<platform>/` |
| core (mygo) | the application bundle | the bundle that the instance starts |

`<config dir>/plugins/installed.json` holds the record that the installer writes (core [installation layout](https://github.com/soksak-app/core/blob/main/docs/spec/installation.md#installation-layout)):
`agents: {version, path: "plugins/agents/<version>", enabled: true, sidecars: {}}`, beside the records of terminal and its sidecar. An
instance has no `plugins/registry.json`, so its start reads no index and updates no plugin. The session watch of the service,
`node plugins/agents/<version>/bin/session.mjs watch <home of the agent>`, runs from the installed folder as a child of the application.

## Taking a new build in a running instance

| Change | What the instance needs |
| --- | --- |
| agents | `host.window.reload` of each window; the pages load the files of the installed folder again |
| terminal or the VT sidecar | as the local development of terminal states: a window reload for terminal, the end of the VT service for the sidecar |
| core | `host.quit`, the build, a start with the same `--config-dir`, and `core.project.open` of the project, which brings back its tabs |

## Checks of an instance

- `plugins/installed.json` is the same bytes, and `plugins/` and `sidecars/` hold the same paths, modes, sizes and sha256, as an
  installation of the same packs with `sok plugin install` into a scratch configuration folder.
- A claude tab of the instance reads its trust question through `agents.session.answer` and shows the overlay toggle of an overlay
  plugin when one is installed.

## Records an instance leaves

An agent CLI started in an instance writes into the home of the person: the `projects` key of `~/.claude.json` for the project folder,
`~/.claude/projects/<folder>`, `~/.claude/session-env/<session>`, `~/.claude/tasks/session-<first eight characters of the session>`, and
`[projects."<folder>"]` of `~/.codex/config.toml`. Removing an instance removes, after a backup, only the records of its temporary project
folders and of the sessions that its `projects.json` records for them.
