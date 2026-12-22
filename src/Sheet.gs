/**
 * Sheet I/O, locking, caching, and write operations (Sheet.gs).
 * Pure 2-state attendance storage: TRUE (present) / '' (unrecorded).
 * ScriptCache stores grid & totals ONLY (never user email/role, per R6).
 */

var TAB_CONFIG = '설정';
var TAB_TEACHERS = '교사 명단';
var TAB_ROSTER = '학생 명단';
var TAB_STATS = '출결 통계';
var TAB_GUESTS = '새친구';
var TAB_GUEST_ATT = '새친구 출석';
var TAB_NOTES = '결석 사유';
var TAB_HISTORY = '이력';
var CLASS_TAB_REGEX = /^[1-3]-\d+$/;
var MAX_SLOTS_PER_CLASS = 20;

function nowKstIso_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function todayKstYmd_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return { ok: false, code: 'LOCKED', data: null, warnings: ['다른 사용자가 저장 중입니다. 잠시 후 다시 시도해 주세요.'] };
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function evictGridCache_(year, rev) {
  try {
    CacheService.getScriptCache().remove('grid:' + year + ':v' + rev);
  } catch (e) {
    // non-fatal
  }
}

function readConfig_(ss) {
  var sheet = ss.getSheetByName(TAB_CONFIG);
  var map = {};
  if (sheet && sheet.getLastRow() >= 2) {
    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      var k = String(rows[i][0] || '').trim();
      if (k) map[k] = rows[i][1];
    }
  }
  var extraRaw = String(map['추가예배일'] || '').trim();
  var extraDates = extraRaw
    ? extraRaw.split(',').map(function (s) { return s.trim(); }).filter(Boolean)
    : [];
  var weeklyLayout = null;
  if (map['주별레이아웃']) {
    try {
      weeklyLayout = JSON.parse(String(map['주별레이아웃']));
    } catch (e) {
      weeklyLayout = null;
    }
  }
  return {
    year: Number(map['연도']) || 2027,
    rev: Number(map['rev']) || 0,
    firstSunday: formatYmd(map['첫주일']) || '2027-01-03',
    extraDates: extraDates,
    lockWeeks: map['과거수정허용주'] !== '' && map['과거수정허용주'] !== undefined ? Number(map['과거수정허용주']) : 2,
    pastEditOpenUntil: String(map['과거수정열림만료'] || '').trim(),
    migrationMode: String(map['이관모드'] || 'preview').trim(),
    weeklyFileId: String(map['주별시트ID'] || '').trim(),
    weeklyTabName: String(map['주별탭명'] || '2027 출석부').trim(),
    weeklyLayout: weeklyLayout,
    phase: Number(map['단계']) || 1,
    mode: String(map['모드'] || '정상').trim()
  };
}

function writeConfigKey_(ss, key, value) {
  var sheet = ss.getSheetByName(TAB_CONFIG);
  if (!sheet) return;
  var lastRow = Math.max(sheet.getLastRow(), 1);
  if (lastRow >= 2) {
    var keys = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0] || '').trim() === key) {
        sheet.getRange(i + 2, 2).setValue(value);
        return;
      }
    }
  }
  sheet.appendRow([key, value, '']);
}

function discoverClassTabs_(ss) {
  var sheets = ss.getSheets();
  var found = [];
  for (var i = 0; i < sheets.length; i++) {
    var name = sheets[i].getName();
    if (CLASS_TAB_REGEX.test(name)) {
      found.push({ id: name, sheet: sheets[i] });
    }
  }
  found.sort(function (a, b) {
    var pa = a.id.split('-').map(Number);
    var pb = b.id.split('-').map(Number);
    if (pa[0] !== pb[0]) return pa[0] - pb[0];
    return pa[1] - pb[1];
  });
  return found;
}

