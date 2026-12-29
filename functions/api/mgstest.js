// Temporary: probe MGS (mgstage.com) pages from Cloudflare for clean amateur covers.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const code = (u.searchParams.get('code') || '300MIUM-1467').replace(/[^A-Za-z0-9_-]/g, '');
  const urls = [
    'https://www.mgstage.com/product/product_detail/' + code + '/',
    'https://www.mgstage.com/search/search.php?search_word=' + code,
    'https://www.mgstage.com/search/?search_word=' + code,
  ];
  const out = {};
  for (const target of urls) {
    try {
      const r = await fetch(target, {
        headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'ja,en;q=0.8,zh-CN;q=0.6' },
        redirect: 'follow',
        cf: { cacheTtl: 0 },
      });
      const text = await r.text();
      const imgs = [...new Set(text.match(/https?:\/\/[^"'\s<>]*(?:mgstage|mgs)[^"'\s<>]*?\.(?:jpe?g|png|webp)/gi) || [])].slice(0, 12);
      out[target] = {
        status: r.status, finalUrl: r.url, len: text.length,
        title: ((text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim().slice(0, 100),
        imgs, sample: text.slice(0, 180).replace(/\s+/g, ' '),
      };
    } catch (e) { out[target] = { err: String(e).slice(0, 160) }; }
  }
  return new Response(JSON.stringify({ code, out }, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
