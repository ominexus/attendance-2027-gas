/**
 * Spreadsheet custom menu, roster synchronization, and diagnostics (Migrate.gs).
 * Enforces 5.2.1 rules: never deletes historical student rows during the school year.
 */

function onOpen() {
  var ui = SpreadsheetApp.getUi();
  var menu = ui.createMenu('출석부')
    .addItem('명단·교사 동기화 (명단 → 반별 탭)', 'menu_syncRoster')
    .addItem('헤더 지문·정합성 점검', 'menu_checkIntegrity')
    .addItem('주별 출석부 이관 안내', 'menu_weeklyInfo');

  var testMode = PropertiesService.getScriptProperties().getProperty('TEST_MODE');
  if (testMode === 'true') {
    menu.addSeparator()
      .addItem('[테스트] 샘플 출석 채우기', 'menu_fillTestData')
      .addItem('[테스트] 출석 데이터 비우기', 'menu_clearTestData');
  }
  menu.addToUi();
}

/**
 * Simple onEdit trigger: when a user manually checks attendance or edits roster/teachers
 * directly inside Google Sheets, bump 설정!rev and evict the old ScriptCache entry so
 * WebApp reloads immediately and open tabs auto-sync within 30s polling.
 */
function onEdit(e) {
  var lock = null;
  var hasLock = false;
  try {
    if (!e || !e.range) return;
    var sheet = e.range.getSheet();
    var sheetName = sheet ? sheet.getName() : '';
    var editedRow = e.range.getRow();
    // Fast pre-check before touching LockService (zero lock overhead on derived/log tabs)
    if (!shouldBumpRevOnSheetEdit(sheetName, editedRow, -1)) return;

    var ss = e.source || SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return;

    // Short lock wait: if an app write already holds the lock, it bumps rev & evicts cache itself
    lock = LockService.getScriptLock();
    hasLock = lock.tryLock(2000);
    if (!hasLock) return;

    var cfgSheet = ss.getSheetByName(TAB_CONFIG);
    if (!cfgSheet || cfgSheet.getLastRow() < 2) return;
    var cfgRows = cfgSheet.getRange(2, 1, Math.min(cfgSheet.getLastRow() - 1, 20), 2).getValues();
    var revRow = -1;
    var curRev = 0;
    var year = 2027;
    for (var i = 0; i < cfgRows.length; i++) {
      var k = String(cfgRows[i][0] || '').trim();
      if (k === 'rev') {
        revRow = i + 2;
        curRev = Number(cfgRows[i][1]) || 0;
      } else if (k === '연도') {
        year = Number(cfgRows[i][1]) || 2027;
      }
    }

    if (!shouldBumpRevOnSheetEdit(sheetName, editedRow, revRow)) return;

    var nextRev = curRev + 1;
    if (revRow > 0) {
      cfgSheet.getRange(revRow, 2).setValue(nextRev);
    } else {
      cfgSheet.appendRow(['rev', nextRev, '']);
    }
    evictGridCache_(year, curRev);
  } catch (err) {
    // Simple trigger must never interrupt manual sheet editing
  } finally {
    if (hasLock && lock) {
      try { lock.releaseLock(); } catch (relErr) {}
    }
  }
}

