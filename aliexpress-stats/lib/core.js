// 알리 주문 통계 - 날짜·금액·상태 파싱, 텍스트 줄 파서, 공용 유틸
(function (g) {
  'use strict';
  const AES = g.AES || (g.AES = {});
  const pad = (n) => String(n).padStart(2, '0'), DAY = 86400000;
  const toISO = (d, withTime) =>
    (!d || isNaN(d) ? null
      : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
        (withTime ? `T${pad(d.getHours())}:${pad(d.getMinutes())}` : ''));
  const fromISO = (s) => {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
  };
  const epochToDate = (v) => {
    const n = Number(v);
    return n > 1e12 && n < 4e12 ? new Date(n) : n > 1e9 && n < 4e9 ? new Date(n * 1000) : null;
  };
  const stripHtml = (v) =>
    (typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : v);
  const firstOf = (o, keys) => { for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return null; };
  // [[결과, 정규식], ...] 에서 처음 맞는 결과
  const pickRe = (table, t, def) => { for (const [k, re] of table) if (re.test(t)) return k; return def; };
  const median = (a) => {
    const b = a.slice().sort((x, y) => x - y), m = b.length >> 1;
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  };

  const MON = 'jan|feb|mar|apr|may|jun|jul|aug|sept|sep|oct|nov|dec';
  const monNum = (s) => 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(s.slice(0, 3).toLowerCase()) / 3 + 1;
  const DATE_RES = [
    [/(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})/g, (m) => ({ y: +m[1], mo: +m[2], d: +m[3], iso: true })],
    [/(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/g, (m) => ({ y: +m[1] || 0, mo: +m[2], d: +m[3] })],
    [new RegExp('\\b(' + MON + ')[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s*,?\\s*(\\d{4})\\b)?', 'gi'),
      (m) => ({ y: +m[3] || 0, mo: monNum(m[1]), d: +m[2] })],
    [new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(' + MON + ')[a-z]*\\.?(?:\\s*,?\\s*(\\d{4})\\b)?', 'gi'),
      (m) => ({ y: +m[3] || 0, mo: monNum(m[2]), d: +m[1] })]];

  // 문자열 속 날짜들 → [{ date, hasTime }]. opts.ref: 연도 없는 날짜의 기준일, opts.prefer: 'future' | 'past'
  function parseDates(text, opts) {
    const ref = (opts && opts.ref) || new Date(), prefer = (opts && opts.prefer) || 'future';
    const t = String(text == null ? '' : text), found = [], out = [];
    for (const [re, f] of DATE_RES)
      for (const m of t.matchAll(re)) found.push({ i: m.index, e: m.index + m[0].length, ...f(m) });
    for (const f of found.slice()) {   // 범위 뒤쪽의 월 생략: "11월 8일 - 14일", "Nov 8 - 14"
      const rest = t.slice(f.e), r = !f.iso && rest.match(/^\s*[-~–—]\s*(\d{1,2})(?:\s*일)?(?![\d:월]|\s*월)/);
      if (r && +r[1] >= f.d && +r[1] <= 31)
        found.push({ i: f.e + rest.indexOf(r[1]), e: f.e + r[0].length, y: f.y, mo: f.mo, d: +r[1] });
    }
    found.sort((a, b) => a.i - b.i);
    let lastE = -1, prev = null;
    for (const f of found) {
      if (f.i < lastE) continue;
      lastE = f.e;
      if (f.mo < 1 || f.mo > 12 || f.d < 1 || f.d > 31) continue;
      let y = f.y || ref.getFullYear();
      const d0 = new Date(y, f.mo - 1, f.d);   // 연도가 없으면 기준일 근처로 보정
      if (!f.y)
        y += prefer === 'future' && d0 < new Date(ref.getTime() - 60 * DAY) ? 1
          : prefer === 'past' && d0 > new Date(ref.getTime() + 7 * DAY) ? -1 : 0;
      let d = new Date(y, f.mo - 1, f.d);
      if (!f.y && prev && d < prev) d = new Date(y + 1, f.mo - 1, f.d);   // 12월 20일 ~ 1월 5일
      const tm = t.slice(f.e, f.e + 16).match(/^\s*,?\s*(?:at\s*|\s)?(\d{1,2}):(\d{2})/i),
        hasTime = !!(tm && +tm[1] < 24);
      if (hasTime) d.setHours(+tm[1], +tm[2]);
      out.push({ date: d, hasTime });
      prev = d;
    }
    return out;
  }

  const CUR = { '₩': 'KRW', KRW: 'KRW', '원': 'KRW', 'US$': 'USD', USD: 'USD', '$': 'USD', 'CA$': 'CAD', 'A$': 'AUD',
    '€': 'EUR', EUR: 'EUR', '£': 'GBP', GBP: 'GBP', 'CN¥': 'CNY', CNY: 'CNY', RMB: 'CNY', '¥': 'JPY', JPY: 'JPY' };
  const currencyOf = (sym) => CUR[String(sym || '').replace(/\s/g, '').toUpperCase()] || null;

  function parseAmount(numStr, cur) {
    let s = String(numStr).replace(/[^\d.,-]/g, '').replace(/[.,]+$/, '');
    if (!s) return NaN;
    if (cur === 'KRW' || cur === 'JPY') return parseFloat(s.replace(/[.,]/g, ''));
    const hasDot = s.includes('.'), hasCom = s.includes(',');
    if (hasDot && hasCom)
      s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (hasCom) s = /,\d{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
    else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
    return parseFloat(s);
  }

  const MONEY_RE = /(US\s?\$|CA\s?\$|A\$|CN¥|[₩$€£¥]|\b(?:KRW|USD|EUR|GBP|JPY|CNY|RMB)\b)\s*(-?\d[\d.,]*)|(-?\d[\d.,]*)\s*(원|€|\b(?:KRW|USD|EUR|GBP)\b)/gi;
  const findMoney = (text) =>
    [...String(text == null ? '' : text).matchAll(MONEY_RE)].map((m) => {
      const currency = currencyOf(m[1] || m[4]);
      return { amount: parseAmount(m[2] || m[3], currency), currency, index: m.index, raw: m[0] };
    })
      .filter((x) => isFinite(x.amount));
  const moneyIn = (...texts) => {
    for (const t of texts) { const m = findMoney(t)[0]; if (m) return { amount: m.amount, currency: m.currency }; }
    return null;
  };

  function parseMoney(v, defCur) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? { amount: v, currency: defCur || null } : null;
    const withCur = (m) => m && { amount: m.amount, currency: m.currency || defCur || null };
    if (typeof v === 'object') {
      for (const k of ['formattedPrice', 'formatted', 'formattedAmount', 'displayPrice', 'priceText', 'text',
        'display']) if (typeof v[k] === 'string' && findMoney(v[k]).length) return withCur(findMoney(v[k])[0]);
      const a = firstOf(v, ['amount', 'value', 'minAmount', 'price']),
        c = currencyOf(v.currency || v.currencyCode || v.cur) || defCur || null;
      if (typeof a === 'number' && isFinite(a)) return { amount: a, currency: c };
      return typeof a === 'string' && /^[\d.,]+$/.test(a.trim()) ? { amount: parseAmount(a, c), currency: c } : null;
    }
    const s = String(v), r = findMoney(s)[0];
    if (r) return withCur(r);
    if (/^\s*[\d.,]+\s*$/.test(s)) {
      const a = parseAmount(s, defCur);
      return isFinite(a) ? { amount: a, currency: defCur || null } : null;
    }
    return null;
  }

  const BUTTON_RE = /^(cancel( order)?|주문\s*취소|취소(하기)?|취소\s*요청|refund|환불(\s*(요청|신청))?|return|반품|confirm( received| receipt)?|구매\s*확정|수령\s*확인|track( order| package)?|배송\s*조회|review|리뷰(\s*작성)?|buy again|다시\s*구매|pay now|결제하기|지금\s*결제|delete|삭제|more|더\s*보기|order details?|주문\s*상세|상세\s*보기)$/i;
  const STATUS_RES = [['event', /참여\s*완료|이벤트/], ['cancelled', /cancel|closed|취소|已取消|已关闭|주문\s*종료/i],
    ['refund', /refund|환불|退款/i],
    ['unpaid', /awaiting payment|pending payment|unpaid|결제\s*대기|결제\s*필요|지불\s*대기|待付款/i],
    ['shipping',
      /shipped|in transit|awaiting delivery|out for delivery|on the way|being delivered|delivering|배송\s*중|배송\s*출발|발송\s*(됨|완료)|운송\s*중|수령\s*대기|待收货|已发货|运输中/i],
    ['pending_ship',
      /^\s*처리\s*중\s*$|awaiting shipment|to be shipped|to ship|ready to ship|processing|preparing|배송\s*(준비|대기)|발송\s*(준비|대기|전)|출고|상품\s*준비|待发货|等待发货|备货/i],
    ['delivered', /\bdelivered\b|completed|finished|received|배송\s*완료|배달\s*완료|수령\s*완료|구매\s*확정\s*완료|완료|已完成|已签收|交易成功/i]];
  function classifyStatus(text, fromKey) {   // fromKey: API 상태 값이면 true (화면의 "취소" 같은 버튼 문구를 거르지 않음)
    const t = String(text || '').replace(/<[^>]*>/g, '').trim();
    return !t || t.length > 60 || (!fromKey && BUTTON_RE.test(t)) ? 'unknown' : pickRe(STATUS_RES, t, 'unknown');
  }
  const STATUS_LABEL = { event: '이벤트', unpaid: '결제 대기', pending_ship: '배송 전', shipping: '배송 중', delivered: '배송 완료',
    cancelled: '취소', refund: '환불', unknown: '알 수 없음' };

  const DATE_LABEL = /(주문\s*(일|날짜|일자|시간)|Order\s*(date|time|placed)|Placed\s*on|Ordered\s*on)/i;
  const TOTAL_LABEL = /(주문\s*(총액|금액)|총\s*(결제|금액|주문)?\s*금?액?|합계|결제\s*금액|Order\s*total|Total|Paid|Amount)/i;
  const TOTAL_EXCLUDE = /(할인|discount|shipping|배송비|coupon|쿠폰|saved|절약)/i,
    DISCOUNT_LABEL = /(할인|쿠폰|절약|절감|Discount|Coupon|Saved|Savings|You saved)/i;
  const DISCOUNT_EXCLUDE = /(보상|compensation|delay|지연|적립|cashback|캐시백|사용\s*가능|받기|available|이상\s*구매|이상\s*주문|spend|구매\s*시)/i;
  const ETA_LABEL = /(예상\s*(배송|도착|배달|수령)|배송\s*(예정|기간|일정)|도착\s*(예정|날짜|일)|배달\s*예정|수령\s*예정|Estimated|Expected|Delivery\s*(by|date|estimate|time)|Deliver(y)?\s*by|Arrives?|Arrival|Get\s*it\s*by)/i;
  const ETA_WEAK = /^\s*배송\s*[:：]\s*\S/,
    ETA_EXCLUDE = /(protection|보호|confirm|확인|auto|자동|return|반품|refund|환불|expire|만료)/i;
  const PROTECT_LABEL = /(구매자\s*보호|보호\s*기간|buyer\s*protection|자동\s*(구매\s*)?(확정|확인|수령)|auto[-\s]*(confirm|complete)|confirm\s*(receipt|delivery|received)[^\n]{0,30}(within|before|by)|수령\s*확인[^\n]{0,20}(까지|이내|남)|확인\s*기한)/i;

  const EXTRA = { eta: [], protect: [], flags: {} };   // 중앙 서버 원격 설정으로 보강하는 라벨·기능 플래그 (재배포 없이 알리 문구 변경에 대응)
  const CAPTCHA_RE = /USER_VALIDATE|RGV587|PUNISH|X5SEC|NOCAPTCHA|CAPTCHA|SLIDE_|被挤爆|滑动|验证/i,
    isCaptcha = (text) => CAPTCHA_RE.test(String(text || ''));
  const DEFAULT_SERVER = 'https://social-credit.156048.xyz';
  // 사이트 어댑터: 사이트별 차이(저장 키, 주문 목록·상세 URL, 통계 옵션, 주문 통화)를 한 표에 둔다. 각 화면은 site 분기 대신 AES.SITES[site] 를 참조
  const aliOrigin = (settings) => (settings && settings.lastOrigin) || 'https://www.aliexpress.com',
    q = encodeURIComponent;
  const SITES = {
    ali: { id: 'ali', name: '알리', prefix: '',
      keys: { orders: 'orders', settings: 'settings', counts: 'counts', notify: 'notifyState' }, currency: null,
      listUrl: (settings) => `${aliOrigin(settings)}/p/order/index.html`,
        detailUrl: (id, settings) => `${aliOrigin(settings)}/p/order/detail.html?orderId=${q(id)}`,
      statsOptions: (settings, orders, extra) => AES.statsOptions(settings, extra) },
    taobao: { id: 'taobao', name: '타오바오', prefix: 'tb_',
      keys: { orders: 'tb_orders', settings: 'tb_settings', counts: 'tb_counts', notify: 'tb_notifyState' },
        currency: 'CNY',
      listUrl: () => 'https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm',
        detailUrl: (id) => `https://trade.taobao.com/trade/detail/trade_order_detail.htm?biz_order_id=${q(id)}`,
      statsOptions: (settings, orders, extra) => AES.taobao.statsOptionsFor(settings, orders, extra) }
  };
  function applyRemoteConfig(cfg) {
    const compile = (arr) =>
      (Array.isArray(arr) ? arr : []).slice(0, 20).filter((x) => typeof x === 'string' && x.length <= 200)
      .map((x) => { try { return new RegExp(x, 'i'); } catch (_) { return null; } }).filter(Boolean);
    const p = (cfg && cfg.parser) || {};
    return Object.assign(EXTRA, { eta: compile(p.etaLabels), protect: compile(p.protectLabels),
      flags: cfg && cfg.flags && typeof cfg.flags === 'object' ? cfg.flags : {} });
  }

  // 숫자 없는 라벨 줄은 다음 줄과 이어 읽는다
  const joinNext = (lines, i) => (!/\d/.test(lines[i]) && lines[i + 1] ? lines[i] + ' ' + lines[i + 1] : lines[i]);
  const etaOf = (ds, text) =>
    ({ start: toISO(ds[0].date, ds[0].hasTime), end: toISO(ds[ds.length - 1].date, ds[ds.length - 1].hasTime),
      text: String(text).slice(0, 80) });

  const labeled = (l, re, kind) => re.test(l) || EXTRA[kind].some((r) => r.test(l));   // 기본 라벨 + 원격 설정 라벨
  function scanLines(lines, max, ok, join, f) {   // ok 인 줄(join 이면 다음 줄과 이어 읽음)에서 f 가 처음 낸 값
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l && l.length <= max && ok(l)) { const r = f(join ? joinNext(lines, i) : l); if (r) return r; }
    }
    return null;
  }
  function pickEta(lines, ref, allowWeak) {
    const eta = (l) => { const ds = parseDates(l, { ref, prefer: 'future' }); return ds.length ? etaOf(ds, l) : null; };
    return scanLines(lines, 200, (l) => labeled(l, ETA_LABEL, 'eta') && !ETA_EXCLUDE.test(l), true, eta)
      || (allowWeak && scanLines(lines, 120, (l) => ETA_WEAK.test(l) && !ETA_EXCLUDE.test(l), false, eta)) || null;
  }
  function pickProtection(lines, ref) {   // 구매자 보호 종료일: "구매자 보호 기간 확인 11월 30일" 또는 "자동 구매 확정까지 12일 3시간" → ISO
    ref = ref || new Date();
    return scanLines(lines, 200, (l) => labeled(l, PROTECT_LABEL, 'protect'), true, (jl) => {
      const ds = parseDates(jl, { ref, prefer: 'future' }),
        r = jl.match(/(\d{1,3})\s*(?:일|days?|d(?![a-z]))\s*(?:(\d{1,2})\s*(?:시간|hours?|h(?![a-z])))?/i);
      return ds.length ? toISO(ds[ds.length - 1].date, ds[ds.length - 1].hasTime)
        : r ? toISO(new Date(ref.getTime() + r[1] * DAY + (r[2] || 0) * 3600000), true) : null;
    });
  }

  function parseLines(lines, opts) {   // 텍스트 줄(DOM 카드 / JSON 문자열) → 주문일·상태·총액·할인·ETA·보호 기간
    opts = opts || {};
    const ref = opts.ref || new Date();
    const res = { date: null, status: 'unknown', statusText: '', total: null, discount: null, eta: null };
    const st = lines.find((l) => l.length <= 40 && classifyStatus(l) !== 'unknown');
    if (st) { res.status = classifyStatus(st); res.statusText = st; }
    let disc = null;
    lines.forEach((l, i) => {
      const jl = joinNext(lines, i);
      if (l.length > 160) return;
      if (!res.date && DATE_LABEL.test(l)) {
        const d = parseDates(jl, { ref, prefer: 'past' })[0];
        if (d) res.date = toISO(d.date, d.hasTime);
      }
      if (DISCOUNT_LABEL.test(l) && !DISCOUNT_EXCLUDE.test(l)) {
        const m = moneyIn(jl);
        if (m) disc = { amount: (disc ? disc.amount : 0) + Math.abs(m.amount),
          currency: (disc && disc.currency) || m.currency };
      }
      if (!res.total && TOTAL_LABEL.test(l) && !TOTAL_EXCLUDE.test(l)) res.total = moneyIn(jl);
    });
    if (disc && disc.amount > 0) res.discount = disc;
    Object.assign(res, { eta: pickEta(lines, ref, false), protectEnd: pickProtection(lines, ref) });
    if (!res.date && !opts.noDateFallback) {   // 주문일 라벨이 없으면 앞쪽 줄의 첫 날짜 (ETA 줄 제외)
      for (const l of lines.slice(0, 10)) {
        const d = !ETA_LABEL.test(l) && parseDates(l, { ref, prefer: 'past' })[0];
        if (d) { res.date = toISO(d.date, d.hasTime); break; }
      }
    }
    return res;
  }

  Object.assign(AES, { CAPTCHA_RE, isCaptcha, DEFAULT_SERVER, SITES, EXTRA, applyRemoteConfig, pickProtection, pad,
    DAY, toISO, fromISO, epochToDate, stripHtml, firstOf, pickRe, median, parseDates, currencyOf, parseAmount,
      findMoney, moneyIn, parseMoney, classifyStatus, STATUS_LABEL, ETA_LABEL, etaOf, pickEta, parseLines });
  if (typeof module !== 'undefined' && module.exports) module.exports = AES;
})(typeof globalThis !== 'undefined' ? globalThis : this);
