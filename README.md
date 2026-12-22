# 2027 고등부 출석부 Google Apps Script 웹앱

구글 시트(`2027 고등부 출석부`)를 단일 원본으로 사용하고, 바인딩된 Google Apps Script 웹앱(`HtmlService` + Vanilla JS)으로 모바일·PC 출석 입력 및 통계를 제공하는 프로젝트입니다.

> **현재 상태 (2026-12-22 기준)**
> - **1단계 핵심 구현·동시성 보강·운영 배포 완료**: 프로덕션 웹앱 **`@9`** 배포 완료 (`main` push 시 GitHub Actions 자동 배포)
> - **카카오톡 랜딩 페이지(GitHub Pages)**: https://ominexus.github.io/attendance-2027-gas/
> - **자동 검증**: `npm test` **20/20 통과** (순수 함수·JS/GAS 구문·부팅/오프라인 재시도·동시성 병합/복귀 시뮬레이션·S8 공개 저장소 위생 검사)
> - **남은 일정**: W3(12/27 주일 마감 재확인·서기부 3명 모바일 파일럿) → W4(1/3 첫 주일 실사용·2026 프로젝트 삭제) → 2단계(2027 상반기 교사 7명 확대)

## 주요 특징 (구현 완료)

- **프레시 시트 (Fresh Sheet · 시트 중심 70:30) UI**
  - 1px 격자 밀도(`#DCE2DF`) + 포레스트 그린(`#1A6B47`)·연민트 풀셀(`#E8F6EE`) + 웜 앰버 오늘 열(`#FFF8E1`)
  - 이름·성별 고정 열, 날짜 상단 고정, 오늘 열 자동 이동, `?w=YYYY-MM-DD` 딥링크, 키보드 접근성(`방향키`, `Space`, `Enter`, `Home`/`End`, `t`)
- **순수 2상태 출석 모델 + 시트 체크박스 양방향 자동 동기화**
  - `출석(✓)` / `미기록(빈칸)` 단순 탭 토글(`결석 모드`·길게 눌러 결석 제거)
  - 7개 반 탭(`1-1`~`3-2`) × 53일(`2027-01-03`~`2027-12-26` 주일 52회 + `2027-12-25` 성탄예배) `E2:BE21` 범위에 클릭 가능한 구글 시트 체크박스(`BOOLEAN`) 설치 완료
  - 체크 해제 시 체크박스 기본값 `FALSE` 기록(`TRUE`/`FALSE` 통일, 빈칸도 미기록 취급, `COUNTIF(TRUE)`·`HLOOKUP` 100% 호환)
  - 시트에서 직접 체크·수정하면 `onEdit(e)` 트리거(사전 탭 필터 + `tryLock(2000)`)가 `설정!rev`를 `+1`하고 `ScriptCache`를 비워 **앱 새로고침 시 즉시, 열어 둔 화면에는 15초 폴링 또는 복귀 시 즉시 자동 반영**
- **낙관적 UI · 다중 사용자 동시성 보강 · 오프라인 큐 복구 (`@9`)**
  - 400ms 디바운스 배치 쓰기 + `LockService` **10초** 대기(`LOCKED` 시 점진 지터 최대 4회 재시도) + **임계구역 최소화**(대상 반 단일 읽기 + 반별 스키마 `classSchemas` 검증 + `loadGridAndTotals_`는 락 바깥에서 실행)
  - **변경된 셀만 부분 쓰기**(`setValue`)로 반 전체 덮어쓰기를 제거해 앱 저장과 시트 직접 체크 간 충돌 최소화
  - **같은 의도 동시 클릭 멱등 처리**(`resolveCellChange`): 두 사용자가 동시에 같은 셀을 `출석(✓)` 또는 해제로 눌렀을 때 충돌 알림·중복 쓰기 없이 조용히 일치 처리, 서로 반대 의도일 때만 `CONFLICT` 반환
  - **실시간 `cells` 병합**: 저장·폴링·메모·새친구 응답에 최신 `cells`를 함께 내려주고 `mergeServerCellsWithPending()`으로 로컬 대기열(`pendingMap`)을 보존한 채 다른 사용자의 체크를 즉시 화면에 반영
  - **15초 폴링 + 모바일/탭 복귀 즉시 동기화**(`visibilitychange`/`focus`, 3초 스로틀)
  - **`다시 보내기` 강제 재전송**: `flushPendingQueue(attempt, force)`, `inFlightKeys` 중복 방지, `lastSyncError` 실제 오류 메시지 노출, **`대기 비우기`** 버튼, 새로고침 시 저장된 대기열 복원 및 자동 재전송
