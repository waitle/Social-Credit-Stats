// 수집: 응답 훅·DOM 스캔, 페이지 mtop 클라이언트 직접 호출(callMtop: 재시도·인증 대기 공통), 목록 불러오기 (빠른 모드 / 화면 방식 대체)
'use strict';
function scanDom(force) {
  // 타오바오·API 로 받은 데이터가 있으면 DOM 스캔 불필요
  if (IS_TB || !document.body || state.hold || (force !== true && state.listAt && !DETAIL_PATH)) return 0;
  try {
    const { orders, cards } = AES.scrapeDom(document, { ref: new Date() });
    state.cards = cards;
    return ingest(orders);
  }
  catch (e) { console.warn('[알리 주문 통계] DOM 스캔 실패', e); return 0; }
}
const hookCache = new Map();
function onHook(url, text) {
  if (typeof text !== 'string') return [];
  if (IS_TB) return tbOnHook(url, text);
  const key = text.length + ':' + text.slice(0, 60) + ':' + text.slice(-60);
  if (hookCache.has(key)) return hookCache.get(key);
  const json = AES.parseResponseText(text);
  if (!json) return [];
  if (/order\.count/i.test(url) && json.data && json.data.module) {   // 알리 자체 집계 (배송 중 / 처리 중 / 결제 대기)
    const m = json.data.module,
      c = { shipped: +m.shipped || 0, processing: +m.processing || 0, unpaid: +m.unpaid || 0, at: Date.now() };
    if (state.hold) state.held.counts = c; else { state.counts = c; store.save(); scheduleRender(); }
    return [];
  }
  if (NOISE_URL.test(url) || !/\d{12,}/.test(text)) return [];
  if (!state.captures.some((c) => c.url === url && c.len === text.length)
    && state.captures.push({ url, len: text.length, text: text.slice(0, 300000) }) > 8) state.captures.shift();
  const meta = AES.findListMeta(json);
  if (meta) {
    state.meta = meta;
    state.listAt = Date.now();
    if (!state.listSeen.has(key) && state.listSeen.add(key) && state.listResps.push(json) > 400)
      state.listResps.shift();
  }
  let os = [];
  try {
    os = AES.extractFromJson(json, { ref: new Date() });
    if (meta) for (const o of os) state.sessionIds.add(o.id);
    // 목록이 아닌 응답(상세 등)은 이미 아는 주문의 날짜/상태/금액을 덮어쓰지 않고 예상 배송일·환불 정보만 보강
    ingest(meta ? os
      : os.map((o) =>
        (!state.orders[o.id] ? o
          : { id: o.id, source: 'detail', ...(o.eta ? { eta: o.eta, etaSrc: DETAIL_PATH ? 'detail' : 'api' } : {}),
            ...(o.refund ? { refund: o.refund } : {}) })));
  } catch (err) { console.warn('[알리 주문 통계] JSON 파싱 실패', err); }
  if (meta) state.lastPageOrders = os;
  if (hookCache.set(key, os).size > 60) hookCache.delete(hookCache.keys().next().value);
  return os;
}
function initCollect() {
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d) return;
    if (d.source === 'aes-net') {
      if (state.net.push({ url: d.url, len: d.len, via: d.via, body: d.body }) > 150) state.net.shift();
    }
    else if (d.source === 'aes-hook') onHook(d.url, d.text);
    else if (d.source === 'aes-mtop-res') { const f = pendingCalls.get(d.id); if (f) f(d); }
    else if (d.source === 'aes-libinfo') state.libInfo = d.info;
    else if (d.source === 'aes-req' && !state.reqSeen.has(d.api + ':' + d.at)) {
      state.reqSeen.add(d.api + ':' + d.at);
      if (state.reqLog.push({ api: d.api, opts: d.opts, at: d.at }) > 80) state.reqLog.shift();
    }
  });
  window.postMessage({ source: 'aes-replay' }, '*');               // 이 스크립트가 뜨기 전에 도착한 응답 재수신
  let t;
  new MutationObserver(() => {
    clearTimeout(t);
    t = setTimeout(scanDom, 900);
  }).observe(document.documentElement, { childList: true, subtree: true });
}

