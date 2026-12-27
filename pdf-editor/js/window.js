/* PDF Studio — custom window controls for the Windows desktop app */
(function () {
  'use strict';

  function getApi() {
    return (window.pywebview && window.pywebview.api) || null;
  }

  function wire(api) {
    const minBtn = document.getElementById('win-min');
    const maxBtn = document.getElementById('win-max');
    const closeBtn = document.getElementById('win-close');
    const maxUse = maxBtn && maxBtn.querySelector('use');
    let maximized = false;

    function setMaximized(value) {
      maximized = !!value;
      document.body.classList.toggle('win-maximized', maximized);
      if (maxUse) maxUse.setAttribute('href', maximized ? '#i-restore' : '#i-max');
      if (maxBtn) {
        const label = maximized ? 'Restore' : 'Maximize';
        maxBtn.title = label;
        maxBtn.setAttribute('aria-label', label);
      }
    }

    function refresh() {
      if (typeof api.is_maximized !== 'function') return;
      Promise.resolve(api.is_maximized()).then(setMaximized).catch(() => {});
    }

    function toggleMaximize() {
      Promise.resolve(api.toggle_maximize()).then(setMaximized).catch(refresh);
    }

    if (minBtn) minBtn.addEventListener('click', () => { Promise.resolve(api.minimize()).catch(() => {}); });
    if (maxBtn) maxBtn.addEventListener('click', toggleMaximize);
    if (closeBtn) closeBtn.addEventListener('click', () => { Promise.resolve(api.close()).catch(() => {}); });

    const resizeTop = document.getElementById('win-resize-top');
    if (resizeTop) {
      resizeTop.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        Promise.resolve(api.start_resize('top')).catch(() => {});
      });
    }

    document.querySelectorAll('.pywebview-drag-region').forEach((region) => {
      region.addEventListener('dblclick', (e) => {
        if (e.target.closest('button, input, select, a')) return;
        toggleMaximize();
      });
      // pywebview drags the window on mousedown; don't move a maximized window.
      region.addEventListener('mousedown', (e) => {
        if (maximized && e.button === 0) e.stopPropagation();
      }, true);
    });

    let timer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 120);
    });
    refresh();
  }

  function init() {
    const api = getApi();
    if (!api || typeof api.custom_titlebar !== 'function') return;
    Promise.resolve(api.custom_titlebar()).then((ok) => {
      if (!ok) return;
      document.body.classList.add('native-window');
      wire(api);
    }).catch(() => {});
  }

  if (getApi()) init();
  else window.addEventListener('pywebviewready', init);
})();
