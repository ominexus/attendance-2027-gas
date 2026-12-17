/**
 * Authentication, ACL parsing, and role resolution (Auth.gs).
 * Uses CacheService.getUserCache() strictly per-user for role caching (R6).
 */

function readTeacherRoster_(ss) {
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

  var roster = [];
  for (var i = headerIdx + 1; i < values.length; i++) {
    var line = values[i];
    var email = emailCol !== undefined ? String(line[emailCol] || '').trim().toLowerCase() : '';
    var name = nameCol !== undefined ? String(line[nameCol] || '').trim() : '';
    if (!email && !name) continue;
    var rawClass = classCol !== undefined ? String(line[classCol] || '').trim() : '';
    roster.push({
      title: titleCol !== undefined ? String(line[titleCol] || '').trim() : '',
      name: name,
      email: email,
      role: roleCol !== undefined ? String(line[roleCol] || '').trim().toLowerCase() : 'viewer',
      assignedClasses: rawClass ? parseAssignedClasses(rawClass) : []
    });
  }
  return roster;
}

function readAcl_(ss) {
  var roster = readTeacherRoster_(ss);
  var acl = [];
  for (var i = 0; i < roster.length; i++) {
    var entry = roster[i];
    if (!entry.email) continue;
    acl.push({
      title: entry.title,
      name: entry.name,
      email: entry.email,
      role: entry.role,
      assignedClasses: entry.assignedClasses.length ? entry.assignedClasses : ['ALL']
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

function resolveSessionEmail_() {
  var email = '';
  try {
    email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  } catch (e) {
    email = '';
  }
  if (!email) {
    try {
      email = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
    } catch (e2) {
      email = '';
    }
  }
  return email;
}

function getUserContext_(ss, bypassCache) {
  var email = resolveSessionEmail_();

  var cache = CacheService.getUserCache();
  var cacheKey = 'role:v2:' + (email || 'anon');
  if (!bypassCache && email) {
    var cached = cache.get(cacheKey);
    if (cached) {
      try {
        var parsed = JSON.parse(cached);
        if (parsed && parsed.role && parsed.role !== 'none') return parsed;
      } catch (e) {
        // fall through
      }
    }
  }

  if (!ss) {
    return {
      email: email,
      name: '',
      title: '',
      role: 'none',
      assignedClasses: [],
      unregisteredEditor: false,
      diag: 'NO_ACTIVE_SPREADSHEET'
    };
  }

  var canRead = false;
  var canEdit = false;
  var owner = '';
  var editors = [];
  var viewers = [];
  var diagParts = [];

  try {
    var sheets = ss.getSheets();
    if (sheets && sheets.length > 0) {
      canRead = true;
      try {
        canEdit = Boolean(sheets[0].getRange(1, 1).canEdit());
      } catch (eEdit) {
        diagParts.push('canEditErr');
      }
    }
  } catch (eRead) {
    return {
      email: email,
      name: '',
      title: '',
      role: 'none',
      assignedClasses: [],
      unregisteredEditor: false,
      diag: 'SHEET_READ_DENIED'
    };
  }

  try {
    var ownerUser = ss.getOwner();
    owner = ownerUser ? String(ownerUser.getEmail() || '').trim().toLowerCase() : '';
  } catch (eOwn) {
    diagParts.push('ownerErr');
  }
  try {
    editors = ss.getEditors().map(function (u) { return String(u.getEmail() || '').trim().toLowerCase(); }).filter(Boolean);
  } catch (eEds) {
    diagParts.push('editorsErr');
  }
  try {
    viewers = ss.getViewers().map(function (u) { return String(u.getEmail() || '').trim().toLowerCase(); }).filter(Boolean);
  } catch (eVws) {
    diagParts.push('viewersErr');
  }

  var acl = [];
  try {
    acl = readAcl_(ss);
  } catch (eAcl) {
    diagParts.push('aclErr');
  }

  var detail = resolveRoleDetail(email, acl, editors, viewers, owner, {
    canRead: canRead,
    canEdit: canEdit
  });
  var ctx = {
    email: email,
    name: detail.hit ? detail.hit.name : '',
    title: detail.hit ? detail.hit.title : '',
    role: detail.role,
    assignedClasses: detail.hit ? detail.hit.assignedClasses : [],
    unregisteredEditor: detail.unregisteredEditor,
    diag: detail.role === 'none'
      ? ('email=' + (email ? 'ok' : 'empty') + ',read=' + canRead + ',edit=' + canEdit + ',acl=' + acl.length + (diagParts.length ? ',' + diagParts.join('|') : ''))
      : ''
  };

  // Never cache role='none' so permission fixes take effect immediately on reload
  if (email && ctx.role !== 'none') {
    try {
      cache.put(cacheKey, JSON.stringify(ctx), 30);
    } catch (e) {
      // ignore cache errors
    }
  }
  return ctx;
}
