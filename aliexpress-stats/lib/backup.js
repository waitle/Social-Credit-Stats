// 종단간 암호화 백업: 비밀번호 → PBKDF2(SHA-256, 310,000회) 512비트. 앞 256비트는 AES-GCM 키(브라우저 밖으로 안 나감),
// 뒤 256비트는 서버 ID·쓰기 토큰의 재료(서버는 해시만 앎). 서버에는 "AESB1" + IV(12바이트) + 암호문(gzip JSON)만 저장된다.
(function (g) {
  'use strict';
  const AES = g.AES || (g.AES = {});
  const enc = new TextEncoder(), dec = new TextDecoder(), subtle = g.crypto.subtle;
  const MAGIC = enc.encode('AESB1'), SALT = enc.encode('aliexpress-stats/backup/v1'), ITER = 310000;
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const concat = (...parts) => {
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  const tag = async (label, material) => hex(await subtle.digest('SHA-256', concat(enc.encode(label), material)));
  const streamBytes = async (bytes, stream) =>
    new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

  async function deriveBackupKeys(passphrase, iterations) {   // 비밀번호 → { key, id, token }
    if (!passphrase || passphrase.length < 8) throw new Error('비밀번호는 8자 이상이어야 합니다');
    const base = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: SALT,
      iterations: iterations || ITER }, base, 512));
    return { key: await subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']),
      id: await tag('id:', bits.slice(32)), token: await tag('write:', bits.slice(32)) };
  }
  async function sealBackup(obj, key) {
    const iv = g.crypto.getRandomValues(new Uint8Array(12));
    return concat(MAGIC, iv,
      new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key,
        await streamBytes(enc.encode(JSON.stringify(obj)), new CompressionStream('gzip')))));
  }
  async function openBackup(bytes, key) {
    const b = new Uint8Array(bytes);
    if (b.length < 18 || dec.decode(b.slice(0, 5)) !== 'AESB1') throw new Error('백업 형식이 아닙니다');
    let plain;
    try {
      plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: b.slice(5, 17) }, key, b.slice(17)));
    } catch (_) { throw new Error('비밀번호가 다르거나 백업이 손상됐습니다'); }
    return JSON.parse(dec.decode(await streamBytes(plain, new DecompressionStream('gzip'))));
  }
  async function uploadBackup(base, keys, obj) {
    const body = await sealBackup(obj, keys.key);
    const r = await fetch(`${base}/v1/backup/${keys.id}`, { method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Write-Token': keys.token }, body });
    if (!r.ok) throw new Error(`업로드 실패 (${r.status})`);
    return body.length;
  }
  async function downloadBackup(base, keys) {
    const r = await fetch(`${base}/v1/backup/${keys.id}`, { cache: 'no-store' });
    if (r.status === 404) throw new Error('서버에 이 비밀번호의 백업이 없습니다');
    if (!r.ok) throw new Error(`다운로드 실패 (${r.status})`);
    return openBackup(new Uint8Array(await r.arrayBuffer()), keys.key);
  }

  Object.assign(AES, { deriveBackupKeys, sealBackup, openBackup, uploadBackup, downloadBackup });
  if (typeof module !== 'undefined' && module.exports) module.exports = AES;
})(typeof globalThis !== 'undefined' ? globalThis : this);
