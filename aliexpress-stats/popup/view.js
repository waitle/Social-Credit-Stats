// 팝업에 보여 줄 내용. 팝업과 서비스 워커가 함께 쓴다: 서비스 워커가 데이터가 바뀔 때 미리 만들어 두면 팝업은 바로 그린다
// (주문이 많으면 저장소에서 읽는 데만 수백 ms 가 걸린다)
'use strict';
/** 저장된 주문·설정과 통계 (패널과 같은 기준). 저장 키는 알리는 그대로, 타오바오는 tb_ 접두사 */
async function loadSites() {
  const r = await chrome.storage.local.get(['orders', 'settings', 'tb_orders', 'tb_settings', 'updateInfo']);
  const site = (id, orders = {}, settings = {}) => ({ orders, settings, stats: AES.siteStats(id, orders, settings) });
  return { ali: site('ali', r.orders, r.settings), taobao: site('taobao', r.tb_orders, r.tb_settings), updateInfo: r.updateInfo };
}
const hasOrders = (x) => Object.keys(x.orders).length > 0;
const pendingOrders = (s) => s.statusOrders.pending_ship + s.statusOrders.shipping;

const head = (title, count) => `<div class="h"><span>${title}</span>${count}</div>`;
const card = (cls, title, count, body = '') => `<div class="card ${cls}">${head(title, `<span>${count}</span>`)}${body}</div>`;
const link = (site, r, value, origin) =>
  `<a class="ln" data-url="${esc(AES.orderUrl(site, r.orderId, origin))}"><span>${esc(r.title)}</span><b>${value}</b></a>`;
const shipGrid = (s, label, value) => `<div class="grid">${kpi('배송 전', s.statusOrders.pending_ship + '건')}` +
  `${kpi('배송 중', s.statusOrders.shipping + '건')}${kpi(label, value + '건')}</div>${refundCard(s)}`;

function refundCard(s) {
  const n = s.refundCount.processing; if (!n) return '';
  const est = s.refunds.some((r) => r.state === 'processing' && r.estimated) ? '약 ' : '';
  return `<div class="card">${head('잔여 환불 예정 금액', `<span class="muted">${n}건</span>`)}` +
    `<div class="big">${est}${esc(moneyMap(s.refundSum.processing, s.primary))}</div></div>`;
}

function aliView({ stats: s, settings }) {
  const row = (r, value) => link('ali', r, value, settings.lastOrigin);
  let h = '';
  if (s.protectSoon.length) h += card('red', '구매자 보호 기간 임박', s.protectSoon.length + '건',
    s.protectSoon.slice(0, 3).map((p) => row(p, protectLeft(p.daysLeft))).join(''));
  if (s.customs.count) h += card('amber', `관세 면세 한도 $${s.customs.limit} 주의`, s.customs.count + '건');
  const arrive7 = s.inProgress.filter((x) => x.daysLeft != null && x.daysLeft <= 7).map((x) => x.orderId);
  h += shipGrid(s, '7일 내 도착', new Set(arrive7).size);
  const soon = s.inProgress.filter((r) => r.etaEnd).slice(0, 6);
  if (soon.length) h += '<h2>도착 예정</h2>' + soon.map((r) => row(r, dday(r) || '-')).join('');
  return h;
}

/** 타오바오: 예상 도착일·구매자 보호 기간이 없으므로 배송 대기·진행 목록과 환불 위주 */
function taobaoView({ stats: s, orders }) {
  let h = '';
  if (s.customs.count) h += card('amber', `한국 직배송 관세 한도 $${s.customs.limit} 주의`, s.customs.count + '건');
  h += shipGrid(s, '환불 진행', s.refundCount.processing);
  const firstOfOrder = (r, i) => s.inProgress.findIndex((x) => x.orderId === r.orderId) === i;
  const rows = s.inProgress.filter(firstOfOrder).slice(0, 6);
  if (rows.length) h += '<h2>배송 대기·진행</h2>' +
    rows.map((r) => link('taobao', r, r.status === 'shipping' ? '배송 중' : '배송 전')).join('');
  const est = AES.taobao.estimatedCount(orders);
  if (est) h += `<div class="muted" style="margin-top:8px;font-size:12px">위안 금액을 환율로 환산한 주문 ${est}건 (추정). 타오바오 주문 목록에서 새로고침하면 원화 결제액으로 바뀝니다.</div>`;
  return h;
}

/** loadSites 결과 → { day, first(처음 보여 줄 사이트), ali: { n(배송 대기·진행), upd, html }, taobao: { … } } */
function popupView({ ali, taobao, updateInfo }) {
  const news = updateInfo && updateInfo.available
    ? card('amber', `새 버전 ${esc(updateInfo.latest)}`, `현재 ${esc(updateInfo.running)}`) : '';
  const view = (x, body, name, page) => ({
    n: pendingOrders(x.stats), upd: Math.max(0, ...Object.values(x.orders).map((o) => o.updated || 0)),
    html: news + (hasOrders(x) ? body(x) : `<div class="empty">아직 수집된 ${name} 주문이 없습니다<br>` +
      `<span style="font-size:12px">${page}에서 패널을 열고 "불러오기"를 누르세요</span></div>`)
  });
  return {
    day: new Date().toDateString(), first: hasOrders(ali) || !hasOrders(taobao) ? 'ali' : 'taobao',
    ali: view(ali, aliView, '알리', '알리 주문 페이지'), taobao: view(taobao, taobaoView, '타오바오', '타오바오 주문 목록')
  };
}