const pendingCalls = new Map();
let callSeq = 0;
/** 페이지의 lib.mtop.request 를 opts 그대로 호출 → { ok, json } (서명/토큰/보안 처리는 페이지 클라이언트가 수행) */
const libCall = (opts) => new Promise((resolve) => {
  const id = ++callSeq, done = (d) => {
    clearTimeout(timer);
    pendingCalls.delete(id);
    resolve(d);
  }, timer = setTimeout(() => done({ ok: false, json: { error: 'timeout' } }), 25000);
  pendingCalls.set(id, done);
  window.postMessage({ source: 'aes-mtop', id, opts }, '*');
});
const pool = (list, n, fn) => {
  const q = list.slice();
  return Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => {
    while (q.length && !state.cancelDetail) await fn(q.shift());
  }));
};
/** 페이지의 lib.mtop 후킹 상태를 확인 (lib 가 아직 로드되지 않았을 수 있어 최대 3초 재확인) → 사용 가능 여부 */
async function libReady() {
  for (let i = 0; i < 60; i++, await sleep(50)) {
    state.libInfo = null;
    window.postMessage({ source: 'aes-libinfo-req' }, '*');
    for (let w = 0; w < 10 && !state.libInfo; w++) await sleep(10);
    if (state.libInfo && state.libInfo.hooked) return true;
  }
  return false;
}
const noLib = () => 'fail:no-lib(' +
  (state.libInfo ? `lib=${state.libInfo.hasLib} mtop=${state.libInfo.hasMtop} request=${state.libInfo.requestType}`
    : 'noinfo') + ')';

const captchaVisible = () =>
  !!document.querySelector('#baxia-dialog-content, .baxia-dialog, #nocaptcha, .nc-container, '
    + 'iframe[src*="punish"], iframe[src*="captcha"], [id^="sufei-dialog"]');
/** 보안 인증 대기: 사용자가 인증을 마칠 때까지 간격을 늘려 가며 같은 요청을 다시 시도. again() → {json|ok} | {why, captcha} */
async function waitCaptcha(again, label) {
  // 테스트용으로 줄일 수 있음
  const poll = state.settings.captchaPollMs || null, limit = state.settings.captchaTimeoutMs || 5 * 60 * 1000;
  // 상세 조회는 중단 버튼·진행 문구가 따로 있다
  const steps = poll ? [poll] : [3000, 3000, 5000, 5000, 10000, 10000, 15000, 20000], t0 = Date.now(),
    isDetail = label === 'detail';
  try {
    state.paused = { kind: 'captcha', since: t0 };
    for (let k = 0; Date.now() - t0 < limit && !(isDetail ? state.cancelDetail : state.cancel); k++) {
      state[isDetail ? 'progressDetail'
        : 'progress'] = `보안 인증이 필요합니다 — 알리 페이지에서 인증을 완료하면 자동으로 이어집니다 (${Math.max(0,
          Math.round((limit - (Date.now() - t0)) / 1000))}초)`;
      scheduleRender();
      await sleep(captchaVisible() ? Math.min(1500, steps[0]) : steps[Math.min(k, steps.length - 1)]);
      const r = !captchaVisible() && await again();                   // 인증 창이 떠 있는 동안은 요청을 보내지 않는다
      if (r && (r.json || !r.captcha)) return r;              // 다른 종류의 실패로 바뀌었으면 호출한 쪽이 판단
    }
  } finally { state.paused = null; }
  return { why: 'captcha-timeout', captcha: true };
}
/** mtop 호출 1건 (알리 목록·상세·배송 조회, 타오바오 목록·상세 공통) → then(json, 호출 전 받은 주문 ID) 결과 | { why, captcha, sawCaptcha }
 *  retry(목록): 인증 창이 떠 있으면 먼저 기다리고 일시 오류는 두 번 다시 시도. 보안 인증이면 끝날 때까지 기다렸다가 같은 요청을 다시 보낸다.
 *  untilOk(타오바오 상세): 인증을 기다리는 동안은 다른 실패도 인증으로 보고 계속 다시 시도한다.
 *  시간 초과도 인증 창이 응답을 붙잡고 있는 경우가 많아 인증으로 본다 (알리 상세는 인증 창이 보일 때만 — 아니면 기다리지 않고 탭으로 넘긴다) */
