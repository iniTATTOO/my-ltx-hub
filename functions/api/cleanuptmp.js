// TEMPORARY one-off cleanup endpoint (removed after use)
export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
  if (url.searchParams.get('token') !== 'ltx-clean-7f3a9c1e2b') return new Response('forbidden', { status: 403 });
  const id = '1798518260013';
  await env.LTX_KV.delete('submission:' + id);
  return new Response(JSON.stringify({ ok: true, deleted: id }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
