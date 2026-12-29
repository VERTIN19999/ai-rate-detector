/*
 * 文镜桌面版 · 窗口边框 / 自定义标题栏交互
 * 仅在桌面版 index.html 中加载，网页版不加载。
 *  - 把原网页顶栏右侧的 隐私提示 / 原理与边界 / 主题切换 移入自定义标题栏
 *  - 无边框窗口：最小化 / 最大化（工作区，不遮任务栏）/ 还原 / 关闭
 *  - 8 向边缘拖拽缩放（通过 pywebview JS API 调用 Python 端）
 */
(function () {
  'use strict';

  function desktopApi() {
    try {
      return (window.pywebview && window.pywebview.api) ? window.pywebview.api : null;
    } catch (e) {
      return null;
    }
  }

  // ---------- 1. 把网页顶栏工具节点移入窗口标题栏（保留原事件监听与 id） ----------
  function moveTopbarUtility() {
    const utility = document.getElementById('winUtility');
    const right = document.querySelector('.topbar-right');
    if (!utility || !right) return;
    Array.from(right.children).forEach(node => {
      if (node.nodeType === 1) utility.appendChild(node);
    });
  }
  moveTopbarUtility();

  // 标题栏在顶部时完全透明、融入纸面；页面滚动后再浮起成毛玻璃条
  const titlebar = document.getElementById('winTitlebar');
  function syncTitlebarScroll() {
    if (!titlebar) return;
    const y = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
    titlebar.classList.toggle('is-scrolled', y > 6);
  }
  window.addEventListener('scroll', syncTitlebarScroll, { passive: true });
  window.addEventListener('resize', syncTitlebarScroll);
  syncTitlebarScroll();

  // 标题栏更紧凑的隐私文案（完整说明保留在 title 中）
  const privacyText = document.querySelector('.win-utility .privacy-text');
  if (privacyText) {
    privacyText.textContent = '本地处理 · 不上传';
    const pill = privacyText.closest('.privacy-pill');
    if (pill) pill.title = '本地引擎完全离线运行；只有切换到外部 API 时，文本才会发送给你选择的服务商。';
  }

  // ---------- 2. 窗口控制 ----------
  const root = document.documentElement;
  const maxBtn = document.getElementById('winMaxBtn');
  const minBtn = document.getElementById('winMinBtn');
  const closeBtn = document.getElementById('winCloseBtn');
  const dragRegion = document.getElementById('winDrag');
  let maximized = false;

  function updateMaxUI(state) {
    maximized = !!state;
    root.classList.toggle('is-maximized', maximized);
    if (maxBtn) {
      const label = maximized ? '还原' : '最大化';
      maxBtn.setAttribute('aria-label', label);
      maxBtn.setAttribute('title', label);
    }
  }

  function syncMaxState(api) {
    const a = api || desktopApi();
    if (!a || typeof a.is_maximized !== 'function') return;
    try {
      Promise.resolve(a.is_maximized()).then(updateMaxUI).catch(() => {});
    } catch (e) { /* ignore */ }
  }

  function toggleMaximize() {
    const api = desktopApi();
    if (!api || typeof api.toggle_maximize !== 'function') return;
    try {
      Promise.resolve(api.toggle_maximize()).then(updateMaxUI).catch(() => {});
    } catch (e) { /* ignore */ }
  }

  if (minBtn) {
    minBtn.addEventListener('click', () => {
      const api = desktopApi();
      if (api && typeof api.minimize === 'function') {
        try { Promise.resolve(api.minimize()).catch(() => {}); } catch (e) { /* ignore */ }
      }
    });
  }
  if (maxBtn) maxBtn.addEventListener('click', toggleMaximize);
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      const api = desktopApi();
      if (api && typeof api.close === 'function') {
        try { Promise.resolve(api.close()).catch(() => {}); } catch (e) { /* ignore */ }
      }
    });
  }
  if (dragRegion) {
    dragRegion.addEventListener('dblclick', (e) => {
      // 双击标题栏空白处最大化 / 还原（双击按钮不触发）
      if (e.target.closest('button')) return;
      toggleMaximize();
    });
  }

  // C# WebView2 宿主：窗口拖动（由宿主用 GetCursorPos 计算位移，DPI 安全）
  function initHostWindowDrag() {
    const hasWebViewHost = !!(window.chrome && window.chrome.webview);
    if (!dragRegion || !hasWebViewHost) return;
    window.addEventListener('wenjing-state', function (e) {
      if (e.detail && typeof e.detail.maximized === 'boolean') updateMaxUI(e.detail.maximized);
    });
    dragRegion.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || (e.target && e.target.closest && e.target.closest('button')) || maximized) return;
      const api = desktopApi();
      if (!api || typeof api.drag_begin !== 'function') return;
      e.preventDefault();
      let dragging = true;
      let raf = 0;
      try { api.drag_begin(); } catch (err) { /* ignore */ }
      const onMove = function () {
        if (!dragging || raf) return;
        // 每帧最多发一次 drag_move，避免高刷新率鼠标把 WebView2 消息队列打满
        raf = requestAnimationFrame(function () {
          raf = 0;
          if (!dragging) return;
          try { api.drag_move(); } catch (err) { /* ignore */ }
        });
      };
      const onUp = function () {
        if (!dragging) return;
        dragging = false;
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        try { api.drag_end(); } catch (err) { /* ignore */ }
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('blur', onUp);
        document.body.classList.remove('is-window-dragging');
      };
      document.body.classList.add('is-window-dragging');
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      window.addEventListener('blur', onUp);
    });
  }
  initHostWindowDrag();

  // pywebview 注入的 JS API 稍后才就绪；事件 + 轮询双保险
  let apiWaitTries = 0;
  function waitForApi() {
    const api = desktopApi();
    if (api) { syncMaxState(api); return; }
    if (apiWaitTries++ < 60) setTimeout(waitForApi, 120);
  }
  waitForApi();
  window.addEventListener('pywebviewready', () => syncMaxState());

  // ---------- 3. 8 向边缘缩放 ----------
  const MIN_W = 980;
  const MIN_H = 640;
  function initResizeHandles() {
    document.querySelectorAll('.win-resize').forEach(handle => {
      handle.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || maximized) return;
        const api = desktopApi();
        if (!api || typeof api.resize_window !== 'function') return;
        e.preventDefault();
        e.stopPropagation();
        const dir = handle.dataset.resize || '';
        const startX = e.screenX;
        const startY = e.screenY;
        const startW = Math.max(1, window.innerWidth);
        const startH = Math.max(1, window.innerHeight);
        let raf = null;
        let lastEvent = null;
        let finished = false;

        const apply = () => {
          raf = null;
          if (finished || !lastEvent) return;
          const dx = lastEvent.screenX - startX;
          const dy = lastEvent.screenY - startY;
          let w = startW;
          let h = startH;
          const fix = [];
          if (dir.indexOf('e') !== -1) w = Math.max(MIN_W, startW + dx);
          if (dir.indexOf('s') !== -1) h = Math.max(MIN_H, startH + dy);
          if (dir.indexOf('w') !== -1) { w = Math.max(MIN_W, startW - dx); fix.push('east'); }
          if (dir.indexOf('n') !== -1) { h = Math.max(MIN_H, startH - dy); fix.push('south'); }
          try {
            Promise.resolve(api.resize_window(Math.round(w), Math.round(h), fix.join('+'))).catch(() => {});
          } catch (err) { /* ignore */ }
        };
        const onMove = (ev) => {
          lastEvent = ev;
          if (!raf) raf = requestAnimationFrame(apply);
        };
        const onUp = () => {
          finished = true;
          if (raf) cancelAnimationFrame(raf);
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          window.removeEventListener('blur', onUp);
          document.body.classList.remove('is-window-resizing');
        };
        document.body.classList.add('is-window-resizing');
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        window.addEventListener('blur', onUp);
      });
    });
  }
  initResizeHandles();

  // ---------- 4. 悬浮式滚动条（替代系统滚动条，自动淡入淡出，可拖动/点击轨道） ----------
  function initOverlayScrollbar() {
    const rail = document.getElementById('winScrollbar');
    const thumb = document.getElementById('winScrollThumb');
    if (!rail || !thumb) return;
    let hideTimer = null;
    let rafPending = false;
    let pendingForce = false;
    let dragging = false;
    let dragPointerId = null;
    let dragStartY = 0;
    let dragStartScroll = 0;
    let dragMetrics = null;

    function metrics() {
      const doc = document.documentElement;
      const clientH = window.innerHeight;
      const scrollH = Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0);
      const trackH = rail.clientHeight;
      const maxScroll = Math.max(0, scrollH - clientH);
      const rawThumb = trackH * (clientH / Math.max(scrollH, 1));
      const thumbH = Math.max(56, Math.min(trackH, Math.round(rawThumb)));
      return {
        clientH: clientH,
        scrollH: scrollH,
        trackH: trackH,
        maxScroll: maxScroll,
        thumbH: thumbH,
        maxThumbTop: Math.max(0, trackH - thumbH)
      };
    }

    function scrollToInstant(y) {
      // html { scroll-behavior: smooth } 会让拖动/点击轨道时每个事件都排一次平滑动画，产生明显拖尾和卡顿
      try { window.scrollTo({ top: y, left: 0, behavior: 'instant' }); }
      catch (e) { window.scrollTo(0, y); }
    }

    function flash(duration) {
      if (!rail.classList.contains('is-active')) return;
      rail.classList.add('is-visible');
      clearTimeout(hideTimer);
      hideTimer = setTimeout(function () {
        if (!dragging && !rail.matches(':hover')) rail.classList.remove('is-visible');
      }, duration || 1500);
    }

    function render(force) {
      const m = metrics();
      const active = m.maxScroll > 4 && m.trackH > 100;
      rail.classList.toggle('is-active', active);
      if (!active) {
        rail.classList.remove('is-visible');
        return;
      }
      thumb.style.height = m.thumbH + 'px';
      const y = m.maxScroll > 0 ? (window.scrollY / m.maxScroll) * m.maxThumbTop : 0;
      thumb.style.transform = 'translate3d(0,' + Math.max(0, Math.min(m.maxThumbTop, y)).toFixed(2) + 'px,0)';
      if (force) flash(1600);
    }

    function requestRender(force) {
      if (force) pendingForce = true;
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(function () {
        rafPending = false;
        const f = pendingForce;
        pendingForce = false;
        render(f);
      });
    }

    window.addEventListener('scroll', function () { requestRender(true); }, { passive: true });
    window.addEventListener('resize', function () { requestRender(true); });
    window.addEventListener('wheel', function () { flash(1400); }, { passive: true });

    if (typeof ResizeObserver !== 'undefined') {
      let roTimer = null;
      const ro = new ResizeObserver(function () {
        clearTimeout(roTimer);
        roTimer = setTimeout(function () { requestRender(false); }, 40);
      });
      try {
        ro.observe(document.body);
        const resultCard = document.getElementById('resultCard');
        if (resultCard) ro.observe(resultCard);
      } catch (e) { /* ignore */ }
    }

    rail.addEventListener('pointerenter', function () {
      if (!rail.classList.contains('is-active')) return;
      clearTimeout(hideTimer);
      rail.classList.add('is-visible');
    });
    rail.addEventListener('pointerleave', function () {
      if (dragging) return;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(function () {
        if (!rail.matches(':hover')) rail.classList.remove('is-visible');
      }, 380);
    });

    rail.addEventListener('pointerdown', function (ev) {
      if (!rail.classList.contains('is-active')) return;
      if (ev.button !== undefined && ev.button !== 0) return;
      ev.preventDefault();
      const m = metrics();
      if (m.maxScroll <= 0 || m.maxThumbTop <= 0) return;
      const railRect = rail.getBoundingClientRect();
      const onThumb = !!(ev.target && ev.target.closest && ev.target.closest('.win-scrollbar__thumb'));
      if (onThumb) {
        dragging = true;
        dragPointerId = ev.pointerId;
        dragStartY = ev.clientY;
        dragStartScroll = window.scrollY;
        dragMetrics = m;
        rail.classList.add('is-dragging', 'is-visible');
        clearTimeout(hideTimer);
        try { rail.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      } else {
        // 点击轨道空白处：让滑块跳到点击位置并滚动
        const y = ev.clientY - railRect.top;
        const targetThumbTop = Math.max(0, Math.min(m.maxThumbTop, y - m.thumbH / 2));
        scrollToInstant((targetThumbTop / m.maxThumbTop) * m.maxScroll);
        flash(900);
      }
    });

    rail.addEventListener('pointermove', function (ev) {
      if (!dragging || !dragMetrics) return;
      const dy = ev.clientY - dragStartY;
      const deltaScroll = (dy / dragMetrics.maxThumbTop) * dragMetrics.maxScroll;
      scrollToInstant(Math.max(0, Math.min(dragMetrics.maxScroll, dragStartScroll + deltaScroll)));
    });

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      rail.classList.remove('is-dragging');
      try { if (dragPointerId !== null) rail.releasePointerCapture(dragPointerId); } catch (e) { /* ignore */ }
      dragPointerId = null;
      dragMetrics = null;
      if (!rail.matches(':hover')) flash(900); else flash(1600);
    }
    rail.addEventListener('pointerup', endDrag);
    rail.addEventListener('pointercancel', endDrag);

    // 初次进入：等页面完成首帧布局后渲染，并短暂提示可滚动
    requestAnimationFrame(function () { requestRender(true); });
    setTimeout(function () { requestRender(true); }, 600);
  }
  initOverlayScrollbar();
})();
