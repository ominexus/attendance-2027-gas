const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadPureContext() {
  const code = fs.readFileSync(path.join(ROOT, 'src/lib/pure.gs'), 'utf8');
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'src/lib/pure.gs' });
  return ctx;
}

const pure = loadPureContext();

test('sundaysOfYear(2027) returns 52 Sundays from 2027-01-03 to 2027-12-26', () => {
  const sundays = pure.sundaysOfYear(2027);
  assert.equal(sundays.length, 52);
  assert.equal(sundays[0], '2027-01-03');
  assert.equal(sundays[51], '2027-12-26');
});

test('serviceDatesOfYear(2027, ["2027-12-25"]) returns 53 sorted dates including Christmas', () => {
  const dates = pure.serviceDatesOfYear(2027, ['2027-12-25']);
  assert.equal(dates.length, 53);
  assert.equal(dates[0], '2027-01-03');
  assert.equal(dates[51], '2027-12-25');
  assert.equal(dates[52], '2027-12-26');
  assert.equal(pure.dateToColumn(dates, '2027-03-07'), 14); // E=5 + 9
  assert.equal(pure.dateToColumn(dates, '2027-12-25'), 56); // BD
  assert.equal(pure.dateToColumn(dates, '2027-12-26'), 57); // BE
  assert.equal(pure.columnToA1(5), 'E');
  assert.equal(pure.columnToA1(57), 'BE');
  assert.equal(pure.columnToA1(58), 'BF');
  assert.equal(pure.columnToA1(59), 'BG');
});

test('pure 2-state encodeRow/decodeRow normalizes TRUE to 1 and empty/FALSE to -', () => {
  const bits = pure.encodeRow([true, null, '', false, 'FALSE', 'TRUE', 1, 0]);
  assert.equal(bits, '1----11-');
  assert.deepEqual(Array.from(pure.decodeRow(bits)), [1, null, null, null, null, 1, 1, null]);
});

test('resolveRole handles admin, teacher_all, teacher, viewer, none, and unregistered editor block', () => {
  const acl = [
    { email: 'admin@example.com', role: 'admin', assignedClasses: ['ALL'] },
    { email: 'staff1@example.com', role: 'teacher_all', assignedClasses: ['ALL'] },
    { email: 'teacher1@example.com', role: 'teacher', assignedClasses: ['2-1'] },
    { email: 'pastor@example.com', role: 'viewer', assignedClasses: [] }
  ];
  const owner = 'admin@example.com';
  const editors = ['staff1@example.com', 'teacher1@example.com', 'unlisted-editor@example.com'];
  const viewers = ['pastor@example.com', 'readonly@example.com'];

  assert.equal(pure.resolveRole('admin@example.com', acl, editors, viewers, owner), 'admin');
  assert.equal(pure.resolveRole('staff1@example.com', acl, editors, viewers, owner), 'teacher_all');
  assert.equal(pure.resolveRole('teacher1@example.com', acl, editors, viewers, owner), 'teacher');
  assert.equal(pure.resolveRole('pastor@example.com', acl, editors, viewers, owner), 'viewer');
  assert.equal(pure.resolveRole('readonly@example.com', acl, editors, viewers, owner), 'viewer');
  assert.equal(pure.resolveRole('stranger@example.com', acl, editors, viewers, owner), 'none');
  assert.equal(pure.resolveRole('', acl, editors, viewers, owner), 'none');

  // v1.6 rule: sheet editor NOT in ACL is downgraded to viewer with unregisteredEditor flag
  const unlisted = pure.resolveRoleDetail('unlisted-editor@example.com', acl, editors, viewers, owner);
  assert.equal(unlisted.role, 'viewer');
  assert.equal(unlisted.unregisteredEditor, true);

  // ACL has teacher_all, but user was NOT invited to sheet -> downgraded to none
  const noSheetAcl = [{ email: 'uninvited@example.com', role: 'teacher_all' }];
  assert.equal(pure.resolveRole('uninvited@example.com', noSheetAcl, editors, viewers, owner), 'none');

  // Consumer Gmail fallback: getOwner()/getEditors() return empty emails, but Range.canEdit() is true
  assert.equal(
    pure.resolveRole('admin@example.com', acl, [], [], '', { canRead: true, canEdit: true }),
    'admin'
  );
  assert.equal(
    pure.resolveRole('pastor@example.com', acl, [], [], '', { canRead: true, canEdit: false }),
    'viewer'
  );
});

