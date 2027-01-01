/* HLS 角标桥接脚本（首页专用）
 *
 * 背景：首页 / 由 Vue 主应用（assets/index-*.js + core-*.js）渲染，那套产物
 * 完全不认识 linkType=m3u8：
 *   - 封面不区分类型，需要补角标
 *   - 复制按钮把未知类型兜底成「复制 磁力」，而 m3u8 条目的 link 在公开 chunk
 *     里本来就是空的（直链只在 catalog 里），点了复制不到任何东西
 *
 * 所以这里做两件事：
 *   1. 给 m3u8 卡片的封面补一个青色 HLS 角标
 *   2. 接管卡片上的「复制」按钮，改走 /api/m3u8 拿真实直链再写剪贴板
 *
 * Vue 会反复重渲染列表，所以用 MutationObserver 持续补挂，已处理过的元素靠
 * 自身标记跳过。
 */
(function () {
  var BADGE = 'v2hls-badge';
  var STYLE_ID = 'v2hls-badge-style';
  var codes = null;
  var timer = 0;

  function norm(v) {
    return String(v == null ? '' : v).trim().toUpperCase();
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = '.' + BADGE +
      '{position:absolute;right:8px;bottom:32px;z-index:3;padding:1px 6px;' +
      'border-radius:4px;font-size:10px;font-weight:600;line-height:16px;' +
      'background:rgba(6,182,212,.92);color:#fff;letter-spacing:.02em;' +
      'pointer-events:none}';
    (document.head || document.documentElement).appendChild(s);
  }

  /** 从卡片上取番号：优先 data-code，其次卡片内带 data-code 或 .code 的子元素。 */
  function readCode(el) {
    var c = el.getAttribute('data-code');
    if (c) return norm(c);
    var n = el.querySelector('[data-code], .code, .v2code');
    if (n) {
      var v = n.getAttribute('data-code');
      return norm(v || n.textContent);
    }
    return '';
  }

  /** 写剪贴板，优先 Clipboard API，失败退回 execCommand。 */
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () {
        return legacyCopy(text);
      });
    }
    return legacyCopy(text);
  }

  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        ok ? resolve() : reject(new Error('copy failed'));
      } catch (e) {
        reject(e);
      }
    });
  }

  /** 复位文案：结果提示停留 5 秒后回到常态。 */
  function restoreLater(btn, label) {
    window.setTimeout(function () {
      btn.textContent = label;
    }, 5000);
  }

  /** 点按钮后立刻进入「获取中…」，并一直保持到请求真正返回。
   *
   * 不能像之前那样用固定 1.6 秒自动复位：这条链路拉一次 catalog 可能要十几秒，
   * 复位会先于结果发生，看起来就是"点了没反应"。
   */
  function copyM3u8(code, btn, label) {
    btn.textContent = '获取中…';
    var settled = false;
    var guard = window.setTimeout(function () {
      if (settled) return;
      settled = true;
      btn.textContent = '请求超时，重试';
      restoreLater(btn, label);
    }, 60000);

    function finish(text) {
      if (settled) return;
      settled = true;
      window.clearTimeout(guard);
      btn.textContent = text;
      restoreLater(btn, label);
    }

    fetch('/api/m3u8?code=' + encodeURIComponent(code), { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !j.link) return finish('暂无 m3u8 直链');
        return copyText(j.link).then(function () {
          finish('已复制 m3u8');
        });
      })
      .catch(function () {
        finish('获取失败，重试');
      });
  }

  /** 把 m3u8 卡片里那个「复制 …」按钮换成走 /api/m3u8 的版本。
   *
   * 监听挂在卡片本身而不是按钮上：Vue 在自己的按钮上绑了 click（注册更早），
   * 同元素上 stopPropagation 拦不住它。捕获阶段在祖先节点先拦下，才能真正接管，
   * 否则 Vue 会先把空的 link 复制一遍。
   */
  function patchCopy(el, code) {
    if (!el.__v2hlsDelegated) {
      el.__v2hlsDelegated = true;
      el.addEventListener('click', function (ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
        if (!b || !b.__v2hlsCode) return;
        ev.preventDefault();
        ev.stopPropagation();
        copyM3u8(b.__v2hlsCode, b, b.__v2hlsLabel || b.textContent);
      }, true);
    }
    var btns = el.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      if (b.__v2hlsCode) continue;
      var t = (b.textContent || '').trim();
      if (t.indexOf('复制') !== 0) continue;
      var cut = t.indexOf('·');
      var suffix = cut >= 0 ? ' ' + t.slice(cut).trim() : '';
      var label = '✎ 复制 m3u8' + suffix;
      b.textContent = label;
      b.title = '复制 m3u8 流媒体直链';
      b.setAttribute('aria-label', '复制 ' + code + ' 的 m3u8 直链');
      b.__v2hlsCode = code;
      b.__v2hlsLabel = label;
    }
  }

  function tag() {
    if (!codes) return;
    var nodes = document.querySelectorAll('[data-code], .card, article');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var code = readCode(el);
      if (!code || !codes.has(code)) continue;
      if (!el.querySelector('.' + BADGE)) {
        var cover = el.querySelector('.cover');
        if (cover) {
          // 角标是 absolute，父容器不是定位元素时会飞到页面角落
          try {
            if (window.getComputedStyle(cover).position === 'static') {
              cover.style.position = 'relative';
            }
          } catch (e) {}
          var b = document.createElement('span');
          b.className = BADGE;
          b.title = 'HLS 流媒体资源，可在线播放';
          b.setAttribute('aria-label', 'HLS 流媒体资源');
          b.textContent = 'HLS';
          cover.appendChild(b);
        }
      }
      patchCopy(el, code);
    }
  }

  function schedule() {
    if (timer) return;
    timer = window.setTimeout(function () {
      timer = 0;
      tag();
    }, 120);
  }

  function start() {
    injectStyle();
    tag();
    var root = document.getElementById('app') || document.body;
    if (!root) return;
    try {
      new MutationObserver(schedule).observe(root, { childList: true, subtree: true });
    } catch (e) {}
  }

  try {
    fetch('/api/hls-codes', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !Array.isArray(j.codes) || !j.codes.length) return;
        var set = {};
        for (var i = 0; i < j.codes.length; i++) set[norm(j.codes[i])] = 1;
        codes = { has: function (k) { return set[k] === 1; } };
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', start);
        } else {
          start();
        }
      })
      .catch(function () {});
  } catch (e) {}
})();
