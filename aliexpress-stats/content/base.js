// 공통: 사이트 구분, 상태, 조회 기간·저장 범위, 저장소, 주문 반영, 구조 변경 감지
'use strict';
const IS_TB = /(^|\.)taobao\.com$/i.test(location.hostname);
// 사이트별 차이: 공용 표 AES.SITES(저장 키·URL·통계 옵션, lib/core.js) + 콘텐츠 전용 항목(목록 경로, 파일 이름, 환율 입력칸 [입력 키, 라벨, 툴팁, 속성, 설정 키, 자동
// 추정값])
const SITE = { ...AES.SITES[IS_TB ? 'taobao' : 'ali'], ...(IS_TB
  ? { full: '타오바오', file: 'taobao', listRe: /\/trade\/itemlist\//i, clearKeys: [],
    fx: ['fxcny', '위안→원 환율', '비워두면 원화로 결제한 주문의 (결제액 ÷ 위안 금액)으로 자동 추정', 'min="50" max="1000" step="0.1"', 'cnyRate',
      () => {
        const r = AES.taobao.estimateCnyKrw(state.orders);
        return r && r.toFixed(1);
      }] }
  : { full: '알리익스프레스', file: 'aliexpress', listRe: /\/p\/order\/index/i, clearKeys: ['notifyState', 'healthQueue'],
    fx: ['fx', 'USD 환율(원)', '비워두면 같은 상품의 두 통화 가격으로 자동 추정', 'min="500" max="3000"', 'usdRate',
      (s) => s.estimatedRates.USD && Math.round(s.estimatedRates.USD)] }) };
const K = SITE.keys, isListPage = () => SITE.listRe.test(location.pathname),
  orderPageUrl = (id) => SITE.detailUrl(id, { lastOrigin: location.origin });
const DETAIL_PATH = /\/p\/order\/detail/i.test(location.pathname),
  TRACK_PATH = /\/p\/tracking\//i.test(location.pathname);
// background 가 연 상세/배송 조회 탭
const DETAIL_AUTO = (DETAIL_PATH || TRACK_PATH) && /[?&]aesAuto=1/.test(location.search);
// background 자동 갱신 탭
const LIST_AUTO = /\/p\/order\/index/i.test(location.pathname) && /[?&]aesAuto=list/.test(location.search);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOISE_URL = /recommend|cart\.count|cookie\.render/i;

const state = {
  orders: {}, rev: 0,                               // rev: orders 가 바뀔 때마다 늘어난다 (touchOrders)
  settings: { usdRate: null, thumbs: true, auto: false, autoOpen: true, period: '1w', includeShipping: true,
    coverage: null, listTpl: null, resume: null, customsLimit: 150, protectDays: 7, catOverrides: {} },
  tab: 'summary', shipFilter: 'all', moreOpen: false, open: false, loading: false, cancel: false, progress: '',
    hold: false, held: { orders: [], counts: null },
  filter: '', captures: [], cards: [], net: [], counts: null, meta: null, listAt: 0, detail: null, listResps: [],
    listSeen: new Set(), reqLog: [], reqSeen: new Set(),
  sessionIds: new Set(), knownAtStart: new Set(), lastPageOrders: [], cut: { cutoff: null, covered: false },
    chain: null, endReason: '', libInfo: null, tabResolve: null,
  cancelDetail: false, fast: { list: '', detail: '', track: '' }, detailBusy: false, paused: null, progressDetail: '',
    detailRerun: false
};

const PERIODS = [['1w', '최근 1주일', 7], ['2w', '최근 2주일', 14], ['1m', '최근 1달', 30], ['2m', '최근 2달', 60],
  ['3m', '최근 3달', 90], ['6m', '최근 6개월', 180], ['1y', '최근 1년', 365], ['all', '전체', null]];
