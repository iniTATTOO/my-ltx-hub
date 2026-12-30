/**
 * Jasna-LTX API — Cloudflare Pages Functions
 *
 * Wire protocol matches ltxlib.dpdns.org's modern frontend:
 *   POST /api/crypto/session                -> {v,sid,publicKey,salt,expiresAt}
 *   every other /api/* request carries X-LTX-Session / X-LTX-Request and
 *   receives an AES-GCM encrypted envelope
 *   (content-type: application/vnd.ltx.encrypted+json).
 *
 * Data comes from the static catalogue (`data/catalog.json`); comments,
 * submissions and feedback use the LTX_KV binding when available.
 */

import { loadCatalog, queryCatalog, batchItems, catalogSummary, findItem, loadPublicLists } from './catalog.js';

const PROTOCOL = 'ltx-api-response-v1';
const SESSION_TTL_MS = 30 * 60 * 1000;
const SID_KEY = 'ltx.transport.v1:';
// Static P-256 key used to derive per-session AES keys from the compact
// self-contained sid (clientPub[65] + salt[16] + expirySec[4] = 85 bytes ->
// 114 base64url chars, fitting the bin-v2 128-byte header limit).
const SERVER_PRIVATE_JWK = {
  key_ops: ['deriveBits'],
  ext: true,
  kty: 'EC',
  x: 'RriLslbx93bR7sTk6XFzi5Dee_ISc_y4b-eUlLuoa_Y',
  y: 'j2NrQ3DFUUySA7QRqtpEjjYzAa5AdReZUIcmdzHGjDk',
  crv: 'P-256',
  d: 'woPtW9OCuWh3PcRS3juK-wei2zQZPQHm8S_IAYOPw3s',
};
const SERVER_PUBLIC_B64 = 'BEa4i7JW8fd20e7E5Olxc4uQ3nvyEnP8uG_nlJS7qGv2j2NrQ3DFUUySA7QRqtpEjjYzAa5AdReZUIcmdzHGjDk';
const SESSION_MEM = new Map();
const SESSION_CACHE = new Map();
const CATALOG_RESPONSE_MODES = ['page', 'similar', 'downloadedCount'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-LTX-Session,X-LTX-Request,X-LTX-Accept-Format',
  'Access-Control-Max-Age': '86400',
};

function json(data, status = 200, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS,
      ...(extraHeaders || {}),
    },
  });
}

function b64u(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function ub64u(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str) || str.length % 4 === 1) {
    throw new Error('invalid base64url');
  }
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function enc(str) {
  return new TextEncoder().encode(str);
}

async function readJSON(request) {
  try {
    return await request.json();
  } catch (e) {
    return {};
  }
}

function str(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max || 2000);
}

function gateEnabled(env) {
  return !!(env && env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET);
}

function isVerified(request) {
  const cookie = request.headers.get('Cookie') || '';
  return /(?:^|;\s*)ltx_verified=1(?:;|$)/.test(cookie);
}

function gateBlocked(env) {
  return json(
    { error: '请先完成人机验证', reason: 'verify', sitekey: env.TURNSTILE_SITE_KEY || '' },
    403
  );
}

// ---------------------------------------------------------------------------
// Encrypted transport
// ---------------------------------------------------------------------------

async function computeShared(serverPrivateKey, clientPubBytes) {
  const clientKey = await crypto.subtle.importKey(
    'raw',
    clientPubBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  return crypto.subtle.deriveBits({ name: 'ECDH', public: clientKey }, serverPrivateKey, 256);
}

async function hkdfAesKey(sharedBits, saltBytes, sid) {
  const hk = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: saltBytes,
      info: enc(`${PROTOCOL}:${sid}`),
    },
    hk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Minimal P-256 point decompression for compact session ids (33-byte
// compressed client public keys inside the sid).
const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const P256_B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;

function modPow(base, exp, mod) {
  let r = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) r = (r * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return r;
}

function bytesToBigInt(bytes) {
  let x = 0n;
  for (let i = 0; i < bytes.length; i++) x = (x << 8n) | BigInt(bytes[i]);
  return x;
}

function bigIntToBytes32(n) {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 255n);
    n >>= 8n;
  }
  return out;
}

