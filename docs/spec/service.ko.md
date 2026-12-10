# 서비스

[English](service.md)

plugin은 `plugin.json`에 서비스 `ui/service.html`을 선언한다([plugins](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#services)의 `service`). plugin을 불러온 각 창은 배치, 사이드바, `environment.json`의 사이드바 묶음과 관계없이 서비스를 실행하므로, 다른 페이지와 다른 plugin과 에이전트가 읽는 명령과 상태는 모든 창에서 제공된다. 서비스가 등록한 이름에 대한 `surface` 없는 요청은 서비스가 받는다([surface 고르기](https://github.com/soksak-app/core/blob/main/docs/spec/exposure.md#choosing-a-surface)).

## 제공하는 이름

서비스는 다이얼로그를 여는 명령과 다이얼로그의 명령을 뺀 plugin의 모든 명령과 상태를 제공한다.

- 상태 `agents.session.list`([행](sessions.ko.md#행)), `agents.session.status`([혼 세션](definitions.ko.md#soul-session)), `agents.groups`([상태](makers.ko.md#상태)), `agents.programs`([프로그램](#프로그램)).
- 따라가는 세션의 명령: `agents.running.select`, `agents.session.show`, `agents.session.seen`, `agents.session.read`, `agents.session.meta`, `agents.session.submit`, `agents.session.choices`, `agents.session.answer`, `agents.session.interrupt`, `agents.session.clear`, `agents.session.resume`, `agents.session.history`, `agents.session.relay`([명령](sessions.ko.md#명령)).
- 혼 세션의 명령: `agents.session.start`, `agents.definition.launch`, `agents.session.end`, `agents.session.send`, `agents.session.sendnow`([혼 세션](definitions.ko.md#soul-session)).
- 저장된 group과 정의의 명령: `agents.group.create`, `agents.definition.define`, `agents.definition.change`, `agents.definition.remove`, `agents.group.leader`([정의](definitions.ko.md)).

서비스는 아무것도 보여 주지 않고, core는 서비스에 다이얼로그를 허락하지 않는다. 그래서 실행 중인 에이전트 섹션이 `agents.session.relay.open`을, 정의 섹션이 `agents.group.open`과 `agents.definition.open`을 제공하고, 각 다이얼로그는 자기 명령을 제공한다. 섹션은 서비스의 상태로 그리고 서비스의 명령을 실행한다. 행, 아이콘, 메뉴 항목은 자기 문서의 명령에 묶이고, 그 명령은 plugin의 명령을 `surface` 없이 실행하므로 서비스가 답한다. 섹션은 다른 명령과 상태를 등록하지 않는다. 섹션이 등록한 이름은 그 섹션의 view 호출에 섹션 자신이 답하기 때문이다.

## 상태

서비스는 창의 상태를 한 번만 가진다. `core.grid`의 에이전트 탭을 따라가는 tracker 하나([추적](sessions.ko.md#추적)), 그 세션의 알림([알림](sessions.ko.md#알림)), 자기가 시작한 혼 세션, 마지막으로 읽은 group이다. 섹션에 tracker가 하나 더 있으면 같은 세션 파일을 다시 읽고 알림을 두 번 주므로 섹션은 아무것도 갖지 않는다. 서비스는 `core.grid`, `core.sessions`, `core.window.workbench`, `core.plugin-categories`를 지켜본다.

## 소유 세션

서비스가 `agents.session.start`의 소유 세션을 열므로 서비스가 그 소유자다([소유 세션](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#owned-sessions)). 세션은 소유 surface가 닫히면 끝나고, 섹션 surface는 사이드바가 더 이상 그 섹션을 갖지 않으면 닫힌다. 서비스는 창이 plugin을 보여 주는 동안 살아 있으므로, 혼 세션은 사이드바가 어떤 섹션을 보여 주든 열린 채로 남는다. 재개는 소유 세션을 열지 않는다. `agents.session.resume`은 프로그램이 재개를 실행하는 터미널 plugin의 탭을 열고, 그 탭이 자기 터미널 세션을 소유하므로 세션은 사람이 탭을 닫을 때 끝나고 서비스가 다시 시작해도 끝나지 않는다. 서비스는 자기 크기가 없으므로 세션은 창의 내용 크기와 backing scale, 곧 `core.window.workbench`의 `width`, `height`, `scale`로 열리고, 세션을 보여 주는 탭이 자기 카드의 크기를 준다. core가 그 크기를 알리기 전의 시작은 `the size of the window is not known yet: core.window.workbench has no width, height and scale`로 거부된다.

## 프로젝트

서비스는 창의 프로젝트로 시작하고, 창이 다른 프로젝트를 보여 주면 core가 다시 시작한다. 저장된 group과 정의는 프로젝트에 속하므로, 프로젝트가 없는 창의 서비스는 maker group을 나열하지 않고 `agents.groups` 값을 내지 않으며, `agents.group.create`, `agents.definition.define`, `agents.definition.change`, `agents.definition.remove`, `agents.group.leader`, `agents.session.start`, `agents.definition.launch`를 `the window shows no project`로 거부한다. 따라가는 세션의 명령은 프로젝트가 필요 없다.

## 프로그램

서비스는 `plugin.json`의 `programs`가 선언한 프로그램 `person-home`, `session`, `relay-install`, `home-prepare`를 실행한다. core는 `programs` 선언을 서비스를 포함한 plugin의 모든 view surface에 주므로 서비스에 따로 선언할 것은 없다. core는 surface의 다섯 번째 열린 실행을 `program run: 4 runs are open on surface <surface>`로 거부하므로, 서비스는 구조상 실행을 최대 네 개만 열어 둔다. 각 종류의 root 모두에 대한 `session watch` 하나와 `session codex-watch` 하나는 변경이 있을 때까지 열려 있다([추적](sessions.ko.md#추적)). 읽기, locate, `person-home`, `home-prepare`처럼 프로그램이 답하면 끝나는 다른 실행은 하나다. 나머지 한 자리는 root가 바뀌거나 그 종류의 마지막 탭이 떠나 서비스가 취소한 watch의 몫이다. core는 취소한 실행에 답을 보내지 않으므로, watch의 다음 실행이 이미 도는 동안 core가 그 프로그램을 회수할 때까지 세는 실행을 서비스가 기다릴 수 없기 때문이다. 다른 실행은 자리를 기다렸다가 열린 실행이 끝나면 호출 순서대로 시작하므로(`ui/program-slots.js`), watch가 몇 개의 root를 따라가든 읽기는 앞의 실행이 끝나면 언제나 돈다. 기다리는 동안 signal이 중단된 실행은 대기열에서 빠진다. 창의 다시 불러오기 뒤 서비스가 시작해 모든 agent 탭을 읽을 때처럼 함께 시작한 읽기는 `person-home` 실행 하나를 함께 쓴다.

상태 `agents.programs`는 누가 자리를 쥐고 누가 기다리는지를 언제든 알려 주므로, 대기열이 가득 차면 어느 실행이 자리를 쥐고 있는지 보인다. 값은 `limit`(4), `places` `{watch, short, cancelled}`(2, 1, 1), 자리를 쥔 실행 `open`, 짧은 자리를 시작할 순서대로 기다리는 실행 `waiting`, 그리고 열린 채로 서비스가 취소해 core가 회수할 때까지 세는 마지막 실행 여덟 개 `cancelled`다. 각 실행은 `{id, program, args, purpose, place, state, since}`다. `purpose`는 `session locate`의 `find the claude session of a process`처럼 실행의 목적을 말하고, `place`는 `watch`나 `short`, `state`는 `open`, `waiting`, `cancelled` 중 하나이며, `since`는 실행이 그 상태가 된 시각이다. 취소한 실행에는 `openSince`도 있다. 상태는 실행의 시작, 대기, 답, 거부, 취소마다 바뀌고, `sok status agents.programs --window <window> --surface service/<window>/agents`로 읽는다.