- **현장 운영 기능**
  - 학생 이름 클릭 → `결석 사유` 메모 모달
  - `새친구` 등록 및 주일 방문 체크(`새친구` / `새친구 출석`)
  - 모든 쓰기 `이력` 탭 감사 로그 기록
  - 과거 주차 수정 잠금(`lockWeeks=2`, 관리자 10분 임시 해제, `시트전용` 읽기 전용 비상 모드)
- **통계 및 공용 주별 출석부 연계**
  - 외부 라이브러리·CDN 없는 자체 SVG 4블록 통계 오버레이(이번 주·추이·상위 10명/3주 연속·이관 미리보기)
  - `출결 통계` 시트 `합계` 행 동적 탐색 교차 검증(`findStatsSumRowNumber`) 및 주별 출석부 ① 안내+복사 모드 지원
- **권한·보안 및 소비자 Gmail 보강**
  - `executeAs: USER_ACCESSING` + `spreadsheets.currentonly` + `userinfo.email` 최소 스코프
  - `resolveSessionEmail_()` (`getActiveUser` → `getEffectiveUser` 폴백), `Range.canEdit()`(`sheetAccess`) + `getOwner`/`getEditors`/`getViewers` 개별 `try/catch`
  - `role='none'` 미캐싱, 접근 차단 화면 진단 코드(`diag`), 부팅 오류(`boot.ok === false`) 화면 분리 및 `safeInit()` 방어
  - `CacheService` R6 분리(격자·합계만 `ScriptCache`, 사용자 역할은 `UserCache`) + 전 쓰기 경로 `evictGridCache_`
  - `readTeacherRoster_()`(이름 표시·동기화용, 이메일 없어도 반영)와 `readAcl_()`(이메일 있는 계정만 권한 판정) 분리
- **카카오톡 인앱 브라우저 대응**
  - 카카오톡·네이버앱·인스타그램 웹뷰에서 구글 로그인 차단을 안내하는 정적 랜딩 페이지(`landing/index.html`)를 GitHub Pages로 분리 호스팅

## 2027 시트 구조 (`15개 탭 · 7개 반 × 53일`)

| 구분 | 탭 / 범위 | 설명 |
| --- | --- | --- |
| 운영·설정 | `설정`, `교사 명단`, `학생 명단` | 전역 설정(`연도`, `rev`, `추가예배일`, `과거수정허용주`, `단계`, `모드`), ACL 3행 + 교사 성명 선입력 슬롯 7행, 학생 원장(`S0001`~`S0053` + 신입 1학년 예약 20행: `1-1` 10행 + `1-2` 10행) |
| 출석 격자 | `1-1`, `1-2`, `2-1`, `2-2`, `2-3`, `3-1`, `3-2` | 20슬롯 고정, `E1:BE1` 53일(주일 52회 + `2027-12-25` 성탄예배), `E2:BE21` 체크박스(`BOOLEAN`), `BF` 합(`COUNTIF(...,TRUE)`), `BG` 불변 `ID`(숨김) |
| 통계·기록 | `출결 통계`, `새친구`, `새친구 출석`, `결석 사유`, `이력` | `출결 통계` `C4:BC4` 날짜, `B5:B11` 7개 반(`HLOOKUP`), `B12` 합계, `B15~B17` 학년 소계, `B18` 전도(`COUNTIFS`), `B19` 총 출석 |