function parseClassHeaderRow_(classId, header) {
  var sumCol = -1;
  var idCol = -1;
  var dates = [];
  for (var c = 4; c < header.length; c++) {
    var raw = header[c];
    var text = String(raw || '').trim();
    if (text === '합') {
      sumCol = c + 1;
      continue;
    }
    if (text === 'ID') {
      idCol = c + 1;
      continue;
    }
    if (sumCol < 0 && raw) {
      var ymd = formatYmd(raw);
      if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
        dates.push(ymd);
      }
    }
  }
  return {
    id: classId,
    dates: dates,
    sumCol: sumCol,
    idCol: idCol,
    lastCol: Math.max(idCol, sumCol, 4 + dates.length)
  };
}

function inspectClassHeader_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 59);
  var header = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  return parseClassHeaderRow_(sheet.getName(), header);
}

function readNotes_(ss) {
  var sheet = ss.getSheetByName(TAB_NOTES);
  if (!sheet || sheet.getLastRow() < 2) return {};
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.min(sheet.getLastColumn(), 7)).getValues();
  var byKey = {}; // key: studentId + '|' + date
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var dateStr = formatYmd(r[0]);
    var studentId = String(r[2] || '').trim();
    var note = String(r[4] || '').trim();
    if (!dateStr || !studentId) continue;
    byKey[studentId + '|' + dateStr] = {
      date: dateStr,
      classId: String(r[1] || '').trim(),
      studentId: studentId,
      name: String(r[3] || '').trim(),
      note: note,
      author: String(r[5] || '').trim(),
      updatedAt: String(r[6] || '').trim()
    };
  }
  return byKey;
}

function readGuestsData_(ss) {
  var guests = [];
  var gSheet = ss.getSheetByName(TAB_GUESTS);
  if (gSheet && gSheet.getLastRow() >= 2) {
    var rows = gSheet.getRange(2, 1, gSheet.getLastRow() - 1, 8).getValues();
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var id = String(r[0] || '').trim();
      if (!id) continue;
      guests.push({
        id: id,
        name: String(r[1] || '').trim(),
        gender: String(r[2] || '').trim(),
        grade: String(r[3] || '').trim(),
        inviter: String(r[4] || '').trim(),
        firstVisit: formatYmd(r[5]),
        status: String(r[6] || '방문중').trim(),
        memo: String(r[7] || '').trim()
      });
    }
  }

  var attByDate = {}; // { '2027-01-03': ['G0001', ...] }
  var countByDate = {};
  var aSheet = ss.getSheetByName(TAB_GUEST_ATT);
  if (aSheet && aSheet.getLastRow() >= 2) {
    var aRows = aSheet.getRange(2, 1, aSheet.getLastRow() - 1, 5).getValues();
    for (var j = 0; j < aRows.length; j++) {
      var ar = aRows[j];
      var d = formatYmd(ar[0]);
      var gid = String(ar[1] || '').trim();
      if (!d || !gid) continue;
      if (!attByDate[d]) attByDate[d] = [];
      if (attByDate[d].indexOf(gid) < 0) {
        attByDate[d].push(gid);
        countByDate[d] = (countByDate[d] || 0) + 1;
      }
    }
  }
  return { guests: guests, attendanceByDate: attByDate, countByDate: countByDate };
}

function readRosterSummary_(ss) {
  var sheet = ss.getSheetByName(TAB_ROSTER);
  if (!sheet || sheet.getLastRow() < 2) return {};
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 12).getValues();
  var map = {};
  for (var i = 0; i < rows.length; i++) {
    var id = String(rows[i][0] || '').trim();
    if (!id) continue;
    var gradeNum = String(rows[i][1] || '').replace(/[^0-9]/g, '');
    var clsNum = String(rows[i][2] || '').replace(/[^0-9]/g, '');
    map[id] = {
      id: id,
      classId: gradeNum && clsNum ? gradeNum + '-' + clsNum : '',
      name: String(rows[i][3] || '').trim(),
      gender: String(rows[i][4] || '').trim(),
      active: rows[i][11] !== false && String(rows[i][11]).toUpperCase() !== 'FALSE'
    };
  }
  return map;
}

/**
 * Load shared grid + totals from ScriptCache (R6: zero user/role PII in cache).
 */
