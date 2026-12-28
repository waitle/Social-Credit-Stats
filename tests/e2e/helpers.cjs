// E2E 공용 도우미: 인증서·Chromium 실행, 패널(shadow DOM) 조작, 단계별 결과 집계
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const EXT = path.join(ROOT, 'aliexpress-stats');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aes-e2e-'));

const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  let error = null;
  try { await fn(); } catch (e) { error = e; }
  results.push(!error);
  console.log(`${error ? 'FAIL' : 'PASS'}  ${name} (${Date.now() - t0}ms)`);
  if (error) console.log('      ' + String(error.stack || error).split('\n').slice(0, 12).join('\n      '));
}

/** 본문을 실행하고 결과를 집계해 끝낸다. 하나라도 실패하면 종료 코드 1 */
function runE2E(main) {
  main().then(() => {
    const passed = results.filter(Boolean).length;
    console.log(`\n${passed}/${results.length} 통과`);
    fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
    process.exit(passed === results.length ? 0 : 1);
  }).catch((e) => { console.error(e); process.exit(1); });
}

function certs(...hosts) {
  const [key, cert] = ['key.pem', 'cert.pem'].map((f) => path.join(TMP, f));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2',
    '-subj', '/CN=' + hosts[0], '-addext', 'subjectAltName=' + hosts.map((h) => 'DNS:' + h).join(',')], { stdio: 'ignore' });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

const launcher = (domain, port) => (profile, extDir = EXT) => chromium.launchPersistentContext(path.join(TMP, profile), {
  headless: false, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 },
  args: ['--no-sandbox', '--headless=new', '--ignore-certificate-errors', '--no-proxy-server',
    `--host-resolver-rules=MAP *.${domain} 127.0.0.1:${port}`, `--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`]
});
const swOf = async (ctx) => ctx.serviceWorkers()[0] || ctx.waitForEvent('serviceworker');
const storage = async (ctx, keys) => (await swOf(ctx)).evaluate((k) => chrome.storage.local.get(k), keys);
const patchSettings = async (ctx, patch) => (await swOf(ctx)).evaluate(async (p) => {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, ...p } });
}, patch);
async function openExtPage(ctx, file) {
  const page = await ctx.newPage();
  await page.goto(`chrome-extension://${new URL((await swOf(ctx)).url()).host}/${file}`);
  return page;
}

/** 패널 안에서 fn(shadowRoot, arg) 실행 */
const inPanel = async (page, fn, arg) =>
  (await page.evaluateHandle(() => document.getElementById('aes-host').shadowRoot)).evaluate(fn, arg);
const panelText = (page) => inPanel(page, (r) => r.querySelector('.panel').innerText);
const shadowClick = (page, sel) => inPanel(page, (r, s) => { const e = r.querySelector(s); if (e) e.click(); return !!e; }, sel);
/** 입력 요소의 값(체크박스는 checked)을 바꾸고 input 이벤트를 보낸다 */
const setInput = (page, sel, value) => inPanel(page, (r, [s, v]) => {
  const el = r.querySelector(s);
  el[typeof v === 'boolean' ? 'checked' : 'value'] = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, [sel, value]);
const isSpinning = (page) => inPanel(page, (r) => !!r.querySelector('.tools .spin')).catch(() => false);

/** test()가 참이 될 때까지 기다린다 (시간이 지나면 false) */
async function until(page, test, ms) {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) {
    if (await test()) return true;
    await page.waitForTimeout(100);
  }
  return false;
}
async function waitText(page, test, ms, message) {
  let t = '';
  if (await until(page, async () => { t = await panelText(page).catch(() => t); return test(t); }, ms)) return t;
  throw new Error(`${message}\n${t.slice(0, 500)}\n…\n${t.slice(-500)}`);
}
const waitPanel = (page, re, ms = 20000) => waitText(page, (t) => re.test(t), ms, `패널에 ${re} 가 나타나지 않음`);
const waitIdle = (page, isIdle) => waitText(page, isIdle, 25000, '로딩이 끝나지 않음');

module.exports = {
  ROOT, EXT, TMP, step, runE2E, certs, launcher, swOf, storage, patchSettings, openExtPage,
  inPanel, panelText, shadowClick, setInput, isSpinning, until, waitPanel, waitIdle
};