## 폴더 구조

```text
attendance-2027-gas/
├ .github/workflows/
│  ├ test.yml                # push/PR마다 Node 22 npm test (단위 + S8 위생 검사)
│  ├ deploy-gas.yml          # src/**, .claspignore, 워크플로 변경 시 clasp push/deploy (수동 prod/test 지원)
│  └ deploy-pages.yml        # landing/** 변경 시 GitHub Pages 정적 랜딩 배포
├ .claspignore               # @google/clasp v3(rootDir: "src") 대응 명시적 제외 규칙
├ .clasp.json.example        # 바인딩 설정 예시 (실제 .clasp*.json은 gitignore 처리)
├ src/
│  ├ appsscript.json         # 매니페스트 (Asia/Seoul, V8, USER_ACCESSING, 최소 스코프)
│  ├ Code.gs                 # doGet, include, safeApi_, api_* RPC 진입점 (classes/classSchemas 포함)
│  ├ Auth.gs                 # readTeacherRoster_/readAcl_ 분리, 소비자 Gmail 보강 역할 판정
│  ├ Sheet.gs                # 동적 헤더/53열/7개 반, 10초 락·락 밖 전체 읽기·변경 셀 부분 쓰기(TRUE/FALSE), 캐시 무효화
│  ├ Stats.gs                # 출결 통계 동적 합계 행 교차 검증, 주별 출석부 ① 미리보기/복사
│  ├ Migrate.gs              # 락 보호 onEdit 자동 동기화 트리거, 시트 메뉴(명단·교사 동기화, 정합성 점검, TEST_MODE 도구)
│  ├ lib/pure.gs             # 순수 도메인 함수 (resolveCellChange, mergeServerCellsWithPending 포함)
│  └ ui/                     # index.html, style.html, stats.html, app.html (15초/복귀 즉시 동기화·실시간 병합)
├ landing/index.html         # 카톡·인앱 브라우저 대응 정적 랜딩 페이지
└ tests/                     # pure.test.js(19개), hygiene.test.js(S8 위생 1개)
```

## 시트 운영 가이드 (추가·양방향 동기화)

1. **신입생·전입생 추가**: `학생 명단`에 학생 정보(학년·반·이름·성별 등)를 입력한 뒤 시트 상단 메뉴 **`출석부 → 명단·교사 동기화 (명단 → 반별 탭)`**을 실행합니다. 불변 ID(`S####`) 자동 채번과 반별 탭 배치가 한 번에 이뤄집니다.
2. **담당 교사 등록 (1단계 선입력 → 2단계 초대)**:
   - **1단계**: `교사 명단`의 빈 반별 행(`1-1`~`3-2`)에 **성명만** 입력(이메일 공란)해도 앱의 반 헤더에 표시되며, `명단·교사 동기화` 실행 시 각 반 탭 `B2` 셀에도 반영됩니다. (`1학년 1반` 표기와 공동담임 `1-1, 1-2` 지원)
   - **2단계**: 해당 교사의 구글 이메일을 입력하고 시트 편집자로 공유하면 `teacher` 권한으로 앱 편집이 활성화됩니다.
3. **시트 직접 체크**: 반별 탭 `E2:BE21` 체크박스를 클릭하면 `onEdit` 트리거가 자동으로 `설정!rev`를 갱신해 앱에 자동 반영됩니다. 반대로 앱에서 눌러도 시트 체크박스가 즉시 `TRUE`/`FALSE`로 갱신됩니다.

## 최초 1회 연동 및 GitHub Actions 자동 배포 절차

> `clasp create --type sheets --parentId`는 기존 시트에 붙지 않고 새 시트를 만드는 이슈가 있으므로, 반드시 시트 UI에서 바인딩 스크립트를 만든 뒤 ID를 연결합니다.

