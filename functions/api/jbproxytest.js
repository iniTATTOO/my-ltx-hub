// Temporary: test alternate egress/proxies from Cloudflare for JavBus pages.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const code = (u.searchParams.get('code') || 'ABF-283').replace(/[^A-Za-z0-9_-]/g, '');
  const target = 'https://www.javbus.com/' + code;
  const enc = encodeURIComponent(target);
  const tries = [
    ['direct', target],
    ['jina', 'https://r.jina.ai/' + target],
    ['allorigins', 'https://api.allorigins.win/raw?url=' + enc],
    ['codetabs', 'https://api.codetabs.com/v1/proxy?quest=' + enc],
    ['corsproxy', 'https://corsproxy.io/?url=' + enc],
    ['thingproxy', 'https://thingproxy.freeboard.io/fetch/' + target],
    ['corsproxy_org', 'https://corsproxy.org/?' + enc],
  ];
  const out = {};
  await Promise.all(tries.map(async ([name, url]) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*', 'Accept-Language': 'zh-CN,zh;q=0.9,ja;q=0.8' }, signal: ctrl.signal, redirect: 'follow' });
      const text = await r.text();
      const m = text.match(/\/pics\/cover\/[A-Za-z0-9]+_b\.(?:jpe?g|png|webp)/i);
      out[name] = { status: r.status, len: text.length, cover: m ? m[0] : '', sample: text.slice(0, 100).replace(/\s+/g, ' ') };
    } catch (e) {
      out[name] = { err: String(e).slice(0, 120) };
    } finally { clearTimeout(t); }
  }));
  return new Response(JSON.stringify({ code, out }, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