function syncRosterFromMaster_(ss, actorEmail) {
  var rosterSheet = ss.getSheetByName(TAB_ROSTER);
  if (!rosterSheet) return { ok: false, code: 'SCHEMA', warnings: ['학생 명단 탭이 없습니다.'] };

  var lastRow = rosterSheet.getLastRow();
  var rows = lastRow >= 2 ? rosterSheet.getRange(2, 1, lastRow - 1, 14).getValues() : [];

  // Auto-assign immutable S#### IDs for newly entered students missing an ID
  var maxIdNum = 0;
  var i;
  for (i = 0; i < rows.length; i++) {
    var m = String(rows[i][0] || '').trim().match(/^S(\d+)$/);
    if (m) maxIdNum = Math.max(maxIdNum, Number(m[1]));
  }
  var idAssigned = 0;
  for (i = 0; i < rows.length; i++) {
    var curId = String(rows[i][0] || '').trim();
    var curName = String(rows[i][3] || '').trim();
    if (!curId && curName) {
      maxIdNum++;
      curId = 'S' + ('0000' + maxIdNum).slice(-4);
      rows[i][0] = curId;
      rosterSheet.getRange(i + 2, 1).setValue(curId);
      if (rows[i][11] === '' || rows[i][11] === null) {
        rows[i][11] = true;
        rosterSheet.getRange(i + 2, 12).setValue(true);
      }
      if (!rows[i][12]) {
        var today = todayKstYmd_();
        rows[i][12] = today;
        rosterSheet.getRange(i + 2, 13).setValue(today);
      }
      idAssigned++;
    }
  }

  // Group roster entries by target classId
  var byClass = {};
  var rosterById = {};
  for (i = 0; i < rows.length; i++) {
    var sid = String(rows[i][0] || '').trim();
    var name = String(rows[i][3] || '').trim();
    if (!sid || !name) continue;
    var gNum = String(rows[i][1] || '').replace(/[^0-9]/g, '');
    var cNum = String(rows[i][2] || '').replace(/[^0-9]/g, '');
    if (!gNum || !cNum) continue;
    var cid = gNum + '-' + cNum;
    var active = rows[i][11] !== false && String(rows[i][11]).toUpperCase() !== 'FALSE';
    var entry = {
      id: sid,
      classId: cid,
      name: name,
      gender: String(rows[i][4] || '').trim(),
      active: active
    };
    rosterById[sid] = entry;
    if (!byClass[cid]) byClass[cid] = [];
    byClass[cid].push(entry);
  }

  // Build homeroom teacher map from 교사 명단 (works even before Phase 2 emails are added)
  var teacherMap = buildClassTeacherMap(readTeacherRoster_(ss));
  var teachersSynced = 0;

  var classEntries = discoverClassTabs_(ss);
  var summary = [];

  for (var ci = 0; ci < classEntries.length; ci++) {
    var cid = classEntries[ci].id;
    var sheet = classEntries[ci].sheet;
    var spec = inspectClassHeader_(sheet);
    if (spec.idCol < 1) {
      return { ok: false, code: 'SCHEMA', warnings: [cid + ' 탭에 ID 열이 없습니다.'] };
    }

    var nameGender = sheet.getRange(2, 3, MAX_SLOTS_PER_CLASS, 2).getValues();
    var idColVals = sheet.getRange(2, spec.idCol, MAX_SLOTS_PER_CLASS, 1).getValues();
    var existingById = {};
    var emptySlots = [];

    for (var s = 0; s < MAX_SLOTS_PER_CLASS; s++) {
      var existId = String(idColVals[s][0] || '').trim();
      var existName = String(nameGender[s][0] || '').trim();
      if (existId) {
        existingById[existId] = s;
        var master = rosterById[existId];
        if (!master) {
          // Never delete row; keep historical attendance intact
          if (existName && !/\(전출\)$/.test(existName)) {
            nameGender[s][0] = existName + '(전출)';
          }
        } else if (!master.active) {
          nameGender[s][0] = master.name + '(전출)';
          nameGender[s][1] = master.gender;
        } else if (master.classId !== cid) {
          nameGender[s][0] = master.name + '(이동)';
          nameGender[s][1] = master.gender;
        } else {
          nameGender[s][0] = master.name;
          nameGender[s][1] = master.gender;
        }
      } else if (!existName) {
        emptySlots.push(s);
      }
    }

    // Add newly assigned students for this class into empty slots
    var targetList = byClass[cid] || [];
    var added = 0;
    for (var ti = 0; ti < targetList.length; ti++) {
      var st = targetList[ti];
      if (!st.active) continue;
      if (existingById[st.id] !== undefined) continue;
      if (!emptySlots.length) {
        return {
          ok: false,
          code: 'SCHEMA',
          warnings: [cid + ' 반이 ' + MAX_SLOTS_PER_CLASS + '슬롯을 초과했습니다. 슬롯 수를 늘린 뒤 다시 동기화하세요.']
        };
      }
      var slotIdx = emptySlots.shift();
      nameGender[slotIdx][0] = st.name;
      nameGender[slotIdx][1] = st.gender;
      idColVals[slotIdx][0] = st.id;
      added++;
    }

    sheet.getRange(2, 3, MAX_SLOTS_PER_CLASS, 2).setValues(nameGender);
    sheet.getRange(2, spec.idCol, MAX_SLOTS_PER_CLASS, 1).setValues(idColVals);

    var teacherNote = '';
    if (teacherMap[cid]) {
      var curTeacher = String(sheet.getRange(2, 2).getValue() || '').trim();
      if (curTeacher !== teacherMap[cid]) {
        sheet.getRange(2, 2).setValue(teacherMap[cid]);
        teachersSynced++;
      }
      teacherNote = ' · 교사 ' + teacherMap[cid];
    }
    summary.push(cid + ': +' + added + teacherNote);
  }

  var cfg = readConfig_(ss);
  var nextRev = cfg.rev + 1;
  writeConfigKey_(ss, 'rev', nextRev);
  appendHistory_(ss, [[nowKstIso_(), actorEmail || 'menu', 'SYNC_ROSTER', '전체', '', '', '', 'ID+' + idAssigned + '/T' + teachersSynced, summary.join(', ')]]);
  SpreadsheetApp.flush();
  evictGridCache_(cfg.year, cfg.rev);

  return {
    ok: true,
    code: 'OK',
    data: { idAssigned: idAssigned, teachersSynced: teachersSynced, summary: summary, rev: nextRev },
    warnings: []
  };
}

