// 알리 주문 상세·배송 조회: 현재 페이지의 lib.mtop 으로 직접 호출하고, 실패한 주문만 background 탭으로 읽는다
'use strict';
// 상세·배송 조회 페이지는 HTML 의 window._page_config_.prefetch 로 API 를 부른다. 같은 형식으로 호출하므로 탭이 필요 없다.
const aepCookie = (key) => {
  const c = document.cookie.match(/(?:^|;\s*)aep_usuc_f=([^;]*)/),
    m = c && c[1].match(new RegExp('(?:^|&)' + key + '=([^&]*)'));
  return m ? m[1] : '';
};
const shipCountry = () => { const r = aepCookie('region') || 'US'; return r === 'CN' ? 'US' : r; };
function directOpts(id, track) {
  const base = { v: '1.0', needLogin: true, timeout: 15000, dataType: 'originaljsonp' };
  if (!track) {
    const tz = new Date().toString().match(/([A-Z]+[+-][0-9]+)/);
    return { ...base, api: 'mtop.aliexpress.trade.buyer.order.detail', method: 'GET',
      data: { tradeOrderId: id, clientPlatform: 'pc', shipToCountry: shipCountry(),
        _lang: aepCookie('b_locale') || 'en_US', timeZone: tz ? tz[1] : undefined } };
  }
  const min = -new Date().getTimezoneOffset(), abs = Math.abs(min), p2 = (n) => String(n).padStart(2, '0');
  return { ...base, api: 'mtop.ae.ld.querydetail', type: 'GET',
    data: { tradeOrderId: id, terminalType: 'PC', needPageDisplayInfo: true,
      timeZone: `GMT${min >= 0 ? '+' : '-'}${p2(Math.floor(abs / 60))}:${p2(abs % 60)}`, __inline: 'true',
        _lang: `${(aepCookie('b_locale') || '').split('_')[0] || 'en'}_${shipCountry()}`,
          _currency: aepCookie('c_tp') || 'USD' } };
}
// 직접 호출 1건 → { ok, opts, res, sawCaptcha } | { ok: false, why, captcha } | null(예외)
async function directOne(id, track) {
  try {
    const opts = directOpts(id, track), r = await callMtop(opts);
    if (!r.json) return { ...r, ok: false };
    const caps = [{ url: 'lib:' + opts.api, text: JSON.stringify(r.json) }];
    return { ok: true, opts, sawCaptcha: r.sawCaptcha,
      res: AES.extractDetail(id, [], caps, { ref: new Date(), track: !!track }) };
  } catch (_) { return null; }
}
/** 첫 호출로 API 가 동작하는지 확인하고, 실패하면 나머지는 부르지 않는다. 값을 읽은 주문만 반영해 나머지는 다음 갱신 때 다시 시도한다.
 *  반환: rest(탭으로 넘길 주문), captcha(보안 인증을 만남 → 탭을 열지 않고 다음 갱신 때 다시 받는다) */
async function runDirect(kind, ids, usable, apply, bump) {
  const all = (captcha) => ({ rest: ids.slice(), captcha }), rest = [];
  if (AES.EXTRA.flags.disableFastDetail) { state.fast[kind] = 'tabs:disabled'; return all(false); }
  if (state.captchaOut) return all(true);                                      // 이번 갱신에서 이미 인증을 기다리다 포기함
  if (!(await libReady())) { state.fast[kind] = 'fail:no-lib'; return all(false); }
  let captcha = false;
  const one = async (id) => {
    if (state.captchaOut) { rest.push(id); return null; }
    const r = await directOne(id, kind === 'track');
    if (r && r.sawCaptcha) { captcha = true; if (!r.ok) state.captchaOut = true; }
    if (!r || !r.ok) { rest.push(id); return r ? r.why : 'exception'; }
    if (usable(id, r.res)) { apply(id, r); bump(); } else rest.push(id);
    return null;
  };
  const failure = await one(ids[0]);
  if (failure) { state.fast[kind] = `fail:first(${String(failure).slice(0, 40)})`; return all(captcha); }
  await pool(ids.slice(1), 6, one);
  state.fast[kind] = rest.length ? `direct(${ids.length - rest.length}/${ids.length})` : 'direct';
  return { rest, captcha };
}

