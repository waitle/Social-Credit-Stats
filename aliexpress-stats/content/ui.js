// 패널 UI (스타일, 화면, 이벤트) + 내보내기 (CSV, 디버그, 백업 파일)
'use strict';
let host = null, root = null, panel = null, fab = null;
const CSS = `
:host{all:initial}*{box-sizing:border-box}.w{--bg:#fff;--fg:#1d1d1f;--mu:#6b7280;--bd:#e5e7eb;--card:#f7f7f9;--ac:#e62e2e;--red:#e62e2e;--ac2:#2563eb;--ok:#16a34a;--wa:#d97706;font:13px/1.45 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",Roboto,sans-serif;color:var(--fg)}.w.taobao{--ac:#ff5000}
@media(prefers-color-scheme:dark){.w{--bg:#18181b;--fg:#f4f4f5;--mu:#a1a1aa;--bd:#33333a;--card:#232328;--ac:#ff5a5a;--red:#ff5a5a;--ac2:#60a5fa;--ok:#4ade80;--wa:#fbbf24}.w.taobao{--ac:#ff7a33}}.fab{position:fixed;right:18px;bottom:18px;background:var(--ac);color:#fff;border:0;border-radius:999px;padding:11px 16px;font:600 13px inherit;font-family:inherit;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.28)}.fab:hover{filter:brightness(1.08)}
.panel{position:fixed;top:0;right:0;height:100vh;width:min(470px,100vw);background:var(--bg);border-left:1px solid var(--bd);box-shadow:-8px 0 30px rgba(0,0,0,.18);display:flex;flex-direction:column;transform:translateX(105%);transition:transform .22s ease}.panel.open{transform:none}header{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--bd)}header h1{font-size:15px;margin:0;flex:1}
.x{background:none;border:0;font-size:20px;color:var(--mu);cursor:pointer;line-height:1}.tabs{display:flex;border-bottom:1px solid var(--bd)}.tab{flex:1;padding:9px 4px;background:none;border:0;border-bottom:2px solid transparent;color:var(--mu);font:inherit;cursor:pointer}.tab.on{color:var(--ac);border-color:var(--ac);font-weight:600}.body{flex:1;overflow:auto;padding:14px}
.tools{display:flex;flex-wrap:wrap;gap:6px;padding:10px 14px;border-top:1px solid var(--bd);background:var(--card);align-items:center}.tools .main,.tools .more{display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1 1 100%}.tools .more{gap:8px 12px;padding:10px 0 2px;border-top:1px solid var(--bd)}.tools .more .sep{flex:1 1 100%;height:0}button.b{font:inherit;padding:6px 10px;border:1px solid var(--bd);background:var(--bg);color:var(--fg);border-radius:8px;cursor:pointer}
button.b:hover{border-color:var(--ac)}button.b.pri{background:var(--ac);border-color:var(--ac);color:#fff}button.b.ghost{border-color:transparent;background:none;color:var(--mu)}.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}.mini{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:8px}.mini .v{font-size:16px}.kpi{background:var(--card);border-radius:10px;padding:10px 12px}.kpi .v{font-size:18px;font-weight:700;margin-top:2px;word-break:keep-all}
.kpi.hl .v{color:var(--ac)}.kpi.ok .v{color:var(--ok)}.kpi .l,.kpi .s,.sum .l,.sum .s{color:var(--mu);font-size:11px}.kpi .s,.sum .s{margin-top:2px}.sum{display:grid;grid-template-columns:1.5fr 1fr;gap:1px;background:var(--bd);border-radius:10px;overflow:hidden;margin-bottom:14px}.sum>div{background:var(--card);padding:12px 14px}.sum .v{font-weight:700;margin-top:2px;font-variant-numeric:tabular-nums}.sum .big{font-size:22px;color:var(--ac)}
a.row,a.rf{color:inherit;text-decoration:none;margin:0 -8px;padding-left:8px;padding-right:8px;border-radius:8px}a.row:hover,a.rf:hover{background:var(--card)}.seg{display:flex;gap:6px;margin-bottom:6px}.seg button{flex:1;padding:6px 4px;border:1px solid var(--bd);background:var(--bg);color:var(--mu);border-radius:8px;font:inherit;cursor:pointer}.seg button.on{background:var(--card);color:var(--fg);border-color:var(--ac);font-weight:600}.row,.rf{padding:12px 0;border-bottom:1px solid var(--bd)}
.row{display:flex;gap:12px}.rf{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:12px;align-items:center}.row img,.row .ph,.rf img,.rf .ph{width:52px;height:52px;object-fit:cover;border-radius:8px;background:var(--card);flex:none}.rf img,.rf .ph{width:44px;height:44px}.m{flex:1;min-width:0}.ti{font-weight:500;color:inherit;text-decoration:none;overflow:hidden}.row .ti{line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.rf .ti{display:block;white-space:nowrap;text-overflow:ellipsis}.trn{font-size:12px;color:var(--mu);line-height:1.3;margin-top:2px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.row .sub{color:var(--mu);font-size:12px;margin-top:4px}.rf .sub{display:flex;align-items:center;gap:6px;margin-top:4px}.sub.pay{margin-top:2px;font-size:12px}
.rf .amt{font-size:15px;font-weight:700;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.rf .amt.p{color:var(--wa)}.rf .amt.d{color:var(--ok)}.rf .amt.n{color:var(--mu);font-weight:400}.eta{display:flex;align-items:baseline;gap:6px;margin-top:4px}.row .eta{font-weight:600}.eta .k{color:var(--mu);font-size:12px;font-weight:400}.eta .dd{margin-left:auto}.dd{color:var(--red);margin-left:6px;font-weight:700}.muted{color:var(--mu);font-weight:400}
h2{font-size:13px;margin:16px 0 8px}.bar{display:grid;grid-template-columns:140px 1fr auto;align-items:center;gap:8px;margin:5px 0}.bar .t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bar .tr{height:10px;background:var(--card);border-radius:5px;overflow:hidden}.bar .f{height:100%;background:var(--ac2);border-radius:5px}.bar .n{color:var(--mu);font-size:12px;text-align:right;min-width:36px}.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{background:var(--card);border-radius:999px;padding:3px 10px;font-size:12px}.chip b{color:var(--ac)}.badge,.tag{display:inline-block;font-size:11px;font-weight:600;padding:1px 7px;border-radius:999px;margin-right:4px}.b-wait{background:#fef3c7;color:#92400e}.b-ship,.tag.blue{background:#dbeafe;color:#1e40af}.b-done{background:#dcfce7;color:#166534}.b-cancel{background:#e5e7eb;color:#374151}.tag{padding:1px 6px;border-radius:6px;background:var(--card);color:var(--mu);margin:0 0 0 6px}
.tag.red{background:#fee2e2;color:#b91c1c}.empty{text-align:center;color:var(--mu);padding:40px 10px;line-height:1.7}input.s{width:100%;padding:7px 10px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);color:var(--fg);font:inherit;margin-bottom:8px}.note{color:var(--mu);font-size:11.5px;margin-top:8px}.prog{color:var(--ac2);font-size:12px;flex:1 1 100%}.prog.warn{color:var(--wa)}@keyframes aes-spin{to{transform:rotate(360deg)}}@keyframes aes-slide{0%{left:-40%}100%{left:100%}}
.spin,.fab.busy::before{display:inline-block;width:11px;height:11px;border:2px solid var(--bd);border-top-color:currentColor;border-radius:50%;animation:aes-spin .9s linear infinite;vertical-align:-2px;margin-right:6px}.fab.busy::before{content:'';border-color:rgba(255,255,255,.4);border-top-color:#fff;margin-right:8px}.lbar{height:2px;position:relative;overflow:hidden;flex:none}.lbar.on{background:var(--card)}
.lbar.on::after{content:'';position:absolute;top:0;bottom:0;width:40%;background:var(--ac2);border-radius:2px;animation:aes-slide 1.4s ease-in-out infinite;animation-delay:var(--d,0ms)}@media (prefers-reduced-motion:reduce){.spin,.lbar.on::after,.fab.busy::before{animation-duration:3.5s}}label.st{display:flex;align-items:center;gap:6px;color:var(--mu);font-size:12px}
label.st select,label.st input,.prow select{padding:3px 6px;border:1px solid var(--bd);border-radius:6px;background:var(--bg);color:var(--fg);font:inherit}label.st input{width:70px}.alert{border-radius:10px;padding:10px 12px;margin-bottom:10px;background:var(--card)}.alert .h{display:flex;justify-content:space-between;font-weight:600;font-size:12.5px;margin-bottom:2px}.alert.red .h{color:var(--red)}.alert.amber .h{color:var(--wa)}.alert button.b{margin-top:6px}.alert a b{flex:none}
.alert a,.alert .ln{display:flex;justify-content:space-between;gap:8px;color:inherit;text-decoration:none;font-size:12px;padding:4px 0}.alert a span:first-child,.alert .ln span:first-child{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;min-width:0}.grp{border:1px solid var(--bd);border-radius:10px;padding:8px 10px;margin:0 0 8px;background:var(--card)}.grp .gh{display:flex;justify-content:space-between;gap:8px;font-size:12px;font-weight:600}
.grp .gh span:last-child{color:var(--mu);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.grp a{display:block;font-size:12px;color:var(--fg);text-decoration:none;padding:3px 0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.grp a:hover,.trk .tk:hover{text-decoration:underline}.trk{color:var(--mu);font-size:12px;margin-top:4px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.trk .tk{color:var(--ac2);cursor:pointer}
.prow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center;border-bottom:1px solid var(--bd)}.prow a.row{border-bottom:0}.prow select{font-size:11.5px;max-width:118px;padding:3px 4px;color:var(--mu)}.prow select.ed{color:var(--fg);border-color:var(--ac2)}
`;

