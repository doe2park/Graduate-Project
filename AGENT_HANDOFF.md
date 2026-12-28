# Campus Digital Twin V2 인수인계

PC와 모바일 Codex가 공유하는 기준은 [원격 V2 브랜치](https://github.com/doe2park/Graduate-Project/tree/codex/campus-twin-v2)의 커밋과 [PROJECT_STATUS.md](PROJECT_STATUS.md)다. 각 기기의 미커밋 파일과 채팅 내용은 자동으로 전달되지 않는다.

## 작업 시작

1. 저장소가 `doe2park/Graduate-Project`이고 현재 브랜치가 `codex/campus-twin-v2`인지 확인한다. 다른 작업자의 변경이 있으면 그대로 보존한다. 기존 Claude 작업 폴더를 전환하거나 초기화하지 않는다.
2. Git 사용 환경에서는 아래 명령으로 원격 변경을 먼저 확인한다. GitHub 연결만 있는 환경에서는 같은 브랜치의 최신 커밋과 아래 두 파일을 직접 읽는다.

```sh
git status --short --branch
git remote get-url origin
git fetch origin codex/campus-twin-v2
git log -5 --oneline FETCH_HEAD
git show FETCH_HEAD:PROJECT_STATUS.md
git show FETCH_HEAD:AGENT_HANDOFF.md
```

3. 깨끗한 V2 작업 폴더에서 `git merge --ff-only FETCH_HEAD`로 최신 내용을 반영한다. 로컬과 원격이 갈라져 있으면 양쪽 커밋을 확인하고 작업을 보존한 채 통합한다. 지정된 최초 기준 커밋으로 되돌리지 않는다.
4. 현재 우선순위는 [다음 작업](PROJECT_STATUS.md#다음-작업)에서 읽는다. 최근 실험은 별도 브랜치나 PC에만 있을 수 있으므로 원격에 존재하는 내용을 기준으로 판단한다.

<a id="checks"></a>
## 검증

저장소 루트에서 실행한다. Windows에서는 Git 원본의 LF 줄바꿈을 유지한다. 일부 테스트는 HTML 원본 해시와 줄 단위 코드에 의존한다. 부분 복제 시 `legacy/`의 테스트 자료도 필요하다.

```sh
node --test tests/campus-v2.test.mjs tests/campus-map-honesty.test.cjs tests/campus-dash-link.test.cjs tests/energy-dashboard.test.cjs
```

전체 Node 테스트는 three가 있어야 모두 실행된다. 없으면 7개 파일이 `Cannot find package 'three'`로 실패한다. 설치 폴더 `tools/node_modules/`는 Git에서 제외되어 있다. 아래는 bash 기준이다.

```sh
npm ci --ignore-scripts --prefix tools
THREE_MODULE="$PWD/tools/node_modules/three/build/three.module.js" node --test tests/*.test.mjs tests/*.test.cjs
```

새 복제에서 정상 결과는 실패 0개, 건너뜀 19개다(2026-12-28 확인). 건너뛴 것은 대부분 저장소에서 뺀 `scan-assets/` 같은 파일이 필요한 테스트다. 그 밖의 실패는 `git ls-files --eol`로 CRLF 여부부터 확인한다. 실패가 있으면 개수와 함께 테스트 이름을 기록한다. 분류는 [진행 현황](PROJECT_STATUS.md)의 2026-12-24 기록에 있다.

화면을 확인할 때는 V2 폴더를 웹 루트로 사용한다. `/campus-twin/`을 열고 전력 패널의 이력 슬라이더, 재생 배지, 최신값 복귀를 점검한다. 기존 공개 URL은 배포된 버전이므로 V2 검증에 사용할 경우 소스가 같은지 먼저 확인한다.

## 작업 완료

- `PROJECT_STATUS.md`에 날짜, 작업 내용, 실제 확인한 결과, 미검증 범위, 다음 작업을 남긴다. 이 문서에는 실행 방법과 다음 작업자가 알아야 하는 제약, 변경된 인수인계 사항을 반영한다.
- 커밋할 파일을 명시적으로 선택하고 `git diff --cached --check`와 `git diff --cached --stat`로 범위를 확인한다. 원격을 다시 확인하고 다른 작업이 추가됐다면 두 기록을 모두 보존하고 재검증한다.
- V2에만 일반 푸시한다. GitHub API를 사용할 때도 최신 원격 커밋을 부모로 삼고 강제 갱신하지 않는다. 완료 보고에는 원격에 반영된 커밋 링크와 미완료 항목을 포함한다.

```sh
git push origin HEAD:refs/heads/codex/campus-twin-v2
git rev-parse HEAD
git ls-remote origin refs/heads/codex/campus-twin-v2
```

## 최근 인수인계 · 2026-12-17

- `GRIMES_WALK=1`을 추가하면 Grimes 테스트가 실제 키 입력으로 18초 전진, 6초 후진하고 1층 C와 B 통과, 회전과 WebGL 유지 여부를 검사한다. 출력은 브라우저 애니메이션 프레임 간격이며 GPU 렌더 시간과 다르다. 초기 로딩 중 보행은 별도로 점검한다.
- `twin/cell-decode.mjs`는 모듈 워커다. 워커에서는 문서의 import map을 사용할 수 없어 아래 배포본의 두 three import를 동일한 jsDelivr three@0.169.0 URL로 고정했다. 전용 워커가 실패하면 기본 로더로 돌아간다. `splatInspection().zone`의 `decoded`와 `decoderFailed`를 확인한다. 깊이 순서 재사용은 정적 전체 인덱스에서만 사용하며 시야에 따라 잘린 인덱스에는 적용하지 않는다.

- Grimes 진입은 V2의 `scan-compare.html`을 사용한다. 로컬 루트에서 `twin/`, `viewer-src/bim-explorer/`, `buildings/grimes/`, `interior/`, `data/`, `registration-core.js`, `grimes-mep-only.glb`를 제공한다. 아래 Playwright 환경으로 `node tests/grimes-v2-smoke.cjs`를 실행한다. 공개 스캔 다운로드가 필요하다. 선택적 `GRIMES_SCREENSHOT`은 출력 파일 경로다.
- `scan-splat.html` 전용 MIT 모듈은 `twin/vendor/gaussian-splats-3d-0.4.7.mjs`다. jsDelivr의 @mkkellogg/gaussian-splats-3d@0.4.7/build/gaussian-splats-3d.module.min.js (원본 SHA256 a3fbf0d72ae99f27b01999989ce6f5c38045b2baba65cd65ac91fb926c98105c)에서 최소 크기 `new THREE.Vector2(4096,1024)`를 `new THREE.Vector2(4096,1)`로 바꾸고 소스맵 링크를 제거하고 라이선스를 포함했다. 업그레이드 시 실제 작은 구역의 할당 크기와 화면 회전을 재검증한다.

- V2 상세 보기의 기본 동작은 주변 형상 유지다. 직접 링크에 `?b=davis&browse=1&isolate=1`을 쓰면 기존 축소 효과와 비교할 수 있다. 실제 지형과 원본 모델은 수정하지 않았다.
- 로컬 웹 루트를 V2로 설정하고 `VIEWER_BASE_URL`에 로컬 서버 주소를 지정한다. Playwright가 설치된 환경에서 `node tests/campus-detail-smoke.cjs`로 직접 진입, 층 전환, 지형 복원을 검사한다. 필요하면 `PLAYWRIGHT_MODULE`로 playwright-core 경로와 `BROWSER_CHANNEL=msedge`를 지정한다. 이 테스트는 캠퍼스에서 넘어오는 애니메이션의 성능을 측정하지 않는다.
- 다음 성능 측정은 `viewerState.api.enterFromCampus(id)`로 시작한다. `arrival.shownMs`와 전환 이후 긴 작업을 분리한다. Grimes는 별도 비교 페이지로 이동한다.

- 모바일 기준 커밋은 `0f25acfaedb5169d6983d6409428645e29225400`이다. PC에서 이 커밋의 재생·집계 기능을 검증했다.
- 주요 파일은 `plan-models/viewer.js`, `plan-models/time-lens.js`, `plan-models/campus-energy.js`, `plan-models/v2.css`, `campus-energy-dashboard.html`이다.
- 기존 로컬 `viewer.js`에 별도 수정이 있다. 이 파일 전체를 덮어쓰거나 V2에 복사하지 않는다. 상세 건물 문제를 V2에서 먼저 재현하고 필요한 부분만 비교한다.
- 이번 작업의 범위는 V2다. `main`, 자동 수집용 `data`, GitHub Pages 설정과 공개 사이트는 유지한다. 기존 [Claude 인수인계](docs/CLAUDE_HANDOFF.md)는 참고용으로 보존한다.
