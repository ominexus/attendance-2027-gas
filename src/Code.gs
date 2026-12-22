/**
 * WebApp entry point and public api_* RPC functions (Code.gs).
 * Every api_* returns unified envelope: { ok, code, data, warnings }.
 */

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function safeApi_(fn) {
  try {
    return fn();
  } catch (err) {
    var msg = err && err.message ? String(err.message).slice(0, 180) : 'UNKNOWN_ERROR';
    return {
      ok: false,
      code: 'ERROR',
      data: { errorDetail: msg },
      warnings: ['서버 처리 중 오류가 발생했습니다. (' + msg + ')']
    };
  }
}

function buildBootstrap_(params) {
  var ss = null;
  var ssError = '';
  try {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  } catch (e) {
    ssError = e && e.message ? String(e.message).slice(0, 180) : 'SPREADSHEET_ACCESS_ERROR';
  }
  var authInfo = getAuthInfo_();
  var userCtx = getUserContext_(ss, false);
  if (ssError && !userCtx.diag) {
    userCtx.diag = ssError;
  }
  var config = ss ? readConfig_(ss) : { year: 2027, phase: 1 };
  var isTest = PropertiesService.getScriptProperties().getProperty('TEST_MODE') === 'true';

  if (userCtx.role === 'none') {
    return {
      ok: true,
      code: 'FORBIDDEN',
      data: {
        user: userCtx,
        auth: authInfo,
        config: { year: config.year, dates: [], anchorDate: '', phase: config.phase, testMode: isTest },
        requestedWeek: params && params.w ? formatYmd(params.w) : ''
      },
      warnings: ['출석부 접근 권한이 없습니다. 서기에게 시트 공유 및 ACL 등록을 요청해 주세요.']
    };
  }

  var grid = loadGridAndTotals_(ss, config, false);
  var todayStr = todayKstYmd_();
  var anchorDate = findAnchorDate(grid.dates, todayStr);

  return {
    ok: true,
    code: 'OK',
    data: {
      user: userCtx,
      auth: authInfo,
      config: {
        year: config.year,
        dates: grid.dates,
        today: todayStr,
        anchorDate: anchorDate,
        lockWeeks: config.lockWeeks,
        pastEditOpenUntil: config.pastEditOpenUntil,
        migrationMode: config.migrationMode,
        phase: config.phase,
        mode: config.mode,
        testMode: isTest
      },
      requestedWeek: params && params.w ? formatYmd(params.w) : '',
      classes: grid.classes,
      cells: grid.cells,
      totals: grid.totals,
      notes: grid.notes,
      guests: grid.guests,
      guestAttendance: grid.guestAttendance,
      rev: config.rev,
      schema: grid.schema,
      classSchemas: grid.classSchemas || {}
    },
    warnings: grid.warnings
  };
}

function doGet(e) {
  var bootstrap = safeApi_(function () {
    return buildBootstrap_(e && e.parameter ? e.parameter : {});
  });
  var tpl = HtmlService.createTemplateFromFile('ui/index');
  tpl.bootstrapJson = sanitizeJsonForHtml(bootstrap);
  return tpl
    .evaluate()
    .setTitle('고등부 출석부 2027')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function api_bootstrap(params) {
  return safeApi_(function () {
    return buildBootstrap_(params || {});
  });
}

function api_snapshot(payload) {
  return safeApi_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var userCtx = getUserContext_(ss, false);
    if (userCtx.role === 'none') {
      return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['접근 권한이 없습니다.'] };
    }
    var config = readConfig_(ss);
    var clientRev = payload && typeof payload.rev === 'number' ? payload.rev : -1;
    if (clientRev === config.rev) {
      return {
        ok: true,
        code: 'NO_CHANGE',
        data: { rev: config.rev, unchanged: true, pastEditOpenUntil: config.pastEditOpenUntil, mode: config.mode },
        warnings: []
      };
    }
    var grid = loadGridAndTotals_(ss, config, false);
    return {
      ok: true,
      code: 'OK',
      data: {
        rev: config.rev,
        unchanged: false,
        classes: grid.classes,
        cells: grid.cells,
        totals: grid.totals,
        notes: grid.notes,
        guests: grid.guests,
        guestAttendance: grid.guestAttendance,
        pastEditOpenUntil: config.pastEditOpenUntil,
        mode: config.mode,
        schema: grid.schema,
        classSchemas: grid.classSchemas || {}
      },
      warnings: grid.warnings
    };
  });
}

function api_setCells(payload) {
  return safeApi_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var userCtx = getUserContext_(ss, true);
    return setCellsImpl_(ss, userCtx, payload);
  });
}

function api_setNote(payload) {
  return safeApi_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var userCtx = getUserContext_(ss, true);
    return setNoteImpl_(ss, userCtx, payload);
  });
}

function api_addGuest(payload) {
  return safeApi_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var userCtx = getUserContext_(ss, true);
    return addGuestImpl_(ss, userCtx, payload);
  });
}

function api_toggleGuestAttendance(payload) {
  return safeApi_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var userCtx = getUserContext_(ss, true);
    return toggleGuestAttendanceImpl_(ss, userCtx, payload);
  });
}

function api_setConfig(payload) {
  return safeApi_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var userCtx = getUserContext_(ss, true);
    return setConfigImpl_(ss, userCtx, payload);
  });
}

function api_syncRoster() {
  return safeApi_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var userCtx = getUserContext_(ss, true);
    if (userCtx.role !== 'admin') {
      return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['관리자만 명단 동기화를 실행할 수 있습니다.'] };
    }
    return withLock_(function () {
      return syncRosterFromMaster_(ss, userCtx.email);
    });
  });
}

function api_previewWeekly(payload) {
  return safeApi_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var userCtx = getUserContext_(ss, false);
    return previewWeeklyImpl_(ss, userCtx, payload);
  });
}

function api_applyWeekly(payload) {
  return safeApi_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var userCtx = getUserContext_(ss, true);
    return applyWeeklyImpl_(ss, userCtx, payload);
  });
}