test('canWriteClass enforces role and assigned class limits', () => {
  assert.equal(pure.canWriteClass('admin', ['ALL'], '2-1'), true);
  assert.equal(pure.canWriteClass('teacher_all', ['ALL'], '3-2'), true);
  assert.equal(pure.canWriteClass('teacher', ['2-1'], '2-1'), true);
  assert.equal(pure.canWriteClass('teacher', ['2-1'], '2-2'), false);
  assert.equal(pure.canWriteClass('viewer', ['ALL'], '2-1'), false);
  assert.equal(pure.canWriteClass('none', [], '2-1'), false);
});

test('findAnchorDate and isLockedWeek boundary checks (lockWeeks=2 + admin temporary unlock)', () => {
  const dates = pure.serviceDatesOfYear(2027, ['2027-12-25']);
  assert.equal(pure.findAnchorDate(dates, '2026-12-20'), '2027-01-03');
  assert.equal(pure.findAnchorDate(dates, '2027-03-07'), '2027-03-07');
  assert.equal(pure.findAnchorDate(dates, '2027-03-10'), '2027-03-07');

  // On 2027-03-10, anchor is 2027-03-07: 03-07, 02-28, 02-21 editable; 02-14 locked
  assert.equal(pure.isLockedWeek('2027-03-10', '2027-03-07', 2, dates), false);
  assert.equal(pure.isLockedWeek('2027-03-10', '2027-02-21', 2, dates), false);
  assert.equal(pure.isLockedWeek('2027-03-10', '2027-02-14', 2, dates), true);
  assert.equal(pure.isLockedWeek('2027-03-10', '2027-03-14', 2, dates), false); // future ok

  // Admin temporary unlock overrides past lock while nowIso < pastEditOpenUntilIso
  assert.equal(
    pure.isLockedWeek('2027-03-10', '2027-01-03', 2, dates, '2027-03-10T10:15:00+09:00', '2027-03-10T10:10:00+09:00'),
    false
  );
  assert.equal(
    pure.isLockedWeek('2027-03-10', '2027-01-03', 2, dates, '2027-03-10T10:15:00+09:00', '2027-03-10T10:20:00+09:00'),
    true
  );
});

test('computeHeaderFingerprint changes when a column is inserted', () => {
  const d1 = ['2027-01-03', '2027-01-10'];
  const fp1 = pure.computeHeaderFingerprint([{ id: '1-1', dates: d1, sumCol: 7, idCol: 8 }]);
  const fp2 = pure.computeHeaderFingerprint([{ id: '1-1', dates: d1, sumCol: 8, idCol: 9 }]);
  assert.match(fp1, /^v1:[0-9a-f]{8}$/);
  assert.notEqual(fp1, fp2);
});

test('computeTotals computes class, grade, weekly, jeondo, top10, and 3-week streak', () => {
  const dates = ['2027-01-03', '2027-01-10', '2027-01-17'];
  const classes = [
    {
      id: '2-1',
      label: '2학년 1반',
      students: [
        { id: 'S0001', name: '김가명', active: true },
        { id: 'S0002', name: '이가명', active: true }
      ]
    },
    {
      id: '3-1',
      label: '3학년 1반',
      students: [{ id: 'S0003', name: '박가명', active: true }]
    }
  ];
  const cells = {
    '2-1': ['111', '1-1'],
    '3-1': ['-11']
  };
  const totals = pure.computeTotals(classes, cells, dates, { '2027-01-17': 2 }, '2027-01-17');
  assert.deepEqual(Array.from(totals.byWeek), [2, 2, 3]);
  assert.deepEqual(Array.from(totals.byGrade.g2), [2, 1, 2]);
  assert.deepEqual(Array.from(totals.byGrade.g3), [0, 1, 1]);
  assert.deepEqual(Array.from(totals.jeondoByWeek), [0, 0, 2]);
  assert.equal(totals.totalStudents, 3);
  assert.equal(totals.streak3Count, 1);
  assert.equal(totals.top10[0].id, 'S0001');
  assert.equal(totals.top10[0].count, 3);
});

