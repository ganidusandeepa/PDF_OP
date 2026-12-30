/* PDF OP — document state, history, and PDF save pipeline */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { uid, deepClone, hexToRgb01, round } = PDFE;

  const state = {
    bytes: null,
    name: 'Untitled.pdf',
    pdfDoc: null,
    pageSizes: [],
    annotations: [],
    comments: [],
    bookmarks: [],
    pdfFields: [],
    zoom: 1,
    fitMode: 'width',
    layout: 'continuous',
    currentPage: 1,
    tool: 'select',
    selectedId: null,
    mode: 'edit', // edit | review | sign
    review: null,
    sign: null,
    dirty: false,
    undoStack: [],
    redoStack: [],
    formValues: {},
    fillMode: false,
    protection: null,
    author: 'You',
    settings: { highContrast: false, largeUI: false, compact: false, theme: 'light', themeAnimations: true, accent: '#2563eb', uiScale: 100, viewerBg: 'default', hideToolLabels: false, hideStatusBar: false, hideProps: false, hideSidebar: false, defaultLayout: 'continuous', defaultFit: 'width', defaultPanel: 'thumbs', highlightColor: '#ffe066', translateTo: 'en', raRate: 1, raVoice: '' },
    serverOnline: false,
  };

  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem('pdfe.settings') || '{}');
      Object.assign(state.settings, s);
      state.author = localStorage.getItem('pdfe.author') || 'You';
    } catch (e) {}
  }
  function saveSettings() {
    try {
      localStorage.setItem('pdfe.settings', JSON.stringify(state.settings));
      localStorage.setItem('pdfe.author', state.author);
    } catch (e) {}
  }
  loadSettings();

  function updateHistoryButtons() {
    const u = document.getElementById('btn-undo');
    const r = document.getElementById('btn-redo');
    if (u) u.disabled = !state.undoStack.length;
    if (r) r.disabled = !state.redoStack.length;
  }

  const history = {
    snapshot(label) {
      if (!state.bytes) return;
      state.undoStack.push({
        bytes: state.bytes,
        annotations: deepClone(state.annotations),
        bookmarks: deepClone(state.bookmarks),
        label: label || 'edit',
      });
      if (state.undoStack.length > 40) state.undoStack.shift();
      state.redoStack = [];
      updateHistoryButtons();
    },
    async restore(snap) {
      state.bytes = snap.bytes;
      state.annotations = deepClone(snap.annotations);
      state.bookmarks = deepClone(snap.bookmarks);
      state.selectedId = null;
      state.dirty = true;
      await PDFE.viewer.loadDocument();
      PDFE.ui.updateAll();
    },
    async undo() {
      if (!state.undoStack.length) return;
      const cur = { bytes: state.bytes, annotations: deepClone(state.annotations), bookmarks: deepClone(state.bookmarks) };
      const snap = state.undoStack.pop();
      state.redoStack.push(cur);
      await history.restore(snap);
      updateHistoryButtons();
      PDFE.toast('Undid ' + (snap.label || 'change'));
    },
    async redo() {
      if (!state.redoStack.length) return;
      const cur = { bytes: state.bytes, annotations: deepClone(state.annotations), bookmarks: deepClone(state.bookmarks) };
      const snap = state.redoStack.pop();
      state.undoStack.push(cur);
      await history.restore(snap);
      updateHistoryButtons();
      PDFE.toast('Redid change');
    },
  };

  function markDirty(flag) {
    state.dirty = flag !== false;
    PDFE.ui.updateStatus();
  }

  function getPageSize(pageNum) {
    return state.pageSizes[pageNum - 1] || { w: 595.28, h: 841.89, rotate: 0 };
  }
  function annotationsForPage(pageNum) {
    return state.annotations.filter(a => a.page === pageNum);
  }
  function getAnnotation(id) {
    return state.annotations.find(a => a.id === id) || null;
  }

  let syncTimer = null;
  function scheduleReviewSync() {
    if (!state.review || !PDFE.api.online) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      if (!state.review) return;
      PDFE.api.updateAnnotations(state.review.id, state.annotations.filter(a => !a.imported), state.review._deleted || [], state.author).catch(e => console.warn('sync failed', e));
    }, 350);
  }

  function addAnnotation(a, opts) {
    if (!a.id) a.id = uid(a.type || 'a');
    a.createdAt = a.createdAt || Date.now();
    a.updatedAt = Date.now();
    if (!a.author) a.author = state.author;
    state.annotations.push(a);
    markDirty();
    if (!opts || !opts.silent) {
      PDFE.viewer.renderAnnotations(a.page);
      PDFE.ui.updatePanels();
      scheduleReviewSync();
    }
    return a;
  }

  function updateAnnotation(id, patch, opts) {
    const a = getAnnotation(id);
    if (!a) return null;
    Object.assign(a, patch);
    a.updatedAt = Date.now();
    markDirty();
    if (!opts || !opts.silent) {
      PDFE.viewer.renderAnnotations(a.page);
      PDFE.ui.updateProps();
      PDFE.ui.updatePanels();
      scheduleReviewSync();
    }
    return a;
  }

  function removeAnnotation(id, opts) {
    const a = getAnnotation(id);
    if (!a) return;
    if (a.imported) { PDFE.toast('This note is embedded in the PDF and is read-only here.', 'warn'); return; }
    state.annotations = state.annotations.filter(x => x.id !== id);
    if (state.selectedId === id) state.selectedId = null;
    if (state.review) {
      state.review._deleted = state.review._deleted || [];
      state.review._deleted.push(id);
    }
    markDirty();
    if (!opts || !opts.silent) {
      PDFE.viewer.renderAnnotations(a.page);
      PDFE.ui.updateProps();
      PDFE.ui.updatePanels();
      scheduleReviewSync();
    }
  }

  function selectAnnotation(id) {
    state.selectedId = id || null;
    PDFE.viewer.refreshSelection();
    PDFE.ui.updateProps();
  }

  function setTool(tool) {
    state.tool = tool;
    if (tool !== 'select') state.selectedId = null;
    document.body.classList.toggle('tool-active', tool !== 'select' && tool !== 'hand');
    document.body.classList.toggle('tool-hand', tool === 'hand');
    PDFE.$$('.tool-btn[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
    PDFE.viewer.refreshToolMode();
    PDFE.ui.updateProps();
    PDFE.viewer.refreshSelection();
  }

  /* ---------- Loading ---------- */
  async function loadBytes(bytes, name, opts) {
    opts = opts || {};
    state.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    state.name = name || 'document.pdf';
    if (!opts.keepAnnotations) {
      state.annotations = [];
      state.bookmarks = [];
    }
    if (!opts.keepHistory) {
      state.undoStack = [];
      state.redoStack = [];
      updateHistoryButtons();
    }
    state.selectedId = null;
    state.currentPage = 1;
    state.formValues = {};
    state.fillMode = false;
    state.protection = opts.protection || null;
    const prefs = state.settings || {};
    state.layout = prefs.defaultLayout || 'continuous';
    state.fitMode = prefs.defaultFit || 'width';
    if (state.fitMode === 'none') state.zoom = 1;
    state.dirty = !!opts.dirty;
    await PDFE.viewer.loadDocument();
    if (PDFE.protect && PDFE.protect.refresh) PDFE.protect.refresh();
    PDFE.ui.updateAll();
  }

  async function openFile(file) {
    if (!file) return;
    const lower = (file.name || '').toLowerCase();
    if (!lower.endsWith('.pdf') && file.type !== 'application/pdf') {
      PDFE.toast('That is not a PDF — use Create to convert it.', 'warn');
      return;
    }
    PDFE.busy(true, 'Opening ' + file.name + '…');
    try {
      const buf = await PDFE.readFileAsArrayBuffer(file);
      const bytes = new Uint8Array(buf);
      if (bytes.length < 5 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== '%PDF') {
        throw new Error('Not a valid PDF file');
      }
      await loadBytes(bytes, file.name);
      PDFE.toast('Opened ' + file.name);
    } catch (e) {
      console.error(e);
      PDFE.toast('Could not open PDF: ' + e.message, 'error');
    } finally {
      PDFE.busy(false);
    }
  }

  async function newBlank(width, height) {
    const { PDFDocument } = PDFLib;
    const doc = await PDFDocument.create();
    doc.addPage([width || 595.28, height || 841.89]);
    const bytes = await doc.save();
    await loadBytes(bytes, 'Untitled.pdf');
  }

  /* ---------- Save pipeline ---------- */
  function addAnnotToPage(doc, page, annot) {
    const { PDFName, PDFArray } = PDFLib;
    const ref = annot.ref || doc.context.register(annot);
    const existing = page.node.lookup(PDFName.of('Annots'));
    if (existing instanceof PDFArray) existing.push(ref);
    else page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
  }

  function buildCalcJS(expr) {
    const reserved = new Set(['sum', 'min', 'max', 'round', 'abs', 'Math', 'Number', 'parseFloat', 'isNaN', 'true', 'false', 'null']);
    const jsExpr = String(expr).replace(/[A-Za-z_][A-Za-z0-9_]*/g, (m, offset, str) => {
      const after = str.slice(offset + m.length).match(/^\s*\(/);
      if (after) {
        if (m === 'sum') return '__sum';
        if (m === 'min' || m === 'max' || m === 'round' || m === 'abs') return 'Math.' + m;
        return m;
      }
      if (reserved.has(m)) return m;
      return '__v(' + JSON.stringify(m) + ')';
    });
    return 'var __v=function(n){var f=this.getField(n);if(!f)return 0;var x=parseFloat(f.value);return isNaN(x)?0:x;}.bind(this);' +
      'var __sum=function(){var s=0;for(var i=0;i<arguments.length;i++)s+=(Number(arguments[i])||0);return s;};' +
      'event.value = (' + jsExpr + ');';
  }

  function evalCalc(expr, values) {
    // Safe arithmetic evaluator for form calculations (no eval / new Function).
    const src = String(expr || '');
    let i = 0;
    const skip = () => { while (i < src.length && /\s/.test(src[i])) i++; };
    const val = n => { const x = parseFloat(values[n]); return isNaN(x) ? 0 : x; };
    const fnMap = {
      sum: (...a) => a.reduce((s, v) => s + (Number(v) || 0), 0),
      min: Math.min, max: Math.max, round: Math.round, abs: Math.abs,
      Number: Number, parseFloat: parseFloat, isNaN: isNaN,
    };
    function parsePrimary() {
      skip();
      if (i >= src.length) { return 0; }
      if (src[i] === '(') {
        i++;
        const v = parseAdd();
        skip();
        if (src[i] !== ')') throw new Error('expected )');
        i++;
        return v;
      }
      const num = /^(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (num) { i += num[0].length; return parseFloat(num[0]); }
      const idm = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?/.exec(src.slice(i));
      if (!idm) throw new Error('unexpected token');
      let name = idm[0];
      i += name.length;
      if (name.startsWith('Math.')) name = name.slice(5);
      skip();
      if (src[i] === '(') {
        if (!Object.prototype.hasOwnProperty.call(fnMap, name)) throw new Error('unknown function');
        i++;
        const args = [];
        skip();
        if (src[i] !== ')') {
          for (;;) {
            args.push(parseAdd());
            skip();
            if (src[i] === ',') { i++; continue; }
            break;
          }
        }
        if (src[i] !== ')') throw new Error('expected )');
        i++;
        return fnMap[name](...args);
      }
      if (name === 'true') return 1;
      if (name === 'false' || name === 'null') return 0;
      return val(name);
    }
    function parseUnary() {
      skip();
      if (src[i] === '+') { i++; return +parseUnary(); }
      if (src[i] === '-') { i++; return -parseUnary(); }
      return parsePrimary();
    }
    function parseMul() {
      let v = parseUnary();
      for (;;) {
        skip();
        const op = src[i];
        if (op === '*' || op === '/' || op === '%') { i++; const r = parseUnary(); v = op === '*' ? v * r : op === '/' ? v / r : v % r; }
        else return v;
      }
    }
    function parseAdd() {
      let v = parseMul();
      for (;;) {
        skip();
        const op = src[i];
        if (op === '+' || op === '-') { i++; const r = parseMul(); v = op === '+' ? v + r : v - r; }
        else return v;
      }
    }
    try {
      const out = parseAdd();
      skip();
      if (i !== src.length) return '';
      return (typeof out === 'number' && isFinite(out)) ? Math.round(out * 100) / 100 : '';
    } catch (e) { return ''; }
  }

  async function imageBytesForAnnotation(a) {
    const img = await PDFE.loadImage(a.src);
    const crop = a.crop || { x: 0, y: 0, w: 1, h: 1 };
    const full = crop.x === 0 && crop.y === 0 && crop.w === 1 && crop.h === 1;
    if (full && /^data:image\/(png|jpeg|jpg);/i.test(a.src)) {
      const { bytes, mime } = PDFE.dataURLToBytes(a.src);
      return { bytes, mime };
    }
    const sx = Math.round(crop.x * img.naturalWidth);
    const sy = Math.round(crop.y * img.naturalHeight);
    const sw = Math.max(1, Math.round(crop.w * img.naturalWidth));
    const sh = Math.max(1, Math.round(crop.h * img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    const blob = await PDFE.canvasToBlob(c, 'image/png');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png' };
  }

  async function buildPdf(opts) {
    opts = opts || {};
    const { PDFDocument, degrees, rgb, PDFName, PDFString, PDFHexString, PDFArray, PDFBool } = PDFLib;
    const doc = await PDFDocument.load(state.bytes.slice(), { ignoreEncryption: true });
    doc.registerFontkit(fontkit);
    const fontCache = {};
    async function getFont(family, bold) {
      const key = PDFE.fonts.key(family, bold);
      if (fontCache[key]) return fontCache[key];
      const bytes = PDFE.fonts.bytes[key] || PDFE.fonts.bytes.sans;
      if (!bytes) throw new Error('Fonts not loaded');
      const f = await doc.embedFont(bytes, { subset: true });
      fontCache[key] = f;
      return f;
    }
    const pages = doc.getPages();
    const PAD_X = 4, PAD_Y = 3, LINE_H = 1.25, ASCENT = 0.971;

    function drawTextBlock(page, a, ph, font) {
      const fs = a.fontSize || 14;
      const family = a.fontFamily || 'sans';
      const bold = !!a.bold;
      const color = hexToRgb01(a.color || '#111827');
      const padX = a.padX !== undefined ? a.padX : PAD_X;
      const padY = a.padY !== undefined ? a.padY : PAD_Y;
      const boxY = ph - a.y - a.h;
      if (a.bg && a.bg !== 'transparent') {
        const bgc = hexToRgb01(a.bg);
        page.drawRectangle({ x: a.x, y: boxY, width: a.w, height: a.h, color: rgb(bgc.r, bgc.g, bgc.b), opacity: a.bgOpacity !== undefined ? a.bgOpacity : 1 });
      }
      if (a.border && a.border !== 'transparent') {
        const bdc = hexToRgb01(a.border);
        page.drawRectangle({ x: a.x, y: boxY, width: a.w, height: a.h, borderColor: rgb(bdc.r, bdc.g, bdc.b), borderWidth: a.borderWidth || 1 });
      }
      const lines = PDFE.fonts.wrap(a.text || '', Math.max(8, a.w - padX * 2), family, fs, bold);
      lines.forEach((line, i) => {
        if (!line) return;
        let lx = a.x + padX;
        const lw = PDFE.fonts.measure(line, family, fs, bold);
        if (a.align === 'center') lx = a.x + (a.w - lw) / 2;
        else if (a.align === 'right') lx = a.x + a.w - padX - lw;
        const baselineTop = a.y + padY + ASCENT * fs + i * LINE_H * fs;
        try {
          page.drawText(line, { x: lx, y: ph - baselineTop, size: fs, font, color: rgb(color.r, color.g, color.b) });
        } catch (e) {
          try { page.drawText(line.replace(/[^\x20-\x7E]/g, '?'), { x: lx, y: ph - baselineTop, size: fs, font, color: rgb(color.r, color.g, color.b) }); } catch (e2) {}
        }
      });
    }

    if (opts.includeAnnotations !== false) {
      for (const a of state.annotations) {
        if (a.imported) continue;
        if (a.type === 'sigField' && !a.filled) continue;
        const page = pages[a.page - 1];
        if (!page) continue;
        const ph = page.getHeight();
        try {
          if (a.type === 'highlight') {
            const c = hexToRgb01(a.color || '#ffe066');
            for (const r of (a.rects || [])) {
              page.drawRectangle({ x: r.x, y: ph - r.y - r.h, width: r.w, height: r.h, color: rgb(c.r, c.g, c.b), opacity: a.opacity !== undefined ? a.opacity : 0.42 });
            }
          } else if (a.type === 'underline' || a.type === 'strikethrough') {
            const c = hexToRgb01(a.color || '#e11d48');
            const th = a.width || 1.5;
            for (const r of (a.rects || [])) {
              const ly = a.type === 'underline' ? r.y + r.h - th / 2 - 0.5 : r.y + r.h / 2;
              page.drawLine({ start: { x: r.x, y: ph - ly }, end: { x: r.x + r.w, y: ph - ly }, thickness: th, color: rgb(c.r, c.g, c.b) });
            }
          } else if (a.type === 'draw') {
            const c = hexToRgb01(a.color || '#e11d48');
            const pts = a.points || [];
            for (let i = 1; i < pts.length; i++) {
              page.drawLine({
                start: { x: pts[i - 1][0], y: ph - pts[i - 1][1] },
                end: { x: pts[i][0], y: ph - pts[i][1] },
                thickness: a.width || 2, color: rgb(c.r, c.g, c.b), opacity: a.opacity !== undefined ? a.opacity : 1,
              });
            }
          } else if (a.type === 'text' || a.type === 'textEdit') {
            const font = await getFont(a.fontFamily || 'sans', !!a.bold);
            drawTextBlock(page, a, ph, font);
          } else if (a.type === 'callout') {
            const font = await getFont(a.fontFamily || 'sans', !!a.bold);
            const boxY = ph - a.y - a.h;
            const bg = hexToRgb01(a.bg || '#ffffff');
            const border = hexToRgb01(a.border || '#2563eb');
            const rad = 6;
            const path = `M ${rad} 0 H ${a.w - rad} Q ${a.w} 0 ${a.w} ${rad} V ${a.h - rad} Q ${a.w} ${a.h} ${a.w - rad} ${a.h} H ${rad} Q 0 ${a.h} 0 ${a.h - rad} V ${rad} Q 0 0 ${rad} 0 Z`;
            page.drawSvgPath(path, { x: a.x, y: ph - a.y, color: rgb(bg.r, bg.g, bg.b), borderColor: rgb(border.r, border.g, border.b), borderWidth: 1.2 });
            if (a.pointer) {
              const px = a.pointer.x, py = a.pointer.y;
              const cx = PDFE.clamp(px, a.x, a.x + a.w);
              const cy = PDFE.clamp(py, a.y, a.y + a.h);
              page.drawLine({ start: { x: cx, y: ph - cy }, end: { x: px, y: ph - py }, thickness: 1.2, color: rgb(border.r, border.g, border.b) });
              page.drawCircle({ x: px, y: ph - py, size: 2.4, color: rgb(border.r, border.g, border.b) });
            }
            drawTextBlock(page, Object.assign({}, a, { bg: 'transparent', border: 'transparent', padX: 8, padY: 5 }), ph, font);
          } else if (a.type === 'shape') {
            const hasStroke = a.stroke && a.stroke !== 'transparent' && (a.strokeWidth || 0) > 0;
            const stroke = hexToRgb01(hasStroke ? a.stroke : '#000000');
            const fill = a.fill && a.fill !== 'transparent' ? hexToRgb01(a.fill) : null;
            const sw = a.strokeWidth || 2;
            const boxY = ph - a.y - a.h;
            const strokeOpts = hasStroke ? { borderColor: rgb(stroke.r, stroke.g, stroke.b), borderWidth: sw } : {};
            if (a.shape === 'rect') {
              page.drawRectangle(Object.assign({ x: a.x, y: boxY, width: a.w, height: a.h, color: fill ? rgb(fill.r, fill.g, fill.b) : undefined, opacity: fill ? (a.fillOpacity !== undefined ? a.fillOpacity : 1) : undefined }, strokeOpts));
            } else if (a.shape === 'ellipse') {
              page.drawEllipse(Object.assign({ x: a.x + a.w / 2, y: boxY + a.h / 2, xScale: a.w / 2, yScale: a.h / 2, color: fill ? rgb(fill.r, fill.g, fill.b) : undefined }, strokeOpts));
            } else if (a.shape === 'line' || a.shape === 'arrow') {
              const x1 = a.x, y1 = ph - a.y, x2 = a.x + a.w, y2 = ph - (a.y + a.h);
              page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: sw, color: rgb(stroke.r, stroke.g, stroke.b) });
              if (a.shape === 'arrow') {
                const ang = Math.atan2(y2 - y1, x2 - x1);
                const hl = Math.max(8, sw * 3.5);
                for (const d of [0.45, -0.45]) {
                  page.drawLine({ start: { x: x2, y: y2 }, end: { x: x2 - hl * Math.cos(ang + d), y: y2 - hl * Math.sin(ang + d) }, thickness: sw, color: rgb(stroke.r, stroke.g, stroke.b) });
                }
              }
            }
          } else if (a.type === 'sigField') {
            if (a.src) {
              const { bytes, mime } = await imageBytesForAnnotation(a);
              const img = mime.includes('png') ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
              const k = Math.min(a.w / img.width, a.h / img.height);
              const dw = img.width * k, dh = img.height * k;
              page.drawImage(img, { x: a.x + (a.w - dw) / 2, y: ph - a.y - (a.h - dh) / 2 - dh, width: dw, height: dh });
            } else if (a.text) {
              const font = await getFont('sans', false);
              const fs = Math.min(a.fontSize || 12, a.h * 0.6);
              page.drawText(String(a.text), { x: a.x + 4, y: ph - a.y - a.h / 2 - fs * 0.35, size: fs, font, color: rgb(0.07, 0.09, 0.15) });
            }
          } else if (a.type === 'image' || a.type === 'signature') {
            const { bytes, mime } = await imageBytesForAnnotation(a);
            let img;
            if (mime.includes('png')) img = await doc.embedPng(bytes);
            else img = await doc.embedJpg(bytes);
            const theta = -(a.rotation || 0) * Math.PI / 180;
            const cx = a.x + a.w / 2, cy = ph - (a.y + a.h / 2);
            const ax = cx - (Math.cos(theta) * a.w / 2 - Math.sin(theta) * a.h / 2);
            const ay = cy - (Math.sin(theta) * a.w / 2 + Math.cos(theta) * a.h / 2);
            page.drawImage(img, { x: ax, y: ay, width: a.w, height: a.h, rotate: degrees(-(a.rotation || 0)), opacity: a.opacity !== undefined ? a.opacity : 1 });
          } else if (a.type === 'note') {
            const c = hexToRgb01(a.color || '#fbbf24');
            const annot = doc.context.obj({
              Type: 'Annot', Subtype: 'Text',
              Rect: [a.x, ph - a.y - a.h, a.x + a.w, ph - a.y],
              Contents: PDFHexString.fromText(a.text || ''),
              T: PDFHexString.fromText(a.author || ''),
              Name: 'Comment',
              C: [c.r, c.g, c.b],
              Open: false,
            });
            addAnnotToPage(doc, page, annot);
          } else if (a.type === 'link') {
            const url = PDFE.normalizeUrl(a.url);
            if (url) {
              const annot = doc.context.obj({
                Type: 'Annot', Subtype: 'Link',
                Rect: [a.x, ph - a.y - a.h, a.x + a.w, ph - a.y],
                Border: [0, 0, 0],
                A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
              });
              addAnnotToPage(doc, page, annot);
            }
          }
        } catch (e) {
          console.warn('Failed to render annotation', a.type, e);
        }
      }
    }

    // Form fields built in the app
    if (!opts.skipFormFields) {
      const fieldAnnots = state.annotations.filter(a => a.type === 'formField' && !a.imported);
      if (fieldAnnots.length) {
        const form = doc.getForm();
        const used = new Set();
        for (const a of fieldAnnots) {
          const page = pages[a.page - 1];
          if (!page) continue;
          const ph = page.getHeight();
          let name = String(a.name || 'field').trim() || 'field';
          while (used.has(name)) name += '_' + Math.floor(Math.random() * 90 + 10);
          used.add(name);
          const rect = { x: a.x, y: ph - a.y - a.h, width: a.w, height: a.h };
          try {
            if (a.fieldType === 'checkbox') {
              const cb = form.createCheckBox(name);
              cb.addToPage(page, Object.assign({ borderWidth: 1, borderColor: rgb(0.25, 0.35, 0.55), backgroundColor: rgb(1, 1, 1) }, rect));
              if (a.value === true || a.value === 'true' || a.value === 'Yes' || a.value === 'on') cb.check();
            } else if (a.fieldType === 'dropdown') {
              const dd = form.createDropdown(name);
              const options = (a.options || []).map(o => String(o).trim()).filter(Boolean);
              if (options.length) dd.addOptions(options);
              dd.addToPage(page, Object.assign({ borderWidth: 1, borderColor: rgb(0.25, 0.35, 0.55), backgroundColor: rgb(1, 1, 1) }, rect));
              dd.setFontSize(a.fontSize || 11);
              if (a.value && options.includes(a.value)) dd.select(a.value);
            } else if (a.fieldType === 'radio') {
              const rg = form.createRadioGroup(name);
              const options = (a.options || []).map(o => String(o).trim()).filter(Boolean);
              const n = Math.max(1, options.length);
              const step = a.w / n;
              const size = Math.min(16, a.h, step - 4);
              options.forEach((opt, i) => {
                rg.addOptionToPage(opt, page, { x: a.x + i * step + 2, y: ph - a.y - size, width: size, height: size });
              });
              if (a.value && options.includes(a.value)) rg.select(a.value);
            } else {
              const tf = form.createTextField(name);
              tf.addToPage(page, Object.assign({ borderWidth: 1, borderColor: rgb(0.25, 0.35, 0.55), backgroundColor: rgb(1, 1, 1) }, rect));
              tf.setFontSize(a.fontSize || 11);
              tf.setText(String(a.value == null ? '' : a.value));
              if (a.tooltip) tf.setTooltip(a.tooltip);
              if (a.required) tf.enableRequired();
              if (a.fieldType === 'calc') tf.enableReadOnly();
              if (a.fieldType === 'calc' && a.calculation) {
                const field = form.getField(name);
                const js = buildCalcJS(a.calculation);
                field.acroField.dict.set(PDFName.of('AA'), doc.context.obj({ C: { Type: 'Action', S: 'JavaScript', JS: PDFString.of(js) } }));
                const acro = form.acroForm.dict;
                let co = acro.lookup(PDFName.of('CO'));
                if (!(co instanceof PDFArray)) { co = doc.context.obj([]); acro.set(PDFName.of('CO'), co); }
                co.push(field.acroField.ref);
              }
            }
          } catch (e) {
            console.warn('Form field failed', name, e);
          }
        }
        try {
          const f = await getFont('sans', false);
          form.updateFieldAppearances(f);
        } catch (e) { console.warn('appearance update failed', e); }
        try { form.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True); } catch (e) {}
      }
    }

    // Apply values to existing PDF form fields (fill mode)
    if (!opts.skipFormFields && state.pdfFields.length && Object.keys(state.formValues).length) {
      try {
        const form = doc.getForm();
        for (const f of state.pdfFields) {
          if (!(f.name in state.formValues)) continue;
          const val = state.formValues[f.name];
          try {
            if (f.type === 'Tx') {
              const tf = form.getTextField(f.name);
              tf.setText(val == null ? '' : String(val));
            } else if (f.type === 'Ch') {
              const dd = form.getDropdown(f.name);
              if (val) dd.select(String(val));
            } else if (f.type === 'Btn') {
              if (f.radioButton) {
                const rg = form.getRadioGroup(f.name);
                if (val) rg.select(String(val));
              } else if (f.checkBox) {
                const cb = form.getCheckBox(f.name);
                if (val === true || val === 'true' || val === 'on' || val === f.exportValue) cb.check(); else cb.uncheck();
              }
            }
          } catch (e) { console.warn('Could not set field', f.name, e); }
        }
        try {
          const f = await getFont('sans', false);
          form.updateFieldAppearances(f);
        } catch (e) {}
        try { form.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True); } catch (e) {}
      } catch (e) { console.warn('form fill failed', e); }
    }

    // Bookmarks -> PDF outline
    if (opts.includeBookmarks !== false && state.bookmarks.length) {
      try {
        const items = state.bookmarks.filter(b => b.page >= 1 && b.page <= pages.length);
        if (items.length) {
          const ctx = doc.context;
          const outlinesRef = ctx.nextRef();
          const itemRefs = items.map(() => ctx.nextRef());
          const outlines = ctx.obj({ Type: 'Outlines', Count: items.length });
          outlines.set(PDFName.of('First'), itemRefs[0]);
          outlines.set(PDFName.of('Last'), itemRefs[itemRefs.length - 1]);
          ctx.assign(outlinesRef, outlines);
          items.forEach((b, i) => {
            const pageRef = pages[b.page - 1].ref;
            const dict = ctx.obj({
              Title: PDFHexString.fromText(b.title || ('Page ' + b.page)),
              Parent: outlinesRef,
              Dest: [pageRef, PDFName.of('Fit')],
            });
            if (i > 0) dict.set(PDFName.of('Prev'), itemRefs[i - 1]);
            if (i < items.length - 1) dict.set(PDFName.of('Next'), itemRefs[i + 1]);
            ctx.assign(itemRefs[i], dict);
          });
          doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
        }
      } catch (e) { console.warn('bookmark outline failed', e); }
    }

    const out = await doc.save({ useObjectStreams: true });
    if (state.protection && !opts.raw && PDFE.protect && PDFE.protect.protectBytes) {
      return await PDFE.protect.protectBytes(out, state.protection);
    }
    return out;
  }

  async function save(opts) {
    if (!state.bytes) return;
    opts = opts || {};
    PDFE.busy(true, 'Building PDF…');
    try {
      const bytes = await buildPdf(opts);
      const name = state.name.replace(/\.pdf$/i, '') + (opts.suffix || '') + '.pdf';
      PDFE.downloadBytes(bytes, name, 'application/pdf');
      state.dirty = false;
      PDFE.ui.updateStatus();
      PDFE.toast('Saved ' + name + ' (' + PDFE.fmtBytes(bytes.length) + ')');
      return bytes;
    } catch (e) {
      console.error(e);
      PDFE.toast('Save failed: ' + e.message, 'error');
    } finally {
      PDFE.busy(false);
    }
  }

  async function applyBytes(newBytes, opts) {
    opts = opts || {};
    if (!opts.noSnapshot) history.snapshot(opts.label || 'page change');
    state.bytes = newBytes instanceof Uint8Array ? newBytes : new Uint8Array(newBytes);
    if (opts.keepAnnotations === false) state.annotations = [];
    if (opts.keepBookmarks === false) state.bookmarks = [];
    state.selectedId = null;
    state.dirty = true;
    await PDFE.viewer.loadDocument();
    PDFE.ui.updateAll();
  }

  PDFE.state = state;
  PDFE.history = history;
  PDFE.markDirty = markDirty;
  PDFE.getPageSize = getPageSize;
  PDFE.annotationsForPage = annotationsForPage;
  PDFE.getAnnotation = getAnnotation;
  PDFE.addAnnotation = addAnnotation;
  PDFE.updateAnnotation = updateAnnotation;
  PDFE.removeAnnotation = removeAnnotation;
  PDFE.selectAnnotation = selectAnnotation;
  PDFE.setTool = setTool;
  PDFE.loadBytes = loadBytes;
  PDFE.openFile = openFile;
  PDFE.newBlank = newBlank;
  PDFE.buildPdf = buildPdf;
  PDFE.save = save;
  PDFE.applyBytes = applyBytes;
  PDFE.evalCalc = evalCalc;
  PDFE.buildCalcJS = buildCalcJS;
  PDFE.saveSettings = saveSettings;
  PDFE.scheduleReviewSync = scheduleReviewSync;
  PDFE.updateHistoryButtons = updateHistoryButtons;
})();
