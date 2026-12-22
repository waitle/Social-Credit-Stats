// 페이지(MAIN world)에서 실행: 주문 관련 fetch / XHR / JSONP 응답과 mtop 요청을 복사해 content script 로 전달한다.
(() => {
  if (window.__aesHooked) return;
  window.__aesHooked = true;
  const URL_RE = /order|trade|logistic|tracking|mtop|acs\./i, MAX = 6 * 1024 * 1024;
  const send = (m) => window.postMessage(m, '*'), onMsg = (type, fn) => window.addEventListener('message', (e) => {
    if (e.source === window && e.data && e.data.source === type) fn(e.data);
  });
  const safeClone = (o) => { try { return JSON.parse(JSON.stringify(o)); } catch (_) { return null; } };
  const buf = [], reqLog = [];   // content script 는 document_idle 에 시작하므로 그 전에 도착한 응답·요청도 다시 보낼 수 있게 보관
  function post(url, text, via, body) {
    try {
      if (typeof text !== 'string') return;
      const net = { source: 'aes-net', url: String(url).slice(0, 300), len: text.length, via,
        body: typeof body === 'string' ? body.slice(0, 4000) : undefined },
          hook = { source: 'aes-hook', url: String(url), text };
      send(net);
      if (text.length < 20 || text.length > MAX) return;
      if (!/recommend|cart\.count|cookie\.render/i.test(url)) {
        buf.push(net, hook);
        if (buf.length > 24) buf.splice(0, 2);
      }
      send(hook);
    } catch (_) {}
  }
  onMsg('aes-replay', () => [...buf, ...reqLog].forEach(send));
  // 원본 함수를 감싸 호출 전에 before(인자) 를 실행한다 (예외는 삼킴)
  const wrap = (f, before) => {
    const w = function () { try { before.apply(this, arguments); } catch (_) {} return f.apply(this, arguments); };
    w.__aes = true;
    return w;
  };

  // 알리 페이지의 mtop 클라이언트(window.lib.mtop.request)를 감싼다. 서명·토큰·보안(isSec)을 페이지가 처리하므로 data 만 바꿔 다시 부르면 된다
  let origRequest = null;
  const mtop = () => window.lib && window.lib.mtop;
  function hookLib() {
    try {
      const m = mtop();
      if (!m || typeof m.request !== 'function') return false;
      if (!m.request.__aes) m.request = wrap(origRequest = m.request, (opts) => {
        const c = safeClone(opts), rec = c && c.api && { source: 'aes-req', api: c.api, opts: c, at: Date.now() };
        if (rec) { reqLog.push(rec); if (reqLog.length > 80) reqLog.shift(); send(rec); }
      });
      return true;
    } catch (_) { return false; }
  }
  const keysOf = (o) => (o ? Object.keys(o).slice(0, 40) : []);
  const libInfo = (m = mtop()) => ({
    hasLib: !!window.lib, libKeys: keysOf(window.lib), hasMtop: !!m, mtopKeys: keysOf(m),
    requestType: m ? typeof m.request : null, hooked: !!(m && m.request && m.request.__aes),
    mtopLikeGlobals: Object.keys(window).filter((k) => /mtop/i.test(k)).slice(0, 20)
  });
  const sendInfo = () => send({ source: 'aes-libinfo', info: libInfo() });
  onMsg('aes-libinfo-req', () => { hookLib(); sendInfo(); });
  hookLib();
  const libTimer = setInterval(hookLib, 30);
  setTimeout(() => clearInterval(libTimer), 60000);
  let infoCount = 0;
  // 디버그 파일에 남길 상태
  const infoTimer = setInterval(() => { sendInfo(); if (++infoCount > 40) clearInterval(infoTimer); }, 1000);

  // content script 의 요청 대행: 페이지의 lib.mtop.request 를 (기록 없이) 그대로 호출
  onMsg('aes-mtop', (d) => {
    if (!d.opts) return;
    const reply = (ok, json) => send({ source: 'aes-mtop-res', id: d.id, ok, json: safeClone(json) });
    try {
      hookLib();
      const fn = origRequest || (mtop() && mtop().request);
      if (typeof fn !== 'function') return reply(false, { error: 'lib.mtop.request 없음' });
      let done = false;
      const fin = (ok, json) => { if (!done) { done = true; reply(ok, json); } };
      const ret = fn.call(mtop(), d.opts, (res) => fin(true, res), (err) => fin(false, err));
      // 알리는 Promise, 타오바오는 콜백 방식. 타오바오의 Promise 는 undefined 로 먼저 끝나므로 값이 있을 때만 쓴다
      if (ret && typeof ret.then === 'function') ret.then((res) => {
        if (res !== undefined) fin(true, res);
      }, (err) => { if (err !== undefined) fin(false, err); });
    } catch (err) { reply(false, { error: String(err) }); }
  });

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input) {
      const p = origFetch.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (URL_RE.test(url)) p.then((res) => res.clone().text().then((t) => post(url, t, 'fetch'))).catch(() => {});
      } catch (_) {}
      return p;
    };
  }

  const XP = XMLHttpRequest.prototype;
  XP.open = wrap(XP.open, function (method, url) { this.__aesUrl = String(url); this.__aesMethod = String(method); });
  XP.send = wrap(XP.send, function (body) {
    this.__aesBody = typeof body === 'string' ? body : '';
    if (!this.__aesUrl || !URL_RE.test(this.__aesUrl)) return;
    this.addEventListener('load', () => {
      try {
        if (this.responseType === '' || this.responseType === 'text')
          post(this.__aesUrl, this.responseText, 'xhr', this.__aesMethod + ' ' + this.__aesBody);
        else if (this.responseType === 'json' && this.response)
          post(this.__aesUrl, JSON.stringify(this.response), 'xhr');
      } catch (_) {}
    });
  });

  // JSONP(mtop) 콜백: window.mtopjsonpN / jsonp* 함수가 정의되면 감싼다. 응답이 아주 빠른 경우를 위해 mtopjsonp1~400 은 미리 선점해 대입 순간 감싼다
  const wrapJsonp = (k, f) =>
    (typeof f === 'function' && !f.__aes ? wrap(f, (data) => post('jsonp:' + k, JSON.stringify(data), 'jsonp')) : f);
  setInterval(() => {
    for (const k of Object.keys(window)) {
      if (!/^(mtopjsonp|jsonp)/i.test(k)) continue;
      const w = wrapJsonp(k, window[k]);
      if (w !== window[k]) try { window[k] = w; } catch (_) {}
    }
  }, 150);
  for (let i = 1; i <= 400; i++) {
    const k = 'mtopjsonp' + i;
    let val;
    try {
      Object.defineProperty(window, k, { configurable: true, enumerable: true, get: () => val, set: (f) => {
        val = wrapJsonp(k, f);
      } });
    } catch (_) {}
  }

  // 페이지 전역 변수(SSR 초기 데이터)에 주문 정보가 있는지 탐색 (빈 iframe 의 전역과 비교해 페이지 고유 변수만)
  function scanGlobals() {
    try {
      const ifr = document.createElement('iframe');
      ifr.style.display = 'none';
      (document.body || document.documentElement).appendChild(ifr);
      const base = new Set(Object.getOwnPropertyNames(ifr.contentWindow));
      ifr.remove();
      for (const k of Object.keys(window)) {
        if (base.has(k) || /^(aes|__aes|webpack|chrome|__)/i.test(k)) continue;
        try {
          const v = window[k], s = v && typeof v === 'object' ? JSON.stringify(v) : null;
          if (s && s.length > 200 && s.length < MAX && /orderId|order_id|orderLines|tradeOrder/i.test(s))
            post('global:' + k, s, 'global');
        } catch (_) {}
      }
    } catch (_) {}
  }
  setTimeout(scanGlobals, 3000);
  setTimeout(scanGlobals, 9000);
})();
