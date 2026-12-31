/* PDF OP — direct text editing and image editing (in-place, content-stream based) */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, clamp, round } = PDFE;
  const state = PDFE.state;

  let activeEditor = null;
  let imageActionPopover = null;
  let transformSession = null;
  const imageCache = {}; // pageNum -> [{x,y,w,h}]

  function clearOverlays() {
    $$('#viewer .edit-layer').forEach(l => { l.innerHTML = ''; });
    closeImageActions();
    cancelImageTransform(true);
  }

  function renderOverlays(pageNum) {
    const pv = PDFE.viewer.getPageView(pageNum);
    if (!pv || !pv.editLayer) return;
    const layer = pv.editLayer;
    layer.innerHTML = '';
    if (state.tool === 'editText') renderTextBoxes(pageNum, pv, layer);
    else if (state.tool === 'editImage') renderImageBoxes(pageNum, pv, layer);
  }

  /* ---------- Text editing ---------- */
  function unionSpanRects(spans, itemIndexes, wrapRect) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const idx of itemIndexes) {
      const sp = spans[idx];
      if (!sp) continue;
      const r = sp.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      x1 = Math.min(x1, r.left - wrapRect.left);
      y1 = Math.min(y1, r.top - wrapRect.top);
      x2 = Math.max(x2, r.right - wrapRect.left);
      y2 = Math.max(y2, r.bottom - wrapRect.top);
    }
    if (!isFinite(x1)) return null;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }

  async function renderTextBoxes(pageNum, pv, layer) {
    layer._editToken = (layer._editToken || 0) + 1;
    const token = layer._editToken;
    const analysis = await PDFE.pdftext.getPageAnalysis(pageNum);
    if (state.tool !== 'editText' || layer._editToken !== token) return;
    const pvNow = PDFE.viewer.getPageView(pageNum);
    if (!pvNow || pvNow.editLayer !== layer) return;
    layer.innerHTML = '';
    if (!pv.textLayer) return;
    const spans = Array.from(pv.textLayer.querySelectorAll('span'));
    const wrapRect = pv.wrap.getBoundingClientRect();
    for (const elInfo of analysis.elements) {
      const rect = unionSpanRects(spans, elInfo.itemIndexes, wrapRect);
      if (!rect || rect.w < 2 || rect.h < 2) continue;
      const box = el('div', {
        class: 'edit-box', dataset: { page: pageNum },
        style: { left: rect.x + 'px', top: rect.y + 'px', width: rect.w + 'px', height: rect.h + 'px' },
        title: 'Click to edit: ' + elInfo.text.slice(0, 60),
      });
      box.appendChild(el('span', { class: 'edit-tag', text: 'Edit text' }));
      box.addEventListener('click', (e) => { e.stopPropagation(); openTextEditor(pageNum, elInfo, spans); });
      layer.appendChild(box);
    }
  }

  function canvasPixelInfo(pageNum, rect) {
    const pv = PDFE.viewer.getPageView(pageNum);
    if (!pv || !pv.canvas) return { bg: '#ffffff', color: '#111827' };
    try {
      const wrapRect = pv.wrap.getBoundingClientRect();
      const canvas = pv.canvas;
      const kx = canvas.width / pv.wrap.clientWidth;
      const ky = canvas.height / pv.wrap.clientHeight;
      const x = Math.max(0, Math.floor(rect.left * kx));
      const y = Math.max(0, Math.floor(rect.top * ky));
      const w = Math.max(1, Math.min(canvas.width - x, Math.ceil(rect.width * kx)));
      const h = Math.max(1, Math.min(canvas.height - y, Math.ceil(rect.height * ky)));
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(x, y, w, h).data;
      let minLum = 999, textR = 17, textG = 24, textB = 39;
      let maxLum = -1, bgR = 255, bgG = 255, bgB = 255;
      const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 4000)));
      for (let py = 0; py < h; py += step) {
        for (let px = 0; px < w; px += step) {
          const i = (py * w + px) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum < minLum) { minLum = lum; textR = r; textG = g; textB = b; }
          if (lum > maxLum) { maxLum = lum; bgR = r; bgG = g; bgB = b; }
        }
      }
      return {
        bg: PDFE.rgb01ToHex(bgR / 255, bgG / 255, bgB / 255),
        color: minLum < 170 ? PDFE.rgb01ToHex(textR / 255, textG / 255, textB / 255) : '#111827',
      };
    } catch (e) {
      return { bg: '#ffffff', color: '#111827' };
    }
  }

  function cssForFamily(family) {
    if (family === 'serif') return "'Times New Roman', Times, serif";
    if (family === 'mono') return "'Courier New', Courier, monospace";
    return 'Helvetica, Arial, sans-serif';
  }

  function openTextEditor(pageNum, element, spans) {
    closeTextEditor(true);
    closeImageActions();
    cancelImageTransform(true);
    const pv = PDFE.viewer.getPageView(pageNum);
    if (!pv) return;
    const wrapRect = pv.wrap.getBoundingClientRect();
    const rect = unionSpanRects(spans, element.itemIndexes, wrapRect);
    if (!rect) return;
    const scroll = $('#viewer-scroll');
    const scrollRect = scroll.getBoundingClientRect();
    const scale = PDFE.viewer.getCurrentScale();
    const fontPx = element.size * scale;
    const info = canvasPixelInfo(pageNum, { left: rect.x, top: rect.y, width: rect.w, height: rect.h });
    const left = wrapRect.left - scrollRect.left + scroll.scrollLeft + rect.x;
    const top = wrapRect.top - scrollRect.top + scroll.scrollTop + rect.y;

    const editor = el('div', {
      class: 'inline-editor',
      contenteditable: 'true', spellcheck: 'false',
      style: {
        left: left + 'px', top: top + 'px', minWidth: Math.max(60, rect.w + 16) + 'px',
        fontSize: fontPx + 'px', fontFamily: element.font.css, fontWeight: element.font.bold ? '700' : '400',
        fontStyle: element.font.italic ? 'italic' : 'normal', color: element.colorHex, padding: '0',
        lineHeight: '1', background: info.bg,
      },
    });
    editor.textContent = element.text;

    const toolbar = el('div', { class: 'inline-editor-toolbar', style: { left: Math.max(8, left) + 'px', top: Math.max(4, top - 40) + 'px' } });
    const famSel = el('select', { title: 'Font' });
    famSel.appendChild(el('option', { value: 'match', text: 'PDF: ' + element.font.displayName }));
    famSel.appendChild(el('option', { value: 'sans', text: 'Sans (Helvetica)' }));
    famSel.appendChild(el('option', { value: 'serif', text: 'Serif (Times)' }));
    famSel.appendChild(el('option', { value: 'mono', text: 'Mono (Courier)' }));
    famSel.value = 'match';
    const sizeInp = el('input', { type: 'number', min: 4, max: 144, step: 0.5, value: round(element.size, 1), style: { width: '54px' }, title: 'Font size (pt)' });
    const boldBtn = el('button', { title: 'Bold' }, svgIcon('bold'));
    const italBtn = el('button', { title: 'Italic' }, svgIcon('italic'));
    const colorInp = el('input', { type: 'color', value: element.colorHex, title: 'Text color' });
    const alignBtns = {};
    for (const al of ['left', 'center', 'right']) alignBtns[al] = el('button', { title: 'Align ' + al }, svgIcon('align-' + al));
    const applyBtn = el('button', { class: 'primary', title: 'Apply (Ctrl+Enter)' }, svgIcon('check'));
    const cancelBtn = el('button', { title: 'Cancel (Esc)' }, svgIcon('close'));
    toolbar.append(famSel, sizeInp, boldBtn, italBtn, colorInp, alignBtns.left, alignBtns.center, alignBtns.right, applyBtn, cancelBtn);

    const ed = {
      pageNum, element, editor, toolbar, family: 'match', fontSize: element.size,
      bold: element.font.bold, italic: element.font.italic, color: element.colorHex, align: 'left', bg: info.bg,
    };
    activeEditor = ed;

    const syncStyle = () => {
      editor.style.fontFamily = ed.family === 'match' ? element.font.css : cssForFamily(ed.family);
      editor.style.fontWeight = ed.bold ? '700' : '400';
      editor.style.fontStyle = ed.italic ? 'italic' : 'normal';
      editor.style.fontSize = (ed.fontSize * scale) + 'px';
      editor.style.color = ed.color;
      editor.style.textAlign = ed.align;
      boldBtn.style.background = ed.bold ? 'rgba(56,189,248,.35)' : '';
      italBtn.style.background = ed.italic ? 'rgba(56,189,248,.35)' : '';
      for (const al of Object.keys(alignBtns)) alignBtns[al].style.background = ed.align === al ? 'rgba(56,189,248,.35)' : '';
      editor.style.height = 'auto';
      editor.style.height = Math.max(rect.h, editor.scrollHeight) + 'px';
    };
    famSel.addEventListener('change', () => { ed.family = famSel.value; syncStyle(); });
    sizeInp.addEventListener('change', () => { const v = parseFloat(sizeInp.value); if (!isNaN(v)) { ed.fontSize = clamp(v, 4, 144); syncStyle(); } });
    boldBtn.addEventListener('click', () => { ed.bold = !ed.bold; syncStyle(); });
    italBtn.addEventListener('click', () => { ed.italic = !ed.italic; syncStyle(); });
    colorInp.addEventListener('input', () => { ed.color = colorInp.value; syncStyle(); });
    for (const al of Object.keys(alignBtns)) alignBtns[al].addEventListener('click', () => { ed.align = al; syncStyle(); });
    applyBtn.addEventListener('click', applyTextEditor);
    cancelBtn.addEventListener('click', () => closeTextEditor(true));
    editor.addEventListener('input', () => { editor.style.height = 'auto'; editor.style.height = Math.max(rect.h, editor.scrollHeight) + 'px'; });
    editor.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); closeTextEditor(true); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); applyTextEditor(); }
    });
    toolbar.addEventListener('pointerdown', (e) => e.stopPropagation());

    scroll.appendChild(editor);
    scroll.appendChild(toolbar);
    syncStyle();
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  async function applyTextEditor() {
    if (!activeEditor || activeEditor.applying) return;
    const ed = activeEditor;
    const text = (ed.editor.innerText || '').replace(/\n$/, '');
    const unchanged = text === ed.element.text && ed.family === 'match' && ed.bold === ed.element.font.bold &&
      ed.italic === ed.element.font.italic && ed.color === ed.element.colorHex && Math.abs(ed.fontSize - ed.element.size) < 0.05;
    if (unchanged) { closeTextEditor(true); return; }
    ed.applying = true;
    const applyBtn = ed.toolbar.querySelector('.primary');
    if (applyBtn) applyBtn.disabled = true;
    try {
      const newBytes = await PDFE.pdftext.applyTextEdit(ed.element, text, {
        family: ed.family === 'match' ? null : ed.family,
        bold: ed.bold, italic: ed.italic, color: ed.color, fontSize: ed.fontSize,
      });
      if (activeEditor === ed) closeTextEditor(true);
      PDFE.history.snapshot('edit text');
      state.bytes = newBytes;
      PDFE.markDirty();
      const scroll = $('#viewer-scroll');
      const st = scroll.scrollTop, sl = scroll.scrollLeft;
      await PDFE.viewer.loadDocument();
      scroll.scrollTop = st; scroll.scrollLeft = sl;
      PDFE.ui.updateAll();
      PDFE.toast('Text updated in PDF');
    } catch (e) {
      console.error(e);
      ed.applying = false;
      if (applyBtn) applyBtn.disabled = false;
      PDFE.toast('Could not edit text: ' + e.message, 'error');
    }
  }

  function closeTextEditor(silent) {
    if (!activeEditor) return;
    const ed = activeEditor;
    activeEditor = null;
    ed.editor.remove();
    ed.toolbar.remove();
    if (!silent) PDFE.viewer.renderAnnotations(ed.pageNum);
  }

  /* ---------- Image editing ---------- */
  async function detectPageImages(pageNum) {
    if (imageCache[pageNum]) return imageCache[pageNum];
    const out = [];
    try {
      const page = await state.pdfDoc.getPage(pageNum);
      const ops = await page.getOperatorList();
      const OPS = pdfjsLib.OPS;
      const ps = state.pageSizes[pageNum - 1];
      let ctm = [1, 0, 0, 1, 0, 0];
      const stack = [];
      const mul = (m, n) => [
        m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
      ];
      const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      const imageOps = new Set([
        OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject,
        OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectGroup, OPS.paintSolidColorImageMask,
      ].filter(v => v !== undefined));
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i], args = ops.argsArray[i];
        if (fn === OPS.save) stack.push(ctm.slice());
        else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
        else if (fn === OPS.transform) ctm = mul(ctm, args);
        else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm.slice()); if (args && args[0]) ctm = mul(ctm, args[0]); }
        else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
        else if (imageOps.has(fn)) {
          if (fn === OPS.paintImageXObjectRepeat) continue;
          const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => apply(ctm, x, y));
          const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
          const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
          const w = x2 - x1, h = y2 - y1;
          if (w > 10 && h > 10 && w < ps.w * 1.5 && h < ps.h * 1.5) {
            const rect = { x: x1, y: ps.h - y2, w, h };
            if (!out.some(r => Math.abs(r.x - rect.x) < 2 && Math.abs(r.y - rect.y) < 2 && Math.abs(r.w - rect.w) < 2 && Math.abs(r.h - rect.h) < 2)) out.push(rect);
          }
        }
      }
    } catch (e) { console.warn('image detection failed', e); }
    imageCache[pageNum] = out;
    return out;
  }

  async function renderImageBoxes(pageNum, pv, layer) {
    const s = PDFE.viewer.getCurrentScale();
    const ps = state.pageSizes[pageNum - 1];
    const rot = ((ps.rotate % 360) + 360) % 360;
    for (const a of PDFE.annotationsForPage(pageNum)) {
      if (a.type !== 'image' && a.type !== 'signature') continue;
      const box = el('div', {
        class: 'edit-box image-box', dataset: { page: pageNum, annot: a.id },
        style: { left: a.x * s + 'px', top: a.y * s + 'px', width: a.w * s + 'px', height: a.h * s + 'px' },
        title: 'Placed image — click to select and edit',
      });
      box.appendChild(el('span', { class: 'edit-tag', text: a.type === 'signature' ? 'Signature' : 'Image' }));
      box.addEventListener('click', (e) => {
        e.stopPropagation();
        PDFE.setTool('select');
        PDFE.selectAnnotation(a.id);
      });
      layer.appendChild(box);
    }
    if (rot !== 0) return;
    layer._editToken = (layer._editToken || 0) + 1;
    const token = layer._editToken;
    const ops = await PDFE.pdftext.getImageOps(pageNum);
    if (state.tool !== 'editImage' || layer._editToken !== token) return;
    const pvNow = PDFE.viewer.getPageView(pageNum);
    if (!pvNow || pvNow.editLayer !== layer) return;
    for (const op of ops) {
      const r = op.rect;
      if (r.w * s < 12 || r.h * s < 12) continue;
      const box = el('div', {
        class: 'edit-box image-box', dataset: { page: pageNum },
        style: { left: r.x * s + 'px', top: r.y * s + 'px', width: r.w * s + 'px', height: r.h * s + 'px' },
        title: 'PDF image — click for replace / crop / resize / remove',
      });
      box.appendChild(el('span', { class: 'edit-tag', text: 'Image' }));
      box.addEventListener('click', (e) => { e.stopPropagation(); openImageActions(pageNum, op, box); });
      layer.appendChild(box);
    }
  }

  function extractRegionDataURL(pageNum, rect) {
    const pv = PDFE.viewer.getPageView(pageNum);
    if (!pv || !pv.canvas) return null;
    const s = PDFE.viewer.getCurrentScale();
    const ps = state.pageSizes[pageNum - 1];
    const rot = ((ps.rotate % 360) + 360) % 360;
    if (rot !== 0) return null;
    const canvas = pv.canvas;
    const kx = canvas.width / pv.wrap.clientWidth;
    const ky = canvas.height / pv.wrap.clientHeight;
    const sx = Math.max(0, Math.round(rect.x * s * kx));
    const sy = Math.max(0, Math.round(rect.y * s * ky));
    const sw = Math.max(1, Math.min(canvas.width - sx, Math.round(rect.w * s * kx)));
    const sh = Math.max(1, Math.min(canvas.height - sy, Math.round(rect.h * s * ky)));
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    c.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return c.toDataURL('image/png');
  }

  async function cropDataURL(dataURL, crop) {
    const img = await PDFE.loadImage(dataURL);
    const sx = Math.round(crop.x * img.naturalWidth);
    const sy = Math.round(crop.y * img.naturalHeight);
    const sw = Math.max(1, Math.round(crop.w * img.naturalWidth));
    const sh = Math.max(1, Math.round(crop.h * img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    return c.toDataURL('image/png');
  }

  function closeImageActions() {
    if (imageActionPopover) { imageActionPopover.remove(); imageActionPopover = null; }
  }

  async function applyImageChange(pageNum, op, opts, label) {
    try {
      const newBytes = await PDFE.pdftext.applyImageOp(pageNum, op, opts);
      PDFE.history.snapshot(label || 'edit image');
      state.bytes = newBytes;
      PDFE.markDirty();
      const scroll = $('#viewer-scroll');
      const st = scroll.scrollTop, sl = scroll.scrollLeft;
      await PDFE.viewer.loadDocument();
      scroll.scrollTop = st; scroll.scrollLeft = sl;
      PDFE.ui.updateAll();
      PDFE.toast(label === 'remove' ? 'Image removed from PDF' : label === 'crop' ? 'Image cropped in PDF' : 'Image replaced in PDF');
    } catch (e) {
      console.error(e);
      PDFE.toast('Could not edit image: ' + e.message, 'error');
    }
  }

  function openImageActions(pageNum, op, boxEl) {
    closeImageActions();
    const pv = PDFE.viewer.getPageView(pageNum);
    if (!pv) return;
    const rect = op.rect;
    const s = PDFE.viewer.getCurrentScale();
    const wrapRect = pv.wrap.getBoundingClientRect();
    const scroll = $('#viewer-scroll');
    const scrollRect = scroll.getBoundingClientRect();
    const left = wrapRect.left - scrollRect.left + scroll.scrollLeft + rect.x * s;
    const top = wrapRect.top - scrollRect.top + scroll.scrollTop + (rect.y + rect.h) * s + 8;
    const pop = el('div', { class: 'popover', style: { left: Math.max(8, Math.min(window.innerWidth - 270, left)) + 'px', top: Math.max(60, Math.min(window.innerHeight - 230, top)) + 'px', width: '230px' } });
    pop.appendChild(el('div', { style: { fontWeight: '700', fontSize: '12.5px', marginBottom: '4px' }, text: 'Image actions' }));
    pop.appendChild(el('div', { style: { fontSize: '11px', color: 'var(--muted)', marginBottom: '8px' }, text: `${Math.round(rect.w)} × ${Math.round(rect.h)} pt · edits the PDF content directly` }));

    const mkBtn = (icon, label, fn) => el('button', { class: 'btn sm block', style: { justifyContent: 'flex-start', marginBottom: '5px' }, onclick: fn }, [svgIcon(icon), label]);

    pop.appendChild(mkBtn('replace', 'Replace image…', async () => {
      closeImageActions();
      const file = await PDFE.annotations.pickImageFile();
      if (!file) return;
      const data = await PDFE.annotations.normalizeImageFile(file, 1600);
      await applyImageChange(pageNum, op, { dataURL: data.dataURL }, 'replace');
    }));

    pop.appendChild(mkBtn('crop', 'Crop image', () => {
      closeImageActions();
      const dataURL = extractRegionDataURL(pageNum, rect);
      if (!dataURL) { PDFE.toast('Could not read image region', 'error'); return; }
      PDFE.annotations.openCropModal({ src: dataURL, crop: { x: 0, y: 0, w: 1, h: 1 } }, async (crop) => {
        try {
          const cropped = await cropDataURL(dataURL, crop);
          await applyImageChange(pageNum, op, { dataURL: cropped }, 'crop');
        } catch (e) { console.error(e); PDFE.toast('Could not crop image: ' + e.message, 'error'); }
      });
    }));

    pop.appendChild(mkBtn('rotate', 'Resize & rotate', () => {
      closeImageActions();
      const dataURL = extractRegionDataURL(pageNum, rect);
      if (!dataURL) { PDFE.toast('Could not read image region', 'error'); return; }
      startImageTransform(pageNum, op, dataURL);
    }));

    pop.appendChild(mkBtn('save', 'Download image', () => {
      closeImageActions();
      const dataURL = extractRegionDataURL(pageNum, rect);
      if (!dataURL) { PDFE.toast('Could not read image region', 'error'); return; }
      const bytes = PDFE.dataURLToBytes(dataURL);
      const base = String(state.name || 'document.pdf').replace(/\.pdf$/i, '');
      PDFE.downloadBlob(new Blob([bytes], { type: 'image/png' }),
        `${base}-image-page-${pageNum}.png`);
      PDFE.toast('Image downloaded');
    }));

    pop.appendChild(mkBtn('trash', 'Remove image', async () => {
      closeImageActions();
      await applyImageChange(pageNum, op, { remove: true }, 'remove');
    }));

    pop.appendChild(el('button', { class: 'btn sm block ghost', onclick: closeImageActions }, 'Cancel'));
    $('#popover-root').appendChild(pop);
    imageActionPopover = pop;
  }

  /* ---------- Image transform session (resize & rotate, applied to PDF content) ---------- */
  function cancelImageTransform(silent) {
    if (!transformSession) return;
    const s = transformSession;
    transformSession = null;
    if (s.box) s.box.remove();
    if (s.toolbar) s.toolbar.remove();
    window.removeEventListener('pointermove', s.onMove);
    window.removeEventListener('pointerup', s.onUp);
    if (!silent) PDFE.toast('Resize cancelled');
  }

  function startImageTransform(pageNum, op, dataURL) {
    cancelImageTransform(true);
    const pv = PDFE.viewer.getPageView(pageNum);
    if (!pv) return;
    const scroll = $('#viewer-scroll');
    const scale = PDFE.viewer.getCurrentScale();
    const wrapRect = pv.wrap.getBoundingClientRect();
    const scrollRect = scroll.getBoundingClientRect();
    const originX = wrapRect.left - scrollRect.left + scroll.scrollLeft;
    const originY = wrapRect.top - scrollRect.top + scroll.scrollTop;

    const session = {
      pageNum, op, dataURL, scale, originX, originY,
      rect: { x: op.rect.x, y: op.rect.y, w: op.rect.w, h: op.rect.h },
      rotation: 0,
      box: null, toolbar: null, onMove: null, onUp: null, drag: null,
    };
    transformSession = session;

    const box = el('div', { class: 'img-transform-box' });
    box.appendChild(el('img', { src: dataURL, draggable: 'false' }));
    const handles = {};
    for (const dir of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
      const h = el('div', { class: 'img-transform-handle h-' + dir, dataset: { dir } });
      h.addEventListener('pointerdown', (e) => startDrag(e, dir));
      box.appendChild(h);
      handles[dir] = h;
    }
    const rotH = el('div', { class: 'img-transform-handle h-rot', title: 'Drag to rotate' });
    rotH.addEventListener('pointerdown', (e) => startDrag(e, 'rot'));
    box.appendChild(rotH);
    scroll.appendChild(box);
    session.box = box;

    const toolbar = el('div', { class: 'inline-editor-toolbar img-transform-toolbar' });
    toolbar.appendChild(el('span', { class: 'img-transform-hint', text: 'Drag handles to resize · round handle to rotate' }));
    const applyBtn = el('button', { class: 'primary', title: 'Apply to PDF' }, svgIcon('check'));
    const cancelBtn = el('button', { title: 'Cancel' }, svgIcon('close'));
    toolbar.append(applyBtn, cancelBtn);
    scroll.appendChild(toolbar);
    session.toolbar = toolbar;

    const layout = () => {
      const r = session.rect;
      box.style.left = (originX + r.x * scale) + 'px';
      box.style.top = (originY + r.y * scale) + 'px';
      box.style.width = (r.w * scale) + 'px';
      box.style.height = (r.h * scale) + 'px';
      box.style.transform = `rotate(${session.rotation}deg)`;
      toolbar.style.left = Math.max(8, originX + r.x * scale) + 'px';
      toolbar.style.top = Math.max(4, originY + r.y * scale - 40) + 'px';
    };
    layout();

    function startDrag(e, dir) {
      e.preventDefault();
      e.stopPropagation();
      const start = { x: e.clientX, y: e.clientY };
      const r0 = { x: session.rect.x, y: session.rect.y, w: session.rect.w, h: session.rect.h };
      const rot0 = session.rotation;
      const cx = originX + (r0.x + r0.w / 2) * scale;
      const cy = originY + (r0.y + r0.h / 2) * scale;
      const startAng = Math.atan2(e.clientY - cy, e.clientX - cx) * 180 / Math.PI;
      session.drag = { dir, start, r0, rot0, cx, cy, startAng };
    }
    session.onMove = (e) => {
      const d = session.drag;
      if (!d) return;
      if (d.dir === 'rot') {
        const ang = Math.atan2(e.clientY - d.cy, e.clientX - d.cx) * 180 / Math.PI;
        let deg = d.rot0 + (ang - d.startAng);
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        session.rotation = Math.round(deg * 10) / 10;
        layout();
        return;
      }
      const dx = (e.clientX - d.start.x) / scale;
      const dy = (e.clientY - d.start.y) / scale;
      const rad = d.rot0 * Math.PI / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      const ldx = dx * cos + dy * sin;
      const ldy = -dx * sin + dy * cos;
      const r0 = d.r0;
      let x1 = r0.x, y1 = r0.y, x2 = r0.x + r0.w, y2 = r0.y + r0.h;
      const dir = d.dir;
      if (dir.includes('w')) x1 += ldx;
      if (dir.includes('e')) x2 += ldx;
      if (dir.includes('n')) y1 += ldy;
      if (dir.includes('s')) y2 += ldy;
      const min = 12;
      if (x2 - x1 < min) { if (dir.includes('w')) x1 = x2 - min; else x2 = x1 + min; }
      if (y2 - y1 < min) { if (dir.includes('n')) y1 = y2 - min; else y2 = y1 + min; }
      const nw = x2 - x1, nh = y2 - y1;
      const oppX = dir.includes('w') ? r0.x + r0.w : r0.x;
      const oppY = dir.includes('n') ? r0.y + r0.h : r0.y;
      const c0x = r0.x + r0.w / 2, c0y = r0.y + r0.h / 2;
      const c1x = (x1 + x2) / 2, c1y = (y1 + y2) / 2;
      const relx = oppX - c0x, rely = oppY - c0y;
      const px = c0x + relx * cos - rely * sin;
      const py = c0y + relx * sin + rely * cos;
      const relx2 = oppX - c1x, rely2 = oppY - c1y;
      const ncx = px - (relx2 * cos - rely2 * sin);
      const ncy = py - (relx2 * sin + rely2 * cos);
      session.rect = { x: ncx - nw / 2, y: ncy - nh / 2, w: nw, h: nh };
      layout();
    };
    session.onUp = () => { session.drag = null; };
    window.addEventListener('pointermove', session.onMove);
    window.addEventListener('pointerup', session.onUp);

    cancelBtn.addEventListener('click', () => cancelImageTransform(false));
    applyBtn.addEventListener('click', async () => {
      applyBtn.disabled = true;
      const r = session.rect, rot = session.rotation;
      try {
        const newBytes = await PDFE.pdftext.applyImageOp(pageNum, op, { dataURL, rect: r, rotation: rot });
        cancelImageTransform(true);
        PDFE.history.snapshot('resize image');
        state.bytes = newBytes;
        PDFE.markDirty();
        const st = scroll.scrollTop, sl = scroll.scrollLeft;
        await PDFE.viewer.loadDocument();
        scroll.scrollTop = st; scroll.scrollLeft = sl;
        PDFE.ui.updateAll();
        PDFE.toast('Image resized in PDF');
      } catch (e) {
        console.error(e);
        applyBtn.disabled = false;
        PDFE.toast('Could not resize image: ' + e.message, 'error');
      }
    });
  }

  function init() {
    document.addEventListener('pointerdown', (e) => {
      if (imageActionPopover && !e.target.closest('.popover') && !e.target.closest('.edit-box')) closeImageActions();
      if (activeEditor && !e.target.closest('.inline-editor') && !e.target.closest('.inline-editor-toolbar')) {
        applyTextEditor();
      }
    }, true);
  }

  PDFE.edit = { renderOverlays, clearOverlays, init, detectPageImages, closeTextEditor, closeImageActions, cancelImageTransform };
})();