function loadGridAndTotals_(ss, config, bypassCache) {
  var cache = CacheService.getScriptCache();
  var cacheKey = 'grid:' + config.year + ':v' + config.rev;
  if (!bypassCache) {
    var cached = cache.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch (e) {
        // cache miss
      }
    }
  }

  var classEntries = discoverClassTabs_(ss);
  var rosterMap = readRosterSummary_(ss);
  var teacherMap = buildClassTeacherMap(readTeacherRoster_(ss));
  var classes = [];
  var cells = {};
  var specs = [];
  var classSchemas = {};
  var dates = [];
  var warnings = [];
  var rosterMismatch = false;

  for (var i = 0; i < classEntries.length; i++) {
    var sheet = classEntries[i].sheet;
    var cid = classEntries[i].id;
    var spec = inspectClassHeader_(sheet);
    specs.push(spec);
    classSchemas[cid] = computeHeaderFingerprint([spec]);
    if (i === 0) dates = spec.dates;

    var readCols = Math.max(spec.lastCol, 59);
    var grid = sheet.getRange(1, 1, MAX_SLOTS_PER_CLASS + 4, readCols).getValues();
    var label = String(grid[1][0] || (cid.replace('-', '학년 ') + '반')).trim();
    var teacher = teacherMap[cid] || String(grid[1][1] || '').trim();

    var students = [];
    var bitsArr = [];
    for (var slot = 0; slot < MAX_SLOTS_PER_CLASS; slot++) {
      var rowIdx = slot + 1; // 0-based -> sheet row 2..21
      var row = grid[rowIdx];
      var name = String(row[2] || '').trim();
      var gender = String(row[3] || '').trim();
      var stId = spec.idCol > 0 ? String(row[spec.idCol - 1] || '').trim() : '';
      if (!name && !stId) continue;

      var active = true;
      if (stId && rosterMap[stId]) {
        active = rosterMap[stId].active;
        if (rosterMap[stId].name !== name.replace(/\((전출|이동)\)$/, '')) {
          rosterMismatch = true;
        }
      } else if (name && !stId) {
        rosterMismatch = true;
      }

      students.push({
        id: stId || ('ROW_' + cid + '_' + (rowIdx + 1)),
        row: rowIdx + 1,
        name: name,
        gender: gender,
        active: active
      });
      var rawCells = row.slice(4, 4 + spec.dates.length);
      bitsArr.push(encodeRow(rawCells));
    }

    classes.push({
      id: cid,
      label: label,
      teacher: teacher,
      students: students
    });
    cells[cid] = bitsArr;
  }

  if (rosterMismatch) {
    warnings.push('명단 불일치 — 동기화 필요');
  }

  var guestsData = readGuestsData_(ss);
  var notes = readNotes_(ss);
  var anchorDate = findAnchorDate(dates, todayKstYmd_());
  var totals = computeTotals(classes, cells, dates, guestsData.countByDate, anchorDate);
  var schema = computeHeaderFingerprint(specs);

  // Cross-check with 출결 통계 sheet
  var statWarnings = crossCheckStatsSheet_(ss, totals, dates);
  for (var w = 0; w < statWarnings.length; w++) warnings.push(statWarnings[w]);

  var payload = {
    dates: dates,
    classes: classes,
    cells: cells,
    totals: totals,
    notes: notes,
    guests: guestsData.guests,
    guestAttendance: guestsData.attendanceByDate,
    schema: schema,
    classSchemas: classSchemas,
    warnings: warnings
  };

  try {
    var serialized = JSON.stringify(payload);
    if (serialized.length < 95000) {
      cache.put(cacheKey, serialized, 300);
    }
  } catch (e) {
    // ignore cache overflow
  }

  return payload;
}

function appendHistory_(ss, records) {
  if (!records || !records.length) return;
  var sheet = ss.getSheetByName(TAB_HISTORY);
  if (!sheet) return;
  var startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, records.length, 9).setValues(records);
}

