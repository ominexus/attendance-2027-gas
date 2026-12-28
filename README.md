# 2027 고등부 출석부 Google Apps Script 웹앱

구글 시트(`2027 고등부 출석부`)를 단일 원본으로 사용하고, 바인딩된 Google Apps Script 웹앱(`HtmlService` + Vanilla JS)으로 모바일·PC 출석 입력 및 통계를 제공하는 프로젝트입니다.

> **⚠️ GAS 웹앱 중단 · Cloud Run 단독 운영 전환 안내 (2026-12-28 기준)**
> - **운영 웹앱 이전 완료**: 이제 **Cloud Run 단독 웹앱** (`https://attendance-2027-671872647466.asia-northeast3.run.app`)으로 운영합니다.
> - **GAS 웹앱 종료 (`@10`)**: `src/Code.gs`의 `doGet()`은 Cloud Run 이동 안내 화면(`target="_top"`)으로 전환되었고, 모든 `api_*` RPC는 `MOVED_TO_CLOUD_RUN`으로 차단되어 구 탭의 중복·충돌 쓰기를 방지합니다.
> - **유지되는 시트 유틸리티**: `src/Migrate.gs`의 **`onEdit(e)`(`설정!rev` 자동 증가) 및 상단 `출석부` 메뉴**는 계속 정상 동작합니다.
> - **자동 배포 동결**: `deploy-gas.yml`은 `@10` 최종 배포 이후 수동 실행(`workflow_dispatch`) 전용으로 전환됩니다.
> - **카카오톡 랜딩 페이지(GitHub Pages)**: https://ominexus.github.io/attendance-2027-gas/ (Cloud Run URL로 연결 갱신)
> - **데이터 분리 원칙**: 공개 저장소·문서에는 구조·규칙·개발 방식만 관리하며, 실제 학생·교사 명단 및 계정 데이터는 2027 시트 단일 원본에만 보관

## 주요 특징 (구현 완료)

- **프레시 시트 (Fresh Sheet · 시트 중심 70:30) UI**
  - 1px 격자 밀도(`#DCE2DF`) + 포레스트 그린(`#1A6B47`)·연민트 풀셀(`#E8F6EE`) + 웜 앰버 오늘 열(`#FFF8E1`)
  - 이름·성별 고정 열, 날짜 상단 고정, 오늘 열 자동 이동, `?w=YYYY-MM-DD` 딥링크, 키보드 접근성(`방향키`, `Space`, `Enter`, `Home`/`End`, `t`)
- **순수 2상태 출석 모델 + 시트 체크박스 양방향 자동 동기화**
  - `출석(✓)` / `미기록(빈칸)` 단순 탭 토글(`결석 모드`·길게 눌러 결석 제거)
  - 최종 6개 반 탭(`1-1`, `1-2`, `2-1`, `2-2`, `3-1`, `3-2`, 앱은 `/^[1-3]-\d+$/` 동적 탐색) × 53일(`2027-01-03`~`2027-12-26` 주일 52회 + `2027-12-25` 성탄예배) `E2:BE21` 범위에 클릭 가능한 구글 시트 체크박스(`BOOLEAN`) 설치 완료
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
  - 1단계 운영진(`admin`·`teacher_all`, 서기부 + 담당교역자) 전 반 권한 부여 및 링크 공유 OFF 유지
  - `admin` 담임 반 겸임 지원(중복 행 없이 `admin` 행 `담당반`에 반 코드 지정 시 전 반 쓰기 권한 유지 + 해당 반 헤더/`B2` 자동 표시)
  - 공동담임 **1인 1행 분리** 등록(2단계 개별 이메일 초대 대비, 앱과 시트 동기화에서 `이름1, 이름2` 자동 결합)
- **카카오톡 인앱 브라우저 대응**
  - 카카오톡·네이버앱·인스타그램 웹뷰에서 구글 로그인 차단을 안내하는 정적 랜딩 페이지(`landing/index.html`)를 GitHub Pages로 분리 호스팅

## 2027 시트 구조 (`14개 탭 · 6개 반 × 53일`)

