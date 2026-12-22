// 변화 알림: 배송 완료, 도착 예정일 변경, 환불 완료, 구매자 보호 기간 임박, 관세 한도 주의
// 알림 폭주 방지: 첫 실행은 기준점만 저장, 환율·관세 한도·보호 기간 설정이 바뀐 직후의 경고는 기준점만 다시 잡음,
// 한 번에 개별 알림 최대 3개·한 시간에 최대 8개 (나머지는 요약 1개)
'use strict';

const NOTIFY_DEFAULT = { delivered: true, eta: true, refund: true, protect: true, customs: true };
const MAX_PER_CHECK = 3, MAX_PER_HOUR = 8;
const titleOf = (o) => (o.items && o.items[0] && o.items[0].title) || `주문 ${o.id}`;
const doneItems = (o) => (o.items || []).filter((it) => it.refundState === 'done');
// 주문 단계 규칙: [알림 종류, 이전→현재 단계가 바뀌었는지, 제목, 내용]
const STAGES = [
  ['delivered', (p, c) => p.st !== 'delivered' && c.st === 'delivered', '배송 완료', titleOf],
  ['eta', (p, c) => p.eta && c.eta && p.eta !== c.eta && c.st !== 'delivered', '도착 예정일 변경',
    (o, p, c) => `${fmtMD(p.eta)} → ${fmtMD(c.eta)} · ${titleOf(o)}`],
  // 상품별 환불 상태가 있으면(타오바오) 환불 완료된 상품 수가 늘었을 때만 (요청 거절로 요약 상태가 'done'이 된 경우 제외)
  ['refund',
    (p, c) => (c.rd !== undefined && p.rd !== undefined ? c.rd > p.rd : p.rf === 'processing' && c.rf === 'done'),
      '환불 완료',
    (o) => {
      const d = doneItems(o);
      return d.length && d.length < (o.items || []).length ? d.map((it) => it.title).join(' / ') : titleOf(o);
    }]
];

async function checkNotifications(site, data) {
  const all = data || await loadSites(), { S, orders, settings, stats: s } = all[site || 'ali'], tb = S.id === 'taobao';
  if (tb && !Object.keys(orders).length) return 0;
  const prev = (await store.get(S.keys.notify))[S.keys.notify];
  // 알림 종류 설정은 알리 쪽 설정 하나를 함께 쓴다
  const cfg = { ...NOTIFY_DEFAULT, ...(all.ali.settings.notify || {}) };
  // 경고 계산에 쓰이는 설정이 바뀌었는지 (환율은 추정값이 조금씩 흔들려도 같은 것으로 보도록 50원 단위로 묶는다)
  const sig = [(tb ? settings.cnyRate : settings.usdRate) || 'auto', settings.customsLimit || 150,
    settings.protectDays != null ? settings.protectDays : 7,
      Math.round(((s.customs && s.customs.krwPerUsd) || 0) / 50)].join('|');
  const next = { orders: {}, protect: {}, customs: {}, sig,
    sent: ((prev && prev.sent) || []).filter((t) => t > Date.now() - 3600000) };
  const out = [];
  for (const o of Object.values(orders)) {
    const cur = next.orders[o.id] = { st: o.status || null, eta: (o.eta && o.eta.end) || null,
      rf: (o.refund && o.refund.state) || null };
    if ((o.items || []).some((it) => it.refundState !== undefined)) cur.rd = doneItems(o).length;
    const p = prev && prev.orders && prev.orders[o.id];
    if (p) for (const [kind, changed, title, msg] of STAGES)
      if (cfg[kind] && changed(p, cur)) out.push({ id: o.id, title, msg: msg(o, p, cur) });
  }
  // 경고는 새로 생긴 것만. 설정이 바뀐 직후면 기준점만 다시 잡는다
  const warn = (kind, key, id, title, msg) => {
    next[kind][key] = true;
    if (prev && prev.sig === sig && !(prev[kind] && prev[kind][key]) && cfg[kind]) out.push({ id, title, msg });
  };
  for (const x of s.protectSoon)
    warn('protect', x.orderId, x.orderId, '구매자 보호 기간 임박',
      `${x.daysLeft <= 0 ? '오늘 종료' : 'D-' + x.daysLeft} · ${x.title}`);
  const cs = s.customs || { single: [], groups: [] };
  for (const x of cs.single)
    warn('customs', 'o' + x.orderId, x.orderId, `관세 면세 한도($${cs.limit}) 초과 주문`, `$${x.usd.toFixed(0)} · ${x.title}`);
  for (const g of cs.groups) {
    warn('customs', 'g' + g.store + g.date, g.orderIds[0], '같은 날 같은 상점 주문 합계가 관세 한도 초과',
      `${g.store} · ${g.orderIds.length}건 $${g.usd.toFixed(0)}`);
  }

  let shown = 0;
  if (prev && out.length) {
    const show = out.slice(0, Math.min(MAX_PER_CHECK, Math.max(0, MAX_PER_HOUR - next.sent.length)));
    for (const n of show) {   // 알림 id 의 'tb:' 는 클릭 시 어느 사이트의 주문인지 구분
      next.sent.push(Date.now());
      notify(`aes|${tb ? 'tb:' : ''}${n.id}|${Date.now()}|${Math.random().toString(36).slice(2, 6)}`, { title: n.title,
        message: String(n.msg).slice(0, 180), priority: 1 });
    }
    shown = show.length;
    if (out.length > shown && next.sent.length < MAX_PER_HOUR) {
      next.sent.push(Date.now());
      notify(`aes|summary|${Date.now()}`, { title: `${S.name} 주문 통계`, message: `그 밖에 변경 ${out.length - shown}건` });
    }
  }
  await store.set({ [S.keys.notify]: next });
  return shown;
}

chrome.notifications.onClicked.addListener(async (nid) => {
  let [, id = ''] = String(nid).split('|');
  if (id === 'update') { chrome.runtime.openOptionsPage(); return; }
  const S = AES.SITES[/^tb:/.test(id) ? 'taobao' : 'ali'], settings = await getSettings();
  id = id.replace(/^tb:/, '');
  chrome.tabs.create({ url: id && id !== 'summary' ? S.detailUrl(id, settings) : S.listUrl(settings) });
  chrome.notifications.clear(nid);
});
