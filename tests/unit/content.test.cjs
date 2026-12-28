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

test('초기화하면 그 사이트의 알림 기준선도 지우고, 다른 사이트 것은 남긴다', async () => {
  const all = () => ({ orders: {}, notifyState: {}, healthQueue: [], tb_orders: {}, tb_notifyState: {} });
  const left = async (host) => { const local = all(); await page(host, local).store.clear(); return Object.keys(local).sort(); };
  assert.deepStrictEqual(await left('buyertrade.taobao.com'), ['healthQueue', 'notifyState', 'orders', 'tb_settings']);
  assert.deepStrictEqual(await left('www.aliexpress.com'), ['settings', 'tb_notifyState', 'tb_orders']);
});

test('보안 인증 대기 문구에 지금 사이트 이름이 나온다', async () => {
  for (const [host, name] of [['buyertrade.taobao.com', '타오바오'], ['www.aliexpress.com', '알리']]) {
    const { c, state } = page(host, {});
    await c.waitCaptcha(async () => ({ ok: true }), 'list');
    assert.match(state.progress, new RegExp(`— ${name} 페이지에서 인증`));
  }
});

/** 5페이지까지 있는 타오바오 목록. 저장된 이어받기 지점은 4페이지. fail(n, 몇 번째 요청): 실패 응답 문구 */
async function resumeTaobao(fail) {
  const { c, state } = page('buyertrade.taobao.com', {});
  const asked = [], id = (n) => '20000000000000000' + n;
  c.libMissing = async () => '';
  c.libCall = async ({ data: { page: n } }) => {
    asked.push(n);
    assert.ok(asked.length < 60, '끝없이 반복: ' + asked);
    const why = fail(n, asked.length);
    if (why) return { ok: true, json: { ret: [why] } };
    const data = { ['shopInfo_' + id(n)]: { fields: { createTime: `2026-12-0${6 - n} 10:00:00`, tradeTitle: '交易成功' } } };
    return { ok: true, json: { ret: ['SUCCESS::ok'], data: { data, global: { pageControl: { hasMore: n < 5 } } } } };
  };
  state.settings.captchaPollMs = state.settings.captchaTimeoutMs = 1;
  state.settings.resume = { pageNo: 4, oldest: '2026-12-02' };
  state.knownAtStart = new Set([id(1)]);
  return { result: await c.tbPages(), asked, resume: plain(state.settings.resume) };
}

test('타오바오 이어받기: 저장 지점이 계속 실패해도 처음부터는 한 번만 다시 받는다', async () => {
  const ok = await resumeTaobao(() => '');
  assert.deepStrictEqual([ok.result, ok.asked], ['done', [1, 4, 5]]);
  const bad = await resumeTaobao((n) => (n === 4 ? 'FAIL_BIZ::x' : ''));
  assert.deepStrictEqual([bad.result, bad.asked], ['paused:api:FAIL_BIZ::x', [1, 4, 4, 4, 2, 3, 4, 4, 4]]);
  assert.strictEqual(bad.resume.pageNo, 3, '받은 데까지를 새 지점으로 남긴다');
});

test('타오바오 이어받기: 저장 지점에서 보안 인증으로 멈추면 그 지점을 유지한다', async () => {
  const r = await resumeTaobao((n) => (n === 4 ? 'RGV587_ERROR::SM' : ''));
  assert.match(r.result, /^paused:/);
  assert.strictEqual(r.resume.pageNo, 4);
});