async function callMtop(opts, { retry = false, untilOk = false, then = (json) => ({ json }) } = {}) {
  const kind = retry ? 'list' : 'detail', stopped = () => (retry ? state.cancel : state.cancelDetail);
  const once = async () => {
    const known = new Set(state.sessionIds), r = await libCall(opts), j = r.json;
    if (r.ok && j && Array.isArray(j.ret) && /^SUCCESS/i.test(j.ret[0] || '')) return then(j, known);
    const why = (j && j.ret && j.ret[0]) || (j && (j.error || j.message)) || 'no-response',
      d = why + ' ' + JSON.stringify((j && (j.data || j.ret)) || '').slice(0, 300);
    return { why: (retry ? 'api:' : '') + why,
      captcha: AES.isCaptcha(untilOk ? why : d) || (IS_TB && TB_FAIL_CAPTCHA.test(d))
        || (why === 'timeout' && (retry || IS_TB || captchaVisible())) };
  };
  if (retry && captchaVisible()) {
    const w = await waitCaptcha(async () => ({ json: true }), kind);
    if (w.why) return w;
  }
  let r = await once();
  for (let k = 0; retry && !r.json && !r.captcha && r.why !== 'norepeat' && k < 2 && !stopped(); k++) {
    await sleep(1500 * (k + 1));
    r = await once();
  }
  const again = untilOk ? () => once().then((x) => (x.json ? x : { ...x, captcha: true })) : once;
  return !r.json && r.captcha && !stopped() ? { ...(await waitCaptcha(again, kind)), sawCaptcha: true } : r;
}

const dataToStr = (d) => (typeof d === 'string' ? d : JSON.stringify(d));
const strToData = (like, str) => (typeof like === 'string' ? str : JSON.parse(str));
function tokensOf(json, out = {}) {   // 응답의 linkage 안 문자열 값(토큰)을 경로별로
  (function walk(n, p, d) {
    if (typeof n === 'string') {
      if (n.length >= 6) out[p] = n;
    } else if (n && typeof n === 'object' && d <= 6) for (const k of Object.keys(n)) walk(n[k], p + '/' + k, d + 1);
  })(json && json.data && json.data.linkage, '', 0);
  return out;
}
const esc1 = (x) => JSON.stringify(x).slice(1, -1);
function replaceTokens(data, a, b) {
  for (const p of Object.keys(a))
    if (b[p] != null && b[p] !== a[p])
      for (const f of [(x) => x, esc1, (x) => esc1(esc1(x))]) data = data.split(f(a[p])).join(f(b[p]));
  return data;
}
const bumpPage = (data) => data.replace(/(pageIndex\\*"\s*:\s*\\*"?)(\d+)/g, (m, p, n) => p + (parseInt(n, 10) + 1));
const listReqs = () => state.reqLog.filter((r) => /order\.list/i.test(r.api));
function afterPage(chain, pageOrders) {
  state.chain = chain;
  savePoint({ tpl: chain.tpl, dataCur: chain.dataCur, prevT: chain.prevT, curT: chain.curT,
    pageNo: state.meta ? state.meta.pageIndex || 0 : 0 }, pageOrders);
}

/** 화면 조작 없이 다음 페이지들을 페이지 자신의 mtop 클라이언트로 직접 요청.
 *  반환: 'done' | 'cancel' | 'paused:사유'(받은 것 유지, 이어서 불러오기 가능) | 'fail:사유'(처음부터 안 됨 → 화면 방식으로 전환) */
