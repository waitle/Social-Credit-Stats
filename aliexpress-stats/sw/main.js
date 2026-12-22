// 서비스 워커: 배지, 변화 알림, 백그라운드 갱신, 상세 탭, 자동 업데이트, 중앙 서버 연동
'use strict';
importScripts('../lib/core.js', '../lib/extract.js', '../lib/stats.js', '../lib/taobao.js', 'notify.js');

const store = chrome.storage.local;
const getSettings = async () => (await store.get('settings')).settings || {};
const UPDATE_SOURCE_DEFAULT = 'https://raw.githubusercontent.com/waitle/Social-Credit-Stats/main/aliexpress-stats/manifest.json';
const fmtMD = (iso) => { const d = AES.fromISO(iso); return d ? `${d.getMonth() + 1}/${d.getDate()}` : '-'; };
const noErr = () => void chrome.runtime.lastError;
const notify = (id, opt) =>
  chrome.notifications.create(id, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), ...opt });

/** fetch + 오류 처리 공통. 네트워크 오류면 null, 아니면 { r, data } (본문이 JSON 이 아니거나 실패 응답이면 data 는 null) */
async function fetchJSON(url, opt = {}) {
  try {
    const r = await fetch(url, { cache: 'no-store', ...opt });
    return { r, data: r.ok ? await r.json().catch(() => null) : null };
  } catch (_) { return null; }
}

/** 저장된 주문/설정으로 통계 계산 (패널과 같은 기준) */
async function loadStats(site) {
  const S = AES.SITES[site || 'ali'], k = S.keys, r = await store.get([k.orders, k.settings, k.counts]);
  const orders = r[k.orders] || {}, settings = r[k.settings] || {};
  return { S, orders, settings, counts: r[k.counts] || null,
    stats: AES.computeStats(orders, S.statsOptions(settings, orders)) };
}

/** 버전 비교: a > b 이면 양수 */
function cmpVersion(a, b) {
  const x = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0),
    y = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}

// 툴바 배지: 배송 대기·진행 건수(알리 + 주문이 있는 타오바오), 주의 항목이 있으면 빨간색
async function refreshBadge() {
  const all = [await loadStats(), await loadStats('taobao')].filter((x, i) => !i || Object.keys(x.orders).length),
    s = all[0].stats;
  const { updateInfo: up } = await store.get('updateInfo'), sum = (f) => all.reduce((n, x) => n + f(x.stats), 0);
  const n = sum((x) => x.statusOrders.pending_ship + x.statusOrders.shipping);
  await chrome.action.setBadgeText({ text: n ? String(n) : up && up.available ? 'UP' : '' });
  await chrome.action.setBadgeBackgroundColor({
    color: sum((x) => x.protectSoon.length + (x.customs ? x.customs.count : 0)) ? '#e62e2e' : '#2563eb' });
  const lines = all.map(({ S, stats: x }) =>
    `${all.length > 1 ? S.name + ' ' : ''}배송 전 ${x.statusOrders.pending_ship} · 배송 중 ${x.statusOrders.shipping}`);
  if (s.protectSoon.length) lines.push(`구매자 보호 기간 임박 ${s.protectSoon.length}건`);
  if (s.customs && s.customs.count) lines.push(`관세 한도 주의 ${s.customs.count}건`);
  if (up && up.available) lines.push(`새 버전 ${up.latest}`);
  await chrome.action.setTitle({ title: (all.length > 1 ? '주문 통계 (알리·타오바오)\n' : '알리 주문 통계\n') + lines.join('\n') });
  return s;
}

// 주문 상세·배송 조회·목록 페이지를 백그라운드 탭으로 열고, 그 탭의 콘텐츠 스크립트가 보낸 결과를 기다린다
const waiters = new Map();   // tabId -> finish
const cancelled = new Set(); // listTabId
const running = new Set();   // listTabId
let refreshing = null;

function openTab(url, windowId, ms, onTimeout) {
  return new Promise((resolve) => chrome.tabs.create({ url, active: false, windowId }, (tab) => {
    if (chrome.runtime.lastError || !tab) {
      resolve({ error: String(chrome.runtime.lastError && chrome.runtime.lastError.message) });
      return;
    }
    const timer = setTimeout(() => finish(onTimeout), ms);
    function finish(msg) {
      if (!waiters.has(tab.id)) return;
      clearTimeout(timer);
      waiters.delete(tab.id);
      chrome.tabs.remove(tab.id, noErr);
      resolve(msg);
    }
    waiters.set(tab.id, finish);
  }));
}

