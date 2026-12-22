// 표시 형식 (금액, 날짜, 배지). 패널과 팝업이 함께 쓴다
'use strict';
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Intl 형식 객체는 만드는 비용이 커서(건당 수십 µs) 옵션별로 한 번만 만든다
const cached = (make) => {
  const m = new Map();
  return (key) => { if (!m.has(key)) m.set(key, make(key)); return m.get(key); };
};
const currencyFmt = cached((currency) => new Intl.NumberFormat('ko-KR', { style: 'currency', currency }));
const plainFmt = new Intl.NumberFormat('ko-KR');
function money(amount, cur) {
  if (amount == null || !isFinite(amount)) return '-';
  try { return currencyFmt(cur || 'KRW').format(amount); }
  catch (_) { return plainFmt.format(Math.round(amount)) + (cur ? ' ' + cur : ''); }
}
const moneyMap = (m, primary) =>
  Object.entries(m || {}).filter(([, v]) => v)
    .sort((a, b) => (a[0] === primary ? -1 : b[0] === primary ? 1 : b[1] - a[1])).map(([c, v]) => money(v, c))
      .join(' + ') || '-';
const thisYear = (d) => d.getFullYear() === new Date().getFullYear();
const dayFmt = cached((withYear) => new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric',
  weekday: 'short', ...(withYear ? { year: '2-digit' } : {}) }));
const timeFmt = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
function fmtDate(iso, withYear) {
  const d = AES.fromISO(iso);
  if (!d) return '-';
  return dayFmt(!!withYear || !thisYear(d)).format(d) + (/T\d\d:\d\d/.test(iso) ? ' ' + timeFmt.format(d) : '');
}
const fmtShort = (iso) => {
  const d = AES.fromISO(iso);
  return d ? `${thisYear(d) ? '' : String(d.getFullYear()).slice(2) + '.'}${d.getMonth() + 1}.${d.getDate()}` : '-';
};
const dday = (r) =>
  (r.daysLeft == null ? '' : r.daysLeft > 0 ? `D-${r.daysLeft}` : r.daysLeft === 0 ? '오늘' : `${-r.daysLeft}일 지연`);
const etaLine = (r) =>
  `<div class="eta">${!r.etaEnd ? `<span class="muted">${r.detailTried ? '예상 배송일 없음' : '예상 배송일 미조회'}</span>`
  : `<span class="k">도착 예정</span><span>${esc(!r.etaStart || r.etaStart === r.etaEnd ? fmtDate(r.etaEnd)
    : `${fmtDate(r.etaStart)} ~ ${fmtDate(r.etaEnd)}`)}</span><span class="dd">${dday(r)}</span>`}</div>`;
const STATUS_BADGE = { pending_ship: ['배송 전', 'b-wait'], shipping: ['배송 중', 'b-ship'], delivered: ['배송 완료', 'b-done'],
  cancelled: ['취소', 'b-cancel'], refund: ['환불', 'b-cancel'], unpaid: ['결제대기', 'b-cancel'], event: ['이벤트', 'b-cancel'],
    unknown: ['?', 'b-cancel'] };
const badge = (s) => {
  const [t, c] = STATUS_BADGE[s] || STATUS_BADGE.unknown;
  return `<span class="badge ${c}">${t}</span>`;
};
