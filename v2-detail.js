/* v2 detail route: /movie/{CODE}
 * Renders the detail hero, resources, comments (same /api/comments as the original site)
 * and similar-movie recommendations. Also handles home ?q= searches and header search on detail.
 */
(function () {
  'use strict';

  var pathMatch = (location.pathname || '').match(/^\/movie\/([^\/]+)\/?$/i);
  if (!pathMatch) {
    var q0 = '';
    try { q0 = new URLSearchParams(location.search).get('q') || ''; } catch (e) {}
    if (q0) {
      var triesHome = 0;
      (function waitHome() {
        if (window.__v2ready && window.__v2items) {
          var qi = document.getElementById('v2q');
          if (qi) qi.value = q0;
          if (typeof window.v2search === 'function') window.v2search(q0);
          return;
        }
        if (++triesHome > 250) return;
        setTimeout(waitHome, 80);
      })();
    }
    return;
  }

  var routeCode = '';
  try { routeCode = decodeURIComponent(pathMatch[1]); } catch (e) { routeCode = pathMatch[1]; }
  routeCode = String(routeCode || '').toUpperCase();
  document.documentElement.setAttribute('data-route', 'detail');
  document.documentElement.setAttribute('data-detail-code', routeCode);

  // Fast path: code-index.json -> only the target chunk. The full catalog is
  // still loaded in the background by v2.js for the similar-movie section.
  var earlyItem = null;
  (function loadEarly() {
    try {
      fetch('/data/code-index.json?v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
        return r.ok ? r.json() : null;
      }).then(function (idx) {
        if (!idx || !idx[routeCode]) return null;
        var u = String(idx[routeCode]);
        if (!/^https?:\/\//i.test(u)) u = '/' + u.replace(/^\.?\//, '');
        return fetch(u + (u.indexOf('?') < 0 ? '?' : '&') + 'v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
          return r.ok ? r.json() : null;
        }).then(function (cj) {
          var arr = (cj && cj.items) || [];
          for (var i = 0; i < arr.length; i++) {
            if (String(arr[i].code || '').toUpperCase() === routeCode) { earlyItem = arr[i]; break; }
          }
          return earlyItem;
        });
      }).catch(function () {});
    } catch (e) {}
  })();

  var oldSearch = window.v2search;
  window.v2search = function (v) {
    if (document.documentElement.getAttribute('data-route') === 'detail') {
      var q = String(v == null ? '' : v).trim();
      location.href = '/v2' + (q ? ('?q=' + encodeURIComponent(q)) : '');
      return;
    }
    if (typeof oldSearch === 'function') return oldSearch.apply(this, arguments);
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function toast(msg) { if (window.toast) window.toast(msg); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmtSize(b) {
    b = num(b);
    if (b <= 0) return '';
    try { if (window.v2sizeStr) return window.v2sizeStr(b); } catch (e) {}
    return b >= 1073741824 ? (b / 1073741824).toFixed(2) + 'G' : (b / 1048576).toFixed(1) + 'M';
  }
  function fmtDateMs(ms) {
    var d = new Date(num(ms));
    if (!ms || isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtDateTime(v) {
    if (!v) return '';
    var d = new Date(typeof v === 'number' ? v : String(v));
    if (isNaN(d.getTime())) return String(v);
    var now = new Date();
    var sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function getClient() {
    var c = '';
    try { c = localStorage.getItem('ltx.client') || ''; } catch (e) {}
    if (!/^[a-f0-9]{32}$/i.test(c)) {
      var bytes = new Uint8Array(16);
      try {
        if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
        else for (var i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
      } catch (e) {
        for (var j = 0; j < 16; j++) bytes[j] = Math.floor(Math.random() * 256);
      }
      c = Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      try { localStorage.setItem('ltx.client', c); } catch (e2) {}
    }
    return c;
  }
  function api(url, opt) {
    opt = opt || {};
    var headers = opt.headers || {};
    headers.Accept = 'application/json';
    var body = opt.body;
    if (body && typeof body !== 'string') {
      body = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    var init = { method: opt.method || 'GET', headers: headers, credentials: 'same-origin', cache: 'no-store' };
    if (body !== undefined && body !== null) init.body = body;
    return fetch(url, init).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = JSON.parse(t); } catch (e) {}
        if (!j || typeof j !== 'object') j = { ok: r.ok, reason: 'http_' + r.status };
        j._status = r.status;
        return j;
      });
    });
  }

  function allLinks(it) {
    var out = [];
    var arr = (it && it.links && it.links.length) ? it.links : ((it && it.link) ? [it.link] : []);
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i];
      if (typeof v === 'string' && v.trim()) out.push(v.trim());
      else if (v && typeof v === 'object') {
        var u = v.url || v.link || v.magnet || v.ed2k || '';
        if (u && String(u).trim()) out.push(String(u).trim());
      }
    }
    return out;
  }
  function resourceList(it) {
    var links = allLinks(it);
    var out = [];
    for (var i = 0; i < links.length; i++) {
      var u = links[i], name = '', size = 0, type = '链接';
      if (u.indexOf('ed2k://') === 0) {
        var p = u.split('|');
        type = 'ed2k'; name = p[2] || ''; size = num(p[3]);
      } else if (u.indexOf('magnet:') === 0) {
        type = 'magnet';
        var m = u.match(/[?&]dn=([^&]+)/i);
        if (m) { try { name = decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e) { name = m[1]; } }
      } else {
        name = u.split('/').pop().split('?')[0];
      }
      out.push({ url: u, name: name || (it.code + ' 资源'), size: size, type: type });
    }
    if (!out.length && Array.isArray(it.resources)) {
      it.resources.forEach(function (r) {
        if (!r) return;
        out.push({ url: '', name: r.name || (it.code + ' 资源'), size: num(r.size), type: r.type || '链接', pending: !!r.pending });
      });
    }
    return out;
  }
  function genreLabels(it) {
    var gm = (window.__v2man && window.__v2man.genres) || {};
    var out = [];
    (it.genres || []).forEach(function (g) {
      var v = gm[g];
      if (Array.isArray(v) && v.length) out.push(String(v[0]));
      else if (typeof v === 'string' && v) out.push(v);
    });
    return out;
  }
  function coverFor(it, w) {
    try { if (window.v2coverUrl) { var u = window.v2coverUrl(it, w); if (u) return u; } } catch (e) {}
    return (it && (it.cover || it.shot)) || '';
  }
  function titleOf(it) { return it.title_zh || it.title || it.code || ''; }
  function linkLine(it, u) {
    var label = u.indexOf('ed2k://') === 0 ? 'ED2K' : (u.indexOf('magnet:') === 0 ? '磁力' : '链接');
    return label;
  }

  function similarFor(target) {
    var all = window.__v2items || [];
    if (!all.length) return [];
    var t = {
      actors: Array.isArray(target.actors) ? target.actors.slice() : [],
      maker: target.maker || '',
      director: target.director || '',
      genres: Array.isArray(target.genres) ? target.genres.slice() : [],
      prefix: '', num: -1
    };
    var cm = String(target.code || '').match(/^([A-Z]+)[-_]?(\d+)/i);
    if (cm) { t.prefix = cm[1].toUpperCase(); t.num = parseInt(cm[2], 10); }
    var cand = [];
    for (var i = 0; i < all.length; i++) {
      var c = all[i];
      if (!c || c.code === target.code) continue;
      var score = 0;
      var ca = Array.isArray(c.actors) ? c.actors : [];
      for (var a = 0; a < t.actors.length; a++) if (ca.indexOf(t.actors[a]) >= 0) score += 5;
      if (t.maker && c.maker && c.maker === t.maker) score += 2;
      if (t.director && c.director && c.director === t.director) score += 1;
      var cg = Array.isArray(c.genres) ? c.genres : [];
      var sharedG = 0;
      for (var g = 0; g < t.genres.length; g++) if (cg.indexOf(t.genres[g]) >= 0) sharedG++;
      score += Math.min(sharedG, 6) * 1.2;
      var ccm = String(c.code || '').match(/^([A-Z]+)[-_]?(\d+)/i);
      if (ccm && t.prefix && ccm[1].toUpperCase() === t.prefix && t.num >= 0) {
        var diff = Math.abs(parseInt(ccm[2], 10) - t.num);
        if (diff > 0 && diff <= 5) score += 1.5;
        else if (diff > 5 && diff <= 30) score += 0.5;
      }
      if (score > 0) cand.push({ it: c, score: score });
    }
    cand.sort(function (x, y) {
      if (y.score !== x.score) return y.score - x.score;
      var rx = num(x.it.rawScore) || num(x.it.score), ry = num(y.it.rawScore) || num(y.it.score);
      if (ry !== rx) return ry - rx;
      return num(y.it.votes) - num(x.it.votes);
    });
    return cand.slice(0, 12).map(function (x) { return x.it; });
  }

  function simGridHtml(similar) {
    if (!similar || !similar.length) return '';
    return '<div class="v2dp-sim-grid">' + similar.map(function (c) {
      var cu = coverFor(c, 600) || c.cover || '';
      var ct = titleOf(c);
      return '<a class="v2dpsim" href="/movie/' + encodeURIComponent(c.code || '') + '"><div class="v2dpsim-thumb"><img loading="lazy" src="' + esc(cu) + '" alt="' + esc(c.code || '') + '"></div><div class="v2dpsim-body"><div class="v2dpsim-code">' + esc(c.code || '') + '</div><div class="v2dpsim-title" title="' + esc(ct) + '">' + esc(ct) + '</div></div></a>';
    }).join('') + '</div>';
  }

  var CSS = [
    'html[data-route="detail"] .ssr-layout{display:none}',
    'html[data-route="detail"] .ssr-head{position:sticky;top:0;z-index:40}',
    '.v2dp{max-width:1180px;margin:0 auto;padding:22px 26px 72px;box-sizing:border-box;color:#e8e8ee}',
    '.v2dp-nav{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;font-size:13px;color:#8c90a0}',
    '.v2dp-nav a{color:#ff8fa5;text-decoration:none}',
    '.v2dp-nav a:hover{text-decoration:underline}',
    '.v2dp-hero{display:grid;grid-template-columns:minmax(250px,340px) minmax(0,1fr);gap:28px;align-items:start}',
    '.v2dp-cover{position:sticky;top:86px;background:#11131a;border:1px solid #272b36;border-radius:16px;overflow:hidden;aspect-ratio:0.72;box-shadow:0 18px 50px rgba(0,0,0,.35)}',
    '.v2dp-cover img{width:100%;height:100%;object-fit:cover;object-position:right center;display:block}',
    '.v2dp-code{font-family:ui-monospace,Consolas,monospace;font-size:13px;color:#ff8fa5;letter-spacing:.08em;font-weight:600}',
    '.v2dp-title{font-size:27px;line-height:1.35;margin:8px 0 8px;font-weight:700;color:#f4f4f7;word-break:break-word}',
    '.v2dp-orig{font-size:13px;line-height:1.65;color:#8d93a2;margin-bottom:12px;word-break:break-word}',
    '.v2dp-chips{display:flex;flex-wrap:wrap;gap:7px;margin:12px 0 16px}',
    '.v2dp-chip{display:inline-flex;align-items:center;gap:4px;font-size:12px;line-height:1;padding:7px 10px;border-radius:999px;background:#181b23;border:1px solid #2a2e39;color:#c9ccd6;text-decoration:none}',
    '.v2dp-chip:hover{border-color:#6c4a55;color:#ffd3dc}',
    '.v2dp-chip.score{color:#ffd479;border-color:#5a4926;background:#221d12}',
    '.v2dp-chip.warn{color:#ffbd80;border-color:#5a3d24;background:#261b12}',
    '.v2dp-actions{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0 18px}',
    '.v2dp-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:38px;padding:0 16px;border-radius:10px;border:1px solid #343846;background:#1b1e27;color:#e8e8ee;font-size:13px;line-height:1;cursor:pointer;text-decoration:none;box-sizing:border-box}',
    '.v2dp-btn:hover{border-color:#ff7c93;color:#fff}',
    '.v2dp-btn.primary{background:linear-gradient(135deg,#ff5c7a,#e93b5c);border-color:#ff5c7a;color:#fff;font-weight:600}',
    '.v2dp-btn.primary:hover{filter:brightness(1.08)}',
    '.v2dp-btn:disabled{opacity:.55;cursor:not-allowed}',
    '.v2dp-btn.sm{min-height:30px;padding:0 10px;font-size:12px;border-radius:8px}',
    '.v2dp-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px 24px;margin:0;padding:15px 17px;background:#14161d;border:1px solid #252934;border-radius:14px}',
    '.v2dp-facts div{display:flex;gap:8px;font-size:13px;line-height:1.55;min-width:0}',
    '.v2dp-facts dt{flex:0 0 68px;margin:0;color:#7e8494}',
    '.v2dp-facts dd{margin:0;color:#dfe1e8;word-break:break-word;min-width:0}',
    '.v2dp-sec{margin-top:24px;background:#14161d;border:1px solid #252934;border-radius:16px;padding:20px 22px}',
    '.v2dp-sec-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;flex-wrap:wrap}',
    '.v2dp-sec-head h2{font-size:17px;margin:0;color:#f3f3f6;font-weight:700;display:flex;align-items:center;gap:7px}',
    '.v2dp-count{font-size:12px;color:#8e93a0;font-weight:400}',
    '.v2dp-res-list{display:flex;flex-direction:column;gap:8px}',
    '.v2dp-res{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;background:#181b23;border:1px solid #272b36;flex-wrap:wrap}',
    '.v2dp-res-tt{flex:0 0 auto;font-size:11px;font-weight:600;color:#ff9fb1;border:1px solid #5a3a44;border-radius:6px;padding:4px 7px;letter-spacing:.04em}',
    '.v2dp-res-name{flex:1;min-width:160px;font-size:12px;line-height:1.45;color:#cfd2dc;word-break:break-all}',
    '.v2dp-res-size{flex:0 0 auto;font-size:12px;color:#969baa}',
    '.v2dp-res-note{font-size:11px;color:#ffbd80}',
    '.v2dp-empty{font-size:13px;color:#8f94a3;line-height:1.7;padding:6px 0}',
    '.v2dp-subline{font-size:12px;color:#9aa0ae;margin-top:10px}',
    '.v2dp-subline a{color:#ff9fb1}',
    '.v2dp-sort{display:inline-flex;gap:4px;background:#101219;border:1px solid #262a34;border-radius:9px;padding:3px}',
    '.v2dp-sort button{background:none;border:0;color:#8f95a3;font-size:12px;padding:5px 12px;border-radius:7px;cursor:pointer}',
    '.v2dp-sort button.on{background:#2a1c22;color:#ff9fb1;font-weight:600}',
    '.v2dp-compose{margin:4px 0 14px}',
    '.v2dp-compose textarea{width:100%;min-height:92px;resize:vertical;box-sizing:border-box;background:#0f1117;border:1px solid #2b2f3b;border-radius:12px;color:#e8e8ee;padding:12px 14px;font-size:13px;line-height:1.65;outline:none;font-family:inherit}',
    '.v2dp-compose textarea:focus{border-color:#ff6e88;box-shadow:0 0 0 2px rgba(255,92,122,.12)}',
    '.v2dp-compose-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px;flex-wrap:wrap}',
    '.v2dp-hint{font-size:12px;color:#868c9a}',
    '.v2dp-msg{font-size:12px;line-height:1.5;margin-top:7px;min-height:16px}',
    '.v2dp-msg.err{color:#ff8a8a}',
    '.v2dp-msg.ok{color:#8fe0b0}',
    '.v2dp-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none}',
    '.v2dp-comment-list{display:flex;flex-direction:column;gap:12px;margin-top:14px}',
    '.v2dp-loading,.v2dp-c-error{font-size:13px;color:#8f94a3;padding:8px 0}',
    '.v2dp-c-error button{margin-left:8px;background:#1d2029;border:1px solid #343846;color:#dfe1e8;border-radius:8px;padding:4px 10px;cursor:pointer;font-size:12px}',
    '.v2dp-comment{display:flex;gap:11px;padding:13px 14px;border-radius:12px;background:#181b23;border:1px solid #262a34}',
    '.v2dp-c-avatar{flex:0 0 38px;width:38px;height:38px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;color:#ffd3dc;background:linear-gradient(135deg,#42212b,#2a1c22);border:1px solid #5a3440;overflow:hidden}',
    '.v2dp-c-main{flex:1;min-width:0}',
    '.v2dp-c-head{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap;margin-bottom:5px}',
    '.v2dp-c-head b{font-size:13px;color:#f0f0f4;font-weight:600}',
    '.v2dp-c-time{font-size:11px;color:#7d8392}',
    '.v2dp-c-body{font-size:13px;line-height:1.7;color:#d5d8e1;word-break:break-word;white-space:pre-wrap}',
    '.v2dp-c-actions{display:flex;align-items:center;gap:6px;margin-top:9px;flex-wrap:wrap}',
    '.v2dp-c-act{background:none;border:1px solid transparent;border-radius:7px;color:#8e94a3;font-size:12px;padding:4px 7px;cursor:pointer;line-height:1}',
    '.v2dp-c-act:hover{border-color:#363b49;color:#e3e5ec}',
    '.v2dp-c-act.on{color:#ff8fa5}',
    '.v2dp-c-act.danger:hover{color:#ff8a8a}',
    '.v2dp-c-act:disabled{opacity:.5;cursor:default}',
    '.v2dp-sim-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:14px}',
    '.v2dpsim{display:flex;flex-direction:column;background:#181b23;border:1px solid #272b36;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;transition:border-color .15s,transform .15s}',
    '.v2dpsim:hover{border-color:#ff6e88;transform:translateY(-1px)}',
    '.v2dpsim-thumb{width:100%;aspect-ratio:0.72;background:#0f1117;overflow:hidden}',
    '.v2dpsim-thumb img{width:100%;height:100%;object-fit:cover;object-position:right center;display:block}',
    '.v2dpsim-body{padding:9px 10px 10px}',
    '.v2dpsim-code{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:#ff9fb1;letter-spacing:.03em;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.v2dpsim-title{font-size:12px;line-height:1.45;color:#d9dce5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.9em}',
    'html[data-theme="light"] .v2dp{color:#252832}',
    'html[data-theme="light"] .v2dp-cover,html[data-theme="light"] .v2dp-sec,html[data-theme="light"] .v2dp-facts{background:#fff;border-color:#e3e6ed}',
    'html[data-theme="light"] .v2dp-title{color:#1e212a}',
    'html[data-theme="light"] .v2dp-orig,html[data-theme="light"] .v2dp-nav,html[data-theme="light"] .v2dp-hint,html[data-theme="light"] .v2dp-empty{color:#6f7583}',
    'html[data-theme="light"] .v2dp-sec-head h2{color:#22252d}',
    'html[data-theme="light"] .v2dp-facts dt{color:#737987}',
    'html[data-theme="light"] .v2dp-facts dd{color:#2c303a}',
    'html[data-theme="light"] .v2dp-chip{background:#f4f5f8;border-color:#dfe2e9;color:#555b68}',
    'html[data-theme="light"] .v2dp-cover{box-shadow:0 12px 30px rgba(20,24,35,.12)}',
    'html[data-theme="light"] .v2dp-btn{background:#fff;border-color:#d9dce4;color:#333845}',
    'html[data-theme="light"] .v2dp-btn.primary{background:#ff5c7a;border-color:#ff5c7a;color:#fff}',
    'html[data-theme="light"] .v2dp-res,html[data-theme="light"] .v2dp-comment{background:#f7f8fa;border-color:#e3e6ed}',
    'html[data-theme="light"] .v2dp-c-body{color:#2d313b}',
    'html[data-theme="light"] .v2dp-c-head b{color:#1e212a}',
    'html[data-theme="light"] .v2dp-compose textarea{background:#fff;border-color:#d9dce4;color:#22252d}',
    'html[data-theme="light"] .v2dpsim{background:#f7f8fa;border-color:#e3e6ed}',
    'html[data-theme="light"] .v2dpsim-title{color:#2b2f3a}',
    'html[data-theme="light"] .v2dp-sort{background:#f2f3f6;border-color:#e0e3ea}',
    'html[data-theme="light"] .v2dp-sort button.on{background:#fff;color:#d93858}',
    '@media(max-width:820px){.v2dp{padding:16px 14px 54px}.v2dp-hero{grid-template-columns:1fr;gap:18px}.v2dp-cover{position:static;max-width:300px;margin:0 auto;width:100%}.v2dp-title{font-size:21px}.v2dp-facts{grid-template-columns:1fr}.v2dp-sec{padding:16px 14px}}'
  ].join('\n');
  if (!document.getElementById('v2dpCss')) {
    var stEl = document.createElement('style');
    stEl.id = 'v2dpCss';
    stEl.textContent = CSS;
    document.head.appendChild(stEl);
  }

  var root = null;
  var current = null;

  function renderMissing(message) {
    document.title = routeCode + ' 未找到 · Jasna-LTX 资源库';
    if (!root) {
      root = document.createElement('div');
      root.id = 'v2dpHost';
      (document.querySelector('.ssr-app') || document.body).appendChild(root);
    }
    root.innerHTML = '<section class="v2dp"><div class="v2dp-nav"><a href="/v2">← 返回资源库</a><span>' + esc(routeCode) + '</span></div>' +
      '<div class="v2dp-sec"><div class="v2dp-empty">' + esc(message || '没有找到这个作品，可能已下架或番号有误。') + '</div>' +
      '<div style="margin-top:14px"><a class="v2dp-btn" href="/v2">返回资源库</a></div></div></section>';
  }

  function factsHtml(it) {
    var rows = [];
    function add(k, v) { if (v === undefined || v === null || v === '') return; rows.push('<div><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>'); }
    add('番号', it.code);
    add('片商', it.maker);
    if (it.director) add('导演', it.director);
    add('发行日期', it.date);
    add('入库时间', fmtDateMs(it.added_at));
    if (num(it.votes)) add('评分', (num(it.score) ? num(it.score).toFixed(2) : '—') + '（' + num(it.votes).toLocaleString() + ' 人评分）');
    else if (num(it.score)) add('评分', num(it.score).toFixed(2));
    var res = resourceList(it);
    if (res.length) add('资源数量', res.length + ' 个' + (it.linkType ? '（' + (it.linkType === 'ed2k' ? 'ed2k' : (it.linkType === 'magnet' ? '磁力' : it.linkType)) + '）' : ''));
    if (num(it.size)) add('文件大小', fmtSize(it.size));
    if (it.pending) add('状态', '待确认');
    if (it.missing) add('状态', '资料缺失');
    return rows.join('');
  }

  function renderPage(it) {
    current = it;
    document.title = (it.code ? it.code + ' · ' : '') + (titleOf(it).slice(0, 48) || '详情') + ' - Jasna-LTX 资源库';
    var title = titleOf(it);
    var orig = (it.title && it.title_zh && it.title !== it.title_zh) ? it.title : '';
    var chips = [];
    if (num(it.score)) chips.push('<span class="v2dp-chip score">★ ' + num(it.score).toFixed(2) + '</span>');
    if (it.date) chips.push('<span class="v2dp-chip">' + esc(it.date) + '</span>');
    if (it.maker) chips.push('<span class="v2dp-chip">' + esc(it.maker) + '</span>');
    if (it.pending) chips.push('<span class="v2dp-chip warn">待确认</span>');
    var actors = Array.isArray(it.actors) ? it.actors : [];
    var gl = genreLabels(it);
    var actorsHtml = actors.map(function (a) { return '<a class="v2dp-chip" href="/v2?q=' + encodeURIComponent(a) + '" title="搜索演员">' + esc(a) + '</a>'; }).join('');
    var genresHtml = gl.map(function (g) { return '<span class="v2dp-chip">' + esc(g) + '</span>'; }).join('');
    var cover = coverFor(it, 900) || it.cover || it.shot || '';
    var fallback = it.cover || it.shot || '';
    var resList = resourceList(it);
    var resHtml = resList.length ? resList.map(function (r, i) {
      return '<div class="v2dp-res"><span class="v2dp-res-tt">' + esc(r.type) + '</span><span class="v2dp-res-name">' + esc(r.name) + (r.pending ? ' <span class="v2dp-res-note">待确认</span>' : '') + '</span>' + (r.size ? '<span class="v2dp-res-size">' + esc(fmtSize(r.size)) + '</span>' : '') + (r.url ? '<button type="button" class="v2dp-btn sm" data-ri="' + i + '">复制</button>' : '') + '</div>';
    }).join('') : '<div class="v2dp-empty">这个条目暂时没有可用资源链接。</div>';
    var sub = '';
    if (it.subtitle && /^https?:\/\//i.test(String(it.subtitle))) sub = '<div class="v2dp-subline">字幕：<a href="' + esc(it.subtitle) + '" target="_blank" rel="noopener">下载字幕</a></div>';
    var linksSmall = '';
    if (it.url && /^https?:\/\//i.test(String(it.url))) linksSmall += '<a class="v2dp-btn sm" href="' + esc(it.url) + '" target="_blank" rel="noopener">JavDB 页面</a>';
    var catalogReady = !!(window.__v2ready && window.__v2items && window.__v2items.length > 1);
    var similar = catalogReady ? similarFor(it) : [];
    var simHtml = similar.length ? simGridHtml(similar) : (catalogReady ? '<div class="v2dp-empty">暂无相似推荐。</div>' : '<div class="v2dp-loading" id="v2dpSimLoading">相似推荐加载中…</div>');

    var html = '<section class="v2dp" id="v2dpPage">' +
      '<div class="v2dp-nav"><a href="/v2">← 返回资源库</a><span>' + esc(routeCode) + '</span></div>' +
      '<div class="v2dp-hero">' +
        '<div class="v2dp-cover"><img id="v2dpCover" src="' + esc(cover) + '" alt="' + esc(it.code || '') + '"' + (fallback ? ' data-fb="' + esc(fallback) + '"' : '') + '></div>' +
        '<div class="v2dp-info">' +
          '<div class="v2dp-code">' + esc(it.code || '') + '</div>' +
          '<h1 class="v2dp-title">' + esc(title) + '</h1>' +
          (orig ? '<div class="v2dp-orig">' + esc(orig) + '</div>' : '') +
          '<div class="v2dp-chips">' + chips.join('') + '</div>' +
          '<div class="v2dp-actions">' +
            '<button type="button" class="v2dp-btn primary" id="v2dpAdd">＋ 添加到下载</button>' +
            '<button type="button" class="v2dp-btn" id="v2dpCopyLink">复制链接</button>' +
            '<button type="button" class="v2dp-btn" id="v2dpCopyCode">复制番号</button>' +
            linksSmall +
          '</div>' +
          '<dl class="v2dp-facts">' + factsHtml(it) + '</dl>' +
          (actors.length ? '<div style="margin-top:16px"><div style="font-size:12px;color:#7e8494;margin-bottom:7px">演员</div><div class="v2dp-chips" style="margin:0">' + actorsHtml + '</div></div>' : '') +
          (gl.length ? '<div style="margin-top:14px"><div style="font-size:12px;color:#7e8494;margin-bottom:7px">类别</div><div class="v2dp-chips" style="margin:0">' + genresHtml + '</div></div>' : '') +
        '</div>' +
      '</div>' +
      '<section class="v2dp-sec" id="v2dpResources"><div class="v2dp-sec-head"><h2>资源下载 <span class="v2dp-count">' + resList.length + '</span></h2></div><div class="v2dp-res-list">' + resHtml + '</div>' + sub + '</section>' +
      '<section class="v2dp-sec v2dp-comments" id="v2dpCommentsSec">' +
        '<div class="v2dp-sec-head"><h2>评论 <span class="v2dp-count" id="v2dpCommentCount">0</span></h2><div class="v2dp-sort" id="v2dpSort"><button type="button" data-sort="hot" class="on">最热</button><button type="button" data-sort="new">最新</button></div></div>' +
        '<div class="v2dp-compose">' +
          '<textarea id="v2dpCommentInput" maxlength="500" placeholder="友善交流，理性发言…（最多 500 字，禁止发布链接）" aria-label="发表评论"></textarea>' +
          '<input id="v2dpHp" class="v2dp-hp" tabindex="-1" autocomplete="off" aria-hidden="true">' +
          '<div class="v2dp-compose-foot"><span class="v2dp-hint" id="v2dpCommentHint">0 / 500 · Ctrl + Enter 发送</span><button type="button" class="v2dp-btn primary" id="v2dpCommentSend">发表</button></div>' +
          '<div class="v2dp-msg" id="v2dpCommentMsg"></div>' +
        '</div>' +
        '<div class="v2dp-comment-list" id="v2dpCommentList"><div class="v2dp-loading">评论加载中…</div></div>' +
      '</section>' +
      '<section class="v2dp-sec" id="v2dpSimilarSec"><div class="v2dp-sec-head"><h2>相似影片 <span class="v2dp-count">' + (catalogReady ? similar.length : '…') + '</span></h2></div>' + simHtml + '</section>' +
      '</section>';

    if (!root) {
      root = document.createElement('div');
      root.id = 'v2dpHost';
      (document.querySelector('.ssr-app') || document.body).appendChild(root);
    }
    root.innerHTML = html;

    var coverImg = document.getElementById('v2dpCover');
    if (coverImg) {
      coverImg.addEventListener('error', function () {
        var fb = coverImg.getAttribute('data-fb');
        if (fb && coverImg.getAttribute('data-fb') !== 'used') {
          coverImg.setAttribute('data-fb', 'used');
          coverImg.src = fb;
        }
      });
    }
    var addBtn = document.getElementById('v2dpAdd');
    if (addBtn) addBtn.addEventListener('click', function (ev) {
      if (window.v2addByCode) window.v2addByCode(it.code, addBtn, ev);
      else if (window.toast) toast('下载功能还在加载中，请稍候');
    });
    var copyLinkBtn = document.getElementById('v2dpCopyLink');
    if (copyLinkBtn) copyLinkBtn.addEventListener('click', function () {
      var u = resList.length ? resList[0].url : '';
      if (!u) { toast('这个作品暂无链接'); return; }
      if (window.v2copyText) window.v2copyText(u).then(function () { toast('已复制 ' + it.code + ' 的链接'); });
      else toast('复制功能不可用');
    });
    var copyCodeBtn = document.getElementById('v2dpCopyCode');
    if (copyCodeBtn) copyCodeBtn.addEventListener('click', function () {
      if (window.v2copyText) window.v2copyText(it.code).then(function () { toast('已复制番号 ' + it.code); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('#v2dpResources button[data-ri]'), function (b) {
      b.addEventListener('click', function () {
        var r = resList[parseInt(b.getAttribute('data-ri'), 10)];
        if (!r || !r.url) return;
        if (window.v2copyText) window.v2copyText(r.url).then(function () { toast('已复制资源链接'); });
      });
    });
    initComments();
  }

  function refreshSimilar() {
    if (!current) return;
    var sec = document.getElementById('v2dpSimilarSec');
    if (!sec) return;
    var similar = similarFor(current);
    sec.innerHTML = '<div class="v2dp-sec-head"><h2>相似影片 <span class="v2dp-count">' + similar.length + '</span></h2></div>' + (similar.length ? simGridHtml(similar) : '<div class="v2dp-empty">暂无相似推荐。</div>');
  }
  function watchCatalog() {
    (function tick() {
      if (window.__v2ready && window.__v2items && window.__v2items.length > 1) { refreshSimilar(); return; }
      setTimeout(tick, 150);
    })();
  }

  // ---- comments ----
  var cState = { items: [], loading: true, error: '', sort: 'hot', posting: false, cooldown: 0, timer: null };
  var client = getClient();

  function cCount() { var el = document.getElementById('v2dpCommentCount'); if (el) el.textContent = String(cState.items.length); }
  function cMsg(text, kind) {
    var el = document.getElementById('v2dpCommentMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'v2dp-msg' + (kind === 'err' ? ' err' : (kind === 'ok' ? ' ok' : ''));
  }
  function sortComments() {
    var arr = cState.items.slice();
    if (cState.sort === 'new') {
      arr.sort(function (a, b) { return num(b.id) - num(a.id); });
    } else {
      arr.sort(function (a, b) { return (num(b.likes) - num(a.likes)) || (num(b.id) - num(a.id)); });
    }
    return arr;
  }
  function commentHtml(c) {
    var mine = !!c.mine;
    var who = mine ? '我' : ('访客 ' + String(c.client || '').slice(0, 4).toUpperCase());
    var avatar = mine ? '我' : '访';
    var likeOn = c.liked ? ' on' : '';
    var body = esc(c.body || '').replace(/\n/g, '<br>');
    return '<div class="v2dp-comment" data-id="' + esc(c.id) + '">' +
      '<div class="v2dp-c-avatar">' + avatar + '</div>' +
      '<div class="v2dp-c-main">' +
        '<div class="v2dp-c-head"><b>' + esc(who) + '</b><span class="v2dp-c-time">' + esc(fmtDateTime(c.created_at)) + '</span>' + (mine ? '<span class="v2dp-c-time">我的评论</span>' : '') + '</div>' +
        '<div class="v2dp-c-body">' + body + '</div>' +
        '<div class="v2dp-c-actions">' +
          '<button type="button" class="v2dp-c-act' + likeOn + '" data-act="like" data-id="' + esc(c.id) + '"' + (mine ? ' disabled' : '') + '>♡ 赞 <span>' + num(c.likes) + '</span></button>' +
          (mine ? '<button type="button" class="v2dp-c-act danger" data-act="delete" data-id="' + esc(c.id) + '">删除</button>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }
  function renderComments() {
    var box = document.getElementById('v2dpCommentList');
    if (!box) return;
    cCount();
    if (cState.loading) { box.innerHTML = '<div class="v2dp-loading">评论加载中…</div>'; return; }
    if (cState.error) { box.innerHTML = '<div class="v2dp-c-error">' + esc(cState.error) + ' <button type="button" data-act="retry">重试</button></div>'; return; }
    if (!cState.items.length) { box.innerHTML = '<div class="v2dp-empty">暂无评论，来发表第一条吧。</div>'; return; }
    box.innerHTML = sortComments().map(commentHtml).join('');
  }
  function syncSort() {
    var bar = document.getElementById('v2dpSort');
    if (!bar) return;
    Array.prototype.forEach.call(bar.querySelectorAll('button[data-sort]'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-sort') === cState.sort);
    });
  }
  function loadComments() {
    cState.loading = true; cState.error = '';
    renderComments();
    api('/api/comments?code=' + encodeURIComponent(routeCode) + '&client=' + encodeURIComponent(client)).then(function (res) {
      cState.loading = false;
      if (res && res.ok && res.data && Array.isArray(res.data.items)) {
        cState.items = res.data.items;
      } else {
        cState.items = [];
        cState.error = '评论加载失败' + (res && res.reason ? '（' + res.reason + '）' : '') + '，请稍后重试';
      }
      renderComments();
    }).catch(function () {
      cState.loading = false; cState.error = '网络异常，评论加载失败，请稍后重试'; renderComments();
    });
  }
  function updateCompose() {
    var input = document.getElementById('v2dpCommentInput');
    var hint = document.getElementById('v2dpCommentHint');
    var send = document.getElementById('v2dpCommentSend');
    if (!input || !hint || !send) return;
    var n = input.value.length;
    hint.textContent = n + ' / 500 · Ctrl + Enter 发送';
    if (cState.cooldown > 0) {
      send.disabled = true; send.textContent = cState.cooldown + ' 秒后重试';
    } else {
      send.disabled = cState.posting || !input.value.trim() || n > 500;
      send.textContent = cState.posting ? '发表中…' : '发表';
    }
  }
  function startCooldown(sec) {
    cState.cooldown = Math.max(1, Math.min(600, Math.ceil(num(sec) || 60)));
    if (cState.timer) clearInterval(cState.timer);
    cState.timer = setInterval(function () {
      cState.cooldown = Math.max(0, cState.cooldown - 1);
      if (cState.cooldown <= 0) { clearInterval(cState.timer); cState.timer = null; }
      updateCompose();
    }, 1000);
    updateCompose();
  }
  function postComment() {
    if (cState.posting || cState.cooldown > 0) return;
    var input = document.getElementById('v2dpCommentInput');
    var hp = document.getElementById('v2dpHp');
    if (!input) return;
    var text = String(input.value || '').replace(/\r\n/g, '\n').trim();
    if (!text) { cMsg('评论内容不能为空', 'err'); input.focus(); return; }
    if (text.length > 500) { cMsg('评论最多 500 字', 'err'); return; }
    if (/(https?:\/\/|www\.|magnet:|ed2k:|thunder:\/\/|115\.com)/i.test(text)) { cMsg('评论里不能包含链接，分享资源请用「提交资源」', 'err'); return; }
    cState.posting = true; cMsg('', ''); updateCompose();
    api('/api/comments', { method: 'POST', body: { code: routeCode, body: text, client: client, hp: hp ? hp.value : '' } }).then(function (res) {
      cState.posting = false;
      if (res && res.ok && res.data && res.data.item) {
        var item = res.data.item;
        if (typeof item.likes !== 'number') item.likes = Array.isArray(item.liked) ? item.liked.length : 0;
        item.mine = true; item.liked = false;
        cState.items.unshift(item);
        cState.sort = 'new'; syncSort();
        input.value = ''; updateCompose();
        cMsg('评论已发表', 'ok'); toast('评论已发表');
        renderComments();
      } else {
        var reason = res && res.reason;
        if (reason === 'cooldown') {
          startCooldown((res && (res.retryAfter || res.retry_after)) || 60);
          cMsg('发表太频繁了，请稍后再试', 'err');
        } else if (reason === 'missing code or body') {
          cMsg('评论内容不能为空', 'err');
        } else {
          cMsg('发表失败：' + (reason || '请稍后再试'), 'err');
        }
        updateCompose();
      }
    }).catch(function () {
      cState.posting = false; updateCompose(); cMsg('网络异常，发表失败，请稍后再试', 'err');
    });
  }
  function likeComment(id, btn) {
    var c = null;
    for (var i = 0; i < cState.items.length; i++) if (String(cState.items[i].id) === String(id)) { c = cState.items[i]; break; }
    if (!c || c.mine) return;
    var like = !c.liked;
    btn.disabled = true;
    api('/api/comments/like', { method: 'POST', body: { id: String(id), client: client, like: like } }).then(function (res) {
      if (res && res.ok && res.data) {
        c.likes = num(res.data.likes); c.liked = !!res.data.liked;
        renderComments();
      } else {
        if (res && res.reason === 'gone') toast('这条评论已被删除');
        else toast('点赞失败：' + ((res && res.reason) || '请稍后再试'));
        renderComments();
      }
    }).catch(function () { toast('网络异常，点赞失败'); renderComments(); });
  }
  function deleteComment(id) {
    if (!window.confirm('确定删除这条评论吗？')) return;
    api('/api/comments/delete', { method: 'POST', body: { id: String(id), client: client } }).then(function (res) {
      if (res && res.ok) {
        cState.items = cState.items.filter(function (x) { return String(x.id) !== String(id); });
        cMsg('评论已删除', 'ok');
        renderComments(); toast('已删除评论');
      } else {
        toast('删除失败：' + ((res && res.reason) || '请稍后再试'));
      }
    }).catch(function () { toast('网络异常，删除失败'); });
  }
  function initComments() {
    var input = document.getElementById('v2dpCommentInput');
    var send = document.getElementById('v2dpCommentSend');
    var list = document.getElementById('v2dpCommentList');
    var sort = document.getElementById('v2dpSort');
    if (!input || !send || !list) return;
    input.addEventListener('input', updateCompose);
    input.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.keyCode === 13)) { e.preventDefault(); postComment(); }
    });
    send.addEventListener('click', function (e) { e.preventDefault(); postComment(); });
    list.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-act]') : null;
      if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'retry') { loadComments(); return; }
      if (act === 'like') { likeComment(b.getAttribute('data-id'), b); return; }
      if (act === 'delete') { deleteComment(b.getAttribute('data-id')); return; }
    });
    if (sort) sort.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-sort]') : null;
      if (!b) return;
      cState.sort = b.getAttribute('data-sort') === 'new' ? 'new' : 'hot';
      syncSort(); renderComments();
    });
    updateCompose();
    loadComments();
  }

  // ---- boot ----
  function mapsReady() {
    var p1 = (window.v2loadDmmMap ? window.v2loadDmmMap() : Promise.resolve()); 
    var p2 = (window.v2loadJbMap ? window.v2loadJbMap() : Promise.resolve());
    return Promise.all([p1, p2]).catch(function () {});
  }
  function bootWith(it) {
    window.__v2detailItem = it;
    mapsReady().then(function () { renderPage(it); watchCatalog(); }, function () { renderPage(it); watchCatalog(); });
  }
  function bootFromCatalog() {
    var it = window.v2findItem ? window.v2findItem(routeCode) : null;
    if (!it && window.__v2items) {
      for (var i = 0; i < window.__v2items.length; i++) {
        if (String(window.__v2items[i].code || '').toUpperCase() === routeCode) { it = window.__v2items[i]; break; }
      }
    }
    if (it) bootWith(it);
    else renderMissing('没有找到这个作品，可能已下架或番号有误。');
  }
  var waits = 0;
  (function waitData() {
    if (earlyItem) { bootWith(earlyItem); return; }
    if (window.__v2ready && window.__v2items) { bootFromCatalog(); return; }
    if (++waits > 300) { renderMissing('数据加载超时，请刷新重试。'); return; }
    setTimeout(waitData, 80);
  })();
})();
