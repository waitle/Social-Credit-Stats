// 서비스 워커 공용 도구
'use strict';

const getStore = (keys) => chrome.storage.local.get(keys);
const setStore = (obj) => chrome.storage.local.set(obj);
const getSettings = async () => (await getStore('settings')).settings || {};
const loadBoth = async () => ({ rev: dataRev, ...await loadSites() });

const notify = (id, title, message, extra) => chrome.notifications.create(`aes|${id}`,
  { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, ...extra });

const waiters = new Map();   // tabId -> 결과 메시지를 받을 함수
/** 백그라운드 탭을 열고 그 탭이 보낸 결과를 돌려준다. 늦으면 { timeout: true }, 탭을 못 열면 { error } */
function runInTab(url, windowId, ms) {
  return new Promise((resolve) => {
    chrome.tabs.create({ url, active: false, windowId }, (tab) => {
      const failed = chrome.runtime.lastError;
      if (failed || !tab) { resolve({ error: String(failed && failed.message) }); return; }
      const finish = (msg) => {
        if (!waiters.delete(tab.id)) return;
        clearTimeout(timer);
        chrome.tabs.remove(tab.id, () => void chrome.runtime.lastError);
        resolve(msg);
      };
      const timer = setTimeout(() => finish({ timeout: true }), ms);
      waiters.set(tab.id, finish);
    });
  });
}

/** 버전 비교: a > b 이면 양수 */
function cmpVersion(a, b) {
  const [x, y] = [a, b].map((v) => String(v || '0').split('.').map((n) => parseInt(n, 10) || 0));
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}