function setCellsImpl_(ss, userCtx, payload) {
  var classId = String(payload && payload.classId || '').trim();
  var changes = Array.isArray(payload && payload.changes) ? payload.changes : [];
  if (!classId || !changes.length) {
    return { ok: false, code: 'INVALID', data: null, warnings: ['변경할 셀 정보가 없습니다.'] };
  }
  if (!canWriteClass(userCtx.role, userCtx.assignedClasses, classId)) {
    return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['이 반을 수정할 권한이 없습니다.'] };
  }

  var writeRes = withLock_(function () {
    var config = readConfig_(ss);
    if (config.mode === '시트전용') {
      return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['현재 시트 전용(읽기 전용) 모드입니다.'] };
    }

    var sheet = ss.getSheetByName(classId);
    if (!sheet) {
      return { ok: false, code: 'INVALID', data: null, warnings: ['반 시트를 찾을 수 없습니다: ' + classId] };
    }

    // Single read of header + 20 student slots across target class tab ONLY (shortens lock hold time)
    var readCols = Math.max(sheet.getLastColumn(), 59);
    var rawGrid = sheet.getRange(1, 1, MAX_SLOTS_PER_CLASS + 1, readCols).getValues();
    var spec = parseClassHeaderRow_(classId, rawGrid[0]);
    if (spec.idCol < 1 || !spec.dates.length) {
      return { ok: false, code: 'SCHEMA', data: null, warnings: ['반 시트 헤더(날짜/ID)가 손상되었습니다.'] };
    }

    // Per-class schema check (fast, avoids reading all 7 tabs inside the lock)
    var targetClassSchema = computeHeaderFingerprint([spec]);
    if (payload.classSchema && payload.classSchema !== targetClassSchema) {
      return { ok: false, code: 'SCHEMA', data: { classSchema: targetClassSchema }, warnings: ['시트 구조가 변경되었습니다. 새로고침 후 다시 시도하세요.'] };
    }

    // Map immutable student ID -> sheet row (2..21)
    var idToRow = {};
    for (var r = 1; r <= MAX_SLOTS_PER_CLASS; r++) {
      var sid = String(rawGrid[r][spec.idCol - 1] || '').trim();
      if (sid) idToRow[sid] = r + 1;
    }

    var todayStr = todayKstYmd_();
    var nowIso = nowKstIso_();

    var applied = [];
    var conflicts = [];
    var historyRows = [];
    var pendingWrites = [];

    for (var i = 0; i < changes.length; i++) {
      var ch = changes[i];
      var studentId = String(ch.student || '').trim();
      var dateStr = formatYmd(ch.date);
      var desired = normalizeCellValue(ch.value); // 1 or null
      var expected = ch.expected !== undefined ? ch.expected : undefined;

      var targetRow = idToRow[studentId];
      var colIdx = dateToColumn(spec.dates, dateStr, 5);
      if (!targetRow || colIdx < 5) {
        conflicts.push({ student: studentId, date: dateStr, reason: 'INVALID', actual: null });
        continue;
      }

      var rawActual = rawGrid[targetRow - 1][colIdx - 1];
      var isLocked = isLockedWeek(todayStr, dateStr, config.lockWeeks, spec.dates, config.pastEditOpenUntil, nowIso);
      var isPastEdit = false;
      if (isLocked) {
        conflicts.push({
          student: studentId,
          date: dateStr,
          reason: 'LOCKED_WEEK',
          actual: normalizeCellValue(rawActual)
        });
        continue;
      } else {
        var normallyLocked = isLockedWeek(todayStr, dateStr, config.lockWeeks, spec.dates, '', nowIso);
        if (normallyLocked) isPastEdit = true;
      }

      var decision = resolveCellChange(rawActual, expected, desired);
      if (decision.action === 'conflict') {
        conflicts.push({ student: studentId, date: dateStr, reason: 'CONFLICT', actual: decision.actual });
        continue;
      }
      if (decision.action === 'noop') {
        applied.push({ student: studentId, date: dateStr, value: decision.value, noop: true });
        continue;
      }

      // Partial cell write matching Google Sheets BOOLEAN checkboxes (true / false)
      var cellVal = desired === 1 ? true : false;
      pendingWrites.push({ row: targetRow, col: colIdx, val: cellVal });
      rawGrid[targetRow - 1][colIdx - 1] = cellVal;
      applied.push({ student: studentId, date: dateStr, value: desired });
      historyRows.push([
        nowIso,
        userCtx.email,
        isPastEdit ? 'PAST_EDIT' : 'SET_CELL',
        classId,
        studentId,
        dateStr,
        decision.actual === 1 ? 'TRUE' : '',
        desired === 1 ? 'TRUE' : '',
        ''
      ]);
    }

    var newRev = config.rev;
    if (pendingWrites.length > 0) {
      for (var wi = 0; wi < pendingWrites.length; wi++) {
        sheet.getRange(pendingWrites[wi].row, pendingWrites[wi].col).setValue(pendingWrites[wi].val);
      }
      newRev = config.rev + 1;
      writeConfigKey_(ss, 'rev', newRev);
      appendHistory_(ss, historyRows);
      SpreadsheetApp.flush();
      evictGridCache_(config.year, config.rev);
    }

    return {
      ok: true,
      applied: applied,
      conflicts: conflicts,
      dirty: pendingWrites.length > 0,
      newRev: newRev
    };
  });

  if (!writeRes.ok) return writeRes;

  // Read full grid & totals OUTSIDE the lock so concurrent teachers do not queue behind full-sheet reads
  var postConfig = readConfig_(ss);
  var fresh = loadGridAndTotals_(ss, postConfig, false);
  var code = writeRes.conflicts.length && !writeRes.applied.length
    ? (writeRes.conflicts[0].reason || 'CONFLICT')
    : writeRes.conflicts.length ? 'PARTIAL_CONFLICT' : 'OK';

  return {
    ok: true,
    code: code,
    data: {
      applied: writeRes.applied,
      conflicts: writeRes.conflicts,
      cells: fresh.cells,
      totals: fresh.totals,
      rev: postConfig.rev,
      schema: fresh.schema,
      classSchemas: fresh.classSchemas
    },
    warnings: fresh.warnings
  };
}

