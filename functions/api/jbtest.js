// Temporary diagnostic: can Cloudflare fetch JavBus pages, and what cover URLs do they expose?
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const code = (u.searchParams.get('code') || 'ABF-283').replace(/[^A-Za-z0-9_-]/g, '');
  const out = {};
  const urls = [
    'https://www.javbus.com/' + code,
    'https://www.javbus.com/search/' + code,
    'https://www.javbus.com/search?q=' + code,
  ];
  for (const target of urls) {
    try {
      const r = await fetch(target, {
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,ja;q=0.8,en;q=0.7',
          Cookie: 'existmag=all; age=verified',
        },
        cf: { cacheTtl: 0 },
        redirect: 'follow',
      });
      const text = await r.text();
      const covers = [...new Set(text.match(/https?:\/\/[^"'\s<>]+?(?:pics|imgs)\/(?:cover|thumb|thumbs)\/[^"'\s<>]+?\.(?:jpe?g|png|webp)/gi) || [])].slice(0, 12);
      const extra = [...new Set((text.match(/["']([^"']*(?:pics|imgs)\/(?:cover|thumb|thumbs)\/[^"']+?\.(?:jpe?g|png|webp))["']/gi) || []).map(s => s.slice(1, -1)))].slice(0, 12);
      out[target] = {
        status: r.status, finalUrl: r.url, len: text.length,
        title: ((text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim().slice(0, 120),
        covers, extra, sample: text.slice(0, 180).replace(/\s+/g, ' '),
      };
    } catch (e) {
      out[target] = { err: String(e).slice(0, 240) };
    }
  }
  return new Response(JSON.stringify({ code, out }, null, 2), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
