/**
 * GET /dl/<番号 标题>.m3u8
 *
 * 给云盘 / 下载工具用的「带文件名入口」。
 *
 * 光鸭（迅雷系）云添加时按 URL 末段给文件命名，而源站地址末段固定是
 * index.m3u8，所以落盘全是 index.m3u8。这个路由把番号与标题写进 URL 路径，
 * 请求时 302 跳转到真实 m3u8，让下载器有机会用路径末段作为文件名：
 *
 *   /dl/ATKD-454 白峰ミウの....m3u8  ->  302  ->  https://t36.../index.m3u8
 *
 * 注意：是否真的按路径末段命名取决于下载器实现（有的会跟随重定向后用
 * 最终地址取名），所以这条路由只负责「提供带名字的地址」。
 *
 * 响应：
 *   302 Location: <真实 m3u8 地址>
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

  return new Response(null, { status: 302, headers: { Location: link, ...NO_STORE } });
}
