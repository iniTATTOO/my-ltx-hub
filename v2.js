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
    var sub = it.subtitle ? '<a class="v2sub" href="' + esc(it.subtitle) + '" target="_blank" rel="noopener" title="下载中文字幕" onclick="event.stopPropagation()">字</a>' : '';
    var added = Number(it.added_at) || 0;
    var extra = '<span class="v2added" data-ts="' + added + '"></span>';
    if (it.url) extra += '<span class="v2dlink"><a href="' + esc(it.url) + '" target="_blank" rel="noopener">JavDB</a> · <a href="https://www.javbus.com/search/' + encodeURIComponent(it.code || '') + '" target="_blank" rel="noopener">JavBus</a></span>';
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
      '" data-lt="' + esc(lt) + '" data-title="' + esc(title) + '" data-orig="' + esc(it.title || '') + '" data-zh="' + esc(it.title_zh || title) + '" data-actors="' + esc(actorsTxt) + '" data-cover="' + esc(cover) +
      '" data-score="' + (Number(it.score) || 0) + '" data-votes="' + (Number(it.votes) || 0) + '" data-date="' + esc(it.date || '') +
      '" data-size="' + (Number(it.size) || 0) + '">' +
      '<a class="v2cover" href="' + esc(it.url || '#') + '" target="_blank" rel="noopener"><div class="ssr-thumb"><img src="' + esc(cover) +
      '" alt="' + esc(code + ' ' + title) + '" loading="lazy" decoding="async"><span class="ssr-code">' + code +
      '</span><span class="ssr-score">★ ' + score + '</span></div></a>' +
      '<button class="v2heart" type="button" onclick="v2fav(event,this)" aria-label="加入收藏">♡</button>' +
      sub + '<div class="ssr-body"><h2 class="ssr-title">' + esc(title) + '</h2><div class="ssr-meta">' + esc(meta) +
      '</div><div class="v2extra">' + extra + '</div><div class="ssr-acts">' + act + '</div></div></article>';
  }
  (async function () {
    try {
      if (location.protocol === 'file:') return;
      var r = await fetch('/data/movies-manifest.json?v=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error('manifest ' + r.status);
      var man = await r.json();
      var arr = [];
      for (var i = 0; i < man.chunks.length; i++) {
        var cu = man.chunks[i].u;
        var cr = await fetch(cu + (cu.indexOf('?') < 0 ? '?' : '&') + 'v=' + encodeURIComponent(man.updated_at || Date.now()), { cache: 'no-store' });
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
      if (window.v2applyPrefs) { window.v2applyPrefs(); if (window.__v2apply) window.__v2apply(); }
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
      '<a class="v2tn" href="/v2playlist.html" title="片单广场">' + list + '<span>片单</span></a>' +
      '<a class="v2tn" href="/" title="提交（前往完整版）">' + plus + '<span>提交</span></a>' +
      '<a class="v2tn v2tn-round v2tn-pink" href="/" title="公告（前往完整版）">' + mega + '</a>' +
      '<button class="v2tn v2tn-round" type="button" title="外观与偏好" onclick="v2openPrefs(event)">' + gear + '</button>' +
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

/* v2 prefs overlay: opens the captured original settings panel in a same-origin iframe */
(function () {
  window.v2openPrefs = function (ev) {
    if (ev) ev.preventDefault();
    var old = document.getElementById('v2prefsFrame');
    if (old) { old.remove(); return; }
    var f = document.createElement('iframe');
    f.id = 'v2prefsFrame';
    f.src = '/v2prefs.html?embed=1&v=6';
    f.title = '外观与偏好';
    f.style.cssText = 'position:fixed;top:84px;right:0;width:320px;height:calc(100vh - 84px);border:0;background:#0f1013;z-index:9000';
    var ov = document.createElement('div');
    ov.id = 'v2prefsWrap';
    ov.style.cssText = 'position:fixed;inset:0;z-index:9000;background:transparent';
    ov.appendChild(f);
    document.body.appendChild(ov);
    var close = function () { ov.remove(); window.removeEventListener('message', window.__v2prefsHandler); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    window.__v2prefsHandler = function (e) {
      if (e.data === 'v2prefs-close') close();
    };
    window.addEventListener('message', window.__v2prefsHandler);
  };
})();

/* v2 preferences: read v2.prefs and apply the parts that affect card rendering */
(function () {
  var DEF = { theme: 'dark', cover: 'portrait', layout: 'waterfall', dmmCover: false, pureCover: false, origTitle: false, addedTime: true, detailLinks: true, subtitleBadge: true, hideDownloaded: false, hideFavorites: false, unfavAfterDownload: false, shortEd2k: false };
  try {
    var stx = document.createElement('style'); stx.id = 'v2prefs-style';
    stx.textContent = '.v2extra{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:4px 0 2px;font-size:11px;color:#8f8f99}.v2added{font-size:11px;color:#8f8f99}.v2dlink{font-size:11px}.v2dlink a{color:#9aa0ad;text-decoration:none}.v2dlink a:hover{color:#ff5c7a}.v2sub{position:absolute;top:34px;left:8px;z-index:4;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;background:rgba(255,92,122,.92);color:#fff;font-size:12px;font-weight:700;text-decoration:none}';
    document.head.appendChild(stx);
  } catch (e) {}
  window.v2readPrefs = function () {
    var P = {}; for (var k in DEF) P[k] = DEF[k];
    try { var s = JSON.parse(localStorage.getItem('v2.prefs') || '{}'); for (var k2 in s) if (k2 in P) P[k2] = s[k2]; } catch (e) {}
    return P;
  };
  window.v2applyPrefs = function () {
    var P = window.v2readPrefs();
    try {
      var th = P.theme === 'system' ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : P.theme;
      document.documentElement.setAttribute('data-theme', th === 'light' ? 'light' : 'dark');
      document.documentElement.setAttribute('data-cover', P.cover === 'landscape' ? 'landscape' : 'portrait');
      document.documentElement.setAttribute('data-pure', P.pureCover ? '1' : '0');
    } catch (e) {}
    var cards = document.querySelectorAll('.v2card');
    var now = Date.now();
    var addedOn = !!P.addedTime, linksOn = !!P.detailLinks, subOn = !!P.subtitleBadge;
    var as = document.querySelectorAll('.v2added');
    for (var ai = 0; ai < as.length; ai++) {
      var ae = as[ai];
      if (!addedOn) { ae.style.display = 'none'; continue; }
      ae.style.display = '';
      if (!ae.textContent) {
        var ts = +ae.getAttribute('data-ts') || 0, ag = '';
        if (ts) {
          var sec = Math.max(0, (now - ts) / 1000);
          if (sec < 3600) ag = Math.max(1, Math.round(sec / 60)) + ' 分钟前';
          else if (sec < 86400) ag = Math.round(sec / 3600) + ' 小时前';
          else if (sec < 2592000) ag = Math.round(sec / 86400) + ' 天前';
          else { var dt = new Date(ts); ag = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0'); }
        }
        ae.textContent = ag ? '入库 ' + ag : '';
      }
    }
    var dl = document.querySelectorAll('.v2dlink'); for (var di = 0; di < dl.length; di++) dl[di].style.display = linksOn ? '' : 'none';
    var sb = document.querySelectorAll('.v2sub'); for (var si = 0; si < sb.length; si++) sb[si].style.display = subOn ? '' : 'none';
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i]; var h = c.querySelector('.ssr-title');
      if (h) { var t = (P.origTitle ? c.dataset.orig : c.dataset.zh) || c.dataset.title || ''; if (h.textContent !== t) h.textContent = t; }
    }
    return P;
  };
  window.addEventListener('message', function (e) {
    if (!e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'v2prefs') { window.v2applyPrefs(); if (window.__v2apply) window.__v2apply(); }
    else if (e.data.type === 'v2prefs-nav') { location.href = '/'; }
  });
  try {
    if (window.matchMedia) {
      var v2mq = window.matchMedia('(prefers-color-scheme: light)');
      var v2mqHandler = function () { if (window.v2readPrefs().theme === 'system') window.v2applyPrefs(); };
      if (v2mq.addEventListener) v2mq.addEventListener('change', v2mqHandler); else if (v2mq.addListener) v2mq.addListener(v2mqHandler);
    }
  } catch (e) {}
  if (document.querySelector('.v2card')) window.v2applyPrefs();
})();

/* v2 quick browse: 评分 / 热门 / 推荐 / 随机 + 排序 select (original-style toolbar) */
(function () {
  var css = [
    '.v2quick{display:flex;align-items:center;gap:6px;margin-left:2px;flex-wrap:nowrap}',
    '.v2qq{height:38px;padding:0 13px;border-radius:999px;border:1px solid #262832;background:#14161b;color:#d5d5dc;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap;font-family:inherit}',
    '.v2qq:hover{border-color:#3a3d4a;color:#fff}',
    '.v2qq.on{border-color:#ff5c7a;color:#ff5c7a;background:rgba(255,92,122,.12)}',
    '@media(max-width:1280px){.v2quick{display:none}}'
  ].join('\n');
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var head = document.querySelector('.ssr-head'); if (!head) return;
  var wrap = head.querySelector('.v2sort'); var sel = wrap && wrap.querySelector('select');
  if (sel) {
    sel.setAttribute('onchange', 'v2sortCards(this.value)');
    var vals = ['rank', 'score', 'hot', 'date', 'added', 'size', 'code'];
    for (var i = 0; i < sel.options.length; i++) sel.options[i].value = vals[i] || ('v' + i);
  }
  var q = document.createElement('div'); q.className = 'v2quick';
  q.innerHTML = '<button type="button" class="v2qq" data-q="score" onclick="v2quick(this)" title="按评分排序">评分</button>' +
    '<button type="button" class="v2qq" data-q="hot" onclick="v2quick(this)" title="按热度排序">热门</button>' +
    '<button type="button" class="v2qq" data-q="recommend" onclick="v2quick(this)" title="恢复原站推荐顺序">推荐</button>' +
    '<button type="button" class="v2qq" data-q="random" onclick="v2quick(this)" title="随机排序">随机</button>' +
    '<button type="button" class="v2qq" data-q="filter" onclick="v2quick(this)" title="筛选">筛选</button>' +
    '<button type="button" class="v2qq" data-q="multi" onclick="v2quick(this)" title="多选（开发中）">多选</button>';
  if (wrap && wrap.parentNode) wrap.parentNode.insertBefore(q, wrap); else head.appendChild(q);
  window.v2quick = function (btn) {
    var k = btn && btn.dataset ? btn.dataset.q : '';
    if (k === 'filter') { var fi = document.querySelector('.v2side-filter'); if (fi) { fi.focus(); fi.scrollIntoView({ block: 'center' }); } if (window.toast) toast('在左侧「筛选女优…」或上方搜索框查找作品'); return; }
    if (k === 'multi') { if (window.toast) toast('多选批量操作还在开发中，先用搜索 / 左侧女优筛选'); return; }
    if (k === 'score' || k === 'hot' || k === 'random') window.v2sortCards(k);
    else if (k === 'recommend') window.v2sortCards('rank');
    document.querySelectorAll('.v2qq').forEach(function (b) { b.classList.toggle('on', b === btn); });
    if (sel) { var map = { score: 'score', hot: 'hot', recommend: 'rank', random: 'rank' }; if (map[k]) sel.value = map[k]; }
  };
  window.v2sortCards = function (mode) {
    var grid = document.getElementById('grid'); if (!grid) return;
    var cards = Array.prototype.slice.call(grid.querySelectorAll('.v2card')); if (cards.length < 2) return;
    if (!window.__v2orig || window.__v2orig.length !== cards.length) {
      window.__v2orig = cards.slice(); window.__v2rank = new Map();
      for (var i = 0; i < cards.length; i++) window.__v2rank.set(cards[i], i);
    }
    var num = function (c, k) { return parseFloat(c.dataset[k]) || 0; };
    if (mode === 'rank') cards.sort(function (a, b) { return window.__v2rank.get(a) - window.__v2rank.get(b); });
    else if (mode === 'score') cards.sort(function (a, b) { return num(b, 'score') - num(a, 'score') || num(b, 'votes') - num(a, 'votes'); });
    else if (mode === 'hot') cards.sort(function (a, b) { return num(b, 'votes') - num(a, 'votes') || num(b, 'score') - num(a, 'score'); });
    else if (mode === 'date') cards.sort(function (a, b) { return (b.dataset.date || '').localeCompare(a.dataset.date || ''); });
    else if (mode === 'added') cards.sort(function (a, b) { return num(b, 'added') - num(a, 'added'); });
    else if (mode === 'size') cards.sort(function (a, b) { return num(b, 'size') - num(a, 'size'); });
    else if (mode === 'code') cards.sort(function (a, b) { return (a.dataset.code || '').localeCompare(b.dataset.code || ''); });
    else if (mode === 'random') { for (var i2 = cards.length - 1; i2 > 0; i2--) { var j = Math.floor(Math.random() * (i2 + 1)); var t = cards[i2]; cards[i2] = cards[j]; cards[j] = t; } }
    var frag = document.createDocumentFragment();
    cards.forEach(function (c) { frag.appendChild(c); });
    grid.appendChild(frag);
    if (window.__v2state) window.__v2state.page = 1;
    if (window.__v2apply) window.__v2apply();
    if (window.toast && (mode === 'score' || mode === 'hot' || mode === 'random')) toast(({ score: '评分', hot: '热门', random: '随机' }[mode] || '排序') + '：已重新排序');
  };
})();
