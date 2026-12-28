// 고급 설정: 알림, 백그라운드 갱신, 업데이트, 중앙 서버, 암호화 백업
'use strict';
const $ = (id) => document.getElementById(id);

const getStore = (keys) => chrome.storage.local.get(keys);
const getSettings = async () => (await getStore('settings')).settings || {};
/** 저장된 값(key)을 읽어 고친 뒤 다시 저장한다 */
async function patch(key, fn) { const v = (await getStore(key))[key] || {}; fn(v); await chrome.storage.local.set({ [key]: v }); }
const serverUrl = async () => { const { server } = await getSettings(); return ((server && server.url) || AES.DEFAULT_SERVER).replace(/\/+$/, ''); };

async function init() {
  const { settings: s = {}, trSettings = {}, updateInfo } = await getStore(['settings', 'trSettings', 'updateInfo']);
  $('ver').textContent = `버전 ${chrome.runtime.getManifest().version}`;
  const kinds = AES.notifyKinds(s);
  document.querySelectorAll('[data-notify]').forEach((el) => { el.checked = !!kinds[el.dataset.notify]; });
  $('trOn').checked = !!trSettings.enabled;
  $('trMode').value = trSettings.mode === 'below' ? 'below' : 'replace';
  $('bg').value = String(s.bgRefreshHours || 0);
  $('bgLast').textContent = s.lastBgRefresh ? `마지막 갱신 ${new Date(s.lastBgRefresh.at).toLocaleString('ko-KR')} (${s.lastBgRefresh.result})` : '';
  $('updSrc').value = s.updateSource || '';
  $('updInfo').textContent = updateInfo ? `최신 ${updateInfo.latest} · ${updateInfo.available ? '업데이트 있음' : '최신 버전 사용 중'}` : '';
  $('srv').value = await serverUrl();
  $('srv').placeholder = AES.DEFAULT_SERVER;
  $('tel').checked = !!(s.server && s.server.telemetry);
}

/** 입력 칸 id → [저장 키, 저장할 값 반영] */
const FIELDS = {
  trOn: ['trSettings', (x, t) => { x.enabled = t.checked; }],
  trMode: ['trSettings', (x, t) => { x.mode = t.value; }],
  bg: ['settings', (s, t) => { s.bgRefreshHours = Number(t.value) || 0; }],
  updSrc: ['settings', (s, t) => { s.updateSource = t.value.trim() || undefined; }],
  srv: ['settings', (s, t) => {
    const url = t.value.trim();
    s.server = { ...s.server, url: url && url !== AES.DEFAULT_SERVER ? url : undefined };
  }],
  tel: ['settings', (s, t) => { s.server = { ...s.server, telemetry: t.checked }; }]
};
document.addEventListener('change', async ({ target: t }) => {
  const kind = t.dataset.notify;
  if (kind) { await patch('settings', (s) => { s.notify = { ...AES.notifyKinds(s), [kind]: t.checked }; }); return; }
  if (!FIELDS[t.id]) return;
  const [key, apply] = FIELDS[t.id];
  await patch(key, (v) => apply(v, t));
  if (t.id === 'bg') chrome.runtime.sendMessage({ type: 'rescheduleAlarms' });
});

/** 버튼을 누르면 진행 문구를 보여 주고, run 이 돌려준 결과 문구(실패하면 오류 문구)로 바꾼다 */
function onButton(id, out, busy, run) {
  $(id).onclick = async () => {
    if (busy) $(out).textContent = busy;
    try { $(out).textContent = await run(); } catch (err) { $(out).textContent = err.message; }
  };
}
onButton('bgNow', 'bgStatus', '갱신 중…', async () => {
  const r = await chrome.runtime.sendMessage({ type: 'refreshNow' });
  init();
  return r && r.result === 'done' ? '갱신 완료' : `갱신하지 못했습니다 (${r && r.result})`;
});
onButton('updNow', 'updStatus', '확인 중…', async () => {
  const r = await chrome.runtime.sendMessage({ type: 'checkUpdate' });
  init();
  return describeUpdate(r);
});

const TR_PAIRS = [['zh', '중국어'], ['en', '영어']];
const TR_STATE = { available: '준비됨', downloadable: '내려받기 필요', downloading: '내려받는 중', unavailable: '지원 안 함' };

