// ==UserScript==
// @name         LTX 破解资源库 · 一键下载
// @namespace    ltx-115
// @version      2.5
// @description  让 Jasna-LTX 资源库页面的「添加到下载」按钮直接提交任务到 115 云下载、aria2、qBittorrent、BitComet 或迅雷，设置在页面的「下载设置」里
// @match        https://ltx.libray.workers.dev/*
// @match        https://msinc-ltx-hub.pages.dev/*
// @match        https://*.msinc-ltx-hub.pages.dev/*
// @match        https://ltx.ltxrl.de/*
// @match        https://*.ltxrl.de/*
// @match        http://127.0.0.1/*
// @match        http://localhost/*
// @include      http://127.0.0.1:*/*
// @include      http://localhost:*/*
// @run-at       document-end
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      115.com
// @connect      localhost
// @connect      127.0.0.1
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  // 115 网页版云下载用的接口，靠 115.com 的登录 Cookie 鉴权
  const API = 'https://clouddownload.115.com/web/';
  const TIMEOUT = 20000;

  // 只在 Jasna-LTX 资源库页面上生效
  if (!document.querySelector('meta[name="ltx-app"]')) return;
  // 值是协议版本：1 只支持 115，2 起支持 aria2 和 qBittorrent，3 起只连用户允许过的地址、不把对方的原始响应交给页面
  document.documentElement.dataset.ltx115 = '4';

  /** 发请求，网络错误和超时都走 reject；netMsg 是连不上时给用户看的话 */
  const http = (opts, netMsg) => new Promise((resolve, reject) => GM_xmlhttpRequest({
    timeout: TIMEOUT,
    ...opts,
    onload: r => resolve({ status: r.status, text: r.responseText ?? '' }),
    onerror: () => reject(new Error(netMsg)),
    ontimeout: () => reject(new Error('请求超时')),
  }));

  // ---------- 安全 ----------
  // 页面上的任何脚本都能给这个脚本发事件，而这个脚本发的请求不受跨域限制、会带上对方网站的 Cookie。
  // 万一页面被注入了恶意脚本，不能让它借这里去读别的网站、往你的 115 里塞任务。所以：
  //   - 只转发 ed2k / 磁力链接
  //   - aria2 / qBittorrent 只连本机；别的地址（局域网 NAS、远程服务器）第一次用时弹窗问你，允许过的记在脚本自己的存储里，页面改不了
  //   - 地址不能带 ? 和 #（防止把固定的接口路径挤进查询参数，变成访问任意网址）
  //   - 测试连接只回传版本号，不把对方的原始响应交给页面

  const LINK = /^(ed2k:\\/\\/\\||magnet:\\?)/i;
  function checkLinks(urls) {
    if (!Array.isArray(urls) || !urls.length || urls.length > 500 || !urls.every(u => typeof u === 'string' && LINK.test(u))) {
      throw new Error('只能提交 ed2k / 磁力链接');
    }
    return urls;
  }

  const isLoopback = host => host === 'localhost' || host === '[::1]' || /^127\\.\\d+\\.\\d+\\.\\d+$/.test(host);
  const ALLOWED = 'allowedHosts';
  /** 本机直接放行；别的主机要你亲自点过「允许」（弹窗由脚本自己弹，页面上的脚本点不了） */
  function allowHost(u, name) {
    if (isLoopback(u.hostname)) return;
    const allowed = GM_getValue(ALLOWED, []);
    if (allowed.includes(u.host)) return;
    const ok = window.confirm(\`「下载设置」要把任务发到 \${u.host}（\${name}）。\\n\\n只有这是你自己的 \${name} 时才点「确定」；不认识这个地址就点「取消」。\`);
    if (!ok) throw new Error(\`没有允许连接 \${u.host}\`);
    GM_setValue(ALLOWED, [...allowed, u.host]);
  }

  /** 页面传来的 aria2 / qBittorrent 地址：只接受 http(s)、不带账号、? 和 #，主机要允许过 */
  function checkUrl(url, name) {
    const raw = String(url ?? '').trim();
    let u;
    try { u = new URL(raw); } catch { throw new Error(\`\${name} 地址不对，要以 http:// 开头\`); }
    if (!/^https?:$/.test(u.protocol)) throw new Error(\`\${name} 地址不对，要以 http:// 开头\`);
    if (u.username || u.password || /[?#]/.test(raw)) throw new Error(\`\${name} 地址里不能带账号、? 或 #\`);
    allowHost(u, name);
    return (u.origin + u.pathname).replace(/\\/+$/, '');
  }

  /** 版本号：只认像版本号的短字符串，其余一律不回传 */
  const safeVersion = v => {
    const s = String(v ?? '').trim();
    return /^v?\\d[\\w.+-]{0,30}$/.test(s) ? s : '';
  };
  /** 对方返回的错误说明：截短，只给提示用 */
  const short = s => String(s ?? '').replace(/\\s+/g, ' ').slice(0, 80);

  // ---------- 115 ----------

  const errMsg = j => {
    const code = j.errcode ?? j.errno ?? j.code;
    const msg = j.error_msg || j.error || j.msg || \`错误码 \${code}\`;
    // 911：没登录 115，或 115 要求先在网页里验证账号/验证码
    return code === 911 ? \`\${msg}（请先在这个浏览器登录 115.com；已登录的话到 115 网页的云下载里手动添加一次完成验证）\` : msg;
  };

  async function add115(urls, target) {
    const form = new URLSearchParams({ ac: 'add_task_urls' });
    urls.forEach((u, i) => form.set(\`url[\${i}]\`, u));
    if (target?.dir) form.set('wp_path_id', target.dir);
    const r = await http({
      method: 'POST',
      url: API,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: form.toString(),
    }, '网络错误，请检查能否打开 115.com');
    // stop：没登录 115 / 要先验证账号，后面的也不会成功，页面批量添加时到这里就停
    let j;
    try { j = JSON.parse(r.text); }
    catch { return { ok: false, stop: true, msg: \`HTTP \${r.status}，可能没有登录 115\` }; }
    if (!j.state) return { ok: false, stop: (j.errcode ?? j.errno ?? j.code) === 911, msg: errMsg(j) };
    // add_task_urls 会逐个返回每条链接的结果
    const results = Array.isArray(j.result) ? j.result : [];
    const failed = results.filter(x => !x.state);
    const ok = results.length - failed.length;
    if (!results.length || !failed.length) return { ok: true, msg: \`\${urls.length} 个链接\` };
    return { ok: ok > 0, msg: \`成功 \${ok} 个，失败 \${failed.length} 个：\${errMsg(failed[0])}\` };
  }

  // ---------- aria2：JSON-RPC ----------

  async function aria2(target, method, params = []) {
    const url = checkUrl(target.rpc, 'aria2 RPC');
    const token = target.secret ? [\`token:\${target.secret}\`] : [];
    const r = await http({
      method: 'POST',
      url,
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ jsonrpc: '2.0', id: 'ltx', method, params: [...token, ...params] }),
    }, '连不上 aria2，检查 RPC 地址、aria2 是否在运行、是否开启了 --enable-rpc');
    let j;
    try { j = JSON.parse(r.text); } catch { throw new Error(\`aria2 返回 HTTP \${r.status}，检查 RPC 地址\`); }
    if (j.error) throw new Error(j.error.message === 'Unauthorized' ? 'aria2 密钥不对' : \`aria2 报错：\${short(j.error.message)}\`);
    return j.result;
  }

  async function addAria2(urls, target) {
    const options = target.dir ? { dir: target.dir } : {};
    let ok = 0, error = '';
    // addUri 里同一次传多个地址算同一个文件的镜像，所以一个链接调用一次
    for (const u of urls) {
      try { await aria2(target, 'aria2.addUri', [[u], options]); ok++; }
      catch (e) { error = e.message; }
    }
    if (ok === urls.length) return { ok: true, msg: \`\${ok} 个链接\` };
    return { ok: ok > 0, msg: \`成功 \${ok} 个，失败 \${urls.length - ok} 个：\${error}\` };
  }

  // ---------- qBittorrent：WebUI API ----------

  /** qBittorrent 默认开启 CSRF 保护，Origin / Referer 要和 WebUI 地址一致 */
  const qbitHeaders = base => ({ Referer: \`\${base}/\`, Origin: base });
  const qbitNet = '连不上 qBittorrent，检查 Web UI 地址、qBittorrent 是否在运行、设置里是否打开了 Web UI';

  async function qbitLogin(target, base) {
    const r = await http({
      method: 'POST',
      url: \`\${base}/api/v2/auth/login\`,
      headers: { ...qbitHeaders(base), 'Content-Type': 'application/x-www-form-urlencoded' },
      data: new URLSearchParams({ username: target.username ?? '', password: target.password ?? '' }).toString(),
    }, qbitNet);
    if (r.status === 403) throw new Error('qBittorrent 登录失败次数太多，IP 被暂时封禁');
    if (r.status !== 200 || r.text.trim() === 'Fails.') throw new Error('qBittorrent 用户名或密码不对');
  }

  /** 会话过期或还没登录时返回 403：登录一次再试。开了「本机免验证」时第一次就能过，不用登录 */
  async function qbit(target, opts) {
    const base = checkUrl(target.url, 'qBittorrent Web UI');
    const send = () => http({ ...opts, url: base + opts.path, headers: { ...qbitHeaders(base), ...opts.headers } }, qbitNet);
    const r = await send();
    if (r.status !== 403) return r;
    await qbitLogin(target, base);
    return send();
  }

  async function addQbit(urls, target) {
    const boundary = \`----ltx\${Date.now()}\`;
    const fields = { urls: urls.join('\\n'), savepath: target.dir, category: target.category };
    const data = Object.entries(fields).filter(([, v]) => v)
      .map(([k, v]) => \`--\${boundary}\\r\\nContent-Disposition: form-data; name="\${k}"\\r\\n\\r\\n\${v}\\r\\n\`).join('') + \`--\${boundary}--\\r\\n\`;
    const r = await qbit(target, {
      method: 'POST',
      path: '/api/v2/torrents/add',
      headers: { 'Content-Type': \`multipart/form-data; boundary=\${boundary}\` },
      data,
    });
    if (r.status === 200 && r.text.trim() !== 'Fails.') return { ok: true, msg: \`\${urls.length} 个链接\` };
    return { ok: false, msg: \`qBittorrent 添加失败（HTTP \${r.status}）\` };
  }

  // ---------- BitComet：WebUI API ----------
  // BitComet 的 Web 界面登录比较特殊：密码要先经过 PBKDF2 + AES-CBC 加密，
  // 再用换来的 device_token 调后面的接口。
  const bcNetMsg = '连不上 BitComet，检查 Web UI 地址、BitComet 是否在运行，以及选项里是否启用了 Web 界面';
  const bcEnc = new TextEncoder();
  function bcB64(u) {
    let s = '';
    for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s);
  }
  async function bcPbkdf2(password, salt) {
    const key = await crypto.subtle.importKey('raw', bcEnc.encode(password), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt, iterations: 10000, hash: 'SHA-1' }, key, 256));
  }
  async function bcAes(plain, password) {
    const n = crypto.getRandomValues(new Uint8Array(8));
    const a = crypto.getRandomValues(new Uint8Array(8));
    const iv = crypto.getRandomValues(new Uint8Array(16));
    const k1 = await bcPbkdf2(password, n);
    const k2 = await bcPbkdf2(password, a);
    const ak = await crypto.subtle.importKey('raw', k1, 'AES-CBC', false, ['encrypt']);
    // WebCrypto 的 AES-CBC 会自动做 PKCS#7 填充，这里直接传明文即可（不要再手工填充）。
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: iv }, ak, bcEnc.encode(plain)));
    const raw = new Uint8Array(34 + ct.length);
    raw[0] = 3; raw[1] = 1;
    raw.set(n, 2); raw.set(a, 10); raw.set(iv, 18); raw.set(ct, 34);
    const hk = await crypto.subtle.importKey('raw', k2, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', hk, raw));
    const out = new Uint8Array(raw.length + mac.length);
    out.set(raw); out.set(mac, raw.length);
    return bcB64(out);
  }
  async function bcPost(base, path, body, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = await http({ method: 'POST', url: base + path, headers: headers, data: JSON.stringify(body || {}) }, bcNetMsg);
    let j = {};
    try { j = JSON.parse(r.text); } catch {}
    return { status: r.status, json: j || {}, text: r.text };
  }
  async function bcToken(base, target) {
    let cid = GM_getValue('bcClientId', '');
    if (!cid) {
      cid = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + String(Math.random()).slice(2);
      GM_setValue('bcClientId', cid);
    }
    const auth = await bcAes(JSON.stringify({ username: target.username || '', password: target.password || '' }), cid);
    const lr = await bcPost(base, '/api/webui/login', { client_id: cid, authentication: auth });
    if (lr.status !== 200 || lr.json.error_code !== 'OK' || !lr.json.invite_token) {
      throw new Error('BitComet 登录失败：' + short(lr.json.error_message || lr.json.error_code || ('HTTP ' + lr.status)));
    }
    const dr = await bcPost(base, '/api/device_token/get', { invite_token: lr.json.invite_token, device_id: cid, device_name: 'ltx-115 userscript', platform: 'webui' }, lr.json.invite_token);
    if (dr.status !== 200 || dr.json.error_code !== 'OK' || !dr.json.device_token) {
      throw new Error('BitComet 登录失败：' + short(dr.json.error_message || dr.json.error_code || ('HTTP ' + dr.status)));
    }
    return dr.json.device_token;
  }
  async function addBitcomet(urls, target) {
    const base = checkUrl(target.url, 'BitComet Web UI');
    const token = await bcToken(base, target);
    let dir = (target.dir || '').trim();
    if (!dir) {
      const cfg = await bcPost(base, '/api/config/new_task/get', { task_type: 'bt' }, token);
      const list = cfg.json.save_folders;
      if (Array.isArray(list) && list.length) dir = (list[0] && list[0].path) || '';
    }
    const rid = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + String(Math.random()).slice(2);
    const r = await bcPost(base, '/api_v2/task/torrent_links/add', { torrent_links: urls.join('\\n'), save_folder: dir, start_later: false, request_id: rid }, token);
    const code = String(r.json.error_code || '').toUpperCase();
    if (r.status !== 200 || (code !== 'OK' && code !== 'PENDING') || !r.json.batch_id) {
      return { ok: false, msg: 'BitComet 添加失败：' + short(r.json.error_message || r.json.error_code || ('HTTP ' + r.status)) };
    }
    for (let i = 0; i < 20; i++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      const q = await bcPost(base, '/api_v2/task/batch_download/query', { batch_id: r.json.batch_id }, token);
      const res = q.json.batch_download_result;
      if (res) {
        const okN = res.succeed_count || 0, exN = res.existing_count || 0, badN = res.failed_count || 0;
        if (badN > 0) return { ok: false, msg: 'BitComet：成功 ' + okN + ' 个，失败 ' + badN + ' 个' };
        return { ok: true, msg: '成功 ' + okN + ' 个' + (exN ? '（' + exN + ' 个已存在）' : '') };
      }
      const qc = String(q.json.error_code || '').toUpperCase();
      if (qc !== 'OK' && qc !== 'PENDING') {
        return { ok: false, msg: 'BitComet 查询失败：' + short(q.json.error_message || q.json.error_code || ('HTTP ' + q.status)) };
      }
    }
    return { ok: true, msg: '已提交 ' + urls.length + ' 个链接（BitComet 处理中）' };
  }

  // ---------- 迅雷：本机 thunder:// 协议 ----------
  function thunderB64(s) {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function addThunder(urls) {
    let ok = 0;
    for (const u of urls) {
      const href = 'thunder://' + thunderB64('AA' + u + 'ZZ');
      const a = document.createElement('a');
      a.href = href;
      a.style.display = 'none';
      document.body.appendChild(a);
      try { a.click(); ok++; } catch (err) {
        try { a.remove(); } catch (e) {}
        return { ok: false, msg: '调用迅雷失败：' + (err && err.message ? err.message : '未知错误') };
      }
      setTimeout(function () { try { a.remove(); } catch (e) {} }, 1000);
    }
    return ok ? { ok: true, msg: '已交给迅雷（首次请允许打开迅雷）' } : { ok: false, msg: '没有可用的链接' };
  }

  // ---------- 和页面通信 ----------

  const ADD = { 115: add115, aria2: addAria2, qbit: addQbit, bitcomet: addBitcomet, thunder: addThunder };

  async function test(target) {
    if (target.type === 'aria2') return { ok: true, msg: \`aria2 \${safeVersion((await aria2(target, 'aria2.getVersion'))?.version) || '已连接'}\` };
    if (target.type === 'qbit') {
      const r = await qbit(target, { method: 'GET', path: '/api/v2/app/version' });
      if (r.status === 200) return { ok: true, msg: \`qBittorrent \${safeVersion(r.text) || '已连接'}\` };
      return { ok: false, msg: \`qBittorrent 返回 HTTP \${r.status}\` };
    }
    if (target.type === 'bitcomet') {
      const base = checkUrl(target.url, 'BitComet Web UI');
      const token = await bcToken(base, target);
      const cfg = await bcPost(base, '/api/config/new_task/get', { task_type: 'bt' }, token);
      if (cfg.status === 200 && cfg.json.error_code === 'OK') return { ok: true, msg: 'BitComet ' + (safeVersion(cfg.json.version) || '已连接') };
      return { ok: false, msg: 'BitComet 返回 HTTP ' + cfg.status };
    }
    if (target.type === 'thunder') return { ok: true, msg: '迅雷由本机协议唤起，无需测试' };
    return { ok: false, msg: '这种方式不用测试' };
  }

  // 页面和脚本运行在不同的隔离环境里，事件只传 JSON 字符串
  function on(event, handle) {
    document.addEventListener(event, async e => {
      let req;
      try { req = JSON.parse(e.detail); } catch { return; }
      if (!req || typeof req !== 'object') return;
      let r;
      try { r = await handle(req); } catch (err) { r = { ok: false, msg: err.message }; }
      document.dispatchEvent(new CustomEvent('ltx115:result', { detail: JSON.stringify({ id: req.id, ...r }) }));
    });
  }

  on('ltx115:add', ({ urls, target }) => {
    const add = Object.hasOwn(ADD, target?.type ?? 115) ? ADD[target?.type ?? 115] : null;
    return add ? add(checkLinks(urls), target ?? {}) : { ok: false, msg: '不认识的下载方式' };
  });
  on('ltx115:test', ({ target }) => test(target ?? {}));
})();
