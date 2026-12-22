// 서비스 워커가 미리 만들어 둔 팝업 내용(popupView)이 낡은 값을 남기지 않는지: 실제 서비스 워커·팝업 코드를 가짜 chrome 으로 돌린다
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const EXT = path.join(__dirname, '..', '..', 'aliexpress-stats');

const tick = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
const order = (id, status, title) => ({
  id, status, date: '2026-12-01', updated: 1, total: { amount: 10, currency: 'USD' }, items: [{ title, qty: 1 }]
});

function world() {
  let now = new Date(2026, 11, 22, 23, 50).getTime(), timers = [], gate = null;
  const local = {}, session = {}, listeners = [], copy = (v) => JSON.parse(JSON.stringify(v));
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const area = (data, name) => {
    const changed = (keys) => listeners.forEach((f) => f(Object.fromEntries(keys.map((k) => [k, {}])), name));
    return {
      get: async (keys) => {
        const r = copy(Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, data[k]])));
        if (gate && name === 'local') await gate;
        return r;
      },
      set: async (o) => { Object.assign(data, copy(o)); changed(Object.keys(o)); },
      remove: async (keys) => { for (const k of [].concat(keys)) delete data[k]; changed([].concat(keys)); }
    };
  };
  const stub = () => new Proxy(function () {},
    { get: (t, k) => (k === 'then' ? undefined : stub()), apply: () => Promise.resolve() });
  const onChanged = { addListener: (f) => listeners.push(f) };
  const chrome = new Proxy({ storage: { local: area(local, 'local'), session: area(session, 'session'), onChanged } },
    { get: (t, k) => t[k] || stub() });
  const context = (extra) => {
    const c = vm.createContext({
      chrome, console, URL, Date: FakeDate,
      setTimeout: (f) => timers.push(f), clearTimeout: (id) => { if (id) timers[id - 1] = null; }, ...extra
    });
    c.globalThis = c.self = c.window = c;
    c.run = (...files) => files.forEach((f) =>
      vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), c, { filename: f }));
    return c;
  };
  const sw = context();
  sw.importScripts = (...files) => sw.run(...files.map((f) => path.join('sw', f)));
  sw.run('sw/main.js');
  return {
    chrome, local, session,
    setNow: (t) => { now = t; },
    hold: () => { let open; gate = new Promise((r) => { open = r; }); return () => { gate = null; open(); }; },
    settle: async () => { const t = timers; timers = []; for (const f of t) if (f) f(); await tick(); },
    /** 팝업을 열어 본문이 그려진 순서를 돌려준다 */
    async popup() {
      const els = {}, painted = [];
      const el = (id) => els[id] || (els[id] = {
        set innerHTML(v) { if (id === 'body') painted.push(v); }, classList: { toggle() {} }
      });
      const n = listeners.length;
      const c = context({
        localStorage: { getItem: () => null, setItem() {} },
        document: { getElementById: el, querySelectorAll: () => [], addEventListener() {}, body: el('page') }
      });
      const html = fs.readFileSync(path.join(EXT, 'popup/popup.html'), 'utf8');
      c.run(...[...html.matchAll(/<script src="([^"]+)"/g)].map((m) => path.join('popup', m[1])));
      await tick(); listeners.length = n;
      return painted;
    }
  };
}

test('팝업: 데이터가 바뀌면 미리 만든 내용을 바로 버리고 낡은 값을 보여 주지 않는다', async () => {
  const w = world(), { local } = w.chrome.storage;
  const changes = [
    ['주문 저장', () => local.set({ orders: { 1: order('1', 'shipping', '첫 계정 상품') } }),
      /배송 중<\/div><div class="v">1건/],
    ['계정 전환', () => local.set({ orders: { 2: order('2', 'pending_ship', '둘째 계정 상품') } }),
      /배송 전<\/div><div class="v">1건/],
    ['설정 변경', () => local.set({ settings: { lastOrigin: 'https://ko.aliexpress.com' } }), /배송 전/],
    ['새 버전', () => local.set({ updateInfo: { available: true, latest: '9.9.9', running: '1.0.0' } }), /새 버전 9\.9\.9/],
    ['데이터 삭제', () => local.remove(['orders', 'counts', 'notifyState']), /아직 수집된 알리 주문이 없습니다/],
    ['복원', () => local.set({ orders: { 1: order('1', 'shipping', '복원') }, settings: {} }),
      /배송 중<\/div><div class="v">1건/],
    ['타오바오 저장', () => local.set({ tb_orders: { 7: order('7', 'shipping', '타오') } }), /배송 중/],
    ['타오바오 설정', () => local.set({ tb_settings: { customsLimit: 1 } }), /배송 중/]
  ];
  for (const [name, change, expected] of changes) {
    await change();
    assert.strictEqual(w.session.popupView, undefined, `${name}: 바뀐 직후 옛 내용이 없다`);
    const before = await w.popup();
    assert.strictEqual(before.length, 1, `${name}: 새로 읽어 한 번만 그린다`);
    assert.match(before[0], expected, name);
    await w.settle();
    assert.ok(w.session.popupView, `${name}: 다시 만들어 둔다`);
    assert.deepStrictEqual(await w.popup(), before, `${name}: 미리 만든 내용이 새로 읽은 내용과 같다`);
  }

  // 읽는 도중에 데이터가 지워지면 읽어 둔 옛 데이터로 다시 채우지 않는다
  await local.set({ orders: { 3: order('3', 'shipping', '옛 주문') } });
  const release = w.hold(), running = w.settle();
  await running;
  await local.remove('orders');
  release(); await tick();
  assert.strictEqual(w.session.popupView, undefined, '옛 데이터로 만든 내용을 남기지 않는다');
  await w.settle();

  // 자정이 지나면 어제 만든 내용(D-day)은 쓰지 않고 새로 계산한다
  const eta = { start: '2026-12-25', end: '2026-12-25' };
  await local.set({ orders: { 4: { ...order('4', 'shipping', '도착 예정'), eta } } });
  await w.settle();
  const today = await w.popup();
  assert.strictEqual(today.length, 1); assert.match(today[0], /D-3/);
  w.setNow(new Date(2026, 11, 23, 0, 5).getTime());
  const tomorrow = await w.popup();
  assert.strictEqual(tomorrow.length, 1, '어제 내용을 먼저 보여 주지 않는다'); assert.match(tomorrow[0], /D-2/);
});