function decompressP256(xBytes, parity) {
  const x = bytesToBigInt(xBytes);
  let rhs = (modPow(x, 3n, P256_P) - 3n * x + P256_B) % P256_P;
  if (rhs < 0n) rhs += P256_P;
  const y = modPow(rhs, (P256_P + 1n) / 4n, P256_P);
  if ((y * y) % P256_P !== rhs) return null;
  const y2 = (y & 1n) === BigInt(parity) ? y : P256_P - y;
  return bigIntToBytes32(y2);
}

async function readSid(sid, env) {
  if (!sid || typeof sid !== 'string' || sid.length > 4096) return null;
  const now = Date.now();
  const cached = SESSION_CACHE.get(sid);
  if (cached && cached.expiresAt > now + 1000) return cached;
  try {
    let raw = null;
    try {
      raw = ub64u(sid);
    } catch (_) {
      raw = null;
    }
    // Compact stateless sid: x(32) + yParity(1) + salt(32) + expirySec(4, BE).
    if (raw && raw.length === 69) {
      const salt = raw.subarray(33, 65);
      const sec = ((raw[65] << 24) | (raw[66] << 16) | (raw[67] << 8) | raw[68]) >>> 0;
      const expiresAt = sec * 1000;
      if (expiresAt <= now + 1000) return null;
      const y = decompressP256(raw.subarray(0, 32), raw[32] & 1);
      if (!y) return null;
      const clientPub = new Uint8Array(65);
      clientPub[0] = 4;
      clientPub.set(raw.subarray(0, 32), 1);
      clientPub.set(y, 33);
      const serverPrivateKey = await crypto.subtle.importKey(
        'jwk',
        SERVER_PRIVATE_JWK,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        ['deriveBits']
      );
      const shared = await computeShared(serverPrivateKey, clientPub);
      const key = await hkdfAesKey(shared, salt, sid);
      const out = { key, expiresAt };
      SESSION_CACHE.set(sid, out);
      if (SESSION_CACHE.size > 512) {
        for (const [k, v] of SESSION_CACHE) if (v.expiresAt <= now) SESSION_CACHE.delete(k);
      }
      return out;
    }
    // Transitional short KV sessions + legacy self-contained sids.
    let obj = null;
    if (env && env.LTX_KV && sid.length <= 64) {
      try {
        const stored = await env.LTX_KV.get(SID_KEY + sid);
        if (stored) obj = JSON.parse(stored);
      } catch (_) {}
    }
    if (!obj) obj = SESSION_MEM.get(sid) || null;
    if (!obj && raw) {
      try {
        obj = JSON.parse(new TextDecoder().decode(raw));
      } catch (_) {
        obj = null;
      }
    }
    if (!obj || typeof obj.a !== 'string' || !obj.b || typeof obj.s !== 'string' || typeof obj.e !== 'number') {
      return null;
    }
    if (obj.e <= now + 1000) return null;
    const clientPub = ub64u(obj.a);
    const salt = ub64u(obj.s);
    if (clientPub.length !== 65 || salt.length !== 32) return null;
    const serverPrivateKey = await crypto.subtle.importKey(
      'jwk',
      obj.b,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    );
    const shared = await computeShared(serverPrivateKey, clientPub);
    const key = await hkdfAesKey(shared, salt, sid);
    const out = { key, expiresAt: obj.e };
    SESSION_CACHE.set(sid, out);
    if (SESSION_CACHE.size > 512) {
      for (const [k, v] of SESSION_CACHE) if (v.expiresAt <= now) SESSION_CACHE.delete(k);
    }
    return out;
  } catch (_) {
    return null;
  }
}

