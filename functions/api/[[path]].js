/**
 * API router:
 *   - Requests from the original frontend carry X-LTX-Session / X-LTX-Request
 *     and are handled by the original-style encrypted protocol (orig_api.js).
 *   - Plain requests from our /v2 fallback keep using the legacy custom API
 *     (auth, comments, submissions, status, ...).
 */
import { onRequest as origOnRequest } from '../_lib/orig_api.js';
import { onRequest as legacyOnRequest } from '../_lib/legacy_api.js';
import { gate, gateEnabled, privateResponse } from '../_lib/gate.js';

const ORIG_PLAIN = new Set([
  '/api/crypto/session',
  '/api/verify',
  '/api/export',
  '/api/metrics/rum',
  '/api/evidence',
  '/api/health',
  '/api/version',
]);

export async function onRequest(context) {
  const { request, env } = context;

  // 访问密码：未配置 SITE_PASSWORD 时 gate() 返回 null，行为不变。
  const blocked = await gate(request, env);
  if (blocked) return blocked;

  const res = await route(context);
  // 私有部署下 API 响应不允许被边缘缓存。
  return gateEnabled(env) ? privateResponse(res) : res;
}

async function route(context) {
  const { request } = context;
  const url = new URL(request.url);
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
  const hasSession = !!request.headers.get('X-LTX-Session');
  const forceOrig = ORIG_PLAIN.has(path) || path === '/api/status' || path.startsWith('/api/v2/');
  if (hasSession || forceOrig) return origOnRequest(context);
  return legacyOnRequest(context);
}
