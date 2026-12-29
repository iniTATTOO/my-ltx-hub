// Temporary: probe JavBus mirror domains from Cloudflare.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const code = (u.searchParams.get('code') || 'ABF-283').replace(/[^A-Za-z0-9_-]/g, '');
  const hosts = [
    'https://www.javbus.com',
    'https://www.seedmm.bond',
    'https://www.busdmm.casa',
    'https://cdnbus.casa',
    'https://www.javbus.one',
    'https://www.javbus.org',
    'https://www.javbus.net',
    'https://www.javbus.me',
    'https://www.javbus.io',
    'https://www.javbus.pw',
    'https://www.javbus.icu',
    'https://www.busjav.com',
    'https://javbus-api-psi.vercel.app',
    'https://free-av-javbus.vercel.app',
  ];
  const out = {};
  await Promise.all(hosts.map(async (base) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const target = base + '/' + code;
      const r = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*', 'Accept-Language': 'zh-CN,zh;q=0.9,ja;q=0.8' }, signal: ctrl.signal, redirect: 'follow' });
      const text = await r.text();
      const m = text.match(/\/pics\/cover\/[A-Za-z0-9]+_b\.(?:jpe?g|png|webp)/i);
      out[base] = { status: r.status, len: text.length, finalUrl: r.url.slice(0, 80), cover: m ? m[0] : '', sample: text.slice(0, 80).replace(/\s+/g, ' ') };
    } catch (e) {
      out[base] = { err: String(e).slice(0, 100) };
    } finally { clearTimeout(timer); }
  }));
  return new Response(JSON.stringify({ code, out }, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
