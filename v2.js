/* v2 preview: lazily load the full catalog from the shared chunk store. */
(function () {
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function sizeStr(b) {
    b = Number(b) || 0;
    if (b <= 0) return '';
    if (b >= 1073741824) return (b / 1073741824).toFixed(1) + 'G';
    if (b >= 1048576) return (b / 1048576).toFixed(0) + 'M';
    return (b / 1024).toFixed(0) + 'K';
  }
  function cardHtml(it) {
    var cover = it.cover || '';
    var title = it.title_zh || it.title || it.code || '';
    var actorsTxt = (it.actors || []).join('、');
    var meta = [actorsTxt, it.date || ''].filter(Boolean).join(' · ');
    var score = typeof it.score === 'number' ? it.score.toFixed(2) : esc(it.score);
    var code = esc(it.code);
    var link = it.link || '';
    var lt = it.linkType || (link.indexOf('ed2k:') === 0 ? 'ed2k' : link.indexOf('magnet:') === 0 ? 'magnet' : '');
    var sz = sizeStr(it.size);
    var search = [it.code, it.title, it.title_zh, actorsTxt, it.maker, (it.genres || []).join(' ')].join(' ').toLowerCase();
    var act;
    if (link) {
      var label = '复制 ' + lt + (sz ? ' · ' + sz : '');
      act = '<button class="v2btn cbtn" type="button" onclick="copyLink(this,event)">✎ ' + esc(label) + '</button>' +
        '<button class="v2btn abtn" type="button" onclick="addDl(this,event)">＋ 添加下载</button>';
    } else {
      act = '<span class="ssr-act-ph">暂无链接</span>';
    }
    return '<article class="ssr-card v2card" data-code="' + code + '" data-pending="' + (it.pending ? 1 : 0) +
      '" data-added="' + (Number(it.added_at) || 0) + '" data-search="' + esc(search) + '" data-link="' + esc(link) +
      '" data-lt="' + esc(lt) + '" data-title="' + esc(title) + '" data-actors="' + esc(actorsTxt) + '" data-cover="' + esc(cover) + '">' +
      '<a class="v2cover" href="' + esc(it.url || '#') + '" target="_blank" rel="noopener"><div class="ssr-thumb"><img src="' + esc(cover) +
      '" alt="' + esc(code + ' ' + title) + '" loading="lazy" decoding="async"><span class="ssr-code">' + code +
      '</span><span class="ssr-score">★ ' + score + '</span></div></a>' +
      '<button class="v2heart" type="button" onclick="v2fav(event,this)" aria-label="加入收藏">♡</button>' +
      '<div class="ssr-body"><h2 class="ssr-title">' + esc(title) + '</h2><div class="ssr-meta">' + esc(meta) +
      '</div><div class="ssr-acts">' + act + '</div></div></article>';
  }
  (async function () {
    try {
      if (location.protocol === 'file:') return;
      var r = await fetch('/data/movies-manifest.json', { cache: 'no-store' });
      if (!r.ok) throw new Error('manifest ' + r.status);
      var man = await r.json();
      var arr = [];
      for (var i = 0; i < man.chunks.length; i++) {
        var cr = await fetch(man.chunks[i].u, { cache: 'no-store' });
        if (!cr.ok) throw new Error('chunk ' + i + ' ' + cr.status);
        var cj = await cr.json();
        if (cj && cj.items) arr = arr.concat(cj.items);
      }
      var grid = document.getElementById('grid');
      if (!grid) return;
      grid.innerHTML = arr.map(cardHtml).join('');
      if (window.v2syncFav) window.v2syncFav();
      var shown = document.getElementById('shown');
      if (shown) shown.textContent = arr.length;
      var note = document.querySelector('.v2note');
      if (note) note.innerHTML = '本页是照着 ltxlib.dpdns.org 的界面做的 <b>新首页</b>：搜索、全部/已确认/待确认、今日/本周/本月、女优筛选、复制链接、添加下载（用你现有的下载方式）都可用；数据来自本站 ' + (man.total || arr.length) + ' 条库，更新于 ' + esc(man.updated_at || '') + '。显示 <b id="shown">' + arr.length + '</b> 条。完整功能（下载设置、下载记录、想看、字幕、筛选、详情）请回 <a href="/">旧版首页</a>。';
      if (window.__v2state) window.__v2state.total = arr.length;
      if (window.__v2apply) window.__v2apply();
    } catch (e) {
      var note = document.querySelector('.v2note');
      if (note) note.textContent = '加载全部数据失败：' + e.message + '（刷新重试）';
    }
  })();
  window.v2syncFav = function () {
    var f = new Set();
    try { var a = JSON.parse(localStorage.getItem('v2.favs') || '[]'); if (Array.isArray(a)) f = new Set(a); } catch (e) {}
    document.querySelectorAll('.v2card').forEach(function (c) {
      var b = c.querySelector('.v2heart');
      if (!b) return;
      var on = f.has(c.dataset.code);
      b.classList.toggle('on', on);
      b.textContent = on ? '♥' : '♡';
      b.title = on ? '取消收藏' : '加入收藏';
      b.setAttribute('aria-label', (on ? '取消收藏: ' : '加入收藏: ') + c.dataset.code);
    });
  };
  window.v2fav = function (ev, btn) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var card = btn.closest('.v2card');
    if (!card) return;
    var f = new Set();
    try { var a = JSON.parse(localStorage.getItem('v2.favs') || '[]'); if (Array.isArray(a)) f = new Set(a); } catch (e) {}
    if (f.has(card.dataset.code)) f.delete(card.dataset.code); else f.add(card.dataset.code);
    localStorage.setItem('v2.favs', JSON.stringify(Array.from(f)));
    window.v2syncFav();
    if (window.__v2apply) window.__v2apply();
  };
})();