// 진단용: 상세·배송 조회에서 읽은 문구와 호출한 API 를 조금 남긴다 (디버그 파일에서 확인)
const DETAIL_WORDS = /(배송|도착|예상|예정|결제|운송장|송장|delivery|deliver|arriv|estimat|payment|tracking)/i;
const TAB_WORDS = /(배송|도착|예상|예정|결제|운송장|송장|delivery|deliver|arriv|estimat|ship|payment|pay with|tracking)/i;
const TRACK_WORDS = /(배송|배달|완료|도착|운송장|통관|출고|delivered|deliver|tracking|logistic|status)/i;
const relevantLines = (lines, re) => (lines || []).filter((l) => /\d/.test(l) && re.test(l)).slice(0, 25);
const trackDiagOf = (res, reqs) => ({
  lines: res.rawLines.slice(0, 80).map((l) => String(l).slice(0, 120)),
  api: res.apiLines.filter((l) => TRACK_WORDS.test(l)).slice(0, 60).map((l) => String(l).slice(0, 160)),
  reqs: reqs.map((o) => ({ api: o.api, data: (JSON.stringify(o.data) || '').slice(0, 200) })).slice(0, 12)
});
/** 상세 결과 반영 (직접 호출·탭 공통). payAt: 결제수단을 찾아봤다는 표시 (못 찾아도 하루 동안은 다시 읽지 않는다) */
function applyDetail(id, res, raw) {
  const now = Date.now();
  if (state.orders[id])
    ingest([{ id, source: 'detail', detailAt: now, payAt: now, detailRaw: raw,
      ...(res.eta && { eta: res.eta, etaSrc: 'detail' }), ...(res.tracking && { track: res.tracking }),
    ...(res.payment && { payment: res.payment }), ...(res.protectEnd && { protectEnd: res.protectEnd }),
      ...(res.items && res.items.length && { items: res.items.map((i) => ({ id: i.id, eta: i.eta })) }) }]);
}
/** 배송 조회 결과 반영: 운송장·배송 이벤트. 못 읽어도 시각은 남겨 같은 주문을 계속 다시 읽지 않는다 */
const applyTracking = (id, res, via) => state.orders[id]
  && ingest([
    { id, source: 'detail', trackAt: Date.now(), trackV: 2, trackVia: via, ...(res.raw && { trackRaw: res.raw }),
      ...(res.tracking && { track: res.tracking }), ...(res.payment && { payment: res.payment }) }]);
const tabFetch = (ids, kind) => new Promise((resolve) => {
  state.detail.base = state.detail.done;
  state.tabResolve = resolve;
  try {
    chrome.runtime.sendMessage({ type: 'fetchDetails', orderIds: ids, kind: kind || 'detail' });
  } catch (e) { state.tabResolve = null; resolve(); }
});
function progressStart(label, total) {   // 진행 표시 시작 → 한 건 끝날 때마다 부를 함수
  state.detail = { done: 0, total, running: true, base: 0 };
  state.progressDetail = `${label} 0/${total}`;
  render();
  return () => {
    state.detail.done++;
    state.progressDetail = `${label} ${state.detail.done}/${total}`;
    scheduleRender();
  };
}

