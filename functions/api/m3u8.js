/**
 * GET /api/m3u8?code=ATKD-454
 *
 * m3u8 是本站自采的流媒体直链，不在 ltx 原站库里，因此：
 *   - 走不通 /api/legacy/resources/claim（原站没有这些 linkId）
 *   - 也不能写进 data/chunks/*.json（那是公开静态文件，等于把源站直链公开）
 *
 * 所以由这个端点在服务端按需下发：catalog.json 本身被 functions/[[path]].js
 * 的 PUBLIC_DATA_FILES 挡在公开之外，只能通过 env.ASSETS 在 Functions 内部读取。
 *
 * 响应：
 *   200 { code, title, link, linkType: 'm3u8', size }
 *   400 缺少 code
 *   401 站点启用了访问密码但未通过校验
 *   404 条目不存在 / 该条目没有 m3u8 资源
 *   503 catalog 读取失败
 */
import { loadCatalog, findItem } from '../_lib/catalog.js';
import { gate } from '../_lib/gate.js';

// 只让浏览器缓存，不放边缘共享：同一个番号重复点击不必再解析一次 20MB catalog，
// 用 private 是为了避免直链被边缘节点分发给其他访客。
const CACHE = { 'Cache-Control': 'private, max-age=300' };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CACHE },
  });
}

export async function onRequestGet({ request, env }) {
  // 访问密码：未配置 SITE_PASSWORD 时 gate() 直接返回 null，行为不变。
  // 这个端点是独立函数，不走 functions/[[path]].js 的全局 gate，必须自己校验，
  // 否则开了密码的站点可以绕过密码直接拿到 m3u8 直链。
  const blocked = await gate(request, env);
  if (blocked) return blocked;

  const url = new URL(request.url);
  const code = (url.searchParams.get('code') || '').trim().toUpperCase();
  if (!code) return json({ error: 'missing code' }, 400);

  let catalog;
  try {
    catalog = await loadCatalog(env, request);
  } catch (e) {
    return json({ error: 'catalog unavailable' }, 503);
  }

  // findItem 返回的是 buildCatalog 里的 prepared 包装对象：
  // 原始条目在 .item 下，linkType 被提成 .type。
  const found = findItem(catalog, code);
  if (!found) return json({ error: 'not found' }, 404);

  const raw = found.item || {};
  const link = String(raw.link || '').trim();
  if (found.type !== 'm3u8' || !link) return json({ error: 'no m3u8 resource' }, 404);

  return json({
    code: found.code,
    title: found.title || '',
    link,
    linkType: 'm3u8',
    size: found.size || 0,
  });
}
