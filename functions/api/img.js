// GET /api/img?u=<encoded url>&w=360&h=500  -> 服务端抓图并回传（仅白名单域名）
import { gate } from '../_lib/gate.js';

const ALLOW = [
  'c0.jdbstatic.com', 'c1.jdbstatic.com', 'c2.jdbstatic.com',
  'c3.jdbstatic.com', 'c4.jdbstatic.com', 'c5.jdbstatic.com',
  'cf.javfree.me', 'javfree.me', 'pics.dmm.co.jp',
  'image.mgstage.com',
  'www.knights-visual.com', 'knights-visual.com',
  'www.max-a.co.jp',
  'cdn.up-timely.com',
  'www.javbus.com', 'javbus.com','www.busdmm.casa','www.seedmm.casa','www.buscdn.casa',
  // hsck m3u8 采集站的封面（https + 非标准端口 8443）
  '23.225.11.173',
  'pbs.twimg.com', 'video.twimg.com', 'abs.twimg.com',
  'awsimgsrc.dmm.com', 'awsimgsrc.dmm.co.jp',
  'dl.getchu.com', 'pic.duga.jp', 'storage81000.contents.fc2.com',
  'img.javstore.net', 'img2.javstore.net',
];

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36';

async function grab(url, extraHeaders) {
  return fetch(url, {
    headers: {
      'User-Agent': UA,
      Referer: 'https://javdb.com/',
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      ...(extraHeaders || {}),
    },
    cf: { cacheEverything: true, cacheTtl: 604800 },
  });
}

/** 未授权时返回的占位图。
 *
 * 返回 200 + SVG 而不是 401：<img> 标签遇到 401 只会显示破图，没有任何提示，
 * 而开了访问密码的站点在未登录时整页图片都会走到这里，用占位图至少能表达
 * "需要密码"而不是让人以为图挂了。
 */
function gatePlaceholder(w, h) {
  const width = Math.max(1, Math.min(2000, Number(w) || 360));
  const height = Math.max(1, Math.min(2000, Number(h) || 500));
  const fontSize = Math.max(12, Math.round(Math.min(width, height) / 14));
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '" viewBox="0 0 ' + width + ' ' + height + '">' +
    '<rect width="100%" height="100%" fill="#f0f0f0"/>' +
    '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle"' +
    ' font-family="sans-serif" font-size="' + fontSize + '" fill="#b0b0b0">需要访问密码</text>' +
    '</svg>';
  return new Response(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

export async function onRequestGet({ request, env }) {
  // 访问密码：与 /api/m3u8 一致。img.js 是独立函数，不走 functions/[[path]].js
  // 的全局 gate，不自己校验的话，开了密码的站点仍能被未登录访客拉取图片。
  // 未配置 SITE_PASSWORD 时 gate() 直接返回 null，行为不变。
  const url = new URL(request.url);
  const blocked = await gate(request, env);
  if (blocked) return gatePlaceholder(url.searchParams.get('w'), url.searchParams.get('h'));

  const target = url.searchParams.get('u') || '';
  if (!target) return new Response('missing u', { status: 400 });

  let host;
  try {
    host = new URL(target).hostname.toLowerCase();
  } catch {
    return new Response('bad url', { status: 400 });
  }
  if (!ALLOW.includes(host) && !/(^|\.)pixhost\.to$/i.test(host)) return new Response('host not allowed', { status: 403 });

  const w = url.searchParams.get('w');
  const h = url.searchParams.get('h');

  const isJavbus = /(^|\.)(javbus\.com|busdmm\.casa|seedmm\.casa|buscdn\.casa)$/i.test(host);
  const isMgstage = /(^|\.)mgstage\.com$/i.test(host);
  const isKnights = /(^|\.)knights-visual\.com$/i.test(host);
  const isMaxa = /(^|\.)max-a\.co\.jp$/i.test(host);
  const referer = isJavbus ? 'https://www.javbus.com/' : (isMgstage ? 'https://www.mgstage.com/' : (isKnights ? 'https://www.knights-visual.com/' : (isMaxa ? 'https://www.max-a.co.jp/' : 'https://javdb.com/')));
  // 有尺寸参数时先走图片 CDN 压缩（体积可降到 1/10），失败再直取原图
  const tries = [];
  // wsrv blocks mgstage.com, knights-visual.com and max-a.co.jp by policy, so fetch those directly.
  if (w && !isMgstage && !isKnights && !isMaxa) {
    const q = new URLSearchParams({ w, output: 'webp', q: '80', url: target });
    if (h) q.set('h', h);
    if (h) q.set('fit', 'cover');
    tries.push('https://wsrv.nl/?' + q.toString());
  }
  tries.push(target);

  for (const u of tries) {
    try {
      const r = await grab(u, { Referer: referer });
      if (!r.ok) continue;
      const body = await r.arrayBuffer();
      let type = r.headers.get('content-type') || 'image/jpeg';
      if (!/^image\//i.test(type)) {
        const b = new Uint8Array(body, 0, Math.min(4, body.byteLength));
        if (b[0] === 0xFF && b[1] === 0xD8) type = 'image/jpeg';
        else if (b[0] === 0x89 && b[1] === 0x50) type = 'image/png';
        else if (b[0] === 0x52 && b[1] === 0x49) type = 'image/webp';
      }
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': type,
          'Cache-Control': 'public, max-age=604800, immutable',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch (e) {
      // try next
    }
  }
  return new Response('upstream failed', { status: 502 });
}
