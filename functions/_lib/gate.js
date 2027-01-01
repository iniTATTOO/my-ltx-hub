/**
 * 整站访问密码（password gate）。
 *
 * 在 Cloudflare Pages 的环境变量里配置 SITE_PASSWORD 后生效；未配置时整站不做
 * 任何拦截，保持本地预览 / 未开保护的部署与原来完全一致。
 *
 * 通过后写一个 HttpOnly 的签名 cookie（默认 30 天，HMAC-SHA256 由 SITE_PASSWORD
 * 派生密钥），之后 HTML、静态资源、/data/*、/api/* 全部靠这个 cookie 放行。
 */

const FORM_PATH = '/gate';
const COOKIE_NAME = 'ltx_gate';
const COOKIE_TTL_SEC = 30 * 24 * 3600;
const COOKIE_MAX_AGE = COOKIE_TTL_SEC;
const TOKEN_PREFIX = 'gate1:';
const ATTEMPT_LIMIT = 20;
const ATTEMPT_TTL_SEC = 3600;
const ENC = new TextEncoder();

function secretOf(env) {
  const s = env && typeof env.SITE_PASSWORD === 'string' ? env.SITE_PASSWORD.trim() : '';
  return s;
}

export function gateEnabled(env) {
  return !!secretOf(env);
}

function b64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey(
    'raw',
    ENC.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, ENC.encode(msg));
  return b64url(new Uint8Array(sig));
}