async function runDetails(listTabId, windowId, origin, orderIds, kind) {
  if (running.has(listTabId)) return;
  running.add(listTabId);
  cancelled.delete(listTabId);
  const queue = orderIds.slice(), total = queue.length;
  let done = 0;
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(noErr), 20000);
  const send = (m) => chrome.tabs.sendMessage(listTabId, m, noErr);
  const worker = async () => {
    while (queue.length && !cancelled.has(listTabId)) {
      const id = queue.shift();
      const url = kind === 'track'
        // 주문 목록의 "배송 조회" 버튼이 여는 화면
        ? `${origin}/p/tracking/index.html?_addShare=no&_login=yes&tradeOrderId=${id}&aesAuto=1`
        : `${origin}/p/order/detail.html?orderId=${id}&aesAuto=1`;
      const res = await openTab(url, windowId, 40000, { timeout: true });
      send({ ...res, orderId: id, type: 'detail', kind: kind || 'detail' });
      send({ type: 'detailProgress', done: ++done, total });
    }
  };
  try { await Promise.all([worker(), worker(), worker()]); }
  finally {
    clearInterval(keepAlive);
    running.delete(listTabId);
    send({ type: 'detailDone', done, total, cancelled: cancelled.has(listTabId) });
    cancelled.delete(listTabId);
  }
}

/** 백그라운드 자동 갱신 (알리 API 는 로그인된 페이지 안에서만 호출 가능). 결과: 'done' | 'busy' | 'no-window' | 'no-tab' | 'timeout' */
async function runBackgroundRefresh() {
  if (refreshing) return 'busy';
  let win = null;
  try { win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }); } catch (_) {}
  if (!win) return 'no-window';                       // 브라우저 창이 없으면 건너뜀 (다음 주기에 다시)
  refreshing = openTab(AES.SITES.ali.listUrl(await getSettings()) + '?aesAuto=list', win.id, 180000, 'timeout')
    .then((m) => (m === 'timeout' ? m : m.error !== undefined ? 'no-tab' : 'done'));
  const r = await refreshing;
  refreshing = null;
  await store.set({ settings: { ...(await getSettings()), lastBgRefresh: { at: Date.now(), result: r } } });
  return r;
}

// 자동 업데이트: 디스크의 manifest 가 더 새 버전이면(압축 해제 설치만) 스스로 다시 로드. dryRun 이면 판단만.
async function checkSelfReload(dryRun) {
  const running = chrome.runtime.getManifest().version, res = await fetchJSON(chrome.runtime.getURL('manifest.json'));
  const disk = (res && res.data && res.data.version) || null;
  let unpacked = true;
  try { unpacked = (await chrome.management.getSelf()).installType === 'development'; } catch (_) {}
  const reload = !!(disk && unpacked && cmpVersion(disk, running) > 0);
  if (reload && !dryRun) chrome.runtime.reload();
  return { running, disk, unpacked, reload };
}

// 원격(GitHub 또는 중앙 서버)에 새 버전이 있으면 배지 "UP" 과 알림으로 안내
async function checkRemoteVersion() {
  const { settings = {}, serverConfig = null,
    updateInfo: prev = null } = await store.get(['settings', 'serverConfig', 'updateInfo']);
  const running = chrome.runtime.getManifest().version,
    m = await fetchJSON(settings.updateSource || UPDATE_SOURCE_DEFAULT);
  let latest = (m && m.data && m.data.version) || null, source = latest && 'github';
  if (serverConfig && serverConfig.latestVersion && cmpVersion(serverConfig.latestVersion, latest) > 0) {
    latest = serverConfig.latestVersion;
    source = 'server';
  }
  if (!latest) return prev;
  const info = { latest, running, source, available: cmpVersion(latest, running) > 0, checkedAt: Date.now(),
    notified: prev && prev.latest === latest ? prev.notified : false };
  if (info.available && !info.notified) {
    notify(`aes|update|${Date.now()}`, { title: `새 버전 ${latest}`,
      message: '설치 프로그램으로 설치했다면 자동으로 적용됩니다. 직접 설치했다면 업데이트 스크립트를 실행하세요.' });
    info.notified = true;
  }
  await store.set({ updateInfo: info });
  return info;
}

// 중앙 서버: 원격 설정(라벨 보강·기능 플래그, 주문 데이터 전송 없음)과 사용자가 켠 경우의 익명 상태 보고
const serverBase = async () => {
  const s = await getSettings(), url = (s.server && s.server.url) || AES.DEFAULT_SERVER;
  return /^https?:\/\//.test(url) ? url.replace(/\/+$/, '') : '';
};