test('computeWeeklyTargetCoords matches 2026 measured layout and rejects drifted layout', () => {
  const headerRow = ['', '', '', '2026-01-04', '', '', '2026-01-11'];
  const aCol = new Array(35).fill('');
  aCol[32] = '고등부'; // Row 33 (1-based)

  const ok = pure.computeWeeklyTargetCoords(headerRow, aCol, '2026-01-04', { headerRow: 2, deptRow: 33, colStep: 3 });
  assert.equal(ok.ok, true);
  assert.equal(ok.address.g1, 'D32');
  assert.equal(ok.address.g2, 'D33');
  assert.equal(ok.address.g3, 'D34');

  const drifted = pure.computeWeeklyTargetCoords(headerRow, aCol, '2026-01-04', { headerRow: 2, deptRow: 30, colStep: 3 });
  assert.equal(drifted.ok, false);
  assert.equal(drifted.code, 'WEEKLY_SCHEMA');

  const noDate = pure.computeWeeklyTargetCoords(headerRow, aCol, '2026-02-01', { headerRow: 2, deptRow: 33, colStep: 3 });
  assert.equal(noDate.ok, false);
  assert.equal(noDate.code, 'WEEKLY_NO_DATE');
});

test('sanitizeJsonForHtml escapes script closing tags', () => {
  const safe = pure.sanitizeJsonForHtml({ name: '</script><script>alert(1)</script>' });
  assert.equal(safe.includes('</script>'), false);
  assert.equal(safe.includes('\\u003c/script\\u003e'), true);
});

test('all GAS .gs files and inline HTML scripts parse without syntax errors', () => {
  const gsFiles = [
    'src/lib/pure.gs',
    'src/Auth.gs',
    'src/Sheet.gs',
    'src/Stats.gs',
    'src/Migrate.gs',
    'src/Code.gs'
  ];
  for (const rel of gsFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotThrow(() => new vm.Script(src, { filename: rel }), `Syntax error in ${rel}`);
  }

  const htmlScriptFiles = ['src/ui/stats.html', 'src/ui/app.html', 'landing/index.html'];
  for (const rel of htmlScriptFiles) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const matches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.ok(matches.length > 0, `Expected <script> block in ${rel}`);
    for (const m of matches) {
      assert.doesNotThrow(() => new vm.Script(m[1], { filename: rel }), `JS syntax error in ${rel}`);
    }
  }
});

