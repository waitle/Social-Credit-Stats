// 고급 설정: 알림, 번역, 백그라운드 갱신, 업데이트, 중앙 서버, 암호화 백업
// 입력 요소의 data-key="저장소키.경로" 로 일괄 로드/저장한다 (data-def: 기본값, data-num: 숫자로 저장)
'use strict';
const $ = (id) => document.getElementById(id);
const local = chrome.storage.local;
const getSettings = async () => (await local.get('settings')).settings || {};
const serverUrl = (s) => ((s.server && s.server.url) || AES.DEFAULT_SERVER).replace(/\/+$/, '');
const NOTIFY_DEFAULT = { delivered: true, eta: true, refund: true, protect: true, customs: true };
const TR_PAIRS = [['zh', '중국어'], ['en', '영어']];
const TR_STATE = { available: '준비됨', downloadable: '내려받기 필요', downloading: '내려받는 중', unavailable: '지원 안 함' };

async function init() {
  const st = await local.get(['settings', 'trSettings', 'updateInfo']);
  const s = st.settings || {}, u = st.updateInfo;
  $('ver').textContent = `버전 ${chrome.runtime.getManifest().version}`;
  $('bgLast').textContent = s.lastBgRefresh
    ? `마지막 갱신 ${new Date(s.lastBgRefresh.at).toLocaleString('ko-KR')} (${s.lastBgRefresh.result})` : '';
  $('updInfo').textContent = u ? `최신 ${u.latest} · ${u.available ? '업데이트 있음' : '최신 버전 사용 중'}` : '';
  $('srv').dataset.def = $('srv').placeholder = AES.DEFAULT_SERVER;
  for (const el of document.querySelectorAll('[data-key]')) {
    const [store, ...path] = el.dataset.key.split('.');
    const v = path.reduce((x, k) => (x == null ? undefined : x[k]), st[store]) ?? (el.dataset.def === 'true'
      || (el.dataset.def ?? ''));
    if (el.type === 'checkbox') el.checked = !!v; else el.value = String(v);
  }
  $('srv').value = serverUrl(s);
}

document.addEventListener('change', async (e) => {
  const el = e.target, key = el.dataset.key;
  if (!key) return;
  const [store, ...path] = key.split('.');
  let v = el.type === 'checkbox' ? el.checked : el.value.trim();
  if ('num' in el.dataset) v = Number(v) || 0;
  else if (el.type === 'url' && (!v || v === el.dataset.def)) v = undefined;     // 비우거나 기본값이면 기본값을 따른다
  const root = (await local.get(store))[store] || {};
  let x = root;
  for (const k of path.slice(0, -1)) x = x[k] = Object.assign({}, k === 'notify' ? NOTIFY_DEFAULT : {}, x[k]);
  x[path[path.length - 1]] = v;
  await local.set({ [store]: root });   // 자동 갱신 주기는 서비스 워커가 settings 변경을 보고 알람을 다시 잡는다
});

$('bgNow').onclick = async () => {
  $('bgStatus').textContent = '갱신 중…';
  const r = await chrome.runtime.sendMessage({ type: 'refreshNow' });
  $('bgStatus').textContent = r && r.result === 'done' ? '갱신 완료' : `갱신하지 못했습니다 (${r && r.result})`;
  init();
};

$('updNow').onclick = async () => {
  $('updStatus').textContent = '확인 중…';
  $('updStatus').textContent = describeUpdate(await chrome.runtime.sendMessage({ type: 'checkUpdate' }));
  init();
};

/** 업데이트 확인 결과를 사용자가 다음에 할 일로 풀어서 보여준다 */
function describeUpdate(r) {
  const i = r && r.info, self = (r && r.self) || {};
  if (!i) return '새 버전을 확인하지 못했습니다 (GitHub에 연결할 수 없음)';
  if (!i.available) return `최신 버전입니다 (${i.latest})`;
  if (self.reload) return `새 버전 ${i.latest} 파일이 이 폴더에 이미 있어 곧 다시 로드합니다`;
  if (self.unpacked === false) return `새 버전 ${i.latest}이 있습니다. 스토어로 설치한 확장은 크롬이 곧 자동으로 업데이트합니다`;
  return `새 버전 ${i.latest}이 있지만 이 확장이 로드된 폴더의 파일은 아직 ${self.disk || '?'} 입니다 → `
    + '업데이터가 이 폴더를 바꾸지 못했습니다. ① 업데이터를 직접 실행하고 '
    + '② 크롬에 로드한 폴더가 설치 폴더(Windows: %LOCALAPPDATA%\\AliOrderStats\\extension)인지 확인하세요. '
    + '설치 폴더가 아닌 곳(저장소 폴더 등)을 로드했다면 그 폴더는 자동으로 바뀌지 않습니다';
}