/** 배송 현황 새로고침 (알리: 예상 배송일 → 운송장, 타오바오: 상세). 진행 중이면 끝난 뒤 새로 발견된 주문도 이어서 처리 */
async function fetchDetails(force) {
  if (state.detail || state.detailBusy) { state.detailRerun = true; return; }
  state.cancelDetail = false;
  state.detailBusy = true;
  try {
    do {
      Object.assign(state, { detailRerun: false, detailMiss: 0, captchaOut: false });
      if (IS_TB) await tbDetailsOnce(force); else {
        await refreshKind('detail', force);
        if (!state.cancelDetail) await refreshKind('track', force);
      }
    } while ((force = false) || (state.detailRerun && !state.cancelDetail));   // 진행 중에 새로 발견된 주문이 있으면 한 번 더
  } finally {
    state.detailBusy = false;
    if (!IS_TB)
      state.progressDetail = state.cancelDetail ? '배송 현황 새로고침 중단됨'
        : `배송 현황 새로고침 완료${state.detailMiss ? ` (상세에 날짜가 없는 주문 ${state.detailMiss}건)` : ''}`;
    render();
  }
}

/** kind 'detail': 배송 대기·진행 주문의 예상 배송일 (+ 환불 주문의 결제수단, 탭은 열지 않음) / 'track': 배송 중 주문의 운송장·최신 이벤트 (합배송, 도착 판단) */
async function refreshKind(kind, force) {
  const det = kind === 'detail', s = AES.computeStats(state.orders, {}), now = Date.now(), H = 3600 * 1000,
    extra = new Set();
  // 탭으로만 읽히면 부담이 커서 간격을 늘린다
  const fresh = (o) =>
    (det ? o.detailAt && now - o.detailAt < 6 * H
      : o.trackV === 2 && o.trackAt && now - o.trackAt < (o.trackVia === 'tab' ? 6 : 3) * H);
  const ids = [
    ...new Set(s.inProgress.filter((r) => det || r.status === 'shipping').map((r) => r.orderId))].filter((id) => force
      || !(state.orders[id] && fresh(state.orders[id])));
  if (det && !AES.EXTRA.flags.disableFastDetail) for (const r of s.refunds) {
    const o = state.orders[r.orderId];
    if (r.state !== 'none' && !ids.includes(r.orderId) && o && !o.payment && !(o.payAt && now - o.payAt < 24 * H)) {
      ids.push(r.orderId);
      extra.add(r.orderId);
    }
  }
  if (!ids.length) { if (force && det) { state.progressDetail = '새로고침할 배송 대기·진행 주문이 없습니다'; render(); } return; }
  const bump = progressStart(det ? '배송 현황 새로고침 중…' : '운송장·배송 조회 중…', ids.length);
  try {
    // 상세: 응답 구조를 아는데 날짜가 없으면 화면에도 없으므로 탭을 열지 않는다 (환불 주문은 결제수단이 없어도 읽은 것으로 친다)
    const { rest,
      captcha } = await runDirect(kind, ids, det ? (id, res) => extra.has(id) || !!res.eta || res.detailKnown
        : (id, res) => !!(res.tracking && (res.tracking.no || res.tracking.delivered)),
      det ? (id, r) => applyDetail(id, r.res, { relevant: relevantLines(r.res.apiLines, DETAIL_WORDS), head: [] })
        : (id, r) => applyTracking(id, { ...r.res, raw: trackDiagOf(r.res, [r.opts]) }, 'direct'), bump);
    for (const id of rest) if (extra.has(id)) {
      bump();
      if (!captcha) ingest([{ id, source: 'detail', payAt: Date.now() }]);
    }   // 실패해도 목록 페이지마다 다시 부르지 않게
    const queue = rest.filter((id) => !extra.has(id));
    if (!queue.length || state.cancelDetail || captcha) return;
    if (det) { await tabFetch(queue); return; }
    // 운송장 탭 대체: 최대 3건 읽어 보고, 어느 주문에서도 운송장을 못 읽으면 이 접속에서는 나머지 탭을 열지 않는다 (새로고침을 누르면 다시 시도)
    if (force) state.trackTabsDead = false;
    state.trackGot = 0;
    for (let i = 0; i < 3 && queue.length && !state.cancelDetail && !state.trackGot && !state.trackTabsDead; i++)
      await tabFetch([queue.shift()], 'track');
    if (!state.trackGot) {
      state.trackTabsDead = true;
      state.fast.track += ' → fail:no-tracking';
      if (!state.cancelDetail) for (const id of queue) applyTracking(id, {}, 'tab');   // 다음 접속에서도 간격을 두도록 시각을 남긴다
    } else if (queue.length && !state.cancelDetail) await tabFetch(queue, 'track');
  } finally {
    state.detail = null;
    if (det) {
      const miss = state.detailMiss = AES.computeStats(state.orders, {}).etaMissingOrders.length,
        main = ids.length - extra.size;
      noteHealth('detail', { total: main, found: main - Math.min(main, miss) });
      state.progressDetail = state.cancelDetail ? '배송 현황 새로고침 중단됨' : '예상 배송일 확인 완료';   // 이어서 운송장 조회가 있으므로 임시 문구
    }
    render();
  }
}