async function fetchServerConfig() {
  const base = await serverBase();
  if (!base) return null;
  const { serverConfigEtag: etag = '' } = await store.get('serverConfigEtag');
  const res = await fetchJSON(base + '/v1/config', { headers: etag ? { 'If-None-Match': etag } : {} });
  if (res && res.r.status === 304) return 'unchanged';
  if (!res || !res.data) return null;
  await store.set({ serverConfig: res.data, serverConfigEtag: res.r.headers.get('ETag') || '' });
  return res.data;
}

async function queueHealth(codes) {
  if (!((await getSettings()).server || {}).telemetry) return;
  const clean = {};
  for (const [k, v] of Object.entries(codes || {}))
    if (v != null && ['v', 'kind', 'list', 'detail', 'etaFound', 'etaTotal'].includes(k))
      clean[k] = typeof v === 'number' ? v : String(v).slice(0, 60);
  const { healthQueue = [] } = await store.get('healthQueue');
  healthQueue.push(clean);
  await store.set({ healthQueue: healthQueue.slice(-50) });
  if (healthQueue.length >= 10) flushHealth();
}

async function flushHealth() {
  const base = await serverBase(), { healthQueue = [] } = await store.get('healthQueue');
  if (!base || !healthQueue.length) return 0;
  const body = JSON.stringify({ v: chrome.runtime.getManifest().version, items: healthQueue });
  const res = await fetchJSON(base + '/v1/report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body });
  if (!res || !res.r.ok) return 0;
  await store.set({ healthQueue: [] });
  return healthQueue.length;
}

// 주기 작업: 알람 이름 → { 주기(분, 0이면 해제), 처리 }
const ALARMS = {
  'aes-refresh': { period: (s) => (Number(s.bgRefreshHours) || 0) * 60, delay: 3, run: runBackgroundRefresh },
  'aes-update': { period: () => 30, delay: 1, run: () => checkSelfReload() },
  'aes-daily': { period: () => 24 * 60, delay: 2, run: async () => {
    await fetchServerConfig();
    await checkRemoteVersion();
    await flushHealth();
    refreshBadge();
  } }
};

async function scheduleAlarms() {
  const s = await getSettings();
  for (const [name, a] of Object.entries(ALARMS)) {
    const p = a.period(s), cur = await chrome.alarms.get(name);
    if (p > 0 && (!cur || cur.periodInMinutes !== p))
      chrome.alarms.create(name, { periodInMinutes: p, delayInMinutes: a.delay });
    else if (!p && cur) chrome.alarms.clear(name);
  }
}

const checkAll = async () => { await refreshBadge(); await checkNotifications(); await checkNotifications('taobao'); };
let dataTimer;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings || changes.tb_settings) scheduleAlarms();
  if (changes.orders || changes.counts || changes.updateInfo || changes.tb_orders || changes.settings
    || changes.tb_settings) {
      clearTimeout(dataTimer);
      dataTimer = setTimeout(checkAll, 2000);
    }
});
chrome.alarms.onAlarm.addListener((a) => { if (ALARMS[a.name]) ALARMS[a.name].run(); });
chrome.runtime.onInstalled.addListener(async () => {
  await scheduleAlarms();
  checkAll();
  checkRemoteVersion();
  fetchServerConfig();
});
chrome.runtime.onStartup.addListener(async () => {
  await scheduleAlarms();
  if (!(await checkSelfReload()).reload) refreshBadge();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;
  const tab = sender.tab;
  const reply = (p) => { p.then(sendResponse); return true; };   // 팝업/설정 페이지 요청 (비동기 응답)
  switch (msg.type) {
    case 'fetchDetails': {
      if (!tab) return;
      let origin = 'https://www.aliexpress.com';
      try { origin = new URL(tab.url).origin; } catch (_) {}
      runDetails(tab.id, tab.windowId, origin, msg.orderIds || [], msg.kind);
      sendResponse({ ok: true });
      return;
    }
    case 'cancelDetails': if (tab) cancelled.add(tab.id); sendResponse({ ok: true }); return;
    case 'detailResult':
    case 'bgRefreshDone': if (tab && waiters.has(tab.id)) waiters.get(tab.id)(msg); return;
    case 'health': queueHealth(msg.codes); return;
    case 'openOptions': chrome.runtime.openOptionsPage(); return;
    case 'refreshNow': return reply(runBackgroundRefresh().then((result) => ({ result })));
    case 'checkUpdate': return reply((async () => {
      const self = await checkSelfReload(true), info = await checkRemoteVersion();   // 판단만 (응답을 먼저 보낸 뒤 다시 로드)
      if (self.reload) setTimeout(() => chrome.runtime.reload(), 800);
      return { info, self };
    })());
    case 'fetchServerConfig': return reply(fetchServerConfig().then((c) => ({ ok: !!c, config: c })));
  }
});
