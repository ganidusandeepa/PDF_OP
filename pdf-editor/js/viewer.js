/* PDF Studio — pdf.js viewer: rendering, zoom, layouts, text layer, search, read aloud */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, clamp, debounce } = PDFE;
  const state = PDFE.state;

  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  const pageViews = {};
  let currentScale = 1;
  let loadToken = 0;
  let textCache = {};
  let pageTextCache = {};
  let searchState = { query: '', results: [], active: -1 };
  let scrollRaf = null;
  let thumbQueue = [];
  let thumbRunning = 0;
  let thumbToken = 0;
  let thumbStartTimer = null;
  let thumbObserver = null;
  const readAloud = { active: false, paused: false, sentences: [], idx: 0, page: 1, utterance: null };

  const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

  function rotatedDims(ps, scale) {
    const rot = ((ps.rotate % 360) + 360) % 360;
    const swap = rot === 90 || rot === 270;
    return { w: (swap ? ps.h : ps.w) * scale, h: (swap ? ps.w : ps.h) * scale, rot };
  }

  /* ---------- Document loading ---------- */
  async function openPdfWithPassword(baseParams) {
    try {
      return await pdfjsLib.getDocument(Object.assign({}, baseParams, { data: state.bytes.slice() })).promise;
    } catch (e) {
      if (!e || e.name !== 'PasswordException') throw e;
      let wrong = e.code === 2;
      for (let attempt = 0; attempt < 3; attempt++) {
        const pwd = await PDFE.protect.askPassword(state.name, wrong);
        if (pwd === null) {
          const err = new Error('cancelled');
          err.cancelled = true;
          throw err;
        }
        try {
          const doc = await pdfjsLib.getDocument(Object.assign({}, baseParams, { data: state.bytes.slice(), password: pwd })).promise;
          try {
            const plain = await PDFE.protect.unprotectBytes(state.bytes, pwd);
            if (plain && plain.length) state.bytes = plain;
          } catch (e3) { console.warn('could not decrypt PDF bytes', e3); }
          if (!state.protection) {
            state.protection = {
              userPassword: pwd, ownerPassword: pwd, algorithm: 'AES-256',
              permissions: { print: true, copy: true, modify: true, annotate: true }, opened: true,
            };
          }
          return doc;
        } catch (e2) {
          if (e2 && e2.name === 'PasswordException') { wrong = true; continue; }
          throw e2;
        }
      }
      const err = new Error('Incorrect password');
      err.cancelled = true;
      throw err;
    }
  }

  async function loadDocument() {
    const token = ++loadToken;
    stopReadAloud();
    clearSearch(true);
    if (state.pdfDoc) {
      try { state.pdfDoc.destroy(); } catch (e) {}
      state.pdfDoc = null;
    }
    Object.keys(pageViews).forEach(k => {
      const pv = pageViews[k];
      if (pv && pv.renderTask) { try { pv.renderTask.cancel(); } catch (e) {} }
      delete pageViews[k];
    });
    textCache = {}; pageTextCache = {};
    const viewer = $('#viewer');
    viewer.innerHTML = '';
    if (!state.bytes) { updatePageCountUI(); return; }

    const baseParams = {
      cMapUrl: 'vendor/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'vendor/standard_fonts/',
    };
    let doc;
    try {
      doc = await openPdfWithPassword(baseParams);
    } catch (e) {
      if (e && e.cancelled) return;
      console.error('pdf.js load failed', e);
      PDFE.toast('Could not parse PDF: ' + e.message, 'error');
      return;
    }
    if (token !== loadToken) { try { doc.destroy(); } catch (e) {} return; }
    state.pdfDoc = doc;
    state.pageSizes = [];
    state.pdfFields = [];
    const importedNotes = [];
    const pageMeta = new Array(doc.numPages);
    const pageFields = new Array(doc.numPages);
    let nextPage = 1;
    async function metaWorker() {
      while (nextPage <= doc.numPages) {
        const i = nextPage++;
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: 1, rotation: 0 });
        const notes = [];
        const fields = [];
        try {
          const annots = await page.getAnnotations({ intent: 'display' });
          for (const an of annots) {
            if (an.subtype === 'Text') {
              const r = an.rect;
              const w = Math.max(24, r[2] - r[0]);
              const h = Math.max(24, r[3] - r[1]);
              notes.push({
                id: 'imp_' + i + '_' + notes.length,
                type: 'note', page: i,
                x: r[0], y: vp.height - r[3], w, h,
                text: (an.contentsObj && an.contentsObj.str) || an.contents || '',
                author: (an.titleObj && an.titleObj.str) || '',
                color: '#fbbf24', imported: true,
                createdAt: Date.now(), updatedAt: Date.now(),
              });
            } else if (an.subtype === 'Widget' && an.fieldName) {
              const r = an.rect;
              fields.push({
                page: i, name: an.fieldName, type: an.fieldType, value: an.fieldValue,
                x: r[0], y: vp.height - r[3], w: r[2] - r[0], h: r[3] - r[1],
                options: (an.options || []).map(o => (o && (o.exportValue || o.displayValue)) || o),
                exportValues: an.exportValues || [],
                checkBox: !!an.checkBox, radioButton: !!an.radioButton, combo: !!an.combo,
                multiLine: !!an.multiLine, readOnly: !!an.readOnly, required: !!an.required,
                exportValue: an.exportValue || (an.buttonValue && an.buttonValue[0]) || 'Yes',
                defaultFieldValue: an.defaultFieldValue,
              });
            }
          }
        } catch (e) { /* annotations unavailable */ }
        pageMeta[i - 1] = { w: vp.width, h: vp.height, rotate: page.rotate || 0 };
        pageFields[i - 1] = fields;
        pageNotes[i - 1] = notes;
      }
    }
    const pageNotes = new Array(doc.numPages);
    const workers = [];
    for (let w = 0; w < Math.min(8, doc.numPages); w++) workers.push(metaWorker());
    await Promise.all(workers);
    if (token !== loadToken) return;
    for (let i = 0; i < doc.numPages; i++) {
      state.pageSizes.push(pageMeta[i]);
      for (const f of pageFields[i] || []) state.pdfFields.push(f);
      for (const n of pageNotes[i] || []) importedNotes.push(n);
    }
    state.annotations = state.annotations.filter(a => !a.imported).concat(importedNotes);
    if (state.currentPage > doc.numPages) state.currentPage = 1;
    buildPages();
    const scroller = $('#viewer-scroll');
    if (scroller) scroller.scrollTop = 0;
    updatePageCountUI();
    const layoutSel = $('#layout-select');
    if (layoutSel) layoutSel.value = state.layout;
    applyLayout();
    if (state.fitMode === 'width') fitWidth(true);
    else if (state.fitMode === 'page') fitPage(true);
    else updateScale();
    renderThumbnails();
    PDFE.ui.updateAll();
  }

  function buildPages() {
    const viewer = $('#viewer');
    viewer.innerHTML = '';
    viewer.className = 'layout-' + state.layout;
    const n = state.pageSizes.length;
    for (let i = 1; i <= n; i++) {
      const wrap = el('div', { class: 'page-wrap', dataset: { page: i } });
      wrap.appendChild(el('div', { class: 'page-loading' }, el('div', { class: 'spinner' })));
      viewer.appendChild(wrap);
      pageViews[i] = {
        wrap, canvas: null, textLayer: null, annotLayer: null, annotRot: null, editLayer: null,
        rendered: false, rendering: null, renderTask: null, scale: 0, rotate: state.pageSizes[i - 1].rotate || 0,
        textDivs: [],
      };
    }
  }

  function visiblePageNumbers() {
    const n = state.pageSizes.length;
    if (!n) return [];
    const cur = clamp(state.currentPage, 1, n);
    if (state.layout === 'single') return [cur];
    if (state.layout === 'spread') {
      const start = cur % 2 === 1 ? cur : cur - 1;
      return [start, start + 1].filter(p => p >= 1 && p <= n);
    }
    if (state.layout === 'spread-cover') {
      if (cur === 1) return [1];
      const start = cur % 2 === 0 ? cur : cur - 1;
      return [start, start + 1].filter(p => p >= 1 && p <= n);
    }
    return null; // continuous: all
  }

  function applyLayout() {
    const viewer = $('#viewer');
    viewer.className = 'layout-' + state.layout;
    const vis = visiblePageNumbers();
    for (let i = 1; i <= state.pageSizes.length; i++) {
      const pv = pageViews[i];
      if (!pv) continue;
      pv.wrap.style.display = (!vis || vis.includes(i)) ? '' : 'none';
    }
    if (vis) {
      for (const p of vis) ensureRendered(p);
      scrollToPage(state.currentPage, true);
    } else {
      renderVisiblePages();
    }
  }

  function updatePageCountUI() {
    const n = state.pageSizes.length;
    const count = $('#page-count');
    if (count) count.textContent = n;
    const input = $('#page-input');
    if (input) input.value = n ? state.currentPage : 0;
    PDFE.ui.updateStatus();
  }

  /* ---------- Scale & zoom ---------- */
  function computeScale() { return state.zoom * 96 / 72; }

  function updateScale() {
    currentScale = computeScale();
    for (let i = 1; i <= state.pageSizes.length; i++) {
      const pv = pageViews[i];
      if (!pv) continue;
      const ps = state.pageSizes[i - 1];
      const d = rotatedDims(ps, currentScale);
      pv.wrap.style.width = Math.round(d.w) + 'px';
      pv.wrap.style.height = Math.round(d.h) + 'px';
      pv.scale = currentScale;
      pv.rendered = false;
      if (pv.canvas) {
        pv.canvas.style.width = Math.round(d.w) + 'px';
        pv.canvas.style.height = Math.round(d.h) + 'px';
      }
    }
    renderVisiblePages();
    const zv = $('#zoom-value');
    if (zv) zv.textContent = Math.round(state.zoom * 100) + '%';
  }

  function setZoom(z, opts) {
    if (!state.bytes) return;
    const anchor = currentAnchorPage();
    state.zoom = clamp(z, 0.25, 5);
    if (!opts || !opts.keepFit) state.fitMode = 'none';
    updateScale();
    if (anchor) scrollToPage(anchor, true);
    PDFE.ui.updateStatus();
  }

  function zoomStep(dir) {
    const z = state.zoom;
    let next = z;
    if (dir > 0) next = ZOOM_STEPS.find(s => s > z + 0.001) || 5;
    else next = [...ZOOM_STEPS].reverse().find(s => s < z - 0.001) || 0.25;
    setZoom(next);
  }

  function fitWidth(silent) {
    if (!state.bytes || !state.pageSizes.length) return;
    const scroll = $('#viewer-scroll');
    const avail = Math.max(200, scroll.clientWidth - 56);
    const cur = clamp(state.currentPage, 1, state.pageSizes.length);
    const ps = state.pageSizes[cur - 1];
    const rot = ((ps.rotate % 360) + 360) % 360;
    const pw = (rot === 90 || rot === 270) ? ps.h : ps.w;
    const scale = avail / pw;
    state.zoom = clamp(scale * 72 / 96, 0.25, 5);
    state.fitMode = 'width';
    updateScale();
    if (!silent) PDFE.ui.updateStatus();
  }

  function fitPage(silent) {
    if (!state.bytes || !state.pageSizes.length) return;
    const scroll = $('#viewer-scroll');
    const availW = Math.max(200, scroll.clientWidth - 56);
    const availH = Math.max(200, scroll.clientHeight - 48);
    const cur = clamp(state.currentPage, 1, state.pageSizes.length);
    const ps = state.pageSizes[cur - 1];
    const rot = ((ps.rotate % 360) + 360) % 360;
    const pw = (rot === 90 || rot === 270) ? ps.h : ps.w;
    const ph = (rot === 90 || rot === 270) ? ps.w : ps.h;
    const scale = Math.min(availW / pw, availH / ph);
    state.zoom = clamp(scale * 72 / 96, 0.25, 5);
    state.fitMode = 'page';
    updateScale();
    if (!silent) PDFE.ui.updateStatus();
  }

  function setLayout(layout) {
    state.layout = layout;
    const sel = $('#layout-select');
    if (sel) sel.value = layout;
    applyLayout();
  }

  /* ---------- Page rendering ---------- */
  const KEEP_PAGES = 0;

  function releasePage(n) {
    const pv = pageViews[n];
    if (!pv) return;
    if (!pv.canvas && !pv.rendered && !pv.rendering) return;
    pv.gen = (pv.gen || 0) + 1;
    if (pv.renderTask) { try { pv.renderTask.cancel(); } catch (e) {} pv.renderTask = null; }
    if (pv.canvas) {
      try { pv.canvas.width = 0; pv.canvas.height = 0; } catch (e) {}
      if (pv.canvas.parentNode) pv.canvas.parentNode.removeChild(pv.canvas);
      pv.canvas = null;
    }
    if (pv.textLayer) pv.textLayer.innerHTML = '';
    if (pv.annotRot) pv.annotRot.innerHTML = '';
    if (pv.editLayer) pv.editLayer.innerHTML = '';
    pv.rendered = false;
    pv.rendering = null;
    pv.scale = 0;
    if (state.pdfDoc) {
      try { state.pdfDoc.getPage(n).then(p => { try { p.cleanup(); } catch (e) {} }).catch(() => {}); } catch (e) {}
    }
  }

  function renderVisiblePages() {
    if (!state.pdfDoc) return;
    const scroll = $('#viewer-scroll');
    const srect = scroll.getBoundingClientRect();
    const margin = 0;
    const visible = [];
    for (let i = 1; i <= state.pageSizes.length; i++) {
      const pv = pageViews[i];
      if (!pv || pv.wrap.style.display === 'none') continue;
      const r = pv.wrap.getBoundingClientRect();
      if (r.bottom > srect.top - margin && r.top < srect.bottom + margin) visible.push(i);
    }
    if (!visible.length) return;
    const keep = new Set();
    {
      const lo = Math.max(1, Math.min.apply(null, visible) - KEEP_PAGES);
      const hi = Math.min(state.pageSizes.length, Math.max.apply(null, visible) + KEEP_PAGES);
      for (let i = lo; i <= hi; i++) keep.add(i);
    }
    for (let i = 1; i <= state.pageSizes.length; i++) {
      const pv = pageViews[i];
      if (pv && !keep.has(i)) releasePage(i);
    }
    if (visible.length) {
      const mid = (srect.top + srect.bottom) / 2;
      const ranked = visible.map(i => {
        const r = pageViews[i].wrap.getBoundingClientRect();
        return { i, d: Math.abs((r.top + r.bottom) / 2 - mid) };
      }).sort((a, b) => a.d - b.d).slice(0, 8);
      for (const item of ranked) ensureRendered(item.i);
    }
  }

  function ensureRendered(n) {
    const pv = pageViews[n];
    if (!pv) return Promise.resolve();
    if (pv.rendered && pv.scale === currentScale && pv.canvas) {
      PDFE.annotations.renderPage(n);
      PDFE.edit.renderOverlays(n);
      return Promise.resolve();
    }
    if (pv.rendering) return pv.rendering;
    pv.rendering = doRenderPage(n).catch(e => {
      if (e && e.name !== 'RenderingCancelledException') console.warn('render page ' + n + ' failed', e);
    }).finally(() => { pv.rendering = null; });
    return pv.rendering;
  }

  async function doRenderPage(n) {
    const pv = pageViews[n];
    if (!pv || !state.pdfDoc) return;
    const token = loadToken;
    const gen = pv.gen || 0;
    const page = await state.pdfDoc.getPage(n);
    if (token !== loadToken || !pageViews[n] || (pv.gen || 0) !== gen) return;
    const scale = currentScale;
    const cssViewport = page.getViewport({ scale });
    let dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    const cssPx = Math.max(1, cssViewport.width * cssViewport.height);
    if (cssPx * dpr * dpr > 6e6) dpr = Math.max(0.6, Math.sqrt(6e6 / cssPx));
    const renderViewport = dpr !== 1 ? page.getViewport({ scale: scale * dpr }) : cssViewport;
    const ps = state.pageSizes[n - 1];
    const rot = ((ps.rotate % 360) + 360) % 360;

    if (pv.renderTask) { try { pv.renderTask.cancel(); } catch (e) {} pv.renderTask = null; }

    let canvas = pv.canvas;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'page-canvas';
      pv.wrap.insertBefore(canvas, pv.wrap.firstChild);
      pv.canvas = canvas;
    }
    canvas.width = Math.floor(renderViewport.width);
    canvas.height = Math.floor(renderViewport.height);
    canvas.style.width = Math.round(cssViewport.width) + 'px';
    canvas.style.height = Math.round(cssViewport.height) + 'px';
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const task = page.render({ canvasContext: ctx, viewport: renderViewport });
    pv.renderTask = task;
    try {
      await task.promise;
    } catch (e) {
      if (e && e.name === 'RenderingCancelledException') return;
      throw e;
    }
    if (token !== loadToken || !pageViews[n] || (pv.gen || 0) !== gen) return;
    pv.renderTask = null;

    // text layer
    if (!pv.textLayer) {
      pv.textLayer = el('div', { class: 'text-layer' });
      pv.wrap.appendChild(pv.textLayer);
    }
    const tl = pv.textLayer;
    tl.innerHTML = '';
    tl.style.setProperty('--scale-factor', String(scale));
    tl.style.width = Math.round(cssViewport.width) + 'px';
    tl.style.height = Math.round(cssViewport.height) + 'px';
    try {
      const textContent = await page.getTextContent();
      textCache[n] = textContent;
      const textTask = pdfjsLib.renderTextLayer({
        textContentSource: textContent,
        container: tl,
        viewport: cssViewport,
        textDivs: [],
      });
      await textTask.promise;
    } catch (e) { console.warn('text layer failed', e); }

    // annotation layer (rotated inner)
    if (!pv.annotLayer) {
      pv.annotLayer = el('div', { class: 'annot-layer' });
      pv.annotRot = el('div', { class: 'annot-rot' });
      pv.annotLayer.appendChild(pv.annotRot);
      pv.wrap.appendChild(pv.annotLayer);
    }
    if (!pv.editLayer) {
      pv.editLayer = el('div', { class: 'edit-layer' });
      pv.wrap.appendChild(pv.editLayer);
    }
    pv.annotRot.style.width = Math.round(ps.w * scale) + 'px';
    pv.annotRot.style.height = Math.round(ps.h * scale) + 'px';
    pv.annotRot.style.transform = rotationTransform(rot, ps.w * scale, ps.h * scale);
    pv.annotLayer.classList.toggle('tool-mode', state.tool !== 'select');
    pv.annotLayer.classList.toggle('tool-select', state.tool === 'select');

    const loading = pv.wrap.querySelector('.page-loading');
    if (loading) loading.remove();
    pv.rendered = true;
    pv.scale = scale;

    PDFE.annotations.renderPage(n);
    PDFE.edit.renderOverlays(n);
    if (searchState.query) applySearchHighlights(n);
  }

  function rotationTransform(rot, w, h) {
    if (rot === 90) return `translate(${h}px, 0px) rotate(90deg)`;
    if (rot === 180) return `translate(${w}px, ${h}px) rotate(180deg)`;
    if (rot === 270) return `translate(0px, ${w}px) rotate(270deg)`;
    return 'none';
  }

  /* ---------- Coordinate helpers ---------- */
  function screenToPage(pageNum, clientX, clientY) {
    const pv = pageViews[pageNum];
    if (!pv) return { x: 0, y: 0 };
    const rect = pv.wrap.getBoundingClientRect();
    const ps = state.pageSizes[pageNum - 1];
    const s = currentScale;
    const rot = ((ps.rotate % 360) + 360) % 360;
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let ux, uy;
    if (rot === 90) { ux = py; uy = ps.h * s - px; }
    else if (rot === 180) { ux = ps.w * s - px; uy = ps.h * s - py; }
    else if (rot === 270) { ux = ps.w * s - py; uy = px; }
    else { ux = px; uy = py; }
    return { x: ux / s, y: uy / s };
  }

  function pageToClient(pageNum, x, y) {
    const pv = pageViews[pageNum];
    if (!pv) return { x: 0, y: 0 };
    const rect = pv.wrap.getBoundingClientRect();
    const ps = state.pageSizes[pageNum - 1];
    const s = currentScale;
    const rot = ((ps.rotate % 360) + 360) % 360;
    const ux = x * s, uy = y * s;
    let px, py;
    if (rot === 90) { px = ps.h * s - uy; py = ux; }
    else if (rot === 180) { px = ps.w * s - ux; py = ps.h * s - uy; }
    else if (rot === 270) { px = uy; py = ps.w * s - ux; }
    else { px = ux; py = uy; }
    return { x: rect.left + px, y: rect.top + py };
  }

  function localRectToPage(pageNum, r) {
    // r: {x,y,w,h} relative to wrap (rotated viewport px)
    const ps = state.pageSizes[pageNum - 1];
    const s = currentScale;
    const rot = ((ps.rotate % 360) + 360) % 360;
    if (rot === 0) return { x: r.x / s, y: r.y / s, w: r.w / s, h: r.h / s };
    const corners = [
      [r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h],
    ].map(([px, py]) => {
      let ux, uy;
      if (rot === 90) { ux = py; uy = ps.h * s - px; }
      else if (rot === 180) { ux = ps.w * s - px; uy = ps.h * s - py; }
      else { ux = ps.w * s - py; uy = px; }
      return [ux / s, uy / s];
    });
    const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
    const x1 = Math.min(...xs), y1 = Math.min(...ys), x2 = Math.max(...xs), y2 = Math.max(...ys);
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }

  function getTextRects(pageNum) {
    const pv = pageViews[pageNum];
    if (!pv || !pv.textLayer) return [];
    const wrapRect = pv.wrap.getBoundingClientRect();
    const out = [];
    pv.textLayer.querySelectorAll('span').forEach(span => {
      const text = (span.dataset.origText !== undefined ? span.dataset.origText : span.textContent) || '';
      if (!text.trim()) return;
      const r = span.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      const pr = localRectToPage(pageNum, { x: r.left - wrapRect.left, y: r.top - wrapRect.top, w: r.width, h: r.height });
      out.push({ x: pr.x, y: pr.y, w: pr.w, h: pr.h, text });
    });
    return out;
  }

  /* ---------- Navigation & scroll ---------- */
  function scrollToPage(n, instant) {
    const pv = pageViews[n];
    if (!pv) return;
    const scroll = $('#viewer-scroll');
    const top = pv.wrap.offsetTop - 18;
    scroll.scrollTo({ top: Math.max(0, top), behavior: instant ? 'auto' : 'smooth' });
  }

  function goToPage(n, opts) {
    if (!state.pageSizes.length) return;
    n = clamp(Math.round(n), 1, state.pageSizes.length);
    state.currentPage = n;
    const input = $('#page-input');
    if (input) input.value = n;
    if (state.layout !== 'continuous') {
      applyLayout();
    } else {
      scrollToPage(n, opts && opts.instant);
      ensureRendered(n);
      renderVisiblePages();
    }
    updateActiveThumb();
    PDFE.ui.updateStatus();
  }

  function currentAnchorPage() {
    const scroll = $('#viewer-scroll');
    const srect = scroll.getBoundingClientRect();
    const mid = srect.top + srect.height * 0.35;
    let best = state.currentPage, bestDist = Infinity;
    for (let i = 1; i <= state.pageSizes.length; i++) {
      const pv = pageViews[i];
      if (!pv || pv.wrap.style.display === 'none') continue;
      const r = pv.wrap.getBoundingClientRect();
      if (r.top <= mid && r.bottom >= mid) return i;
      const d = Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
      if (d < bestDist) { bestDist = d; best = i; }
    }
    return best;
  }

  function onScroll() {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = null;
      if (!state.pdfDoc) return;
      renderVisiblePages();
      const cur = currentAnchorPage();
      if (cur !== state.currentPage) {
        state.currentPage = cur;
        const input = $('#page-input');
        if (input) input.value = cur;
        updateActiveThumb();
        PDFE.ui.updateStatus();
      }
    });
  }

  /* ---------- Thumbnails ---------- */
  function renderThumbnails() {
    const list = $('#thumb-list');
    if (!list) return;
    list.innerHTML = '';
    thumbQueue = [];
    thumbToken++;
    const token = thumbToken;
    const n = state.pageSizes.length;
    if (!list.__thumbScrollBound) {
      list.__thumbScrollBound = true;
      let raf = 0;
      list.addEventListener('scroll', () => {
        if (raf) return;
        raf = requestAnimationFrame(() => { raf = 0; updateThumbWindow(); });
      }, { passive: true });
    }
    for (let i = 1; i <= n; i++) {
      const item = el('div', { class: 'thumb-item' + (i === state.currentPage ? ' active' : ''), dataset: { page: i } });
      const canvas = el('canvas');
      item.appendChild(canvas);
      item.appendChild(el('div', { class: 'thumb-num', text: String(i) }));
      item.addEventListener('click', () => goToPage(i));
      list.appendChild(item);
      item.__thumbJob = { page: i, canvas, item, token, queued: false };
    }
    clearTimeout(thumbStartTimer);
    thumbStartTimer = setTimeout(() => { if (token === thumbToken) updateThumbWindow(); }, 80);
  }

  function updateThumbWindow() {
    const list = $('#thumb-list');
    if (!list || !state.pdfDoc) return;
    const lr = list.getBoundingClientRect();
    if (!lr.width || !lr.height) return;
    const top = lr.top - 250, bottom = lr.bottom + 250;
    const items = list.children;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const job = it.__thumbJob;
      if (!job || job.queued || job.token !== thumbToken) continue;
      const r = it.getBoundingClientRect();
      if (r.bottom >= top && r.top <= bottom) {
        job.queued = true;
        thumbQueue.push(job);
      }
    }
    pumpThumbs();
  }

  function pumpThumbs() {
    while (thumbRunning < 2 && thumbQueue.length) {
      const job = thumbQueue.shift();
      if (job.token !== thumbToken) continue;
      thumbRunning++;
      renderThumb(job).catch(() => {}).finally(() => { thumbRunning--; pumpThumbs(); });
    }
  }

  async function renderThumb(job) {
    if (!state.pdfDoc || job.token !== thumbToken) return;
    const page = await state.pdfDoc.getPage(job.page);
    if (job.token !== thumbToken) return;
    const base = page.getViewport({ scale: 1 });
    const targetW = 150;
    const scale = targetW / base.width;
    const vp = page.getViewport({ scale });
    const dpr = 1;
    const canvas = job.canvas;
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: scale * dpr }) }).promise;
  }

  function updateActiveThumb() {
    $$('#thumb-list .thumb-item').forEach(t => t.classList.toggle('active', Number(t.dataset.page) === state.currentPage));
  }

  /* ---------- Text extraction ---------- */
  async function getTextContent(n) {
    if (textCache[n]) return textCache[n];
    if (!state.pdfDoc) return null;
    try {
      const page = await state.pdfDoc.getPage(n);
      const tc = await page.getTextContent();
      textCache[n] = tc;
      return tc;
    } catch (e) { return null; }
  }

  async function getPageText(n) {
    if (pageTextCache[n] !== undefined) return pageTextCache[n];
    const tc = await getTextContent(n);
    if (!tc) return '';
    let out = '';
    for (const item of tc.items) {
      out += item.str || '';
      if (item.hasEOL) out += '\n';
      else if (item.str && !/\s$/.test(item.str)) out += ' ';
    }
    out = out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    pageTextCache[n] = out;
    return out;
  }

  async function getPageTextItems(n) {
    const tc = await getTextContent(n);
    return tc ? tc.items : [];
  }

  /* ---------- Search ---------- */
  async function search(query) {
    query = String(query || '').trim();
    searchState.query = query;
    searchState.results = [];
    searchState.active = -1;
    clearHighlights();
    if (!query || !state.pdfDoc) { PDFE.ui.renderSearchResults(); return; }
    const ql = query.toLowerCase();
    const n = state.pdfDoc.numPages;
    for (let i = 1; i <= n; i++) {
      const text = await getPageText(i);
      if (!text) continue;
      const lower = text.toLowerCase();
      let idx = 0;
      while ((idx = lower.indexOf(ql, idx)) !== -1) {
        const start = Math.max(0, idx - 32);
        const end = Math.min(text.length, idx + query.length + 48);
        searchState.results.push({
          page: i, index: idx,
          snippet: (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ') + (end < text.length ? '…' : ''),
        });
        idx += Math.max(1, query.length);
        if (searchState.results.length >= 500) break;
      }
      if (searchState.results.length >= 500) break;
    }
    PDFE.ui.renderSearchResults();
    if (searchState.results.length) goToSearchResult(0);
  }

  function clearHighlights() {
    $$('#viewer .text-layer span').forEach(span => {
      if (span.dataset.origText !== undefined) {
        span.textContent = span.dataset.origText;
        span.classList.remove('search-hit', 'current');
      }
    });
    $$('#viewer .text-layer mark').forEach(m => {
      const parent = m.parentElement;
      if (parent) { parent.textContent = parent.dataset.origText !== undefined ? parent.dataset.origText : parent.textContent; }
    });
  }

  function applySearchHighlights(pageNum) {
    const pv = pageViews[pageNum];
    const query = searchState.query;
    if (!pv || !pv.textLayer) return;
    const ql = query.toLowerCase();
    pv.textLayer.querySelectorAll('span').forEach(span => {
      if (span.dataset.origText === undefined) span.dataset.origText = span.textContent;
      const orig = span.dataset.origText;
      span.classList.remove('search-hit', 'current');
      if (!query) { span.textContent = orig; return; }
      const lower = orig.toLowerCase();
      if (!lower.includes(ql)) { span.textContent = orig; return; }
      let html = '';
      let pos = 0;
      while (pos < orig.length) {
        const idx = lower.indexOf(ql, pos);
        if (idx === -1) { html += PDFE.escapeHtml(orig.slice(pos)); break; }
        html += PDFE.escapeHtml(orig.slice(pos, idx));
        html += '<mark class="search-hit">' + PDFE.escapeHtml(orig.slice(idx, idx + query.length)) + '</mark>';
        pos = idx + query.length;
      }
      span.innerHTML = html;
    });
  }

  function goToSearchResult(i) {
    if (!searchState.results.length) return;
    i = ((i % searchState.results.length) + searchState.results.length) % searchState.results.length;
    searchState.active = i;
    const r = searchState.results[i];
    PDFE.ui.renderSearchResults();
    goToPage(r.page, { instant: true });
    setTimeout(() => {
      applySearchHighlights(r.page);
      const marks = $$('#viewer .page-wrap[data-page="' + r.page + '"] mark.search-hit');
      if (marks.length) {
        const target = marks[Math.min(marks.length - 1, Math.max(0, Math.floor((r.index / Math.max(1, (pageTextCache[r.page] || '').length)) * marks.length)))];
        if (target) {
          target.classList.add('current');
          target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
    }, 120);
  }

  function clearSearch(silent) {
    searchState.query = '';
    searchState.results = [];
    searchState.active = -1;
    clearHighlights();
    if (!silent) PDFE.ui.renderSearchResults();
  }

  /* ---------- Read Out Loud ---------- */
  function splitSentences(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const parts = clean.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [clean];
    const out = [];
    for (let p of parts) {
      p = p.trim();
      if (!p) continue;
      while (p.length > 220) {
        let cut = p.lastIndexOf(' ', 220);
        if (cut < 80) cut = 220;
        out.push(p.slice(0, cut).trim());
        p = p.slice(cut).trim();
      }
      if (p) out.push(p);
    }
    return out;
  }

  function populateVoices() {
    const sel = $('#ra-voice');
    if (!sel || !window.speechSynthesis) return;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return;
    const cur = state.settings.raVoice || sel.value;
    sel.innerHTML = '';
    voices.forEach(v => {
      const o = el('option', { value: v.name, text: v.name + ' (' + v.lang + ')' });
      sel.appendChild(o);
    });
    if (cur && voices.some(v => v.name === cur)) sel.value = cur;
  }

  async function startReadAloud(fromPage) {
    if (!state.pdfDoc) { PDFE.toast('Open a PDF first', 'warn'); return; }
    if (!('speechSynthesis' in window)) { PDFE.toast('Read Out Loud is not supported in this browser', 'error'); return; }
    stopReadAloud(true);
    readAloud.active = true;
    readAloud.paused = false;
    readAloud.page = fromPage || state.currentPage;
    const bar = $('#readaloud-bar');
    if (bar) bar.classList.remove('hidden');
    populateVoices();
    await loadReadAloudPage(readAloud.page);
  }

  async function loadReadAloudPage(pageNum) {
    const text = await getPageText(pageNum);
    readAloud.sentences = splitSentences(text);
    readAloud.idx = 0;
    if (!readAloud.sentences.length) {
      if (pageNum < state.pageSizes.length) {
        readAloud.page = pageNum + 1;
        goToPage(readAloud.page);
        return loadReadAloudPage(readAloud.page);
      }
      PDFE.toast('No readable text found on this page', 'warn');
      stopReadAloud();
      return;
    }
    speakCurrent();
  }

  function speakCurrent() {
    if (!readAloud.active) return;
    const synth = window.speechSynthesis;
    if (readAloud.idx >= readAloud.sentences.length) {
      if (readAloud.page < state.pageSizes.length) {
        readAloud.page++;
        goToPage(readAloud.page);
        loadReadAloudPage(readAloud.page);
      } else {
        stopReadAloud();
        PDFE.toast('Finished reading the document');
      }
      return;
    }
    const sentence = readAloud.sentences[readAloud.idx];
    const textEl = $('#ra-text');
    const subEl = $('#ra-sub');
    if (textEl) textEl.textContent = sentence;
    if (subEl) subEl.textContent = `Page ${readAloud.page} · ${readAloud.idx + 1} of ${readAloud.sentences.length}`;
    highlightReadAloud(sentence);
    const u = new SpeechSynthesisUtterance(sentence);
    const voiceName = state.settings.raVoice || ($('#ra-voice') && $('#ra-voice').value);
    const voices = synth.getVoices();
    const voice = voices.find(v => v.name === voiceName);
    if (voice) u.voice = voice;
    u.rate = Number(state.settings.raRate) || 1;
    u.pitch = 1;
    u.onend = () => {
      if (!readAloud.active) return;
      readAloud.idx++;
      speakCurrent();
    };
    u.onerror = (ev) => {
      if (ev && (ev.error === 'interrupted' || ev.error === 'canceled')) return;
      if (!readAloud.active) return;
      readAloud.idx++;
      speakCurrent();
    };
    readAloud.utterance = u;
    synth.speak(u);
  }

  function highlightReadAloud(sentence) {
    $$('#viewer .text-layer span.ra-hit').forEach(s => s.classList.remove('ra-hit'));
    const pv = pageViews[readAloud.page];
    if (!pv || !pv.textLayer) return;
    const words = sentence.split(/\s+/).filter(w => w.length > 3).slice(0, 4);
    if (!words.length) return;
    pv.textLayer.querySelectorAll('span').forEach(span => {
      const t = (span.dataset.origText !== undefined ? span.dataset.origText : span.textContent) || '';
      if (t && words.some(w => t.includes(w))) {
        span.classList.add('ra-hit');
        span.style.background = 'rgba(56, 189, 248, .35)';
      } else {
        span.style.background = '';
      }
    });
  }

  function clearReadAloudHighlight() {
    $$('#viewer .text-layer span').forEach(s => { s.style.background = ''; });
  }

  function toggleReadAloudPause() {
    if (!readAloud.active) return;
    const synth = window.speechSynthesis;
    if (readAloud.paused) {
      synth.resume();
      readAloud.paused = false;
    } else {
      synth.pause();
      readAloud.paused = true;
    }
    const sub = $('#ra-sub');
    if (sub) sub.textContent = readAloud.paused ? 'Paused' : `Page ${readAloud.page} · ${readAloud.idx + 1} of ${readAloud.sentences.length}`;
  }

  function stopReadAloud(silent) {
    readAloud.active = false;
    readAloud.paused = false;
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
    const bar = $('#readaloud-bar');
    if (bar) bar.classList.add('hidden');
    clearReadAloudHighlight();
    if (!silent) PDFE.ui.updateStatus();
  }

  /* ---------- Misc ---------- */
  function refreshSelection() { PDFE.annotations.refreshSelection(); }
  function refreshToolMode() {
    Object.entries(pageViews).forEach(([n, pv]) => {
      if (pv.annotLayer) {
        pv.annotLayer.classList.toggle('tool-mode', state.tool !== 'select');
        pv.annotLayer.classList.toggle('tool-select', state.tool === 'select');
      }
      if (pv.rendered && (state.tool === 'editText' || state.tool === 'editImage')) {
        PDFE.edit.renderOverlays(Number(n));
      }
    });
    if (state.tool !== 'editText' && state.tool !== 'editImage') PDFE.edit.clearOverlays();
  }
  function renderAnnotations(pageNum) { PDFE.annotations.renderPage(pageNum); }

  function getPageView(n) { return pageViews[n]; }
  function getCurrentScale() { return currentScale; }

  window.addEventListener('resize', debounce(() => {
    if (!state.bytes) return;
    if (state.fitMode === 'width') fitWidth(true);
    else if (state.fitMode === 'page') fitPage(true);
    else renderVisiblePages();
  }, 150));

  if (window.speechSynthesis) {
    window.speechSynthesis.onvoiceschanged = populateVoices;
  }

  PDFE.viewer = {
    loadDocument, buildPages, applyLayout, updateScale, setZoom, zoomStep, fitWidth, fitPage, setLayout,
    goToPage, scrollToPage, renderVisiblePages, ensureRendered, renderAnnotations,
    screenToPage, pageToClient, localRectToPage, getTextRects,
    getPageText, getPageTextItems, getTextContent,
    search, clearSearch, goToSearchResult, applySearchHighlights, getSearchState: () => searchState,
    startReadAloud, stopReadAloud, toggleReadAloudPause, populateVoices,
    refreshSelection, refreshToolMode, getPageView, getCurrentScale,
    renderThumbnails, updateThumbWindow, updateActiveThumb, onScroll, updatePageCountUI,
  };
})();