function initDetailsMessages() {
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'detail' && msg.kind === 'track') {         // 배송 조회 화면 탭의 결과: 운송장·배송 이벤트만 반영
      if (msg.tracking && (msg.tracking.no || msg.tracking.delivered)) state.trackGot = (state.trackGot || 0) + 1;
      applyTracking(msg.orderId, msg, 'tab');
    } else if (msg.type === 'detail') applyDetail(msg.orderId, msg, msg.raw || null);
    else if (msg.type === 'detailProgress' && state.detail) {
      state.detail.done = (state.detail.base || 0) + msg.done;
      state.progressDetail = `배송 현황 새로고침 중… ${state.detail.done}/${state.detail.total}`;
      scheduleRender();
    } else if (msg.type === 'detailDone') { const f = state.tabResolve; state.tabResolve = null; if (f) f(); }
  });
}

/** background 가 연 상세·배송 조회 탭: 화면·응답에서 읽은 값을 background 로 보내고 끝 */
async function runDetailAuto() {
  const qs = new URLSearchParams(location.search), orderId = qs.get('orderId') || qs.get('tradeOrderId') || '',
    track = TRACK_PATH;
  const caps = [], seen = new Set(), reqs = [], reqSeen = new Set();
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d) return;
    if (d.source === 'aes-req' && !reqSeen.has(d.api + ':' + d.at)) {
      reqSeen.add(d.api + ':' + d.at);
      reqs.push(d.opts);
    }
    if (d.source === 'aes-hook' && !NOISE_URL.test(d.url) && !seen.has(d.url + d.text.length)) {
      seen.add(d.url + d.text.length);
      caps.push({ url: d.url, text: d.text.slice(0, 400000) });
    }
  });
  window.postMessage({ source: 'aes-replay' }, '*');
  const getLines = () =>
    (document.body ? document.body.innerText || '' : '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
  let res = null, loadedSince = 0;
  for (const t0 = Date.now(); Date.now() - t0 < 22000;) {
    await sleep(600);
    res = AES.extractDetail(orderId, getLines(), caps, { ref: new Date(), track });
    if (track ? res.tracking && res.tracking.no : res.eta) break;   // 배송 조회: 운송장 번호 / 상세: 예상 배송일을 읽으면 끝
    if (track ? caps.length || getLines().length > 5 : getLines().some((l) => l.includes(orderId))) {
      loadedSince = loadedSince || Date.now();
      if (Date.now() - loadedSince > (track ? 8000 : 7000)) break;
    }   // 페이지는 떴는데 값이 없으면 포기
  }
  chrome.runtime.sendMessage({
    type: 'detailResult', orderId, kind: track ? 'track' : 'detail', eta: res && res.eta, etaSrc: res && res.etaSrc,
      items: res ? res.items : [],
    tracking: res && res.tracking, protectEnd: res && res.protectEnd, payment: res && res.payment,
    raw: track ? res && trackDiagOf(res, reqs)
      : { relevant: res ? relevantLines(res.rawLines.concat(res.apiLines), TAB_WORDS) : [],
        head: res ? res.rawLines.slice(0, 40) : [] }
  });
}
