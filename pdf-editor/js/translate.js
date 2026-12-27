/* PDF Studio — translate selected text (PDF text layer or OCR text) via the local server */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { el, svgIcon, escapeHtml } = PDFE;
  const state = PDFE.state;

  const LANGS = [
    ['en', 'English'], ['si', 'Sinhala'], ['ta', 'Tamil'], ['hi', 'Hindi'], ['bn', 'Bengali'], ['ur', 'Urdu'],
    ['zh-CN', 'Chinese (Simplified)'], ['zh-TW', 'Chinese (Traditional)'], ['ja', 'Japanese'], ['ko', 'Korean'],
    ['ar', 'Arabic'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'],
    ['ru', 'Russian'], ['tr', 'Turkish'], ['vi', 'Vietnamese'], ['th', 'Thai'], ['id', 'Indonesian'], ['ms', 'Malay'],
    ['nl', 'Dutch'], ['pl', 'Polish'], ['uk', 'Ukrainian'], ['el', 'Greek'], ['he', 'Hebrew'], ['sv', 'Swedish'],
  ];
  const LANG_NAME = {};
  LANGS.forEach(([c, n]) => { LANG_NAME[c] = n; });

  async function apiTranslate(text, from, to) {
    const res = await fetch('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, from: from || 'auto', to: to || 'en' }) });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error((data && data.error) || ('Translation failed (' + res.status + ')'));
    return data;
  }

  function openTranslate(initialText, opts) {
    opts = opts || {};
    const m = PDFE.ui.modal({
      title: 'Translate text',
      subtitle: 'Translate selected PDF text or OCR text into another language.',
      icon: 'translate',
      width: 'wide',
    });

    const fromSel = el('select');
    fromSel.appendChild(el('option', { value: 'auto', text: 'Auto-detect' }));
    LANGS.forEach(([c, n]) => fromSel.appendChild(el('option', { value: c, text: n })));
    const toSel = el('select');
    LANGS.forEach(([c, n]) => toSel.appendChild(el('option', { value: c, text: n })));
    toSel.value = (opts.to || state.settings.translateTo || 'en');
    if (!LANG_NAME[toSel.value]) toSel.value = 'en';

    const srcArea = el('textarea', { rows: 5, placeholder: 'Paste or select text to translate…', style: { width: '100%', minHeight: '96px' } });
    srcArea.value = initialText || '';
    const resultArea = el('textarea', { rows: 5, readonly: 'readonly', placeholder: 'Translation appears here…', style: { width: '100%', minHeight: '96px', background: 'var(--panel-2)' } });
    const meta = el('div', { class: 'translate-meta' });
    const err = el('div', { class: 'protect-error' });

    const swapBtn = el('button', { class: 'btn sm', title: 'Swap languages', onclick: () => {
      const f = fromSel.value === 'auto' ? (lastDetected || 'en') : fromSel.value;
      const t = toSel.value;
      fromSel.value = t;
      toSel.value = f;
      if (resultArea.value.trim()) { const tmp = srcArea.value; srcArea.value = resultArea.value; resultArea.value = tmp; }
    } }, [svgIcon('refresh'), 'Swap']);

    const goBtn = el('button', { class: 'btn primary', onclick: () => run() }, [svgIcon('translate'), 'Translate']);
    const ocrBtn = el('button', { class: 'btn sm', title: 'Read the current page with OCR — for scanned or photo PDFs', onclick: () => runOcr() }, [svgIcon('ocr'), 'OCR page']);
    const copyBtn = el('button', { class: 'btn', onclick: () => {
      const txt = resultArea.value || '';
      if (!txt) return;
      try { navigator.clipboard.writeText(txt).then(() => PDFE.toast('Translation copied')); } catch (e) {}
    } }, [svgIcon('copy'), 'Copy result']);

    let lastDetected = '';
    let busy = false;

    async function runOcr() {
      if (busy) return;
      if (!state.bytes) { err.textContent = 'Open a PDF first.'; return; }
      if (!PDFE.ocr || !PDFE.ocr.recognizePage) { err.textContent = 'OCR is not available.'; return; }
      err.textContent = '';
      busy = true;
      goBtn.disabled = true;
      ocrBtn.disabled = true;
      const page = opts.page || state.currentPage || 1;
      meta.textContent = 'Reading page ' + page + ' with OCR…';
      try {
        const res = await PDFE.ocr.recognizePage(page, {
          onLog: (m) => { if (m && m.status === 'recognizing text') meta.textContent = 'Reading page ' + page + ' with OCR… ' + Math.round((m.progress || 0) * 100) + '%'; },
        });
        const text = (res && res.text ? res.text : '').replace(/\s+/g, ' ').trim();
        if (!text) { meta.textContent = ''; err.textContent = 'No text was recognized on page ' + page + '. Try a sharper scan or a higher resolution.'; return; }
        srcArea.value = text;
        busy = false;
        await run();
      } catch (e) {
        meta.textContent = '';
        err.textContent = 'OCR failed: ' + ((e && e.message) || String(e));
      } finally {
        busy = false;
        goBtn.disabled = false;
        ocrBtn.disabled = false;
      }
    }

    async function run() {
      if (busy) return;
      err.textContent = '';
      const text = srcArea.value.trim();
      if (!text) { err.textContent = 'Enter or select some text first.'; srcArea.focus(); return; }
      busy = true;
      goBtn.disabled = true;
      ocrBtn.disabled = true;
      meta.textContent = 'Translating…';
      try {
        const res = await apiTranslate(text, fromSel.value, toSel.value);
        resultArea.value = res.text || '';
        lastDetected = res.detected || '';
        const det = lastDetected && LANG_NAME[lastDetected] ? LANG_NAME[lastDetected] : lastDetected;
        meta.textContent = (det ? 'Detected: ' + det + ' → ' : '') + (LANG_NAME[toSel.value] || toSel.value) + (res.provider === 'mymemory' ? ' (fallback service)' : '');
        state.settings.translateTo = toSel.value;
        PDFE.saveSettings();
      } catch (e) {
        meta.textContent = '';
        err.textContent = e.message || String(e);
      } finally {
        busy = false;
        goBtn.disabled = false;
        ocrBtn.disabled = false;
      }
    }

    srcArea.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); } });

    const grid = el('div', { class: 'grid-2' });
    grid.append(el('div', { class: 'field' }, [el('label', { text: 'From' }), fromSel]), el('div', { class: 'field' }, [el('label', { text: 'To' }), toSel]));
    m.body.append(
      grid,
      el('div', { class: 'field' }, [el('label', { text: 'Text' }), srcArea]),
      el('div', { class: 'field-row', style: { marginBottom: '10px' } }, [goBtn, swapBtn, ocrBtn, el('span', { class: 'spacer' }), copyBtn]),
      el('div', { class: 'field' }, [el('label', { text: 'Translation' }), resultArea]),
      meta, err,
    );
    m.footer.append(el('button', { class: 'btn', onclick: () => m.close() }, 'Close'));
    setTimeout(() => { if (!srcArea.value) srcArea.focus(); else goBtn.focus(); }, 30);
    if (opts.autoOcr) setTimeout(runOcr, 80);
    else if (opts.autoRun && srcArea.value.trim()) setTimeout(run, 60);
    return m;
  }

  /* ---------- Quick translate popover (no dialog, no language picker) ---------- */
  let pop = null;

  function hidePop() {
    if (pop) { pop.remove(); pop = null; }
  }

  function positionPop(anchor) {
    if (!pop) return;
    const w = pop.offsetWidth || 220;
    const h = pop.offsetHeight || 70;
    const ax = anchor && typeof anchor.x === 'number' ? anchor.x : window.innerWidth / 2;
    const ay = anchor && typeof anchor.y === 'number' ? anchor.y : window.innerHeight / 2;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, ax - w / 2));
    let top = ay + 12;
    if (top + h > window.innerHeight - 8) top = Math.max(8, ay - h - 12);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  function setPopBody(text, metaText, isError) {
    if (!pop) return;
    const body = pop.querySelector('.tp-body');
    const meta = pop.querySelector('.tp-meta');
    if (body) { body.textContent = text || ''; body.classList.toggle('tp-error', !!isError); }
    if (meta) meta.textContent = metaText || '';
  }

  function showPop(anchor, opts) {
    hidePop();
    opts = opts || {};
    const to = opts.to || state.settings.translateTo || 'en';
    pop = el('div', { class: 'translate-pop', role: 'dialog', 'aria-label': 'Quick translation' });
    const head = el('div', { class: 'tp-head' });
    head.append(
      el('span', { class: 'tp-lang', text: LANG_NAME[to] || to }),
      el('span', { class: 'spacer' }),
      el('button', { class: 'tp-icon', title: 'Copy translation', onclick: () => {
        const b = pop && pop.querySelector('.tp-body');
        const txt = b ? b.textContent : '';
        if (!txt) return;
        try { navigator.clipboard.writeText(txt).then(() => PDFE.toast('Translation copied')); } catch (e) {}
      } }, svgIcon('copy')),
      el('button', { class: 'tp-icon', title: 'Open in Translate dialog', onclick: () => {
        const src = opts.source || '';
        hidePop();
        openTranslate(src, { to });
      } }, svgIcon('arrow')),
      el('button', { class: 'tp-icon', title: 'Close', onclick: hidePop }, svgIcon('close')),
    );
    const body = el('div', { class: 'tp-body', text: opts.loading || 'Translating…' });
    const meta = el('div', { class: 'tp-meta' });
    pop.append(head, body, meta);
    document.body.appendChild(pop);
    positionPop(anchor);
    return pop;
  }

  async function quickTranslate(text, anchor) {
    text = (text || '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (text.length > 8000) text = text.slice(0, 8000);
    const to = state.settings.translateTo || 'en';
    showPop(anchor, { to, source: text, loading: 'Translating…' });
    try {
      const res = await apiTranslate(text, 'auto', to);
      if (!pop) return;
      const det = res.detected && LANG_NAME[res.detected] ? LANG_NAME[res.detected] : res.detected;
      setPopBody(res.text || '', (det ? det + ' → ' : '') + (LANG_NAME[to] || to) + (res.provider === 'mymemory' ? ' · fallback' : ''));
      positionPop(anchor);
    } catch (e) {
      if (!pop) return;
      setPopBody(e.message || String(e), '', true);
      positionPop(anchor);
    }
  }

  /* ---------- Quick OCR translate: current page + 2 nearby pages ---------- */
  let ocrCache = { bytes: null, pages: {} };

  function ocrTextFor(page, onLog) {
    if (ocrCache.bytes !== state.bytes) ocrCache = { bytes: state.bytes, pages: {} };
    if (ocrCache.pages[page] !== undefined) return Promise.resolve(ocrCache.pages[page]);
    return PDFE.ocr.recognizePage(page, { onLog }).then((res) => {
      const text = ((res && res.text) || '').replace(/\s+/g, ' ').trim();
      ocrCache.pages[page] = text;
      return text;
    });
  }

  async function quickOcrTranslate(page, anchor) {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    if (!PDFE.ocr || !PDFE.ocr.recognizePage) { PDFE.toast('OCR is not available', 'warn'); return; }
    const total = state.pageSizes.length || 1;
    const to = state.settings.translateTo || 'en';
    const near = [];
    for (let p = Math.max(1, page - 2); p <= Math.min(total, page + 2); p++) if (p !== page) near.push(p);
    showPop(anchor, { to, loading: 'Reading page ' + page + ' with OCR…' });
    try {
      const text = await ocrTextFor(page, (m) => {
        if (m && m.status === 'recognizing text') setPopBody('Reading page ' + page + ' with OCR… ' + Math.round((m.progress || 0) * 100) + '%');
      });
      if (!pop) return;
      if (!text) { setPopBody('No text was recognized on page ' + page + '.', '', true); positionPop(anchor); return; }
      setPopBody('Translating…');
      const res = await apiTranslate(text, 'auto', to);
      if (!pop) return;
      const det = res.detected && LANG_NAME[res.detected] ? LANG_NAME[res.detected] : res.detected;
      setPopBody(res.text || '', (det ? det + ' → ' : '') + (LANG_NAME[to] || to) + ' · OCR page ' + page);
      positionPop(anchor);
      for (const p of near) {
        if (ocrCache.bytes !== state.bytes) break;
        try { await ocrTextFor(p); } catch (e) { break; }
      }
    } catch (e) {
      if (!pop) return;
      setPopBody('OCR failed: ' + ((e && e.message) || String(e)), '', true);
      positionPop(anchor);
    }
  }

  /* ---------- Selection pill ---------- */
  let pill = null;
  let pillText = '';
  let pillPos = null;

  function hidePill() {
    if (pill) { pill.remove(); pill = null; }
  }

  function showPill(x, y, text) {
    hidePill();
    pillText = text;
    pillPos = { x, y };
    pill = el('button', { class: 'translate-pill', title: 'Quick translate selected text', onclick: (e) => {
      e.preventDefault();
      e.stopPropagation();
      const t = pillText;
      const pos = pillPos;
      hidePill();
      quickTranslate(t, pos);
    } }, [svgIcon('translate'), 'Translate']);
    document.body.appendChild(pill);
    const w = pill.offsetWidth || 110;
    const h = pill.offsetHeight || 30;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2));
    const top = y + 10 + h > window.innerHeight ? y - h - 10 : y + 10;
    pill.style.left = left + 'px';
    pill.style.top = top + 'px';
  }

  function selectionContext() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return null;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (text.length < 2 || text.length > 8000) return null;
    let node = sel.anchorNode;
    if (node && node.nodeType === 3) node = node.parentElement;
    if (!node || !node.closest) return null;
    if (!node.closest('#viewer, .ocr-text, .ocr-text-box, .modal-body')) return null;
    if (node.closest('input, textarea, [contenteditable="true"]')) return null;
    let rect = null;
    try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (e) {}
    if (!rect || (!rect.width && !rect.height)) return null;
    return { text, x: rect.left + rect.width / 2, y: rect.bottom };
  }

  function init() {
    document.addEventListener('mouseup', (e) => {
      if (pill && pill.contains(e.target)) return;
      if (pop && pop.contains(e.target)) return;
      setTimeout(() => {
        const ctx = selectionContext();
        if (ctx) showPill(ctx.x, ctx.y, ctx.text);
        else hidePill();
      }, 10);
    });
    document.addEventListener('mousedown', (e) => {
      if (pill && !pill.contains(e.target)) hidePill();
      if (pop && !pop.contains(e.target)) hidePop();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { hidePop(); hidePill(); }
    });
    const scroller = document.getElementById('viewer-scroll');
    if (scroller) scroller.addEventListener('scroll', () => { hidePill(); hidePop(); }, { passive: true });
    window.addEventListener('resize', () => { hidePill(); hidePop(); });
  }

  PDFE.translate = { open: openTranslate, init, translate: apiTranslate, quick: quickTranslate, quickOcr: quickOcrTranslate, LANGS };
})();
