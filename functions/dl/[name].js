/**
 * GET /dl/<番号 标题>.m3u8
 *
 * 给云盘 / 下载工具用的「带文件名入口」。
 *
 * 光鸭（迅雷系）云添加按 URL 末段命名文件，而源站地址末段固定是
 * index.m3u8，落盘全是 index.m3u8。
 *
 * 关键：光鸭会**跟随重定向**并用最终地址取名，所以这里不能 302 到源站
 * （实测会被命名成 index.m3u8）。改成由本端点代理拉取 m3u8 内容直接返回
 * 200，请求地址不再变化，光鸭就只能用路径末段作为文件名。
 *
 * 分片地址必须重写成绝对 URL：原始 m3u8 里的分片多为相对路径，直接返回
 * 会导致下载器在本地找不到分片。
 *
 * 响应：
 *   200 m3u8 正文（分片已改写为绝对地址）
 *   400 路径里解析不出番号
 *   401 站点启用了访问密码但未通过校验
 *   404 条目不存在 / 该条目没有 m3u8 资源
 *   502 源站拉取失败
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

/** 把 m3u8 里的相对分片地址改写为绝对地址，注释行原样保留。 */
function absolutize(playlist, baseUrl) {
  return playlist
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return line;
      try {
        return new URL(t, baseUrl).href;
      } catch {
        return line;
      }
    })
    .join('\n');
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

  let upstream;
  try {
    upstream = await fetch(link, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' },
      redirect: 'follow',
    });
  } catch {
    return new Response('upstream unreachable', { status: 502 });
  }
  if (!upstream.ok) {
    return new Response(`upstream ${upstream.status}`, { status: 502 });
  }

  const playlist = await upstream.text();
  return new Response(absolutize(playlist, new URL(link)), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.apple.mpegurl',
      // attachment 版本：部分下载器不认 inline，只按附件名保存。
      // filename 用纯 ASCII（HTTP 头不能直接放中文），filename* 给完整 UTF-8 标题。
      'Content-Disposition': `attachment; filename="${code}.m3u8"; filename*=UTF-8''${encodeURIComponent(decodeOnce(params.name))}`,
      ...NO_STORE,
    },
  });
}