async function handleCryptoSession(request, env) {
  if (gateEnabled(env) && !isVerified(request)) return gateBlocked(env);
  const body = await readJSON(request);
  if (!body || body.v !== 1 || typeof body.publicKey !== 'string') {
    return json({ error: 'invalid session request' }, 400);
  }
  let clientPub;
  try {
    clientPub = ub64u(body.publicKey);
  } catch (_) {
    return json({ error: 'invalid publicKey' }, 400);
  }
  if (clientPub.length !== 65) return json({ error: 'invalid publicKey' }, 400);

  try {
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const expiresAt = Date.now() + SESSION_TTL_MS;
    const payload = new Uint8Array(69);
    payload.set(clientPub.subarray(1, 33), 0);
    payload[32] = clientPub[64] & 1;
    payload.set(salt, 33);
    const sec = Math.floor(expiresAt / 1000) >>> 0;
    payload[65] = (sec >>> 24) & 255;
    payload[66] = (sec >>> 16) & 255;
    payload[67] = (sec >>> 8) & 255;
    payload[68] = sec & 255;
    const sid = b64u(payload);
    return json({
      v: 1,
      sid,
      publicKey: SERVER_PUBLIC_B64,
      salt: b64u(salt),
      expiresAt,
      capabilities: {
        transportFormats: ['bin-v2'],
        catalogResponseModes: CATALOG_RESPONSE_MODES,
      },
    });
  } catch (e) {
    return json({ error: 'session failed: ' + String(e).slice(0, 80) }, 500);
  }
}

async function encryptedResponse(payload, status, ctx) {
  const { key, sid, rid, method, pathWithSearch } = ctx;
  const plain = enc(JSON.stringify(payload));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc(JSON.stringify([PROTOCOL, sid, rid, method.toUpperCase(), pathWithSearch, status, 'identity']));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, plain);
  const envelope = {
    v: 1,
    sid,
    rid,
    encoding: 'identity',
    iv: b64u(iv),
    body: b64u(new Uint8Array(ct)),
  };
  return new Response(JSON.stringify(envelope), {
    status,
    headers: {
      'Content-Type': 'application/vnd.ltx.encrypted+json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS,
    },
  });
}

/**
 * Binary envelope (`X-LTX-Accept-Format: bin-v2`), matching the modern
 * frontend decoder:
 *   [0]=2, [1]=encoding flag (0 identity, 1 gzip), [2..14)=12-byte IV,
 *   [14..16)=sid length BE, [16..18)=rid length BE, sid UTF-8, rid UTF-8,
 *   AES-GCM ciphertext.  AAD is the same JSON tuple as the JSON envelope.
 */
async function encryptedBinResponse(payload, status, ctx) {
  const { key, sid, rid, method, pathWithSearch } = ctx;
  let plain = enc(JSON.stringify(payload));
  let flag = 0;
  let encoding = 'identity';
  if (plain.length >= 1024 && typeof CompressionStream === 'function') {
    try {
      const gz = new Blob([plain]).stream().pipeThrough(new CompressionStream('gzip'));
      plain = new Uint8Array(await new Response(gz).arrayBuffer());
      flag = 1;
      encoding = 'gzip';
    } catch (_) {
      plain = enc(JSON.stringify(payload));
      flag = 0;
      encoding = 'identity';
    }
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc(JSON.stringify([PROTOCOL, sid, rid, method.toUpperCase(), pathWithSearch, status, encoding]));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, plain));
  const sidBytes = enc(sid);
  const ridBytes = enc(rid);
  const p = sidBytes.length;
  const m = ridBytes.length;
  if (p < 1 || p > 128 || m < 16 || m > 128) {
    return encryptedResponse(payload, status, ctx);
  }
  const out = new Uint8Array(18 + p + m + ct.length);
  out[0] = 2;
  out[1] = flag;
  out.set(iv, 2);
  out[14] = (p >> 8) & 255;
  out[15] = p & 255;
  out[16] = (m >> 8) & 255;
  out[17] = m & 255;
  out.set(sidBytes, 18);
  out.set(ridBytes, 18 + p);
  out.set(ct, 18 + p + m);
  return new Response(out, {
    status,
    headers: {
      'Content-Type': 'application/vnd.ltx.encrypted+bin',
      'Cache-Control': 'no-store',
      ...CORS,
    },
  });
}

// ---------------------------------------------------------------------------
// KV helpers (comments / submissions / feedback)
// ---------------------------------------------------------------------------

async function listKeys(KV, prefix) {
  const out = [];
  let cursor = null;
  for (let i = 0; i < 20; i++) {
    const page = await KV.list(cursor ? { prefix, cursor } : { prefix });
    for (const k of page.keys) out.push(k.name);
    if (page.list_complete) break;
    cursor = page.cursor;
  }
  return out;
}

async function listItems(KV, prefix) {
  const keys = await listKeys(KV, prefix);
  const items = [];
  for (const k of keys) {
    const v = await KV.get(k, 'json');
    if (v) items.push(v);
  }
  return items;
}

