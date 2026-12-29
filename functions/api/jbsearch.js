// Temporary JavBus search/list probe: parse movie boxes from a JavBus search/list page.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MIRRORS = {
  javbus: 'https://www.javbus.com',
  seedmm: 'https://www.seedmm.bond',
  busdmm: 'https://www.busdmm.casa',
  cdnbus: 'https://www.cdnbus.casa',
};

function decodeHtml(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
}

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const q = (u.searchParams.get('q') || 'ABF').replace(/[^A-Za-z0-9_-]/g, '');
  const page = Math.max(1, parseInt(u.searchParams.get('page') || '1', 10) || 1);
  const base = MIRRORS[u.searchParams.get('host') || 'javbus'] || MIRRORS.javbus;
  const target = base + '/search/' + encodeURIComponent(q) + (page > 1 ? '/' + page : '');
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
    const items = [];
    const re = /<a[^>]*class="movie-box"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(text))) {
      const href = m[1];
      const inner = m[2];
      const code = href.split('/').filter(Boolean).pop().split(/[?#]/)[0];
      const im = inner.match(/<img[^>]*src="([^"]+)"[^>]*>/i);
      const tm = inner.match(/<img[^>]*(?:title|alt)="([^"]*)"/i);
      const dateM = inner.match(/<date>([^<]+)<\/date>/i);
      const thumb = im ? im[1] : '';
      const tmId = thumb.match(/\/(?:pics|imgs)\/thumb(?:s)?\/([A-Za-z0-9]+)(?:_b)?\.(?:jpe?g|png|webp)/i);
      items.push({ code, href, thumb, cover: tmId ? ('/pics/cover/' + tmId[1] + '_b.jpg') : '', title: decodeHtml(tm ? tm[1] : '').slice(0, 80), date: dateM ? dateM[1] : '' });
    }
    const nextM = text.match(/<a[^>]*id="next"[^>]*href="([^"]+)"/i) || text.match(/href="([^"]+)"[^>]*id="next"/i);
    return new Response(JSON.stringify({ ok: true, q, page, status: r.status, len: text.length, count: items.length, hasNext: !!nextM, next: nextM ? nextM[1] : '', items, sample: items.length ? undefined : text.slice(0, 200) }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, err: String(e).slice(0, 200) }), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
}
