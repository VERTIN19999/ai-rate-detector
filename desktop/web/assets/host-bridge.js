/*
 * 文镜桌面版 · C# 原生宿主桥接
 * 把桌面窗口控制调用映射到 WebView2 的 postMessage，并模拟一套最小化的
 * window.pywebview.api 接口，供 desktop.js 复用。普通浏览器中不生效。
 */
(function () {
  'use strict';
  var wv = window.chrome && window.chrome.webview;
  if (!wv) return;

  var pending = {};
  var seq = 0;

  function fire(method, args) {
    try { wv.postMessage({ __wenjing: true, method: method, args: args || [] }); } catch (e) { /* ignore */ }
  }
  function call(method, args) {
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      pending[id] = { resolve: resolve, reject: reject };
      try {
        wv.postMessage({ __wenjing: true, id: id, method: method, args: args || [] });
      } catch (e) {
        delete pending[id];
        reject(e);
      }
    });
  }

  wv.addEventListener('message', function (ev) {
    var m = ev.data;
    if (!m || m.__wenjing !== true) return;
    if (m.event === 'state') {
      try { window.dispatchEvent(new CustomEvent('wenjing-state', { detail: m })); } catch (e) { /* ignore */ }
      return;
    }
    if (m.id && pending[m.id]) {
      var p = pending[m.id];
      delete pending[m.id];
      if (m.error) p.reject(new Error(String(m.error)));
      else p.resolve(m.result);
    }
  });

  window.pywebview = {
    api: {
      minimize: function () { return call('minimize', []); },
      close: function () { return call('close', []); },
      is_maximized: function () { return call('is_maximized', []); },
      toggle_maximize: function () { return call('toggle_maximize', []); },
      resize_window: function (w, h, fix) { return call('resize_window', [w, h, fix || '']); },
      drag_begin: function () { fire('drag_begin', []); },
      drag_move: function () { fire('drag_move', []); },
      drag_end: function () { fire('drag_end', []); }
    }
  };

  // 兼容 desktop.js 的启动事件监听
  setTimeout(function () {
    try { window.dispatchEvent(new Event('pywebviewready')); } catch (e) { /* ignore */ }
  }, 0);
})();
