# 2027 고등부 출석부 Google Apps Script 웹앱

구글 시트(`2027 고등부 출석부`)를 단일 원본으로 사용하고, 바인딩된 Google Apps Script 웹앱(`HtmlService` + Vanilla JS)으로 모바일·PC 출석 입력 및 통계를 제공하는 프로젝트입니다.

## 주요 특징
- **프레시 시트 (Fresh Sheet · 시트 중심 70:30)** UI — 1px 격자 밀도 + 포레스트 그린(`#1A6B47`)·연민트 풀셀(`#E8F6EE`) + 웜 앰버 오늘 열(`#FFF8E1`)
- **순수 2상태 출석 모델** — `출석(✓)` / `미기록(빈칸)` 단순 탭 토글(시트 저장값 `TRUE`/빈칸, `COUNTIF(TRUE)`·`HLOOKUP` 100% 호환), 결석 사유 메모는 학생 이름 클릭으로 별도 기록
- **권한·보안** — `executeAs: USER_ACCESSING` + `spreadsheets.currentonly` + `userinfo.email` 최소 스코프, 시트 공유 + `교사 명단` ACL 2단 판정, `CacheService` R6 분리(격자만 ScriptCache, 역할은 UserCache)
- **카카오톡 인앱 브라우저 대응** — 정적 랜딩 페이지(`landing/index.html`)를 GitHub Pages로 분리 호스팅

## 폴더 구조
```text
attendance-2027-gas/
├ .github/workflows/
│  ├ test.yml                # Node 단위 테스트 + S8 공개 저장소 위생 검사
│  ├ deploy-gas.yml          # clasp push/deploy (Secrets 미등록 시 안전 스킵)
│  └ deploy-pages.yml        # landing/ 정적 HTML → GitHub Pages 배포
├ src/
│  ├ appsscript.json         # 매니페스트 (Asia/Seoul, USER_ACCESSING, 최소 스코프)
│  ├ Code.gs                 # doGet, include, api_* RPC 진입점
│  ├ Auth.gs                 # 교사 명단 ACL 파싱, 역할 판정, 동의 상태 감지
│  ├ Sheet.gs                # 동적 헤더/53열 지원, LockService, 캐시, 이력 로그
│  ├ Stats.gs                # 출결 통계 교차 검증, 주별 출석부 ① 미리보기/복사
│  ├ Migrate.gs              # 시트 메뉴(명단 동기화, 정합성 점검)
│  ├ lib/pure.gs             # 순수 함수(Node 단위 테스트 대상)
│  └ ui/                     # index.html, style.html, stats.html, app.html
├ landing/index.html         # 카톡용 정적 랜딩 페이지
└ tests/                     # pure.test.js, hygiene.test.js
```

## 최초 1회 연동 및 배포 절차
> `clasp create --type sheets --parentId`는 기존 시트에 붙지 않고 새 시트를 만드는 이슈가 있으므로, 반드시 시트 UI에서 바인딩 스크립트를 만든 뒤 ID를 연결합니다.

1. **바인딩 스크립트 생성 (`2027 고등부 출석부` 시트에서 1회)**
   - Google Sheets에서 `2027 고등부 출석부` 열기 → 상단 메뉴 `확장 프로그램 > Apps Script`
   - 좌측 `프로젝트 설정(⚙)`에서 **스크립트 ID** 복사
   - (최초 1회) 로컬에서 `clasp`로 push하거나, 배포 관리에서 웹앱(`액세스하는 사용자로 실행` / `모든 사용자`)을 1회 배포해 **배포 ID**와 **`/exec` URL** 확보
2. **GitHub Secrets 등록 (`Settings > Secrets and variables > Actions`)**
   - PC에서 `npx @google/clasp login` 실행 후 생성된 `~/.clasprc.json` 전체 내용을 `CLASPRC_JSON` Secret에 등록
   - `GAS_SCRIPT_ID_PROD`: 운영 시트 바인딩 스크립트 ID
   - `GAS_DEPLOYMENT_ID_PROD`: 운영 웹앱 배포 ID (고정 `/exec` URL 유지용)
   - *(선택)* 테스트 시트 사본 사용 시 `GAS_SCRIPT_ID_TEST`, `GAS_DEPLOYMENT_ID_TEST` 등록
3. **카톡 랜딩 페이지 `/exec` URL 연결**
   - `landing/index.html`의 `APPS_SCRIPT_URL` 변수에 운영 `/exec` URL을 입력해 `main`에 push하면 GitHub Pages가 자동 갱신됩니다.

## 테스트 실행
```bash
npm test
```

## 공개 저장소 위생 규칙 (S8)
이 저장소는 GitHub Pages 호스팅을 위해 **공개(public)**로 운영됩니다. 실제 학생·교사 개인정보, 이메일, 전화번호, 실제 Google Sheet/Script/Deployment ID, `.clasprc.json`은 절대 커밋하지 않으며 `tests/hygiene.test.js`로 자동 차단합니다.
