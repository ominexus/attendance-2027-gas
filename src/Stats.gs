/**
 * Statistics verification and weekly church report preview/export (Stats.gs).
 */

function crossCheckStatsSheet_(ss, totals, dates) {
  var warnings = [];
  var sheet = ss.getSheetByName(TAB_STATS);
  if (!sheet || !dates || !dates.length) return warnings;
  try {
    var colCount = dates.length;
    var scanRows = Math.min(Math.max(sheet.getLastRow(), 20), 40);
    var colB = sheet.getRange(1, 2, scanRows, 1).getValues();
    var sumRowNum = findStatsSumRowNumber(colB);
    if (sumRowNum < 1) return warnings;
    var sumRow = sheet.getRange(sumRowNum, 3, 1, colCount).getValues()[0];
    for (var i = 0; i < colCount; i++) {
      var sheetVal = Number(sumRow[i]) || 0;
      var appVal = Number(totals.byWeek[i]) || 0;
      if (sheetVal !== appVal) {
        warnings.push('출결 통계 시트 합계와 앱 계산이 다릅니다 (' + dates[i] + ': 시트 ' + sheetVal + ' vs 앱 ' + appVal + ')');
        break;
      }
    }
  } catch (e) {
    // Non-blocking warning
  }
  return warnings;
}

function previewWeeklyImpl_(ss, userCtx, payload) {
  if (userCtx.role === 'none') {
    return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['권한이 없습니다.'] };
  }
  var config = readConfig_(ss);
  var grid = loadGridAndTotals_(ss, config, false);
  var targetDate = formatYmd(payload && payload.date) || findAnchorDate(grid.dates, todayKstYmd_());
  var idx = grid.dates.indexOf(targetDate);
  if (idx < 0) {
    return { ok: false, code: 'INVALID', data: null, warnings: ['해당 날짜가 출석부에 없습니다: ' + targetDate] };
  }

  var g1 = grid.totals.byGrade.g1[idx] || 0;
  var g2 = grid.totals.byGrade.g2[idx] || 0;
  var g3 = grid.totals.byGrade.g3[idx] || 0;
  var regular = g1 + g2 + g3;
  var jeondo = grid.totals.jeondoByWeek[idx] || 0;
  var grandTotal = regular + jeondo;

  var copyText =
    '[' + targetDate + ' 고등부 출석]\n' +
    '1학년: ' + g1 + '명\n' +
    '2학년: ' + g2 + '명\n' +
    '3학년: ' + g3 + '명\n' +
    '재적 출석 합계: ' + regular + '명\n' +
    '전도(새친구): ' + jeondo + '명\n' +
    '총 출석: ' + grandTotal + '명';

  var targetAddress = null;
  if (config.weeklyLayout && config.weeklyLayout.deptRow && config.weeklyLayout.firstDate) {
    // Estimated address display for ① preview mode without requiring full spreadsheets scope
    targetAddress = {
      tab: config.weeklyTabName || (config.year + ' 출석부'),
      note: '① 안내+복사 모드(주별 출석부에 직접 붙여넣기)'
    };
  }

  return {
    ok: true,
    code: 'OK',
    data: {
      date: targetDate,
      mode: config.migrationMode || 'preview',
      values: {
        g1: g1,
        g2: g2,
        g3: g3,
        regular: regular,
        jeondo: jeondo,
        total: grandTotal
      },
      copyText: copyText,
      target: targetAddress
    },
    warnings: grid.warnings
  };
}

function applyWeeklyImpl_(ss, userCtx, payload) {
  if (userCtx.role !== 'admin') {
    return { ok: false, code: 'FORBIDDEN', data: null, warnings: ['서기(admin)만 주별 출석부 이관을 실행할 수 있습니다.'] };
  }
  var config = readConfig_(ss);
  if (config.migrationMode !== 'write') {
    return {
      ok: false,
      code: 'PREVIEW_ONLY',
      data: null,
      warnings: ['현재 ① 안내+복사 모드입니다. 위의 복사 버튼을 이용해 공용 주별 출석부에 붙여넣어 주세요.']
    };
  }
  if (!payload || !payload.confirmAddress) {
    return { ok: false, code: 'INVALID', data: null, warnings: ['대상 주소 확인 체크 후 다시 시도해 주세요.'] };
  }
  return {
    ok: false,
    code: 'SCOPE_SEPARATED',
    data: null,
    warnings: ['② 1버튼 쓰기는 전체 시트 스코프가 필요하므로 서기 전용 별도 스크립트(5.8)에서 실행하도록 분리되어 있습니다.']
  };
}
