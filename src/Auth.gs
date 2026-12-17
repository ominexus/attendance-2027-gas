/**
 * Authentication, ACL parsing, and role resolution (Auth.gs).
 * Uses CacheService.getUserCache() strictly per-user for role caching (R6).
 */

function readAcl_(ss) {
  var sheet = ss.getSheetByName('교사 명단');
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  // Locate header row dynamically (look for 이메일 or 성명)
  var headerIdx = -1;
  var colMap = {};
  for (var r = 0; r < Math.min(values.length, 6); r++) {
    var row = values[r];
    var foundEmail = false;
    var foundName = false;
    for (var c = 0; c < row.length; c++) {
      var h = String(row[c] || '').trim();
      if (h === '이메일') foundEmail = true;
      if (h === '성명' || h === '이름') foundName = true;
    }
    if (foundEmail || foundName) {
      headerIdx = r;
      for (var c2 = 0; c2 < row.length; c2++) {
        var key = String(row[c2] || '').trim();
        if (key) colMap[key] = c2;
      }
      break;
    }
  }
  if (headerIdx < 0) return [];

  var emailCol = colMap['이메일'];
  var roleCol = colMap['권한'];
  var nameCol = colMap['성명'] !== undefined ? colMap['성명'] : colMap['이름'];
  var titleCol = colMap['직분'];
  var classCol = colMap['담당반'];
  if (emailCol === undefined) return [];

  var acl = [];
  for (var i = headerIdx + 1; i < values.length; i++) {
    var line = values[i];
    var email = String(line[emailCol] || '').trim().toLowerCase();
    if (!email) continue;
    acl.push({
      title: titleCol !== undefined ? String(line[titleCol] || '').trim() : '',
      name: nameCol !== undefined ? String(line[nameCol] || '').trim() : '',
      email: email,
      role: roleCol !== undefined ? String(line[roleCol] || '').trim().toLowerCase() : 'viewer',
      assignedClasses: parseAssignedClasses(classCol !== undefined ? line[classCol] : '')
    });
  }
  return acl;
}

function getAuthInfo_() {
  try {
    var info = ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL);
    var status = info.getAuthorizationStatus();
    var needsAuth = status === ScriptApp.AuthorizationStatus.REQUIRED;
    return {
      needsAuth: needsAuth,
      authUrl: needsAuth ? info.getAuthorizationUrl() : ''
    };
  } catch (err) {
    return { needsAuth: false, authUrl: '' };
  }
}

function getUserContext_(ss, bypassCache) {
  var email = '';
  try {
    email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  } catch (e) {
    email = '';
  }

  var cache = CacheService.getUserCache();
  var cacheKey = 'role:' + (email || 'anon');
  if (!bypassCache && email) {
    var cached = cache.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch (e) {
        // fall through
      }
    }
  }

  var owner = '';
  var editors = [];
  var viewers = [];
  try {
    var ownerUser = ss.getOwner();
    owner = ownerUser ? ownerUser.getEmail() : '';
    editors = ss.getEditors().map(function (u) { return u.getEmail(); });
    viewers = ss.getViewers().map(function (u) { return u.getEmail(); });
  } catch (e) {
    // If user has no sheet permission at all, SpreadsheetApp methods may throw
    return {
      email: email,
      name: '',
      title: '',
      role: 'none',
      assignedClasses: [],
      unregisteredEditor: false
    };
  }

  var acl = readAcl_(ss);
  var detail = resolveRoleDetail(email, acl, editors, viewers, owner);
  var ctx = {
    email: email,
    name: detail.hit ? detail.hit.name : '',
    title: detail.hit ? detail.hit.title : '',
    role: detail.role,
    assignedClasses: detail.hit ? detail.hit.assignedClasses : [],
    unregisteredEditor: detail.unregisteredEditor
  };

  if (email) {
    try {
      cache.put(cacheKey, JSON.stringify(ctx), 30);
    } catch (e) {
      // ignore cache errors
    }
  }
  return ctx;
}