// 长度无关的定长比较（都先做 HMAC，避免密码长度泄漏）。
function sameString(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function cookieValue(request, name) {
  const raw = (request && request.headers.get('Cookie')) || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

async function tokenValid(request, secret) {
  const val = cookieValue(request, COOKIE_NAME);
  const dot = val.lastIndexOf('.');
  if (dot <= 0) return false;
  const exp = val.slice(0, dot);
  const sig = val.slice(dot + 1);
  if (!/^\d{1,12}$/.test(exp) || Number(exp) * 1000 < Date.now()) return false;
  return sameString(sig, await hmac(secret, TOKEN_PREFIX + exp));
}

function clientIp(request) {
  const h = request && request.headers;
  if (!h) return 'local';
  const cf = h.get('CF-Connecting-IP');
  if (cf) return cf.trim();
  const xff = h.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim();
  return 'local';
}

async function failureCount(env, ip) {
  const KV = env && env.LTX_KV;
  if (!KV) return 0;
  try {
    return Number(await KV.get('gatefail:' + ip)) || 0;
  } catch (_) {
    return 0;
  }
}

async function noteFailure(env, ip, n) {
  const KV = env && env.LTX_KV;
  if (!KV) return;
  try {
    await KV.put('gatefail:' + ip, String(n), { expirationTtl: ATTEMPT_TTL_SEC });
  } catch (_) {}
}

async function noteSuccess(env, ip) {
  const KV = env && env.LTX_KV;
  if (!KV) return;
  try {
    await KV.delete('gatefail:' + ip);
  } catch (_) {}
}

function safeNext(raw) {
  const s = String(raw || '').replace(/[\r\n]/g, '');
  // 只允许站内相对路径：拒绝协议相对（//）与反斜杠变形（/\host 会被浏览器
  // 规范化成 //host，形成开放重定向）。
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\\') || s.startsWith(FORM_PATH)) return '/';
  return s.slice(0, 2000);
}

function html(body, status = 200, headOnly = false) {
  return new Response(headOnly ? null : body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

function gatePage(next, message) {
  const err = message
    ? `<p class="err">${message}</p>`
    : '<p class="hint">本站为私有目录站，请输入访问密码。</p>';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#0c0c0e">
<title>需要访问密码 · LTX 资源库</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;height:100%}
body{background:#0c0c0e;color:#e8e8ec;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;display:flex;align-items:center;justify-content:center;padding:24px}
.card{width:100%;max-width:360px;background:#141418;border:1px solid #23232a;border-radius:16px;padding:28px 24px;box-shadow:0 24px 60px rgba(0,0,0,.5)}
h1{margin:0 0 6px;font-size:18px;letter-spacing:.2px}
.brand{color:#e83e8c}
.hint{margin:0 0 18px;color:#8b8b96;font-size:13px}
.err{margin:0 0 18px;padding:9px 12px;border-radius:9px;background:rgba(232,62,140,.12);color:#ff86b4;font-size:13px}
label{display:block;font-size:12px;color:#8b8b96;margin:0 0 6px}
input[type=password]{width:100%;padding:11px 13px;border-radius:10px;border:1px solid #2c2c35;background:#0f0f13;color:#e8e8ec;font-size:15px;outline:none}
input[type=password]:focus{border-color:#e83e8c}
button{margin-top:16px;width:100%;padding:11px 13px;border:0;border-radius:10px;background:#e83e8c;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
button:active{transform:translateY(1px)}
.foot{margin-top:14px;font-size:11px;color:#5d5d68;text-align:center}
</style>
</head>
<body>
<form class="card" method="post" action="${FORM_PATH}">
  <h1><span class="brand">LTX</span> 资源库</h1>
  ${err}
  <label for="pw">访问密码</label>
  <input id="pw" name="password" type="password" autocomplete="current-password" autofocus required>
  <input type="hidden" name="next" value="${next.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">
  <button type="submit">进入</button>
  <div class="foot">私有站点 · 请勿分享链接</div>
</form>
</body>
</html>`;
}

async function issueCookie(secret) {
  const exp = String(Math.floor(Date.now() / 1000) + COOKIE_TTL_SEC);
  const sig = await hmac(secret, TOKEN_PREFIX + exp);
  return `${COOKIE_NAME}=${exp}.${sig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`;
}

async function handleForm(request, env, url, secret) {
  const next = safeNext(url.searchParams.get('next'));
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (await tokenValid(request, secret)) {
      return new Response(null, { status: 302, headers: { Location: next, 'Cache-Control': 'no-store' } });
    }
    return html(gatePage(next, ''), 200, request.method === 'HEAD');
  }
  if (request.method !== 'POST') {
    return new Response('method not allowed', { status: 405, headers: { 'Cache-Control': 'no-store' } });
  }

  const ip = clientIp(request);
  if ((await failureCount(env, ip)) >= ATTEMPT_LIMIT) {
    return html(gatePage(next, '尝试次数过多，请一小时后再试。'), 429);
  }

  let given = '';
  let dest = next;
  try {
    const form = await request.formData();
    given = String(form.get('password') || '');
    dest = safeNext(form.get('next') || next);
  } catch (_) {}

  const ok = given
    ? sameString(await hmac(secret, 'pw:' + given), await hmac(secret, 'pw:' + secret))
    : false;
  if (!ok) {
    const n = (await failureCount(env, ip)) + 1;
    await noteFailure(env, ip, n);
    return html(gatePage(dest, '密码不正确。'), 401);
  }

  await noteSuccess(env, ip);
  return new Response(null, {
    status: 303,
    headers: {
      Location: dest,
      'Set-Cookie': await issueCookie(secret),
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * 私有部署下的响应后处理：禁止边缘/浏览器缓存，并保留原有的多个 Set-Cookie。
 */
export function privateResponse(res) {
  if (!res) return res;
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Vary', 'Cookie');
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  if (cookies.length) {
    headers.delete('Set-Cookie');
    for (const c of cookies) headers.append('Set-Cookie', c);
  }
  const bodyless = res.status === 101 || res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(bodyless ? null : res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

/**
 * 返回 null 表示放行，返回 Response 表示已经拦下（登录页 / 401 / 跳转）。
 */
export async function gate(request, env) {
  const secret = secretOf(env);
  if (!secret) return null;

  const url = new URL(request.url);
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;

  if (path === FORM_PATH) return handleForm(request, env, url, secret);
  if (await tokenValid(request, secret)) return null;

  if (path.startsWith('/api/')) {
    return new Response(
      JSON.stringify({ error: '本站需要访问密码', reason: 'gate' }),
      {
        status: 401,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      }
    );
  }

  const next = safeNext(path === '/' ? '/' : path + url.search);
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${FORM_PATH}?next=${encodeURIComponent(next)}`,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
