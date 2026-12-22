// 팝업에 보여 줄 내용. 팝업과 서비스 워커가 함께 쓴다: 서비스 워커가 데이터가 바뀔 때 미리 만들어 두면 팝업은 바로 그린다
// (주문이 많으면 저장소에서 읽는 데만 수백 ms 가 걸린다)
'use strict';
const tbDetail = (id) => `https://trade.taobao.com/trade/detail/trade_order_detail.htm?biz_order_id=${encodeURIComponent(id)}`;
const kpi = (l, v) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div></div>`;
const lastUpdated = (orders) => Math.max(0, ...Object.values(orders).map((o) => o.updated || 0));
const empty = (name, how) => `<div class="empty">아직 수집된 ${name} 주문이 없습니다<br><span style="font-size:12px">${how}</span></div>`;

function refundCard(s) {
  if (!s.refundCount.processing) return '';
  const est = s.refunds.some((r) => r.state === 'processing' && r.estimated) ? '약 ' : '';
  return `<div class="card"><div class="h"><span>잔여 환불 예정 금액</span><span class="muted">${s.refundCount.processing}건</span></div><div class="big">${est}${esc(moneyMap(s.refundSum.processing, s.primary))}</div></div>`;
}

function aliView(s, settings) {
  const origin = settings.lastOrigin || 'https://www.aliexpress.com';
  const detail = (id) => `${origin}/p/order/detail.html?orderId=${encodeURIComponent(id)}`;
  let h = '';
  if (s.protectSoon.length) {
    h += `<div class="card red"><div class="h"><span>구매자 보호 기간 임박</span><span>${s.protectSoon.length}건</span></div>` +
      s.protectSoon.slice(0, 3).map((p) => `<a class="ln" data-url="${esc(detail(p.orderId))}"><span>${esc(p.title)}</span><b>${p.daysLeft <= 0 ? '오늘 종료' : 'D-' + p.daysLeft}</b></a>`).join('') + '</div>';
  }
  if (s.customs && s.customs.count) h += `<div class="card amber"><div class="h"><span>관세 면세 한도 $${s.customs.limit} 주의</span><span>${s.customs.count}건</span></div></div>`;
  const arrive7 = new Set(s.inProgress.filter((x) => x.daysLeft != null && x.daysLeft <= 7).map((x) => x.orderId)).size;
  h += `<div class="grid">${kpi('배송 전', s.statusOrders.pending_ship + '건')}${kpi('배송 중', s.statusOrders.shipping + '건')}${kpi('7일 내 도착', arrive7 + '건')}</div>`;
  h += refundCard(s);
  const soon = s.inProgress.filter((r) => r.etaEnd).slice(0, 6);
  if (soon.length) h += '<h2>도착 예정</h2>' + soon.map((r) => `<a class="ln" data-url="${esc(detail(r.orderId))}"><span>${esc(r.title)}</span><b>${dday(r) || '-'}</b></a>`).join('');
  return h;
}

/** 타오바오: 예상 도착일·구매자 보호 기간이 없으므로 배송 대기·진행 목록과 환불 위주 */
function taobaoView(s, orders) {
  let h = '';
  if (s.customs && s.customs.count) h += `<div class="card amber"><div class="h"><span>한국 직배송 관세 한도 $${s.customs.limit} 주의</span><span>${s.customs.count}건</span></div></div>`;
  h += `<div class="grid">${kpi('배송 전', s.statusOrders.pending_ship + '건')}${kpi('배송 중', s.statusOrders.shipping + '건')}${kpi('환불 진행', s.refundCount.processing + '건')}</div>`;
  h += refundCard(s);
  const ids = new Set(), rows = [];
  for (const r of s.inProgress) if (!ids.has(r.orderId) && rows.length < 6) { ids.add(r.orderId); rows.push(r); }
  if (rows.length) h += '<h2>배송 대기·진행</h2>' + rows.map((r) => `<a class="ln" data-url="${esc(tbDetail(r.orderId))}"><span>${esc(r.title)}</span><b>${r.status === 'shipping' ? '배송 중' : '배송 전'}</b></a>`).join('');
  const est = AES.taobao.estimatedCount(orders);
  if (est) h += `<div class="muted" style="margin-top:8px;font-size:12px">위안 금액을 환율로 환산한 주문 ${est}건 (추정). 타오바오 주문 목록에서 새로고침하면 원화 결제액으로 바뀝니다.</div>`;
  return h;
}

/** 저장된 데이터 → { day, first(처음 보여 줄 사이트), ali: { n(배송 대기·진행), upd, html }, taobao: { … } } */
function popupView(ali, taobao, updateInfo) {
  const hasAli = Object.keys(ali.orders).length > 0, hasTb = Object.keys(taobao.orders).length > 0;
  const pending = (x) => x.statusOrders.pending_ship + x.statusOrders.shipping;
  const head = updateInfo && updateInfo.available
    ? `<div class="card amber"><div class="h"><span>새 버전 ${esc(updateInfo.latest)}</span><span>현재 ${esc(updateInfo.running)}</span></div></div>` : '';
  return {
    day: new Date().toDateString(), first: hasAli || !hasTb ? 'ali' : 'taobao',
    ali: { n: hasAli ? pending(ali.stats) : 0, upd: lastUpdated(ali.orders),
      html: head + (hasAli ? aliView(ali.stats, ali.settings) : empty('알리', '알리 주문 페이지에서 패널을 열고 "불러오기"를 누르세요')) },
    taobao: { n: hasTb ? pending(taobao.stats) : 0, upd: lastUpdated(taobao.orders),
      html: head + (hasTb ? taobaoView(taobao.stats, taobao.orders)
        : empty('타오바오', '타오바오 주문 목록에서 패널을 열고 "불러오기"를 누르세요')) }
  };
}