function setNoteImpl_(ss, userCtx, payload) {
  var classId = String(payload && payload.classId || '').trim();
  var studentId = String(payload && payload.student || '').trim();
  var studentName = String(payload && payload.studentName || '').trim();
  var dateStr = formatYmd(payload && payload.date);
  var note = String(payload && payload.note || '').trim();

  if (!studentId || !dateStr) {
    return { ok: false, code: 'INVALID', data: null, warnings: ['학생과 날짜 정보가 필요합니다.'] };
  }
  if (!canWriteClass(userCtx.role, userCtx.assignedClasses, classId)) {
    return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['메모를 저장할 권한이 없습니다.'] };
  }

  var writeRes = withLock_(function () {
    var sheet = ss.getSheetByName(TAB_NOTES);
    if (!sheet) return { ok: false, code: 'SCHEMA', data: null, warnings: ['결석 사유 탭이 없습니다.'] };
    var nowIso = nowKstIso_();
    var lastRow = sheet.getLastRow();
    var updated = false;
    var prevNote = '';

    if (lastRow >= 2) {
      var rows = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
      for (var i = 0; i < rows.length; i++) {
        if (formatYmd(rows[i][0]) === dateStr && String(rows[i][2] || '').trim() === studentId) {
          prevNote = String(rows[i][4] || '');
          sheet.getRange(i + 2, 1, 1, 7).setValues([[dateStr, classId, studentId, studentName || rows[i][3], note, userCtx.email, nowIso]]);
          updated = true;
          break;
        }
      }
    }
    if (!updated) {
      sheet.appendRow([dateStr, classId, studentId, studentName, note, userCtx.email, nowIso]);
    }

    var config = readConfig_(ss);
    var newRev = config.rev + 1;
    writeConfigKey_(ss, 'rev', newRev);
    appendHistory_(ss, [[nowIso, userCtx.email, 'SET_NOTE', classId, studentId, dateStr, prevNote, note, '']]);
    SpreadsheetApp.flush();
    evictGridCache_(config.year, config.rev);
    return { ok: true, nowIso: nowIso, newRev: newRev };
  });

  if (!writeRes.ok) return writeRes;

  var postConfig = readConfig_(ss);
  var fresh = loadGridAndTotals_(ss, postConfig, false);
  return {
    ok: true,
    code: 'OK',
    data: {
      key: studentId + '|' + dateStr,
      note: {
        date: dateStr,
        classId: classId,
        studentId: studentId,
        name: studentName,
        note: note,
        author: userCtx.email,
        updatedAt: writeRes.nowIso
      },
      cells: fresh.cells,
      totals: fresh.totals,
      rev: postConfig.rev
    },
    warnings: fresh.warnings
  };
}

