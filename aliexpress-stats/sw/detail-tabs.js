// 주문 상세·배송 조회 페이지를 백그라운드 탭으로 열어 읽어오는 오케스트레이터 (직접 호출 실패 시 대체)
const cancelled = new Set(); // listTabId
const running = new Set();   // listTabId

const detailTabUrl = (origin, orderId, kind) => (kind === 'track'
  ? `${origin}/p/tracking/index.html?_addShare=no&_login=yes&tradeOrderId=${orderId}&aesAuto=1`     // 주문 목록의 "배송 조회" 버튼이 여는 화면
  : `${origin}/p/order/detail.html?orderId=${orderId}&aesAuto=1`);

async function runDetails(listTabId, windowId, origin, orderIds, kind) {
  if (running.has(listTabId)) return;
  running.add(listTabId); cancelled.delete(listTabId);
  const queue = orderIds.slice();
  const total = queue.length;
  let done = 0;
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError), 20000);
  const send = (m) => chrome.tabs.sendMessage(listTabId, m, () => void chrome.runtime.lastError);
  const worker = async () => {
    while (queue.length && !cancelled.has(listTabId)) {
      const id = queue.shift();
      const res = await runInTab(detailTabUrl(origin, id, kind), windowId, 40000);
      done++;
      send({ ...res, orderId: id, type: 'detail', kind: kind || 'detail' });
      send({ type: 'detailProgress', done, total });
    }
  };
  try { await Promise.all([worker(), worker(), worker()]); }
  finally {
    clearInterval(keepAlive); running.delete(listTabId);
    send({ type: 'detailDone', done, total, cancelled: cancelled.has(listTabId) });
    cancelled.delete(listTabId);
  }
}