async function loadAllFast() {
  if (!(state.meta && state.meta.hasMore)) return 'done';
  if (AES.EXTRA.flags.disableFastList) return 'fail:disabled-by-config';
  const stop = () => { const w = shouldStop(state.lastPageOrders); if (w) state.endReason = w; return w; };
  if (stop()) return 'done';                                       // 첫 페이지만으로 충분하면 추가 요청 없이 종료
  if (!(await libReady())) return noLib();
  // L.chain: 지금 이어 가는 요청 형식 (같은 접속에서 이전에 이어받던 체인이 있으면 그대로) / progressed·resumed: 이미 받은 것이 있음 → 실패해도 '일시정지'
  const L = { chain: state.chain, progressed: false, resumed: false, jumpTried: false };
  const fail = (why) => (L.progressed || L.resumed || state.chain ? 'paused:' : 'fail:') + why;
  const callList = async (opts) => {                               // 요청 + 새 주문 확인 → { json, os } | { why, captcha }
    const r = await callMtop(opts, { retry: true, then: (json, known) => {
      const os = onHook('fast:list', JSON.stringify(json));
      return os.some((o) => !known.has(o.id)) ? { json, os } : { why: 'norepeat' };
    } });
    if (!r.json) state.fast.listWhy = r.why;
    return r;
  };
  // 체인의 다음 페이지 1개 → { json, os, dataNext } | { why, captcha }
  const step = async (c) => {
    const dataNext = bumpPage(replaceTokens(c.dataCur, c.prevT, c.curT));
    let opts;
    try { opts = { ...c.tpl, data: strToData(c.tpl.data, dataNext) }; } catch (_) { return { why: 'data-parse' }; }
    const r = await callList(opts);
    return r.json ? { ...r, dataNext } : r;
  };
  const take = (c, r) => {                                         // 받은 페이지 반영 + 새 체인
    L.progressed = true;
    state.lastPageOrders = r.os;
    afterPage(L.chain = { tpl: c.tpl, dataCur: r.dataNext, prevT: c.curT, curT: tokensOf(r.json) }, r.os);
  };
  const advance = (c, r) => {
    take(c, r);
    state.progress = `목록 불러오는 중(빠른 모드)… ${Object.keys(state.orders).length}건`;
    scheduleRender();
    fetchDetails(false);                                           // 새로 발견된 배송 대기·진행 주문의 예상 배송일 조회를 동시에 진행
  };
  // 저장된 이어받기 지점(중단/인증 대기/기간 확장)으로 건너뛸 수 있는가: 기간을 넓혀 더 오래된 내역이 필요하고(저장 범위 안이면 사이의 배송 중 주문도 갱신해야 해서 건너뛰지 않음),
  // 새 주문을 모두 받았고(= 지금 페이지가 이미 아는 주문뿐), 저장 지점이 더 뒤에 있을 때 (접속당 한 번)
  const jump = () => {
    const rs = state.settings.resume, pg = state.lastPageOrders || [];
    if (L.jumpTried || state.cut.covered || !(rs && rs.tpl && rs.dataCur && rs.prevT && rs.curT) || !pg.length
      || !pg.every((o) => state.knownAtStart.has(o.id)) || !(rs.pageNo > (state.meta.pageIndex || 0))) return null;
    L.jumpTried = L.resumed = true;
    return rs;
  };
  /** 체인이 없을 때: 저장된 요청 형식으로 바로 2페이지 요청, 없거나 틀리면 "주문 더 보기"를 한 번만 눌러 형식을 학습 */
  async function start() {
    const saved = state.settings.listTpl;
    if (saved && saved.opts && saved.prevTokens && state.meta.pageIndex <= 1 && state.listResps.length) {
      const first = state.listResps[state.listResps.length - 1],
        dataNext = replaceTokens(dataToStr(saved.opts.data), saved.prevTokens, tokensOf(first));
      // 형식이 깨졌으면 예외
      const again = async () => callList({ ...saved.opts, data: strToData(saved.opts.data, dataNext) });
      const r = await again().catch(() => ({ why: 'exception' }));
      if (r.json) {
        state.fast.listTpl = 'saved';
        take({ tpl: saved.opts, curT: tokensOf(first) }, { ...r, dataNext });
        return stop() ? 'done' : null;
      }
      if (r.captcha || state.cancel) return state.cancel ? 'cancel' : fail(r.why);   // 인증이 필요한 것이지 형식이 틀린 게 아님 → 유지
      state.settings.listTpl = null;
      store.save();
      state.fast.listTpl = 'saved-failed(' + r.why + ')';
    }
    let reqs = listReqs();
    if (reqs.length < 2) {
      const before = reqs.length, btn = findMoreButton(), at = state.listAt;
      if (!btn) return 'fail:button';
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      for (const t0 = Date.now(); Date.now() - t0 < 12000 && state.listAt === at;) await sleep(40);
      await sleep(80);
      if ((reqs = listReqs()).length <= before) return 'fail:learn(요청 ' + reqs.length + '개)';
    }
    if (state.listResps.length < 2) return 'fail:resps';
    const tpl = reqs[reqs.length - 1].opts, [prev, cur] = state.listResps.slice(-2);
    L.chain = { tpl, dataCur: dataToStr(tpl.data), prevT: tokensOf(prev), curT: tokensOf(cur) };
    state.settings.listTpl = { opts: tpl, prevTokens: L.chain.prevT };
    state.fast.listTpl = 'learned';   // 바로 저장 (다음 접속에서 실패하면 지우고 재학습)
    L.progressed = true;
    afterPage(L.chain, state.lastPageOrders);
    return stop() ? 'done' : null;
  }
  for (let i = 0; i < 800 && state.meta.hasMore && !state.cancel; i++) {
    const to = jump();
    if (!to && !L.chain) { const w = await start(); if (w) return w; continue; }
    const r = await step(to || L.chain);
    if (!r.json) {
      if (state.cancel) return 'cancel';
      if (to && !r.captcha) {
        state.settings.resume = null;
        store.save();
        state.fast.resumeJump = 'failed(' + r.why + ')';
        L.resumed = false;
        continue;
      }   // 지점이 만료됐으면 버리고 차례대로
      return fail(r.why);
    }
    if (to) state.fast.resumeJump = 'ok(p' + state.meta.pageIndex + ')';
    advance(to || L.chain, r);
    if (stop()) return 'done';
  }
  return state.cancel ? 'cancel' : 'done';
}

