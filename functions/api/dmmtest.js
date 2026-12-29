// Temporary: probe DMM search pages from Cloudflare for cid discovery.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const code = (u.searchParams.get('code') || '300MIUM-1467').replace(/[^A-Za-z0-9_-]/g, '');
  const urls = [
    'https://www.dmm.co.jp/search/=/searchstr=' + code + '/',
    'https://www.dmm.co.jp/digital/videoa/-/search/=/searchstr=' + code + '/',
    'https://www.dmm.co.jp/mono/dvd/-/search/=/searchstr=' + code + '/',
    'https://www.dmm.co.jp/monthly/premium/-/search/=/searchstr=' + code + '/',
  ];
  const out = {};
  for (const target of urls) {
    try {
      const r = await fetch(target, {
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          'Accept-Language': 'ja,en;q=0.8',
          Cookie: 'age_check_done=1; ckcy=1',
        },
        redirect: 'follow',
        cf: { cacheTtl: 0 },
      });
      const text = await r.text();
      const cids = [...new Set((text.match(/cid=([a-z0-9_]+)/gi) || []).map(s => s.slice(4)))].slice(0, 15);
      const pics = [...new Set(text.match(/https?:\/\/pics\.dmm\.co\.jp\/[^"'\s<>]+pl\.jpg/gi) || [])].slice(0, 10);
      out[target] = {
        status: r.status, finalUrl: r.url.slice(0, 120), len: text.length,
        title: ((text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim().slice(0, 100),
        cids, pics, sample: text.slice(0, 160).replace(/\s+/g, ' '),
      };
    } catch (e) { out[target] = { err: String(e).slice(0, 160) }; }
  }
  return new Response(JSON.stringify({ code, out }, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
