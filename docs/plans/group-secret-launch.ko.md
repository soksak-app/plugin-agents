# 그룹 비밀 값의 세션 시작 전달

상태: 제안, 검토 대기. 이 문서는 코드를 바꾸지 않는다.
체크리스트: A75 (agents). 터미널과 vt 사이드카 변경은 6절에 나열한다.
영문 버전: [group-secret-launch.md](group-secret-launch.md)

## 1. 문제

메이커 그룹(docs/spec/makers.md)은 환경 변수를 넣어 에이전트 CLI를 시작한다. API 키 같은 비밀 값을 담은 변수는 CLI 프로세스에만
닿아야 하고 다른 기록에는 남지 않아야 한다. 지금 정의 실행(ui/definition-records.js, 101~110행)은 `launch.env`의 모든 항목을
프로그램 `env`의 인자로 넘기므로, 값이 argv와 탭 파라미터에 들어간다. argv는 다른 프로세스에 보이고, 탭 파라미터는 레이아웃
파일(projects.json)에 저장되므로 둘 다 값이 샌다.

## 2. 결정 근거

비밀 값은 core가 저장하고(docs/spec/settings.md#비밀-설정), 소비자 플러그인만 `core.settings.secret.read {plugin, key}`로 읽는다.
이 제안은 그 규칙을 유지한다. agents만 읽는 쪽이고, 값은 읽는 시점부터 프로세스가 시작될 때까지만 메모리에 있다.

## 3. 값의 경로

각 단계는 그 단계에 정해진 데이터만 전달한다.

| 단계 | 보관자 | 전달하는 데이터 | 저장 | 메모리 이탈 |
| --- | --- | --- | --- | --- |
| a. 읽기 | agents 페이지 | `core.settings.secret.read {plugin: "agents", key}`로 읽은 비밀 값 | 어디에도 없음 | 스테이지 호출이 반환될 때 |
| b. 스테이지 | 터미널 뷰 페이지(메모리) | 하나의 핸들 아래 변수 이름과 값 | 없음(페이지 메모리만) | 리딤, 만료, 페이지 언로드 시 |
| c. 실행 요청 | agents에서 core로 | program, args, role, 핸들(값 없음) | 레이아웃 탭 파라미터 | 값을 가지지 않음 |
| d. 리딤 | 터미널 뷰 페이지 | 핸들을 찾아 삭제하고 값을 사이드카 open 요청에 넘김 | 없음 | open 요청을 보낸 뒤 |
| e. 생성 | vt 사이드카 | 자식 프로세스의 환경으로만 값 | 자식 프로세스 환경 | 프로세스와 함께 |

### a. 읽기 (agents)

- agents는 그룹의 비밀 키마다 실행 시점에만 `core.settings.secret.read {plugin: "agents", key}`를 호출한다.
- 정의 기록에는 값이 아니라 참조 `{secret: "<key>"}`를 저장한다. docs/spec/makers.md가 `variables`에 대해 정한 형식이다.
- 읽은 값은 실행 함수 안에만 두고, 스테이지 호출이 반환되면 버린다.

### b. 스테이지 (터미널)

- agents는 터미널 플러그인의 새 선언 명령(이름은 구현 단위에서 확정)을 `{variables: [{name, value}, ...]}`로 호출한다.
- 터미널 뷰 페이지는 변수를 핸들을 키로 하는 맵에 보관한다. 핸들은 `crypto.getRandomValues`로 만든 128비트 난수다.
- 명령은 `{handle}`만 반환한다. 핸들은 값을 담지 않고, 페이지 밖에서 아무것도 가리키지 않는다.
- 리딤되지 않은 항목은 60초 뒤 만료된다. "스테이지되었고 리딤되지 않음"을 알리는 이벤트 원천이 없으므로 만료는 타이머로 한다. 타이머는 메모리만 지우고, 발동하면 상태 기록 하나를 남긴다.
- 스테이지 명령은 텍스트가 아닌 값과, 환경 변수 이름 규칙에 맞지 않는 변수 이름을 거부한다. 오류 텍스트는 변수 이름만 담고 값은 담지 않는다.

### c. 실행 요청 (agents에서 core로)

- agents는 terminal 플러그인의 `core.layout.open`을 `params: {program, args, role, handle}`로 호출한다.
- 레이아웃은 파라미터를 저장하지만 핸들만 담는다. 핸들은 리딤이나 만료 뒤 쓸모가 없으므로 저장된 핸들에는 비밀이 없다.
- 값, 변수 맵, env 목록은 어떤 파라미터에도 넣지 않는다.

### d. 리딤 (터미널)

- 세션 시작 때 `launchOf(tab.params)`(ui/terminal.js)가 `handle`을 읽는다. 터미널은 사용 전에 맵에서 항목을 먼저 지우므로 핸들 하나로는 세션이 최대 하나만 열린다. 없거나 만료된 핸들은 `session handle is not staged` 텍스트로 거부하고 세션을 열지 않는다.
- 터미널은 항목의 `{name, value}` 목록으로 `target = {program, args, env}`를 만든다.
- `viewSidecar.send`(ui/view-sidecar.js)로 보내는 open 요청은 `env`를 담는다. 이 요청 본문이 값이 사이드카로 가는 유일한 경로다.

### e. 생성 (vt 사이드카)

- `open_launch`(vt-core/src/protocol.rs)는 `{name, value}` 텍스트 쌍의 선택 배열 `env`를 받는다. 다른 모양은 항목 번호와 멤버 이름을 담은 오류로 거부하고, 값은 담지 않는다.
- `open_program`과 `open_shell`(vt-core/src/pty.rs)은 목록을 받아 그 자식 하나에만 `CommandBuilder::env`로 적용한다. 서비스 수준 환경(`with_environment`)은 바꾸지 않으므로 값이 공유 환경에 들어가지 않는다.
- 값은 argv, 재생 입력, 추적 파일, 오류 텍스트 어디에도 들어가지 않는다.

## 4. 누출 지점과 규칙

| 누출 지점 | 규칙 | 검사 |
| --- | --- | --- |
| 프로그램 argv | 값은 argv에 들어가지 않고 env 목록으로 전달한다 | Red 테스트: env를 담은 open 본문에서 자식 argv를 읽어 값이 없음을 확인 |
| 탭 파라미터와 레이아웃(projects.json) | 파라미터는 핸들만 담는다 | 실행 후 저장된 파라미터에 변수 값이 없음을 확인하는 테스트 |
| 상태 값 | agents와 터미널은 실행을 값 없이 `pending`, `started`로만 낸다 | 모든 상태 값에서 값이 없음을 확인하는 테스트 |
| 애플리케이션 로그와 진단 이벤트 | 스테이지 명령, open 요청과 그 오류에는 값이 없고, 사이드카 오류 텍스트는 변수 이름만 담는다 | 실행 후 로그에서 값이 없음을 확인하는 테스트 |
| 명령 호출 기록 | core 명령 런타임은 스테이지 명령의 파라미터를 기록하지 않아야 한다 | 코드 전에 확인: core 호출 로그가 파라미터를 기록하면 스테이지 명령은 기록되지 않는 선언을 써야 한다(core 변경, 별도 단위) |
| 사이드카 추적(SOKSAK_VT_TRACE_DIR) | 추적은 `env` 멤버를 값이 아닌 고정 표지로 쓴다 | env를 담은 open의 추적에 값이 없음을 확인하는 테스트 |
| 재생 입력과 이벤트 | open 본문은 재생 입력이 아니다 | events.json에 open 본문을 담는 이벤트가 없음을 확인 |
| 정의의 프로젝트 파일 | 기록은 `{secret: key}`만 담는다 | 저장된 정의에 값이 없음을 확인하는 테스트 |
| 실행 후 터미널 페이지 메모리 | 리딤 때 항목을 지우고 페이지는 목록을 보관하지 않는다 | 핸들의 두 번째 리딤이 거부되는지 확인하는 테스트 |

## 5. 남는 노출 (결정 필요)

- 자식 프로세스 환경은 같은 사용자의 프로세스가 읽을 수 있다. 이는 CLI에 환경 변수를 설정할 때와 같은 노출이다. 이 노출은 검토자가 받아들일 때만 인정한다. 대안은 메이커 CLI가 지원하지 않는 프로그램별 파일 또는 stdin 읽기다.
- 값은 프로세스가 살아 있는 동안 자식 환경에 남는다. soksak은 이를 고치거나 지우지 않는다.

## 6. 변경 파일

### plugins/agents (A75)

- ui/makers.js: `launchOf`가 `{secret: key}` 변수를 `core.settings.secret.read`로 해석하고 핸들 요청을 만든다.
- ui/definition-records.js: 비밀 변수는 `{secret: key}`를 저장한다. 프로그램 `env` 경로는 비밀이 아닌 변수만 유지한다.
- ui/definitions.js: 실행 명령이 값을 스테이지(명령 b)하고 핸들로 연다(명령 c).
- docs/spec/makers.md, docs/spec/makers.ko.md: 비밀 변수 형식과 실행 규칙.
- docs/spec/definitions.md, docs/spec/definitions.ko.md: 저장된 비밀 참조의 형식.
- docs/features.md, docs/features.ko.md: A75 행.
- CHANGELOG.md, CHANGELOG.ko.md: 항목 하나.
- agents 실행 테스트(정확한 파일 이름은 Red 단위에서 확정).

### plugins/terminal

- ui/terminal.js: `launchOf`가 `handle`을 읽고, 리딤 단계, env를 담은 open 대상, 핸들이 없을 때의 거부.
- ui/session-handles.js (신규): 일회용 맵, 60초 만료, 스테이지 함수.
- ui/terminal-view.js: 스테이지 명령을 등록하고 맵을 세션 시작에 넘긴다(맵은 뷰 페이지가 소유).
- ui/view-sidecar.js: open 본문에 `env`를 담는다. 포트 자체는 바꾸지 않는다.
- plugin.json: 스테이지 명령을 선언한다.
- docs/spec/session-environment.md, docs/spec/session-environment.ko.md (신규): 핸들 계약, 리딤 규칙, 누출 규칙.
- docs/features.md, docs/features.ko.md, CHANGELOG.md, CHANGELOG.ko.md.

### sidecars/vt (vt-alacritty와 vt-core)

- sidecars/vt/vt-core/src/protocol.rs: `open_launch`가 `env`를 파싱하고 `open` 처리기가 넘긴다. 오류 텍스트는 변수 이름만 담는다.
- sidecars/vt/vt-core/src/pty.rs: `open_shell`과 `open_program`이 env 목록을 받아 자식 하나에 적용한다.
- sidecars/vt/vt-core/tests (신규 Red 테스트 파일): env를 담은 생성, argv와 상태 검사, 추적 가림.
- sidecars/vt/vt-alacritty/events.json: 변경 없음 예정. 이벤트 테스트로 확인한다.

### core (문서만, core 소유)

- core docs/spec/agent-roles.md와 그 .ko.md: `open` 요청이 `env`를 가진다(현재 start-parameters 절, 76행).
- core docs/spec/settings.md와 그 .ko.md: 소비자 규칙에 agents 이름이 필요하면 읽기 목록.

## 7. 코드 전에 확인할 것

1. core 명령 호출 로그가 파라미터를 저장하는지 읽는다. 저장하면 4절의 기록 제외 선언을 코드 전에 넣는다.
2. 사이드카 추적이 요청 본문을 쓰는지 확인한다. 쓰면 `env` 가림은 vt 단위에 포함된다.
3. 상태 경로가 실행 파라미터를 상태 값으로 복사하지 않는지 확인한다.

## 8. 검토 요청

검토자는 4절의 각 누출 지점, 5절의 남는 노출, 6절의 파일 목록을 검토한다. 승인 뒤에 코드를 시작한다.
