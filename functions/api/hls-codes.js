/**
 * GET /api/hls-codes
 *
 * 返回全部 m3u8（HLS）资源的番号列表，供首页的桥接脚本判断哪些卡片要补 HLS 角标。
 *
 * 为什么需要这个接口：首页 / 由 Vue 主应用（assets/index-*.js）渲染，那份产物里
 * 完全没有 linkType / m3u8 的概念，也不是 v2.js 的卡片模板，改不动。所以改成在
 * 浏览器端拿一份很小的番号集合，给已渲染出来的卡片补角标。
 *
 * 只返回番号，不包含任何下载链接，泄露风险为零。
 *
 * 响应：
 *   200 { codes: string[], count: number }
 *   401 站点启用了访问密码但未通过校验
 *   503 catalog 读取失败
 */
import { loadCatalog } from '../_lib/catalog.js';
import { gate } from '../_lib/gate.js';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

function fail(status, payload, cacheControl) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...JSON_HEADERS, 'Cache-Control': cacheControl },
  });
}

export async function onRequestGet({ request, env }) {
  const blocked = await gate(request, env);
  if (blocked) return blocked;

  let catalog;
  try {
    catalog = await loadCatalog(env, request);
  } catch {
    return fail(503, { codes: [], count: 0 }, 'no-store');
  }

  const codes = [];
  for (const p of catalog.prepared) {
    // prepared[].type 就是 movies.json 里的 linkType，见 catalog.js 的映射
    if (p.type === 'm3u8' && p.code) codes.push(p.code);
  }

  return new Response(JSON.stringify({ codes, count: codes.length }), {
    status: 200,
    headers: {
      ...JSON_HEADERS,
      // 番号集合只在数据重新构建后变化，放宽缓存可以省掉重复读取 20MB catalog
      'Cache-Control': 'public, max-age=600, s-maxage=3600',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
