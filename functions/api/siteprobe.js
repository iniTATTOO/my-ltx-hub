// Temporary: inspect javfree detail page media for possible clean cover variants.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const target = u.searchParams.get('url') || 'https://javfree.me/400411/259luxu-491';
  try {
    const r = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*', 'Accept-Language': 'ja,zh-CN;q=0.9,en;q=0.8' }, redirect: 'follow' });
    const text = await r.text();
    const media = [...new Set((text.match(/(?:https?:)?\/\/[^"'\s<>]+?\.(?:jpe?g|png|webp)/gi) || []))].slice(0, 40);
    const og = (text.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) || [])[1] || '';
    return new Response(JSON.stringify({ target: r.url, status: r.status, len: text.length, og, media }, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  } catch (e) {
    return new Response(JSON.stringify({ err: String(e).slice(0, 200) }), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }
}
