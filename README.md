# Agents plugin

[한국어](README.ko.md)

Agents plugin: agent CLI accounts, the running agents and the agent definitions of the project, shown in sidebar sections. Each window runs the [service](docs/spec/service.md) of the plugin, which serves its commands and statuses whatever sections the sidebars show. The plugin format is defined in the soksak core specification (`docs/spec/plugins.md`).

```sh
make install                                # once after cloning: install the locked dependencies
make test                                   # tests of this plugin
make check                                  # document checks and command name checks of the pinned kit release
make pack OUT=<folder>                      # the plugin release
make install-hooks                          # once after cloning: check commit messages and records at commit time
```

`make check` runs the document check and the command name check of the kit that `package.json` pins. The application validates `plugin.json` when it installs the release.

The checklist is [docs/features.md](docs/features.md).