/* v2 top chrome: mirror the hydrated original header icon nav; links go to the full app. */
(function () {
  var css = [
    '.v2topnav{display:flex;align-items:center;gap:8px;margin-left:auto;flex-wrap:nowrap}',
    '.v2tn{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 14px;border-radius:999px;border:1px solid #262832;background:#14161b;color:#d5d5dc;font-size:13px;font-weight:600;text-decoration:none;white-space:nowrap;box-sizing:border-box}',
    '.v2tn:hover{border-color:#3a3d4a;color:#fff}',
    '.v2tn.on{border-color:#ff5c7a;color:#ff5c7a;background:rgba(255,92,122,.12)}',
    'button.v2tn{font-family:inherit;cursor:pointer}',
    '.v2card{position:relative}',
    '.v2heart{position:absolute;top:8px;right:8px;z-index:3;display:grid;place-items:center;width:28px;height:28px;padding:0;border:1px solid rgba(255,255,255,.16);border-radius:50%;background:rgba(0,0,0,.58);color:#fff;font-size:16px;line-height:1;cursor:pointer}',
    '.v2heart:hover{border-color:#ff5c7a;color:#ff8da2}',
    '.v2heart.on{color:#ff5c7a;border-color:#ff5c7a}',
    '.v2tn svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}',
    '.v2tn.v2tn-round{width:38px;padding:0;justify-content:center}',
    '.v2tn.v2tn-pink{color:#ff6b86;border-color:#5a2a35}',
    '.v2tn.v2tn-static{cursor:default}',
    '.v2tn b{font-weight:400;opacity:.75;margin-left:-2px}',
    '.v2side-filter{width:100%;height:100%;box-sizing:border-box;border:0;outline:0;background:transparent;color:inherit;font:inherit;padding:0 12px}',
    '.v2side-filter::placeholder{color:#777}',
    '@media(max-width:1180px){.v2tn span{display:none}.v2tn{padding:0 10px}.v2tn.v2tn-static span{display:none}}'
  ].join('\n');
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);
  var head = document.querySelector('.ssr-head');
  if (head) {
    head.querySelectorAll('.ssr-nav-pill').forEach(function (x) { x.remove(); });
    var nav = document.createElement('div');
    nav.className = 'v2topnav';
    var S = function (inner) { return '<svg viewBox="0 0 24 24">' + inner + '</svg>'; };
    var heart = S('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21.2l7.8-7.8 1.1-1.1a5.5 5.5 0 0 0 0-7.7z"/>');
    var bell = S('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>');
    var list = S('<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>');
    var plus = S('<path d="M12 5v14M5 12h14"/>');
    var mega = S('<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>');
    var gear = S('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>');
    var globe = S('<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>');
    var user = S('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>');
    nav.innerHTML =
      '<button class="v2tn" type="button" data-view="fav" onclick="v2view(this)" title="我的收藏">' + heart + '<span>收藏</span></button>' +
      '<button class="v2tn" type="button" data-view="want" onclick="v2view(this)" title="我的期待">' + bell + '<span>期待</span></button>' +
      '<a class="v2tn" href="/" title="片单（前往完整版）">' + list + '<span>片单</span></a>' +
      '<a class="v2tn" href="/" title="提交（前往完整版）">' + plus + '<span>提交</span></a>' +
      '<a class="v2tn v2tn-round v2tn-pink" href="/" title="公告（前往完整版）">' + mega + '</a>' +
      '<a class="v2tn v2tn-round" href="/" title="完整设置 / 旧版首页">' + gear + '</a>' +
      '<span class="v2tn v2tn-static" title="语言">' + globe + '<span>简体中文</span><b>▾</b></span>' +
      '<a class="v2tn v2tn-round" href="/" title="我的（前往完整版）">' + user + '</a>';
    head.appendChild(nav);
  }
  var side = document.querySelector('.ssr-side-input');
  if (side && !side.querySelector('input')) {
    var inp = document.createElement('input');
    inp.type = 'search';
    inp.className = 'v2side-filter';
    inp.placeholder = '筛选女优…';
    inp.setAttribute('aria-label', '筛选女优');
    inp.addEventListener('input', function () {
      var q = inp.value.trim().toLowerCase();
      document.querySelectorAll('.ssr-actor-row').forEach(function (a) {
        if (a.classList.contains('sep')) return;
        var n = (a.dataset.actor || a.textContent || '').toLowerCase();
        a.style.display = (!q || n.indexOf(q) >= 0) ? '' : 'none';
      });
    });
    side.appendChild(inp);
    side.removeAttribute('aria-hidden');
  }
})();