1. **바인딩 스크립트 생성 (`2027 고등부 출석부` 시트에서 1회)**
   - Google Sheets에서 `2027 고등부 출석부` 열기 → 상단 메뉴 `확장 프로그램 > Apps Script`
   - 좌측 `프로젝트 설정(⚙)`에서 **스크립트 ID** 복사
   - 배포 관리에서 웹앱(`액세스하는 사용자로 실행` / `모든 사용자`)을 1회 배포해 **배포 ID**와 **`/exec` URL** 확보
2. **GitHub Secrets 등록 (`Settings > Secrets and variables > Actions`)**
   - PC에서 `npx @google/clasp login` 실행 후 생성된 `~/.clasprc.json` 전체 내용을 `CLASPRC_JSON` Secret에 등록
   - `GAS_SCRIPT_ID_PROD`: 운영 시트 바인딩 스크립트 ID
   - `GAS_DEPLOYMENT_ID_PROD`: 운영 웹앱 배포 ID (고정 `/exec` URL 유지용)
   - *(선택)* 테스트 시트 사본 사용 시 `GAS_SCRIPT_ID_TEST`, `GAS_DEPLOYMENT_ID_TEST` 등록
3. **카톡 랜딩 페이지 `/exec` URL 연결**
   - `landing/index.html`의 `APPS_SCRIPT_URL` 변수에 운영 `/exec` URL을 입력해 `main`에 push하면 GitHub Pages가 자동 갱신됩니다.
4. **평소 자동 배포 트리거**
   - `src/**`, `.claspignore`, `.github/workflows/deploy-gas.yml` 변경 push → `deploy-gas.yml` (`npm test` → `clasp push --force` → `clasp deploy --deploymentId`, 수동 `workflow_dispatch`로 `prod`/`test` 선택 가능)
   - `landing/**` 변경 push → `deploy-pages.yml` (GitHub Pages 자동 배포)
   - 모든 push / PR → `test.yml` (단위 + S8 위생 검사)

> `.claspignore` 참고: `@google/clasp` v3(`rootDir: "src"`)에서는 `**/**` + 부정 패턴(`!src/**/*.gs`) 조합 시 하위 폴더 파일이 누락될 수 있어, 비-GAS 경로만 명시적으로 제외하도록 구성되어 있습니다.

## 테스트 실행

```bash
npm test
```

`node --test tests/*.test.js`로 총 **20개 테스트**를 실행합니다.
- 도메인 순수 함수(`52주`/`53일 성탄 포함`, 순수 2상태 비트스트링, ACL·역할 판정, 과거 잠금 경계, 헤더 지문, 통계 집계, 주별 출석부 좌표, HTML JSON 이스케이프)
- 전 `.gs` 및 HTML `<script>` 구문 검사
- `FORBIDDEN`/`ERROR` 부팅 렌더링 및 `다시 보내기` 오프라인 큐 재시도 시뮬레이션
- 한글 반 표기·이메일 없는 교사 매핑, `출결 통계` 동적 합계 행 탐색, `onEdit` 트리거 필터
- `resolveCellChange` 멱등 충돌 판정, `mergeServerCellsWithPending` 병합 무결성, 저장 응답 실시간 `cells` 병합 및 `visibilitychange` 복귀 시뮬레이션
- S8 공개 저장소 위생 검사(`tests/hygiene.test.js`)

## 공개 저장소 위생 규칙 (S8)

이 저장소는 GitHub Pages 호스팅을 위해 **공개(public)**로 운영됩니다. 실제 학생·교사 개인정보, 개인 이메일, 전화번호, 실제 Google Sheet/Script/Deployment ID, `.clasp*.json`, `.clasprc.json`은 절대 커밋하지 않으며 `tests/hygiene.test.js`로 자동 차단합니다.
