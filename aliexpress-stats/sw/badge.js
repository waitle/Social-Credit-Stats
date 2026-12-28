// 툴바 아이콘 배지: 배송 대기·진행 건수, 주의 항목이 있으면 빨간색
'use strict';

// 팝업이 열리자마자 그릴 내용을 미리 만들어 둔다. 저장된 데이터가 바뀌면 바로 버리고, 그 전에 읽은 데이터로는 다시 채우지 않는다
let dataRev = 0;
function dropPopupView() { dataRev++; chrome.storage.session.remove('popupView'); }

async function refreshBadge(data) {
  data = data || await loadBoth();
  if (data.rev === dataRev) chrome.storage.session.set({ popupView: popupView(data) });
  const s = data.ali.stats, t = data.taobao.stats, hasTb = hasOrders(data.taobao);
  const update = data.updateInfo && data.updateInfo.available;
  const n = pendingOrders(s) + pendingOrders(t);
  const warn = s.protectSoon.length + s.customs.count + t.protectSoon.length + t.customs.count;
  const ship = (name, x) => `${name}배송 전 ${x.statusOrders.pending_ship} · 배송 중 ${x.statusOrders.shipping}`;
  const lines = [
    hasTb ? '주문 통계 (알리·타오바오)' : '알리 주문 통계',
    ship(hasTb ? '알리 ' : '', s),
    hasTb && ship('타오바오 ', t),
    s.protectSoon.length && `구매자 보호 기간 임박 ${s.protectSoon.length}건`,
    s.customs.count && `관세 한도 주의 ${s.customs.count}건`,
    update && `새 버전 ${data.updateInfo.latest}`
  ];
  await chrome.action.setBadgeText({ text: n ? String(n) : update ? 'UP' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: warn ? '#e62e2e' : '#2563eb' });
  await chrome.action.setTitle({ title: lines.filter(Boolean).join('\n') });
  return s;
}