const periodInfo = (k) => PERIODS.find((p) => p[0] === k) || PERIODS[0];
const isoDaysAgo = (d) => {
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  t.setDate(t.getDate() - d);
  return AES.toISO(t);
};
const addDaysISO = (iso, d) => { const t = AES.fromISO(iso); t.setDate(t.getDate() + d); return AES.toISO(t); };
const cutoffOf = (k) => { const d = periodInfo(k)[2]; return d == null ? null : isoDaysAgo(d); };
const oldestOf = (os) => (os || []).map((o) => (o.date || '').slice(0, 10)).filter(Boolean).sort()[0] || null;
function coversCutoff(cutoff) {
  const c = state.settings.coverage;
  return !!(c && c.from) && (c.from === 'all' || (cutoff != null && c.from <= cutoff));
}
const needsConfirm = (k) => {
  const d = periodInfo(k)[2];
  return (d == null || d >= 60) && !coversCutoff(cutoffOf(k));
};   // 2달 이상이고 아직 안 받은 범위
const confirmHeavy = (label) =>
  confirm(`⚠ ${label} 내역을 불러옵니다.\n\n2달 이상의 내역은 로딩 시간이 길어지고, `
    + `${SITE.full}에서 봇 인증(보안 확인) 창이 뜰 수 있습니다.\n`
    + '인증 창이 뜨면 인증을 완료한 뒤 다시 시도해 주세요.\n\n계속할까요?');

/** 지금까지 받은 페이지로 충분한가? 'cutoff'(기간 도달) / 'incremental'(이미 저장된 부분에 도달) / null(계속) */
function shouldStop(pageOrders) {
  if (state.cut.cutoff == null) return null;                               // 전체: 마지막 페이지까지
  const oldest = oldestOf(pageOrders),
    inprog = Object.values(state.orders).filter((o) => o.status === 'shipping' || o.status === 'pending_ship');
  // 배송 중 주문은 기간과 무관하게 포함: 사이트가 집계한 건수를 모두 확보하거나 75일 전까지 내려가면 충분
  const c = state.counts,
    shipOk = state.settings.includeShipping === false || !c || inprog.length >= c.shipped + c.processing
      || !!(oldest && oldest < isoDaysAgo(75));
  if (oldest && oldest < state.cut.cutoff && shipOk) return 'cutoff';
  if (state.cut.covered && pageOrders && pageOrders.length && pageOrders.every((o) => state.knownAtStart.has(o.id))
    && shipOk
    // 새 주문만 받고 종료
    && !inprog.some((o) => !state.sessionIds.has(o.id) && o.date && (!oldest || o.date.slice(0, 10) <= oldest)))
      return 'incremental';
  return null;
}
function updateCoverage(reason) {
  // 가장 오래된 날짜는 일부만 받았을 수 있어 하루 여유
  const d = reason === 'cutoff' && oldestOf([...state.sessionIds].map((id) => state.orders[id] || {}));
  const from = state.meta && state.meta.hasMore === false ? 'all'
    : d ? addDaysISO(d, 1) : reason === 'incremental' && state.settings.coverage && state.settings.coverage.from;
  if (from && !state.cancel) { mergeCoverage(from); store.flush(); }
}
/** 저장 범위를 넓힌다. 최신 주문부터 이어서 받은 범위만 합쳐지므로 항상 "오늘까지 끊김 없음"이 유지된다 */
function mergeCoverage(from) {
  const old = state.settings.coverage && state.settings.coverage.from;
  if (old) from = old === 'all' || from === 'all' ? 'all' : old < from ? old : from;
  state.settings.coverage = { from, at: Date.now() };
}
function savePoint(point, pageOrders) {
  if (state.meta && state.meta.hasMore === false) state.settings.resume = null;
  else {
    const oldest = oldestOf(pageOrders);
    state.settings.resume = { ...point, oldest, at: Date.now() };
    if (oldest) mergeCoverage(addDaysISO(oldest, 1));
  }
  store.save();
}

