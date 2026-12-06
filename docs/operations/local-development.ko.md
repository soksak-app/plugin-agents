# 로컬 개발

[English](local-development.md)

agents는 릴리즈하기 전에 로컬 빌드로 개발하고 일회용 앱 인스턴스에서 증명한다. 릴리즈한 것은 설치되면 정해진 자리에 들어간다. 로컬 개발은
이 플러그인, 그 session이 도는 terminal 플러그인과 VT sidecar, core를 로컬 소스에서 빌드하고, 각 결과를 인스턴스의 그 자리에 바로 넣는다.
파일, 구조, 기록은 같은 버전을 설치했을 때 남는 것과 같다. 로컬 registry index나 `file:` 릴리즈로 설치를 대신하지 않는다.

## 설치 자리

`<설정 폴더>`는 앱에 `--config-dir`로 주는 폴더다. 일회용 인스턴스마다 자기 폴더가 있다.

| 부품 | 빌드 결과 | 설치 자리 |
| --- | --- | --- |
| agents | `pnpm pack` | `<설정 폴더>/plugins/agents/<버전>/`: 팩의 `package/` 항목(`package.json`, `plugin.json`, `ui/`, `bin/`, `README.md`, `README.ko.md`, `LICENSE`). 폴더 mode는 0700 |
| terminal | terminal의 `pnpm pack` | `<설정 폴더>/plugins/terminal/<버전>/` |
| VT sidecar | sidecar의 release 빌드 | `<설정 폴더>/sidecars/soksak-sidecar-vt-alacritty/<버전>/<플랫폼>/` |
| core (mygo) | 앱 번들 | 인스턴스가 시작하는 번들 |

`<설정 폴더>/plugins/installed.json`에는 설치기가 쓰는 기록이 있다(core [installation layout](https://github.com/soksak-app/core/blob/main/docs/spec/installation.md#installation-layout)):
terminal과 그 sidecar의 기록 옆에 `agents: {version, path: "plugins/agents/<버전>", enabled: true, sidecars: {}}`다. 인스턴스에는
`plugins/registry.json`이 없어서, 시작할 때 index를 읽지 않고 플러그인을 업데이트하지 않는다. service의 session watch
`node plugins/agents/<버전>/bin/session.mjs watch <에이전트의 홈>`은 설치 폴더에서 앱의 자식 프로세스로 돈다.

## 실행 중인 인스턴스가 새 빌드를 받는 법

| 바뀐 것 | 인스턴스에 필요한 것 |
| --- | --- |
| agents | 창마다 `host.window.reload`. 페이지가 설치 폴더의 파일을 다시 읽는다 |
| terminal이나 VT sidecar | terminal의 로컬 개발이 밝히는 대로: terminal은 창 다시 읽기, sidecar는 VT service를 끝낸다 |
| core | `host.quit`, 빌드, 같은 `--config-dir`로 시작, 그리고 프로젝트의 `core.project.open`. 이것이 탭을 되돌린다 |

## 인스턴스 검사

- `plugins/installed.json`은 같은 팩을 `sok plugin install`로 빈 설정 폴더에 설치한 것과 바이트가 같고, `plugins/`와 `sidecars/`는 경로,
  mode, 크기, sha256이 같다.
- 인스턴스의 claude 탭은 `agents.session.answer`로 trust 질문에 답하고, overlay 플러그인이 설치되어 있으면 그 overlay 토글을 보인다.

## 인스턴스가 남기는 기록

인스턴스에서 띄운 에이전트 CLI는 사람의 홈에 쓴다: 프로젝트 폴더에 대한 `~/.claude.json`의 `projects` key, `~/.claude/projects/<폴더>`,
`~/.claude/session-env/<session>`, `~/.claude/tasks/session-<session의 앞 여덟 글자>`, `~/.codex/config.toml`의
`[projects."<폴더>"]`. 인스턴스를 없앨 때는 백업한 다음, 그 임시 프로젝트 폴더의 기록과 그 인스턴스의 `projects.json`이 그 폴더에 기록한
session의 기록만 지운다.