const MORE_RE = /^(더\s?보기|주문\s?더\s?보기|더\s?많은\s?주문.*|view\s?more.*|show\s?more.*|load\s?more.*|see\s?more.*|more orders|view orders)$/i;
function findMoreButton() {
  const exact = state.meta && state.meta.moreText ? state.meta.moreText.trim() : '', cands = [];
  for (const el of document.querySelectorAll('button, [role="button"], a, div, span')) {
    const t = (el.innerText || '').trim(), hit = !!(exact && t === exact);
    if (!t || t.length > 30 || !(hit || MORE_RE.test(t))) continue;
    const r = el.getBoundingClientRect();
    if (r.width && r.height)
      cands.push({ el, hit, btn: el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' });
  }
  const p = cands.some((c) => c.hit) ? cands.filter((c) => c.hit) : cands;
  return p.length ? (p.find((c) => c.btn) || p[p.length - 1]).el : null;
}
async function clickMoreLoop() {
  let stall = 0;
  for (let i = 0; i < 400 && !state.cancel; i++) {
    // 마지막 페이지까지 로드됐거나 기간 도달
    const stop = !(state.meta && state.meta.hasMore === false) && shouldStop(state.lastPageOrders);
    if (stop) state.endReason = stop;
    if (stop || (state.meta && state.meta.hasMore === false)) break;
    const beforeN = Object.keys(state.orders).length, beforeAt = state.listAt,
      btn = (window.scrollTo(0, document.documentElement.scrollHeight), await sleep(350), findMoreButton());
    if (!btn) { if (++stall >= 4) return '"주문 더 보기" 버튼을 찾지 못해 중단'; await sleep(900); continue; }
    btn.scrollIntoView({ block: 'center' });
    await sleep(200);
    btn.click();
    for (const t0 = Date.now(); Date.now() - t0 < 12000 && state.listAt === beforeAt && !state.cancel
      && Object.keys(state.orders).length <= beforeN;) await sleep(250);
    await sleep(600);
    scanDom();
    const n = Object.keys(state.orders).length;
    state.progress = `주문 목록 불러오는 중… ${n}건 수집`;
    render();
    if (n !== beforeN || state.listAt !== beforeAt) stall = 0; else if (++stall >= 3) return '더 이상 새 주문이 로드되지 않아 중단';
  }
  return '완료';
}

/** 목록 불러오기 (알리·타오바오 공통). opts.auto: 페이지를 열 때 자동 실행 / confirmed: 이미 경고를 확인함 / background: 경고 없이 추가분만 / noDetails */
async function loadAll(opts = {}) {
  if (state.loading) return;
  releaseHold();
  let key = state.settings.period || '1w';
  if (opts.background && needsConfirm(key)) key = '1w';
  else if (!opts.confirmed && needsConfirm(key) && !confirmHeavy(periodInfo(key)[1])) {
    if (!opts.auto) { state.progress = '취소됨'; render(); return; }
    state.settings.period = key = '1w';
    store.save();                // 자동 실행에서 거절하면 기본값(1주일)으로 진행
  }
  const label = periodInfo(key)[1], cutoff = cutoffOf(key), covered = coversCutoff(cutoff), rs = state.settings.resume;
  state.cut = { cutoff, covered };
  state.loading = true;
  state.cancel = false;
  state.endReason = '';
  state.progress = covered ? `${label} · 저장된 내역 이후 추가분 확인 중…`
    : rs && rs.oldest ? `${label} 주문 목록 이어서 불러오는 중… (${rs.oldest} 이전부터)` : `${label} 주문 목록 불러오는 중…`;
  render();
  let res, why = '완료';
  if (!IS_TB) for (let i = 0; i < 30 && !state.counts; i++) await sleep(50);   // 배송 중 주문 수(알리 집계)가 필요한 판단이 있어 잠깐 대기
  try { res = await (IS_TB ? tbPages() : loadAllFast()); } catch (e) { res = 'fail:exception ' + e.message; }
  state.fast.list = res;
  const paused = /^paused:/.test(res), failed = IS_TB && /^fail:/.test(res);
  // 알리: 상태 기록, 빠른 모드가 처음부터 안 되면 화면 방식("주문 더 보기" 클릭)으로. 받던 중(일시정지)이면 처음부터 다시 훑지 않는다
  if (!IS_TB) {
    if (!paused && res !== 'cancel') noteHealth('list', { code: res });
    if (res === 'done') why = '완료(빠른 모드)';
    else if (/^fail:/.test(res)) {
      state.progress = `빠른 모드 실패(${res}) → 화면 방식으로 전환`;
      render();
      why = await clickMoreLoop();
    }
    if (res !== 'done' && !paused) window.scrollTo(0, 0);
  }
  state.loading = false;
  state.paused = null;
  if (!state.cancel && !paused && !failed
    && (res === 'done' || why === '완료' || (state.meta && state.meta.hasMore === false) || state.endReason))
      updateCoverage(state.endReason);
  store.flush();
  const n = Object.keys(state.orders).length, r2 = state.settings.resume,
    upto = r2 && r2.oldest ? `, ${r2.oldest}까지` : '';
  state.progress = paused
    ? `${/captcha/i.test(res) || (IS_TB && TB_FAIL_CAPTCHA.test(res))
      ? `보안 인증이 필요합니다. ${SITE.name} 페이지에서 인증을 완료한 뒤 "이어서 불러오기"를 누르세요`
        : `오류로 멈췄습니다 (${res.slice(7, 70)}). "이어서 불러오기"로 ${IS_TB ? '계속할 수 있습니다' : '다시 시도하세요'}`} · ${n}건 저장됨${upto}`
    : failed ? `목록을 불러오지 못했습니다 (${res.slice(5, 80)}). 로그인 상태와 페이지를 확인하고 다시 시도하세요 · ${n}건 저장됨`
    : state.cancel ? `중단됨 · ${n}건 저장됨${upto} — "이어서 불러오기"로 계속할 수 있습니다`
    : `${label} ${state.endReason === 'incremental' ? '추가분 확인' : '목록'} ${why} · 총 ${n}건 저장됨`;
  render();
  if (!state.cancel && !opts.noDetails) fetchDetails(false);
}
