/**
 * Pure domain functions for 2027 고등부 출석부 GAS WebApp.
 * Zero Google Apps Script runtime dependencies so Node unit tests can load via vm.
 */

function pad2_(n) {
  return n < 10 ? '0' + n : String(n);
}

/**
 * Format a Date or YYYY-MM-DD string to YYYY-MM-DD (timezone-safe for Date objects via UTC/local).
 */
function formatYmd(input, tzOffsetMinutes) {
  if (!input) return '';
  if (typeof input === 'string') {
    var trimmed = input.trim();
    var m = trimmed.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
    if (m) return m[1] + '-' + pad2_(Number(m[2])) + '-' + pad2_(Number(m[3]));
    return trimmed;
  }
  if (Object.prototype.toString.call(input) === '[object Date]' && !isNaN(input.getTime())) {
    var offset = typeof tzOffsetMinutes === 'number' ? tzOffsetMinutes : 9 * 60; // Asia/Seoul default
    var shifted = new Date(input.getTime() + offset * 60000);
    return (
      shifted.getUTCFullYear() +
      '-' +
      pad2_(shifted.getUTCMonth() + 1) +
      '-' +
      pad2_(shifted.getUTCDate())
    );
  }
  return String(input);
}

/**
 * Return all Sunday dates (YYYY-MM-DD) for a given year.
 */