function addGuestImpl_(ss, userCtx, payload) {
  if (userCtx.role !== 'admin' && userCtx.role !== 'teacher_all' && userCtx.role !== 'teacher') {
    return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['새친구 등록 권한이 없습니다.'] };
  }
  var name = String(payload && payload.name || '').trim();
  var gender = String(payload && payload.gender || '').trim();
  var grade = String(payload && payload.grade || '1학년').trim();
  var inviter = String(payload && payload.inviter || '').trim();
  var visitDate = formatYmd(payload && payload.date) || todayKstYmd_();
  var memo = String(payload && payload.memo || '').trim();
  if (!name) return { ok: false, code: 'INVALID', data: null, warnings: ['새친구 이름을 입력해 주세요.'] };

  var writeRes = withLock_(function () {
    var gSheet = ss.getSheetByName(TAB_GUESTS);
    var aSheet = ss.getSheetByName(TAB_GUEST_ATT);
    if (!gSheet || !aSheet) return { ok: false, code: 'SCHEMA', data: null, warnings: ['새친구 탭이 없습니다.'] };

    var maxNum = 0;
    if (gSheet.getLastRow() >= 2) {
      var ids = gSheet.getRange(2, 1, gSheet.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        var m = String(ids[i][0] || '').match(/^G(\d+)$/);
        if (m) maxNum = Math.max(maxNum, Number(m[1]));
      }
    }
    var newId = 'G' + ('0000' + (maxNum + 1)).slice(-4);
    var nowIso = nowKstIso_();

    gSheet.appendRow([newId, name, gender, grade, inviter, visitDate, '방문중', memo]);
    aSheet.appendRow([visitDate, newId, name, userCtx.email, nowIso]);

    var config = readConfig_(ss);
    var newRev = config.rev + 1;
    writeConfigKey_(ss, 'rev', newRev);
    appendHistory_(ss, [[nowIso, userCtx.email, 'ADD_GUEST', grade, newId, visitDate, '', name, inviter]]);
    SpreadsheetApp.flush();
    evictGridCache_(config.year, config.rev);
    return { ok: true, guestId: newId, newRev: newRev };
  });

  if (!writeRes.ok) return writeRes;

  var postConfig = readConfig_(ss);
  var fresh = loadGridAndTotals_(ss, postConfig, false);
  return {
    ok: true,
    code: 'OK',
    data: {
      guestId: writeRes.guestId,
      guests: fresh.guests,
      guestAttendance: fresh.guestAttendance,
      cells: fresh.cells,
      totals: fresh.totals,
      rev: postConfig.rev
    },
    warnings: fresh.warnings
  };
}