// ---------------------------------------------------------------------------
// API route handlers. All return { data, status } to be encrypted.
// ---------------------------------------------------------------------------

async function handleItems(method, url, request, env, body) {
  const catalog = await loadCatalog(env, request);
  if (url.pathname === '/api/items' && method === 'GET') {
    const params = Object.fromEntries(url.searchParams.entries());
    return {
      status: 200,
      data: queryCatalog(catalog, { ...params, limit: params.limit || 60 }, { metadataIncluded: true }),
    };
  }
  if (url.pathname === '/api/items/query' && method === 'POST') {
    const p = body && typeof body === 'object' ? body : {};
    const metadataIncluded = p.metadata !== false;
    const data = queryCatalog(catalog, p, { metadataIncluded });
    if (p.responseMode === 'downloadedCount') {
      return { status: 200, data: { snapshot: data.snapshot, downloadedCount: data.total } };
    }
    return { status: 200, data };
  }
  if (url.pathname === '/api/items/batch' && method === 'POST') {
    return { status: 200, data: batchItems(catalog, body) };
  }
  return null;
}

async function handleComments(method, url, request, env, body) {
  const KV = env && env.LTX_KV;
  if (url.pathname === '/api/comments' && method === 'GET') {
    const code = str(url.searchParams.get('code') || url.searchParams.get('movie') || '', 64).toUpperCase();
    const client = str(url.searchParams.get('client'), 128);
    if (!code) return { status: 400, data: { reason: 'missingCode' } };
    if (!KV) return { status: 200, data: { items: [] } };
    const items = await listItems(KV, 'comment:' + code + ':');
    items.sort((a, b) => Number(a.id) - Number(b.id));
    const out = items.map((v) => {
      const liked = Array.isArray(v.liked) ? v.liked : [];
      return {
        ...v,
        likes: liked.length,
        liked: client ? liked.indexOf(client) !== -1 : false,
        mine: client ? v.client === client : false,
      };
    });
    return { status: 200, data: { items: out } };
  }
  if (url.pathname === '/api/comments' && method === 'POST') {
    const b = body || {};
    const code = str(b.code, 64).toUpperCase();
    const text = str(b.body, 1000);
    const client = str(b.client, 128) || 'anon';
    if (!code || !text) return { status: 400, data: { reason: 'empty' } };
    if (!KV) return { status: 200, data: { id: Date.now(), code, body: text, likes: 0, liked: false, mine: true, created_at: new Date().toISOString() } };
    const last = await KV.get('cooldown:' + client);
    if (last) {
      const left = 60000 - (Date.now() - Number(last));
      if (left > 0) return { status: 429, data: { reason: 'cooldown', retryAfter: Math.ceil(left / 1000) } };
    }
    const id = Date.now();
    const item = {
      id,
      code,
      body: text,
      client,
      liked: [],
      likes: 0,
      created_at: new Date().toISOString(),
    };
    await KV.put('comment:' + code + ':' + id, JSON.stringify(item));
    await KV.put('idx:comment:' + id, 'comment:' + code + ':' + id);
    await KV.put('cooldown:' + client, String(Date.now()), { expirationTtl: 120 });
    return { status: 200, data: { ...item, liked: false, mine: true } };
  }
  if (url.pathname === '/api/comments/like' && method === 'POST') {
    const b = body || {};
    const id = str(b.id, 40);
    const client = str(b.client, 128) || 'anon';
    if (!id) return { status: 400, data: { reason: 'missingId' } };
    if (!KV) return { status: 200, data: { id, likes: 0, liked: !!b.like } };
    const fullKey = await KV.get('idx:comment:' + id);
    if (!fullKey) return { status: 404, data: { reason: 'gone' } };
    const item = await KV.get(fullKey, 'json');
    if (!item) return { status: 404, data: { reason: 'gone' } };
    const liked = Array.isArray(item.liked) ? item.liked.slice() : [];
    const i = liked.indexOf(client);
    if (b.like && i === -1) liked.push(client);
    if (!b.like && i !== -1) liked.splice(i, 1);
    item.liked = liked;
    item.likes = liked.length;
    await KV.put(fullKey, JSON.stringify(item));
    return { status: 200, data: { id: item.id, likes: item.likes, liked: liked.indexOf(client) !== -1 } };
  }
  if (url.pathname === '/api/comments/delete' && method === 'POST') {
    const b = body || {};
    const id = str(b.id, 40);
    const client = str(b.client, 128);
    if (!id || !client) return { status: 400, data: { reason: 'missingId' } };
    if (!KV) return { status: 404, data: { reason: 'gone' } };
    const idxKey = 'idx:comment:' + id;
    const fullKey = await KV.get(idxKey);
    if (!fullKey) return { status: 404, data: { reason: 'gone' } };
    const item = await KV.get(fullKey, 'json');
    if (!item) return { status: 404, data: { reason: 'gone' } };
    if (item.client !== client) return { status: 403, data: { reason: 'own' } };
    await KV.delete(fullKey);
    await KV.delete(idxKey);
    return { status: 200, data: { deleted: true, id: item.id } };
  }
  return null;
}