test('app.html renders cleanly for FORBIDDEN (even if dates omitted) and ERROR boot payloads', () => {
  const statsScript = fs.readFileSync(path.join(ROOT, 'src/ui/stats.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  const appScript = fs.readFileSync(path.join(ROOT, 'src/ui/app.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];

  function runBoot(bootstrapPayload) {
    const appEl = { innerHTML: '', addEventListener() {}, querySelector() { return null; } };
    const doc = {
      readyState: 'complete',
      hidden: false,
      getElementById(id) { return id === 'app' ? appEl : null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {}
    };
    const win = {
      __BOOTSTRAP__: bootstrapPayload,
      sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
      addEventListener() {},
      setTimeout: () => {},
      setInterval: () => {},
      clearTimeout: () => {}
    };
    const runCtx = {
      window: win,
      document: doc,
      navigator: { onLine: true },
      console,
      setTimeout: win.setTimeout,
      setInterval: win.setInterval,
      clearTimeout: win.clearTimeout,
      Date, Object, Array, Number, String, Boolean, Math, JSON, Error
    };
    vm.createContext(runCtx);
    vm.runInContext(statsScript, runCtx);
    vm.runInContext(appScript, runCtx);
    return appEl.innerHTML;
  }

  const forbiddenHtml = runBoot({
    ok: true,
    code: 'FORBIDDEN',
    data: {
      user: { email: 'user@example.com', role: 'none', diag: 'TEST_DIAG' },
      auth: { needsAuth: false, authUrl: '' },
      config: { year: 2027, phase: 1 }
    },
    warnings: []
  });
  assert.equal(forbiddenHtml.includes('출석부 접근 권한이 없습니다'), true);
  assert.equal(forbiddenHtml.includes('TEST_DIAG'), true);

  const errorHtml = runBoot({
    ok: false,
    code: 'ERROR',
    data: { errorDetail: 'SAMPLE_ERR' },
    warnings: ['서버 처리 중 오류가 발생했습니다. (SAMPLE_ERR)']
  });
  assert.equal(errorHtml.includes('출석부를 불러오지 못했습니다'), true);
  assert.equal(errorHtml.includes('SAMPLE_ERR'), true);
});

test('parseAssignedClasses and buildClassTeacherMap support email-less teachers and Korean labels', () => {
  assert.deepEqual(Array.from(pure.parseAssignedClasses('1학년 1반')), ['1-1']);
  assert.deepEqual(Array.from(pure.parseAssignedClasses('1-1, 1학년 2반')), ['1-1', '1-2']);
  assert.deepEqual(Array.from(pure.parseAssignedClasses('전체')), ['ALL']);

  const map = pure.buildClassTeacherMap([
    { name: '관리자가명', email: 'admin@example.com', assignedClasses: ['ALL'] },
    { name: '', email: '', assignedClasses: ['1-1'] },
    { name: '김가명', email: '', assignedClasses: ['1-1'] },
    { name: '이가명', email: '', assignedClasses: '1학년 2반' },
    { name: '박가명', email: '', assignedClasses: ['1-2', '2-1'] }
  ]);
  assert.equal(map['1-1'], '김가명');
  assert.equal(map['1-2'], '이가명, 박가명');
  assert.equal(map['2-1'], '박가명');
  assert.equal(map['3-1'], undefined);
});

test('findStatsSumRowNumber dynamically locates 합계 row regardless of class count', () => {
  const colB = [
    [''], ['2027 고등부 출결 통계'], [''], ['학년/반'],
    ['1학년 1반'], ['1학년 2반'], ['2학년 1반'], ['2학년 2반'],
    ['2학년 3반'], ['3학년 1반'], ['3학년 2반'], ['합계'],
    [''], ['학년별 소계']
  ];
  assert.equal(pure.findStatsSumRowNumber(colB), 12);
  assert.equal(pure.findStatsSumRowNumber([['기타'], ['없음']]), -1);
});

test('app.html 다시 보내기 retries pending queue even after offline failure and 대기 비우기 clears it', () => {
  const statsScript = fs.readFileSync(path.join(ROOT, 'src/ui/stats.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  const appScript = fs.readFileSync(path.join(ROOT, 'src/ui/app.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];

  const storageData = {
    att2027_offline_queue_v1: JSON.stringify({
      '2-1|S0001|2027-01-03': { classId: '2-1', student: 'S0001', date: '2027-01-03', value: 1, expected: null }
    })
  };
  let clickHandler = null;
  let gasCalls = 0;
  let shouldFail = true;

  const appEl = {
    innerHTML: '',
    addEventListener(type, fn) { if (type === 'click') clickHandler = fn; },
    querySelector() { return null; }
  };
  const doc = {
    readyState: 'complete',
    hidden: false,
    getElementById(id) { return id === 'app' ? appEl : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {}
  };
  const timeouts = [];
  const win = {
    __BOOTSTRAP__: {
      ok: true,
      code: 'OK',
      data: {
        user: { email: 'admin@example.com', name: '관리자', title: '서기', role: 'admin', assignedClasses: ['ALL'] },
        auth: { needsAuth: false, authUrl: '' },
        config: { year: 2027, dates: ['2027-01-03'], today: '2027-01-03', anchorDate: '2027-01-03', lockWeeks: 2, phase: 1, mode: '정상' },
        classes: [{ id: '2-1', label: '2학년 1반', teacher: '', students: [{ id: 'S0001', row: 2, name: '김가명', gender: '남', active: true }] }],
        cells: { '2-1': ['-'] },
        totals: { byClass: { '2-1': [0] }, byGrade: { g1: [0], g2: [0], g3: [0] }, byWeek: [0], jeondoByWeek: [0], totalStudents: 1, top10: [], streak3Count: 0 },
        notes: {},
        guests: [],
        guestAttendance: {},
        rev: 1,
        schema: 'fp1'
      },
      warnings: []
    },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    localStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(storageData, k) ? storageData[k] : null; },
      setItem(k, v) { storageData[k] = v; },
      removeItem(k) { delete storageData[k]; }
    },
    addEventListener() {},
    setTimeout(fn) { timeouts.push(fn); return timeouts.length; },
    setInterval() { return 1; },
    clearTimeout() {}
  };
  const googleMock = {
    script: {
      run: {
        withSuccessHandler(okCb) {
          return {
            withFailureHandler(errCb) {
              return {
                api_setCells(payload) {
                  gasCalls++;
                  if (shouldFail) {
                    errCb(new Error('Network offline timeout'));
                  } else {
                    okCb({
                      ok: true,
                      code: 'OK',
                      data: {
                        applied: payload.changes.map((c) => ({ student: c.student, date: c.date, value: c.value })),
                        conflicts: [],
                        rev: 2,
                        schema: 'fp1'
                      },
                      warnings: []
                    });
                  }
                }
              };
            }
          };
        }
      }
    }
  };

  const runCtx = {
    window: win,
    document: doc,
    navigator: { onLine: true },
    google: googleMock,
    console,
    setTimeout: win.setTimeout,
    setInterval: win.setInterval,
    clearTimeout: win.clearTimeout,
    Date, Object, Array, Number, String, Boolean, Math, JSON, Error
  };
  vm.createContext(runCtx);
  vm.runInContext(statsScript, runCtx);
  vm.runInContext(appScript, runCtx);

  // Trigger startup auto-flush -> fails and enters offline state with error message
  timeouts.forEach((fn) => fn());
  assert.equal(gasCalls, 1);
  assert.equal(appEl.innerHTML.includes('오프라인 · 대기 1'), true);
  assert.equal(appEl.innerHTML.includes('data-action="flush-queue"'), true);
  assert.equal(appEl.innerHTML.includes('data-action="discard-queue"'), true);

  // Now simulate clicking "다시 보내기" while still in offline state -> MUST retry and succeed!
  shouldFail = false;
  clickHandler({
    target: {
      getAttribute() { return null; },
      closest(sel) {
        return sel === '[data-action]' ? { getAttribute: () => 'flush-queue' } : null;
      }
    }
  });
  assert.equal(gasCalls, 2);
  assert.equal(appEl.innerHTML.includes('오프라인'), false);
  assert.equal(storageData.att2027_offline_queue_v1, undefined);
});

test('shouldBumpRevOnSheetEdit triggers on class/master tabs and avoids loops on rev/derived/log tabs', () => {
  assert.equal(pure.shouldBumpRevOnSheetEdit('1-1', 2, 3), true);
  assert.equal(pure.shouldBumpRevOnSheetEdit('1-2', 10, 3), true);
  assert.equal(pure.shouldBumpRevOnSheetEdit('3-2', 5, 3), true);
  assert.equal(pure.shouldBumpRevOnSheetEdit('교사 명단', 4, 3), true);
  assert.equal(pure.shouldBumpRevOnSheetEdit('학생 명단', 55, 3), true);
  assert.equal(pure.shouldBumpRevOnSheetEdit('결석 사유', 2, 3), true);
  assert.equal(pure.shouldBumpRevOnSheetEdit('새친구 출석', 2, 3), true);
  assert.equal(pure.shouldBumpRevOnSheetEdit('설정', 6, 3), true);
  // Avoid self-loop on 설정!rev row and skip derived/audit tabs
  assert.equal(pure.shouldBumpRevOnSheetEdit('설정', 3, 3), false);
  assert.equal(pure.shouldBumpRevOnSheetEdit('출결 통계', 5, 3), false);
  assert.equal(pure.shouldBumpRevOnSheetEdit('이력', 2, 3), false);
});

test('resolveCellChange resolves same-intent concurrent clicks idempotently and flags genuine conflicts', () => {
  const res = (a, e, d) => ({ ...pure.resolveCellChange(a, e, d) });
  // Two users both click Present on an empty/FALSE cell -> no conflict, no redundant write
  assert.deepEqual(res(true, null, 1), {
    action: 'noop',
    reason: 'ALREADY_MATCHED',
    actual: 1,
    value: 1
  });
  // Two users both uncheck a Present cell -> no conflict
  assert.deepEqual(res(false, 1, null), {
    action: 'noop',
    reason: 'ALREADY_MATCHED',
    actual: null,
    value: null
  });
  // Genuine disagreement -> CONFLICT
  assert.deepEqual(res(true, null, null), {
    action: 'conflict',
    reason: 'CONFLICT',
    actual: 1,
    value: null
  });
  assert.deepEqual(res('', 1, 1), {
    action: 'conflict',
    reason: 'CONFLICT',
    actual: null,
    value: 1
  });
  // Normal writes (both empty and FALSE count as unchecked)
  assert.deepEqual(res(false, null, 1), {
    action: 'write',
    reason: 'OK',
    actual: null,
    value: 1
  });
  assert.deepEqual(res(true, 1, null), {
    action: 'write',
    reason: 'OK',
    actual: 1,
    value: null
  });
  assert.deepEqual(res(false, false, null), {
    action: 'noop',
    reason: 'UNCHANGED',
    actual: null,
    value: null
  });
});

test('mergeServerCellsWithPending merges remote checks while preserving local pending edits without mutation', () => {
  const classes = [
    {
      id: '2-1',
      students: [
        { id: 'S0001', name: '김가명' },
        { id: 'S0002', name: '이가명' }
      ]
    }
  ];
  const dates = ['2027-01-03', '2027-01-10'];
  const serverCells = { '2-1': ['1-', '--'] }; // Another user checked S0001
  const pendingMap = {
    '2-1|S0002|2027-01-03': { classId: '2-1', student: 'S0002', date: '2027-01-03', value: 1, expected: null }
  };
  const merged = pure.mergeServerCellsWithPending(serverCells, pendingMap, classes, dates);
  assert.deepEqual(merged['2-1'], ['1-', '1-']);
  assert.deepEqual(serverCells['2-1'], ['1-', '--']); // original unmutated
});

test('app.html merges concurrent server cells on save while preserving pending edits and syncs on visibilitychange', () => {
  const statsScript = fs.readFileSync(path.join(ROOT, 'src/ui/stats.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  const appScript = fs.readFileSync(path.join(ROOT, 'src/ui/app.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];

  const storageData = {};
  const docListeners = {};
  const winListeners = {};
  let snapshotCalls = 0;
  let capturedSetCellsCallback = null;
  let capturedSetCellsPayload = null;
  let clickHandler = null;
  const timeouts = [];

  const appEl = {
    innerHTML: '',
    addEventListener(type, fn) { if (type === 'click') clickHandler = fn; },
    querySelector() { return null; }
  };
  const doc = {
    readyState: 'complete',
    hidden: false,
    getElementById(id) { return id === 'app' ? appEl : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener(type, fn) { docListeners[type] = fn; }
  };
  const win = {
    __BOOTSTRAP__: {
      ok: true,
      code: 'OK',
      data: {
        user: { email: 'admin@example.com', name: '관리자', title: '서기', role: 'admin', assignedClasses: ['ALL'] },
        auth: { needsAuth: false, authUrl: '' },
        config: { year: 2027, dates: ['2027-01-03'], today: '2027-01-03', anchorDate: '2027-01-03', lockWeeks: 2, phase: 1, mode: '정상' },
        classes: [{
          id: '2-1',
          label: '2학년 1반',
          teacher: '',
          students: [
            { id: 'S0001', row: 2, name: '김가명', gender: '남', active: true },
            { id: 'S0002', row: 3, name: '이가명', gender: '여', active: true },
            { id: 'S0003', row: 4, name: '박가명', gender: '남', active: true }
          ]
        }],
        cells: { '2-1': ['-', '-', '-'] },
        totals: { byClass: { '2-1': [0] }, byGrade: { g1: [0], g2: [0], g3: [0] }, byWeek: [0], jeondoByWeek: [0], totalStudents: 3, top10: [], streak3Count: 0 },
        notes: {},
        guests: [],
        guestAttendance: {},
        rev: 1,
        schema: 'fp1',
        classSchemas: { '2-1': 'cfp-2-1' }
      },
      warnings: []
    },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    localStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(storageData, k) ? storageData[k] : null; },
      setItem(k, v) { storageData[k] = v; },
      removeItem(k) { delete storageData[k]; }
    },
    addEventListener(type, fn) { winListeners[type] = fn; },
    setTimeout(fn, ms) { const rec = { fn, ms }; timeouts.push(rec); return timeouts.length; },
    setInterval() { return 1; },
    clearTimeout() {}
  };
  const googleMock = {
    script: {
      run: {
        withSuccessHandler(okCb) {
          return {
            withFailureHandler() {
              return {
                api_setCells(payload) {
                  capturedSetCellsPayload = payload;
                  capturedSetCellsCallback = okCb;
                },
                api_snapshot() {
                  snapshotCalls++;
                  okCb({ ok: true, code: 'NO_CHANGE', data: { rev: 2, unchanged: true }, warnings: [] });
                }
              };
            }
          };
        }
      }
    }
  };

  const runCtx = {
    window: win,
    document: doc,
    navigator: { onLine: true },
    google: googleMock,
    console,
    setTimeout: win.setTimeout,
    setInterval: win.setInterval,
    clearTimeout: win.clearTimeout,
    Date, Object, Array, Number, String, Boolean, Math, JSON, Error
  };
  vm.createContext(runCtx);
  vm.runInContext(statsScript, runCtx);
  vm.runInContext(appScript, runCtx);

  function flushLastDebounce() {
    for (let i = timeouts.length - 1; i >= 0; i--) {
      if (timeouts[i].ms === 400) {
        const [{ fn }] = timeouts.splice(i, 1);
        fn();
        return;
      }
    }
    throw new Error('No 400ms debounce timer found');
  }

  function makeCellTd(studentId, sidx) {
    const attrs = {
      'data-action': 'toggle-cell',
      'data-class': '2-1',
      'data-student': studentId,
      'data-sidx': String(sidx),
      'data-date': '2027-01-03',
      'data-didx': '0'
    };
    return {
      getAttribute(k) { return attrs[k] || null; },
      setAttribute() {},
      classList: { toggle() {}, add() {}, remove() {} },
      querySelector() { return { textContent: '' }; },
      closest(sel) { return sel === '[data-action]' ? this : null; }
    };
  }

  // User B clicks S0002 -> flush sends classSchema
  clickHandler({ target: makeCellTd('S0002', 1) });
  flushLastDebounce();
  assert.equal(capturedSetCellsPayload.classSchema, 'cfp-2-1');

  // While S0002 RPC is in flight, User B also clicks S0003 (still pending!)
  clickHandler({ target: makeCellTd('S0003', 2) });

  // Server responds with S0001 (checked by User A!) + S0002 (confirmed) + S0003 (not written yet)
  capturedSetCellsCallback({
    ok: true,
    code: 'OK',
    data: {
      applied: [{ student: 'S0002', date: '2027-01-03', value: 1 }],
      conflicts: [],
      cells: { '2-1': ['1', '1', '-'] },
      totals: { byClass: { '2-1': [2] }, byGrade: { g1: [0], g2: [2], g3: [0] }, byWeek: [2], jeondoByWeek: [0], totalStudents: 3, top10: [], streak3Count: 0 },
      rev: 2,
      schema: 'fp1',
      classSchemas: { '2-1': 'cfp-2-1' }
    },
    warnings: []
  });

  // Both S0001 (remote) and S0003 (local pending) must show as checked!
  assert.equal(appEl.innerHTML.includes('aria-label="김가명 1/3 출석"'), true);
  assert.equal(appEl.innerHTML.includes('aria-label="이가명 1/3 출석"'), true);
  assert.equal(appEl.innerHTML.includes('aria-label="박가명 1/3 출석"'), true);

  // Flush S0003 so pendingMap is empty, then simulate visibilitychange resume -> triggers api_snapshot
  flushLastDebounce();
  capturedSetCellsCallback({
    ok: true,
    code: 'OK',
    data: {
      applied: [{ student: 'S0003', date: '2027-01-03', value: 1 }],
      conflicts: [],
      cells: { '2-1': ['1', '1', '1'] },
      rev: 3,
      schema: 'fp1',
      classSchemas: { '2-1': 'cfp-2-1' }
    },
    warnings: []
  });
  assert.equal(typeof docListeners.visibilitychange, 'function');
  assert.equal(typeof winListeners.focus, 'function');
  docListeners.visibilitychange();
  assert.equal(snapshotCalls, 1);
});

test('Code.gs doGet redirects to Cloud Run with target="_top" and blocks all legacy api_* RPCs', () => {
  const code = fs.readFileSync(path.join(ROOT, 'src/Code.gs'), 'utf8');
  let capturedHtml = '';
  const htmlOutput = {
    setTitle() { return htmlOutput; },
    addMetaTag() { return htmlOutput; },
    setXFrameOptionsMode() { return htmlOutput; }
  };
  const ctx = {
    console,
    encodeURIComponent,
    JSON,
    PropertiesService: {
      getScriptProperties() {
        return { getProperty() { return null; } };
      }
    },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createHtmlOutput(html) {
        capturedHtml = html;
        return htmlOutput;
      },
      createHtmlOutputFromFile() {
        return { getContent() { return ''; } };
      }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'src/Code.gs' });

  ctx.doGet({ parameter: { w: '2027-01-17' } });
  assert.equal(
    capturedHtml.includes('https://attendance-2027-671872647466.asia-northeast3.run.app?w=2027-01-17'),
    true
  );
  assert.equal(capturedHtml.includes('target="_top"'), true);
  assert.equal(capturedHtml.includes('새 출석부 열기'), true);

  // Verify the inline script inside Code.gs parses cleanly
  const scriptMatches = [...capturedHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scriptMatches.length, 1);
  assert.doesNotThrow(() => new vm.Script(scriptMatches[0][1], { filename: 'Code.gs#doGet' }));

  const apis = [
    'api_bootstrap',
    'api_snapshot',
    'api_setCells',
    'api_setNote',
    'api_addGuest',
    'api_toggleGuestAttendance',
    'api_setConfig',
    'api_syncRoster',
    'api_previewWeekly',
    'api_applyWeekly'
  ];
  for (const name of apis) {
    const res = ctx[name]({ w: '2027-01-17' });
    assert.equal(res.ok, false, `${name} should return ok=false`);
    assert.equal(res.code, 'MOVED_TO_CLOUD_RUN', `${name} should return MOVED_TO_CLOUD_RUN`);
  }
});

test('landing/index.html points to Cloud Run URL and not legacy Apps Script /exec', () => {
  const html = fs.readFileSync(path.join(ROOT, 'landing/index.html'), 'utf8');
  assert.equal(
    html.includes('https://attendance-2027-671872647466.asia-northeast3.run.app'),
    true
  );
  assert.equal(html.includes('script.google.com/macros/s/'), false);
});




