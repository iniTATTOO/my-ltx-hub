// Temporary: test public javbus-api instance accessibility from Cloudflare.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const kw = (u.searchParams.get('q') || 'ABF').replace(/[^A-Za-z0-9_-]/g, '');
  const targets = [
    'https://javbus-api-psi.vercel.app/api/movies/search?keyword=' + kw + '&magnet=all&page=1',
    'https://javbus-api-psi.vercel.app/api/movies/search?keyword=' + kw + '&magnet=exist&page=1',
  ];
  const out = {};
  for (const t of targets) {
    try {
      const r = await fetch(t, { headers: { 'User-Agent': UA, Accept: 'application/json' }, redirect: 'manual' });
      const text = await r.text();
      let j = null; try { j = JSON.parse(text); } catch (e) {}
      out[t] = {
        status: r.status,
        location: r.headers.get('location') || '',
        ctype: r.headers.get('content-type') || '',
        len: text.length,
        movies: j && j.movies ? j.movies.length : null,
        first: j && j.movies ? j.movies.slice(0, 3) : null,
        pagination: j ? j.pagination : null,
        sample: text.slice(0, 180).replace(/\s+/g, ' '),
      };
    } catch (e) { out[t] = { err: String(e).slice(0, 160) }; }
  }
  return new Response(JSON.stringify(out, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
