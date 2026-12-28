// 알리 주문 통계 - 품목 분류, 통계 계산
(function (g) {
  'use strict';
  const AES = g.AES || (g.AES = {});
  const { DAY, classifyStatus, fromISO, median, pickRe } = AES;
  const CATEGORIES = [
    ['휴대폰·충전·오디오',
      /phone|iphone|galaxy|samsung|xiaomi|케이스|휴대폰|스마트폰|충전|charger|charging|cable|케이블|\busb\b|type-?c|lightning|magsafe|screen protector|강화유리|필름|earphone|이어폰|earbud|헤드폰|headphone|airpods|power ?bank|보조배터리|\btws\b|bluetooth|블루투스|手机|苹果|华为|小米|充电|数据线|快充|充电器|充电宝|移动电源|耳机|蓝牙|音响|手机壳|钢化膜|贴膜|麦克风|音频|话筒/i],
    ['컴퓨터·IT·전자부품',
      /keyboard|키보드|mouse|마우스|\bssd\b|laptop|노트북|hdmi|adapter|어댑터|monitor|모니터|raspberry|arduino|esp32|esp8266|\bsensor\b|센서|module|모듈|\bpcb\b|resistor|capacitor|\bchip\b|webcam|웹캠|router|\bhub\b|\bnas\b|\bram\b|usb ?드라이브|메모리|sd ?card|micro ?sd|flash drive|3d ?print|필라멘트|filament|电脑|笔记本|键盘|鼠标|硬盘|固态|内存|显卡|主板|服务器|散热|处理器|机箱|电源|显示器|摄像头|路由|交换机|网卡|网线|转接|扩展坞|读卡器|U盘|存储|传感器|模块|开发板|单片机|芯片|电阻|电容|排线|接口|集成电路|工控|拆机|矿卡|CPU|GPU|DDR|NVME|SATA|PCIE|HDMI/i],
    ['가전·조명·스마트기기',
      /\bled\b|light|lamp|조명|램프|전구|camera|카메라|projector|프로젝터|speaker|스피커|smart|스마트|watch band|스마트워치|smartwatch|drone|드론|battery|배터리|\bfan\b|선풍기|heater|히터|humidifier|가습기|vacuum|청소기|\brobot\b|\bremote\b|리모컨|\bwifi\b|灯|照明|台灯|投影|音箱|智能|手表|手环|无人机|电池|风扇|取暖|加湿|电饭|电水壶|电器|家电|吸尘|空调|电动|相机|显示屏/i],
    ['패션의류',
      /shirt|t-shirt|tee\b|dress|jacket|pants|trousers|jeans|티셔츠|셔츠|바지|원피스|자켓|재킷|후드|hoodie|sweater|스웨터|cardigan|가디건|socks|양말|속옷|underwear|bra\b|coat|코트|패딩|청바지|skirt|치마|leggings|레깅스|pajama|잠옷|옷|의류|clothing|clothes|衣|裤|裙|外套|T恤|卫衣|毛衣|羽绒|袜|内衣|内裤|夹克|西装|睡衣|连衣/i],
    ['신발·가방',
      /shoes?\b|sneakers?|신발|운동화|슬리퍼|slippers?|sandals?|샌들|boots?\b|부츠|\bbag\b|backpack|가방|백팩|wallet|지갑|크로스백|handbag|핸드백|파우치|pouch|luggage|캐리어|鞋|靴|拖鞋|凉鞋|包包|背包|书包|挎包|腰包|钱包|行李箱|旅行箱/i],
    ['액세서리·주얼리',
      /\bring\b|반지|necklace|목걸이|bracelet|팔찌|earrings?|귀걸이|jewelry|jewellery|주얼리|\bwatch\b|시계|sunglasses|선글라스|\bhat\b|\bcap\b|모자|\bbelt\b|벨트|scarf|스카프|머플러|gloves?|장갑|brooch|브로치|keychain|키링|pendant|펜던트|戒指|项链|手链|耳环|饰品|首饰|眼镜|帽|腰带|围巾|手套|胸针|挂件|吊坠/i],
    ['뷰티·건강',
      /makeup|make-up|화장품|cream|크림|lipstick|립|\bnail\b|네일|brush|브러시|massage|마사지|\bhair\b|헤어|skin|스킨|마스크팩|shaver|면도|trimmer|트리머|perfume|향수|serum|세럼|eyelash|속눈썹|vitamin|비타민|toothbrush|칫솔|beauty|뷰티|化妆|护肤|面膜|口红|美甲|美妆|香水|精华|洗发|护发|按摩|剃须|理发|牙刷|维生素|保健|眼罩/i],
    ['홈·주방·생활',
      /kitchen|주방|storage|수납|organizer|정리|towel|수건|bedding|침구|curtain|커튼|\bcup\b|컵|bottle|텀블러|\bpan\b|냄비|knife|칼|청소|cleaning|bathroom|욕실|거치대|holder|\bhook\b|후크|hanger|행거|shelf|선반|container|용기|mat\b|매트|rug|러그|pillow|베개|basket|바구니|home|가정|생활|storage box|tape measure|厨房|收纳|整理|毛巾|床|窗帘|杯|水壶|保温|锅|刀|清洁|浴室|挂钩|支架|置物|衣架|架子|桌|椅|家居|垃圾|拖把/i],
    ['공구·DIY·자동차',
      /\btools?\b|공구|drill|드릴|screw|나사|\bcar\b|자동차|차량|\bauto\b|\bbike\b|자전거|motorcycle|오토바이|wrench|렌치|repair|수리|solder|납땜|headlight|bolt|볼트|\bnut\b|너트|plier|플라이어|screwdriver|드라이버|glue|접착|welding|용접|multimeter|멀티미터|dash ?cam|블랙박스|工具|螺丝|螺栓|螺母|电钻|扳手|焊|维修|汽车|车载|车用|摩托|自行车|五金|钳|胶|批头|万用表|示波器/i],
    ['스포츠·아웃도어',
      /sports?\b|스포츠|운동|fitness|피트니스|yoga|요가|camping|캠핑|fishing|낚시|outdoor|아웃도어|등산|hiking|running|러닝|cycling|사이클|golf|골프|tent|텐트|swim|수영|dumbbell|덤벨|badminton|배드민턴|tennis|테니스|运动|健身|瑜伽|露营|钓|户外|登山|骑行|跑步|球|帐篷|游泳|哑铃|羽毛/i],
    ['완구·취미',
      /\btoy\b|toys|장난감|lego|레고|figure|피규어|puzzle|퍼즐|\bgame\b|게임|\brc\b|model|모형|craft|취미|인형|doll|plush|diy kit|diamond painting|보석십자수|magnet|자석|building block|블록|玩具|积木|手办|模型|摆件|拼图|游戏|遥控|玩偶|公仔|钻石画|磁铁|航模|盲盒/i],
    ['반려동물', /\bpet\b|\bdog\b|\bcat\b|강아지|고양이|반려|puppy|kitten|宠物|猫|狗|犬/i],
    ['문구·사무',
      /\bpen\b|\b펜\b|notebook|노트|stationery|문구|sticker|스티커|paper|종이|\btape\b|테이프|label|라벨|marker|마커|planner|플래너|stamp|스탬프|笔|本子|笔记|文具|贴纸|纸|胶带|标签|马克|计划|印章|打印/i],
    ['유아·아동', /baby|아기|유아|\bkids?\b|아동|어린이|toddler|children|婴儿|宝宝|儿童|童装|幼儿|母婴|孩/i]
  ];
  // 티켓류(항공권·승차권)는 실물 배송이 없어 배송 현황에서 뺀다 (지출 통계에는 포함). 차액·운임 보충 링크("补差价" 등)는 금액만큼 수량을 늘려 결제하므로 1건으로 센다
  const TICKET_RE = /항공권|항공편|비행기\s*표|탑승권|기차표|열차표|승차권|버스표|입장권|전자\s*티켓|e-?ticket|air\s*ticket|flight|airfare|airline|boarding\s*pass|티켓|\bticket/i;
  const TICKET_ACCESSORY_RE = /홀더|케이스|커버|스티커|클립|지갑|파일|holder|case|cover|sticker|clip|wallet|pouch|organizer|printer|프린터|용지|paper|roll|롤/i;
  const TOPUP_RE = /补差价|补运费|补邮费|补款|差价链接|运费链接|邮费链接|差价专用|补拍/, NO_TITLE = '(상품명 확인 불가)';
  const categorize = (title) => pickRe(CATEGORIES, String(title || ''), '기타');
  // 상품명에서만 정해지는 값은 상품명별로 한 번만 계산한다 (화면을 그릴 때마다 전체 주문을 다시 집계하므로)
  const titleInfo = new Map();
  function infoOf(title) {
    const t = String(title || '');
    let x = titleInfo.get(t);
    if (!x) titleInfo.set(t, x = { category: categorize(t), ticket: TICKET_RE.test(t) && !TICKET_ACCESSORY_RE.test(t),
      topup: TOPUP_RE.test(t), rateKey: t.toLowerCase().replace(/\s+/g, '').slice(0, 40) });
    return x;
  }
  const isTicket = (title) => infoOf(title).ticket;
  const qtyOf = (it) => (it && it.qty && it.qty !== 1 && !infoOf(it.title).topup ? it.qty : 1);
  const STOP = new Set(('for with and the new hot sale pcs pc set high quality free shipping from style fashion women men woman man mini large small size color colour universal portable original official upgrade upgraded model type best premium super lot pack piece pieces unit units one two three each ' +
    '및 용 신상 새로운 인기 판매 무료 배송 세트 개 고품질 정품 공식 남성 여성 남자 여자 미니 대형 소형 휴대용 범용 업그레이드 스타일 패션 다양한').split(/\s+/));
  function topKeywords(titles, limit) {
    const cnt = new Map();
    for (const { title, qty } of titles)
      for (const w of new Set(String(title || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !STOP.has(w)))) cnt.set(w, (cnt.get(w) || 0) + (qty || 1));
    return [...cnt.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, limit || 20)
      .map(([word, count]) => ({ word, count }));
  }
  // 키별 묶음: keyOf 가 null 이면 건너뛰고, 처음 보는 키는 init(x, key) 로 시작해 add(묶음, x) 로 누적
  const groupBy = (arr, keyOf, init, add) => {
    const m = new Map();
    for (const x of arr) {
      const k = keyOf(x);
      if (k == null) continue;
      if (!m.has(k)) m.set(k, init(x, k));
      add(m.get(k), x);
    }
    return m;
  };
  const addTo = (obj, cur, amt) => { if (isFinite(amt)) obj[cur] = (obj[cur] || 0) + amt; },
    avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const sumQty = (its) => (its || []).reduce((s, it) => s + qtyOf(it), 0),
    cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0), byDateDesc = (a, b) => cmp(b.date || '', a.date || '');
  /** 주문을 최신순으로. 크롬 저장소는 주문을 번호순으로 돌려줘 받은 순서가 남지 않으므로 같은 날짜는 주문번호로 정한다 */
  const newestFirst = (orders) => orders.sort((a, b) => byDateDesc(a, b) || cmp(b.id || '', a.id || ''));

  function groupByTracking(rows) {   // 운송장 번호가 같은 서로 다른 주문들 → [{ no, carrier, orderIds, members }] (큰 묶음 먼저)
    const noOf = (r) => {
      const n = r.track && r.track.no ? String(r.track.no).trim().toUpperCase() : '';
      return n.length < 8 ? null : n;
    };
    const add = (g, r) => {
      if (!g.orderIds.includes(r.orderId)) g.orderIds.push(r.orderId);
      g.carrier = g.carrier || r.track.carrier || '';
      g.members.push(r);
    };
    return [...groupBy(rows, noOf, (r, no) => ({ no, carrier: '', orderIds: [], members: [] }), add)
      .values()].filter((g) => g.orderIds.length >= 2)
        .sort((a, b) => b.orderIds.length - a.orderIds.length || a.no.localeCompare(b.no));
  }
  function primaryCurrency(orders) {
    const c = {};
    for (const o of orders)
      for (const m of [o.total, ...(o.items || []).map((it) => it.price)])
        if (m && m.currency) c[m.currency] = (c[m.currency] || 0) + 1;
    const e = Object.entries(c).sort((a, b) => b[1] - a[1]);
    return e.length ? e[0][0] : null;
  }
  function estimateRates(ordersMap, primary) {   // 같은 상품이 다른 통화로 기록된 경우 환율 추정 (다른 통화 1단위 = primary 얼마)
    const its = Object.values(ordersMap || {}).flatMap((o) => o.items || [])
      .filter((it) => it.price && it.price.currency && it.price.amount > 0), ratios = {}, out = {};
    const byTitle = groupBy(its, (it) => infoOf(it.title).rateKey,
      () => ({}), (m, it) => (m[it.price.currency] = m[it.price.currency] || []).push(it.price.amount));
    for (const m of byTitle.values())
      if (m[primary])
        for (const cur of Object.keys(m))
          if (cur !== primary) (ratios[cur] = ratios[cur] || []).push(median(m[primary]) / median(m[cur]));
    for (const cur of Object.keys(ratios)) out[cur] = median(ratios[cur]);
    return out;
  }

  function computeStats(ordersMap, opts) {
    opts = opts || {};
    const now = opts.now || new Date(), co = opts.catOverrides || {};
    let all = newestFirst(Object.values(ordersMap || {})), refundOnly = [];
    const clsOf = (o) => (o.status && o.status !== 'unknown' ? o.status : classifyStatus(o.statusText));
    const active = (o) => clsOf(o) === 'pending_ship' || clsOf(o) === 'shipping',
      cancelled = (o) => clsOf(o) === 'cancelled' || clsOf(o) === 'refund', first = (o) => (o.items || [])[0] || {};
    const itemsBy = (o, refunded) => {
      const ks = o.refund && o.refund.partial ? new Set(o.refund.keys || []) : null;
      return ks ? (o.items || []).filter((it) => ks.has(AES.itemKey(it)) === refunded) : refunded ? [] : o.items || [];
    };
    // 조회 기간 필터: 기간 밖이어도 배송 중·환불 진행 중인 주문은 포함. 일부 상품만 환불 진행 중인 기간 밖 주문은 환불 목록에만 (결제액·구매 수에 섞이지 않게)
    if (opts.since) {
      const inP = (o) => !o.date || String(o.date).slice(0, 10) >= opts.since || active(o),
        rfProc = (o) => !!(o.refund && o.refund.state === 'processing');
      refundOnly = all.filter((o) => !inP(o) && rfProc(o) && o.refund.partial);
      all = all.filter((o) => inP(o) || (rfProc(o) && !o.refund.partial));
    }
    const primary = opts.currency || primaryCurrency(all) || 'KRW', est = estimateRates(ordersMap, primary),
      rates = { ...est, ...(opts.rates || {}) };
    for (const k of Object.keys(rates)) if (!(rates[k] > 0)) delete rates[k];
    // 환율을 모르면 그대로
    const conv = (m) => {
      if (!m) return null;
      const c = m.currency || primary;
      return c === primary ? { amount: m.amount, currency: primary }
      : rates[c] ? { amount: m.amount * rates[c], currency: primary } : { amount: m.amount, currency: c };
    };
    const convP = (m) => { const p = conv(m); return p && p.currency === primary ? p.amount : null; },
      leftDays = (iso) => Math.ceil((fromISO(iso) - now) / DAY);

    const statusOrders = { unpaid: 0, pending_ship: 0, shipping: 0, delivered: 0, cancelled: 0, refund: 0, event: 0,
      unknown: 0 };
    for (const o of all) statusOrders[clsOf(o)] = (statusOrders[clsOf(o)] || 0) + 1;
    const valid = all.filter((o) => !['cancelled', 'unpaid', 'refund', 'event'].includes(clsOf(o))), spent = {},
      discount = {}, monthly = new Map(), purchases = [];
    let itemCount = 0, discountOrders = 0, primaryOrders = 0;
    for (const o of valid) {
      // 일부 상품만 환불된 주문(타오바오 refund.partial): 환불된 상품은 구매 수·분류에서 빼고, 환불 금액만큼 결제액에서 뺀다
      const partial = !!(o.refund && o.refund.partial && o.refund.state !== 'none'),
        items = partial ? itemsBy(o, false) : o.items || [];
      let itemSum = 0, itemCur = null, dsum = 0, dcur = null;   // itemSum: 상품 표시가 합 (할인 전)
      for (const it of items)
        if (it.price) { itemSum += it.price.amount * qtyOf(it); itemCur = itemCur || it.price.currency || primary; }
      itemCount += sumQty(items) || 1;
      let total = conv(o.total || (itemSum ? { amount: itemSum, currency: itemCur } : null));
      if (total && partial && o.refund.amount) {
        // 원화로 못 바꾸면 위안 결제액에서 빼고 환산
        const ra = conv(o.refund.amount), base = o.totalCny && o.refund.amount.currency === 'CNY' ? o.totalCny : null;
        if (ra && ra.currency === total.currency)
          total = { amount: Math.max(0, total.amount - ra.amount), currency: total.currency };
        else if (base) total = conv({ amount: Math.max(0, base.amount - o.refund.amount.amount), currency: 'CNY' });
      }
      if (total) addTo(spent, total.currency, total.amount);
      if (total && total.currency === primary) {
        const mk = o.date && String(o.date).slice(0, 7),
          mm = mk && (monthly.get(mk) || { month: mk, spend: 0, orders: 0 });
        primaryOrders++;
        if (mm) { mm.spend += total.amount; mm.orders += 1; monthly.set(mk, mm); }
      }
      // 할인액: 명시값 > (상품 표시가 합 - 실결제액) > 정가 대비 차이
      const addD = (m) => { const d = conv(m); dsum += d.amount; dcur = dcur || d.currency; };
      if (o.discount && o.discount.amount > 0) addD(o.discount);
      else if (o.total && itemSum > 0 && (o.total.currency || primary) === (itemCur || primary)
        && itemSum > o.total.amount + 0.001) addD({ amount: itemSum - o.total.amount, currency: itemCur || primary });
      else for (const it of items)
        if (it.orig && it.price)
          addD({ amount: (it.orig.amount - it.price.amount) * qtyOf(it), currency: it.price.currency });
      if (dsum > 0) { addTo(discount, dcur, dsum); discountOrders++; }
      for (const it of items) {
        const catKey = AES.itemKey(it);
        purchases.push({ orderId: o.id, date: o.date, title: it.title, qty: qtyOf(it), price: it.price,
          category: co[catKey] || infoOf(it.title).category, catKey, catEdited: !!co[catKey], status: clsOf(o),
            image: it.image, url: it.url });
      }
    }
    const categories = [
      ...groupBy(purchases, (p) => p.category, (p) => ({ name: p.category, count: 0, spend: 0 }),
        (c, p) => { const v = convP(p.price); c.count += p.qty; if (v != null) c.spend += v * p.qty; })
          .values()].sort((a, b) => b.count - a.count);

    // 배송 현황(예상 도착일은 주문 상세 값만, 추정하지 않음). arrived: 주문은 "배송 중"인데 배송 조회의 마지막 이벤트가 배달 완료 → 수령 확인 전. "완료" 주문은 사용자가 확인한 것이라 넣지
    // 않는다
    const arrived = (o) => clsOf(o) === 'shipping'
      && !!(o.track
        && (o.track.delivered === true || (o.track.last && AES.DELIVERED_EVENT.test(o.track.last.text || ''))));
    const rowItems = (its) => (its.length ? its : [{ title: NO_TITLE, qty: 1 }]).filter((it) => !isTicket(it.title)),
      inProgress = [], delivered = [];
    for (const o of all) {
      const base = (it) =>
        ({ orderId: o.id, title: it.title, qty: qtyOf(it), image: it.image || '', url: it.url || '' });
      if (arrived(o))
        for (const it of rowItems(o.items || []))
          delivered.push({ ...base(it), status: 'delivered', statusText: o.statusText, orderDate: o.date,
            deliveredAt: (o.track.last && o.track.last.time) || o.deliveredAt || null, track: o.track || null,
              payment: o.payment || '', awaitingConfirm: true });
      else if (active(o)) for (const it of rowItems(itemsBy(o, false))) {   // 일부 환불된 상품은 뺀다
        const e = it.eta || o.eta, end = e ? fromISO(e.end) : null;
        inProgress.push({ ...base(it), status: clsOf(o), statusText: o.statusText, orderDate: o.date,
          etaStart: e ? e.start : null, etaEnd: e ? e.end : null, detailTried: !!o.detailAt,
          daysLeft: end
            ? Math.ceil((new Date(end.getFullYear(), end.getMonth(), end.getDate()) - new Date(now.getFullYear(),
              now.getMonth(), now.getDate())) / DAY) : null,
          store: o.store || '', track: o.track || null, payment: o.payment || '', protectEnd: o.protectEnd || null,
            protectDaysLeft: o.protectEnd ? leftDays(o.protectEnd) : null });
      }
    }
    inProgress.sort((a, b) => cmp(a.etaEnd || '9999', b.etaEnd || '9999'));
    delivered.sort((a, b) => cmp(b.orderDate || '', a.orderDate || ''));
    // 합배송: 같은 운송장 번호(주문 상세에서 읽은 값)로 오는 서로 다른 주문 2건 이상
    const shipGroups = groupByTracking([...inProgress, ...delivered]), groupOf = new Map();
    for (const g of shipGroups) for (const m of g.members) groupOf.set(m.orderId, g.orderIds.length);
    for (const r of [...inProgress, ...delivered]) r.groupSize = groupOf.get(r.orderId) || 0;

    // 취소·환불: 진행 중 / 완료 / 정보 없음(결제 전 취소 등). 일부 상품만 환불이면 그 상품과 그 금액만
    const refunds = [], refundSum = { processing: {}, done: {}, none: {} },
      refundCount = { processing: 0, done: 0, none: 0 };
    for (const o of [...all, ...refundOnly]) {
      const partial = !!(o.refund && o.refund.partial);
      if (!cancelled(o) && !partial) continue;
      const st = o.refund && o.refund.state !== 'unknown' ? o.refund.state
        : clsOf(o) === 'refund' ? 'processing' : 'none', its = partial ? itemsBy(o, true) : o.items || [];
      const itemSum = its.reduce((s, it) => s + (it.price ? it.price.amount * qtyOf(it) : 0), 0),
        shown = o.refund && o.refund.amount ? o.refund.amount : null;
      // 환불 금액: ① 사이트가 표시한 환불 금액(또는 환불된 상품 금액) ② 실제 결제한 총 금액 ③ (둘 다 없을 때만) 상품 표시가 합계
      const rawAmt = shown || (partial ? null : o.total)
        || (itemSum ? { amount: itemSum, currency: its.find((it) => it.price).price.currency || primary } : null),
          amt = conv(rawAmt);
      if (amt) addTo(refundSum[st], amt.currency, amt.amount);
      refundCount[st]++;
      refunds.push({ orderId: o.id, date: o.date, state: st, title: its.map((it) => it.title).join(' / ') || NO_TITLE,
        image: (its[0] || {}).image || '', url: (its[0] || {}).url || '',
        amount: amt, amountSrc: shown ? o.refund.amountSrc || 'shown' : partial ? 'item' : o.total ? 'paid' : 'list',
          text: (o.refund && o.refund.text) || '', payment: o.payment || '',
        // estimated: 다른 통화를 환율로 환산한 금액
        partial,
          estimated: !!(rawAmt && amt && (rawAmt.currency || primary) !== primary && amt.currency === primary) });
    }
    const stOrder = { processing: 0, done: 1, none: 2 };
    refunds.sort((a, b) => stOrder[a.state] - stOrder[b.state] || byDateDesc(a, b));

    // 경고: 구매자 보호 기간 임박(배송 전·배송 중), 관세 면세 한도(주문 1건 초과 / 같은 상점·같은 날 합계 초과. 도착 전이고 한국 관세 대상만: 배송 방식을 모르는 타오바오·배송대행지 주문 제외)
    const protectDays = opts.protectDays != null ? opts.protectDays : 7, limit = opts.customsLimit || 150,
      krwPerUsd = (primary === 'KRW' && rates.USD) || opts.fallbackKrwPerUsd || 1400;
    const protectSoon = all.filter((o) => active(o) && o.protectEnd && !(leftDays(o.protectEnd) > protectDays))
      .map((o) =>
        ({ orderId: o.id, title: first(o).title || NO_TITLE, image: first(o).image || '', protectEnd: o.protectEnd,
          daysLeft: leftDays(o.protectEnd) })).sort((a, b) => a.daysLeft - b.daysLeft);
    const toUsd = (m) => {
      if (!m) return null;
      const c = m.currency || primary;
      if (c === 'USD') return m.amount;
      if (c === 'KRW') return m.amount / krwPerUsd;
      const p = conv(m);
      return p && p.currency === 'KRW' ? p.amount / krwPerUsd : null;
    };
    const duty = all.filter((o) => active(o) && !(o.site === 'taobao' && !o.detailAt) && !o.noCustoms)
      .map((o) => ({ o, usd: toUsd(o.total) })).filter((x) => x.usd != null);
    const dayKey = ({ o }) => (o.store && o.date ? o.store + '|' + String(o.date).slice(0, 10) : null);
    const customs = { limit, krwPerUsd: Math.round(krwPerUsd),
      single: duty.filter((x) => x.usd > limit)
        .map(({ o, usd }) => ({ orderId: o.id, title: first(o).title || '', usd })),
      groups: [
        ...groupBy(duty, dayKey,
          ({ o }) => ({ store: o.store, date: String(o.date).slice(0, 10), usd: 0, orderIds: [] }),
            (g, { o, usd }) => { g.usd += usd; g.orderIds.push(o.id); }).values()].filter((g) => g.orderIds.length >= 2
              && g.usd > limit) };
    customs.count = customs.single.length + customs.groups.length;

    // 상점별: 주문 수, 결제액(기본 통화), 취소 수
    const stores = [
      ...groupBy(all, (o) => o.store || null, (o) => ({ name: o.store, orders: 0, spend: 0, cancelled: 0 }),
        (st, o) => {
          if (cancelled(o)) st.cancelled++;
          else if (clsOf(o) !== 'unpaid' && clsOf(o) !== 'event') { st.orders++; st.spend += convP(o.total) || 0; }
        }).values()].filter((x) => x.orders > 0).sort((a, b) => b.orders - a.orders || b.spend - a.spend).slice(0, 10);

    // 실제 배송 소요일: 배송 완료 시점이 기록된 주문
    const dayDiff = (a, b) => Math.round((fromISO(a) - fromISO(String(b).slice(0, 10))) / DAY);
    const done = all.filter((o) => clsOf(o) === 'delivered' && o.deliveredAt && o.date)
      .map((o) => ({ o, days: dayDiff(o.deliveredAt, o.date) })).filter((x) => x.days >= 0 && x.days < 200);
    const dDays = done.map((x) => x.days),
      etaDiff = done.filter(({ o }) => o.eta && o.eta.end)
        .map(({ o }) => dayDiff(String(o.deliveredAt).slice(0, 10), o.eta.end));
    const delivery = { count: dDays.length, avgDays: avg(dDays), medianDays: dDays.length ? median(dDays) : null,
      etaCount: etaDiff.length, etaDiffAvg: avg(etaDiff),
      byStore: [...groupBy(done, ({ o }) => o.store || null, () => [], (b, x) => b.push(x.days))].filter(([, v]) =>
        v.length >= 2).map(([name, v]) => ({ name, n: v.length, avgDays: avg(v) })).sort((a, b) => b.n - a.n).slice(0,
          6) };
    const inOrder = purchases.slice();   // 동점 키워드의 순서가 정렬 전 순서로 정해진다
    let keywords = null;                 // 요약 탭에서만 쓰므로 읽을 때 센다
    purchases.sort(byDateDesc);
    return {
      primary, rates, estimatedRates: est, orderCount: valid.length, totalOrders: all.length, itemCount, primaryOrders,
        spent, discount, discountOrders, statusOrders,
      inProgress, shipGroups, delivered, deliveredItems: sumQty(delivered), inProgressItems: sumQty(inProgress),
        pendingItems: sumQty(inProgress.filter((r) => r.status === 'pending_ship')),
      shippingItems: sumQty(inProgress.filter((r) => r.status === 'shipping')),
        etaMissingOrders: [...new Set(inProgress.filter((r) => !r.etaEnd).map((r) => r.orderId))],
      refunds, refundSum, refundCount, protectSoon, customs, stores, delivery, categories,
      get keywords() { return keywords || (keywords = topKeywords(inOrder, 20)); },
      monthly: [...monthly.values()].sort((a, b) => cmp(a.month, b.month)), purchases
    };
  }

  function statsOptions(settings, extra) {   // 저장된 설정 → computeStats 옵션 (콘텐츠 스크립트와 백그라운드가 같은 기준으로 계산)
    const s = settings || {};
    return Object.assign({ rates: s.usdRate > 0 ? { USD: s.usdRate } : {}, catOverrides: s.catOverrides || {},
      protectDays: s.protectDays != null ? s.protectDays : 7, customsLimit: s.customsLimit || 150 }, extra || {});
  }

  Object.assign(AES, { qtyOf, TOPUP_RE, statsOptions, CATEGORIES, categorize, isTicket, newestFirst, groupByTracking,
    computeStats });
  if (typeof module !== 'undefined' && module.exports) module.exports = AES;
})(typeof globalThis !== 'undefined' ? globalThis : this);
