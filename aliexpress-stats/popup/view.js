// 팝업에 보여 줄 내용. 팝업과 서비스 워커가 함께 쓴다: 서비스 워커가 데이터가 바뀔 때 미리 만들어 두면 팝업은 바로 그린다
// (주문이 많으면 저장소에서 읽는 데만 수백 ms 가 걸린다)
'use strict';
const kpi = (l, v) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div></div>`;
const card = (cls, a, b, body) =>
  `<div class="card ${cls}"><div class="h"><span>${a}</span><span>${b}</span></div>${body || ''}</div>`;
const line = (url, title, right) =>
  `<a class="ln" data-url="${esc(url)}"><span>${esc(title)}</span><b>${right}</b></a>`;

/** 두 사이트의 저장된 주문·설정·통계 (패널과 같은 기준) → { ali, taobao, updateInfo } */
async function loadSites() {
  const all = Object.values(AES.SITES), keys = all.flatMap((S) => [S.keys.orders, S.keys.settings]);
  const r = await chrome.storage.local.get([...keys, 'updateInfo']), out = { updateInfo: r.updateInfo };
  for (const S of all) {
    const orders = r[S.keys.orders] || {}, settings = r[S.keys.settings] || {};
    out[S.id] = { S, orders, settings, stats: AES.computeStats(orders, S.statsOptions(settings, orders)) };
  }
  return out;
}

/** 경고 카드 + 건수 3개 + 잔여 환불 + 도착 예정(알리) / 배송 대기·진행(타오바오: 예상 도착일·보호 기간이 없음) */
function siteView(S, { stats: s, orders, settings }) {
  const tb = S.id === 'taobao', url = (id) => S.detailUrl(id, settings);
  let h = '';
  if (!tb && s.protectSoon.length) {
    h += card('red', '구매자 보호 기간 임박', s.protectSoon.length + '건', s.protectSoon.slice(0, 3)
      .map((p) => line(url(p.orderId), p.title, p.daysLeft <= 0 ? '오늘 종료' : 'D-' + p.daysLeft)).join(''));
  }
  if (s.customs && s.customs.count)
    h += card('amber', `${tb ? '한국 직배송 관세' : '관세 면세'} 한도 $${s.customs.limit} 주의`, s.customs.count + '건');
  const arrive7 = () =>
    new Set(s.inProgress.filter((x) => x.daysLeft != null && x.daysLeft <= 7).map((x) => x.orderId)).size;
  h += `<div class="grid">${kpi('배송 전', s.statusOrders.pending_ship + '건')}${kpi('배송 중', s.statusOrders.shipping +
    '건')}`
    + `${tb ? kpi('환불 진행', s.refundCount.processing + '건') : kpi('7일 내 도착', arrive7() + '건')}</div>`;
  if (s.refundCount.processing) {
    const est = s.refunds.some((r) => r.state === 'processing' && r.estimated) ? '약 ' : '';
    h += card('', '잔여 환불 예정 금액', `<span class="muted">${s.refundCount.processing}건</span>`,
      `<div class="big">${est}${esc(moneyMap(s.refundSum.processing, s.primary))}</div>`);
  }
  const ids = new Set(),
    rows = s.inProgress.filter((r) => (tb ? !ids.has(r.orderId) && ids.add(r.orderId) : r.etaEnd)).slice(0, 6);
  const right = (r) => (tb ? (r.status === 'shipping' ? '배송 중' : '배송 전') : dday(r) || '-');
  if (rows.length)
    h += `<h2>${tb ? '배송 대기·진행' : '도착 예정'}</h2>` + rows.map((r) => line(url(r.orderId), r.title, right(r))).join('');
  const est = tb && AES.taobao.estimatedCount(orders);
  if (est)
    h += `<div class="muted" style="margin-top:8px;font-size:12px">위안 금액을 환율로 환산한 주문 ${est}건 (추정). `
      + '타오바오 주문 목록에서 새로고침하면 원화 결제액으로 바뀝니다.</div>';
  return h;
}

/** loadSites() 결과 → { day, first(처음 보여 줄 사이트), ali: { n, upd, body }, taobao: { … } } */
function popupView(d) {
  const up = d.updateInfo, has = (id) => Object.keys(d[id].orders).length > 0;
  const head = up && up.available ? card('amber', `새 버전 ${esc(up.latest)}`, `현재 ${esc(up.running)}`) : '';
  const v = { day: new Date().toDateString(), first: has('ali') || !has('taobao') ? 'ali' : 'taobao' };
  for (const { S, orders, stats } of [d.ali, d.taobao]) {
    const n = stats.statusOrders.pending_ship + stats.statusOrders.shipping;
    v[S.id] = { n: has(S.id) ? n : 0, upd: Math.max(0, ...Object.values(orders).map((o) => o.updated || 0)),
      body: head + (has(S.id) ? siteView(S, { stats, orders, settings: d.ali.settings })
        : `<div class="empty">아직 수집된 ${S.name} 주문이 없습니다<br><span style="font-size:12px">${S.name} 주문 `
          + `${S.id === 'ali' ? '페이지' : '목록'}에서 패널을 열고 "불러오기"를 누르세요</span></div>`) };
  }
  return v;
}