/** state.orders 를 고친 뒤에 부른다: 저장 대상으로 표시하고 집계를 다시 하게 한다 */
function touchOrders() { store.dirty = true; state.rev++; }
const store = {
  dirty: false,                                     // 저장 안 된 주문이 있는가 (설정만 바뀌면 주문 전체를 다시 쓰지 않는다)
  _t: null, locked: false,                          // locked: 초기화 중에는 아무것도 저장하지 않는다 (진행 중이던 작업이 지운 기록을 다시 쓰지 못하게)
  async load() {
    try {
      const r = await chrome.storage.local.get([K.orders, K.settings, K.counts]), orders = r[K.orders];
      if (orders) {                                 // 저장소 로딩 중 먼저 들어온 응답은 버리지 않고 병합
        const fresh = state.orders;
        state.orders = orders;
        for (const id of Object.keys(fresh)) state.orders[id] = AES.mergeOrder(state.orders[id], fresh[id]);
        state.knownAtStart = new Set(Object.keys(orders));
        state.rev++;
        if (Object.keys(fresh).length) store.dirty = true;
      } else store.dirty = true;
      if (r[K.counts]) state.counts = r[K.counts];
      if (r[K.settings]) state.settings = { ...state.settings, ...r[K.settings] };
      delete state.settings.detailTpl;
      delete state.settings.trackTpl;   // 예전 버전이 저장한 요청 형식
      if ((state.settings.defaultsV || 0) < 1) {
        state.settings.auto = false;
        state.settings.defaultsV = 1;
        store.save();
      }   // 자동 실행 기본값을 "끔"으로 바꾼 버전: 한 번만 끈다
    } catch (_) {}
  },
  async flush() {
    clearTimeout(store._t);
    store._t = null;
    if (!store.locked) try {
      const orders = store.dirty ? { [K.orders]: state.orders } : {};
      store.dirty = false;
      await chrome.storage.local.set({ ...orders, [K.settings]: state.settings, [K.counts]: state.counts });
    } catch (_) { store.dirty = true; }
  },
  save() { if (store.locked) return; clearTimeout(store._t); store._t = setTimeout(() => store.flush(), 300); },
  /** 주문과 딸린 기록(집계, 범위·이어받기 지점, 요청 형식, 알림 기준선, 상태 보고 대기열)을 지운다. 사용자 설정은 남긴다 (범위만 남기면 다음 불러오기가 아무것도 받지 않는다) */
  async clear() {
    store.locked = true;
    clearTimeout(store._t);
    store._t = null;
    Object.assign(state.settings, { coverage: null, resume: null, listTpl: null });
    Object.assign(state, { orders: {}, counts: null, knownAtStart: new Set(), sessionIds: new Set(),
      lastPageOrders: [], cut: { cutoff: null, covered: false }, chain: null, endReason: '' });
    touchOrders();
    try {
      await chrome.storage.local.remove([K.orders, K.counts, ...SITE.clearKeys]);
      await chrome.storage.local.set({ [K.settings]: state.settings });
    } catch (_) {}
  }
};

/** 초기화 직후에는 이 페이지가 열 때 받은 1페이지 응답을 잡아 두었다가, 사용자가 조회를 시작하면 풀어 준다 */
function releaseHold() {
  const held = state.held;
  if (!state.hold) return;
  state.hold = false;
  state.held = { orders: [], counts: null };
  if (held.counts && !state.counts) state.counts = held.counts;
  ingest(held.orders);
}
function ingest(list) {
  if (state.hold) { state.held.orders.push(...list); return 0; }
  let changed = 0;
  for (const o of list) {
    if (!o || !o.id) continue;
    if (DETAIL_PATH && o.eta) o.etaSrc = 'detail';
    const prev = state.orders[o.id], merged = AES.mergeOrder(prev, o);
    if (JSON.stringify({ ...merged, updated: 0 }) !== JSON.stringify({ ...(prev || {}), updated: 0 })) {
      changed++;
      state.orders[o.id] = merged;
    }
  }
  if (changed) { touchOrders(); store.save(); scheduleRender(); }
  return changed;
}

function noteHealth(kind, info) {
  const h = state.settings.health || (state.settings.health = { fastFails: 0, etaMiss: 0, flag: null }),
    code = String(info.code || '').replace(/\d+/g, '#').slice(0, 60);
  if (kind === 'detail')
    h.etaMiss = info.total >= 3 && info.found === 0 ? (h.etaMiss || 0) + 1 : info.found > 0 ? 0 : h.etaMiss;
  else if (/^fail/.test(code) && !/^fail:button/.test(code)) {
    h.fastFails = (h.fastFails || 0) + 1;
    h.lastList = code;
  }   // 버튼이 없는 경우는 실패가 아님
  else if (code === 'done') h.fastFails = 0;
  h.flag = h.fastFails >= 2 ? `목록 빠른 모드 연속 실패 (${h.lastList})` : h.etaMiss >= 2 ? '주문 상세에서 예상 배송일을 찾지 못함' : null;
  store.save();
  const det = kind === 'detail';                    // 익명 상태 코드만 background 로 (서버 보고는 사용자가 켠 경우에만)
  try {
    chrome.runtime.sendMessage({ type: 'health',
      codes: { v: chrome.runtime.getManifest().version, kind, list: det ? undefined : code,
        detail: det ? String(state.fast.detail || '').replace(/\d+/g, '#').slice(0, 60) : undefined,
          etaFound: det ? info.found : undefined, etaTotal: det ? info.total : undefined } });
  } catch (_) {}
}