function sundaysOfYear(year) {
  var result = [];
  var d = new Date(Date.UTC(year, 0, 1));
  while (d.getUTCFullYear() === year) {
    if (d.getUTCDay() === 0) {
      result.push(
        d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate())
      );
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return result;
}

/**
 * Return sorted, deduplicated service dates (all Sundays + optional extra service dates like 2027-12-25).
 */
function serviceDatesOfYear(year, extraDates) {
  var set = {};
  var sundays = sundaysOfYear(year);
  for (var i = 0; i < sundays.length; i++) set[sundays[i]] = true;
  if (Array.isArray(extraDates)) {
    for (var j = 0; j < extraDates.length; j++) {
      var ymd = formatYmd(extraDates[j]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) set[ymd] = true;
    }
  }
  return Object.keys(set).sort();
}

/**
 * Map a YYYY-MM-DD date string to its 1-based sheet column index (default E = 5).
 */
function dateToColumn(dates, targetDateStr, startCol) {
  var base = typeof startCol === 'number' ? startCol : 5;
  var idx = dates.indexOf(targetDateStr);
  return idx < 0 ? -1 : base + idx;
}

/**
 * Convert 1-based column number to A1 column letters (1 -> A, 5 -> E, 57 -> BE).
 */
function columnToA1(colIndex1Based) {
  var n = colIndex1Based;
  var out = '';
  while (n > 0) {
    var rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * Pure 2-state cell normalization:
 *   TRUE / 1 / '1' / 'TRUE' -> 1 (출석)
 *   anything else (empty, null, false, 'FALSE', '-') -> null (미기록)
 */
function normalizeCellValue(raw) {
  if (raw === true || raw === 1 || raw === '1') return 1;
  if (typeof raw === 'string' && raw.trim().toUpperCase() === 'TRUE') return 1;
  return null;
}

/**
 * Encode a row of attendance values into a compact pure 2-state bitstring ('1' or '-').
 */
function encodeRow(values) {
  var chars = new Array(values.length);
  for (var i = 0; i < values.length; i++) {
    chars[i] = normalizeCellValue(values[i]) === 1 ? '1' : '-';
  }
  return chars.join('');
}

/**
 * Decode a pure 2-state bitstring back into an array of (1 | null).
 */
function decodeRow(bits) {
  var str = String(bits || '');
  var out = new Array(str.length);
  for (var i = 0; i < str.length; i++) {
    out[i] = str.charAt(i) === '1' ? 1 : null;
  }
  return out;
}

/**
 * Resolve a cell update against the sheet's actual value and client's expected value.
 * - If actual != expected and actual == desired (same final intent): idempotent noop (no conflict toast).
 * - If actual != expected and actual != desired: genuine CONFLICT.
 * - If actual == desired: noop (UNCHANGED).
 * - Otherwise: write desired value.
 */
function resolveCellChange(actual, expected, desired) {
  var actualNorm = normalizeCellValue(actual);
  var desiredNorm = normalizeCellValue(desired);
  var hasExpected = expected !== undefined;
  var expectedNorm = hasExpected ? normalizeCellValue(expected) : undefined;

  if (hasExpected && actualNorm !== expectedNorm) {
    if (actualNorm === desiredNorm) {
      return { action: 'noop', reason: 'ALREADY_MATCHED', actual: actualNorm, value: desiredNorm };
    }
    return { action: 'conflict', reason: 'CONFLICT', actual: actualNorm, value: desiredNorm };
  }
  if (actualNorm === desiredNorm) {
    return { action: 'noop', reason: 'UNCHANGED', actual: actualNorm, value: desiredNorm };
  }
  return { action: 'write', reason: 'OK', actual: actualNorm, value: desiredNorm };
}

/**
 * Clone server cell bitstrings and overlay any still-pending local edits so
 * concurrent updates from other users appear immediately without dropping local taps.
 */
function mergeServerCellsWithPending(serverCells, pendingMap, classes, dates) {
  var merged = {};
  var src = serverCells && typeof serverCells === 'object' ? serverCells : {};
  var cKeys = Object.keys(src);
  var i;
  for (i = 0; i < cKeys.length; i++) {
    var cid = cKeys[i];
    merged[cid] = Array.isArray(src[cid]) ? src[cid].slice() : [];
  }
  var pending = pendingMap && typeof pendingMap === 'object' ? pendingMap : {};
  var pKeys = Object.keys(pending);
  if (!pKeys.length || !Array.isArray(classes) || !Array.isArray(dates)) return merged;

  var stuIdxMap = {};
  for (i = 0; i < classes.length; i++) {
    var cls = classes[i];
    if (!cls || !Array.isArray(cls.students)) continue;
    var byId = {};
    for (var s = 0; s < cls.students.length; s++) {
      if (cls.students[s] && cls.students[s].id) byId[cls.students[s].id] = s;
    }
    stuIdxMap[cls.id] = byId;
  }

  for (i = 0; i < pKeys.length; i++) {
    var item = pending[pKeys[i]];
    if (!item || !merged[item.classId]) continue;
    var classStuMap = stuIdxMap[item.classId];
    var stuIdx = classStuMap ? classStuMap[item.student] : undefined;
    var dIdx = dates.indexOf(item.date);
    if (stuIdx === undefined || dIdx < 0) continue;
    var curStr = typeof merged[item.classId][stuIdx] === 'string' ? merged[item.classId][stuIdx] : '';
    if (dIdx >= curStr.length) continue;
    var bit = normalizeCellValue(item.value) === 1 ? '1' : '-';
    merged[item.classId][stuIdx] = curStr.slice(0, dIdx) + bit + curStr.slice(dIdx + 1);
  }
  return merged;
}

/**
 * Resolve effective role and metadata per v1.6 ACL + sheet permission rules:
 * - ACL admin/teacher/teacher_all require sheet editor/owner permission; otherwise downgrade to viewer/none.
 * - Unregistered sheet editors (not in ACL) are downgraded to 'viewer' with unregisteredEditor=true (write blocked).
 */
function resolveRoleDetail(email, acl, editors, viewers, owner, sheetAccess) {
  if (!email || !String(email).trim()) {
    return { role: 'none', hit: null, isEditor: false, isViewer: false, unregisteredEditor: false };
  }
  var e = String(email).trim().toLowerCase();
  var ownerLow = owner ? String(owner).trim().toLowerCase() : '';
  var editorSet = {};
  var viewerSet = {};
  var i;
  for (i = 0; i < (editors || []).length; i++) {
    if (editors[i]) editorSet[String(editors[i]).trim().toLowerCase()] = true;
  }
  for (i = 0; i < (viewers || []).length; i++) {
    if (viewers[i]) viewerSet[String(viewers[i]).trim().toLowerCase()] = true;
  }

  var isEditor = e === ownerLow || Boolean(editorSet[e]) || Boolean(sheetAccess && sheetAccess.canEdit);
  var isViewer = isEditor || Boolean(viewerSet[e]) || Boolean(sheetAccess && sheetAccess.canRead);

  var hit = null;
  for (i = 0; i < (acl || []).length; i++) {
    var row = acl[i];
    if (row && row.email && String(row.email).trim().toLowerCase() === e) {
      hit = row;
      break;
    }
  }

  if (hit) {
    var aclRole = String(hit.role || '').trim().toLowerCase();
    if (aclRole === 'admin' || aclRole === 'teacher' || aclRole === 'teacher_all') {
      return {
        role: isEditor ? aclRole : isViewer ? 'viewer' : 'none',
        hit: hit,
        isEditor: isEditor,
        isViewer: isViewer,
        unregisteredEditor: false
      };
    }
    return {
      role: isViewer ? 'viewer' : 'none',
      hit: hit,
      isEditor: isEditor,
      isViewer: isViewer,
      unregisteredEditor: false
    };
  }

  return {
    role: isViewer ? 'viewer' : 'none',
    hit: null,
    isEditor: isEditor,
    isViewer: isViewer,
    unregisteredEditor: isEditor
  };
}

/**
 * Convenience wrapper returning only the role string.
 */
function resolveRole(email, acl, editors, viewers, owner, sheetAccess) {
  return resolveRoleDetail(email, acl, editors, viewers, owner, sheetAccess).role;
}

/**
 * Parse assigned classes field (e.g. "전체", "1-1, 1-2", "1학년 1반", "2-1").
 */
function parseAssignedClasses(raw) {
  var s = String(raw || '').trim();
  if (!s || s === '전체' || s.toUpperCase() === 'ALL') return ['ALL'];
  var normalized = s.replace(/([1-3])\s*학년\s*(\d+)\s*반/g, '$1-$2');
  return normalized
    .split(/[,/\s]+/)
    .map(function (x) { return x.trim(); })
    .filter(Boolean);
}

/**
 * Map explicit class IDs (e.g. '1-1', '1-2') to comma-joined homeroom teacher names.
 * Works even when a teacher's email is not yet filled in (Phase 1 -> Phase 2 workflow).
 * Ignores 'ALL' / '전체' / blank 담당반 and rows with blank name.
 */
function buildClassTeacherMap(teacherRows) {
  var grouped = {};
  var list = Array.isArray(teacherRows) ? teacherRows : [];
  for (var i = 0; i < list.length; i++) {
    var row = list[i];
    if (!row) continue;
    var name = String(row.name || '').trim();
    if (!name) continue;
    var classes = Array.isArray(row.assignedClasses)
      ? row.assignedClasses
      : parseAssignedClasses(row.assignedClasses);
    for (var j = 0; j < classes.length; j++) {
      var cid = String(classes[j] || '').trim();
      if (!/^[1-3]-\d+$/.test(cid)) continue;
      if (!grouped[cid]) grouped[cid] = [];
      if (grouped[cid].indexOf(name) < 0) grouped[cid].push(name);
    }
  }
  var result = {};
  var keys = Object.keys(grouped);
  for (var k = 0; k < keys.length; k++) {
    result[keys[k]] = grouped[keys[k]].join(', ');
  }
  return result;
}

/**
 * Find the 1-based row number of '합계' in column B of 출결 통계 (or -1 if absent).
 */
function findStatsSumRowNumber(colBValues) {
  if (!Array.isArray(colBValues)) return -1;
  for (var r = 0; r < colBValues.length; r++) {
    var val = Array.isArray(colBValues[r]) ? colBValues[r][0] : colBValues[r];
    if (String(val || '').trim() === '합계') return r + 1;
  }
  return -1;
}

/**
 * Determine whether a manual Google Sheets edit should bump 설정!rev and evict ScriptCache.
 * Returns true for class tabs ([1-3]-\d+), roster/teacher/guest/note tabs, and non-rev rows of 설정.
 */
function shouldBumpRevOnSheetEdit(sheetName, editedRow, revRow) {
  var name = String(sheetName || '').trim();
  if (!name) return false;
  if (/^[1-3]-\d+$/.test(name)) return true;
  if (
    name === '교사 명단' ||
    name === '학생 명단' ||
    name === '새친구' ||
    name === '새친구 출석' ||
    name === '결석 사유'
  ) {
    return true;
  }
  if (name === '설정') {
    if (typeof revRow === 'number' && revRow > 0 && editedRow === revRow) return false;
    return true;
  }
  return false;
}

/**
 * Check if a user role + assignedClasses may write to classId.
 */
function canWriteClass(role, assignedClasses, classId) {
  if (role === 'admin' || role === 'teacher_all') return true;
  if (role === 'teacher') {
    var list = Array.isArray(assignedClasses) ? assignedClasses : parseAssignedClasses(assignedClasses);
    return list.indexOf('ALL') >= 0 || list.indexOf(classId) >= 0;
  }
  return false;
}

/**
 * Find the "today / most recent service date" anchor column.
 * - If todayStr is in dates -> todayStr
 * - Else latest date <= todayStr
 * - If todayStr is earlier than dates[0] -> dates[0]
 */
function findAnchorDate(dates, todayStr) {
  if (!dates || !dates.length) return '';
  if (dates.indexOf(todayStr) >= 0) return todayStr;
  var latest = '';
  for (var i = 0; i < dates.length; i++) {
    if (dates[i] <= todayStr) latest = dates[i];
    else break;
  }
  return latest || dates[0];
}

/**
 * Determine whether targetDateStr is locked for editing.
 * Allowed window: anchorDate and up to `lockWeeks` previous service dates (or 7 * lockWeeks days if dates omitted).
 * Future dates relative to anchorDate are NOT past-locked.
 */
function isLockedWeek(todayStr, targetDateStr, lockWeeks, dates, pastEditOpenUntilIso, nowIso) {
  var limit = typeof lockWeeks === 'number' && !isNaN(lockWeeks) ? lockWeeks : 2;
  if (pastEditOpenUntilIso && nowIso && String(nowIso) < String(pastEditOpenUntilIso)) {
    return false;
  }
  if (Array.isArray(dates) && dates.length > 0) {
    var anchor = findAnchorDate(dates, todayStr);
    var anchorIdx = dates.indexOf(anchor);
    var targetIdx = dates.indexOf(targetDateStr);
    if (anchorIdx < 0 || targetIdx < 0) return false;
    // Future weeks or within [anchorIdx - limit, anchorIdx] are editable
    return targetIdx < anchorIdx - limit;
  }
  // Fallback calendar diff (days)
  var tToday = Date.parse(todayStr + 'T00:00:00Z');
  var tTarget = Date.parse(targetDateStr + 'T00:00:00Z');
  if (isNaN(tToday) || isNaN(tTarget)) return false;
  var diffDays = Math.floor((tToday - tTarget) / 86400000);
  return diffDays > limit * 7;
}

/**
 * Compute deterministic schema fingerprint (FNV-1a 32-bit hex) over class headers.
 */
function computeHeaderFingerprint(classSpecs) {
  var parts = [];
  for (var i = 0; i < classSpecs.length; i++) {
    var c = classSpecs[i];
    parts.push(
      c.id +
        '|' +
        (c.dates || []).join(',') +
        '|sum:' +
        c.sumCol +
        '|id:' +
        c.idCol
    );
  }
  var str = parts.join('||');
  var h = 2166136261;
  for (var j = 0; j < str.length; j++) {
    h ^= str.charCodeAt(j);
    h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
  }
  return 'v1:' + ('00000000' + h.toString(16)).slice(-8);
}

/**
 * Compute weekly, class, grade, top-10, and 3-week streak summaries from pure 2-state bitstrings.
 */
function computeTotals(classes, cellsByClass, dates, guestCountByDate, anchorDateStr) {
  var dateCount = dates.length;
  var byClass = {};
  var byGrade = { g1: new Array(dateCount).fill(0), g2: new Array(dateCount).fill(0), g3: new Array(dateCount).fill(0) };
  var byWeek = new Array(dateCount).fill(0);
  var jeondoByWeek = new Array(dateCount).fill(0);
  var studentStats = [];
  var totalActiveStudents = 0;

  var anchorIdx = anchorDateStr ? dates.indexOf(anchorDateStr) : -1;
  var streak3Count = 0;

  for (var d = 0; d < dateCount; d++) {
    jeondoByWeek[d] = Number((guestCountByDate && guestCountByDate[dates[d]]) || 0);
  }

  for (var ci = 0; ci < classes.length; ci++) {
    var cls = classes[ci];
    var classTotals = new Array(dateCount).fill(0);
    var bitsList = (cellsByClass && cellsByClass[cls.id]) || [];
    var gradeKey = 'g' + String(cls.id).charAt(0);
    var students = cls.students || [];

    for (var si = 0; si < students.length; si++) {
      var st = students[si];
      if (!st || !st.id) continue;
      if (st.active !== false) totalActiveStudents++;
      var bits = bitsList[si] || '';
      var count = 0;
      for (var w = 0; w < dateCount; w++) {
        if (bits.charAt(w) === '1') {
          classTotals[w]++;
          byWeek[w]++;
          if (byGrade[gradeKey]) byGrade[gradeKey][w]++;
          count++;
        }
      }
      var hasStreak3 = false;
      if (anchorIdx >= 2) {
        hasStreak3 =
          bits.charAt(anchorIdx) === '1' &&
          bits.charAt(anchorIdx - 1) === '1' &&
          bits.charAt(anchorIdx - 2) === '1';
        if (hasStreak3) streak3Count++;
      }
      studentStats.push({
        id: st.id,
        name: st.name,
        classId: cls.id,
        classLabel: cls.label,
        count: count,
        streak3: hasStreak3
      });
    }
    byClass[cls.id] = classTotals;
  }

  studentStats.sort(function (a, b) {
    if (b.count !== a.count) return b.count - a.count;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });

  return {
    byClass: byClass,
    byGrade: byGrade,
    byWeek: byWeek,
    jeondoByWeek: jeondoByWeek,
    totalStudents: totalActiveStudents,
    top10: studentStats.slice(0, 10),
    streak3Count: streak3Count
  };
}

/**
 * Pure coordinate resolver for 공용 `교회학교 주별 출석부` (R11 fingerprint validation).
 */
function computeWeeklyTargetCoords(headerRowValues, aColValues, targetDateStr, expectedLayout) {
  if (!expectedLayout || !expectedLayout.deptRow || !expectedLayout.headerRow) {
    return { ok: false, code: 'WEEKLY_SCHEMA', hint: '주별 시트 레이아웃 미측정 — 먼저 측정 메뉴를 실행하세요.' };
  }
  var base = -1;
  for (var r = 0; r < aColValues.length; r++) {
    if (String(aColValues[r] || '').trim() === '고등부') {
      base = r + 1;
      break;
    }
  }
  if (base < 0) {
    return { ok: false, code: 'WEEKLY_SCHEMA', hint: 'A열에서 고등부 행을 찾지 못했습니다.' };
  }
  if (base !== Number(expectedLayout.deptRow)) {
    return { ok: false, code: 'WEEKLY_SCHEMA', hint: '고등부 행 위치가 변경되었습니다(재측정 필요).' };
  }
  var colIdx = -1;
  for (var c = 0; c < headerRowValues.length; c++) {
    if (formatYmd(headerRowValues[c]) === targetDateStr) {
      colIdx = c + 1;
      break;
    }
  }
  if (colIdx < 0) {
    return { ok: false, code: 'WEEKLY_NO_DATE', hint: '주별 출석부에서 해당 날짜 열을 찾지 못했습니다.' };
  }
  var colA1 = columnToA1(colIdx);
  var jeondoA1 = columnToA1(colIdx + 1);
  return {
    ok: true,
    code: 'OK',
    presentCol: colIdx,
    jeondoCol: colIdx + 1,
    memoCol: colIdx + 2,
    rows: { g1: base - 1, g2: base, g3: base + 1, total: base + 2 },
    address: {
      g1: colA1 + (base - 1),
      g2: colA1 + base,
      g3: colA1 + (base + 1),
      total: colA1 + (base + 2),
      jeondoG1: jeondoA1 + (base - 1)
    }
  };
}

/**
 * Safely serialize JSON for inline <script> injection inside HtmlService templates.
 */
function sanitizeJsonForHtml(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
