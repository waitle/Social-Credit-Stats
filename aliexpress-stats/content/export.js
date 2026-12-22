// 내보내기 (CSV, 디버그 파일, 백업 파일) · 복원
'use strict';
function download(name, text, type) {
  const href = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 2000);
}
function exportCsv() {
  const s = state.stats || computeNow(), q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const head = ['주문번호', '주문일', '상태', '상품명', '분류', '수량', '단가', '통화', '링크'];
  const rows = s.purchases.map((p) => [p.orderId, p.date, AES.STATUS_LABEL[p.status] || p.status, p.title, p.category,
    p.qty,
    p.price ? p.price.amount : '', p.price ? p.price.currency || s.primary : '', p.url]);
  download(`${SITE.file}-orders.csv`, '\ufeff' + [head, ...rows].map((r) => r.map(q).join(',')).join('\n'), 'text/csv');
}
function exportDebug() {
  const body = document.body ? document.body.innerText || '' : '';
  const urls = performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /mtop|acs\./i.test(n));
  const diag = {
    itemLinks: document.querySelectorAll('a[href*="/item/"], a[href*="/i/"]').length,
    orderWordCount: (body.match(/주문|Order/gi) || []).length,
    longDigits: (body.match(/\d{15,}/g) || []).length,
    iframes: [...document.querySelectorAll('iframe')].map((f) => (f.src || '').slice(0, 120)),
    apiNames: [...new Set(urls.map((n) => (n.match(/mtop\.[\w.]+/) || [n.slice(0, 80)])[0]))], meta: state.meta,
    bodyTextSample: body.slice(0, 5000)
  };
  download(`${SITE.file}-stats-debug.json`, JSON.stringify({
    version: 2, page: location.href, ua: navigator.userAgent, at: new Date().toISOString(),
      note: '개인정보(이름/주소/전화번호 등)가 포함됐는지 공유 전에 꼭 확인하세요.',
    counts: state.counts, meta: state.meta, fast: state.fast, libInfo: state.libInfo, period: state.settings.period,
      coverage: state.settings.coverage, endReason: state.endReason,
    mtopReqs: state.reqLog.map((r) =>
      ({ api: r.api, at: r.at,
        opts: JSON.parse(JSON.stringify(r.opts,
          (k, v) => (typeof v === 'string' && v.length > 120 ? v.slice(0, 120) + `…(${v.length})` : v))) })),
    diag, netLog: state.net, parsedOrders: Object.values(state.orders).map((o) => ({ ...o, raw: undefined })),
      domCards: state.cards.slice(0, 3),
    apiCaptures: state.captures.slice(-3).map((c) => ({ url: c.url, text: c.text.slice(0, 120000) }))
  }, null, 2), 'application/json');
}
function exportBackup() {
  download(`${SITE.file}-stats-backup-${AES.toISO(new Date())}.json`,
    JSON.stringify({ format: 'aliexpress-stats-backup', site: SITE.id, v: 1, at: new Date().toISOString(),
      orders: state.orders, settings: state.settings, counts: state.counts }), 'application/json');
}
function importBackup() {   // 백업 파일 또는 이전 버전의 디버그 파일(parsedOrders)을 현재 데이터와 병합
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'application/json,.json' });
  input.onchange = async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    let n;
    try { n = restoreData(JSON.parse(await f.text())); } catch (_) { n = -3; }
    state.progress = n >= 0 ? `복원 완료 · 주문 ${n}건 병합`
      : n === -2 ? '복원 실패: 다른 사이트(알리/타오바오)의 백업 파일입니다' : n === -3 ? '복원 실패: JSON 파일이 아닙니다' : '복원 실패: 알 수 없는 형식';
    render();
  };
  input.click();
}
/** 병합 규칙: 지금 데이터가 있으면 그 위에 백업 내용을 보강 (최신 상태 우선). 비어 있는 설정만 채운다 */
function restoreData(data) {
  // 백업 / v1.x 디버그 파일
  const bk = data && data.format === 'aliexpress-stats-backup' && data.orders,
    list = bk ? Object.values(data.orders) : data && Array.isArray(data.parsedOrders) ? data.parsedOrders : null;
  if (bk && (data.site || 'ali') !== SITE.id) return -2;                               // 다른 사이트의 백업은 섞지 않는다
  if (!list) return -1;
  for (const o of list) if (o && o.id) {
    const cur = state.orders[o.id];
    state.orders[o.id] = cur ? AES.mergeOrder(o, { ...cur, source: cur.source }) : o;
  }
  const src = data.settings || { period: data.period };
  for (const k of ['period', 'customsLimit', 'protectDays', 'catOverrides', 'includeShipping', 'auto', 'thumbs',
    'usdRate', 'notify', 'bgRefreshHours']) if (src[k] != null && state.settings[k] == null) state.settings[k] = src[k];
  if (!state.settings.coverage && src.coverage) state.settings.coverage = src.coverage;
  if (!state.counts && data.counts) state.counts = data.counts;
  touchOrders();
  store.flush();
  return list.length;
}