function initUI() {   // 패널(shadow DOM) 생성 + 이벤트 연결
  host = Object.assign(document.createElement('div'), { id: 'aes-host' }); host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;top:0;right:0;';
  root = host.attachShadow({ mode: 'open' });
  (document.body || document.documentElement).appendChild(host);
  if (!document.body) document.addEventListener('DOMContentLoaded', () => document.body.appendChild(host));
  root.innerHTML = `<style>${CSS}</style><div class="w ${SITE.id}"><button class="fab" data-act="toggle">${SITE.name} 통계</button><div class="panel" id="p"></div></div>`;
  panel = root.getElementById('p'); fab = root.querySelector('.fab'); bindEvents();
}
// 드롭다운(<select>)이 열려 있을 때 다시 그리면 목록이 닫히므로, 선택 칸에 포커스가 있는 동안은 갱신을 미뤘다가 포커스가 빠지면 반영한다
let renderQueued = false, renderDeferred = false;
function scheduleRender() { if (!renderQueued) { renderQueued = true; setTimeout(() => { renderQueued = false; render(); }, 250); } }
function render() { trKick(); if (root && root.activeElement && root.activeElement.tagName === 'SELECT') renderDeferred = true; else renderNow(); }

const olink = (id, inner, cls, tip) => `<a${cls ? ` class="${cls}"` : ''} href="${esc(orderPageUrl(id))}" target="_blank" rel="noopener"${tip ? ` title="${esc(tip)}"` : ''}>${inner}</a>`;
const thumb = (src) => (src && state.settings.thumbs !== false ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '<div class="ph"></div>');
const itemRow = (id, img, title, subs, cls = 'row', tip = '주문 상세 열기', tail = '') => olink(id, `${thumb(img)}<div class="m">${tiDiv(title)}${subs}</div>${tail}`, cls, tip);
const kpi = (l, v, s, cls = '') => `<div class="kpi ${cls}"><div class="l">${l}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
const card = (cls, title, count, rows) => `<div class="alert ${cls}"><div class="h"><span>${title}</span>${count != null ? `<span>${count}건</span>` : ''}</div>${rows}</div>`;
const alertLink = (id, text, val) => olink(id, `<span>${esc(text)}</span><b>${val}</b>`);
const btn = (act, text, cls = '', tip = '', extra = '') => `<button class="b ${cls}" data-act="${act}"${tip ? ` title="${tip}"` : ''}${extra}>${text}</button>`;
const tag = (text, tip, cls = '') => `<span class="tag ${cls}"${tip ? ` title="${esc(tip)}"` : ''}>${text}</span>`;
const note = (text) => `<div class="note" style="margin:-6px 0 12px;color:var(--wa)">${text}</div>`;
const emptyView = (t = '수집된 주문이 없습니다') => `<div class="empty">${t}</div>`;
const barList = (items, labelFn, valFn, fmt) => { const max = Math.max(1, ...items.map(valFn)); return items.map((it) => `<div class="bar"><div class="t" title="${esc(labelFn(it))}">${esc(labelFn(it))}</div><div class="tr"><div class="f" style="width:${Math.max(2, valFn(it) / max * 100)}%"></div></div><div class="n">${fmt(it)}</div></div>`).join(''); };
const protectWarn = () => (state.settings.protectDays != null ? state.settings.protectDays : 7);
const protectTag = (r) => (r.protectDaysLeft == null ? '' : tag(`보호 ${r.protectDaysLeft <= 0 ? '종료' : 'D-' + r.protectDaysLeft}`, `구매자 보호 기간 종료 ${fmtShort(r.protectEnd)}`, r.protectDaysLeft <= protectWarn() ? 'red' : ''));
/** 운송장: 번호를 누르면 17TRACK 조회를 새 탭으로 (추가 권한 없음, 주문 줄 링크 안이라 <a> 대신 data-track 위임) + 최신 배송 이벤트 */
function trackLine(t) {
  if (!t) return '';
  const no = t.no ? `<span class="tk" data-track="${esc(t.no)}" title="17TRACK 에서 배송 조회">${esc(t.no)}</span>` : '';
  const head = [t.carrier ? esc(t.carrier) : '', no].filter(Boolean).join(' '), last = t.last ? esc(t.last.time ? `${t.last.text} (${fmtShort(t.last.time)})` : t.last.text) : '';
  return `<div class="trk">${[head, last].filter(Boolean).join(' · ')}</div>`;
}
const CAT_NAMES = () => AES.CATEGORIES.map((c) => c[0]).concat('기타');
const catOptions = (cur, edited) => `<option value="">${edited ? '자동 분류' : esc(cur)}</option>` + CAT_NAMES().map((n) => `<option value="${esc(n)}" ${edited && n === cur ? 'selected' : ''}>${esc(n)}</option>`).join('');

const countsBanner = (c = state.counts) => (c ? `<div class="grid">${kpi('알리 집계 · 배송 중', c.shipped + '건')}${kpi('알리 집계 · 배송 전', c.processing + '건', c.unpaid ? `결제 대기 ${c.unpaid}건` : '')}</div>` : '');
const loadedNote = (s, c = state.counts, target = c && c.shipped + c.processing, have = s.statusOrders.shipping + s.statusOrders.pending_ship) => (c && have < target ? note(`배송 대기·진행 ${target}건 중 ${have}건만 불러옴`) : '');
function alertsView(s, c = s.customs, h = state.settings.health) {
  return (s.protectSoon.length ? card('red', '구매자 보호 기간 임박', s.protectSoon.length, s.protectSoon.slice(0, 4).map((p) => alertLink(p.orderId, p.title, p.daysLeft <= 0 ? '오늘 종료' : 'D-' + p.daysLeft)).join('')) : '')
    + (c && c.count ? card('amber', `관세 면세 한도 $${c.limit} 주의`, c.count, c.single.slice(0, 3).map((x) => alertLink(x.orderId, x.title, `$${x.usd.toFixed(0)}`)).join('')
      + c.groups.slice(0, 3).map((g) => alertLink(g.orderIds[0], `${g.store} · ${fmtShort(g.date)} 주문 ${g.orderIds.length}건 합계`, `$${g.usd.toFixed(0)}`)).join('')) : '')
    + (h && h.flag ? card('amber', '알리 페이지 구조가 바뀐 것 같습니다', null, `<div class="ln"><span>${esc(h.flag)}</span></div>${btn('debug', '디버그 파일 내보내기')}`) : '');
}
function refundBanner(s) {
  const c = s.refundCount; if (!c.processing && !c.done) return '';
  const est = (st) => (s.refunds.some((r) => r.state === st && r.estimated) ? '약 ' : '');   // 환율로 환산한 금액이 섞여 있으면
  return `<div class="sum"><div><div class="l">잔여 환불 예정 금액</div><div class="v big">${c.processing ? est('processing') + esc(moneyMap(s.refundSum.processing, s.primary)) : '없음'}</div><div class="s">${c.processing ? `진행 중 ${c.processing}건` : '진행 중인 환불 없음'}</div></div>
    <div><div class="l">환불 완료</div><div class="v">${c.done ? est('done') + esc(moneyMap(s.refundSum.done, s.primary)) : '-'}</div><div class="s">${c.done}건</div></div></div>`;
}
function viewSummary(s) {
  if (!s.totalOrders) return countsBanner() + emptyView();
  const d = s.delivery, p = s.primary;
  const diff = d && d.etaCount ? (d.etaDiffAvg < -0.5 ? `${Math.abs(d.etaDiffAvg).toFixed(1)}일 빠름` : d.etaDiffAvg > 0.5 ? `${d.etaDiffAvg.toFixed(1)}일 늦음` : '예상대로') : '-';
  return countsBanner() + loadedNote(s) + alertsView(s) + tbNote() + trNote()
    + `<div class="grid">${kpi('구매한 상품', s.itemCount + '개', `주문 ${s.orderCount}건`)}${kpi('총 결제액', esc(moneyMap(s.spent, p)), `주문당 ${s.primaryOrders ? esc(money((s.spent[p] || 0) / s.primaryOrders, p)) : '-'}`)}`
    + `${kpi('받은 할인', esc(moneyMap(s.discount, p)), s.discountOrders ? `${s.discountOrders}건` : '없음', 'ok')}${kpi('배송 대기·진행', s.inProgressItems + '개', `배송 전 ${s.pendingItems} · 배송 중 ${s.shippingItems}`)}</div>`
    + refundBanner(s) + `<h2>주로 산 품목</h2>${barList(s.categories.slice(0, 8), (c) => c.name, (c) => c.count, (c) => c.count + '개')}`
    + (s.keywords.length ? `<h2>자주 나온 키워드</h2><div class="chips">${s.keywords.slice(0, 16).map((k) => `<span class="chip">${esc(k.word)} <b>${k.count}</b></span>`).join('')}</div>` : '')
    + (s.monthly.length ? `<h2>월별 결제액 (${s.monthly.length}개월)</h2>${barList(s.monthly, (m) => m.month, (m) => m.spend, (m) => esc(money(m.spend, p)))}` : '')
    + (s.stores.length ? `<h2>자주 산 상점</h2>${barList(s.stores.slice(0, 6), (x) => x.name, (x) => x.orders, (x) => x.orders + '건')}` : '')
    + (d && d.count ? `<h2>실제 배송 소요일 (${d.count}건)</h2><div class="mini">${kpi('평균', d.avgDays.toFixed(1) + '일')}${kpi('중앙값', d.medianDays + '일')}${kpi('예상일 대비', diff)}</div>`
      + (d.byStore.length ? barList(d.byStore, (x) => x.name, (x) => x.avgDays, (x) => x.avgDays.toFixed(1) + '일') : '') : '');
}
function viewShipping(s) {
  const f = state.shipFilter || 'all', cnt = { all: s.inProgressItems + s.deliveredItems, pending_ship: s.pendingItems, shipping: s.shippingItems, delivered: s.deliveredItems };
  const head = countsBanner() + loadedNote(s) + `<div class="seg">${[['all', '전체'], ['pending_ship', '배송 전'], ['shipping', '배송 중'], ['delivered', '배송 완료']].map(([k, t]) => `<button data-ship="${k}" class="${f === k ? 'on' : ''}">${t} ${cnt[k]}</button>`).join('')}</div>`;
  // 같은 운송장 번호로 함께 오는 주문 묶음 (필터가 있으면 그 상태의 상품이 든 묶음만)
  const gs = (s.shipGroups || []).map((g) => ({ ...g, members: g.members.filter((m) => f === 'all' || m.status === f) })).filter((g) => g.members.length);
  const groups = gs.length ? `<h2>합배송 ${gs.length}묶음</h2>` + gs.map((g) => `<div class="grp"><div class="gh"><span>주문 ${g.orderIds.length}건 · ${g.members.length}개 상품</span><span>${esc([g.carrier, g.no].filter(Boolean).join(' '))}</span></div>${g.members.map((m) => olink(m.orderId, esc(m.title), '', m.title)).join('')}</div>`).join('') : '';
  const rows = [...s.inProgress, ...s.delivered].filter((r) => f === 'all' || r.status === f);
  if (!rows.length) return head + groups + (s.totalOrders ? emptyView('해당하는 주문이 없습니다') : emptyView());
  return head + groups + rows.map((r) => itemRow(r.orderId, r.image, r.title, `<div class="sub">${badge(r.status)}${r.qty > 1 ? `${r.qty}개 · ` : ''}주문일 ${fmtDate(r.orderDate)}`
    + (r.awaitingConfirm ? tag('수령 확인 대기', "배송 조회상 도착했지만 아직 '배송 완료 확인'을 누르지 않은 주문", 'blue') : '') + (r.groupSize ? tag(`합배송 ${r.groupSize}건`, '같은 운송장으로 함께 오는 주문', 'blue') : '')
    + (r.payment ? tag(esc(r.payment), '결제수단') : '') + protectTag(r) + (r.deliveredAt ? ` · 도착 ${fmtShort(r.deliveredAt)}` : '') + `</div>${r.status === 'delivered' ? '' : etaLine(r)}${trackLine(r.track)}`)).join('');
}
const REFUND_BADGE = { processing: ['환불 진행 중', 'b-wait', 'p'], done: ['환불 완료', 'b-done', 'd'], none: ['환불 없음', 'b-cancel', 'n'] };
const AMT_SRC = { shown: `${SITE.name}가 표시한 환불 금액`, paid: '실제 결제한 총 금액 기준', item: '환불된 상품의 결제 금액 기준', list: '상품 표시가 기준' };
function viewRefunds(s) {
  if (!s.refunds.length) return emptyView('취소·환불된 주문이 없습니다');
  return refundBanner(s) + s.refunds.map((r) => {
    const [t, cls, ac] = REFUND_BADGE[r.state], amt = r.state !== 'none' && r.amount ? (r.estimated ? '약 ' : '') + esc(money(r.amount.amount, r.amount.currency || s.primary)) : '—';
    const tip = [AMT_SRC[r.amountSrc] || '', r.estimated ? '환율로 환산한 추정 금액' : '', '클릭하면 주문 상세 열기'].filter(Boolean).join(' · ');
    // "환불 없음"에는 환불 정보를 못 읽은 주문도 들어가므로 툴팁으로 범위를 알린다
    return itemRow(r.orderId, r.image, r.title, `<div class="sub"><span class="badge ${cls}" style="margin:0"${r.state === 'none' ? ' title="결제 전 취소, 환불 요청 종료(거절·철회), 또는 환불 정보를 찾지 못한 주문"' : ''}>${t}</span>`
      + (r.partial ? '<span class="tag" title="주문의 일부 상품만 환불됨. 나머지 상품은 구매 내역과 결제액에 그대로 포함">일부 상품</span>' : '') + `<span class="muted">${fmtShort(r.date)}</span></div>`
      + `<div class="sub pay">${r.payment ? `결제수단 <b>${esc(r.payment)}</b>` : '<span class="muted">결제수단 확인 전</span>'}</div>`, 'rf', tip, `<div class="amt ${ac}">${amt}</div>`);
  }).join('');
}
function viewPurchases(s) {
  if (!s.purchases.length) return emptyView();
  const q = state.filter.trim().toLowerCase(), rows = s.purchases.filter((p) => !q || p.title.toLowerCase().includes(q) || p.category.includes(q));
  return `<input class="s" data-input="filter" placeholder="상품명·분류 검색" value="${esc(state.filter)}">` + rows.slice(0, 300).map((p) => `<div class="prow">`
    + itemRow(p.orderId, p.image, p.title, `<div class="sub">${badge(p.status)}${fmtDate(p.date, true)}</div><div class="sub">${p.price ? esc(money(p.price.amount, p.price.currency || s.primary)) : '-'}${p.qty > 1 ? ` × ${p.qty}` : ''}</div>`)
    + `<select data-cat="${esc(p.catKey)}" class="${p.catEdited ? 'ed' : ''}" title="분류 변경">${catOptions(p.category, p.catEdited)}</select></div>`).join('') + (rows.length > 300 ? `<div class="note">${rows.length}개 중 300개 표시</div>` : '');
}
const VIEWS = { summary: viewSummary, shipping: viewShipping, refunds: viewRefunds, purchases: viewPurchases };
const computeNow = () => AES.computeStats(state.orders, SITE.statsOptions(state.settings, state.orders, { since: cutoffOf(state.settings.period || '1w') }));
const chk = (k, on, label, tip) => `<label class="st"${tip ? ` title="${tip}"` : ''}><input type="checkbox" data-input="${k}" ${on ? 'checked' : ''} style="width:auto"> ${label}</label>`;
const numIn = (k, label, tip, attrs, val) => `<label class="st" title="${tip}">${label} <input type="number" ${attrs} value="${val}" data-input="${k}"></label>`;
function renderNow() {
  if (!panel) return;                              // 백그라운드 갱신 탭에는 패널이 없다
  const s = state.stats = computeNow(), st = state.settings;
  const tabs = [['summary', '요약'], ['shipping', `배송 현황${s.inProgress.length ? ` (${s.inProgressItems})` : ''}`], ['refunds', `취소·환불${s.refunds.length ? ` (${s.refunds.length})` : ''}`], ['purchases', '구매 내역']];
  const keepScroll = panel.querySelector('.body') ? panel.querySelector('.body').scrollTop : 0, fe = root.activeElement && root.activeElement.dataset && root.activeElement.dataset.input ? root.activeElement : null;   // 다시 그려도 입력 중이던 칸의 포커스·값·커서를 유지
  let sel = null; try { sel = fe ? [fe.selectionStart, fe.selectionEnd] : null; } catch (_) {}
  const busy = !!(state.loading || state.detail), phase = (ms) => `${-Math.round(performance.now() % ms)}ms`;   // 다시 그려도 애니메이션이 끊기지 않도록 위상을 이어 준다
  const spin = `<i class="spin" style="animation-delay:${phase(900)}"></i>`, period = st.period || '1w', label = esc(periodInfo(period)[1]), rs = st.resume, covered = coversCutoff(cutoffOf(period));
  const resumable = !state.loading && !!(rs && rs.oldest) && !covered, [fxIn, fxLabel, fxTip, fxAttrs, fxKey, fxAuto] = SITE.fx;
  panel.className = 'panel' + (state.open ? ' open' : '');
  panel.innerHTML = `<header><h1>${SITE.name} 주문 통계</h1><button class="x" data-act="toggle" title="닫기">×</button></header><div class="lbar ${busy ? 'on' : ''}" style="--d:${phase(1400)}"></div>
    <div class="tabs">${tabs.map(([k, t]) => `<button class="tab ${state.tab === k ? 'on' : ''}" data-tab="${k}">${t}</button>`).join('')}</div><div class="body">${(VIEWS[state.tab] || viewPurchases)(s)}</div>
    <div class="tools">${state.progress ? `<div class="prog ${state.paused ? 'warn' : ''}">${state.loading ? spin : ''}${esc(state.progress)}</div>` : ''}${state.progressDetail ? `<div class="prog">${state.detail ? spin : ''}${esc(state.progressDetail)}</div>` : ''}
      ${!state.loading && !covered ? `<div class="prog warn">${resumable ? `${label} 내역을 ${esc(rs.oldest)}까지 불러왔습니다` : `${label} 내역을 아직 불러오지 않았습니다`}</div>` : ''}
      <div class="main"><label class="st">기간 <select data-input="period">${PERIODS.map((p) => `<option value="${p[0]}" ${period === p[0] ? 'selected' : ''}>${p[1]}</option>`).join('')}</select></label>
        ${state.loading ? btn('stop', '중단') : btn('loadall', resumable ? '이어서 불러오기' : '불러오기', 'pri')}
        ${state.detail || state.detailBusy ? btn('stopdetail', '새로고침 중단') : btn('details', '새로고침', '', '최근 주문 목록과 배송 대기·진행 주문의 배송 현황을 함께 새로 불러옵니다')}
        ${btn('more', `설정 ${state.moreOpen ? '▴' : '▾'}`, 'ghost', '', ' style="margin-left:auto"')}</div>
      ${state.moreOpen ? `<div class="more">${chk('ship', st.includeShipping !== false, '배송 중 주문 항상 포함', '체크하면 기간과 무관하게 배송 대기·진행 중인 주문을 모두 불러옵니다 (최대 75일 전까지)')}
        ${chk('autoOpen', st.autoOpen !== false, '주문 페이지에서 패널 자동 펼치기', '주문 목록 페이지를 열면 통계 패널을 바로 펼칩니다. 끄면 오른쪽 아래 버튼을 눌러 열 때까지 접혀 있습니다')}
        ${chk('auto', st.auto === true, '자동 실행', '주문 페이지를 열면 자동으로 목록 + 예상 배송일을 수집')}
        ${chk('trOn', TR.cfg.enabled, '상품명 번역', '크롬 내장 번역으로 중국어·영어 상품명을 한국어로 보여 줍니다 (모델 준비와 표시 방식은 확장 설정 페이지)')}
        ${chk('trRep', TR.cfg.mode !== 'below', '원문 대신 번역 표시', '체크하면 원문 대신 번역만 보여 줍니다 (원문은 마우스를 올리면). 끄면 원문 아래에 번역을 함께 보여 줍니다')}
        ${chk('thumbs', st.thumbs !== false, '썸네일')}
        ${numIn(fxIn, fxLabel, fxTip, `${fxAttrs} placeholder="${fxAuto(s) || '자동'}"`, st[fxKey] > 0 ? st[fxKey] : '')}
        ${numIn('customs', '관세 한도($)', '같은 상점·같은 날 주문 합계 또는 주문 1건이 이 금액을 넘으면 경고', 'min="1" max="10000"', st.customsLimit || 150)}
        ${numIn('protectDays', '보호 기간 경고(일)', '구매자 보호 기간 종료까지 남은 일수가 이 값 이하이면 경고', 'min="1" max="60"', protectWarn())}
        <div class="sep"></div>${BTNS.map(([a, t, tip]) => btn(a, t, '', tip)).join('')}</div>` : ''}
      <div class="note" style="flex:1 1 100%;margin:0">수집된 주문 ${s.totalOrders}건</div></div>`;
  fab.style.display = state.open ? 'none' : ''; fab.classList.toggle('busy', busy);
  const b = panel.querySelector('.body'); if (b) b.scrollTop = keepScroll;
  const i = fe && panel.querySelector(`[data-input="${fe.dataset.input}"]`);
  if (i && i.type !== 'checkbox') { i.value = fe.value; i.focus(); try { i.setSelectionRange(sel ? sel[0] : i.value.length, sel ? sel[1] : i.value.length); } catch (_) {} }
}

const send = (msg) => { try { chrome.runtime.sendMessage(msg); } catch (_) {} };
const reopen = (progress, runOnce) => { state.progress = progress; renderNow(); try { sessionStorage.setItem('aes-run-once', runOnce); } catch (_) {} store.flush().then(() => location.reload()); };
async function resetAll() {
  state.cancel = state.cancelDetail = true; send({ type: 'cancelDetails' });
  state.progress = '조회를 멈추고 초기화하는 중…'; renderNow();
  for (let i = 0; i < 100 && (state.loading || state.detail); i++) await sleep(50);   // 최대 5초
  await store.clear();                                                                // 이후 남은 작업이 있어도 저장되지 않는다 (store.locked)
  try { sessionStorage.setItem('aes-empty', '1'); } catch (_) {} location.reload();    // 새로 열린 페이지는 조회를 시작할 때까지 비어 있게
}
// 설정 영역 버튼 [동작, 라벨, 툴팁, 처리]
const BTNS = [['backup', '백업 파일', '', () => exportBackup()], ['restore', '복원', '', () => importBackup()], ['options', '고급 설정', '', () => send({ type: 'openOptions' })],
  ['rescan', '다시 읽기', '', () => { releaseHold(); const n = scanDom(true); state.progress = `다시 읽음 (변경 ${n}건)`; renderNow(); }],
  ['csv', 'CSV', '현재 고른 조회 기간의 구매 내역을 한 줄에 상품 하나씩 내보냅니다 (상점·결제액·예상 도착일·운송장·배송·환불 상태 포함)', () => exportCsv()],
  ['debug', '디버그', '파싱이 이상할 때 원본 구조를 내보냅니다 (주소 등 개인정보가 포함될 수 있으니 공유 전 확인)', () => exportDebug()],
  ['clear', '초기화', '', () => { if (confirm('저장된 주문 통계 데이터를 모두 지울까요? (진행 중인 조회는 중단됩니다)')) resetAll(); }]];
const ACTS = {
  more: () => { state.moreOpen = !state.moreOpen; renderNow(); },
  toggle: () => { state.open = !state.open; if (state.open) scanDom(); renderNow(); },
  loadall: () => { if (state.loading) return; if (!IS_TB && coversCutoff(cutoffOf(state.settings.period || '1w'))) reopen('최신 주문을 확인하려고 페이지를 새로 엽니다…', '1'); else loadAll(); },   // 이미 받은 범위 안이면 열 때 받은 1페이지가 오래됐을 수 있어 새로 연다 (타오바오는 1페이지도 직접 다시 받음)
  stop: () => { state.cancel = true; },
  // 새로고침: 페이지를 새로 열어 최근 목록 + 배송 대기·진행 주문의 배송 현황을 모두 다시 조회 (목록을 받는 중이거나 목록 페이지가 아니면 배송 현황만)
  details: () => { releaseHold(); if (IS_TB) tbRefresh(); else if (state.loading || !isListPage()) fetchDetails(true); else { state.progressDetail = ''; reopen('최근 주문과 배송 현황을 새로 불러오려고 페이지를 새로 엽니다…', 'refresh'); } },
  stopdetail: () => { state.cancelDetail = true; send({ type: 'cancelDetails' }); },
  ...Object.fromEntries(BTNS.map((b) => [b[0], b[3]]))
};
const BOOLS = { ship: 'includeShipping', autoOpen: 'autoOpen', auto: 'auto', thumbs: 'thumbs' };
// 숫자 설정: [설정 키, 최소, 최대, 거절 문구, 빈칸 허용(자동), 정수]
const NUMS = { fx: ['usdRate', 300, 5000, '환율은 300~5000 사이로 입력하세요', true], fxcny: ['cnyRate', 50, 1000, '위안 환율은 50~1000 사이로 입력하세요', true], customs: ['customsLimit', 1, 10000, '관세 한도는 1~10000 사이로 입력하세요'], protectDays: ['protectDays', 1, 60, '보호 기간 경고는 1~60일 사이로 입력하세요', false, true] };
function bindEvents() {
  root.addEventListener('focusout', () => { if (renderDeferred) { renderDeferred = false; scheduleRender(); } });
  root.addEventListener('click', (e) => {
    const tk = e.target.closest('[data-track]');
    if (tk) { e.preventDefault(); window.open('https://t.17track.net/#nums=' + encodeURIComponent(tk.dataset.track), '_blank', 'noopener'); return; }
    const t = e.target.closest('[data-act],[data-tab],[data-ship]'); if (!t) return;
    if (t.dataset.tab) state.tab = t.dataset.tab; else if (t.dataset.ship) state.shipFilter = t.dataset.ship; else return void (ACTS[t.dataset.act] || (() => {}))();
    renderNow();
  });
  root.addEventListener('input', (e) => {
    const t = e.target, k = t.dataset.input;
    if (t.tagName === 'SELECT') t.blur();           // 고른 뒤에는 포커스를 풀어야 이후 진행 표시 갱신이 멈추지 않는다
    if (t.dataset.cat !== undefined) { const m = state.settings.catOverrides || (state.settings.catOverrides = {}); if (t.value) m[t.dataset.cat] = t.value; else delete m[t.dataset.cat]; }
    else if (BOOLS[k]) state.settings[BOOLS[k]] = !!t.checked;
    else if (k === 'filter') return void ((state.filter = t.value), renderNow());
    else if (k === 'period') {
      const nk = t.value; if (nk === (state.settings.period || '1w')) return;
      if (needsConfirm(nk) && !confirmHeavy(periodInfo(nk)[1])) return void renderNow();   // 거절하면 기존 기간 유지
      state.settings.period = nk; store.save(); renderNow();
      if (!coversCutoff(cutoffOf(nk))) loadAll({ confirmed: true });                    // 저장된 범위를 넘으면 추가분만 불러오기
      return;
    } else if (k === 'trOn' || k === 'trRep') {
      if (k === 'trOn') { TR.cfg.enabled = !!t.checked; TR.tried.clear(); } else TR.cfg.mode = t.checked ? 'replace' : 'below';
      try { chrome.storage.local.set({ trSettings: { ...TR.cfg } }); } catch (_) {}
      return void (renderNow(), trKick());
    } else return;
    store.save(); renderNow();
  });
  // 숫자 설정은 입력을 마쳤을 때(Enter/포커스 이동)만 범위를 확인해 저장한다. 글자마다 저장하면 중간 값(1, 14, 140…)으로 경고가 계산돼 알림이 쏟아진다.
  root.addEventListener('change', (e) => {
    const t = e.target, n = NUMS[t.dataset && t.dataset.input]; if (!n) return;
    const [key, min, max, msg, blank, int] = n, raw = String(t.value).trim(), v = int ? parseInt(raw, 10) : parseFloat(raw);
    if (blank && raw === '') state.settings[key] = null;
    else if (!(v >= min && v <= max)) { t.blur(); state.progress = msg; return void renderNow(); }
    else state.settings[key] = v;
    store.save(); renderNow();
  });
}

function download(name, text, type) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const RF = { processing: '환불 진행 중', done: '환불 완료' }, etaText = (e) => (!e || !e.end ? '' : e.start && e.start !== e.end ? `${e.start} ~ ${e.end}` : e.end);
/** CSV 열 정의 [헤더, (상품, 주문, 운송장, 통계) => 값]. 한 줄 = 한 상품 */
const COLUMNS = [
  ['주문번호', (p) => p.orderId], ['주문일', (p) => p.date], ['상점', (p, o) => o.store], ['상품명', (p) => p.title], ['분류', (p) => p.category], ['수량', (p) => p.qty],
  ['단가', (p) => p.price && p.price.amount], ['통화', (p, o, t, s) => p.price && (p.price.currency || s.primary)],
  ['주문 결제액', (p, o) => o.total && o.total.amount], ['결제 통화', (p, o, t, s) => o.total && (o.total.currency || s.primary)],
  ['예상 도착일', (p, o) => etaText(((o.items || []).find((i) => i.title === p.title) || {}).eta || o.eta)], ['운송사', (p, o, t) => t.carrier], ['운송장 번호', (p, o, t) => t.no],
  ['마지막 배송 이벤트', (p, o, t) => t.last && (t.last.time ? `${t.last.text} (${t.last.time})` : t.last.text)],
  ['배송 상태', (p, o, t) => (t.delivered ? '배송 완료' : AES.STATUS_LABEL[p.status] || p.status)], ['환불 상태', (p, o) => o.refund && RF[o.refund.state]], ['링크', (p) => p.url]
];
/** CSV: 패널에서 고른 조회 기간의 구매 내역 (외부 전송 없이 파일로만, 엑셀용 BOM) */
function exportCsv() {
  const s = computeNow(), q = (v) => `"${String(v == null || v === false ? '' : v).replace(/"/g, '""')}"`;
  const rows = s.purchases.map((p) => { const o = state.orders[p.orderId] || {}; return COLUMNS.map(([, f]) => f(p, o, o.track || {}, s)); });
  download(`${SITE.file}-orders-${state.settings.period || '1w'}.csv`, '\ufeff' + [COLUMNS.map((c) => c[0]), ...rows].map((r) => r.map(q).join(',')).join('\n'), 'text/csv');
}
function exportDebug() {
  const diag = { bodyTextSample: (document.body ? document.body.innerText || '' : '').slice(0, 5000), iframes: [...document.querySelectorAll('iframe')].map((f) => (f.src || '').slice(0, 120)),
    apiNames: [...new Set(performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /mtop|acs\./i.test(n)).map((n) => (n.match(/mtop\.[\w.]+/) || [n.slice(0, 80)])[0]))] };
  download(`${SITE.file}-stats-debug.json`, JSON.stringify({
    version: 2, page: location.href, ua: navigator.userAgent, at: new Date().toISOString(), note: '개인정보(이름/주소/전화번호 등)가 포함됐는지 공유 전에 꼭 확인하세요.',
    counts: state.counts, meta: state.meta, fast: state.fast, libInfo: state.libInfo, period: state.settings.period, coverage: state.settings.coverage, endReason: state.endReason,
    mtopReqs: state.reqLog.map((r) => ({ api: r.api, at: r.at, opts: JSON.parse(JSON.stringify(r.opts, (k, v) => (typeof v === 'string' && v.length > 120 ? v.slice(0, 120) + `…(${v.length})` : v))) })),
    diag, netLog: state.net, parsedOrders: Object.values(state.orders).map((o) => ({ ...o, raw: undefined })), domCards: state.cards.slice(0, 3),
    apiCaptures: state.captures.slice(-3).map((c) => ({ url: c.url, text: c.text.slice(0, 120000) }))
  }, null, 2), 'application/json');
}
function exportBackup() {
  download(`${SITE.file}-stats-backup-${AES.toISO(new Date())}.json`, JSON.stringify({ format: 'aliexpress-stats-backup', site: SITE.id, v: 1, at: new Date().toISOString(), orders: state.orders, settings: state.settings, counts: state.counts }), 'application/json');
}
function importBackup() {   // 백업 파일 또는 이전 버전의 디버그 파일(parsedOrders)을 현재 데이터와 병합
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'application/json,.json' });
  input.onchange = async () => {
    const f = input.files && input.files[0]; if (!f) return;
    let n; try { n = restoreData(JSON.parse(await f.text())); } catch (_) { n = -3; }
    state.progress = n >= 0 ? `복원 완료 · 주문 ${n}건 병합` : n === -2 ? '복원 실패: 다른 사이트(알리/타오바오)의 백업 파일입니다' : n === -3 ? '복원 실패: JSON 파일이 아닙니다' : '복원 실패: 알 수 없는 형식';
    render();
  };
  input.click();
}
/** 병합 규칙: 지금 데이터가 있으면 그 위에 백업 내용을 보강 (최신 상태 우선). 비어 있는 설정만 채운다 */
function restoreData(data) {
  const bk = data && data.format === 'aliexpress-stats-backup' && data.orders, list = bk ? Object.values(data.orders) : data && Array.isArray(data.parsedOrders) ? data.parsedOrders : null;   // 백업 / v1.x 디버그 파일
  if (bk && (data.site || 'ali') !== SITE.id) return -2;                               // 다른 사이트의 백업은 섞지 않는다
  if (!list) return -1;
  for (const o of list) if (o && o.id) { const cur = state.orders[o.id]; state.orders[o.id] = cur ? AES.mergeOrder(o, { ...cur, source: cur.source }) : o; }
  const src = data.settings || { period: data.period };
  for (const k of ['period', 'customsLimit', 'protectDays', 'catOverrides', 'includeShipping', 'auto', 'thumbs', 'usdRate', 'notify', 'bgRefreshHours']) if (src[k] != null && state.settings[k] == null) state.settings[k] = src[k];
  if (!state.settings.coverage && src.coverage) state.settings.coverage = src.coverage;
  if (!state.counts && data.counts) state.counts = data.counts;
  store.flush();
  return list.length;
}
