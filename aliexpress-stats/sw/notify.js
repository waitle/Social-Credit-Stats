// 변화 알림: 배송 완료, 도착 예정일 변경, 환불 완료, 구매자 보호 기간 임박, 관세 한도 주의
// 알림 폭주 방지:
//  - 처음 실행 때는 현재 상태를 기준점으로만 저장하고 알리지 않는다
//  - 환율/관세 한도/보호 기간 설정이 바뀐 직후에는 그 변화로 생긴 경고를 알리지 않고 기준점만 다시 잡는다
//  - 한 번에 개별 알림은 최대 3개, 한 시간에 최대 8개 (나머지는 요약 1개)
'use strict';

const MAX_PER_CHECK = 3, MAX_PER_HOUR = 8;

const fmtMD = (iso) => { const d = AES.fromISO(iso); return d ? `${d.getMonth() + 1}/${d.getDate()}` : '-'; };
const titleOf = (o) => (o.items && o.items[0] && o.items[0].title) || `주문 ${o.id}`;

// 환불 완료 판단: 상품별 환불 상태가 있으면(타오바오) 환불 완료된 상품 수가 늘었을 때만. 요청이 거절돼 주문 요약 상태가 'done'으로 바뀐 경우를 환불 완료로 알리지 않는다
const doneItems = (o) => (o.items || []).filter((it) => it.refundState === 'done');
function snapshotOf(o) {
  const cur = { st: o.status || null, eta: (o.eta && o.eta.end) || null, rf: (o.refund && o.refund.state) || null };
  if ((o.items || []).some((it) => it.refundState !== undefined)) cur.rd = doneItems(o).length;
  return cur;
}
const refundDone = (p, cur) =>
  (cur.rd !== undefined && p.rd !== undefined ? cur.rd > p.rd : p.rf === 'processing' && cur.rf === 'done');
function refundTitle(o) {
  const d = doneItems(o);
  return d.length && d.length < o.items.length ? d.map((it) => it.title).join(' / ') : titleOf(o);
}

async function checkNotifications(site = 'ali', data) {
  data = data || await loadBoth();
  const tb = site === 'taobao', key = tb ? 'tb_notifyState' : 'notifyState';
  const { orders, settings, stats: s } = data[site], cs = s.customs;
  if (tb && !hasOrders(data[site])) return 0;
  const prev = (await getStore(key))[key];
  const cfg = AES.notifyKinds(data.ali.settings);                     // 알림 종류 설정은 알리 쪽 설정 하나를 함께 쓴다
  // 경고 계산에 쓰이는 설정이 바뀌었는지 (환율은 추정값이 조금씩 흔들려도 같은 것으로 보도록 50원 단위로 묶는다)
  const sig = [(tb ? settings.cnyRate : settings.usdRate) || 'auto', cs.limit,
    settings.protectDays != null ? settings.protectDays : 7, Math.round(cs.krwPerUsd / 50)].join('|');
  const rebase = !!(prev && prev.sig !== sig), hourAgo = Date.now() - 3600000;
  const next = { orders: {}, protect: {}, customs: {}, sig, sent: ((prev && prev.sent) || []).filter((t) => t > hourAgo) };
  const out = [];
  // 주문 id 앞의 tb: 는 알림을 눌렀을 때 어느 사이트의 주문인지 구분한다
  const add = (kind, id, title, msg) => { if (cfg[kind]) out.push({ id: tb ? 'tb:' + id : id, title, msg }); };
  /** 경고는 처음 나타났을 때만 알린다 */
  const warn = (kind, seenKey, id, title, msg) => {
    next[kind][seenKey] = true;
    if (prev && !rebase && !(prev[kind] && prev[kind][seenKey])) add(kind, id, title, msg);
  };

  for (const o of Object.values(orders)) {
    const cur = next.orders[o.id] = snapshotOf(o), p = prev && prev.orders && prev.orders[o.id];
    if (!p) continue;
    if (cur.st === 'delivered') { if (p.st !== 'delivered') add('delivered', o.id, '배송 완료', titleOf(o)); }
    else if (p.eta && cur.eta && p.eta !== cur.eta)
      add('eta', o.id, '도착 예정일 변경', `${fmtMD(p.eta)} → ${fmtMD(cur.eta)} · ${titleOf(o)}`);
    if (refundDone(p, cur)) add('refund', o.id, '환불 완료', refundTitle(o));
  }
  for (const x of s.protectSoon)
    warn('protect', x.orderId, x.orderId, '구매자 보호 기간 임박', `${protectLeft(x.daysLeft)} · ${x.title}`);
  for (const x of cs.single)
    warn('customs', 'o' + x.orderId, x.orderId, `관세 면세 한도($${cs.limit}) 초과 주문`, `$${x.usd.toFixed(0)} · ${x.title}`);
  for (const g of cs.groups)
    warn('customs', 'g' + g.store + g.date, g.orderIds[0], '같은 날 같은 상점 주문 합계가 관세 한도 초과',
      `${g.store} · ${g.orderIds.length}건 $${g.usd.toFixed(0)}`);

  const show = out.slice(0, Math.min(MAX_PER_CHECK, Math.max(0, MAX_PER_HOUR - next.sent.length)));
  for (const n of show) {
    next.sent.push(Date.now());
    notify(`${n.id}|${Date.now()}|${Math.random().toString(36).slice(2, 6)}`, n.title, String(n.msg).slice(0, 180), { priority: 1 });
  }
  const rest = out.length - show.length;
  if (rest > 0 && next.sent.length < MAX_PER_HOUR) {
    next.sent.push(Date.now());
    notify(`summary|${Date.now()}`, tb ? '타오바오 주문 통계' : '알리 주문 통계', `그 밖에 변경 ${rest}건`);
  }
  await setStore({ [key]: next });
  return show.length;
}

chrome.notifications.onClicked.addListener(async (nid) => {
  const [, ref = ''] = String(nid).split('|');
  if (ref === 'update') { chrome.runtime.openOptionsPage(); return; }
  const { lastOrigin } = await getSettings();
  const site = ref.startsWith('tb:') ? 'taobao' : 'ali', id = ref.replace(/^tb:/, '');
  chrome.tabs.create({ url: id && id !== 'summary' ? AES.orderUrl(site, id, lastOrigin) : AES.listUrl(site, lastOrigin) });
  chrome.notifications.clear(nid);
});
