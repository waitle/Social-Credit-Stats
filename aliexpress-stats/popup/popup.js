// 툴바 팝업: 저장된 데이터만으로 요약 (주문 페이지를 열지 않는다)
// 상단 전환 버튼으로 알리 / 타오바오 중 하나만 보여 준다. 마지막으로 본 사이트를 기억한다.
'use strict';
const $ = (id) => document.getElementById(id);

const SITE_KEY = 'aesPopupSite';

let site = null;                                     // 'ali' | 'taobao' (처음 그릴 때 정한다)
const savedSite = () => { try { const v = localStorage.getItem(SITE_KEY); return v === 'ali' || v === 'taobao' ? v : null; } catch (_) { return null; } };
const saveSite = (v) => { try { localStorage.setItem(SITE_KEY, v); } catch (_) {} };

const fmtUpd = (t) => (t ? new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

let shown = null;                                    // 지금 그려진 내용 (popupView)
function paint() {
  if (!site) site = savedSite() || shown.first;
  const tb = site === 'taobao', v = shown[site];
  // 전환 버튼: 각 사이트의 배송 대기·진행 건수
  for (const [id, name] of [['ali', '알리'], ['taobao', '타오바오']])
    $('s-' + id).innerHTML = name + (shown[id].n ? `<b>${shown[id].n}</b>` : '');
  for (const b of document.querySelectorAll('.site button')) { const on = b.dataset.site === site; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
  document.body.classList.toggle('tb', tb);
  $('upd').textContent = fmtUpd(v.upd);
  $('open').textContent = tb ? '타오바오 주문' : '알리 주문';
  $('refresh').hidden = tb;                          // 백그라운드 갱신은 알리 주문 페이지만 지원
  $('body').innerHTML = v.html;
}
async function draw() {
  const v = popupView(await loadSites());
  if (JSON.stringify(v) === JSON.stringify(shown)) return;
  shown = v;
  paint();
}
/** 서비스 워커가 오늘 만들어 둔 내용이 있으면 먼저 보여 주고, 저장된 데이터로 다시 확인한다 */
async function start() {
  const { popupView: ready } = await chrome.storage.session.get('popupView');
  if (ready && ready.day === new Date().toDateString()) { shown = ready; paint(); }
  draw();
}

document.addEventListener('click', (e) => {
  const sb = e.target.closest('.site button');
  if (sb && sb.dataset.site !== site) {
    site = sb.dataset.site; saveSite(site); $('status').textContent = '';
    if (shown) paint();
    draw();
  }
  const a = e.target.closest('[data-url]');
  if (a) { chrome.tabs.create({ url: a.dataset.url }); window.close(); }
});
$('open').onclick = async () => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  chrome.tabs.create({ url: AES.listUrl(site, settings.lastOrigin) });
  window.close();
};
$('refresh').onclick = async () => {
  $('refresh').disabled = true;
  $('status').textContent = '백그라운드 탭에서 갱신 중…';
  const r = await chrome.runtime.sendMessage({ type: 'refreshNow' });
  const msg = { done: '갱신 완료', busy: '이미 갱신 중입니다', 'no-window': '브라우저 창이 없습니다', timeout: '시간 초과', 'no-tab': '탭을 열 수 없습니다' };
  $('status').textContent = msg[r && r.result] || '갱신 실패';
  $('refresh').disabled = false;
  draw();
};
$('opts').onclick = () => chrome.runtime.openOptionsPage();
chrome.storage.onChanged.addListener((c) => { if (c.orders || c.tb_orders || c.updateInfo) draw(); });
start();
