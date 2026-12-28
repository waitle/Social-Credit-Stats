// 타오바오 주문 파서: 목록(queryboughtlistV2)·상세(query.detailV2) 응답 → 알리 주문 모델. 화면·통계 코드는 그대로 쓴다.
// 응답 구조(2026-11 실제 계정 확인): 목록은 Ultron(data.data["<tag>_<주문번호>"].fields), 상세는 settlementInfo/detailInfo.
(function (g) {
  'use strict';
  const AES = g.AES || (g.AES = {});
  const { median, pad, pickRe } = AES;
  const LIST_API = 'mtop.taobao.order.queryboughtlistV2', DETAIL_API = 'mtop.taobao.order.query.detailV2';
  const req = (api, data) =>
    ({ api, v: '1.0', type: 'POST', ecode: 1, timeout: 20000,
      data: { ...data, appName: 'tborder', appVersion: '3.0' } });
  const listRequest = (page, tab) =>
    req(LIST_API, { tabCode: tab || 'all', page: page || 1, OrderType: 'OrderList',
      condition: '{"directRouteToTm2Scene":"1"}' });
  // 페이지의 lib.mtop 에 넘길 요청. tab: all | waitPay | waitSend | waitConfirm | waitRate
  const detailRequest = (orderId) => req(DETAIL_API, { bizOrderId: String(orderId) });

  // "￥268.00" / "KRW 43146" / "43,146원" → { amount, currency }. strict: 통화 표시가 없으면 null (위안으로 잘못 읽지 않게)
  function money(v, strict) {
    const s = v == null ? '' : String(v).trim(), code = s.match(/\b(KRW|CNY|RMB|USD|JPY|EUR|HKD|TWD)\b/i);
    const cur = code ? code[1].toUpperCase().replace('RMB', 'CNY')
      : /[￥¥]/.test(s) ? 'CNY' : /[₩원]/.test(s) ? 'KRW' : /\$/.test(s) ? 'USD' : null;
    const m = s.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return !s || (strict && !cur) || !m || !isFinite(parseFloat(m[0])) ? null
      : { amount: parseFloat(m[0]), currency: cur || 'CNY' };
  }

  const statusOf = (title) => pickRe([
    ['cancelled', /交易关闭|已关闭|订单关闭/], ['refund', /退款中|退款处理中|售后中|申请退款|退货中/], ['unpaid', /等待买家付款|待付款|等待付款/],
    ['pending_ship', /买家已付款|等待卖家发货|待发货|等待发货|已付款/], ['shipping', /卖家已发货|部分发货|等待买家确认收货|待收货|已发货|运输中|派送中|待确认收货/],
    ['delivered', /交易成功|已签收|已完成|确认收货|已收货/]
  ], String(title || '').trim(), 'unknown');   // 거래 상태 문구(tradeTitle) → 상태. 상품별 환불은 orderRefund 에서
  // 상품 하나의 환불 문구 → 'done' | 'closed'(退款关闭 등: 요청이 닫힘·거절, 돈이 돌아오지 않음) | 'processing' | null
  const refundOf = (text) => pickRe([['done', /退款成功|已退款|退款完成|退货退款成功/], ['closed', /退款关闭|关闭退款|拒绝|驳回|撤销|已取消|售后关闭|售后完成/],
    ['processing', /退款|退货|售后|处理中|申请中|待处理|待卖家|等待卖家|等待买家/]], String(text || '').trim(), null);

  // 거래 상태 + 상품별 환불 → { status, refund }. 일부 상품만 환불이면 상태는 두고 refund.partial 로 그 상품 금액만, 전부 환불이면 주문 전체 환불(amount 는 비워 통계가
  // 실제 결제액을 쓰게)
  function orderRefund(status, items) {
    const hit = items.filter((it) => it.refundState === 'done' || it.refundState === 'processing'),
      anyProc = hit.some((it) => it.refundState === 'processing');
    const text = [...new Set(hit.map((it) => it.refundText))].join(' / ').slice(0, 200),
      whole = (state) => ({ state, text, amount: null, amountSrc: 'paid' });
    if (status === 'cancelled') return { status, refund: hit.length ? whole(anyProc ? 'processing' : 'done') : null };
    if (status === 'refund') return { status, refund: whole('processing') };
    if (!hit.length) return { status, refund: null };
    if (hit.length === items.length)
      return anyProc ? { status: 'refund', refund: whole('processing') }
      : { status: 'cancelled', refund: whole('done') };
    const priced = hit.filter((it) => it.lineTotal),
      amount = priced.length
        ? { amount: priced.reduce((s, it) => s + it.lineTotal.amount, 0), currency: priced[0].lineTotal.currency }
        : null;
    return { status,
      refund: { state: anyProc ? 'processing' : 'done', text, partial: true, keys: hit.map(AES.itemKey), amount,
        amountSrc: 'item' } };
  }

  function dateOf(v) {   // "2024-03-05 14:22:10" / "2024.03.05" → "2024-03-05 14:22" / "2024-03-05"
    const m = v == null ? null : String(v).match(/(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})(?:[日\sT]+(\d{1,2}):(\d{2}))?/);
    return m ? `${m[1]}-${pad(m[2])}-${pad(m[3])}` + (m[4] != null ? ` ${pad(m[4])}:${m[5]}` : '') : null;
  }

  const fieldsOf = (c) =>
    (c && typeof c === 'object' ? (c.fields && typeof c.fields === 'object' ? c.fields : c) : {}),
      strOf = (v) => (typeof v === 'string' ? v : v != null && typeof v !== 'object' ? String(v) : '');
  // 위치가 일정하지 않은 문자열 값(환불 문구 등)
  const deepFind = (node, key) => (AES.findNode(node, (o) => typeof o[key] === 'string' && o[key], 8) || {})[key];

  function parseList(json) {   // 목록 응답 → { orders, hasMore, nextPage, ok }
    const root = json && json.data ? json.data : json,
      data = root && root.data && typeof root.data === 'object' ? root.data : null;
    if (!data) return { orders: [], hasMore: false, nextPage: null, ok: false };
    const byId = new Map(), TAGS = { shopInfo: 'shop', orderPayment: 'pay', orderExt: 'ext', orderItemInfo: 'items' };
    for (const key of Object.keys(data)) {   // "<블록>_<주문번호>[_…]" 키를 주문별로 모은다
      const m = key.match(/^([A-Za-z]+)_(\d{10,25})(?:_.*)?$/), tag = m && TAGS[m[1]];
      if (!tag) continue;
      const o = byId.get(m[2]) || byId.set(m[2], { shop: null, pay: null, items: [], ext: null }).get(m[2]);
      if (tag === 'items') o.items.push(data[key]); else o[tag] = data[key];
    }
    const orders = [];
    for (const [id, s] of byId) {
      if (!s.shop && !s.pay && !s.items.length) continue;
      const sf = fieldsOf(s.shop), pf = fieldsOf(s.pay),
        tradeTitle = strOf(sf.tradeTitle) || strOf(deepFind(s.shop, 'tradeTitle')), items = [], seen = new Map();
      for (const comp of s.items) {
        const f = fieldsOf(comp), it = f.item && typeof f.item === 'object' ? f.item : f,
          title = strOf(it.title).trim(), iid = strOf(it.itemId);
        const rs = (strOf(it.refundStatus) || strOf(deepFind(comp, 'refundStatus'))).trim();
        if (!title && !it.itemId) continue;
        const qty = AES.qtyOf({ title, qty: parseInt(strOf(it.quantity), 10) || 1 }),
          price = money(it.priceInfo && (it.priceInfo.actualTotalFee || it.priceInfo.promotion)),
            sku = strOf(it.skuText).trim();
        // 같은 상품의 다른 옵션(SKU)이 한 주문에 있을 수 있어 상품번호만으로는 줄이 겹친다 (환불·병합이 엉뚱한 줄에 적용됨)
        let lineId = strOf(f.subOrderId || it.subOrderId) || `${iid || title.slice(0, 24)}|${sku}`;
        const dup = seen.get(lineId) || 0;
        seen.set(lineId, dup + 1);
        if (dup) lineId += '#' + dup;
        items.push({
          // 항목 금액은 수량을 곱한 합계
          id: iid, lineId, title: title || '(상품명 확인 불가)', sku, qty,
            price: price ? { amount: price.amount / qty, currency: price.currency } : null,
          lineTotal: price, orig: null, image: strOf(it.pic).replace(/^\/\//, 'https://'),
            url: iid ? `https://item.taobao.com/item.htm?id=${iid}` : '', refundText: rs, refundState: refundOf(rs)
        });
      }
      const total = money(pf.actualFee) || money(pf.totalFee) || null, disc = money(pf.discountFee),
        shipFee = money(pf.pcPostFee), ext = fieldsOf(s.ext);
      const { status, refund } = orderRefund(statusOf(tradeTitle), items);
      orders.push({
        id, date: dateOf(sf.createTime) || dateOf(sf.createDay), statusText: tradeTitle, status, total,
          totalCny: total && total.currency === 'CNY' ? total : null,
        discount: disc && disc.amount > 0 ? disc : null,
          store: strOf(sf.shopName).trim() || strOf(sf.sellerName).trim(), seller: strOf(sf.sellerName).trim(),
        shipFeeCny: shipFee && shipFee.amount > 0 ? shipFee.amount : 0,
          overseasDirect: /官方直邮|直邮/.test(strOf(pf.serviceDesc) + JSON.stringify(pf.additionalFeeList || '')),
        canViewLogistics: !!s.ext && String(ext.canViewLogistics) === 'true', items, refund,
        raw: JSON.stringify({ t: tradeTitle, r: items.map((x) => x.refundText).filter(Boolean), a: pf.actualFee })
          .slice(0, 300), source: 'api', site: 'taobao'
      });
    }
    const pc = (root.global && root.global.pageControl)
      || (json.data && json.data.global && json.data.global.pageControl) || {};
    return { orders, hasMore: pc.hasMore === true || pc.hasMore === 'true',
      nextPage: parseInt(pc.nextPageIndex, 10) || null, ok: true };
  }

  // 상세 응답 → { paid(실제 결제액, 원화 등), goodsCny, postCny, payAt, shipAt, doneAt, createdAt, dest, shipMode }
  function parseDetail(json, orderId) {
    const d = json && json.data ? json.data : json;
    if (!d || typeof d !== 'object') return null;
    const out = { id: String(orderId || ''), source: 'detail' }, sp = d.settlementInfo || {},
      arr = (x) => (Array.isArray(x) ? x : []);
    const byName = (list, re) => list.find((p) => re.test(strOf(p && p.name)));
    // 결제 수단 통화로 표시된 "实付款"
    const pay = byName(arr(sp.payDetails), /实付款|实付|Paid/) || arr(sp.payDetails)[0],
      paid = pay ? money(pay.value, true) : null;
    const goods = byName(arr(sp.orderPriceDetails), /商品总价/), post = byName(arr(sp.orderPriceDetails), /运费/);
    if (paid) out.paid = paid;
    if (goods) out.goodsCny = money(goods.value);
    if (post) out.postCny = money(post.value);
    let recv = '';
    for (const l of arr(d.detailInfo && d.detailInfo.labels)) {
      const name = strOf(l && l.name), val = strOf(l && l.value);
      if (strOf(l && l.tag) === 'RECEIVE_INFO') recv = val;
      else if (/付款时间|支付时间/.test(name)) out.payAt = dateOf(val);
      else if (/发货时间/.test(name)) out.shipAt = dateOf(val);
      else if (/成交时间|完成时间/.test(name)) out.doneAt = dateOf(val);
      else if (/创建时间|下单时间/.test(name) && !out.createdAt) out.createdAt = dateOf(val);
    }
    out.dest = classifyDest(recv + ' ' +
      strOf(d.logisticsAddress && d.logisticsAddress.addressData && d.logisticsAddress.addressData.address));
    out.shipMode = out.dest.kind;   // 'forwarder' | 'direct' | 'unknown'
    return out;
  }

  const classifyDest = (text) => ({ ...pickRe([
    [{ kind: 'forwarder', hint: 'cn-warehouse' }, /中韩E递|E递|转运|集运|仓|ATTN|威海|青岛|烟台|义乌|广州|深圳|上海|北京.*(仓|转)/],
    [{ kind: 'direct', hint: 'korea' }, /[가-힣]|Republic of Korea|South Korea|韩国|韩國|서울|경기|부산|인천|대구/],
    [{ kind: 'forwarder', hint: 'cn-address' }, /省|市|区|县/]
  ], String(text || ''), { kind: 'unknown', hint: '' }) });   // 수령 주소로 배송대행(배대지)과 한국 직배송을 가른다

  function detailPatch(det) {   // 상세 보강 정보 → mergeOrder 에 넘길 부분 주문
    if (!det) return null;
    const p = { id: det.id, source: 'detail', detailAt: Date.now() };
    if (det.paid) Object.assign(p, { paidActual: det.paid, total: det.paid });
    for (const k of ['goodsCny', 'payAt', 'shipAt']) if (det[k]) p[k] = det[k];
    // 배대지·모르면 관세 경고를 내지 않는다
    if (det.shipMode) Object.assign(p, { shipMode: det.shipMode, noCustoms: det.shipMode !== 'direct' });
    return p;
  }

  function estimateCnyKrw(ordersMap) {   // 위안 결제와 실제 결제액(원화)이 모두 있는 주문들에서 위안 → 원 환율 중앙값
    const r = Object.values(ordersMap || {})
      .filter((o) => o.paidActual && o.paidActual.currency === 'KRW' && o.totalCny && o.totalCny.amount > 0)
        .map((o) => o.paidActual.amount / o.totalCny.amount);
    return r.length ? median(r) : null;
  }
  function statsOptionsFor(settings, ordersMap, extra) {   // 통계는 원화 기준: 위안 금액은 환율(설정 > 추정)로 환산
    const rate = settings && settings.cnyRate > 0 ? +settings.cnyRate : estimateCnyKrw(ordersMap);
    return Object.assign(AES.statsOptions(settings,
      Object.assign({ currency: 'KRW', rates: rate ? { CNY: rate } : {} }, extra || {})), { cnyRate: rate || null,
        cnyRateAuto: !(settings && settings.cnyRate > 0) });
  }
  AES.siteStats = (site, orders, settings, extra) =>
    AES.computeStats(orders, (site === 'taobao' ? statsOptionsFor(settings, orders, extra) : AES.statsOptions(settings, extra)));
  // 위안으로만 남은(원화 실결제액을 모르는) 주문 수. 결제 전 취소는 제외, 환불된 주문은 환불 금액이 추정치
  const estimatedCount = (ordersMap) =>
    Object.values(ordersMap || {})
      .filter((o) => !o.paidActual && o.total && o.total.currency === 'CNY' && o.status !== 'unpaid'
        && !(o.status === 'cancelled' && !(o.refund && o.refund.state !== 'none'))).length;

  AES.taobao = { LIST_API, DETAIL_API, listRequest, detailRequest, money, statusOf, refundOf, orderRefund, dateOf,
    parseList, parseDetail, classifyDest, detailPatch, estimateCnyKrw, statsOptionsFor, estimatedCount };
  if (typeof module !== 'undefined' && module.exports) module.exports = AES;
})(typeof globalThis !== 'undefined' ? globalThis : this);
