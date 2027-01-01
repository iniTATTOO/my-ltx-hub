/**
 * GET /dl/<番号 标题>.m3u8
 *
 * 302 跳转到真实的 m3u8 源地址。
 *
 * 为什么改回 302 而不做代理：
 *   - 代理模式要把播放列表和全部分片内容经 Cloudflare 转发，1768 条 m3u8
 *     会产生大量 Workers 流量；302 只返回一行跳转指令，Pages 带宽消耗为零，
 *     播放器直接连源站拉流。
 *   - 之前改成代理是为了让光鸭（迅雷系）用路径末段命名文件，实测光鸭既不
 *     读 URL 末段也不读 Content-Disposition，代理换来的收益为零。
 *
 * 保留本路由的意义：浏览器手动下载时仍有一个带标题的入口地址，播放器也可
 * 以直接拿它当跳板。
 *
 * 响应：
 *   302 跳到真实 m3u8 地址
 *   400 路径里解析不出番号
 *   401 站点启用了访问密码但未通过校验
 *   404 条目不存在 / 该条目没有 m3u8 资源
 *   503 catalog 读取失败
 */
import { loadCatalog, findItem } from '../_lib/catalog.js';
import { gate } from '../_lib/gate.js';

const NO_STORE = { 'Cache-Control': 'no-store' };

/** params.name 在 Pages Functions 里通常已解码，这里做一次兜底，失败就原样返回。 */
function decodeOnce(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 文件名格式约定为「番号 标题」，取空白分隔的第一段作为 code。 */
function extractCode(name) {
  const base = decodeOnce(String(name || ''))
    .replace(/\.m3u8$/i, '')
    .trim();
  const first = base.split(/[\s_]+/)[0] || '';
  return first.toUpperCase();
}

export async function onRequestGet({ request, env, params }) {
  // 与 /api/m3u8 保持一致：开密码的站点不允许绕过。
  const blocked = await gate(request, env);
  if (blocked) return blocked;

  const code = extractCode(params.name);
  if (!code) return new Response('missing code', { status: 400 });

  let catalog;
  try {
    catalog = await loadCatalog(env, request);
  } catch {
    return new Response('catalog unavailable', { status: 503 });
  }

  const found = findItem(catalog, code);
  if (!found) return new Response('not found', { status: 404 });

  const link = String((found.item || {}).link || '').trim();
  if (found.type !== 'm3u8' || !link) {
    return new Response('no m3u8 resource', { status: 404 });
  }

  return new Response(null, {
    status: 302,
    headers: { Location: link, ...NO_STORE },
  });
}