function menu_syncRoster() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var email = '';
  try { email = Session.getActiveUser().getEmail(); } catch (e) {}
  var res = withLock_(function () {
    return syncRosterFromMaster_(ss, email);
  });
  var ui = SpreadsheetApp.getUi();
  if (res.ok) {
    ui.alert('명단·교사 동기화 완료\n신규 학생 ID 부여: ' + res.data.idAssigned + '건\n담당 교사 반영: ' + res.data.teachersSynced + '반\n' + res.data.summary.join('\n'));
  } else {
    ui.alert('명단 동기화 실패 (' + res.code + ')\n' + (res.warnings || []).join('\n'));
  }
}

function menu_checkIntegrity() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cfg = readConfig_(ss);
  var grid = loadGridAndTotals_(ss, cfg, true);
  var msg =
    '연도: ' + cfg.year +
    '\n날짜 열 수: ' + grid.dates.length + ' (' + grid.dates[0] + ' ~ ' + grid.dates[grid.dates.length - 1] + ')' +
    '\n반 수: ' + grid.classes.length +
    '\n활동 학생 수: ' + grid.totals.totalStudents +
    '\n헤더 지문: ' + grid.schema +
    '\n경고: ' + (grid.warnings.length ? grid.warnings.join(' / ') : '없음');
  SpreadsheetApp.getUi().alert(msg);
}

function menu_weeklyInfo() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cfg = readConfig_(ss);
  var grid = loadGridAndTotals_(ss, cfg, false);
  var anchor = findAnchorDate(grid.dates, todayKstYmd_());
  var res = previewWeeklyImpl_(ss, { role: 'admin' }, { date: anchor });
  SpreadsheetApp.getUi().alert(res.ok ? res.data.copyText : (res.warnings || []).join('\n'));
}

function menu_fillTestData() {
  if (PropertiesService.getScriptProperties().getProperty('TEST_MODE') !== 'true') return;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var entries = discoverClassTabs_(ss);
  for (var i = 0; i < entries.length; i++) {
    var sheet = entries[i].sheet;
    var names = sheet.getRange(2, 3, MAX_SLOTS_PER_CLASS, 1).getValues();
    var sample = [];
    for (var r = 0; r < MAX_SLOTS_PER_CLASS; r++) {
      var hasName = Boolean(String(names[r][0] || '').trim());
      sample.push([hasName && r % 2 === 0 ? true : '', hasName && r % 3 !== 0 ? true : '']);
    }
    sheet.getRange(2, 5, MAX_SLOTS_PER_CLASS, 2).setValues(sample);
  }
  SpreadsheetApp.flush();
  SpreadsheetApp.getUi().alert('테스트 샘플 출석(첫 2주)을 채웠습니다.');
}

function menu_clearTestData() {
  if (PropertiesService.getScriptProperties().getProperty('TEST_MODE') !== 'true') return;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var entries = discoverClassTabs_(ss);
  for (var i = 0; i < entries.length; i++) {
    var sheet = entries[i].sheet;
    var spec = inspectClassHeader_(sheet);
    if (spec.dates.length) {
      sheet.getRange(2, 5, MAX_SLOTS_PER_CLASS, spec.dates.length).clearContent();
    }
  }
  SpreadsheetApp.flush();
  SpreadsheetApp.getUi().alert('테스트 출석 셀을 모두 비웠습니다.');
}
