// Temporary: probe alternative cover sources from Cloudflare for a code.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const code = (u.searchParams.get('code') || '259LUXU-491').replace(/[^A-Za-z0-9_-]/g, '');
  const sites = [
    ['mgstage', 'https://www.mgstage.com/product/product_detail/' + code + '/'],
    ['mgstage_tr', 'https://www-mgstage-com.translate.goog/product/product_detail/' + code + '/?_x_tr_sl=ja&_x_tr_tl=zh-CN&_x_tr_hl=zh-CN'],
    ['123av', 'https://123av.com/en/search?q=' + encodeURIComponent(code)],
    ['supjav', 'https://supjav.com/?s=' + encodeURIComponent(code)],
    ['javfree', 'https://javfree.me/?s=' + encodeURIComponent(code)],
    ['jable', 'https://jable.tv/search/' + encodeURIComponent(code) + '/'],
    ['javtrailers', 'https://javtrailers.com/search?q=' + encodeURIComponent(code)],
    ['avgl', 'https://www.av.gl/search?q=' + encodeURIComponent(code)],
    ['javlibrary', 'https://www.javlibrary.com/ja/vl_searchbyid.php?keyword=' + encodeURIComponent(code)],
  ];
  const out = {};
  await Promise.all(sites.map(async ([name, target]) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'ja,zh-CN;q=0.9,en;q=0.8' }, signal: ctrl.signal, redirect: 'follow' });
      const text = await r.text();
      const imgs = [...new Set(text.match(/https?:\/\/[^"'\s<>]+?\.(?:jpe?g|png|webp)/gi) || [])].slice(0, 8);
      out[name] = { status: r.status, len: text.length, finalUrl: r.url.slice(0, 100), title: ((text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim().slice(0, 80), imgs, sample: text.slice(0, 100).replace(/\s+/g, ' ') };
    } catch (e) { out[name] = { err: String(e).slice(0, 100) }; } finally { clearTimeout(timer); }
  }));
  return new Response(JSON.stringify({ code, out }, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
