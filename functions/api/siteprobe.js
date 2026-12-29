// Temporary probe: test official-site reachability from Cloudflare.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function collect(text, base) {
  const out = { images: [], links: [] };
  for (const m of text.matchAll(/(?:src|data-src|href)="([^"]+\.(?:jpe?g|png|webp|avif)(?:\?[^"]*)?)"/gi)) {
    if (out.images.length < 15) out.images.push(m[1]);
  }
  for (const m of text.matchAll(/href="([^"]+)"/gi)) {
    const h = m[1];
    if (!out.links.includes(h) && out.links.length < 20 && /product|works|item|movie|title|goods|detail|actress|search|age/i.test(h)) out.links.push(h);
  }
  return out;
}

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  if (u.searchParams.get('u') && u.searchParams.get('raw')) {
    const target = u.searchParams.get('u');
    const cookie = u.searchParams.get('cookie') || '';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 24000);
    try {
      const hdrs = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'ja,en-US;q=0.8,en;q=0.6' };
      if (cookie) hdrs.Cookie = cookie;
      const r = await fetch(target, { headers: hdrs, redirect: 'follow', signal: ctrl.signal });
      const text = await r.text();
      const respHeaders = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Upstream-Status': String(r.status), 'X-Upstream-Url': encodeURIComponent(r.url.slice(0, 300)), 'X-Upstream-Location': encodeURIComponent(r.headers.get('location') || ''), 'X-Upstream-Set-Cookie': encodeURIComponent((r.headers.get('set-cookie') || '').slice(0, 500)), 'Cache-Control': 'no-store' };
      return new Response(text, { status: 200, headers: respHeaders });
    } catch (e) {
      return new Response('FETCH_ERR ' + String(e).slice(0, 200), { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    } finally { clearTimeout(timer); }
  }
  const targets = u.searchParams.get('u') ? [u.searchParams.get('u')] : [
    'https://www.giga-web.jp/',
    'https://www.max-a.co.jp/',
    'https://s1s1s1.com/',
    'https://www.sod.co.jp/',
    'https://faleno.jp/top/',
    'https://www.prestige-av.com/',
    'https://www.alicejapan.co.jp/',
    'https://www.moodyz.com/',
    'https://ibworks.jp/',
    'https://www.madonna-net.com/',
    'https://www.knights-visual.com/',
  ];
  const out = {};
  await Promise.all(targets.map(async (target) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 22000);
    try {
      const r = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'ja,en-US;q=0.8,en;q=0.6' }, redirect: 'follow', signal: ctrl.signal });
      const text = await r.text();
      const title = ((text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim().slice(0, 100);
      const c = collect(text);
      out[target] = { status: r.status, len: text.length, finalUrl: r.url.slice(0, 120), title, images: c.images, links: c.links, sample: text.slice(0, 160).replace(/\s+/g, ' ') };
    } catch (e) {
      out[target] = { err: String(e).slice(0, 100) };
    } finally { clearTimeout(timer); }
  }));
  return new Response(JSON.stringify(out, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
