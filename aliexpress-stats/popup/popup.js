// 툴바 팝업: 저장된 데이터만으로 요약 (주문 페이지를 열지 않는다)
// 상단 전환 버튼으로 알리 / 타오바오 중 하나만 보여 주고(사이트별 차이는 AES.SITES), 마지막으로 본 사이트를 기억한다.
'use strict';
const $ = (id) => document.getElementById(id);
const SITE_KEY = 'aesPopupSite';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v, cur) => { try { return new Intl.NumberFormat('ko-KR', { style: 'currency', currency: cur || 'KRW' }).format(v); } catch (_) { return `${Math.round(v)} ${cur}`; } };
const moneyMap = (m, primary) => Object.entries(m || {}).filter(([, v]) => v).sort((a, b) => (a[0] === primary ? -1 : b[0] === primary ? 1 : b[1] - a[1])).map(([c, v]) => money(v, c)).join(' + ') || '-';
const dday = (r) => (r.daysLeft == null ? '' : r.daysLeft > 0 ? `D-${r.daysLeft}` : r.daysLeft === 0 ? '오늘' : `${-r.daysLeft}일 지연`);
const kpi = (l, v, cls) => `<div class="kpi"><div class="l">${l}</div><div class="v ${cls || ''}">${v}</div></div>`;
const card = (cls, a, b, body) => `<div class="card ${cls}"><div class="h"><span>${a}</span><span>${b}</span></div>${body || ''}</div>`;
const line = (url, title, right) => `<a class="ln" data-url="${esc(url)}"><span>${esc(title)}</span><b>${right}</b></a>`;
const fmtUpd = (t) => (t ? new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
let site = null;                                     // 'ali' | 'taobao' (처음 그릴 때 정한다)
const savedSite = () => { try { const v = localStorage.getItem(SITE_KEY); return AES.SITES[v] ? v : null; } catch (_) { return null; } };

/** 경고 카드 + 3개 지표(결제액·배송 대기·진행·경고) + 잔여 환불 + 도착 예정(알리) / 배송 대기·진행(타오바오, 예상 도착일이 없음) */
function view(S, { stats: s, orders, settings }) {
  const tb = S.id === 'taobao', url = (id) => S.detailUrl(id, settings), so = s.statusOrders;
  const warns = s.protectSoon.length + (s.customs ? s.customs.count : 0);
  let h = '';
  if (s.protectSoon.length) h += card('red', '구매자 보호 기간 임박', s.protectSoon.length + '건', s.protectSoon.slice(0, 3).map((p) => line(url(p.orderId), p.title, p.daysLeft <= 0 ? '오늘 종료' : 'D-' + p.daysLeft)).join(''));
  if (s.customs && s.customs.count) h += card('amber', `${tb ? '한국 직배송 관세' : '관세 면세'} 한도 $${s.customs.limit} 주의`, s.customs.count + '건');
  h += `<div class="grid">${kpi('총 결제액', esc(moneyMap(s.spent, s.primary)), 'sm')}${kpi('배송 대기·진행', so.pending_ship + so.shipping + '건')}${kpi('경고', warns + '건', warns ? 'red' : '')}</div>`;
  h += `<div class="muted small note">배송 전 ${so.pending_ship} · 배송 중 ${so.shipping}${tb ? '' : ` · 7일 내 도착 ${new Set(s.inProgress.filter((x) => x.daysLeft != null && x.daysLeft <= 7).map((x) => x.orderId)).size}`} · 환불 진행 ${s.refundCount.processing}</div>`;
  if (s.refundCount.processing) {
    const est = s.refunds.some((r) => r.state === 'processing' && r.estimated) ? '약 ' : '';
    h += card('', '잔여 환불 예정 금액', `<span class="muted">${s.refundCount.processing}건</span>`, `<div class="big">${est}${esc(moneyMap(s.refundSum.processing, s.primary))}</div>`);
  }
  const ids = new Set(), rows = s.inProgress.filter((r) => (tb || r.etaEnd) && !ids.has(r.orderId) && ids.add(r.orderId)).slice(0, 6);
  if (rows.length) h += `<h2>${tb ? '배송 대기·진행' : '도착 예정'}</h2>` + rows.map((r) => line(url(r.orderId), r.title, tb ? (r.status === 'shipping' ? '배송 중' : '배송 전') : dday(r) || '-')).join('');
  const est = tb && AES.taobao.estimatedCount(orders);
  if (est) h += `<div class="muted small note">위안 금액을 환율로 환산한 주문 ${est}건 (추정). 타오바오 주문 목록에서 새로고침하면 원화 결제액으로 바뀝니다.</div>`;
  return h;
}

async function draw() {
  const keys = Object.values(AES.SITES).flatMap((S) => [S.keys.orders, S.keys.settings]);
  const r = await chrome.storage.local.get([...keys, 'updateInfo']), up = r.updateInfo;
  const data = {};
  for (const S of Object.values(AES.SITES)) {
    const orders = r[S.keys.orders] || {}, settings = r[S.keys.settings] || {};
    data[S.id] = { orders, settings: r.settings || {}, has: Object.keys(orders).length > 0, stats: AES.computeStats(orders, S.statsOptions(settings, orders)) };
  }
  if (!site) site = savedSite() || (data.ali.has || !data.taobao.has ? 'ali' : 'taobao');
  const S = AES.SITES[site], d = data[site];
  for (const b of document.querySelectorAll('.site button')) {   // 전환 버튼: 각 사이트의 배송 대기·진행 건수
    const x = data[b.dataset.site], n = x.stats.statusOrders.pending_ship + x.stats.statusOrders.shipping, on = b.dataset.site === site;
    b.innerHTML = AES.SITES[b.dataset.site].name + (x.has && n ? `<b>${n}</b>` : '');
    b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on));
  }
  document.body.style.setProperty('--ac', matchMedia('(prefers-color-scheme: dark)').matches ? S.accentDark : S.accent);
  $('upd').textContent = fmtUpd(Math.max(0, ...Object.values(d.orders).map((o) => o.updated || 0)));
  $('open').textContent = `${S.name} 주문`;
  $('refresh').hidden = site !== 'ali';                // 백그라운드 갱신은 알리 주문 페이지만 지원
  const h = up && up.available ? card('amber', `새 버전 ${esc(up.latest)}`, `현재 ${esc(up.running)}`) : '';
  $('body').innerHTML = h + (d.has ? view(S, d) : `<div class="empty">아직 수집된 ${S.name} 주문이 없습니다<br><span class="small">${S.name} 주문 페이지에서 패널을 열고 "불러오기"를 누르세요</span></div>`);
}