function toggleGuestAttendanceImpl_(ss, userCtx, payload) {
  if (userCtx.role !== 'admin' && userCtx.role !== 'teacher_all' && userCtx.role !== 'teacher') {
    return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['새친구 출석 기록 권한이 없습니다.'] };
  }
  var guestId = String(payload && payload.guestId || '').trim();
  var guestName = String(payload && payload.name || '').trim();
  var dateStr = formatYmd(payload && payload.date);
  if (!guestId || !dateStr) {
    return { ok: false, code: 'INVALID', data: null, warnings: ['새친구 ID와 날짜가 필요합니다.'] };
  }

  var writeRes = withLock_(function () {
    var aSheet = ss.getSheetByName(TAB_GUEST_ATT);
    if (!aSheet) return { ok: false, code: 'SCHEMA', data: null, warnings: ['새친구 출석 탭이 없습니다.'] };
    var nowIso = nowKstIso_();
    var removed = false;

    if (aSheet.getLastRow() >= 2) {
      var rows = aSheet.getRange(2, 1, aSheet.getLastRow() - 1, 5).getValues();
      for (var i = rows.length - 1; i >= 0; i--) {
        if (formatYmd(rows[i][0]) === dateStr && String(rows[i][1] || '').trim() === guestId) {
          aSheet.deleteRow(i + 2);
          removed = true;
          break;
        }
      }
    }
    if (!removed) {
      aSheet.appendRow([dateStr, guestId, guestName, userCtx.email, nowIso]);
    }

    var config = readConfig_(ss);
    var newRev = config.rev + 1;
    writeConfigKey_(ss, 'rev', newRev);
    appendHistory_(ss, [[nowIso, userCtx.email, 'GUEST_ATT', '새친구', guestId, dateStr, removed ? 'TRUE' : '', removed ? '' : 'TRUE', guestName]]);
    SpreadsheetApp.flush();
    evictGridCache_(config.year, config.rev);
    return { ok: true, removed: removed, newRev: newRev };
  });

  if (!writeRes.ok) return writeRes;

  var postConfig = readConfig_(ss);
  var fresh = loadGridAndTotals_(ss, postConfig, false);
  return {
    ok: true,
    code: 'OK',
    data: {
      present: !writeRes.removed,
      guestAttendance: fresh.guestAttendance,
      cells: fresh.cells,
      totals: fresh.totals,
      rev: postConfig.rev
    },
    warnings: fresh.warnings
  };
}

function setConfigImpl_(ss, userCtx, payload) {
  if (userCtx.role !== 'admin') {
    return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['관리자만 설정을 변경할 수 있습니다.'] };
  }
  var key = String(payload && payload.key || '').trim();
  var val = payload ? payload.value : '';

  return withLock_(function () {
    var nowIso = nowKstIso_();
    if (key === 'pastEditOpen') {
      // Open past edit for 10 minutes or re-lock immediately
      var open = Boolean(val);
      var expiry = open
        ? Utilities.formatDate(new Date(Date.now() + 10 * 60000), 'Asia/Seoul', "yyyy-MM-dd'T'HH:mm:ssXXX")
        : '';
      writeConfigKey_(ss, '과거수정열림만료', expiry);
      appendHistory_(ss, [[nowIso, userCtx.email, 'CONFIG', '설정', '', '', '', open ? 'OPEN_10M' : 'LOCKED', '과거수정허용']]);
    } else if (key === 'lockWeeks') {
      var n = Math.max(0, Math.min(53, Number(val) || 2));
      writeConfigKey_(ss, '과거수정허용주', n);
      appendHistory_(ss, [[nowIso, userCtx.email, 'CONFIG', '설정', '', '', '', String(n), '과거수정허용주']]);
    } else if (key === 'mode') {
      var modeStr = val === '시트전용' ? '시트전용' : '정상';
      writeConfigKey_(ss, '모드', modeStr);
      appendHistory_(ss, [[nowIso, userCtx.email, 'CONFIG', '설정', '', '', '', modeStr, '운영모드']]);
    } else {
      return { ok: false, code: 'INVALID', data: null, warnings: ['지원하지 않는 설정 키입니다: ' + key] };
    }
    var cfg = readConfig_(ss);
    var newRev = cfg.rev + 1;
    writeConfigKey_(ss, 'rev', newRev);
    SpreadsheetApp.flush();
    evictGridCache_(cfg.year, cfg.rev);
    return { ok: true, code: 'OK', data: { config: readConfig_(ss) }, warnings: [] };
  });
}