| 구분 | 탭 / 범위 | 설명 |
| --- | --- | --- |
| 운영·설정 | `설정`, `교사 명단`, `학생 명단` | 전역 설정(`연도`, `rev`, `추가예배일`, `과거수정허용주`, `단계`, `모드`), `교사 명단`(1단계 운영진 이메일·시트 초대 + 반 담임 교사 1인 1행 성명 선입력·이메일 공란, `admin` 담임 겸임 시 `담당반` 지정), `학생 명단`(재학생 불변 `S####` ID·인적 정보 보존, 신입생 후속 ID 순차 채번, 반별 `남 → 여` 가나다순 정렬 — 실제 명단 데이터는 시트 단일 원본 관리) |
| 출석 격자 | `1-1`, `1-2`, `2-1`, `2-2`, `3-1`, `3-2` | 반당 20슬롯 고정(최대 120명 수용, 앱 동적 탐색), `E1:BE1` 53일(주일 52회 + `2027-12-25` 성탄예배), `E2:BE21` 체크박스(`BOOLEAN`), `BF` 합(`COUNTIF(...,TRUE)`), `BG` 불변 `ID`(숨김) |
| 통계·기록 | `출결 통계`, `새친구`, `새친구 출석`, `결석 사유`, `이력` | `출결 통계` `C4:BC4` 날짜, **`B5:B10` 6개 반(`HLOOKUP`), `B11` 합계, `B14~B16` 학년 소계, `B17` 전도(`COUNTIFS`), `B18` 총 출석** (앱은 `findStatsSumRowNumber()`로 합계 행 동적 탐색) |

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
│  ├ Sheet.gs                # 동적 헤더/53열/동적 반 탐색(현재 6개 반), 10초 락·락 밖 전체 읽기·변경 셀 부분 쓰기(TRUE/FALSE), 캐시 무효화
│  ├ Stats.gs                # 출결 통계 동적 합계 행 교차 검증, 주별 출석부 ① 미리보기/복사
│  ├ Migrate.gs              # 락 보호 onEdit 자동 동기화 트리거, 시트 메뉴(명단·교사 동기화, 정합성 점검, TEST_MODE 도구)
│  ├ lib/pure.gs             # 순수 도메인 함수 (resolveCellChange, mergeServerCellsWithPending 포함)
│  └ ui/                     # index.html, style.html, stats.html, app.html (15초/복귀 즉시 동기화·실시간 병합)
├ landing/index.html         # 카톡·인앱 브라우저 대응 정적 랜딩 페이지
└ tests/                     # pure.test.js(19개), hygiene.test.js(S8 위생 1개)
```

## 시트 운영 가이드 (추가·양방향 동기화)

1. **명단 반영 및 학기 전/중 이원화 규칙**:
   - **학기 시작 전(출석 `TRUE` 0건 검증 전제)**: 반 통합/탭 삭제·신입생 배치·미배정 제외를 잔여 `(이동)`/`(전출)` 행 없이 일괄 재구성합니다. 재학생의 불변 `S####` ID·인적 정보는 보존하고, 신입생은 후속 ID로 순차 채번하며, 반별 **`남 → 여` 가나다순**으로 정렬하고 `출결 통계` 수식을 선갱신한 뒤 불필요한 탭을 삭제합니다.
   - **학기 중(출석 1건 이상)**: 과거 주간 합계 보호를 위해 기존 행 삭제 금지 원칙을 유지합니다. 신입·전입생 추가 시 `학생 명단`에 정보를 입력한 뒤 시트 상단 메뉴 **`출석부 → 명단·교사 동기화 (명단 → 반별 탭)`**을 실행합니다.
2. **1단계 운영진 확장 · 담당 교사 등록**:
   - **1단계**: 서기부·담당교역자(`admin`·`teacher_all`) 이메일 등록 및 시트 편집자 초대를 한 쌍으로 수행합니다(링크 공유 OFF). `admin`이 담임을 겸임하면 해당 `admin` 행의 `담당반`에 반 코드 1행만 지정합니다. 반 담임 교사는 1인 1행으로 **성명만 선입력**(이메일 공란)해 표시 전용으로 사용합니다(`1학년 1반` 표기 및 공동담임 `이름1, 이름2` 자동 결합 지원).
   - **2단계**: 각 담임 교사의 구글 이메일을 입력하고 시트 편집자로 공유한 뒤 `설정!단계 = 2`로 전환해 `teacher` 반별 편집 권한을 활성화합니다.
3. **시트 직접 체크**: 반별 탭 `E2:BE21` 체크박스를 클릭하면 `onEdit` 트리거가 자동으로 `설정!rev`를 갱신해 앱에 자동 반영됩니다. 반대로 앱에서 눌러도 시트 체크박스가 즉시 `TRUE`/`FALSE`로 갱신됩니다.

## 개발·검증·시트 자동화 방식

- **사전 의사결정·데이터 분리**: 구조 변경·동시성 정책·탭 재구성 등 되돌리기 어려운 작업 전에 질문 트리로 선택지를 먼저 합의합니다. 문서와 공개 코드에는 구조·규칙·방식만 기록하고 실제 명단·계정 데이터는 2027 시트 단일 원본에만 보관합니다.
- **모듈·무의존 테스트**: 도메인 순수 로직을 `src/lib/pure.gs`로 분리해 외부 의존성 없이 Node 내장 `node:test` + `vm`으로 `20/20` 회귀 검증합니다.
- **보안 게이트·무빌드 CI/CD**: push/PR마다 `test.yml`(단위 + `tests/hygiene.test.js` S8 위생 차단)을 실행하고, `src/**` 변경 시 `deploy-gas.yml`이 Secrets로 임시 인증 파일을 생성해 `clasp push --force` → 고정 `deploymentId` 배포 → 인증 파일 삭제를 수행합니다. `landing/**`는 `deploy-pages.yml`로 정적 배포합니다.
- **시트 변경 4단계 안전 자동화**: 반 통합·이관·체크박스 설치·권한 반영은 재현 가능한 배치 스크립트로 수행합니다.
  1. 사전 검증(원본 미수정·출석 0건·매칭/성별 불일치 0건)
  2. 수식(`출결 통계`) 선갱신 후 구조 변경/탭 삭제(`#REF!` 방지)
  3. `설정!rev` 증가 및 `이력` 감사 기록
  4. 사후 읽기 전용 전수 검증(탭 수·고유 ID·정렬·수식 오류 0건·공유 권한 불변)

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
