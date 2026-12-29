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
      '<button class="v2tn v2tn-round v2tn-pink" type="button" title="更新日志" onclick="v2openChangelog(event)">' + mega + '</button>' +
      '<button class="v2tn v2tn-round" type="button" title="外观与偏好" onclick="v2openPrefs(event)">' + gear + '</button>' +
      '<span class="v2tn v2tn-static" title="语言">' + globe + '<span>简体中文</span><b>▾</b></span>' +
      '<button class="v2tn v2tn-round" type="button" title="个人中心" onclick="v2openAccount(event)">' + user + '</button>';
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
  var CHANGELOG = [
    {ver:'2026-12-27', items:[
      ['新特性','筛选「资源」页签新增「单体作品」，可一键只看单个女优参演的作品'],
      ['新特性','搜索未收录的番号时，空结果页可直接一键加入「期待」并随时查看'],
      ['新特性','贡献值新增公开片单、优质评论、连续签到与完善账号加分项，提升账号等级途径更丰富'],
      ['新特性','下载设置新增「同时下载字幕到同级目录」，使用 115、aria2 或 CloudDrive2 下载带中文字幕的作品时会自动保存字幕到同一目录（需升级 Tampermonkey 脚本至最新版）'],
      ['重构优化','屏蔽女优现在仅隐藏其单体作品，多人合演作品不再被隐藏'],
      ['重构优化','期待列表数量较多时，检查作品上架状态更稳定顺畅'],
      ['修复问题','修复从影片详情页返回列表时会重新加载或短暂闪烁的问题，现在可直接保留原浏览位置'],
      ['修复问题','修复收藏女优较多时展开列表容易卡顿的问题']
    ]},
    {ver:'2026-12-23', items:[
      ['新特性','筛选新增「日期」分页，支持快捷区间、日历点选单日或日期范围以及按月按年快速跳转'],
      ['新特性','下载设置新增「标记」选项并置于首位，设为默认后点击下载仅在本地标记为已下载'],
      ['新特性','个人中心新增「账号等级」与贡献值统计，可通过提交资源、资源反馈与每日签到累积升级']
    ]},
    {ver:'2026-12-22', items:[
      ['新特性','新增「期待」功能，可添加想等上架的番号，入库后会显示数字提醒并支持跨设备同步'],
      ['新特性','左侧点「收藏」可一键查看全部收藏女优的作品，右侧按钮单独控制展开或收起'],
      ['新特性','收藏页支持按添加顺序排序，默认优先展示最近收藏的作品'],
      ['新特性','主列表与详情页相似区新增「不感兴趣」，设置里可随时清空记录'],
      ['新特性','存在多个资源的影片点下载前会弹窗供选择，也可勾选不再提醒'],
      ['重构优化','全站「想看」统一更名为「收藏」，与左侧收藏女优保持一致'],
      ['重构优化','隐藏已下载与隐藏收藏设置现在在片单内同样生效，女优页点筛选会保留当前女优条件'],
      ['修复问题','修复移动端短提示框会把番号换行断开的问题'],
      ['修复问题','修复移动端打开筛选弹窗时自动弹出键盘遮挡选项的问题']
    ]}
  ];
  (function () {
    var s = document.createElement('style');
    s.textContent = '.v2chg-overlay{position:fixed;inset:0;z-index:9600;background:rgba(0,0,0,.68);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px}' +
      '.v2chg-box{width:min(468px,100%);max-height:86vh;overflow:auto;background:#1a1c22;border:1px solid #2c2f38;border-radius:16px;color:#ececf0;padding:18px 20px 20px;box-shadow:0 24px 80px rgba(0,0,0,.62);font-family:inherit}' +
      '.v2chg-head{display:flex;align-items:center;gap:9px;margin-bottom:16px}' +
      '.v2chg-head h2{font-size:16px;margin:0;font-weight:700;color:#f2f2f5;flex:1}' +
      '.v2chg-ic{color:#ff6b86;display:inline-flex}' +
      '.v2chg-x{width:30px;height:30px;border-radius:50%;border:1px solid #3b3e49;background:transparent;color:#b9bcc7;font-size:20px;line-height:1;cursor:pointer}' +
      '.v2chg-x:hover{color:#fff;border-color:#777}' +
      '.v2chg-rel{margin:0 0 20px}' +
      '.v2chg-rel h3{display:flex;align-items:center;gap:8px;font-size:13px;margin:0 0 9px;color:#e5e5ea}' +
      '.v2chg-rel h3 .v2chg-new{font-size:10px;padding:2px 6px;border-radius:999px;background:#5b2330;color:#ff8096;font-weight:600}' +
      '.v2chg-rel ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}' +
      '.v2chg-rel li{display:flex;align-items:flex-start;gap:8px;font-size:12.5px;line-height:1.65;color:#cfd0d8}' +
      '.v2chg-pill{flex:none;font-size:10.5px;line-height:1.8;padding:0 7px;border-radius:6px;margin-top:1px;font-weight:600}' +
      '.v2chg-pill.feat{background:#3a2230;color:#ff8ca0}' +
      '.v2chg-pill.opt{background:#1e2d3b;color:#77b9ef}' +
      '.v2chg-pill.fix{background:#16332b;color:#6cd2ae}' +
      '.v2chg-foot{font-size:11px;color:#7d808b;text-align:center;padding-top:2px}' +
      'html[data-theme="light"] .v2chg-box{background:#fff;color:#222;border-color:#e3e5ea}' +
      'html[data-theme="light"] .v2chg-head h2{color:#1a1a1e}' +
      'html[data-theme="light"] .v2chg-rel h3{color:#222}' +
      'html[data-theme="light"] .v2chg-rel li{color:#444}' +
      'html[data-theme="light"] .v2chg-x{color:#555;border-color:#d5d8df}';
    document.head.appendChild(s);
    window.v2openChangelog = function (ev) {
      if (ev) { ev.preventDefault(); ev.stopPropagation(); }
      var old = document.getElementById('v2chgWrap');
      if (old) { old.remove(); return; }
      var wrap = document.createElement('div');
      wrap.id = 'v2chgWrap'; wrap.className = 'v2chg-overlay';
      wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', '更新日志');
      var h = '<div class="v2chg-box"><div class="v2chg-head"><span class="v2chg-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg></span><h2>更新日志</h2><button class="v2chg-x" type="button" aria-label="关闭">×</button></div>';
      CHANGELOG.forEach(function (r, i) {
        h += '<section class="v2chg-rel"><h3>' + r.ver + (i === 0 ? ' <span class="v2chg-new">最新</span>' : '') + '</h3><ul>';
        r.items.forEach(function (it) {
          var cl = it[0] === '新特性' ? 'feat' : (it[0] === '重构优化' ? 'opt' : 'fix');
          h += '<li><span class="v2chg-pill ' + cl + '">' + it[0] + '</span><span>' + it[1] + '</span></li>';
        });
        h += '</ul></section>';
      });
      h += '<div class="v2chg-foot">更新日志同步自原站公开版本；共 ' + CHANGELOG.reduce(function (n, r) { return n + r.items.length; }, 0) + ' 条 · 3 个版本</div></div>';
      wrap.innerHTML = h;
      function close() { wrap.remove(); window.removeEventListener('keydown', onkey); }
      function onkey(e) { if (e.key === 'Escape') close(); }
      wrap.addEventListener('click', function (e) { if (e.target === wrap || (e.target.closest && e.target.closest('.v2chg-x'))) close(); });
      window.addEventListener('keydown', onkey);
      document.body.appendChild(wrap);
    };
  })();
  (function () {
    var s = document.createElement('style');
    s.textContent = '.v2acct{width:min(380px,100%)!important;padding-top:20px}' +
      '.v2acct-h{display:flex;align-items:center;justify-content:space-between;margin-bottom:15px}' +
      '.v2acct-h h2{font-size:16px;margin:0;font-weight:700;color:#f2f2f5}' +
      '.v2acct-tabs{display:flex;gap:4px;background:#14161b;border-radius:999px;padding:4px;margin-bottom:16px}' +
      '.v2acct-tab{flex:1;border:0;background:transparent;color:#aeb1bb;padding:8px 0;border-radius:999px;font-size:13px;cursor:pointer}' +
      '.v2acct-tab.on{background:#2b2e37;color:#fff;font-weight:600}' +
      '.v2acct-pane{display:flex;flex-direction:column;gap:10px}' +
      '.v2acct-f{display:flex;flex-direction:column;gap:5px;font-size:12px;color:#b6b9c3}' +
      '.v2acct-f input{height:40px;border-radius:10px;border:1px solid #343742;background:#111319;color:#e8e8ed;padding:0 12px;font-family:inherit;font-size:13px;outline:none}' +
      '.v2acct-f input:focus{border-color:#4b7dff}' +
      '.v2acct-lbl{display:flex;justify-content:space-between;align-items:center}' +
      '.v2acct-lbl span{color:#6d95ff;font-size:11.5px}' +
      '.v2acct-hint{font-size:11.5px;color:#868995;margin:0}' +
      '.v2acct-btn{height:40px;border-radius:10px;border:0;background:#3f6fff;color:#fff;font-weight:700;font-size:13px;cursor:pointer;margin-top:5px}' +
      '.v2acct-btn:hover{background:#5683ff}' +
      '.v2acct-foot{font-size:11px;line-height:1.6;color:#858894;border-top:1px solid #2b2e37;margin-top:16px;padding-top:12px}' +
      '.v2acct-foot a{color:#7b9dff}' +
      'html[data-theme="light"] .v2acct-h h2{color:#1a1a1e}' +
      'html[data-theme="light"] .v2acct-tabs{background:#eef0f4}' +
      'html[data-theme="light"] .v2acct-tab.on{background:#fff;color:#111;box-shadow:0 1px 3px rgba(0,0,0,.12)}' +
      'html[data-theme="light"] .v2acct-f input{background:#fff;border-color:#d8dbe3;color:#222}' +
      'html[data-theme="light"] .v2acct-foot{border-color:#e1e3e9;color:#777}';
    document.head.appendChild(s);
    var panes = {
      login: '<label class="v2acct-f">邮箱<input type="email" autocomplete="email" placeholder="name@example.com"></label>' +
        '<label class="v2acct-f"><span class="v2acct-lbl">密码<span>忘记密码?</span></span><input type="password" autocomplete="current-password" placeholder="输入密码"></label>' +
        '<button class="v2acct-btn" type="button" onclick="v2acctSubmit(event)">登录</button>',
      register: '<label class="v2acct-f">邮箱<input type="email" autocomplete="email" placeholder="name@example.com"></label>' +
        '<label class="v2acct-f">密码<input type="password" autocomplete="new-password" placeholder="设置 8 位以上密码"></label>' +
        '<label class="v2acct-f">确认密码<input type="password" autocomplete="new-password" placeholder="再次输入密码"></label>' +
        '<button class="v2acct-btn" type="button" onclick="v2acctSubmit(event)">注册</button>',
      recovery: '<label class="v2acct-f"><input name="recovery" autocomplete="off" placeholder="xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xx"></label>' +
        '<p class="v2acct-hint">使用恢复码，自动合并本机或云端数据</p>' +
        '<button class="v2acct-btn" type="button" onclick="v2acctSubmit(event)">使用</button>'
    };
    window.v2acctTab = function (btn, k) {
      document.querySelectorAll('.v2acct-tab').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === k); });
      document.querySelectorAll('.v2acct-pane').forEach(function (p) { p.style.display = p.dataset.tab === k ? '' : 'none'; });
    };
    window.v2acctSubmit = function (e) {
      if (e) e.preventDefault();
      if (window.toast) toast('本站是镜像：不保存账号密码。登录 / 注册请前往原站 ltxlib.dpdns.org');
    };
    window.v2openAccount = function (ev) {
      if (ev) { ev.preventDefault(); ev.stopPropagation(); }
      var old = document.getElementById('v2acctWrap');
      if (old) { old.remove(); return; }
      var oldc = document.getElementById('v2chgWrap'); if (oldc) oldc.remove();
      var wrap = document.createElement('div');
      wrap.id = 'v2acctWrap'; wrap.className = 'v2chg-overlay';
      wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', '个人中心');
      var h = '<div class="v2chg-box v2acct"><div class="v2acct-h"><h2>个人中心</h2><button class="v2chg-x v2acct-x" type="button" aria-label="关闭">×</button></div>' +
        '<div class="v2acct-tabs"><button class="v2acct-tab on" type="button" data-tab="login" onclick="v2acctTab(this,\'login\')">登录</button>' +
        '<button class="v2acct-tab" type="button" data-tab="register" onclick="v2acctTab(this,\'register\')">注册</button>' +
        '<button class="v2acct-tab" type="button" data-tab="recovery" onclick="v2acctTab(this,\'recovery\')">恢复码</button></div>';
      Object.keys(panes).forEach(function (k) {
        h += '<div class="v2acct-pane" data-tab="' + k + '"' + (k === 'login' ? '' : ' style="display:none"') + '>' + panes[k] + '</div>';
      });
      h += '<div class="v2acct-foot">原站账号接入 Cloudflare 验证，本镜像不保存邮箱密码；登录、注册、恢复码与跨设备同步请前往 <a href="https://ltxlib.dpdns.org/" target="_blank" rel="noopener">ltxlib.dpdns.org</a>。</div></div>';
      wrap.innerHTML = h;
      function close() { wrap.remove(); window.removeEventListener('keydown', onkey); }
      function onkey(e) { if (e.key === 'Escape') close(); }
      wrap.addEventListener('click', function (e) { if (e.target === wrap || (e.target.closest && e.target.closest('.v2acct-x'))) close(); });
      window.addEventListener('keydown', onkey);
      document.body.appendChild(wrap);
    };
  })();
})();
