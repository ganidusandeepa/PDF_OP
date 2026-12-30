/* PDF OP — UI glue: modals, tabs, menus, toolbar, panels, shortcuts */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, clamp, debounce, escapeHtml, fmtBytes } = PDFE;
  const state = PDFE.state;

  /* ---------- Modal ---------- */
  function modal(opts) {
    opts = opts || {};
    const root = $('#modal-root');
    const overlay = el('div', { class: 'modal-overlay' });
    const box = el('div', { class: 'modal ' + (opts.width || '') });
    const head = el('div', { class: 'modal-head' });
    if (opts.icon) head.appendChild(el('div', { class: 'modal-icon' }, svgIcon(opts.icon)));
    const titles = el('div', { style: { minWidth: '0' } });
    titles.appendChild(el('h2', { text: opts.title || '' }));
    if (opts.subtitle) titles.appendChild(el('div', { class: 'modal-sub', text: opts.subtitle }));
    head.appendChild(titles);
    const api = { el: box, overlay, body: null, footer: null, close: null };
    const closeBtn = el('button', { class: 'modal-close', title: 'Close (Esc)', onclick: () => api.close() }, svgIcon('close'));
    head.appendChild(closeBtn);
    box.appendChild(head);
    const body = el('div', { class: 'modal-body' });
    if (opts.body) body.appendChild(opts.body);
    box.appendChild(body);
    const footer = el('div', { class: 'modal-foot' });
    if (opts.footer) footer.appendChild(opts.footer);
    box.appendChild(footer);
    overlay.appendChild(box);
    root.appendChild(overlay);
    api.body = body;
    api.footer = footer;
    let closed = false;
    api.close = () => {
      if (closed) return;
      closed = true;
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
    };
    function onKey(e) {
      if (e.key === 'Escape') {
        const modals = $$('#modal-root .modal-overlay');
        if (modals.length && modals[modals.length - 1] === overlay) {
          e.stopPropagation();
          e.preventDefault();
          api.close();
        }
      }
    }
    overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) api.close(); });
    document.addEventListener('keydown', onKey, true);
    return api;
  }

  /* ---------- Tabs ---------- */
  function tabs(defs, activeId) {
    const wrap = el('div');
    const nav = el('div', { class: 'tabs' });
    const panes = el('div');
    const buttons = {};
    const paneMap = {};
    let current = activeId || (defs[0] && defs[0].id);
    const listeners = [];
    const setActive = (id) => {
      current = id;
      Object.entries(buttons).forEach(([k, b]) => b.classList.toggle('active', k === id));
      Object.entries(paneMap).forEach(([k, p]) => p.classList.toggle('active', k === id));
      listeners.forEach(fn => fn(id));
    };
    defs.forEach(d => {
      const b = el('button', { onclick: () => setActive(d.id) }, [d.icon ? svgIcon(d.icon) : null, d.label]);
      buttons[d.id] = b;
      nav.appendChild(b);
    });
    wrap.append(nav, panes);
    return {
      el: wrap,
      addPane(id, node) {
        const p = el('div', { class: 'tab-pane' + (id === current ? ' active' : '') });
        p.appendChild(node);
        paneMap[id] = p;
        panes.appendChild(p);
        buttons[id] && buttons[id].classList.toggle('active', id === current);
      },
      active: () => current,
      setActive,
      onChange(fn) { listeners.push(fn); },
    };
  }

  /* ---------- Menu ---------- */
  let activeMenu = null;
  function closeMenu() {
    if (activeMenu) { activeMenu.remove(); activeMenu = null; }
  }
  function menu(anchor, items) {
    closeMenu();
    const root = $('#menu-root');
    const m = el('div', { class: 'menu' });
    for (const it of items) {
      if (it.sep) { m.appendChild(el('div', { class: 'menu-sep' })); continue; }
      const b = el('button', { class: 'menu-item' }, [
        it.icon ? svgIcon(it.icon) : el('span', { style: { width: '15px' } }),
        el('span', { text: it.label }),
        it.sub ? el('span', { class: 'mi-sub', text: it.sub }) : null,
      ]);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMenu();
        if (it.action) setTimeout(() => it.action(), 0);
      });
      m.appendChild(b);
    }
    root.appendChild(m);
    const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 100, bottom: 100, top: 100 };
    const mw = m.offsetWidth || 220, mh = m.offsetHeight || 200;
    let left = clamp(r.left, 8, window.innerWidth - mw - 8);
    let top = r.bottom + 6;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
    m.style.left = left + 'px';
    m.style.top = top + 'px';
    activeMenu = m;
  }

  /* ---------- Panels ---------- */
  function showPanel(name, opts) {
    $$('.side-tab').forEach(t => t.classList.toggle('active', t.dataset.panel === name));
    $$('.panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + name));
    const sb = $('#sidebar');
    if (sb) {
      const narrow = window.matchMedia('(max-width: 920px)').matches;
      if (narrow && opts && opts.initial) sb.classList.remove('expanded');
      else sb.classList.add('expanded');
    }
    if (name === 'search') { const inp = $('#search-input'); if (inp) setTimeout(() => inp.focus(), 30); }
    if (name === 'thumbs' && PDFE.viewer && PDFE.viewer.updateThumbWindow) PDFE.viewer.updateThumbWindow();
    if (name === 'bookmarks') PDFE.extras.renderBookmarks();
    if (name === 'comments') PDFE.collab.renderComments();
    if (name === 'forms') PDFE.forms.renderFormList();
  }

  function renderSearchResults() {
    const list = $('#search-results');
    const meta = $('#search-meta');
    if (!list) return;
    const ss = PDFE.viewer.getSearchState();
    list.innerHTML = '';
    if (!ss.query) { if (meta) meta.textContent = ''; return; }
    if (meta) meta.textContent = ss.results.length ? `${ss.results.length}${ss.results.length >= 500 ? '+' : ''} match${ss.results.length === 1 ? '' : 'es'} · ${ss.active >= 0 ? (ss.active + 1) + ' of ' + ss.results.length : ''}` : 'No matches found';
    const q = ss.query;
    ss.results.slice(0, 300).forEach((r, i) => {
      const row = el('div', { class: 'search-result' + (i === ss.active ? ' active' : ''), onclick: () => PDFE.viewer.goToSearchResult(i) });
      row.appendChild(el('span', { class: 'sr-page', text: 'p.' + r.page }));
      const lower = r.snippet.toLowerCase();
      const idx = lower.indexOf(q.toLowerCase());
      if (idx >= 0) {
        row.appendChild(document.createTextNode(r.snippet.slice(0, idx)));
        row.appendChild(el('mark', { text: r.snippet.slice(idx, idx + q.length) }));
        row.appendChild(document.createTextNode(r.snippet.slice(idx + q.length)));
      } else row.appendChild(document.createTextNode(r.snippet));
      list.appendChild(row);
    });
  }

  /* ---------- Status & updates ---------- */
  function updateStatus() {
    const hasDoc = !!state.bytes;
    const docEl = $('#status-doc');
    if (docEl) docEl.textContent = hasDoc ? state.name : 'No document open';
    const pageEl = $('#status-page');
    if (pageEl) {
      if (hasDoc) {
        const ps = PDFE.getPageSize(state.currentPage);
        pageEl.textContent = `Page ${state.currentPage} of ${state.pageSizes.length} · ${Math.round(ps.w)} × ${Math.round(ps.h)} pt · ${Math.round(state.zoom * 100)}%`;
      } else pageEl.textContent = '—';
    }
    const sizeEl = $('#status-size');
    if (sizeEl) sizeEl.textContent = hasDoc ? fmtBytes(state.bytes.length) : '—';
    const saveEl = $('#status-save');
    if (saveEl) {
      if (!hasDoc) { saveEl.textContent = ''; saveEl.className = 'save-state'; }
      else if (state.dirty) { saveEl.textContent = '● Unsaved changes'; saveEl.className = 'save-state'; }
      else { saveEl.textContent = 'Saved'; saveEl.className = 'save-state saved'; }
    }
    const serverEl = $('#status-server');
    if (serverEl) {
      if (state.review) { serverEl.textContent = 'Sharing · live'; serverEl.className = 'server-state online'; }
      else if (PDFE.api.online) { serverEl.textContent = 'Server online'; serverEl.className = 'server-state online'; }
      else { serverEl.textContent = 'Local mode'; serverEl.className = 'server-state offline'; }
    }
    const zv = $('#zoom-value');
    if (zv) zv.textContent = Math.round(state.zoom * 100) + '%';
    const pi = $('#page-input');
    if (pi && document.activeElement !== pi) pi.value = hasDoc ? state.currentPage : 0;
    const pc = $('#page-count');
    if (pc) pc.textContent = state.pageSizes.length;
    const empty = $('#empty-state');
    if (empty) empty.classList.toggle('hidden', hasDoc);
    PDFE.updateHistoryButtons();
  }

  function updateProps() { PDFE.annotations.renderProps(); }

  function updatePanels() {
    PDFE.forms.renderFormList();
    PDFE.collab.renderComments();
    PDFE.extras.renderBookmarks();
    renderSearchResults();
  }

  function updateAll() {
    updateStatus();
    updateProps();
    updatePanels();
    PDFE.collab.updateReviewBanner();
    PDFE.sign.updateSignBanner();
    PDFE.viewer.updateActiveThumb();
  }

  /* ---------- Wiring ---------- */
  function wireToolbar() {
    $$('.tool-btn[data-tool]').forEach(btn => {
      btn.addEventListener('click', () => PDFE.setTool(btn.dataset.tool));
    });
    $('#btn-forms').addEventListener('click', (e) => { e.stopPropagation(); PDFE.forms.openFormsMenu(e.currentTarget); });
    $('#btn-organize').addEventListener('click', () => PDFE.pages.open());
    $('#btn-header').addEventListener('click', () => PDFE.extras.openHeaderFooter());
    $('#btn-watermark').addEventListener('click', () => PDFE.extras.openWatermark());
    $('#btn-compress').addEventListener('click', () => PDFE.extras.openCompress());
    $('#btn-ocr').addEventListener('click', () => PDFE.ocr.open());
    $('#btn-translate').addEventListener('click', async () => {
      const sel = window.getSelection();
      const t = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, ' ').trim() : '';
      if (t && t.length <= 8000) {
        let rect = null;
        try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (e) {}
        PDFE.translate.quick(t, rect ? { x: rect.left + rect.width / 2, y: rect.bottom } : null);
        return;
      }
      if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
      const page = state.currentPage || 1;
      const wrap = document.querySelector('#viewer .page-wrap[data-page="' + page + '"]');
      let anchor = null;
      if (wrap) {
        const r = wrap.getBoundingClientRect();
        anchor = { x: r.left + r.width / 2, y: Math.max(80, Math.min(window.innerHeight - 140, r.top + 140)) };
      }
      let pageText = '';
      if (PDFE.viewer && PDFE.viewer.getPageText) {
        try { pageText = await PDFE.viewer.getPageText(page); } catch (e) {}
      }
      if (pageText.trim()) PDFE.translate.quick(pageText, anchor);
      else PDFE.translate.quickOcr(page, anchor);
    });
    $('#btn-scan').addEventListener('click', () => PDFE.ocr.openScan());
    $('#btn-more').addEventListener('click', (e) => {
      e.stopPropagation();
      menu(e.currentTarget, [
        { label: 'Page Numbers', icon: 'page', action: () => PDFE.extras.openHeaderFooter('pn') },
        { label: 'Bates Numbering', icon: 'lock', action: () => PDFE.extras.openHeaderFooter('bates') },
        { label: 'Bookmarks', icon: 'bookmark', action: () => showPanel('bookmarks') },
        { label: 'Translate text…', icon: 'translate', action: () => PDFE.translate.open('') },
        { sep: true },
        { label: 'Signature requests', icon: 'eye', action: () => PDFE.sign.openTracker() },
        { label: 'Set as default PDF app', icon: 'check', action: () => PDFE.extras.setDefaultApp() },
        { label: 'Customize & settings', icon: 'palette', action: () => PDFE.extras.openAccessibility() },
        { label: 'Keyboard shortcuts', icon: 'info', action: () => PDFE.extras.openAccessibility() },
        { sep: true },
        { label: 'About PDF OP', icon: 'sparkle', action: () => {
          const m = modal({ title: 'About PDF OP', icon: 'sparkle', width: 'narrow' });
          m.body.appendChild(el('div', { style: { lineHeight: '1.6', fontSize: '13px' } }, [
            el('p', { style: { marginTop: '0' }, text: 'A complete PDF workspace that runs in your browser. View, annotate, edit text and images, organize pages, OCR scans, build and fill forms, sign, share for review and convert to and from Office formats.' }),
            el('p', { text: 'Your documents stay on this machine. The optional local server (server.py) adds shared review links, e-signature tracking, phone camera capture and web page fetching.' }),
            el('p', { style: { color: 'var(--muted)', fontSize: '12px' }, text: 'Built with pdf.js, pdf-lib, Tesseract.js, SheetJS, mammoth.js, docx, PptxGenJS, JSZip, html2canvas and qrcode-generator.' }),
          ]));
          m.footer.appendChild(el('button', { class: 'btn primary', text: 'Close', onclick: m.close }));
        } },
      ]);
    });
  }

  function wireTopbar() {
    const fileOpen = $('#file-open');
    const triggerOpen = () => { fileOpen.value = ''; fileOpen.click(); };
    $('#btn-open').addEventListener('click', triggerOpen);
    $('#empty-open').addEventListener('click', triggerOpen);
    fileOpen.addEventListener('change', () => { const f = fileOpen.files && fileOpen.files[0]; if (f) PDFE.openFile(f); });
    $('#btn-create').addEventListener('click', () => PDFE.create.openCreate());
    $('#empty-create').addEventListener('click', () => PDFE.create.openCreate());
    $('#btn-combine').addEventListener('click', () => PDFE.create.openCombine());
    $('#empty-combine').addEventListener('click', () => PDFE.create.openCombine());
    $('#btn-undo').addEventListener('click', () => PDFE.history.undo());
    $('#btn-redo').addEventListener('click', () => PDFE.history.redo());
    $('#btn-zoom-in').addEventListener('click', () => PDFE.viewer.zoomStep(1));
    $('#btn-zoom-out').addEventListener('click', () => PDFE.viewer.zoomStep(-1));
    $('#zoom-value').addEventListener('click', () => PDFE.viewer.setZoom(1));
    $('#btn-fit-width').addEventListener('click', () => PDFE.viewer.fitWidth());
    $('#btn-fit-page').addEventListener('click', () => PDFE.viewer.fitPage());
    $('#btn-prev-page').addEventListener('click', () => PDFE.viewer.goToPage(state.currentPage - 1));
    $('#btn-next-page').addEventListener('click', () => PDFE.viewer.goToPage(state.currentPage + 1));
    const pageInput = $('#page-input');
    pageInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { PDFE.viewer.goToPage(parseInt(pageInput.value, 10) || 1); pageInput.blur(); } });
    pageInput.addEventListener('blur', () => { pageInput.value = state.currentPage; });
    $('#layout-select').addEventListener('change', (e) => PDFE.viewer.setLayout(e.target.value));
    const themeBtn = $('#btn-theme');
    if (themeBtn) themeBtn.addEventListener('click', () => PDFE.extras.toggleTheme());
    const propsToggle = () => { state.settings.hideProps = !state.settings.hideProps; PDFE.extras.applySettings(); };
    const propsBtn = $('#btn-props');
    if (propsBtn) {
      propsBtn.addEventListener('click', () => {
        if (window.matchMedia('(max-width: 920px)').matches) {
          const open = !document.body.classList.contains('mobile-props-open');
          document.body.classList.toggle('mobile-props-open', open);
          propsBtn.classList.toggle('active', open);
          return;
        }
        propsToggle();
      });
      const syncPropsButton = () => {
        const narrow = window.matchMedia('(max-width: 920px)').matches;
        if (!narrow) document.body.classList.remove('mobile-props-open');
        propsBtn.classList.toggle('active', narrow ? document.body.classList.contains('mobile-props-open') : !state.settings.hideProps);
      };
      window.addEventListener('resize', syncPropsButton);
      syncPropsButton();
    }
    const sideBtn = $('#btn-sidebar');
    if (sideBtn) sideBtn.addEventListener('click', () => { state.settings.hideSidebar = !state.settings.hideSidebar; PDFE.extras.applySettings(); });
    const propsClose = $('#btn-props-close');
    if (propsClose) propsClose.addEventListener('click', () => {
      if (window.matchMedia('(max-width: 920px)').matches) {
        document.body.classList.remove('mobile-props-open');
        if (propsBtn) propsBtn.classList.remove('active');
        return;
      }
      state.settings.hideProps = true;
      PDFE.extras.applySettings();
    });
    const customizeBtn = $('#btn-customize');
    if (customizeBtn) customizeBtn.addEventListener('click', () => PDFE.extras.openAccessibility());
    $('#btn-read').addEventListener('click', () => {
      const bar = $('#readaloud-bar');
      if (bar && !bar.classList.contains('hidden')) PDFE.viewer.stopReadAloud();
      else PDFE.viewer.startReadAloud();
    });
    $('#btn-share').addEventListener('click', () => PDFE.collab.openShare());
    $('#btn-send-sign').addEventListener('click', () => PDFE.sign.openSend());
    $('#btn-export').addEventListener('click', () => PDFE.export.open());
    $('#btn-save').addEventListener('click', () => PDFE.save());
  }

  function wireSidebar() {
    $$('.side-tab').forEach(t => t.addEventListener('click', () => {
      const sb = $('#sidebar');
      const narrow = window.matchMedia('(max-width: 920px)').matches;
      if (narrow && t.classList.contains('active') && sb && sb.classList.contains('expanded')) {
        sb.classList.remove('expanded');
        return;
      }
      showPanel(t.dataset.panel);
    }));
    $('#btn-add-bookmark').addEventListener('click', () => PDFE.extras.addBookmark());
    const searchInput = $('#search-input');
    const doSearch = debounce(() => PDFE.viewer.search(searchInput.value), 260);
    searchInput.addEventListener('input', doSearch);
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const ss = PDFE.viewer.getSearchState(); if (ss.results.length) PDFE.viewer.goToSearchResult(ss.active + (e.shiftKey ? -1 : 1)); else PDFE.viewer.search(searchInput.value); }
      if (e.key === 'Escape') { searchInput.value = ''; PDFE.viewer.clearSearch(); }
    });
    $('#search-next').addEventListener('click', () => { const ss = PDFE.viewer.getSearchState(); if (ss.results.length) PDFE.viewer.goToSearchResult(ss.active + 1); });
    $('#search-prev').addEventListener('click', () => { const ss = PDFE.viewer.getSearchState(); if (ss.results.length) PDFE.viewer.goToSearchResult(ss.active - 1); });
    $('#btn-new-comment').addEventListener('click', () => PDFE.collab.openCommentComposer());
    $('#btn-fill-mode').addEventListener('click', () => PDFE.annotations.setFillMode(!state.fillMode));
  }

  function wireReadAloud() {
    $('#ra-play').addEventListener('click', () => PDFE.viewer.toggleReadAloudPause());
    $('#ra-stop').addEventListener('click', () => PDFE.viewer.stopReadAloud());
    $('#ra-voice').addEventListener('change', (e) => { state.settings.raVoice = e.target.value; PDFE.saveSettings(); });
    $('#ra-rate').addEventListener('input', (e) => { state.settings.raRate = Number(e.target.value); PDFE.saveSettings(); });
  }

  function wireViewer() {
    const scroll = $('#viewer-scroll');
    scroll.addEventListener('scroll', () => PDFE.viewer.onScroll(), { passive: true });
    scroll.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      PDFE.viewer.setZoom(state.zoom * factor);
    }, { passive: false });
  }

  function wireDrop() {
    const wrap = $('#viewer-wrap');
    const overlay = $('#drop-overlay');
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.classList.remove('hidden'); });
    window.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); });
    window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) overlay.classList.add('hidden'); });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      overlay.classList.add('hidden');
      const files = Array.from(e.dataTransfer.files || []);
      if (!files.length) return;
      if (files.length === 1 && /\.pdf$/i.test(files[0].name)) PDFE.openFile(files[0]);
      else if (files.length === 1 && PDFE.create.fileKind(files[0].name, files[0].type) === 'pdf') PDFE.openFile(files[0]);
      else PDFE.create.openCombine(files);
    });
  }

  function wireShortcuts() {
    document.addEventListener('keydown', (e) => {
      const t = e.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); $('#btn-open').click(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); if (state.bytes) PDFE.save(); return; }
      if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); showPanel('search'); return; }
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { if (typing) return; e.preventDefault(); PDFE.history.undo(); return; }
      if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { if (typing) return; e.preventDefault(); PDFE.history.redo(); return; }
      if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); PDFE.viewer.zoomStep(1); return; }
      if (mod && e.key === '-') { e.preventDefault(); PDFE.viewer.zoomStep(-1); return; }
      if (mod && e.key === '0') { e.preventDefault(); PDFE.viewer.fitWidth(); return; }
      if (typing) return;
      if (e.key === 'Escape') {
        closeMenu();
        if (state.tool !== 'select') { PDFE.setTool('select'); return; }
        if (state.selectedId) { PDFE.selectAnnotation(null); return; }
        return;
      }
      if (!state.bytes) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (state.selectedId) { e.preventDefault(); const a = PDFE.getAnnotation(state.selectedId); if (a && !a.imported) { PDFE.history.snapshot('delete'); PDFE.removeAnnotation(a.id); } }
        return;
      }
      if (e.key.startsWith('Arrow') && state.selectedId) {
        const a = PDFE.getAnnotation(state.selectedId);
        if (a && !a.imported) {
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
          PDFE.history.snapshot('nudge');
          if (a.rects) a.rects = a.rects.map(r => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }));
          else if (a.points) a.points = a.points.map(p => [p[0] + dx, p[1] + dy]);
          else { a.x += dx; a.y += dy; if (a.pointer) a.pointer = { x: a.pointer.x + dx, y: a.pointer.y + dy }; }
          a.updatedAt = Date.now();
          PDFE.markDirty();
          PDFE.viewer.renderAnnotations(a.page);
          PDFE.scheduleReviewSync();
        }
        return;
      }
      if (e.key === 'PageDown') { e.preventDefault(); PDFE.viewer.goToPage(state.currentPage + 1); return; }
      if (e.key === 'PageUp') { e.preventDefault(); PDFE.viewer.goToPage(state.currentPage - 1); return; }
      if (mod || e.altKey) return;
      const key = e.key.toLowerCase();
      const map = { v: 'select', h: 'hand', t: 'editText', i: 'editImage', u: 'highlight', n: 'note', d: 'draw', x: 'text', c: 'callout', s: 'shape', l: 'link', p: 'image', g: 'signature' };
      if (map[key]) { e.preventDefault(); PDFE.setTool(map[key]); }
    });
  }

  function wireGlobalClicks() {
    document.addEventListener('pointerdown', (e) => {
      if (activeMenu && !e.target.closest('.menu') && !e.target.closest('#btn-forms') && !e.target.closest('#btn-more')) closeMenu();
    }, true);
  }

  function init() {
    wireToolbar();
    wireTopbar();
    wireSidebar();
    wireReadAloud();
    wireViewer();
    wireDrop();
    wireShortcuts();
    wireGlobalClicks();
    PDFE.annotations.init();
    PDFE.edit.init();
    PDFE.extras.applySettings();
    if (state.settings.defaultPanel) showPanel(state.settings.defaultPanel, { initial: true });
  }

  PDFE.ui = {
    modal, tabs, menu, closeMenu, showPanel, renderSearchResults,
    updateStatus, updateProps, updatePanels, updateAll, init,
  };
})();