$('srvTest').onclick = async () => {
  const base = serverUrl(await getSettings());
  try {
    const t0 = performance.now();
    const r = await fetch(base + '/healthz', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    const ms = Math.round(performance.now() - t0);
    const c = await chrome.runtime.sendMessage({ type: 'fetchServerConfig' });
    $('srvStatus').textContent = `연결됨 (${ms}ms)${c && c.ok ? ' · 원격 설정 수신' : ''}`;
  } catch (err) { $('srvStatus').textContent = `연결 실패 (${err.message})`; }
};

/** 백업 버튼 공통: 서버 주소·키 준비 후 작업, 오류는 상태줄에 */
const backupAction = (busy, fn) => async () => {
  const out = $('bkStatus');
  try {
    out.textContent = busy;
    out.textContent = await fn(serverUrl(await getSettings()), await AES.deriveBackupKeys($('pass').value));
  } catch (err) { out.textContent = err.message; }
};

$('bkUp').onclick = backupAction('암호화하는 중…', async (base, keys) => {
  const { orders = {}, settings = {}, counts = null, tb_orders: tbOrders = {},
    tb_settings: tbSettings = {} } = await local.get(['orders', 'settings', 'counts', 'tb_orders', 'tb_settings']);
  const n = await AES.uploadBackup(base, keys, { format: 'aliexpress-stats-backup', v: 1, at: new Date().toISOString(),
    orders, settings, counts, taobao: { orders: tbOrders, settings: tbSettings } });
  return `백업 완료 · 알리 ${Object.keys(orders).length}건 + 타오바오 ${Object.keys(tbOrders).length}건, `
    + `암호문 ${(n / 1024).toFixed(1)}KB`;
});

$('bkDown').onclick = backupAction('받는 중…', async (base, keys) => {
  const data = await AES.downloadBackup(base, keys);
  const cur = await local.get(['orders', 'settings', 'counts', 'tb_orders', 'tb_settings']);
  let n = 0;
  const merge = (dst, src) => {
    for (const o of Object.values(src || {})) if (o && o.id) {
      dst[o.id] = dst[o.id] ? AES.mergeOrder(o, dst[o.id]) : o;
      n++;
    }
    return dst;
  };
  // 이 브라우저의 설정을 우선
  const set = { orders: merge(cur.orders || {}, data.orders), settings: Object.assign({}, data.settings, cur.settings),
    counts: cur.counts || data.counts || null };
  if (data.taobao && data.taobao.orders)
    Object.assign(set, { tb_orders: merge(cur.tb_orders || {}, data.taobao.orders),
      tb_settings: Object.assign({}, data.taobao.settings, cur.tb_settings) });
  await local.set(set);
  return `복원 완료 · 주문 ${n}건 병합`;
});

/** 번역 모델 상태 확인 + 필요하면 내려받기 (내려받기는 사용자 클릭 안에서만 허용된다) */
$('trPrep').onclick = async () => {
  const out = $('trStatus');
  if (!window.Translator || !Translator.availability) {
    out.textContent = '이 크롬에서는 내장 번역을 쓸 수 없습니다 (크롬 138 이상, 데스크톱 필요)';
    return;
  }
  const lines = [];
  for (const [src, name] of TR_PAIRS) {
    const opt = { sourceLanguage: src, targetLanguage: 'ko' }, msg = `${name} → 한국어 모델 내려받는 중…`;
    try {
      let a = await Translator.availability(opt);
      if (a === 'downloadable' || a === 'downloading') {
        out.textContent = msg;
        const tr = await Translator.create({ ...opt, monitor(m) {
          m.addEventListener('downloadprogress', (ev) => {
            out.textContent = `${msg} ${Math.round(ev.loaded * 100)}%`;
          });
        } });
        if (tr.destroy) tr.destroy();
        a = await Translator.availability(opt);
      }
      lines.push(`${name} → 한국어: ${TR_STATE[a] || a}`);
    } catch (err) { lines.push(`${name} → 한국어: 실패 (${(err && err.name) || err})`); }
  }
  out.textContent = lines.join(' · ');
};
$('trClear').onclick = async () => {
  await local.remove('trCache');
  $('trStatus').textContent = '번역 기록을 지웠습니다. 다시 번역합니다';
};

init();
