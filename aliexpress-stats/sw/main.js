// 알리 주문 통계 - 서비스 워커 진입점
'use strict';
importScripts('../lib/core.js', '../lib/extract.js', '../lib/stats.js', '../lib/taobao.js',
  '../content/format.js', '../popup/view.js',
  'util.js', 'detail-tabs.js', 'badge.js', 'notify.js', 'refresh.js', 'update.js', 'server.js');

/** 한 번 읽어 배지·팝업 내용·알림에 함께 쓴다 */
async function updateAll() {
  const data = await loadBoth();
  await refreshBadge(data); await checkNotifications('ali', data); await checkNotifications('taobao', data);
}
const onDataChanged = debounceSw(updateAll, 2000);
function debounceSw(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (['orders', 'settings', 'updateInfo', 'tb_orders', 'tb_settings'].some((k) => changes[k])) dropPopupView();
  if (changes.orders || changes.counts || changes.updateInfo || changes.tb_orders) onDataChanged();
  if (changes.settings || changes.tb_settings) { scheduleAlarms(); onDataChanged(); }
});

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === 'aes-refresh') runBackgroundRefresh();
  else if (a.name === 'aes-update') checkSelfReload();
  else if (a.name === 'aes-daily') { await fetchServerConfig(); await checkRemoteVersion(); await flushHealth(); refreshBadge(); }
});

chrome.runtime.onInstalled.addListener(async () => { await scheduleAlarms(); updateAll(); checkRemoteVersion(); fetchServerConfig(); });
chrome.runtime.onStartup.addListener(async () => { await scheduleAlarms(); if (!(await checkSelfReload()).reload) refreshBadge(); });

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;
  switch (msg.type) {
    case 'fetchDetails': {
      if (!sender.tab) return;
      let origin = 'https://www.aliexpress.com';
      try { origin = new URL(sender.tab.url).origin; } catch (_) {}
      runDetails(sender.tab.id, sender.tab.windowId, origin, msg.orderIds || [], msg.kind);
      sendResponse({ ok: true });
      return;
    }
    case 'cancelDetails': if (sender.tab) cancelled.add(sender.tab.id); sendResponse({ ok: true }); return;
    case 'detailResult':
    case 'bgRefreshDone': {                                       // 결과를 기다리는 runInTab 에 전달
      const done = sender.tab && waiters.get(sender.tab.id);
      if (done) done(msg);
      return;
    }
    case 'health': queueHealth(msg.codes); return;
    case 'openOptions': chrome.runtime.openOptionsPage(); return;
    // 팝업/설정 페이지 요청 (비동기 응답)
    case 'refreshNow': runBackgroundRefresh().then((r) => sendResponse({ result: r })); return true;
    case 'checkUpdate': (async () => {
      const self = await checkSelfReload(true);                 // 판단만 (응답을 먼저 보낸 뒤 다시 로드)
      const info = await checkRemoteVersion();
      sendResponse({ info, self });
      if (self.reload) setTimeout(() => chrome.runtime.reload(), 800);
    })(); return true;
    case 'fetchServerConfig': fetchServerConfig().then((c) => sendResponse({ ok: !!c, config: c })); return true;
    case 'flushHealth': flushHealth().then((n) => sendResponse({ sent: n })); return true;
    case 'rescheduleAlarms': scheduleAlarms().then(() => sendResponse({ ok: true })); return true;
  }
});