/** 업데이트 확인 결과를 사용자가 다음에 할 일로 풀어서 보여준다 */
function describeUpdate(r) {
  const i = r && r.info, self = r && r.self;
  if (!i) return '새 버전을 확인하지 못했습니다 (GitHub에 연결할 수 없음)';
  if (!i.available) return `최신 버전입니다 (${i.latest})`;
  if (self && self.reload) return `새 버전 ${i.latest} 파일이 이 폴더에 이미 있어 곧 다시 로드합니다`;
  if (self && self.unpacked === false) return `새 버전 ${i.latest}이 있습니다. 스토어로 설치한 확장은 크롬이 곧 자동으로 업데이트합니다`;
  const disk = self && self.disk ? self.disk : '?';
  return `새 버전 ${i.latest}이 있지만 이 확장이 로드된 폴더의 파일은 아직 ${disk} 입니다 → 업데이터가 이 폴더를 바꾸지 못했습니다. ① 업데이터를 직접 실행하고 ② 크롬에 로드한 폴더가 설치 폴더(Windows: %LOCALAPPDATA%\\AliOrderStats\\extension)인지 확인하세요. 설치 폴더가 아닌 곳(저장소 폴더 등)을 로드했다면 그 폴더는 자동으로 바뀌지 않습니다`;
}

onButton('srvTest', 'srvStatus', '', async () => {
  const base = await serverUrl();
  if (!base) return '서버 주소를 입력하세요';
  try {
    const t0 = performance.now();
    const r = await fetch(base + '/healthz', { cache: 'no-store' });
    const ms = Math.round(performance.now() - t0);
    if (!r.ok) throw new Error(r.status);
    const c = await chrome.runtime.sendMessage({ type: 'fetchServerConfig' });
    return `연결됨 (${ms}ms)${c && c.ok ? ' · 원격 설정 수신' : ''}`;
  } catch (err) { return `연결 실패 (${err.message})`; }
});

const NO_SERVER = '먼저 중앙 서버 주소를 입력하세요';
const BACKUP_KEYS = ['orders', 'settings', 'counts', 'tb_orders', 'tb_settings'];
onButton('bkUp', 'bkStatus', '암호화하는 중…', async () => {
  const base = await serverUrl(); if (!base) return NO_SERVER;
  const keys = await AES.deriveBackupKeys($('pass').value);
  const { orders = {}, settings = {}, counts = null, tb_orders: tbOrders = {}, tb_settings: tbSettings = {} } = await getStore(BACKUP_KEYS);
  const n = await AES.uploadBackup(base, keys, { format: 'aliexpress-stats-backup', v: 1, at: new Date().toISOString(),
    orders, settings, counts, taobao: { orders: tbOrders, settings: tbSettings } });
  return `백업 완료 · 알리 ${Object.keys(orders).length}건 + 타오바오 ${Object.keys(tbOrders).length}건, 암호문 ${(n / 1024).toFixed(1)}KB`;
});
/** 이 브라우저의 설정을 우선하고, 주문은 백업과 병합한다 */
onButton('bkDown', 'bkStatus', '받는 중…', async () => {
  const base = await serverUrl(); if (!base) return NO_SERVER;
  const data = await AES.downloadBackup(base, await AES.deriveBackupKeys($('pass').value));
  const { orders = {}, settings, counts, tb_orders: tbOrders = {}, tb_settings: tbSettings } = await getStore(BACKUP_KEYS);
  let n = AES.restoreOrders(orders, data.orders);
  const set = { orders, settings: { ...data.settings, ...settings }, counts: counts || data.counts || null };
  if (data.taobao && data.taobao.orders) {                          // 타오바오 데이터가 들어 있는 백업이면 함께 병합
    n += AES.restoreOrders(tbOrders, data.taobao.orders);
    Object.assign(set, { tb_orders: tbOrders, tb_settings: { ...data.taobao.settings, ...tbSettings } });
  }
  await chrome.storage.local.set(set);
  return `복원 완료 · 주문 ${n}건 병합`;
});

init();

/** 번역 모델 상태 확인 + 필요하면 내려받기 (내려받기는 사용자 클릭 안에서만 허용된다) */
$('trPrep').onclick = async () => {
  const out = $('trStatus');
  if (!window.Translator || !Translator.availability) { out.textContent = '이 크롬에서는 내장 번역을 쓸 수 없습니다 (크롬 138 이상, 데스크톱 필요)'; return; }
  const lines = [];
  for (const [src, name] of TR_PAIRS) {
    const opt = { sourceLanguage: src, targetLanguage: 'ko' }, label = `${name} → 한국어`;
    try {
      let a = await Translator.availability(opt);
      if (a === 'downloadable' || a === 'downloading') {
        out.textContent = `${label} 모델 내려받는 중…`;
        const onProgress = (ev) => { out.textContent = `${label} 모델 내려받는 중… ${Math.round(ev.loaded * 100)}%`; };
        const tr = await Translator.create({ ...opt, monitor(m) { m.addEventListener('downloadprogress', onProgress); } });
        tr.destroy && tr.destroy();
        a = await Translator.availability(opt);
      }
      lines.push(`${label}: ${TR_STATE[a] || a}`);
    } catch (err) { lines.push(`${label}: 실패 (${err && err.name || err})`); }
  }
  out.textContent = lines.join(' · ');
};
$('trClear').onclick = async () => { await chrome.storage.local.remove('trCache'); $('trStatus').textContent = '번역 기록을 지웠습니다. 다시 번역합니다'; };
