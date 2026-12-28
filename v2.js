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
      arr.sort(function (a, b) { return (b.score || 0) - (a.score || 0) || (b.votes || 0) - (a.votes || 0); });
      var grid = document.getElementById('grid');
      if (!grid) return;
      grid.innerHTML = arr.map(cardHtml).join('');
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
})();
