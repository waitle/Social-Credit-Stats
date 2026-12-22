// 타오바오: 목록·상세 수집 (알리와 같은 callMtop 직접 호출·재시도·인증 대기·불러오기 흐름을 재사용)
// 배송 조회(운송장·이벤트) API 는 진행 중인 주문이 있는 계정에서 아직 확인하지 못해 구현하지 않았다. (README "알려진 한계")
'use strict';
const TB_FAIL_CAPTCHA = /RGV587|FAIL_SYS_USER_VALIDATE|punish|nocaptcha|被挤爆|哎哟喂/i;

/** 파싱한 한 페이지를 상태에 반영. fromHook: 불러오는 중에는 직접 호출 쪽이 meta 를 관리하므로 훅이 덮어쓰지 않는다 */
function tbApplyPage(r, page, fromHook) {
  if (!fromHook || !state.loading) {
    state.meta = { hasMore: r.hasMore, pageIndex: page || (state.meta && state.meta.pageIndex) || 1 };
    state.lastPageOrders = r.orders;
  }
  state.listAt = Date.now();
  for (const o of r.orders) state.sessionIds.add(o.id);
  ingest(r.orders);
}
function tbOnHook(url, text) {
  if (text.indexOf('shopInfo_') < 0) return [];
  const json = AES.parseResponseText(text), r = json && AES.taobao.parseList(json);
  if (!r || !r.ok || !r.orders.length) return [];
  let m = null;
  try { m = decodeURIComponent(String(url)).match(/"page"\s*:\s*"?(\d+)/); } catch (_) {}
  tbApplyPage(r, (m && +m[1]) || (r.nextPage ? r.nextPage - 1 : null), true);
  return r.orders;
}
const tbFetchPage = (n) => callMtop(AES.taobao.listRequest(n), { retry: true, then: (json) => {
  const parsed = AES.taobao.parseList(json);
  if (!parsed.ok) return { why: 'parse' };
  tbApplyPage(parsed, n);
  return { json, os: parsed.orders };
} });

/** 반환: 'done' | 'cancel' | 'paused:사유' (받은 것은 유지, 이어서 불러오기 가능) | 'fail:사유' */
async function tbPages() {
  if (!(await libReady())) return noLib();
  // 1페이지는 항상 새로 받는다 (열 때 받은 것이 오래됐을 수 있음). 방금 받은 것이면 그대로 쓴다
  if (!(state.listAt && Date.now() - state.listAt < 45000 && state.meta && state.meta.pageIndex === 1
    && (state.lastPageOrders || []).length)) {
      const r = await tbFetchPage(1);
      if (!r.os) return state.cancel ? 'cancel' : 'fail:' + r.why;
    }
  const rs = state.settings.resume;                                // savePoint 가 덮어쓰기 전에 저장된 이어받기 지점을 읽는다
  const took = (page, os) => {
    savePoint({ pageNo: page }, os);
    state.progress = `목록 불러오는 중… ${Object.keys(state.orders).length}건`;
    scheduleRender();
    const w = shouldStop(os);
    if (w) state.endReason = w;
    return w;
  };
  if (took(1, state.lastPageOrders)) return 'done';
  // 저장된 이어받기 지점: 새 주문을 모두 받았고(= 첫 페이지가 아는 주문뿐) 저장 범위 밖이 필요하면 그 지점부터 (사이에 새 주문이 끼어도 겹칠 뿐 빠지지 않는다)
  let page = !state.cut.covered && rs && rs.pageNo > 1
    && state.lastPageOrders.every((o) => state.knownAtStart.has(o.id)) ? rs.pageNo - 1 : 1;
  for (let i = 0; i < 800 && state.meta.hasMore && !state.cancel; i++) {
    const r = await tbFetchPage(page + 1);
    if (!r.os) {
      if (state.cancel) return 'cancel';
      if (page > 1 && rs && page === rs.pageNo - 1 && !r.captcha) {
        state.settings.resume = null;
        store.save();
        page = 1;
        continue;
      }   // 저장 지점이 어긋났으면 버리고 차례대로
      return 'paused:' + r.why;
    }
    page++;
    fetchDetails(false);                    // 새로 받은 주문의 원화 결제액·배송 정보 조회를 목록 로딩과 동시에 진행
    if (took(page, r.os)) return 'done';
    await sleep(250);                       // 요청 사이에 간격을 둔다 (타오바오 봇 감지 완화)
  }
  return state.cancel ? 'cancel' : 'done';
}

function tbDetailTargets(force) {
  const since = cutoffOf(state.settings.period || '1w'), rows = [];
  for (const o of Object.values(state.orders)) {
    if (!o || !o.id) continue;
    const inProg = o.status === 'pending_ship' || o.status === 'shipping',
      refunded = o.refund && (o.refund.state === 'done' || o.refund.state === 'processing');
    // 결제 전 취소는 결제액이 없다. 환불된 주문은 원화 결제액을 읽는다
    if (!inProg && (o.status === 'unpaid' || o.status === 'event' || (o.status === 'cancelled' && !refunded))) continue;
    if (!inProg && since && o.date && String(o.date).slice(0, 10) < since) continue;
    if (force || !o.detailAt || (inProg && Date.now() - o.detailAt > 6 * 3600 * 1000)) rows.push(o);
  }
  return rows.sort((a, b) => ((b.date || '') > (a.date || '') ? 1 : -1)).map((o) => o.id);
}
async function tbDetailOne(id) {
  const r = await callMtop(AES.taobao.detailRequest(id), { untilOk: true }),
    det = r.json && AES.taobao.parseDetail(r.json, id);
  if (det && state.orders[id]) ingest([AES.taobao.detailPatch(det)]);
  return det ? { ok: true } : { ok: false, why: r.json ? 'parse' : r.why || 'captcha' };
}
async function tbDetailsOnce(force) {
  const ids = tbDetailTargets(force), total = ids.length;
  if (!total) { if (force) { state.progressDetail = '새로 읽을 주문이 없습니다'; render(); } return; }
  if (!(await libReady())) {
    state.fast.detail = 'fail:no-lib';
    state.progressDetail = '페이지와 연결하지 못해 상세를 읽지 못했습니다';
    render();
    return;
  }
  const bump = progressStart('원화 결제액·배송 정보 불러오는 중…', total);
  let okN = 0, failN = 0, firstWhy = '';
  const one = async (id) => {
    const r = await tbDetailOne(id);
    bump();
    if (r.ok) okN++; else { failN++; firstWhy = firstWhy || String(r.why); }
    return r;
  };
  try {
    const first = await one(ids[0]);
    if (!first.ok) {
      const w = String(first.why).slice(0, 40);
      state.fast.detail = `fail:first(${w})`;
      state.progressDetail = `상세를 읽지 못했습니다 (${w})`;
      return;
    }
    await pool(ids.slice(1), 3, async (id) => { await one(id); await sleep(150); });
    state.fast.detail = failN ? `direct(${okN}/${total})` : 'direct';
    state.progressDetail = state.cancelDetail ? '새로고침 중단됨'
      : `원화 결제액·배송 정보 ${okN}건 반영${failN ? ` (${failN}건 실패: ${firstWhy.slice(0, 30)})` : ''}`;
  } finally { state.detail = null; render(); }
}
async function tbRefresh() {
  if (!state.loading) await loadAll({ auto: true, noDetails: true });
  if (!state.cancel) fetchDetails(true);
}   // 목록 + 상세 모두 다시 (페이지를 다시 열 필요 없음)
function tbNote() {   // 요약 상단: 원화 환산(추정) 안내
  const n = IS_TB && AES.taobao.estimatedCount(state.orders),
    set = state.settings.cnyRate > 0 ? +state.settings.cnyRate : null,
      rate = n && (set || AES.taobao.estimateCnyKrw(state.orders));
  return !n ? ''
    : note(esc(rate
      ? `위안으로만 표시된 주문 ${n}건은 환율 ${rate.toFixed(1)}원(${set ? '설정값'
        : '결제 내역 기반 추정'})으로 환산한 추정치입니다. 새로고침을 누르면 원화 결제액을 읽어 정확하게 바꿉니다.`
    : `원화 결제액을 아직 읽지 못한 주문 ${n}건은 위안(¥)으로 표시됩니다. 새로고침을 누르면 원화 결제액을 읽어 옵니다.`));
}