async function handleSubmissions(method, url, request, env, body) {
  const KV = env && env.LTX_KV;
  if (url.pathname === '/api/submissions' && method === 'POST') {
    const b = body || {};
    const links = Array.isArray(b.links) ? b.links : (Array.isArray(b) ? b : []);
    const client = str(b.client, 128) || 'anon';
    if (!links.length) return { status: 400, data: { reason: 'links' } };
    const ids = [];
    for (const raw of links.slice(0, 20)) {
      const link = str(typeof raw === 'string' ? raw : raw && raw.link, 1000);
      const code = str(typeof raw === 'object' && raw ? raw.code : '', 64).toUpperCase();
      if (!link) continue;
      const id = Date.now() + ids.length;
      const item = {
        id,
        code,
        link,
        client,
        status: 'pending',
        created_at: new Date().toISOString(),
      };
      if (KV) await KV.put('submission:' + id, JSON.stringify(item));
      ids.push(id);
    }
    if (!ids.length) return { status: 400, data: { reason: 'links' } };
    return { status: 200, data: { ok: true, ids, count: ids.length } };
  }
  return null;
}

async function handleSuggestions(method, url, request, env, body) {
  const KV = env && env.LTX_KV;
  if (url.pathname === '/api/suggestions' && method === 'POST') {
    const b = body || {};
    const text = str(b.body || b.message || b.content, 2000);
    if (!text) return { status: 400, data: { reason: 'empty' } };
    const id = Date.now();
    const item = {
      id,
      kind: str(b.kind || b.type, 40) || 'suggestion',
      body: text,
      client: str(b.client, 128) || 'anon',
      status: 'new',
      created_at: new Date().toISOString(),
    };
    if (KV) await KV.put('feedback:' + id, JSON.stringify(item));
    return { status: 200, data: { ok: true, id } };
  }
  return null;
}

async function handleFeedback(method, url, request, env, body) {
  const KV = env && env.LTX_KV;
  if (url.pathname === '/api/feedback' && method === 'POST') {
    const b = body || {};
    const id = Date.now();
    const item = {
      id,
      code: str(b.code || b.movie, 64).toUpperCase(),
      kind: str(b.kind || b.type, 40) || 'feedback',
      body: str(b.body || b.message || b.content || b.text, 2000),
      contact: str(b.contact, 200),
      client: str(b.client, 128) || 'anon',
      status: 'new',
      created_at: new Date().toISOString(),
    };
    if (KV) await KV.put('feedback:' + id, JSON.stringify(item));
    return { status: 200, data: { ok: true, id } };
  }
  return null;
}