document.addEventListener('click', (e) => {
  const sb = e.target.closest('.site button');
  if (sb) { if (sb.dataset.site !== site) { site = sb.dataset.site; try { localStorage.setItem(SITE_KEY, site); } catch (_) {} $('status').textContent = ''; draw(); } return; }
  const a = e.target.closest('[data-url]');
  if (a) { chrome.tabs.create({ url: a.dataset.url }); window.close(); }
});
$('open').onclick = async () => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  chrome.tabs.create({ url: AES.SITES[site].listUrl(settings) });
  window.close();
};
$('refresh').onclick = async () => {
  $('refresh').disabled = true;
  $('status').textContent = '백그라운드 탭에서 갱신 중…';
  const r = await chrome.runtime.sendMessage({ type: 'refreshNow' });
  const msg = { done: '갱신 완료', busy: '이미 갱신 중입니다', 'no-window': '브라우저 창이 없습니다', timeout: '시간 초과', 'no-tab': '탭을 열 수 없습니다' };
  $('status').textContent = msg[r && r.result] || '갱신 실패';
  $('refresh').disabled = false;
  draw();
};
$('opts').onclick = () => chrome.runtime.openOptionsPage();
chrome.storage.onChanged.addListener((c) => { if (c.orders || c.tb_orders || c.updateInfo) draw(); });
draw();
