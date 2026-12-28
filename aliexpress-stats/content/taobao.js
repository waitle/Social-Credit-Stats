// 타오바오 주문 통계 - 목록·상세 수집 (페이지의 lib.mtop 클라이언트를 알리와 같은 방식으로 재사용)
// 콘텐츠 스크립트들은 같은 스코프를 공유한다 (manifest 순서대로 로드). 알리에서는 아무것도 호출되지 않는다.
// 배송 조회(운송장·이벤트) API 는 진행 중인 주문이 있는 계정에서 아직 확인하지 못해 구현하지 않았다. (README "알려진 한계")
'use strict';

const TB_FAIL_CAPTCHA = /RGV587|FAIL_SYS_USER_VALIDATE|punish|nocaptcha|被挤爆|哎哟喂/i;

/* ---------------------------- 응답 수집 (페이지 훅) ---------------------------- */
/** 주문 목록 응답이면 상태에 반영하고 주문 배열을 돌려준다. 다른 응답은 무시 */
function tbOnHook(url, text) {
  const json = text.includes('shopInfo_') ? AES.parseResponseText(text) : null;
  if (!json) return [];
  const r = AES.taobao.parseList(json);
  if (!r.ok || !r.orders.length) return [];
  let page = null;
  try { const m = decodeURIComponent(String(url)).match(/"page"\s*:\s*"?(\d+)/); if (m) page = +m[1]; } catch (_) {}
  page = page || (r.nextPage ? r.nextPage - 1 : null) || (state.meta && state.meta.pageIndex) || 1;
  tbApplyPage(r, state.loading ? null : page);       // 불러오는 중에는 직접 호출 쪽이 meta 를 관리하므로 훅이 덮어쓰지 않는다
  return r.orders;
}

/** 파싱한 한 페이지를 상태에 반영 (page 가 있으면 지금 위치로 삼는다) */
function tbApplyPage(r, page) {
  if (page) { state.meta = { hasMore: r.hasMore, pageIndex: page }; state.lastPageOrders = r.orders; }
  state.listAt = Date.now();
  for (const o of r.orders) state.sessionIds.add(o.id);
  ingest(r.orders);
}

/* ---------------------------- 목록 불러오기 ---------------------------- */
/** 목록 1페이지를 페이지 자신의 mtop 클라이언트로 요청 → { os } | { why, captcha } */
async function tbFetchPage(n) {
  const r = await libCall(AES.taobao.listRequest(n));
  if (!r.ok || !isOk(r.json)) return listFail(r);
  const parsed = AES.taobao.parseList(r.json);
  if (!parsed.ok) return { why: 'parse' };
  tbApplyPage(parsed, n);
  return { os: parsed.orders };
}

/** 반환값은 loadAllFast 와 같다 */
async function tbPages() {
  const missing = await libMissing();
  if (missing) return 'fail:' + missing;
  // 1페이지는 항상 새로 받는다 (열 때 받은 것이 오래됐을 수 있음). 방금 받은 것이면 그대로 쓴다
  const fresh = state.listAt && Date.now() - state.listAt < 45000 && state.meta && state.meta.pageIndex === 1 && state.lastPageOrders.length;
  if (!fresh) {
    const r = await fetchListPage(() => tbFetchPage(1));
    if (!r.os) return state.cancel ? 'cancel' : 'fail:' + r.why;
  }
  const rs = state.settings.resume;                    // afterPage 가 덮어쓰기 전에 저장된 이어받기 지점을 읽는다
  const keepPage = (pageNo) => {
    afterPage({ pageNo });
    state.progress = `목록 불러오는 중… ${Object.keys(state.orders).length}건`; scheduleRender();
  };
  keepPage(1);
  if (reached()) return 'done';
  // 저장된 이어받기 지점: 새 주문을 모두 받았고(= 첫 페이지가 아는 주문뿐) 저장 범위 밖이 필요하면 그 지점부터 이어서 (사이에 새 주문이 끼어도 겹칠 뿐 빠지지 않는다)
  let jump = !state.cut.covered && rs && rs.pageNo > 2 && state.lastPageOrders.every((o) => state.knownAtStart.has(o.id));
  let page = jump ? rs.pageNo - 1 : 1;
  if (jump) setResume(rs);                             // 그 지점을 받기 전에 인증·중단으로 멈춰도 다음에 다시 그 지점부터
  for (let i = 0; i < 800 && state.meta.hasMore && !state.cancel; i++) {
    const r = await fetchListPage(() => tbFetchPage(page + 1));
    if (!r.os) {
      if (state.cancel) return 'cancel';
      if (jump && !r.captcha) { jump = false; setResume(null); page = 1; continue; }   // 저장 지점이 어긋났으면 버리고 차례대로 (한 번만)
      return 'paused:' + r.why;
    }
    jump = false;
    keepPage(++page);
    fetchDetails(false);                    // 새로 받은 주문의 원화 결제액·배송 정보 조회를 목록 로딩과 동시에 진행
    if (reached()) return 'done';
    await sleep(250);                       // 요청 사이에 간격을 둔다 (타오바오 봇 감지 완화)
  }
  return state.cancel ? 'cancel' : 'done';
}

/* ---------------------------- 상세: 원화 결제액 · 결제/발송 시각 · 배송 방식 ---------------------------- */
const TB_DETAIL_FRESH_MS = 6 * 3600 * 1000;

function tbDetailTargets(force) {
  const since = cutoffOf(currentPeriod());
  const rows = Object.values(state.orders).filter((o) => {
    if (!o || !o.id) return false;
    const inProg = o.status === 'pending_ship' || o.status === 'shipping';
    const refunded = o.refund && (o.refund.state === 'done' || o.refund.state === 'processing');
    if (!inProg && (o.status === 'unpaid' || o.status === 'event' || (o.status === 'cancelled' && !refunded))) return false;   // 결제 전 취소는 결제액이 없다. 환불된 주문은 원화 결제액(= 환불 금액 기준)을 읽는다
    if (!inProg && since && o.date && String(o.date).slice(0, 10) < since) return false;
    return force || !o.detailAt || (inProg && Date.now() - o.detailAt > TB_DETAIL_FRESH_MS);
  });
  rows.sort((a, b) => ((b.date || '') > (a.date || '') ? 1 : -1));
  return rows.map((o) => o.id);
}

async function tbDetailOne(id) {
  let r = await libCall(AES.taobao.detailRequest(id));
  if ((!r.ok || !isOk(r.json)) && !state.cancelDetail) {
    const why = errText(r);
    if (AES.isCaptcha(why) || TB_FAIL_CAPTCHA.test(why + JSON.stringify((r.json && r.json.data) || '').slice(0, 300)) || why === 'timeout') {
      const w = await waitCaptcha(async () => { const x = await libCall(AES.taobao.detailRequest(id)); return x.ok && isOk(x.json) ? { json: x.json, ok: true } : { why: errText(x), captcha: true }; }, 'detail');
      if (w.json) r = { ok: true, json: w.json };
      else return { ok: false, why: w.why || 'captcha', captcha: true };
    }
  }
  if (!r.ok || !isOk(r.json)) return { ok: false, why: errText(r) };
  const det = AES.taobao.parseDetail(r.json, id);
  if (!det) return { ok: false, why: 'parse' };
  if (state.orders[id]) ingest([AES.taobao.detailPatch(det)]);
  return { ok: true };
}

async function tbDetailsOnce(force) {
  const ids = tbDetailTargets(force);
  if (!ids.length) { if (force) { state.progressDetail = '새로 읽을 주문이 없습니다'; render(); } return; }
  if (await libMissing()) { state.fast.detail = 'fail:no-lib'; state.progressDetail = '페이지와 연결하지 못해 상세를 읽지 못했습니다'; render(); return; }
  const total = ids.length, bump = startDetail('원화 결제액·배송 정보 불러오는 중', total);
  let okN = 0, failN = 0, firstWhy = '';
  try {
    const first = await tbDetailOne(ids[0]);
    bump();
    if (!first.ok) {
      const why = String(first.why).slice(0, 40);
      state.fast.detail = `fail:first(${why})`; state.progressDetail = `상세를 읽지 못했습니다 (${why})`;
      return;
    }
    okN++;
    await pool(ids.slice(1), 3, async (id) => {
      const r = await tbDetailOne(id);
      if (r.ok) okN++; else { failN++; firstWhy = firstWhy || String(r.why); }
      bump();
      await sleep(150);
    });
    state.fast.detail = failN ? `direct(${okN}/${total})` : 'direct';
  } finally {
    state.detail = null;
    if (state.fast.detail && !/^fail/.test(state.fast.detail)) {
      state.progressDetail = state.cancelDetail ? '새로고침 중단됨' : `원화 결제액·배송 정보 ${okN}건 반영${failN ? ` (${failN}건 실패: ${firstWhy.slice(0, 30)})` : ''}`;
    }
    render();
  }
}

/** 새로고침: 최근 주문 목록 + 상세를 모두 다시 읽는다 (페이지를 다시 열 필요 없음) */
async function tbRefresh() {
  releaseHold();
  if (!state.loading) await loadAll({ auto: true, noDetails: true });
  if (!state.cancel) fetchDetails(true);
}

/** 요약 상단 안내: 원화 환산(추정) 여부 */
function tbNote() {
  if (!IS_TB) return '';
  const n = AES.taobao.estimatedCount(state.orders);
  if (!n) return '';
  const set = state.settings.cnyRate > 0 ? +state.settings.cnyRate : null;
  const auto = AES.taobao.estimateCnyKrw(state.orders);
  const rate = set || auto;
  const msg = rate
    ? `위안으로만 표시된 주문 ${n}건은 환율 ${rate.toFixed(1)}원(${set ? '설정값' : '결제 내역 기반 추정'})으로 환산한 추정치입니다. 새로고침을 누르면 원화 결제액을 읽어 정확하게 바꿉니다.`
    : `원화 결제액을 아직 읽지 못한 주문 ${n}건은 위안(¥)으로 표시됩니다. 새로고침을 누르면 원화 결제액을 읽어 옵니다.`;
  return `<div class="note" style="margin:-6px 0 12px;color:var(--wa)">${esc(msg)}</div>`;
}
