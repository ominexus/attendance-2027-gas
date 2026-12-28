/**
 * Retired GAS WebApp entry point (Code.gs, @10).
 * Redirects users to the standalone Cloud Run WebApp and blocks legacy api_* writes.
 * Sheet-bound helpers in Migrate.gs (onOpen menu, onEdit rev bump) remain active.
 */

var DEFAULT_CLOUD_RUN_URL_ = 'https://attendance-2027-671872647466.asia-northeast3.run.app';

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function getCloudRunUrl_() {
  var configured = '';
  try {
    configured = PropertiesService.getScriptProperties().getProperty('CLOUD_RUN_URL') || '';
  } catch (e) {
    configured = '';
  }
  var base = String(configured || DEFAULT_CLOUD_RUN_URL_).trim().replace(/\/+$/, '');
  return base || DEFAULT_CLOUD_RUN_URL_;
}

function buildRedirectUrl_(params) {
  var base = getCloudRunUrl_();
  var w = params && params.w ? String(params.w).trim() : '';
  if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) {
    var sep = base.indexOf('?') >= 0 ? '&' : '?';
    return base + sep + 'w=' + encodeURIComponent(w);
  }
  return base;
}

function escapeHtmlAttr_(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function retiredResponse_(params) {
  var url = buildRedirectUrl_(params);
  return {
    ok: false,
    code: 'MOVED_TO_CLOUD_RUN',
    data: { redirectUrl: url },
    warnings: ['기존 GAS 웹앱 운영이 중단되었습니다. 새 출석부(Cloud Run) 주소로 이동해 주세요.']
  };
}

function doGet(e) {
  var targetUrl = buildRedirectUrl_(e && e.parameter ? e.parameter : {});
  var safeHref = escapeHtmlAttr_(targetUrl);
  var safeJsonUrl = JSON.stringify(targetUrl).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

  var html =
    '<!DOCTYPE html>' +
    '<html lang="ko"><head><meta charset="utf-8">' +
    '<title>고등부 출석부 2027 — 이동 안내</title>' +
    '<style>' +
    ':root{--bg:#f7f9f8;--card:#fff;--text:#1d2b24;--sub:#53645b;--border:#dce2df;--accent:#1a6b47;--accent-soft:#e8f6ee;--warn-bg:#fff8e1;--warn-border:#e5c37a;--warn-fg:#784805;}' +
    '*{box-sizing:border-box;}' +
    'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard","Noto Sans KR",sans-serif;}' +
    '.card{width:100%;max-width:420px;background:var(--card);border:1px solid var(--border);border-radius:10px;padding:24px 20px;display:flex;flex-direction:column;gap:14px;}' +
    '.badge{align-self:flex-start;background:var(--accent-soft);color:var(--accent);font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;}' +
    'h1{margin:0;font-size:20px;line-height:1.3;}' +
    'p{margin:0;font-size:14px;color:var(--sub);line-height:1.6;}' +
    '.notice{background:var(--warn-bg);border:1px solid var(--warn-border);color:var(--warn-fg);border-radius:8px;padding:12px;font-size:13px;line-height:1.55;}' +
    '.url{word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px;color:var(--text);}' +
    '.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;border-radius:8px;border:1px solid var(--border);background:#fff;color:var(--text);font-size:14px;font-weight:700;text-decoration:none;cursor:pointer;font-family:inherit;}' +
    '.btn-primary{background:var(--accent);border-color:var(--accent);color:#fff;}' +
    '#copyMsg{font-size:12px;color:var(--accent);font-weight:600;text-align:center;min-height:18px;}' +
    '</style></head><body>' +
    '<main class="card">' +
    '<span class="badge">서비스 이전 안내</span>' +
    '<h1>새 출석부로 이동했습니다</h1>' +
    '<p>기존 Google Apps Script 웹앱은 운영이 중단되었습니다. 아래 새 출석부(Cloud Run) 주소로 접속해 주세요.</p>' +
    '<div class="notice"><strong>구글 시트 직접 체크는 계속 정상 동작합니다.</strong><br>시트 체크박스와 <code>onEdit</code> 자동 동기화·상단 <code>출석부</code> 메뉴는 그대로 유지됩니다.</div>' +
    '<div class="url">' + safeHref + '</div>' +
    '<a class="btn btn-primary" href="' + safeHref + '" target="_top" rel="noopener">새 출석부 열기</a>' +
    '<button type="button" class="btn" id="copyUrlBtn">새 주소 복사</button>' +
    '<div id="copyMsg" aria-live="polite"></div>' +
    '<p style="font-size:12px;">새 출석부를 연 뒤 북마크 또는 <em>홈 화면에 추가</em>를 업데이트해 주세요.</p>' +
    '</main>' +
    '<script>' +
    '(function(){var u=' + safeJsonUrl + ';var btn=document.getElementById("copyUrlBtn");var msg=document.getElementById("copyMsg");' +
    'btn.addEventListener("click",function(){if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(u).then(function(){msg.textContent="새 주소를 복사했습니다.";},fallback);}else{fallback();}' +
    'function fallback(){try{var ta=document.createElement("textarea");ta.value=u;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();document.execCommand("copy");document.body.removeChild(ta);msg.textContent="새 주소를 복사했습니다.";}catch(err){msg.textContent="주소를 직접 복사해 주세요.";}}});})();' +
    '</script></body></html>';

  return HtmlService.createHtmlOutput(html)
    .setTitle('고등부 출석부 2027 — 이동 안내')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function api_bootstrap(params) {
  return retiredResponse_(params);
}

function api_snapshot() {
  return retiredResponse_();
}

function api_setCells() {
  return retiredResponse_();
}

function api_setNote() {
  return retiredResponse_();
}

function api_addGuest() {
  return retiredResponse_();
}

function api_toggleGuestAttendance() {
  return retiredResponse_();
}

function api_setConfig() {
  return retiredResponse_();
}

function api_syncRoster() {
  return retiredResponse_();
}

function api_previewWeekly() {
  return retiredResponse_();
}

function api_applyWeekly() {
  return retiredResponse_();
}
