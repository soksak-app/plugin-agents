# 에이전트 plugin

[English](README.md)

에이전트 plugin: 프로젝트의 에이전트 CLI 계정, 실행 중인 에이전트와 에이전트 정의를 사이드바 section으로 보여 준다. 각 창은 plugin의 [서비스](docs/spec/service.ko.md)를 실행하고, 서비스는 사이드바가 어떤 section을 보여 주든 plugin의 명령과 상태를 제공한다. Plugin 형식은 soksak core spec(`docs/spec/plugins.md`)이 정한다.

```sh
make install                                # clone 후 한 번: 고정된 dependency를 설치한다
make test                                   # 이 plugin의 test
make check                                  # 고정된 kit release의 document 검사와 command 이름 검사
make pack OUT=<folder>                      # plugin release
make install-hooks                          # clone 후 한 번: commit 때 commit message와 record를 검사
```

`make check`는 `package.json`이 pin한 kit의 document 검사와 command 이름 검사를 실행한다. Application은 release를 설치할 때 `plugin.json`을 검증한다.

Checklist는 [docs/features.md](docs/features.md)다.

## Release

`main` push와 pull request는 `.github/workflows/ci.yml`의 검사를 실행하고, push는 아무것도 release하지 않는다. 사람이 로컬에서 확인한 뒤 `gh workflow run release.yml -R soksak-app/plugin-agents --ref main`으로 release를 시작한다. 그 run은 같은 검사를 실행하고, kit의 release gate는 원격에 tag가 없을 때만 `package.json`이 선언한 version을 release한다.
