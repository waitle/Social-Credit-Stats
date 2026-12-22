// 상품명 번역 (크롬 내장 Translator API, 기기 안에서 실행 — 상품명이 외부로 나가지 않는다)
// 설정 trSettings = { enabled, mode: 'replace' | 'below' } / 캐시 trCache = { 원문: 번역 } (공용, 최대 TR_MAX 건). 모델 내려받기는 사용자 클릭이
// 필요해 설정 페이지에서 하고, 여기서는 받은 모델만 쓴다.
'use strict';
const TR_MAX = 4000, TR_TARGET = 'ko', TR_DEFAULT = { enabled: false, mode: 'replace' };
const TR = { cfg: { ...TR_DEFAULT }, cache: {}, status: 'off', busy: false, tried: new Set() };
// 한글이 있으면 번역 안 함
const trLang = (text, s = String(text || '')) =>
  (!s.trim() || /[가-힣]/.test(s) ? null : /[㐀-鿿]/.test(s) ? 'zh' : /[A-Za-z]{3}/.test(s) ? 'en' : null);
const trPair = (src) => ({ sourceLanguage: src, targetLanguage: TR_TARGET }), trTranslators = {};
const trAvailability = async (src) => {
  try {
    return globalThis.Translator && Translator.availability ? await Translator.availability(trPair(src))
      : 'unsupported';
  } catch (_) { return 'unsupported'; }
};
async function trGet(src) {   // 받은 모델만 쓴다 ('downloadable' 은 설정 페이지에서)
  if (!trTranslators[src] && (await trAvailability(src)) === 'available') try {
    trTranslators[src] = await Translator.create(trPair(src));
  } catch (_) {}
  return trTranslators[src] || null;
}
async function trInit() {
  try {
    const r = await chrome.storage.local.get(['trSettings', 'trCache']);
    TR.cfg = { ...TR_DEFAULT, ...(r.trSettings || {}) };
    TR.cache = r.trCache || {};
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch.trSettings) { TR.cfg = { ...TR_DEFAULT, ...(ch.trSettings.newValue || {}) }; TR.tried.clear(); }
      if (ch.trCache && !TR.busy) { TR.cache = ch.trCache.newValue || {}; if (!ch.trCache.newValue) TR.tried.clear(); }
      if (ch.trSettings || (ch.trCache && !TR.busy)) { scheduleRender(); trKick(); }
    });
  } catch (_) {}
  trKick();
}
function tiDiv(title) {
  const tr = TR.cfg.enabled ? TR.cache[title] : null;
  if (!tr || tr === title) return `<div class="ti">${esc(title)}</div>`;
  return TR.cfg.mode === 'replace' ? `<div class="ti" title="${esc(title)}">${esc(tr)}</div>`
    : `<div class="ti">${esc(title)}</div><div class="trn">${esc(tr)}</div>`;
}
const trNote = () =>
  (!TR.cfg.enabled ? ''
    : TR.status === 'unsupported' ? '<div class="note">상품명 번역: 이 크롬에서는 내장 번역을 쓸 수 없습니다 (크롬 138 이상 필요)</div>'
  : TR.status === 'need-model' ? '<div class="note">상품명 번역: 번역 모델이 없습니다. 확장 설정 페이지의 "번역" 항목에서 모델을 준비해 주세요</div>' : '');
function trSave() {
  const keys = Object.keys(TR.cache);
  for (const k of keys.slice(0, Math.max(0, keys.length - TR_MAX))) delete TR.cache[k];
  try { chrome.storage.local.set({ trCache: TR.cache }); } catch (_) {}
}
/** 아직 번역하지 않은 상품명을 하나씩 번역해 캐시에 넣는다 (여러 번 불려도 한 번에 하나만 돈다) */
async function trKick() {
  if (!TR.cfg.enabled) { TR.status = 'off'; return; }
  if (TR.busy) return;
  TR.busy = true;
  try {
    const titles = new Set();
    for (const o of Object.values(state.orders || {}))
      for (const it of o.items || []) if (it && it.title) titles.add(it.title);
    const todo = [...titles].filter((t) => !(t in TR.cache) && !TR.tried.has(t) && trLang(t));
    if (!todo.length) { if (TR.status === 'off') TR.status = 'ok'; return; }
    let done = 0;
    for (const t of todo) {
      if (!TR.cfg.enabled) break;
      const src = trLang(t), tr = await trGet(src);
      if (!tr) {
        const av = await trAvailability(src);
        TR.status = av === 'unsupported' || av === 'unavailable' ? 'unsupported' : 'need-model';
        scheduleRender();
        return;
      }
      TR.status = 'ok';
      TR.tried.add(t);
      try { const r = await tr.translate(t); if (r) TR.cache[t] = String(r); } catch (_) {}
      if (++done % 8 === 0) { trSave(); scheduleRender(); }
    }
    if (done) { trSave(); scheduleRender(); }
  } finally { TR.busy = false; }
}