async function dispatch(method, url, request, env, body) {
  const path = url.pathname;

  const items = await handleItems(method, url, request, env, body);
  if (items) return items;

  const comments = await handleComments(method, url, request, env, body);
  if (comments) return comments;

  const submissions = await handleSubmissions(method, url, request, env, body);
  if (submissions) return submissions;

  const suggestions = await handleSuggestions(method, url, request, env, body);
  if (suggestions) return suggestions;

  const feedback = await handleFeedback(method, url, request, env, body);
  if (feedback) return feedback;

  if (path === '/api/trending/pulse' && method === 'POST') {
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/announcement' && method === 'GET') {
    return { status: 200, data: { announcement: null } };
  }

  if (path === '/api/feedback/link-status' && method === 'GET') {
    return { status: 200, data: { counts: {}, reported: [] } };
  }

  if (path === '/api/feedback/link-cancel' && method === 'POST') {
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/resources/release' && method === 'POST') {
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/resources/claim' && method === 'POST') {
    let catalog = null;
    try {
      catalog = await loadCatalog(env, request);
    } catch (_) {}
    const items = Array.isArray(body && body.items) ? body.items : [];
    const results = [];
    for (const reqItem of items.slice(0, 200)) {
      const code = str(reqItem && reqItem.code, 64).toUpperCase();
      const rid =
        reqItem && reqItem.resourceId != null && reqItem.resourceId !== ''
          ? String(reqItem.resourceId)
          : '';
      if (!code || !catalog) continue;
      const p = findItem(catalog, code);
      if (!p) continue;
      const rawItem = p.item;
      let link = rawItem.link || '';
      let outRid = null;
      if (Array.isArray(rawItem.resources) && rawItem.resources.length) {
        let r = null;
        if (rid) r = rawItem.resources.find((x) => String(x.id) === rid) || null;
        if (!r) r = rawItem.resources[0];
        if (r) {
          link = r.link || link;
          outRid = r.id != null ? r.id : null;
        }
      }
      if (!link) continue;
      const row = { code, link };
      if (outRid !== null) row.resourceId = outRid;
      results.push(row);
    }
    return { status: 200, data: { results, newlyClaimed: [] } };
  }

  if (path === '/api/auth/me' && method === 'GET') {
    return {
      status: 200,
      data: {
        authenticated: false,
        turnstileSitekey: (env && env.TURNSTILE_SITE_KEY) || '',
        contribution: {
          score: 0,
          submissions: 0,
          feedback: 0,
          approvedSubmissions: 0,
          acceptedFeedback: 0,
          checkins: 0,
          checkedInToday: false,
        },
        sessions: [],
        resourceQuota: null,
      },
    };
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    return {
      status: 200,
      data: { ok: true },
      headers: { 'Set-Cookie': 'ltx_u=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' },
    };
  }

  if (path.startsWith('/api/auth/')) {
    if (method === 'GET') return { status: 200, data: { authenticated: false, turnstileSitekey: (env && env.TURNSTILE_SITE_KEY) || '' } };
    return { status: 401, data: { reason: 'auth', error: '账号系统未启用' } };
  }

  if (path.startsWith('/api/me/')) {
    return { status: 401, data: { reason: 'auth' } };
  }

  if (path === '/api/lists' && method === 'GET') {
    const lists = await loadPublicLists(env, request);
    const scope = url.searchParams.get('scope') || 'public';
    const sort = url.searchParams.get('sort') || 'hot';
    const idsRaw = url.searchParams.get('ids') || '';
    const ids = idsRaw ? idsRaw.split(',').map((x) => x.trim()).filter(Boolean) : null;
    let items = lists.slice();
    if (ids) {
      const allowed = new Set(ids);
      items = items.filter((x) => allowed.has(String(x.id)));
    } else if (scope !== 'public') {
      items = [];
    }
    items.sort((a, b) => {
      if (sort === 'new') return Number(b.createdAt || 0) - Number(a.createdAt || 0);
      if (sort === 'items') return Number(b.itemCount || 0) - Number(a.itemCount || 0);
      return Number(b.likes || 0) - Number(a.likes || 0);
    });
    const limitRaw = Number.parseInt(url.searchParams.get('limit') || '20', 10);
    const offsetRaw = Number.parseInt(url.searchParams.get('offset') || '0', 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, limitRaw), 60) : 20;
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, offsetRaw) : 0;
    const pageItems = items.slice(offset, offset + limit);
    return {
      status: 200,
      data: { items: pageItems, total: items.length, hasMore: offset + pageItems.length < items.length },
    };
  }
  if (path.startsWith('/api/lists/') && method === 'GET') {
    const id = path.slice('/api/lists/'.length);
    const lists = await loadPublicLists(env, request);
    const found = lists.find((x) => String(x.id) === id);
    if (!found) return { status: 404, data: { reason: 'notFound' } };
    let catalog = null;
    try {
      catalog = await loadCatalog(env, request);
    } catch (_) {}
    const seen = new Set();
    const items = [];
    for (const cover of Array.isArray(found.covers) ? found.covers : []) {
      const code = String((cover && cover.code) || '').toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      const hit = catalog ? findItem(catalog, code) : null;
      if (hit) items.push(hit.item);
    }
    return { status: 200, data: { ...found, items } };
  }
  if (path.startsWith('/api/lists')) {
    if (method === 'GET') return { status: 404, data: { reason: 'notFound' } };
    return { status: 401, data: { reason: 'auth' } };
  }

  if (path === '/api/status' && method === 'GET') {
    let catalog = null;
    try {
      catalog = await loadCatalog(env, request);
    } catch (_) {}
    const summary = catalog ? catalogSummary(catalog) : null;
    return {
      status: 200,
      data: {
        ok: true,
        status: 'ok',
        data: {
          catalog: summary,
          updated_at: new Date().toISOString(),
          backend: 'pages-functions',
        },
      },
    };
  }

  if (path.startsWith('/api/v2/')) {
    if (path === '/api/v2/app/version') return { status: 200, data: { ok: true, version: 'v4.6.0' } };
    return { status: 200, data: { ok: true, data: {} } };
  }

  return { status: 404, data: { ok: false, reason: 'notFound' } };
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  let path = url.pathname;
  if (path.length > 1) path = path.replace(/\/+$/, '');
  const method = request.method;

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  // Plain (unencrypted) endpoints — same exceptions as the original client.
  if (path === '/api/crypto/session') {
    if (method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return handleCryptoSession(request, env);
  }

  if (path === '/api/verify' && method === 'POST') {
    const b = await readJSON(request);
    if (!gateEnabled(env)) {
      return json({ ok: true }, 200, { 'Set-Cookie': 'ltx_verified=1; Path=/; Max-Age=31536000; Secure; SameSite=Lax' });
    }
    const token = str(b.token, 4096);
    if (!token) return json({ ok: false }, 400);
    try {
      const form = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
      const ip = request.headers.get('CF-Connecting-IP');
      if (ip) form.set('remoteip', ip);
      const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: form,
      });
      const result = await r.json();
      if (!result || !result.success) return json({ ok: false }, 400);
      return json({ ok: true }, 200, { 'Set-Cookie': 'ltx_verified=1; Path=/; Max-Age=31536000; Secure; SameSite=Lax' });
    } catch (_) {
      return json({ ok: false }, 502);
    }
  }

  if (path === '/api/export' && method === 'GET') {
    return json({ ok: true, data: { hint: 'honeypot' } });
  }

  if (path === '/api/metrics/rum' && method === 'POST') {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (path === '/api/evidence' && method === 'GET') {
    const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Response(arr, {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', ...CORS },
    });
  }

  // Gate check for everything else.
  if (gateEnabled(env) && !isVerified(request) && path.startsWith('/api/')) {
    return gateBlocked(env);
  }

  // Encrypted transport for all remaining /api/* endpoints.
  if (method === 'HEAD') return new Response(null, { status: 204, headers: CORS });

  const sid = request.headers.get('X-LTX-Session') || '';
  const rid = request.headers.get('X-LTX-Request') || '';
  const session = await readSid(sid);
  if (!session || !rid) {
    return json({ error: '请重新建立安全会话', reason: 'cryptoSession' }, 428);
  }
  const key = session.key;

  const ctx = {
    key,
    sid,
    rid,
    method,
    pathWithSearch: url.pathname + url.search,
  };

  let body = undefined;
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    body = await readJSON(request);
  }

  try {
    const result = await dispatch(method, url, request, env, body);
    const acceptBin = (request.headers.get('X-LTX-Accept-Format') || '').trim() === 'bin-v2';
    if (acceptBin) return encryptedBinResponse(result.data, result.status || 200, ctx);
    return encryptedResponse(result.data, result.status || 200, ctx);
  } catch (e) {
    const err = { ok: false, reason: 'serverError', error: String(e && e.message ? e.message : e).slice(0, 160) };
    const acceptBin = (request.headers.get('X-LTX-Accept-Format') || '').trim() === 'bin-v2';
    if (acceptBin) return encryptedBinResponse(err, 500, ctx);
    return encryptedResponse(err, 500, ctx);
  }
}
