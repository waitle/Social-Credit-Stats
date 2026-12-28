// 콘텐츠 스크립트의 저장소·목록 불러오기: 실제 코드를 가짜 chrome 과 가짜 응답으로 돌린다
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const EXT = path.join(__dirname, '..', '..', 'aliexpress-stats');
const plain = (v) => JSON.parse(JSON.stringify(v));

/** hostname 의 주문 페이지에서 콘텐츠 스크립트를 띄운다. local: 저장된 데이터 */
function page(hostname, local) {
  let gate = null;
  const area = {
    get: async (keys) => {
      const r = plain(Object.fromEntries(keys.filter((k) => k in local).map((k) => [k, local[k]])));
      await gate;
      return r;
    },
    set: async (o) => { Object.assign(local, plain(o)); },
    remove: async (keys) => { for (const k of keys) delete local[k]; }
  };
  const c = vm.createContext({
    chrome: { storage: { local: area }, runtime: { sendMessage() {} } }, console, URL,
    location: { hostname, pathname: '/', search: '' }, document: { querySelector: () => null },
    setTimeout: (f, ms) => setTimeout(f, ms / 100), clearTimeout
  });
  c.globalThis = c.window = c;
  Object.assign(c, { scheduleRender() {}, render() {}, fetchDetails() {} });
  for (const f of ['lib/core.js', 'lib/extract.js', 'lib/stats.js', 'lib/taobao.js',
    'content/base.js', 'content/collect.js', 'content/fast.js', 'content/taobao.js'])
    vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), c, { filename: f });
  const { state, store } = vm.runInContext('({ state, store })', c);
  return { c, state, store, hold: () => { let open; gate = new Promise((r) => { open = r; }); return () => { gate = null; open(); }; } };
}

const order = (id, extra) => ({ id, status: 'shipping', date: '2026-12-01', source: 'api', items: [], ...extra });

test('저장소를 읽는 동안 첫 응답이 와도 저장된 주문·설정을 덮어쓰지 않는다', async () => {
  const local = { orders: { 1: order('1'), 2: order('2') }, settings: { defaultsV: 1, customsLimit: 99, coverage: { from: 'all' } },
    counts: { shipped: 9 } };
  const { c, state, store, hold } = page('www.aliexpress.com', local);
  const release = hold(), loading = store.load();
  c.ingest([order('3')]);
  state.counts = { shipped: 1 };                      // 같은 때 도착한 최신 집계
  const flushed = store.flush();                      // 저장 예약이 먼저 실행되거나 탭을 닫는 경우
  await new Promise(setImmediate);
  assert.deepStrictEqual(Object.keys(local.orders), ['1', '2'], '읽는 동안에는 쓰지 않는다');
  release(); await loading; await flushed;
  assert.deepStrictEqual(Object.keys(local.orders).sort(), ['1', '2', '3']);
  assert.strictEqual(local.settings.customsLimit, 99);
  assert.deepStrictEqual(local.settings.coverage, { from: 'all' });
  assert.deepStrictEqual(local.counts, { shipped: 1 });
});
