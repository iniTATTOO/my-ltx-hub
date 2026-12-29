// Temporary batch probe: fetch JavBus detail pages and extract clean cover paths.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function one(code) {
  const target = 'https://www.javbus.com/' + encodeURIComponent(code);
  try {
    const r = await fetch(target, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,ja;q=0.8,en;q=0.7',
        Cookie: 'existmag=all; age=verified',
      },
      cf: { cacheTtl: 86400 },
      redirect: 'follow',
    });
    const text = await r.text();
    if (r.status !== 200) return { err: 'http ' + r.status };
    const m = text.match(/\/pics\/cover\/[A-Za-z0-9]+_b\.(?:jpe?g|png|webp)/i);
    if (!m) {
      const mt = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      return { err: 'no cover', title: ((mt && mt[1]) || '').trim().slice(0, 80) };
    }
    return { c: m[0], title: (((text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim().slice(0, 60)) };
  } catch (e) {
    return { err: String(e).slice(0, 120) };
  }
}

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const codes = [...new Set((u.searchParams.get('codes') || '').split(',').map(s => s.trim().replace(/[^A-Za-z0-9_-]/g, '')).filter(Boolean))].slice(0, 25);
  if (!codes.length) return new Response(JSON.stringify({ error: 'missing codes' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  const results = {}, errors = {};
  let idx = 0;
  async function worker() {
    while (idx < codes.length) {
      const code = codes[idx++];
      const res = await one(code);
      if (res.c) results[code] = res.c; else errors[code] = res.err || 'unknown';
    }
  }
  const workers = [];
  for (let i = 0; i < Math.min(8, codes.length); i++) workers.push(worker());
  await Promise.all(workers);
  return new Response(JSON.stringify({ ok: true, results, errors }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
