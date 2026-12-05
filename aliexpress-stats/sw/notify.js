// 변화 알림 (17TRACK 식 단계 비교): 주문·경고별 단계 스냅샷을 만들어 이전 스냅샷과 비교하고, 바뀐 단계만 알린다.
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
  ['eta', (p, c) => p.eta && c.eta && p.eta !== c.eta && c.st !== 'delivered', '도착 예정일 변경', (o, p, c) => `${fmtMD(p.eta)} → ${fmtMD(c.eta)} · ${titleOf(o)}`],
  // 상품별 환불 상태가 있으면(타오바오) 환불 완료된 상품 수가 늘었을 때만 (요청 거절로 요약 상태가 'done'이 된 경우 제외)
  ['refund', (p, c) => (c.rd !== undefined && p.rd !== undefined ? c.rd > p.rd : p.rf === 'processing' && c.rf === 'done'), '환불 완료',
    (o) => { const d = doneItems(o); return d.length && d.length < (o.items || []).length ? d.map((it) => it.title).join(' / ') : titleOf(o); }]
];

async function checkNotifications(site) {
  const { S, orders, settings, stats: s } = await loadStats(site), tb = S.id === 'taobao';
  if (!Object.keys(orders).length) return 0;
  const prev = (await store.get(S.keys.notify))[S.keys.notify], base = prev && prev.stages ? prev : null;
  const cfg = Object.assign({}, NOTIFY_DEFAULT, (tb ? await getSettings() : settings).notify || {});   // 알림 종류 설정은 알리 쪽 설정 하나를 함께 쓴다
  // 경고 계산에 쓰이는 설정이 바뀌었는지 (환율은 추정값이 조금씩 흔들려도 같은 것으로 보도록 50원 단위로 묶는다)
  const sig = [tb ? (settings.cnyRate || 'auto') : (settings.usdRate || 'auto'), settings.customsLimit || 150, settings.protectDays != null ? settings.protectDays : 7, Math.round(((s.customs && s.customs.krwPerUsd) || 0) / 50)].join('|');
  // 단계 스냅샷: 주문 id → { 상태, 도착 예정일, 환불 상태, 환불 완료 상품 수 }, 'w:경고' → 1 (경고는 생기는 순간이 단계 변화)
  const stages = {}, info = {};
  for (const o of Object.values(orders)) {
    stages[o.id] = { st: o.status || null, eta: (o.eta && o.eta.end) || null, rf: (o.refund && o.refund.state) || null };
    if ((o.items || []).some((it) => it.refundState !== undefined)) stages[o.id].rd = doneItems(o).length;
    info[o.id] = o;
  }
  const warn = (key, kind, id, title, msg) => { stages['w:' + key] = 1; info['w:' + key] = { kind, id, title, msg }; };
  for (const x of s.protectSoon) warn('p' + x.orderId, 'protect', x.orderId, '구매자 보호 기간 임박', `${x.daysLeft <= 0 ? '오늘 종료' : 'D-' + x.daysLeft} · ${x.title}`);
  const cs = s.customs || { single: [], groups: [] };
  for (const x of cs.single) warn('o' + x.orderId, 'customs', x.orderId, `관세 면세 한도($${cs.limit}) 초과 주문`, `$${x.usd.toFixed(0)} · ${x.title}`);
  for (const g of cs.groups) warn('g' + g.store + g.date, 'customs', g.orderIds[0], '같은 날 같은 상점 주문 합계가 관세 한도 초과', `${g.store} · ${g.orderIds.length}건 $${g.usd.toFixed(0)}`);

  // 이전 스냅샷과 비교해 바뀐 단계만 모은다 (경고는 설정이 그대로일 때 새로 생긴 것만)
  const out = [];
  if (base) for (const [k, c] of Object.entries(stages)) {
    const p = base.stages[k];
    if (k.startsWith('w:')) { if (!p && base.sig === sig) out.push(info[k]); }
    else if (p) for (const [kind, changed, title, msg] of STAGES) if (changed(p, c)) out.push({ kind, id: k, title, msg: msg(info[k], p, c) });
  }
  const next = { stages, sig, sent: ((prev && prev.sent) || []).filter((t) => t > Date.now() - 3600000) };
  const due = out.filter((n) => cfg[n.kind]), show = due.slice(0, Math.min(MAX_PER_CHECK, Math.max(0, MAX_PER_HOUR - next.sent.length)));
  for (const n of show) {   // 알림 id 의 'tb:' 는 클릭 시 어느 사이트의 주문인지 구분
    next.sent.push(Date.now());
    await notify(`aes|${tb ? 'tb:' : ''}${n.id}|${Date.now()}|${Math.random().toString(36).slice(2, 6)}`, { title: n.title, message: String(n.msg).slice(0, 180), priority: 1 });
  }
  if (due.length > show.length && next.sent.length < MAX_PER_HOUR) { next.sent.push(Date.now()); await notify(`aes|${tb ? 'tb:' : ''}summary|${Date.now()}`, { title: `${S.name} 주문 통계`, message: `그 밖에 변경 ${due.length - show.length}건` }); }
  await store.set({ [S.keys.notify]: next });
  return show.length;
}

chrome.notifications.onClicked.addListener(async (nid) => {
  let [, id = ''] = String(nid).split('|');
  if (id === 'update') { chrome.runtime.openOptionsPage(); return; }
  const S = AES.SITES[/^tb:/.test(id) ? 'taobao' : 'ali'], settings = await getSettings();
  id = id.replace(/^tb:/, '');
  chrome.tabs.create({ url: id && id !== 'summary' ? S.detailUrl(id, settings) : S.listUrl(settings) });
  chrome.notifications.clear(nid);
});
