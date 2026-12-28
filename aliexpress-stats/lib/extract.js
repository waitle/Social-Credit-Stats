// 알리 주문 통계 - 화면(DOM)·API(JSON)·주문 상세 추출, 주문 병합
(function (g) {
  'use strict';
  const AES = g.AES || (g.AES = {});
  const { classifyStatus, epochToDate, etaOf, findMoney, firstOf, moneyIn, parseDates, parseLines, parseMoney, pickEta,
    pickProtection, stripHtml, toISO } = AES;
  const ORDER_ID_RE = /(?:주문\s*(?:ID|아이디|번호|넘버)|Order\s*(?:ID|No\.?|number|#)|订单号?)[\s:：#]*(\d{12,20})/i,
    ITEM_HREF_RE = /\/(?:item|i)\/(?:[^/?#]*\/)?(\d{8,})/;
  const ID_KEYS = ['orderId', 'tradeOrderId', 'mainOrderId', 'bizOrderId', 'orderNo', 'tradeId', 'order_id'],
    isId = (v) => (typeof v === 'string' || typeof v === 'number') && /^\d{12,20}$/.test(String(v));
  const KEY_DATE = /^(orderDateText|orderDate|orderTime|orderCreateTime|gmtCreate|gmtCreateTime|createTime|createDate|gmtPayTime|payTime)$/i,
    KEY_STORE = /^(storeName|sellerName|shopName|storeTitle|sellerShopName)$/i;
  const KEY_STATUS = /^(statusText|orderStatusText|orderStatusDesc|statusDesc|statusName|orderStatus|status|tradeStatus|fulfillStatus|logisticsStatusText|logisticStatus)$/i;
  const KEY_TOTAL = /(totalPrice|totalAmount|orderAmount|orderTotal|payAmount|actualPay|paidAmount|orderPrice|payPrice)/i,
    KEY_TOTAL_EXCL = /(item|shipping|freight|text.*rate)/i;
  const KEY_DISC = /(discount|saved|saving|coupon|promotion|reduce)(Amount|Price|Text|Fee)?$/i,
    KEY_DISC_EXCL = /(rate|percent|type|id|name|desc|code|tag|label|title)/i;
  const KEY_ETA = /((estimat|expect|arriv|deliver).*(time|date|text|day))|((time|date|text).*(estimat|expect|arriv))/i,
    KEY_ETA_EXCL = /(deliveredTime|deliveryTime.*actual)/i;
  const KEY_TRACKNO = /^(trackingNumber|trackingNo|trackNo|logisticsNo|logisticsNumber|mailNo|waybillNo|expressNo|trackingCode)$/i,
    TRACK_LABEL = /(운송장|송장\s*번호|tracking\s*(no\.?|number|#|code)|트래킹\s*번호)/i;
  const KEY_CARRIER = /^(logisticsCompany|logisticsCompanyName|carrierName|carrier|logisticsServiceName|serviceName|companyName|logisticsName|deliveryProviderName)$/i;
  const KEY_TRACK_STATUS = /^(status|statusDesc|statusText|statusName|logisticsStatus|logisticsStatusDesc|deliveryStatus|deliveryStatusDesc|trackStatus|packageStatus|currentStatus|mainStatus|lastStatus|stateDesc|stateText)$/i;
  const KEY_PAYMENT = /^(paymentMethod(Name|Text|Desc)?|payMethod(Name|Text)?|paymentChannel(Name|Text)?|payChannel(Name|Text)?|payTypeName|paymentTypeName|paymentToolName|payToolName|cashierChannelName|paymentInstrument(Name)?)$/i;
  const PAYMENT_LABEL = /^(결제\s*(수단|방법|방식)|지불\s*(수단|방법)|payment\s*(method|type|channel)|paid\s*(with|by)|pay\s*(with|by))\s*[:：]?\s*(.*)$/i;
  // assigned / undelivered 제외
  const DELIVERED_EVENT = /(배달\s*완료|배송\s*완료|수령\s*완료|(?<!not\s)(?<!un)\bdelivered\b|\bsigned\b|received by)/i;
  const splitLines = (t) => String(t || '').split(/\n+/).map((s) => s.trim()).filter(Boolean),
    cancelledLike = (s) => s === 'cancelled' || s === 'refund';
  // epoch(초·밀리초) 또는 날짜 문구
  const datesOf = (v, prefer, ref) => {
    const e = epochToDate(v);
    return e ? [{ date: e, hasTime: true }] : typeof v === 'string' ? parseDates(v, { ref, prefer }) : [];
  };

  function mkItem({ id, lineId, title, qty, price, orig, image }) {   // 상품 한 줄 (DOM·JSON 공용): 이미지 주소 보정, 정가는 판매가보다 클 때만
    const img = typeof image === 'string' && image.startsWith('//') ? 'https:' + image : image;
    return { id: id ? String(id) : '', lineId: lineId ? String(lineId) : '', title, qty: qty || 1, price,
      orig: orig && price && orig.amount > price.amount ? orig : null, image: /^https?:/.test(img) ? img : '',
        url: id ? `https://www.aliexpress.com/item/${id}.html` : '' };
  }
  const qtyFromText = (t) => {
    const m = t.match(/(?:수량|Qty|Quantity)\s*[:：]?\s*(\d{1,3})/i) || t.match(/(?:^|\s)[x×X]\s?(\d{1,3})(?=\s|$)/)
      || t.match(/(?:^|\s)(\d{1,3})\s*(?:개|pcs|pieces)(?=\s|$)/i);
    return m ? +m[1] : 1;
  };
  const isStrike = (el, win) => {
    try {
      for (let n = el, i = 0; i < 3 && n; i++, n = n.parentElement) {
        const cs = win.getComputedStyle(n);
        if (/^(DEL|S|STRIKE)$/.test(n.tagName)
          || (cs && String(cs.textDecorationLine || cs.textDecoration).includes('line-through'))) return true;
      }
    } catch (_) {}
    return false;
  };

  function scrapeDom(doc, opts) {   // 주문 목록 화면(DOM) 폴백: 주문 ID 텍스트 → 카드 → 상품
    const win = doc.defaultView || global, ref = (opts && opts.ref) || new Date(), ids = new Map(),
      walker = doc.createTreeWalker(doc.body, 4 /* SHOW_TEXT */);
    for (let n; (n = walker.nextNode());) {
      const t = n.nodeValue;
      if (!t || t.length > 200 || (!/\d{12}/.test(t) && !/주문|Order|订单/i.test(t))) continue;
      for (let el = n.parentElement, lv = 0; lv < 3 && el; lv++, el = el.parentElement) {
        const txt = (el.textContent || '').trim(),
          m = txt.length <= 150 && (txt.match(ORDER_ID_RE) || (lv === 0 ? txt.match(/^(1123\d{12}|8\d{15})$/) : null));
        if (txt.length > 150) break;
        if (m) { if (!ids.has(m[1])) ids.set(m[1], el); break; }
      }
    }
    const allIds = [...ids.keys()], orders = [], cards = [];
    for (const [id, el] of ids) {
      let card = el;   // 카드 = 다른 주문 ID 를 포함하지 않는 가장 큰 조상
      for (let depth = 0, p; depth < 15 && (p = card.parentElement) && p !== doc.body && p !== doc.documentElement
        && !allIds.some((oid) => oid !== id && (p.textContent || '').includes(oid)); depth++) card = p;
      const lines = splitLines(card.innerText || card.textContent), info = parseLines(lines, { ref }),
        byItem = new Map();
      for (const a of card.querySelectorAll('a[href]')) {
        const m = (a.getAttribute('href') || '').match(ITEM_HREF_RE);
        if (m) byItem.set(m[1], (byItem.get(m[1]) || []).concat(a));
      }
      const items = [...byItem].map(([iid, as]) => {
        let box = as[0].parentElement || card, title = '', price = null, orig = null;   // box = 이 상품만 포함하는 가장 큰 컨테이너
        while (box !== card && box.parentElement
          && ![...byItem.keys()].some((k) => k !== iid
            && box.parentElement.querySelector(`a[href*="${k}"]`))) box = box.parentElement;
        const bl = splitLines(box.innerText), img = box.querySelector('img');
        for (const a of as) {
          const cand = (a.getAttribute('title') || a.innerText || (a.querySelector('img') || {}).alt || '').trim();
          if (cand.length > title.length && !findMoney(cand).length) title = cand;
        }
        for (const e of [...box.querySelectorAll('*')].filter((e) => !e.children.length && e.textContent
          && findMoney(e.textContent).length).slice(0, 12)) {
          // 취소선 = 정가
            if (isStrike(e, win)) orig = orig || moneyIn(e.textContent); else price = price || moneyIn(e.textContent);
          }
        return mkItem({ id: iid, title: title || bl.filter((l) => l.length > 8 && !findMoney(l).length)[0] || '',
          qty: qtyFromText(bl.join('  ')), price: price || moneyIn(bl.join(' ')), orig,
            image: img ? img.getAttribute('src') || img.getAttribute('data-src') || '' : '' });
      });
      orders.push({ id, date: info.date, statusText: info.statusText, status: info.status, total: info.total,
        discount: info.discount, eta: info.eta, items,
        refund: cancelledLike(info.status) ? refundFromLines(lines) : null, protectEnd: info.protectEnd || null,
          raw: lines.slice(0, 40).join(' | ').slice(0, 1500), source: 'dom' });
      cards.push({ id, lines: lines.slice(0, 60) });
    }
    return { orders, cards };
  }

  function itemFromObject(o) {
    const title = firstOf(o, ['itemTitle', 'productTitle', 'productName', 'itemName', 'subject', 'title']);
    const id = firstOf(o, ['itemId', 'productId', 'itemID', 'item_id']),
      image = firstOf(o, ['itemImgUrl', 'itemImageUrl', 'imageUrl', 'imgUrl', 'productImage', 'itemImage', 'image']);
    if (typeof title !== 'string' || title.trim().length < 3 || (!id && !image)) return null;   // 'title' 만 있는 일반 노드 제외
    const q = parseInt(String(firstOf(o, ['quantity', 'itemCount', 'buyNum', 'count', 'productCount', 'itemQuantity']))
      .replace(/[^\d]/g, ''), 10);
    return mkItem({ id, lineId: firstOf(o, ['orderLineId', 'skuId', 'subOrderId']), title: title.trim(),
      qty: q > 0 && q < 1000 ? q : 1, image: typeof image === 'string' ? image : '',
      price: parseMoney(firstOf(o, ['itemPrice', 'price', 'productPrice', 'unitPrice', 'itemPriceText', 'priceText'])),
        orig: parseMoney(firstOf(o, ['originalPrice', 'originPrice', 'itemOriginalPrice', 'originalPriceText'])) });
  }

  // 깊이 우선 방문 f(값, 키). f 가 false 면 그 아래는 건너뜀. 배열 원소는 배열의 키를 물려받는다
  function walkJson(n, f, max = 30, key = null, d = 0) {
    if (n == null || d > max || f(n, key) === false || typeof n !== 'object') return;
    for (const k of Object.keys(n)) walkJson(n[k], f, max, Array.isArray(n) ? key : k, d + 1);
  }
  const subtreeStrings = (node) => {
    const out = [];
    walkJson(node,
      (v) => {
        if (out.length > 200) return false;
        const t = typeof v === 'string' && stripHtml(v);
        if (t && t.length < 200) out.push(t);
      }, 7);
    return out;
  };
  function findNode(n, pred, max = 30) {   // pred 에 맞는 첫 객체 (깊이 우선)
    let r = null;
    walkJson(n,
      (o) => {
        if (r) return false;
        if (typeof o === 'object' && !Array.isArray(o) && pred(o)) { r = o; return false; }
      }, max);
    return r;
  }
  // 키가 re, 값이 ok 인 첫 값
  const findKey = (n, re, ok) => {
    let v = null;
    findNode(n, (o) => Object.keys(o).some((k) => re.test(k) && ok(o[k]) && ((v = o[k]), true)));
    return v;
  };

  // 환불: 제목("환불 처리"/"환불 완료") 먼저, 없으면 안내문으로 판단. [상태, 제목 정규식, 안내문 정규식]
  const RF_STATES = [
    ['done', /환불\s*완료|환불\s*성공|refund(ed)?\s*(complete|success)/i,
      /환불되었|환불이\s*완료|has been refunded|refund(ed)?\s*(has been\s*)?(completed|issued)/i],
    ['processing', /환불\s*(처리|중|진행)|refund.*(process|progress|pending)/i,
      /환불.*(처리\s*중|예상됩니다|진행)|refund.*(in progress|processing|expected)/i]];
  const RF_AMT = /환불\s*금액|refund\s*amount/i, RF_AMT_TITLE = /^(예상\s*)?환불\s*금액|^refund\s*amount/i,
    refundState = (title, content) => {
      for (const i of [1, 2]) for (const r of RF_STATES) if (r[i].test(i === 1 ? title : content)) return r[0];
      return 'unknown';
    };
  // API 객체 {title, content, extendContent} → { rf: 환불 상태 } | { amt: 따로 표시된 환불 금액 } | null
  function refundFromObject(o) {
    const t = stripHtml(o.title), content = stripHtml(o.content) || '', ext = stripHtml(o.extendContent) || '';
    if (typeof t !== 'string' || !/환불|refund/i.test(t)) return null;
    if (RF_AMT_TITLE.test(t)) return { amt: moneyIn(content, ext, t) };
    return content || ext
      ? { rf: { state: refundState(t, content), title: t.slice(0, 40), text: content.slice(0, 200),
        amount: moneyIn(ext, RF_AMT.test(content) ? content : '') } } : null;
  }
  function refundFromLines(lines) {   // 텍스트 줄(DOM 카드)에서 환불 상태 추정
    let state = null, text = '', amount = null;
    for (const l of lines) {
      if (l.length > 160) { if (/환불|refund/i.test(l) && !text) text = l.slice(0, 200); continue; }
      if (/^환불\s*완료$|^refund(ed)?\s*(complete|success)/i.test(l)) state = 'done';
      else if (/^환불\s*(처리|중|진행)/.test(l) && !state) state = 'processing';
      if (RF_AMT.test(l)) amount = moneyIn(l) || amount;
    }
    if (!state && text && refundState('', text) !== 'unknown') state = refundState('', text);
    return state ? { state, title: state === 'done' ? '환불 완료' : '환불 처리', text, amount } : null;
  }

  function findListMeta(root) {   // 주문 목록 응답의 페이지 정보 (hasMore / pageIndex)
    const n = findNode(root, (o) => 'hasMore' in o && ('pageIndex' in o || 'pageSize' in o), 12);
    return n
      && { hasMore: n.hasMore === true || n.hasMore === 'true', pageIndex: +n.pageIndex || 0,
        pageSize: +n.pageSize || 0, moreText: typeof n.hasMoreText === 'string' ? n.hasMoreText : '' };
  }

  function extractFromJson(root, opts) {
    const ref = (opts && opts.ref) || new Date(), bags = new Map(), orders = [];
    const bag = (id) => {
      if (!bags.has(id)) bags.set(id, { leaves: [], items: [], refund: null, refundAmount: null });
      return bags.get(id);
    };
    (function walk(node, ctx, key, depth) {
      if (depth > 40 || node == null) return;
      if (typeof node !== 'object') { if (ctx) bag(ctx).leaves.push([key, node]); return; }
      const km = key && /order/i.test(String(key)) && String(key).match(/(\d{12,20})/),
        idk = !Array.isArray(node) && ID_KEYS.find((k) => isId(node[k]));
      const c = idk ? String(node[idk]) : km ? km[1] : ctx;
      if (c && !Array.isArray(node)) {
        // 주문 묶음은 값이 나왔을 때만 만든다 (묶음을 만든 순서가 곧 저장·표시 순서)
        const r = refundFromObject(node), it = itemFromObject(node);
        if (r && r.amt) bag(c).refundAmount = r.amt;
        if (r && r.rf) {
          const b = bag(c);
          if (!(b.refund && b.refund.state !== 'unknown' && r.rf.state === 'unknown')) b.refund = r.rf;
        }
        if (it) {
          const e = pickEta(subtreeStrings(node), ref, true);
          if (e) it.eta = e;
          bag(c).items.push(it);
        }
      }
      for (const k of Object.keys(node)) walk(node[k], c, Array.isArray(node) ? key : k, depth + 1);
    })(root, null, null, 0);
    for (const [id, b] of bags) {
      const seen = new Map();
      for (const it of b.items) {
        const k = it.lineId || it.id || it.title.slice(0, 30);
        if (!seen.has(k)) seen.set(k, it);
      }
      const items = [...seen.values()],
        lines = b.leaves.filter(([, v]) => typeof v === 'string').map(([, v]) => stripHtml(v))
          .filter((v) => v && v.length < 200);
      const info = parseLines(lines, { ref, noDateFallback: true });   // API 응답에서는 문장 속 날짜를 주문일로 추측하지 않음
      let { date, status, statusText, total, discount, eta } = info, store = null, disc = 0, discCur = null,
        statusSet = false;
      for (const [k, v] of b.leaves) {
        if (!k) continue;
        if (KEY_DATE.test(k)) { const d = datesOf(v, 'past', ref)[0]; if (d) date = toISO(d.date, d.hasTime); }
        else if (KEY_STORE.test(k)) { if (typeof v === 'string' && !store) store = v.trim().slice(0, 80); }
        else if (KEY_STATUS.test(k)) {
          const s = typeof v === 'string' && !statusSet && classifyStatus(v, true);
          if (s && s !== 'unknown') { status = s; statusText = v; statusSet = true; }
        }
        else if (KEY_TOTAL.test(k) && !KEY_TOTAL_EXCL.test(k) && !total) total = parseMoney(v);
        else if (KEY_DISC.test(k) && !KEY_DISC_EXCL.test(k)) {
          const m = parseMoney(v);
          if (m && m.amount) { disc += Math.abs(m.amount); discCur = discCur || m.currency; }
        }
        else if (KEY_ETA.test(k) && !eta && !KEY_ETA_EXCL.test(k)) {
          const ds = datesOf(v, 'future', ref);
          if (ds.length) eta = etaOf(ds, v);
        }
      }
      if (!discount && disc > 0) discount = { amount: disc, currency: discCur };
      if (!items.length && !date && status === 'unknown') continue;
      let refund = b.refund || (cancelledLike(status) ? refundFromLines(lines) : null);
      if (b.refundAmount && refund && !refund.amount) refund = { ...refund, amount: b.refundAmount };
      else if (b.refundAmount && !refund && cancelledLike(status))
        refund = { state: 'unknown', title: '환불', text: '', amount: b.refundAmount };
      orders.push({ id, date, statusText, status, total, discount, eta: eta || pickEta(lines, ref, true), items, store,
        protectEnd: info.protectEnd || null, refund, raw: '', source: 'api' });
    }
    return orders;
  }

  const payClean = (v) => (typeof v === 'string' ? stripHtml(v).trim() : '');
  const payOk = (v) => {
    const t = payClean(v);
    return t.length >= 2 && t.length <= 60 && !/^\d+$/.test(t) && !/^[A-Z0-9]+(_[A-Z0-9]+)+$/.test(t)
      && !/^(true|false|null|undefined)$/i.test(t);
  };
  function pickPayment(jsons, lines) {   // 결제수단 (예: Visa ****1234, 카카오페이): 상세 API 키 → 화면의 "결제 수단" 줄(라벨만 있으면 다음 줄)
    const v = findKey(jsons, KEY_PAYMENT, payOk), ls = lines || [];
    if (v) return payClean(v);
    for (let i = 0; i < ls.length; i++) {
      const m = String(ls[i]).trim().match(PAYMENT_LABEL),
        val = m && ((m[m.length - 1] || '').trim() || String(ls[i + 1] || '').trim());
      if (val && payOk(val) && !PAYMENT_LABEL.test(val)) return payClean(val);
    }
    return null;
  }

  // 운송장 번호, 택배사, 마지막 이벤트. opts.track(배송 조회 화면)일 때만 "현재 상태" 값으로 도착 여부를 본다
  function pickTracking(jsons, lines, ref, opts) {
    const isDelivered = (v) => typeof v === 'string' && v.length <= 40 && DELIVERED_EVENT.test(v)
      && !/확인|confirm/i.test(v);
    let no = findKey(jsons, KEY_TRACKNO, (v) => typeof v === 'string' && /^[A-Z0-9-]{8,40}$/i.test(v.trim())),
      carrier = findKey(jsons, KEY_CARRIER, (v) => typeof v === 'string' && v.trim().length < 60 && !!stripHtml(v));
    let delivered = !!(opts && opts.track) && findKey(jsons, KEY_TRACK_STATUS, isDelivered) != null, last = null,
      domLast = null;
    const textOf = (o) => {   // 이벤트 문구는 상태·설명·위치 칸에 나뉘어 있을 수 있어 모두 이어 붙인다 (예: "배송 완료 · 시흥시 경기")
      const parts = [];
      for (const k of Object.keys(o))
        if (typeof o[k] === 'string'
          && !/(time|date|gmt|zone|url|link|icon|img|image|color|class|lang|^id$|Id$|type$)/i.test(k)) {
            const t = stripHtml(o[k]).trim();
            if (t.length >= 2 && t.length <= 200 && !/^[\d\s:.\-/]+$/.test(t) && !/^https?:/i.test(t)
              && !parts.includes(t)) parts.push(t);
          }
      return parts.length ? parts.join(' · ').slice(0, 200) : null;
    };
    const timeOf = (o) => {
      for (const k of Object.keys(o))
        if (/(time|date|gmt)/i.test(k)) { const d = datesOf(o[k], 'past', ref)[0]; if (d) return d.date; }
      return null;
    };
    walkJson(jsons,
      (n) => {
        if (Array.isArray(n))
          for (const e of n)
            if (e && typeof e === 'object' && !Array.isArray(e)) {
              const t = timeOf(e), x = textOf(e);
              if (t && x && (!last || t > last.t)) last = { t, text: x };
            }
      });
    if (no) no = no.trim();
    else for (const l of lines) {
      const m = TRACK_LABEL.test(l) && l.length <= 160
      && l.replace(TRACK_LABEL, ' ').match(/\b([A-Z]{2}\d{9}[A-Z]{2}|[A-Z0-9]{10,30})\b/);
      if (m && !/^\d{15,}$/.test(m[1])) { no = m[1]; break; }
    }
    if (!delivered) {   // 화면에는 최신 이벤트가 "시흥시 경기 / 배송 완료." 처럼 위치 줄 아래 단독 줄로 보인다 ("배송 완료 확인" 버튼은 제외)
      const ls = (lines || []).map((l) => String(l).trim()),
        i = ls.findIndex((l) => /^(배송\s*완료|배달\s*완료|수령\s*완료|delivered)\s*[.。]?$/i.test(l));
      if (i >= 0) { delivered = true; domLast = (i > 0 && ls[i - 1].length <= 60 ? ls[i - 1] + ' · ' : '') + ls[i]; }
    }
    if (!no && !last && !delivered) return null;
    return { no: no || null, carrier: carrier ? stripHtml(carrier) : null,
      last: last ? { text: last.text, time: toISO(last.t, true) } : domLast ? { text: domLast, time: null } : null,
        ...(delivered ? { delivered } : {}) };
  }

  // 상세 API 는 data.data.detail_<블록>_<번호>.fields 깊은 곳에 값이 있다 (예상 배송일: etaAndTrack.expectDeliveryDateTitle, 자동 확정 시각:
  // CONFIRM_GOODS 버튼이 있을 때의 gmtTrigger). known: 이 구조면 탭을 열어도 더 얻을 것이 없다
  function readDetailBlocks(jsons, ref) {
    const etaLines = [];
    let known = false, protectEnd = null;
    walkJson(jsons, (n, key) => {
      if (typeof n === 'string') {
        const t = key && KEY_ETA.test(key) && !KEY_ETA_EXCL.test(key) && stripHtml(n);
        if (t && t.length < 200) etaLines.push(t);
        return;
      }
      if (!n || typeof n !== 'object' || Array.isArray(n)) return;
      if (!protectEnd && Array.isArray(n.buttonVOList) && n.buttonVOList.some((b) => b && b.type === 'CONFIRM_GOODS'))
        protectEnd = toISO(epochToDate(n.gmtTrigger), true);
      if (Object.keys(n).some((k) => /^detail_/.test(k))) known = true;
    });
    return { eta: pickEta(etaLines, ref, true), protectEnd, known };
  }

  // 주문 상세(또는 배송 조회) 화면: lines 화면 텍스트 줄, captures [{url, text}] API 응답
  function extractDetail(orderId, lines, captures, opts) {
    const ref = (opts && opts.ref) || new Date(),
      jsons = (captures || []).map((c) => parseResponseText(c.text)).filter(Boolean), items = [];
    let eta = pickEta(lines, ref, false), etaSrc = eta ? 'dom' : null, apiLines = [];
    for (const json of jsons) {
      apiLines = apiLines.concat(subtreeStrings(json));
      try {
        const o = extractFromJson(json, { ref }).find((x) => x.id === String(orderId));
        if (o && !eta && o.eta) { eta = o.eta; etaSrc = 'api'; }
        if (o) for (const it of o.items) if (it.eta) items.push({ id: it.id, eta: it.eta });
      } catch (_) {}
    }
    const blocks = readDetailBlocks(jsons, ref);
    if (!eta) { eta = blocks.eta || pickEta(apiLines, ref, true); if (eta) etaSrc = 'api'; }
    return { eta, etaSrc, items, tracking: pickTracking(jsons, lines, ref, { track: !!(opts && opts.track) }),
      protectEnd: pickProtection(lines, ref) || blocks.protectEnd || pickProtection(apiLines, ref),
      payment: pickPayment(jsons, lines) || pickPayment([], apiLines), detailKnown: blocks.known,
        rawLines: lines.slice(0, 120), apiLines: apiLines.slice(0, 150) };
  }

  function parseResponseText(text) {   // fetch 응답 텍스트(JSON / JSONP) → 객체
    if (typeof text !== 'string') return null;
    const s = text.trim(), a = s.indexOf('{'), b = s.lastIndexOf('}');
    for (const t of [s, a >= 0 && b > a ? s.slice(a, b + 1) : null])
      if (t) { try { return JSON.parse(t); } catch (_) {} }
    return null;
  }

  // 사이트(타오바오) 전용 필드
  const SITE_FIELDS = ['site', 'seller', 'totalCny', 'goodsCny', 'paidActual', 'shipFeeCny', 'overseasDirect',
    'canViewLogistics', 'shipMode', 'noCustoms', 'shipAt'];
  const itemKey = (it) => it.lineId || it.id || (it.title || '').slice(0, 24).toLowerCase();
  function mergeItems(a, b) {
    const list = a.map((it) => ({ ...it }));
    for (const it of b) {
      let ts = list.filter((o) => itemKey(o) === itemKey(it));
      if (!ts.length && !it.lineId && it.id) ts = list.filter((o) => o.id === it.id);   // 옵션 구분 없는 정보는 같은 상품 전체에 적용
      if (!ts.length && it.title) list.push({ ...it });
      for (const old of ts) {
        for (const f of ['title', 'image', 'url', 'id', 'lineId']) if (it[f] && !old[f]) old[f] = it[f];
        for (const f of ['price', 'orig', 'eta']) if (it[f]) old[f] = it[f];
        if (it.qty > 1 && ts.length === 1) old.qty = it.qty;
      }
    }
    return list;
  }

  function mergeOrder(a, b) {   // 병합: API 가 화면(DOM) 값보다 우선, 예상 배송일은 상세(etaSrc 'detail') 값이 최우선
    if (!a) return { ...b, updated: Date.now() };
    const out = { ...a }, keepA = b.source === 'dom' && a.source && a.source !== 'dom';   // DOM 이 API 값을 덮어쓰지 않도록
    for (const k of ['date', 'total', 'discount', 'statusText', 'refund', 'store'])
      if (b[k] && !(keepA && a[k])) out[k] = b[k];
    for (const k of ['protectEnd', 'trackRaw', 'payment', 'payAt']) if (b[k]) out[k] = b[k];
    if (b.status && b.status !== 'unknown' && !(keepA && a.status && a.status !== 'unknown')) out.status = b.status;
    if (b.eta && !(a.eta && a.etaSrc === 'detail' && b.etaSrc !== 'detail'))
      Object.assign(out, { eta: b.eta, etaSrc: b.etaSrc || b.source });
    if (b.track) {   // 상세 화면과 배송 조회 화면의 결과를 합친다 (한쪽에 없는 값은 이전 값 유지)
      const o = a.track || {}, n = b.track;
      out.track = { no: n.no || o.no || null, carrier: n.carrier || o.carrier || null, last: n.last || o.last || null,
        ...(n.delivered || o.delivered ? { delivered: true } : {}) };
    }
    if (b.trackAt)
      Object.assign(out, { trackAt: b.trackAt, trackV: b.trackV || out.trackV, trackVia: b.trackVia || out.trackVia });
    if (b.detailAt) Object.assign(out, { detailAt: b.detailAt, detailRaw: b.detailRaw || out.detailRaw });
    const tl = out.track && out.track.last;   // 배송 완료 시점: 추적 이벤트의 배달 완료 시간 > 상태가 배송 완료로 바뀐 것을 처음 본 시점
    if (tl && tl.time && (DELIVERED_EVENT.test(tl.text || '') || out.track.delivered)
      && out.deliveredSrc !== 'tracking') Object.assign(out, { deliveredAt: tl.time, deliveredSrc: 'tracking' });
    else if (out.status === 'delivered' && !out.deliveredAt && a.status && a.status !== 'delivered'
      && a.status !== 'unknown') Object.assign(out, { deliveredAt: toISO(new Date(), true), deliveredSrc: 'observed' });
    out.items = keepA && (a.items || []).length ? a.items : mergeItems(a.items || [], b.items || []);
    for (const k of SITE_FIELDS) if (b[k] != null) out[k] = b[k];
    Object.assign(out, { raw: b.raw || a.raw,
      source: a.source === b.source ? a.source : a.source === 'api' || b.source === 'api' ? 'api' : 'both' });
    if (out.paidActual) out.total = out.paidActual;   // 타오바오: 실제 결제액(상세)이 있으면 목록의 위안 금액이 덮어쓰지 못하게
    // 타오바오 목록 응답이 환불·상품 줄의 원본: 환불 요청이 닫혀 없어진 경우도 반영하려고 비어 있어도 덮어쓴다 (옵션별 줄이 이전 저장분과 섞이지 않게 상품 줄도 통째로)
    if (b.site === 'taobao' && b.source === 'api' && Array.isArray(b.items)) {
      out.refund = b.refund || null;
      if (b.items.length) out.items = b.items.map((it) => ({ ...it }));
    }
    out.updated = Date.now();
    return out;
  }
  function restoreOrders(orders, backup) {   // 백업의 주문을 지금 주문에 합친다 (최신 상태 우선) → 백업에 든 주문 수
    const list = Object.values(backup || {}).filter((o) => o && o.id);
    for (const o of list) orders[o.id] = orders[o.id] ? mergeOrder(o, orders[o.id]) : o;
    return list.length;
  }
  Object.assign(AES, { DELIVERED_EVENT, pickTracking, pickPayment, scrapeDom, itemFromObject, subtreeStrings,
    findListMeta, extractFromJson, extractDetail, parseResponseText, findNode, itemKey, mergeItems, mergeOrder,
    restoreOrders });
  if (typeof module !== 'undefined' && module.exports) module.exports = AES;
})(typeof globalThis !== 'undefined' ? globalThis : this);
