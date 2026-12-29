// Temporary: inspect javfree/javtrailers search results for remaining amateur codes.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decode(s) { return String(s || '').replace(/&amp;/g, '&').replace(/&#039;/g, "'").replace(/&quot;/g, '"'); }

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const code = (u.searchParams.get('code') || '259LUXU-491').replace(/[^A-Za-z0-9_-]/g, '');
  const sites = [
    ['javfree', 'https://javfree.me/search/' + encodeURIComponent(code) + '/'],
    ['javtrailers', 'https://javtrailers.com/search?q=' + encodeURIComponent(code)],
    ['123av_search', 'https://123av.com/en/search/' + encodeURIComponent(code) + '/'],
    ['javfree_s', 'https://javfree.me/?s=' + encodeURIComponent(code)],
  ];
  const out = {};
  await Promise.all(sites.map(async ([name, target]) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'ja,zh-CN;q=0.9,en;q=0.8' }, signal: ctrl.signal, redirect: 'follow' });
      const text = await r.text();
      const links = [...new Set((text.match(/href="([^"]+)"/gi) || []).map(s => decode(s.slice(6, -1))).filter(x => /259LUXU|LUXU-491|video|movie/i.test(x)))].slice(0, 15);
      const media = [...new Set((text.match(/(?:data-src|data-original|data-lazy-src|src)="([^"]+\.(?:jpe?g|png|webp)[^"]*)"/gi) || []).map(s => s.replace(/^[^=]+="|"$/g, '')))].slice(0, 15);
      const snippets = [];
      let pos = 0;
      while (snippets.length < 3) {
        const i = text.toLowerCase().indexOf(code.toLowerCase(), pos);
        if (i < 0) break;
        snippets.push(text.slice(Math.max(0, i - 160), i + 220).replace(/\s+/g, ' '));
        pos = i + code.length;
      }
      out[name] = { status: r.status, len: text.length, finalUrl: r.url.slice(0, 100), hasCode: text.toLowerCase().includes(code.toLowerCase()), links, media, snippets };
    } catch (e) { out[name] = { err: String(e).slice(0, 100) }; } finally { clearTimeout(timer); }
  }));
  return new Response(JSON.stringify({ code, out }, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
