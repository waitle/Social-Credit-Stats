// 백그라운드 자동 갱신 (사용자가 켠 경우만): 주문 목록 페이지를 백그라운드 탭으로 열어 추가분 + 예상 배송일을 갱신
// 알리 API 는 로그인된 페이지 안에서만 호출할 수 있어서 서버가 아니라 사용자의 브라우저에서 수행한다.
'use strict';

let refreshing = false;

async function scheduleAlarms() {
  const h = Number((await getSettings()).bgRefreshHours) || 0;
  const cur = await chrome.alarms.get('aes-refresh');
  if (h > 0) { if (!cur || cur.periodInMinutes !== h * 60) chrome.alarms.create('aes-refresh', { periodInMinutes: h * 60, delayInMinutes: 3 }); }
  else if (cur) chrome.alarms.clear('aes-refresh');
  for (const [name, periodInMinutes, delayInMinutes] of [['aes-update', 30, 1], ['aes-daily', 24 * 60, 2]])
    if (!(await chrome.alarms.get(name))) chrome.alarms.create(name, { periodInMinutes, delayInMinutes });
}

/** 결과: 'done' | 'busy' | 'no-window' | 'no-tab' | 'timeout' */
async function runBackgroundRefresh() {
  if (refreshing) return 'busy';
  const { lastOrigin } = await getSettings();
  let win = null;
  try { win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }); } catch (_) {}
  if (!win) return 'no-window';                       // 브라우저 창이 없으면 건너뜀 (다음 주기에 다시)
  refreshing = true;
  const msg = await runInTab(AES.listUrl('ali', lastOrigin) + '?aesAuto=list', win.id, 180000);
  refreshing = false;
  const r = msg.error ? 'no-tab' : msg.timeout ? 'timeout' : 'done';
  const s = await getSettings();
  s.lastBgRefresh = { at: Date.now(), result: r };
  await setStore({ settings: s });
  return r;
}
