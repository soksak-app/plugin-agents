# 에이전트 정의와 계정

[English](definitions.md)

Agents plugin은 data key 세 개를 workbench가 쓰는 저장 형식 `{format, value}`로 저장한다(`plugin.json`의 `data`). `accounts`는 plugin key다(`"scope": "plugin"`, [plugin data](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#plugin-data)). 계정은 모든 project와 project 없는 창에서 같은 사람의 login이기 때문이다. `definitions`와 `groups`는 project key다([project data](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#project-data)). 정의가 그 project의 작업 폴더를 가리키기 때문이다. `accounts`와 `definitions`는 format 1이고(생략 시 기본값), `groups`는 format 2다.

## Key

- `accounts`: core가 정한 형식의 plugin 계정이며, kind `claude` 또는 `codex`를 가진 `{id, kind}`의 배열이며, 계정이 추가된 순서다. `id`는 사람이 입력한 식별자 `^[a-z0-9_-]{1,40}$`이고 계정의 이름이다([accounts](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.ko.md#accounts)). core가 record를 저장하고 검사하며 각 계정의 home을 만들고 지운다. plugin은 record를 읽는다.
- `account-folder`: plugin key이며, 계정 home들을 담는 절대 폴더 `<shared root>/agents`이며 core가 plugin의 view에 시작 값 `accountsFolder`로 준다(core F2002-2, core 0.0.78). view `agents.definitions`가 처음 시작하기 전에는 `null`이다. view는 시작할 때 저장된 값이 다르면 이 값을 저장한다. 이 plugin의 view만 시작 값에서 그 folder를 알고, clubhouse room은 member를 그 계정의 home에서 시작하기 때문이다([읽는 쪽](#읽는-쪽)).
- `definitions`: 기본값 `{}`인 객체이며, 정의 식별자에서 `{name, account, plugin, role, cwd}`로 가는 매핑이며, 선택 member `maker`와 `launch`를 가질 수 있다. `name`은 1자 이상 40자 이하다. `account`는 `accounts`의 계정을 가리킨다. `plugin`은 session을 실행하는 plugin이며, 정의할 때의 setting `terminalPlugin` 값이다([터미널 plugin](#터미널-plugin)). `role`은 core role 식별자이며 정의 식별자와 같다. `cwd`는 절대 경로다. `maker`는 있을 때 이 정의를 저장한 목록의 maker group 식별자다([makers](makers.ko.md#목록)). 사람이 정의한 정의에는 `maker`가 없으며, 같은 식별자를 다시 정의해도 `maker`는 유지된다. `launch`는 `maker`가 있을 때만, 그리고 그때 반드시 있으며 `{args, env}`다. `args`는 text 배열이고 `env`는 `^[A-Za-z_][A-Za-z0-9_]{0,127}$`에 맞는 변수 이름에서 text로 가는 객체이며, 목록이 maker folder의 session에 주는 인자와 변수다([makers](makers.ko.md#목록)). 정의를 바꿔도 `launch`는 유지된다.
- `groups`: 기본값 `{}`인 객체이며, group 식별자에서 `{name, members, leader}`로 가는 매핑이다. 식별자는 `^[a-z][a-z0-9-]{0,39}$`에 맞는다. `name`은 1자 이상 40자 이하이고 group 사이에서 유일하다. `members`는 정의 식별자의 배열이며 각 식별자는 많아야 한 group에 속한다. `leader`는 그 group의 member이고, `members`가 비어 있을 때만 `null`이다([leader](#leader)). format 1 형식 `{name, members}` 같은 다른 형식의 group은 group 식별자와 찾은 member를 밝혀 거부한다.

## 터미널 plugin

Plugin은 `plugin.json`의 `requires`로 선언한 category `terminal`의 plugin을 필요로 한다([plugin categories](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#plugin-categories)). 로드되고 활성화된 terminal plugin이 없으면 core는 이 plugin을 로드하지 않는다. Setting `terminalPlugin`은 type `plugin`, category `terminal`이며 기본값이 없다. 그 값은 core가 나열하는 terminal plugin이다. 저장된 값이 없으면 core는 창에 있는 terminal plugin이 하나뿐일 때 그것을 값으로 주고, 그 밖에는 설정 탭에서 사람이 고른다. 정의는 정의할 때 읽은 값을 저장하며, 나중에 setting을 바꿔도 정의에 저장된 plugin은 바뀌지 않는다.

## Leader

각 group에는 그 group의 member인 leader가 정확히 하나 있다. group을 받은 방은 mention 없는 메시지를 leader에게 보내므로, leader는 방이 아니라 group에 속한다. group이 처음 받은 member가 leader가 된다. leader를 빼면 남은 첫 member가 leader가 되고, 마지막 member를 빼면 `leader`는 `null`이 된다. `agents.group.leader {group, id}`는 member `id`를 group `group`의 leader로 만든다. 이 command는 멱등하며, 저장되지 않은 group은 `group <group> is not defined`로, group이 갖지 않은 식별자는 `role <id> is not a member of group <group>`으로 거부한다.

## 목록이 만든 계정

Maker group을 목록에 올릴 때([makers](makers.ko.md#목록)) 에이전트 `cli`의 kind를 가진 계정이 없으면, 목록은 `core.accounts.add {plugin: "agents", id: <cli>, kind: <cli>}`를 실행하고 정의를 저장하기 전에 계정을 다시 읽는다. 다른 kind의 계정이 가진 식별자 같은 core의 거부는 그 문구로 목록을 실패시킨다. 목록은 다른 계정을 만들지 않는다.

## 계정 home

Agent CLI는 login과 설정을 configuration home에 두므로, 한 CLI의 두 계정은 각자 home을 가질 때만 두 login을 가진다. 계정의 home은 core의 shared root에 있는 `<account-folder>/<id>`이며, 모든 soksak 애플리케이션이 쓰는 folder 하나이므로 한 애플리케이션에서 한 login이 다른 애플리케이션에서도 유지된다. core는 계정과 함께 home을 만들거나 같은 kind의 home을 다시 쓰고, 삭제는 home을 남긴다. 페이지는 folder를 시작 값 `accountsFolder`에서 읽고, 그 값이 없는 시작은 거부한다. core가 부르는 home을 담는 다른 folder가 없기 때문이다. 각 계정 program과 `home-prepare`의 인자 `<home>`은 pattern `/.+/accounts/agents/[a-z0-9_-]{1,40}`, 곧 agents의 home folder와 core의 식별자를 가지므로 host는 그 folder 밖의 home을 거부한다. `test/manifest-shape.test.mjs`가 core가 부르는 home으로 pattern을 검사한다. `claude`는 변수 `CLAUDE_CONFIG_DIR`에서, `codex`는 `CODEX_HOME`에서 home을 읽고, kind의 program은 그 이름 `claude` 또는 `codex`이며 session의 `PATH`에서 찾는다.

`plugin.json`은 kind `claude`(label `Claude Code`)와 `codex`(label `Codex`), 그리고 인자 `<kind> <home>`을 받는 program `account-status`, `account-login`, `account-logout`, 곧 `plugin:bin/account-status.mjs`, `plugin:bin/account-login.mjs`, `plugin:bin/account-logout.mjs`로 `accounts`를 선언한다. 각 program은 home의 변수를 home으로 둔 채 CLI의 문서화된 명령을 실행하며, 비밀을 출력하지 않고 token 파일을 읽지 않는다.

- `account-status`는 `{login, source, until, usage}`를 출력한다. `claude`면 `claude auth status --json`을 실행한다. 이 명령은 `loggedIn` `true`면 0으로, `false`면 1로 끝난다. `login`은 `loggedIn`이고 `until`은 `loginExpiresAt`이다. home이 아닌 `configDirectory`는 두 폴더를 밝히는 오류다. 그때 CLI는 다른 login을 읽기 때문이다. `authMethod`가 없는 status는 source를 알 수 없으므로 오류다. `source`는 `login`이 `false`이거나 `authMethod`가 구독 login인 `claude.ai`이면 `null`이다. `api_key` login이면 `apiKeySource`이고, 그 밖에는 `authMethod` 자체(`oauth_token`, `third_party` 등)로, login을 덮는 인증을 이름 짓는다. `codex`면 `codex login status`를 실행하며, 종료 상태 0은 `true`, 1은 `false`이고 `until`은 `null`, `source`는 `null`이다. status가 덮는 인증을 이름 짓지 않기 때문이다.
- login된 `codex` 계정의 `usage`는 `codex app-server`의 요청 `account/rateLimits/read`가 주는 window `primary`와 `secondary`를 담는다. program은 server의 표준 입력으로 `initialize` 뒤에 이 요청을 보낸다. `used`는 `usedPercent`이고 `resets`는 ISO 8601 text로 쓴 `resetsAt`이다. `claude` 계정의 `usage`는 계정의 마지막 session의 status line이 받은 `rate_limits`의 window `five_hour`와 `seven_day`를 담으며([claude의 사용량](#claude의-사용량)), `resets_at`이 지난 window는 뺀다. login되지 않은 계정의 usage는 `[]`다.
- window의 label은 그 길이다. 하루보다 짧은 정시간 길이는 `<n>시간`, 정일 길이는 `<n>일`이므로, 두 CLI의 window가 한 형식을 가진다.
- `account-login`은 `claude auth login` 또는 `codex login`을 실행한다. 이 명령은 시스템 기본 브라우저에서 sign-in page를 열며, program은 CLI의 상태로 끝난다. program을 끝내는 signal은 CLI를 먼저 끝낸다. `claude`의 login이 끝나면 home의 [shared settings](#shared-settings)를 쓴다.
- `account-logout`은 `claude auth logout` 또는 `codex logout`을 실행한다.
- CLI의 다른 종료 상태는 CLI 오류 출력의 마지막 줄을 담은 program의 오류다.

이유: sign-in page는 native application의 OAuth가 요구하는 대로 시스템 브라우저에서 열리고(RFC 8252: authorization request에 embedded user agent를 쓰지 않는다), soksak은 token을 갖지 않는다. 두 CLI 모두 codex app server의 요청 외에는 session 밖의 사용량 명령을 문서화하지 않았으며, claude의 status line은 limit의 문서화된 interface다.

### claude의 사용량

home은 shared settings로 plugin의 status line `plugin:bin/statusline.mjs`를 받는다. 이 program은 Claude Code가 status line에 주는 JSON의 `rate_limits`를 `<home>/soksak-usage.json`에 mode `0600`의 새 파일로 쓰고 경로 위로 이름을 바꾸고 세션의 입력을 둔 뒤([중계](sessions.ko.md#중계)), home의 `soksak-shared-settings.json`에 보관된 사람의 status line 명령을 같은 입력으로 실행하고 그 출력을 출력한다. session이 아직 응답을 받지 않은 home에는 사용량이 없다.

### Shared settings

home은 사람의 설정을 받아서, member가 사람이 이미 답한 것, 예를 들어 권한을 우회하는 mode의 경고를 다시 묻지 않는다. `account-login`은 사람의 설정 파일 `$HOME/.claude/settings.json`의 key를 `<home>/settings.json`으로 복사한다. 인증 key(`apiKeyHelper`, `awsAuthRefresh`, `awsCredentialExport`, `forceLoginMethod`, `forceLoginOrgUUID`)와, 이름에 `KEY`, `TOKEN`, `SECRET`, `PASSWORD`가 들어간 `env`의 각 변수는 제외한다. home의 `statusLine`은 plugin의 status line이고, home의 `hooks`는 사람의 훅 뒤에 [중계](sessions.ko.md#중계)의 훅을 담는다. 복사한 값은 `<home>/soksak-shared-settings.json`에 보관하고, 사람의 값이 보관된 값과 다를 때만 home의 key를 바꾼다. 그래서 home 안에서 한 변경은 사람이 그 key를 바꿀 때까지 남는다. 사람이 지운 key는 home이 아직 보관된 값을 가질 때 home에서 지운다. 각 파일은 mode `0600`의 새 파일로 쓰고 경로 위로 이름을 바꾸며, `$HOME/.claude`에는 아무것도 쓰지 않고 link를 만들지 않는다. `codex`의 home은 설정을 받지 않는다. 사람의 설정 파일이 없으면 빈 설정이며, JSON object가 아닌 파일은 `account-login: <path> is not a JSON object`로 거부한다.

## Home 준비

member를 시작할 때마다 계정 home을 session을 열기 전에 준비한다. 정의의 launch는 선언된 program `home-prepare <kind> <home> <folder>`(`bin/home-prepare.mjs`)을 실행하며, program이 0이 아닌 값으로 끝나면 그 오류 text와 함께 시작을 거부하므로 session은 열리지 않는다. `claude`, 곧 login 계정이나 interface가 `claude`인 provider 계정이면 program은 다음을 한다. provider 계정의 공유 설정에서는 그 계정을 provider에서 벗어나게 하는 것을 뺀다([provider](#provider)).

- [계정 home](#계정-home)이 정한 대로 home의 공유 설정을 쓴다.
- 사람의 `.claude` folder 아래 `agents`, `commands`, `skills` folder의 각 file을 내용이 다르면 home의 같은 상대 경로에 복사한다. 복사한 경로는 home의 `soksak-copied-files.json`에 적는다.
- 이전 시작이 복사했고 사람에게 더는 없는 file을 지운다. 지운 뒤 빈 folder도 지운다. member가 스스로 만든 file은 목록에 없으므로 지우지 않는다.
- 사람에게 그 file이 있고 내용이 다르면 home의 `CLAUDE.md`를 한 줄 `@<사람의 home>/.claude/CLAUDE.md`로 쓴다. 그래서 사람의 instruction을 참조로 가져온다. 사람에게 그 file이 없으면 home의 `CLAUDE.md`가 정확히 그 줄만 가질 때 지운다. 다른 내용이면 그대로 두고 program 출력에 보고한다.

복사한 folder 자체나 그 아래의 symbolic link, 예를 들어 사람이 skill 저장소에서 link한 skill은 따라간다. home은 그 대상의 내용을 link의 경로에 일반 file로 받고, 대상 안에도 같은 검사를 하며, 그 경로는 다른 file의 경로처럼 목록에 적고 지운다. 가리키는 것이 없는 link는 아무것도 복사하지 않고 그 경로를 program 출력에 보고한다. 사람의 Claude Code도 거기서 아무것도 읽지 않기 때문이다. program은 다음 link를 그 경로와 함께 거부하고, 그 시작에서는 아무것도 복사하지 않는다.

- 자기 자신이나 자기를 담은 folder로 돌아가는 loop의 link. 그 내용에는 끝이 없기 때문이다.
- 대상이 복사한 folder 밖의 사람의 `.claude` folder이거나 그 안에 있는 link, 사람의 `.claude.json`인 link, 계정 home들의 folder 안에 있는 link, 그리고 대상이 그중 하나나 사람의 home을 담는 link. 그곳에는 사람과 계정의 login과 설정이 있고, home은 그것을 인증 key를 뺀 공유 설정으로만 받기 때문이다.

program은 사람의 folder에 아무것도 쓰지 않고 link를 만들지 않는다. 그래서 자기 home에 쓰는 member는 사람의 folder에 쓰지 않는다.

`codex`이면 program은 세 번째 인자로 member의 작업 folder, 절대 경로 folder를 받고, 그 trust를 `<home>/config.toml`에 `[projects."<folder>"]` table과 `trust_level = "trusted"`로 쓴다. codex가 문서화한 trust 키다. 그 folder의 table이 있으면 다른 key는 두고 `trust_level`만 바꾼다. file이 없으면 만들고, file의 다른 내용은 둔다. file이 같은 경로를 다른 형식, 예를 들어 다른 quoting으로 적었으면 file과 folder를 밝히는 오류로 거부하고 file은 그대로 둔다. 같은 folder의 table이 둘이면 file이 잘못되기 때문이다. 이유: codex는 trust하지 않은 folder의 instruction을 읽지 않으므로, 신뢰되지 않은 folder에서 시작한 member는 그 instruction을 놓친다.

Program은 준비하는 모든 codex home, 곧 login 계정과 provider 계정의 home의 `<home>/config.toml`에 `check_for_update_on_startup = false`를 file의 첫 줄, 모든 table 앞에 쓰거나, 그 key의 앞선 최상위 줄이 있으면 그 자리에서 값을 바꾼다. file의 다른 key와 table은 둔다. 이유: plugin이 시작한 session의 prompt에는 사람이 없는데, codex 0.175.0은 새 release가 있으면 한 home의 두 번째 시작에서 `Update now`, `Skip`, `Skip until next version`(질문 `startup/update`)을 묻고 답할 때까지 prompt를 읽지 않는다(A204).

Program은 준비하는 모든 codex home에서 codex의 model 질문에도 답해 둔다. `codex debug models --bundled`는 설치된 codex의 catalog를 `{models: [{slug, upgrade}]}`로 출력하고, program은 `upgrade`가 `model`을 가리키는 model마다 `<home>/config.toml`의 table `[notice.model_migrations]`에 `"<slug>" = "<upgrade.model>"`을 쓴다. 사람이 `Use existing model`로 답할 때 codex가 직접 쓰는 값이다. file의 다른 key와 table은 둔다. codex가 0이 아닌 값으로 끝나거나, 시작하지 못하거나, 다른 형식을 출력하면 table 없이 두고 출력에 알린다. 그때 codex가 묻는 질문은 그 제목으로 시작을 실패시키기 때문이다([첫 메시지](#첫-메시지)). 이유: `-m gpt-5.6-luna`로 시작한 codex 0.175.0은 입력란 앞에 `Try new model`과 `Use existing model`을 묻는데, model은 계정이 정하므로 답은 계정이 정한 model이다(A206).

## 해석

정의의 program과 인자는 저장하지 않는다. 읽는 쪽이 계정과 저장된 `account-folder`로 해석한다. `program`은 `env`이고 `args`는 `["<variable>=<account-folder>/<id>", <kind>, ...]`이므로, CLI는 계정의 home에서 시작해 그 login을 쓴다. `launch`가 있는 정의는 `launch.env`의 항목을 이름 순서대로 `<name>=<value>`로 home 변수 뒤에 더하고 `launch.args`를 뒤에 붙인다. 계정이 정의되지 않은 정의와 `account-folder`가 `null`인 동안의 해석은 기본값으로 해석하지 않고 거부한다. `launch.secrets`는 인자를 더하지 않는다. 그 항목은 `secrets`로 돌려주며 각각 `{name, plugin, key}`이고 이름순이다([비밀 값](#비밀-값)).

## CLI 인터페이스

plugin은 CLI 인터페이스 표 하나를 둔다. 에이전트 CLI마다 항목 하나이며, 계정의 kind가 이름 붙이는 program의 base name을 key로 쓴다(`ui/accounts.js`). 항목은 `core.session.open`이 받는 입력 `input`을 담는다(core F1972). `steer`는 붙여 넣은 글 뒤에 쳐서 그 글을 실행 중인 작업의 다음 지점에 전하는 글이고, `sendNow`는 있으면 그 글을 바로 전하는 글로, 쓰는 중인 글을 끊거나 실행 중인 shell이나 subagent를 background로 보낸다. core는 `core.session.send`에 `steer`를, `core.session.sendnow`에 `sendNow`를 치며 CLI를 알지 못한다.

| program | `steer` | `sendNow` |
|---|---|---|
| `claude` | Enter(`\r`) | Ctrl+X Ctrl+S(`\x18\x13`, `chat:sendNow`) |
| `codex` | Enter(`\r`) | Enter(`\r`). Codex에는 따로 된 키가 없다 |

plugin의 모든 `core.session.open`은 session CLI의 `input`을 넘기고, `agents.definition.launch`가 그것을 답하므로 자기 session을 여는 호출자도 그것을 넘긴다. 항목이 없는 program에는 `input`이 없으며, 그때 core는 `steer`로 Enter를 치고 `sendNow`를 두지 않는다. 이유: CLI의 키는 CLI와 함께 바뀌므로, CLI를 아는 plugin이 그 CLI의 다른 지식 옆에 선언하고 core는 그 선언대로 보낸다.

## Provider

custom provider 계정([custom providers](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#custom-providers))은 provider의 interface CLI를 login 대신 API key로 provider의 gateway에 대고 실행한다(A203). `plugin.json`은 `accounts.providers`에 provider `mesh-claude`(interface `claude`)와 `mesh-codex`(interface `codex`)를 둘 다 base `https://ai-mesh.24x365.online`으로 선언한다. Anthropic의 API key를 가진 사람을 위해 `claude-api`(interface `claude`)를 base `https://api.anthropic.com`으로 선언한다(A209). Z.AI의 key를 가진 사람을 위해 `glm`(interface `claude`)을 base `https://api.z.ai/api/anthropic`과 mapping `opus`, `sonnet`은 `glm-5.4`, `haiku`, `fast`는 `glm-5.3-flash`로 선언한다(A213). `claude-api`는 core가 새 계정에 주는 mapping `models`도 선언한다. `opus`는 `claude-opus-5-5`, `sonnet`은 `claude-sonnet-5-5`, `haiku`와 `fast`는 `claude-haiku-5-5`다. `ui/accounts.js`의 `PROVIDERS`가 같은 표를 가지며 test가 둘을 비교한다. core는 key를 keychain에, 기록 `{id, kind, models}`를 plugin key `accounts`에 둔다. plugin은 key를 읽지 않는다.

- **시작.** provider 계정의 정의를 해석하면 interface의 CLI를 그 CLI의 home 변수와 key가 없는 provider 변수로 시작한다. `claude`는 `ANTHROPIC_BASE_URL=<base>`와 mapping 각 alias의 변수(`opus` `ANTHROPIC_DEFAULT_OPUS_MODEL`, `sonnet` `ANTHROPIC_DEFAULT_SONNET_MODEL`, `haiku` `ANTHROPIC_DEFAULT_HAIKU_MODEL`, `fast` `ANTHROPIC_SMALL_FAST_MODEL`), `codex`는 첫 행의 인자 `-m <model>`이다. secret은 key를 계정으로 `{name, plugin: "agents", account}`처럼 가리키며, 변수는 `claude`가 `ANTHROPIC_AUTH_TOKEN`, `codex`가 `SOKSAK_PROVIDER_API_KEY`다. soul session은 deferred로 열고 `core.session.start` 전에 `core.session.secrets`로 그것을 더하므로, core가 key를 읽어 세션의 sidecar에만 보낸다. error 줄이 있는 mapping은 시작에서 `account <id> models row <n>: <text>`로 거부된다.
- **Home.** `home-prepare`는 provider kind를 받아 그 interface의 home을 준비한다. `codex`면 `config.toml` 맨 앞에 `model_provider = "soksak-provider"`와 `name`, `base_url = "<base>/v1"`, `wire_api = "responses"`, `env_key = "SOKSAK_PROVIDER_API_KEY"`가 있는 table `[model_providers.soksak-provider]`를 쓰고 [home 준비](#home-준비)가 쓰는 `check_for_update_on_startup` 줄 뒤에 folder의 table을 남긴다. 파일은 key를 갖지 않는다. `claude`면 claude가 설정 옆에 두는 configuration `<home>/.claude.json`에 `hasCompletedOnboarding` `true`와, `projects` 아래 작업 folder 항목의 `hasTrustDialogAccepted` `true`를 쓴다. 이 값들은 사람이 login tab에서 첫 시작 설정을 마치고 folder를 trust할 때 claude가 직접 쓰는 값이다. 파일의 다른 key는 남기고, JSON object가 아닌 파일은 `home-prepare: <path> is not a JSON object`로 거부하며, 파일이 바뀔 때만 mode `0600`의 새 파일로 써서 경로 위로 rename하고, claude가 쓰는 JSON 형식으로 쓴다. 파일은 key를 갖지 않는다. provider 계정도 login 계정처럼 사람의 member이므로, 그 home은 같은 설정, hook, 권한, 복사한 folder, `CLAUDE.md` import를 받고 사람의 skill은 그 session에서 동작한다. 공유 설정에서는 session을 provider에서 벗어나게 하는 것만 뺀다. key `model`과, `env`에서 provider가 정하는 변수(`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, 각 alias의 변수)와, 다른 model이나 cloud를 고르거나 다른 주소의 header를 담는 변수(`ANTHROPIC_MODEL`, `ANTHROPIC_CUSTOM_HEADERS`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY`)다. `ui/accounts.js`의 `routesOfPerson`이 앞의 묶음을 시작의 변수에서 만든다. 이유(claude 2.1.346을 local server로 측정): `settings.json`의 `env` 변수는 process의 같은 변수를 이긴다. 그래서 사람의 `ANTHROPIC_BASE_URL`이 있으면 계정의 key가 사람의 주소로 갔고, `model`의 전체 model 이름은 mapping 대신 provider로 갔다(A206). 설정이 `base`와 다른 주소를 정하면 시작을 file과 변수의 이름으로 거부한다. `home-prepare`는 home의 `settings.json`과 작업 folder의 `.claude/settings.json`, `.claude/settings.local.json`의 `env`를 읽고, 정의의 해석은 launch를 읽는다. 이유(같은 방법으로 측정): 세 file은 모두 process의 변수를 이기므로 주소를 정한 작업 folder가 계정의 key를 받게 되고, folder의 trust 질문에는 `home-prepare`가 이미 답했다. 상위 folder의 설정은 읽지 않는다(A214). `.claude.json`을 쓰는 이유: provider 계정에는 login tab이 없고, claude 2.1.346은 `hasCompletedOnboarding`이 없는 home에서 prompt를 읽기 전에 text style을 묻고, 이어서 그 folder를 trust하는지 묻는다(A204).
- **상태.** provider 계정에는 login이 없다. core는 그 계정의 account 프로그램을 실행하지 않고 key 상태를 보이므로, `account-status`, `account-login`, `account-logout`은 pattern `(claude|codex)`를 유지한다.
- **읽는 쪽.** 정의 대화상자의 계정 select는 provider 계정을 provider label로 보이고, CLI의 home 목록은 그 interface의 provider 계정을 담는다.

- **저장된 provider.** plugin data key `providers`(scope plugin, 기본값 `[]`)는 `accounts.providers`의 provider마다 `{id, interface}`를 선언된 순서로 가진다. 서비스는 시작할 때마다 `runtime.data.change`로 이 값을 쓰며, 이전 값을 대체하므로 바뀐 선언이 저장된 값을 바꾼다(A208). `ui/providers.js`는 plugin.json의 `accounts.providers`에서 `scripts/build-providers.mjs`로 만들어지고, 계정은 그 module을 읽으므로 표를 손으로 쓰지 않는다. module이 선언과 다르면 test가 실패한다. key, label, base는 저장하지 않는다. 방이 계정 provider의 interface를 이 key에서 읽기 때문이다. 서비스가 처음 시작하기 전에는 key가 값을 갖지 않으므로, 방은 그런 계정을 거부하고 provider 이름을 보인다.

## 비밀 값

`launch.secrets`의 항목은 plugin의 secret 설정 값인 변수를 이름 붙인다([makers](makers.ko.md#group-object)). 기록은 `plugin`과 `key`만 저장한다. 값은 session마다 다음 단계로 core를 떠나며, 어느 단계도 값을 기록, 레이아웃, 상태, 로그, 인자 목록에 쓰지 않는다.

1. agents가 `core.settings.secret.read {plugin, key}`로 읽는다. core는 설정의 consumer가 agents이므로 값을 agents에게만 돌려주며, agents는 2단계의 open 요청을 보낼 때까지 값을 메모리에 둔다. 저장된 값이 없으면 agents는 session을 열기 전에 `secret <plugin>.<key> has no stored value for variable <name>`으로 거부한다.
2. agents가 `core.session.open {plugin, params, size, env, deferred: true, input}`으로 terminal session을 연다. `input`은 CLI의 입력이다([CLI 인터페이스](#cli-인터페이스)). `env`는 비밀 변수마다 `{name, value}`를 담는다. core는 `env`의 값을 secret으로 검사하여 vt 사이드카로 보내는 open 메시지에만 담으며, 사이드카는 값을 메모리에만 둔다. `deferred`이므로 프로세스는 아직 시작하지 않는다([owned sessions](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#owned-sessions)).
3. agents가 `core.session.start {session}`로 프로세스를 시작한다. 사이드카는 변수를 프로그램 프로세스의 환경에만 설정한다. 인자 벡터에도, 서비스의 환경에도 넣지 않는다.
4. 메시지가 있으면 agents가 `core.session.send {session, text}`로 보낸다.

start나 send가 거부되면 agents는 `core.session.end {session}`으로 그 session을 끝내고, 오류는 session과 거부 사유만 담으며 값은 담지 않는다. 프로세스의 환경은 같은 사용자의 프로세스가 읽을 수 있으며, 이는 CLI의 모든 환경 변수와 같다.

## Soul session

명령 `agents.session.start {group, definition?, project, message?, acceptAll?, agent?, resume?}`은 정의의 session을 연다. `message`가 주어지면 명령은 그것을 session의 첫 입력으로 보내며, `message`가 없으면 아무것도 보내지 않는다. 명령은 [서비스](service.ko.md)가 제공한다. owned session의 owner는 여는 surface이고([owned sessions](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#owned-sessions)), 서비스는 사이드바가 어떤 섹션을 보여 주든 창이 plugin을 보여 주는 동안 살아 있기 때문이다. 응답은 `{session}`이다.

- 대상은 `definition`이 주어지면 그 정의이고, 없으면 `group`의 leader다. `group`의 멤버가 아닌 `definition`은 `role <id> is not a member of group <group>`로 거부한다. 저장되지 않은 `group`은 `group <group> is not defined`로 거부한다. leader가 없는 group, 즉 멤버가 없는 group은 `group <group> has no leader`로 거부한다.
- `project`는 서비스가 있는 창의 project를 가리킨다. project가 없는 창은 명령을 `the window shows no project`로 거부한다. 그 project가 아닌 `project`는 `project <project> is not the project of this page`로 거부한다.
- 대상은 [해석](#해석)으로 정한다. 정의의 `plugin`은 core가 상태 `core.plugin-categories`에 나열하는 category `terminal`의 plugin이어야 하며, 아니면 `plugin <plugin> is not a terminal plugin`으로 거부한다.
- `message`가 주어지면 CR이나 LF가 없는 텍스트다. CR이나 LF가 있는 `message`는 session이 열리기 전에 `message must not contain CR or LF`로 거부한다. `core.session.send`는 session이 생긴 뒤에야 이를 거부하기 때문이다. 텍스트가 아닌 `message`는 `message must be a text`로 거부한다.
- `acceptAll`은 boolean, `agent`는 빈 값이 아닌 텍스트, `resume`은 텍스트의 list다. 다른 값은 session이 열리기 전에 `<name> must be <form>`으로 거부한다. form은 이 목록의 형식이다.
- session의 인자는 해석의 `args`에 다음을 차례로 더한 것이다. 인자에 없으면 `codex`에 `--no-daemon`을 더해, 프로세스가 자기 스레드를 지녀 tracker가 그것을 찾고 그 명령이 soul의 터미널 세션에서 돌게 한다. `acceptAll`이 `true`이면 종류의 accept-all 플래그로, `claude`는 `--dangerously-skip-permissions`, `codex`는 `--yolo`이며 인자에 이미 있으면 더하지 않는다(`codex`는 `--dangerously-bypass-approvals-and-sandbox`도 이미 있는 것으로 본다). `agent`가 주어지면 `--agent <agent>`, 마지막으로 `resume`의 텍스트들이다. start는 격리 인자를 더하지 않는다. 격리 인자는 `isolation`이 `true`인 `agents.definition.launch`에서만 온다.
- 명령은 `core.session.open {plugin, params, size, input}`을 실행한다. `plugin`은 정의의 값, `params`는 해석의 `{program, args, role, directory}`이며 `args`는 위의 인자를 담고 `directory`는 정의의 작업 폴더 `cwd`다. `size`는 창의 `{width, height, scale}`로, `core.window.workbench`의 `width`, `height`, `scale`이며 각각 양수다([소유 세션](service.ko.md#소유-세션)). `input`은 계정 CLI의 입력이다([CLI 인터페이스](#cli-인터페이스)). `message`가 주어지면 이어서 CLI가 받을 준비가 될 때까지 기다린 뒤 `core.session.send {session, text: message}`를 실행하고, CLI가 그것을 받을 때까지 기다린다([첫 메시지](#첫-메시지)). send가 거부하거나 CLI가 첫 메시지를 받지 않으면 `core.session.end`로 session을 끝내고, 명령은 거부 텍스트와 `session <id> ended`로 실패한다. `core.session.end`도 실패하면 거부 텍스트, `core.session.end <id> failed`와 그 거부를 담아 실패하므로 메시지 없이 열린 session이 남지 않는다.
- 명령 `agents.definition.launch {group, definition?, project, acceptAll?, agent?, resume?, isolation?}`은 정의 계정의 home을 준비한([home 준비](#home-준비)) 다음 session을 열지 않고 정의의 session 인자를 해석해 `{plugin, params, cwd, input}`을 답한다. `plugin`은 정의의 값, `params`는 `{program, args, role, directory}`이며 `args`는 start의 인자를 담고, `cwd`는 작업 폴더, `input`은 계정 CLI의 입력이며([CLI 인터페이스](#cli-인터페이스)) 항목이 없는 CLI에는 없다. session을 직접 여는 호출자는 `input`을 자기 `core.session.open`에 넘긴다. 옵션과 `project`, terminal plugin의 검사는 `agents.session.start`와 같다. `isolation`이 주어지면 boolean이며 다른 값은 `isolation must be a boolean`으로 거부한다. `directory`가 주어지면 session의 절대 폴더다. `params.directory`와 `cwd`에서 정의의 작업 폴더를 대신하며, 절대 폴더가 아닌 값은 `directory must be an absolute folder`로 거부한다. `true`이면 `claude`의 격리 인자 `--setting-sources project,local`과 `--settings {"env":{"CLAUDE_CODE_SHELL":"/bin/bash"}}`를 더하며, 이 인자는 사용자 설정, 사용자 지침, 사용자 범위 MCP 서버를 읽지 않고 도구의 shell을 bash로 둔다. 자기 session을 열고 그 정책을 적용하는 호출자, 예컨대 room만 `isolation`을 넘긴다.
- `agents.session.end {session}`은 서비스가 연 session에 대해 `core.session.end {session}`을 실행한다. 서비스가 연 적이 없는 `session`은 `session <id> was not started by agents`로 거부하며, 어떤 session도 끝내지 않는다. 서비스는 먼저 그 session을 보이는 tab의 화면 읽기를 멈추고 진행 중인 읽기를 기다린다. core가 끝난 session의 읽기를 거부하기 때문이다. 끝내기가 거부되면 읽기를 다시 시작한다(A207).
- `agents.session.send {session, text}`는 서비스가 연 session에 대해 `core.session.send {session, text}`를 실행하므로, maker group의 plugin이 자기 혼에게 나중 메시지를 보낸다. 서비스가 연 적이 없는 `session`은 `session <id> was not started by agents`로, 글이 아닌 `text`는 `text must be a text`로, CR이나 LF를 담은 `text`는 `text must not contain CR or LF`로 거부한다. 거부된 호출은 아무것도 보내지 않는다.
- 에이전트가 끝난 soul session은 그것을 보이던 탭에서 `agents.session.resume {kind, session, cwd, home, tab}`로 재개한다([명령](sessions.ko.md#명령)). 서비스는 자기가 연 session마다 시작 옵션(`group`, `definition`, `project`, `acceptAll`, `agent`)을 두고, 그 옵션과 `resume` 자리의 대화 재개 인자로 정의를 다시 시작해 자기가 소유하고 `agents.session.status`에 나열하는 새 session으로 연다. 메시지는 보내지 않는다. 서비스가 열지 않은 session은 `agents.session.send`처럼 `session <id> was not started by agents`로 거부한다.
- 상태 `agents.session.status`는 서비스가 연 session마다 `{session, state}` 항목 하나를 시작 순서대로 담는다. `state`는 `core.sessions`가 session을 나열하는 동안 `running`이고, 나열하지 않게 되면 `ended`다. 이는 session의 이벤트 `workbench.session.end` 뒤의 상태다. 서비스가 session을 연 적이 없으면 값은 `[]`이고, `core.sessions`가 값을 갖기 전에는 `null`이다. `null`도 list도 아닌 `core.sessions`의 값은 error 표시에 보고하고, 상태는 마지막 값을 유지한다.

이유: owned session만이 메시지, 종료, 상태에 쓰는 식별자를 core가 준다. session을 여는 page가 그 owner이므로 서비스가 자기 session의 상태를 가진다.

### 첫 메시지

`agents.session.start`의 첫 메시지는 CLI가 받을 준비가 되었을 때 보내고, 명령은 CLI가 그것을 받은 뒤 응답한다. CLI는 계정의 CLI([CLI 인터페이스](#cli-인터페이스)), `claude`나 `codex`다.

- 준비: 서비스는 `runtime.session.watch`로 session의 화면을 따라가며 변화마다 `core.session.read`로 읽는다([owned sessions](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#owned-sessions)). 읽은 화면이 `agents.session.clear`가 읽는 대로 빈 입력 줄을 보이면 CLI는 준비된 것이다([명령](sessions.ko.md#명령)). claude는 마지막 두 rule 사이의 `❯` 줄, codex는 `›` composer 줄이며, 비어 있거나 빈 줄의 placeholder나 흐린 텍스트만 있다. 그 전에 질문 상자가 보이면 프롬프트 앞에 사람이 없는 session은 답할 수 없으므로 `session <id> shows the question "<question>" before its message`로 실패한다. 준비되기 전에 session이 끝나면 명령은 `session <id> ended before its message`로, core가 더 따라가지 못하는 session은 그 watch의 거부로 실패한다.
- 받음: `core.session.send` 뒤에 `core.sessions`가 보고하는 session의 program state가 send 뒤에 도착한 보고에서 `working`이나 `blocked`이면, 또는 send 뒤에 읽은 화면이 빈 입력 줄을 보이고 그 위에 메시지(공백 제외)를 보이면 메시지를 받은 것이다. CLI는 줄을 받을 때 입력 줄을 비우고 그 줄을 기록의 프롬프트로 그리기 때문이다. 시작이 연 session에는 메시지 전에 기록이 없으므로 화면의 메시지는 받은 줄뿐이다. 한 단어의 turn은 서비스가 `core.sessions` 값을 받기 전에 `working`과 `idle`을 다시 보고할 수 있으므로(r15-mesh의 codex 0.175.0에서 측정) 보고와 함께 화면도 판단한다. send 뒤의 보고가 `idle`이고 그 보고 뒤에 읽은 화면의 입력 줄이 아직 메시지를 담으면 받지 않은 것이며 `<kind> stays idle and the input line still holds "<message>"`로 실패한다. 메시지를 받기 전에 session이 끝나면 `session <id> ended before it took its message`로 실패한다.
- session이 열려 있는 동안 준비나 turn의 기다림이 실패하면 거부된 send처럼 session을 끝낸다. 명령은 `session <id> got no message: <reason>; session <id> ended`로 실패한다. 끝난 session은 다시 끝내지 않는다.
- 기다림은 다른 화면 기다림처럼([화면 기다림](sessions.ko.md#화면-기다림)) 화면과 `core.sessions`의 변화만 따르며, 간격도 시간 제한도 없다. send 뒤 아무것도 보고하지 않는 idle 프로그램은 보고나 session의 끝까지 명령을 기다리게 한다.

결정과 이유: core는 sidecar가 session을 가지는 즉시 `core.session.send`의 paste와 steer 입력을 친다. 입력 줄을 아직 그리지 않은 CLI는 아직 터미널을 받지 않았다. claude 2.1.346과 codex 0.175.0에서 측정하면 `core.session.start` 직후의 send는 메시지를 turn 없이 입력 줄에 남기고, 빈 입력 줄이 그려진 뒤의 send는 매번 turn을 시작한다. 그래서 CLI를 아는 session의 owner가 입력 줄을 기다리고, 프로그램을 모르는 core는 send를 그대로 둔다. turn 확인이 없으면 메시지를 잃은 시작도 일을 시작한 시작처럼 `{session}`을 응답한다.

## 거부

Reader는 다른 형식의 저장 값을 `agents project data`, key, 규칙을 담은 오류로 거부한다. 예를 들면 `agents project data definitions: definition <id> must have the members account, cwd, name, plugin and role, and maker with launch or neither`이다. 어떤 값도 변환하지 않는다.

## 읽는 쪽

clubhouse room은 key `accounts`, `account-folder`, `definitions`를 `runtime.data.get {key, plugin: "agents"}`(core F1075)로 읽고 위의 해석을 적용한다. 의존하는 쪽이 이 plugin의 module을 import하게 하는 조항이 없으므로 해석 규칙의 사본을 가진다.

## Settings page

settings tab의 agents plugin page는 core의 선언으로 계정을 보인다. 계정마다 login과 사용량, core의 버튼을 가진 행이 있는 그룹 계정이다([accounts](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.ko.md#accounts)). plugin에는 settings view가 없고, 계정에 대한 자기 명령이나 status가 없다.

## 컨트롤과 대화상자

사이드바에서 `혼`(souls)이라는 이름을 가진 정의 섹션은 그룹과 그 정의를 나열한다. 이 컨트롤들은 선언된 command를 실행하며, 그룹이나 정의를 추가하거나 바꾸는 양식은 window의 대화상자다(`plugin.json`의 `dialogs`, [dialogs](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#dialogs)).

- 페이지는 아이콘 `plus`의 버튼 `그룹 추가`를 머리 오른쪽 끝에 design의 component로 그린다. 버튼은 element `agents.definitions.add-group`으로 등록되며, 이 element는 `agents.group.open`을 실행하고, 이 command는 대화상자 `group`을 연다. core가 섹션 action을 더 이상 그리지 않으므로 `plugin.json`은 `actions`를 선언하지 않는다([sidebar](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#sections)). 그룹이 없는 동안 섹션은 맨 위에 `그룹이 없어요.`를 보인다.
- 그룹 대화상자에는 이름 필드와 추가 버튼이 있다. 이름 필드는 저장된 그룹 중에 `default`라는 이름의 그룹이 없으면 `default`를, 있으면 빈 값을 보인다. 이름 필드의 Enter와 추가 버튼은 `agents.group.add {name}`을 실행하고, 이 command는 `agents.group.create {name}`을 실행한 뒤 그룹의 식별자와 함께 대화상자를 닫는다. 그룹이 이미 가진 이름은 거부되며, 대화상자는 거부 문구를 보이고 아무것도 저장하지 않는다. 저장된 그룹이 추가되면 대화상자는 그룹의 식별자와 함께 닫힌다. 대화상자의 `agents.group.create`, `agents.definition.define`, `agents.definition.change`는 저장하고 호출자에게 식별자로 답하며 대화상자를 열어 둔다. 닫기는 대화상자를 기다리는 모든 호출을 `surface-closed`로 끝내기 때문이다. 대화상자는 add와 save command만 명시적으로 끝낸다.
- 그룹 행 오른쪽 끝의 `+`(element `agents.definitions.add-definition`)는 `agents.definition.open {group}`을 실행하며, 이 command는 식별자 없이 대화상자 `definition`을 열어 그룹에 정의를 추가하게 한다.
- 정의 행의 아이콘(element `agents.definitions.leader`)은 로봇 이모지나 그 program의 아이콘을 보이고, 그 group leader의 행에서는 별 이모지(U+2B50)를 보인다. 아이콘을 누르면 그 행의 group과 식별자로 `agents.group.leader {group, id}`가 실행되고 행은 선택되지 않는다. 그래서 다른 member의 아이콘을 누르면 별이 그 행으로 옮겨 간다.
- 정의 행을 더블클릭하면 `agents.definition.open {group, id}`가 실행되며, 대화상자 `definition`이 그 식별자로 열린다. 대화상자는 저장된 record와 `core.roles`에서 그 식별자의 role을 보인다. 보이는 값은 이름, 계정, 작업 폴더, role 텍스트, 한국어 role 텍스트, role 파일이다. 저장은 `agents.definition.change`를 실행하고 대화상자를 닫는다.
- 대화상자 `definition`의 필드는 이름, 계정(저장된 계정을 저장된 순서대로 담은 select이며, 각 option은 `<id> (<kind label>)`을 보인다), 작업 폴더, role 텍스트, 한국어 role 텍스트, role 파일(한 줄에 절대 경로 하나)이다. 저장 버튼은 `agents.definition.save {group, id, name, account, cwd, text, ko, files}`을 실행하며, `id`는 대화상자가 열릴 때 만든 새 식별자다. 이 command는 `agents.definition.define`을, 저장된 정의면 `agents.definition.change`를 실행한 뒤 식별자와 함께 대화상자를 닫는다. 계정은 여기서 고르고, 추가, login, 삭제는 [settings page](#settings-page)에서 한다.
- 저장이나 추가의 거부는 대화상자 page, 곧 그 page의 error display에 거부 문구와 함께 보이고, 그 순간 `runtime.error`로 기록된다. 대화상자는 열린 채로 있고 저장된 값은 바뀌지 않는다. 각 필드는 자기가 주는 parameter와 함께 저장 command를 표시하므로, 필드는 연결된 control이다. 취소 버튼과 Escape는 `agents.dialog.cancel`을 실행하며, 이 command는 아무것도 바꾸지 않고 대화상자를 닫는다. 대화상자 page는 parameter 읽기, composition, 저장된 값 읽기 같은 다른 모든 시작 단계보다 먼저 취소 버튼, Escape, `agents.dialog.cancel`을 등록한다. 실패한 시작 단계는 거부로 보이고 기록되며, 취소 버튼과 Escape는 그래도 대화상자를 닫는다.

`agents.definition.change`는 `agents.definition.define`의 검사를 실행하고, 식별자가 그룹의 member이고 저장된 정의여야 한다고 요구한다. 같은 식별자로 `core.role.define`을 호출해 role을 다시 정의하며, 이름, 계정, 작업 폴더를 저장한다. record의 plugin, maker, launch는 그대로 둔다.

command는 그것을 바인딩한 대화상자의 document에서 실행된다. 페이지는 자신이 등록한 command만 실행하기 때문이다. 섹션의 control은 [서비스](service.ko.md)의 command를 실행한다. 대화상자와 서비스는 규칙을 `ui/definition-commands.js`에서 공유하며, 양식의 순수 규칙은 `ui/dialog-rules.js`에 있다.

## 대화상자의 계정 상태

계정 select는 core의 status `core.accounts`를 읽는다. 이는 plugin `agents`의 항목이다([accounts](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#accounts)). core가 계정의 status program을 실행하며, 마지막 실행이 실패한 계정은 `error`가 실패 텍스트로 설정된다. 로그인이 없으면 `login`은 `false`이고, 로그인이 없는 것은 오류가 아니다. 대화상자는 시작할 때와 select가 바뀔 때마다 상태를 읽으며, core가 보내는 상태의 각 발행 값을 유지한다.

- 대화상자는 선택된 계정의 `error`를 거부를 보이는 error 표시, 즉 오류 표시 element에 보이며, 텍스트가 나타날 때 `runtime.error`로 기록한다. 표시는 현재 상태만 보여 준다. `error`가 `null`인 계정은 로그인이 없는 경우를 포함해 표시를 지우며, 선택된 계정이 상태에 없으면 아무것도 보이지 않는다.
- `plugin`이 `agents`가 아닌 상태는 같은 표시에 `core.accounts status is for plugin <plugin>, not agents` 텍스트로 보인다.
- 대화상자는 status program을 직접 실행하지 않으므로, 계정 상태가 바뀌는 시점은 core의 읽기가 정한다. 그 읽기는 plugin 페이지, 추가, 로그인, 로그아웃, 창의 key window 전환이다([accounts](https://github.com/soksak-app/core/blob/main/docs/spec/plugins.md#accounts)). 대화상자는 member를 시작하지 않으므로 member 시작 시점의 상태 읽기는 없다.
