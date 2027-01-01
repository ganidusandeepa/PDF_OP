/* PDF OP — headers/footers, page numbers, Bates numbering, watermarks, compress, bookmarks, accessibility */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, clamp, hexToRgb01, round, fmtBytes, parsePageRange, uid } = PDFE;
  const state = PDFE.state;

  const POSITIONS = [
    ['top-left', 'Top left'], ['top-center', 'Top center'], ['top-right', 'Top right'],
    ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom center'], ['bottom-right', 'Bottom right'],
  ];
  const FONT_OPTS = [['sans', 'Sans (DejaVu)'], ['serif', 'Serif (DejaVu)'], ['mono', 'Mono (DejaVu)']];

  function field(label, control, hint) {
    const f = el('div', { class: 'field' });
    if (label) f.appendChild(el('label', { text: label }));
    f.appendChild(control);
    if (hint) f.appendChild(el('div', { class: 'hint', text: hint }));
    return f;
  }
  function input(value, attrs) { return el('input', Object.assign({ type: 'text', value: value == null ? '' : value }, attrs || {})); }
  function select(options, value) {
    const s = el('select');
    options.forEach(([v, t]) => s.appendChild(el('option', { value: v, text: t })));
    if (value !== undefined) s.value = value;
    return s;
  }
  function numberInput(value, min, max, step) { return el('input', { type: 'number', value, min, max, step: step || 1 }); }
  function check(label, checked) {
    const lab = el('label', { class: 'check-row' });
    const inp = el('input', { type: 'checkbox' });
    inp.checked = !!checked;
    lab.appendChild(inp); lab.appendChild(document.createTextNode(label));
    return { el: lab, input: inp };
  }

  function expandTokens(text, pageNum, total) {
    const d = new Date();
    const dateStr = d.toLocaleDateString();
    return String(text || '')
      .replace(/\{page\}/gi, String(pageNum))
      .replace(/\{pages\}/gi, String(total))
      .replace(/\{date\}/gi, dateStr)
      .replace(/\{title\}/gi, state.name.replace(/\.pdf$/i, ''))
      .replace(/\{filename\}/gi, state.name);
  }

  function stampPosition(pos, margin, pageW, pageH, textW, fontSize) {
    let x;
    if (pos.endsWith('left')) x = margin;
    else if (pos.endsWith('center')) x = (pageW - textW) / 2;
    else x = pageW - margin - textW;
    const y = pos.startsWith('top') ? pageH - margin - fontSize * 0.93 : margin + fontSize * 0.24;
    return { x, y };
  }

  function toRoman(n) {
    const map = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let out = '';
    for (const [v, s] of map) while (n >= v) { out += s; n -= v; }
    return out;
  }
  function toLetters(n) {
    let s = '';
    while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); }
    return s;
  }

  async function loadDoc() {
    const { PDFDocument } = PDFLib;
    const doc = await PDFDocument.load(state.bytes.slice(), { ignoreEncryption: true });
    doc.registerFontkit(fontkit);
    return doc;
  }
  async function embedFont(doc, family, bold) {
    const key = PDFE.fonts.key(family, bold);
    return doc.embedFont(PDFE.fonts.bytes[key] || PDFE.fonts.bytes.sans, { subset: true });
  }

  async function applyStamps(stamps, opts) {
    // stamps: [{page, text, position, margin, fontFamily, fontSize, color, bold}]
    PDFE.busy(true, 'Applying…');
    try {
      const { rgb } = PDFLib;
      const doc = await loadDoc();
      const pages = doc.getPages();
      const fontCache = {};
      for (const st of stamps) {
        const page = pages[st.page - 1];
        if (!page) continue;
        const key = PDFE.fonts.key(st.fontFamily, st.bold);
        if (!fontCache[key]) fontCache[key] = await embedFont(doc, st.fontFamily, st.bold);
        const font = fontCache[key];
        const pw = page.getWidth(), ph = page.getHeight();
        const text = st.text;
        if (!text) continue;
        const tw = font.widthOfTextAtSize(text, st.fontSize);
        const pos = stampPosition(st.position, st.margin, pw, ph, tw, st.fontSize);
        const c = hexToRgb01(st.color);
        try {
          page.drawText(text, { x: pos.x, y: pos.y, size: st.fontSize, font, color: rgb(c.r, c.g, c.b) });
        } catch (e) {
          page.drawText(text.replace(/[^\x20-\x7E]/g, '?'), { x: pos.x, y: pos.y, size: st.fontSize, font, color: rgb(c.r, c.g, c.b) });
        }
      }
      const bytes = await doc.save({ useObjectStreams: true });
      await PDFE.applyBytes(bytes, { label: opts.label || 'stamp', keepAnnotations: true });
      PDFE.toast(opts.toast || 'Applied');
      return true;
    } catch (e) {
      console.error(e);
      PDFE.toast('Failed: ' + e.message, 'error');
      return false;
    } finally {
      PDFE.busy(false);
    }
  }

  /* ---------- Header & Footer / Page Numbers / Bates ---------- */
  function openHeaderFooter(initialTab) {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    const total = state.pageSizes.length;
    const modal = PDFE.ui.modal({ title: 'Header, Footer & Numbering', subtitle: 'Add running headers, footers, page numbers or Bates numbers to your PDF.', icon: 'header', width: 'wide' });

    const tabs = PDFE.ui.tabs([
      { id: 'hf', label: 'Header & Footer', icon: 'header' },
      { id: 'pn', label: 'Page Numbers', icon: 'page' },
      { id: 'bates', label: 'Bates Numbering', icon: 'lock' },
    ], initialTab || 'hf');
    modal.body.appendChild(tabs.el);

    /* --- Header & Footer pane --- */
    const hf = el('div');
    const hfGrid = el('div', { class: 'grid-3' });
    const hfInputs = {};
    for (const [key, label] of [['hl', 'Header left'], ['hc', 'Header center'], ['hr', 'Header right'], ['fl', 'Footer left'], ['fc', 'Footer center'], ['fr', 'Footer right']]) {
      const inp = input('', { placeholder: key === 'hc' ? '{title}' : key === 'fc' ? 'Page {page} of {pages}' : '' });
      hfInputs[key] = inp;
      hfGrid.appendChild(field(label, inp));
    }
    hf.appendChild(hfGrid);
    hf.appendChild(el('div', { class: 'callout-info', style: { marginBottom: '12px' } }, [svgIcon('info'), el('span', { text: 'Tokens: {page} current page · {pages} total pages · {date} today · {title} document title · {filename} file name.' })]));
    const hfOpts = el('div', { class: 'grid-4' });
    const hfFont = select(FONT_OPTS, 'sans');
    const hfSize = numberInput(9, 5, 36, 1);
    const hfColor = el('input', { type: 'color', value: '#475569' });
    const hfMargin = numberInput(28, 8, 120, 1);
    hfOpts.append(field('Font', hfFont), field('Size (pt)', hfSize), field('Color', hfColor), field('Margin (pt)', hfMargin));
    hf.appendChild(hfOpts);
    const hfRange = input('', { placeholder: 'All pages (or e.g. 1-3, 5)' });
    hf.appendChild(field('Page range', hfRange, 'Leave empty for all pages.'));
    const hfBold = check('Bold text', false);
    hf.appendChild(hfBold.el);
    hf.appendChild(el('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '12px' } }, el('button', { class: 'btn primary', onclick: async () => {
      const range = hfRange.value.trim() ? parsePageRange(hfRange.value, total) : Array.from({ length: total }, (_, i) => i + 1);
      if (!range.length) { PDFE.toast('No pages in that range', 'warn'); return; }
      const stamps = [];
      for (const p of range) {
        const add = (key, position) => {
          const raw = hfInputs[key].value;
          if (!raw.trim()) return;
          stamps.push({ page: p, text: expandTokens(raw, p, total), position, margin: Number(hfMargin.value) || 28, fontFamily: hfFont.value, fontSize: Number(hfSize.value) || 9, color: hfColor.value, bold: hfBold.input.checked });
        };
        add('hl', 'top-left'); add('hc', 'top-center'); add('hr', 'top-right');
        add('fl', 'bottom-left'); add('fc', 'bottom-center'); add('fr', 'bottom-right');
      }
      if (!stamps.length) { PDFE.toast('Enter some header or footer text first', 'warn'); return; }
      const ok = await applyStamps(stamps, { label: 'header & footer', toast: 'Header/footer added to ' + range.length + ' page(s)' });
      if (ok) modal.close();
    } }, 'Apply header & footer')));

    /* --- Page Numbers pane --- */
    const pn = el('div');
    const pnFormat = select([
      ['n', '1, 2, 3 …'], ['n_of_N', '1 / N'], ['page_n', 'Page 1'], ['page_n_of_N', 'Page 1 of N'],
      ['dash', '- 1 -'], ['roman', 'i, ii, iii …'], ['letters', 'a, b, c …'],
    ], 'page_n_of_N');
    const pnPos = select(POSITIONS, 'bottom-center');
    const pnStart = numberInput(1, 0, 99999, 1);
    const pnFont = select(FONT_OPTS, 'sans');
    const pnSize = numberInput(10, 5, 36, 1);
    const pnColor = el('input', { type: 'color', value: '#334155' });
    const pnMargin = numberInput(28, 8, 120, 1);
    const pnRange = input('', { placeholder: 'All pages (or e.g. 2-10)' });
    const pnGrid = el('div', { class: 'grid-2' });
    pnGrid.append(field('Format', pnFormat), field('Position', pnPos), field('Start at', pnStart), field('Font', pnFont), field('Size (pt)', pnSize), field('Color', pnColor), field('Margin (pt)', pnMargin), field('Page range', pnRange));
    pn.appendChild(pnGrid);
    const pnPreview = el('div', { class: 'result-box', style: { marginTop: '6px' } });
    pn.appendChild(pnPreview);
    const fmtNum = (n, idx) => {
      const f = pnFormat.value;
      const val = f === 'roman' ? toRoman(n) : f === 'letters' ? toLetters(n) : String(n);
      const totalN = total;
      if (f === 'n_of_N') return `${val} / ${totalN}`;
      if (f === 'page_n') return `Page ${val}`;
      if (f === 'page_n_of_N') return `Page ${val} of ${totalN}`;
      if (f === 'dash') return `- ${val} -`;
      return val;
    };
    const updatePreview = () => {
      const start = Number(pnStart.value) || 1;
      pnPreview.innerHTML = '';
      pnPreview.appendChild(el('b', { text: 'Preview: ' }));
      pnPreview.appendChild(document.createTextNode(fmtNum(start, 0) + '   ·   ' + fmtNum(start + 1, 1) + '   ·   ' + fmtNum(start + 2, 2)));
    };
    [pnFormat, pnStart].forEach(x => x.addEventListener('input', updatePreview));
    updatePreview();
    pn.appendChild(el('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '12px' } }, el('button', { class: 'btn primary', onclick: async () => {
      const range = pnRange.value.trim() ? parsePageRange(pnRange.value, total) : Array.from({ length: total }, (_, i) => i + 1);
      if (!range.length) { PDFE.toast('No pages in that range', 'warn'); return; }
      const start = Number(pnStart.value) || 1;
      const stamps = range.map((p, idx) => ({
        page: p, text: fmtNum(start + idx, idx), position: pnPos.value, margin: Number(pnMargin.value) || 28,
        fontFamily: pnFont.value, fontSize: Number(pnSize.value) || 10, color: pnColor.value, bold: false,
      }));
      const ok = await applyStamps(stamps, { label: 'page numbers', toast: 'Page numbers added' });
      if (ok) modal.close();
    } }, 'Apply page numbers')));

    /* --- Bates pane --- */
    const bt = el('div');
    const btPrefix = input('ABC-', { placeholder: 'Prefix' });
    const btSuffix = input('', { placeholder: 'Suffix' });
    const btStart = numberInput(1, 0, 99999999, 1);
    const btDigits = numberInput(6, 1, 12, 1);
    const btPos = select(POSITIONS, 'bottom-right');
    const btFont = select(FONT_OPTS, 'sans');
    const btSize = numberInput(9, 5, 36, 1);
    const btColor = el('input', { type: 'color', value: '#111827' });
    const btMargin = numberInput(28, 8, 120, 1);
    const btRange = input('', { placeholder: 'All pages (or e.g. 1-20)' });
    const btGrid = el('div', { class: 'grid-2' });
    btGrid.append(field('Prefix', btPrefix), field('Suffix', btSuffix), field('Start number', btStart), field('Digits (zero-padded)', btDigits), field('Position', btPos), field('Font', btFont), field('Size (pt)', btSize), field('Color', btColor), field('Margin (pt)', btMargin), field('Page range', btRange));
    bt.appendChild(btGrid);
    const btPreview = el('div', { class: 'result-box', style: { marginTop: '6px' } });
    bt.appendChild(btPreview);
    const batesText = (n) => btPrefix.value + String(n).padStart(Math.max(1, Number(btDigits.value) || 1), '0') + btSuffix.value;
    const updateBates = () => {
      const start = Number(btStart.value) || 0;
      btPreview.innerHTML = '';
      btPreview.appendChild(el('b', { text: 'Preview: ' }));
      btPreview.appendChild(document.createTextNode(batesText(start) + '   ·   ' + batesText(start + 1) + '   ·   ' + batesText(start + 2)));
    };
    [btPrefix, btSuffix, btStart, btDigits].forEach(x => x.addEventListener('input', updateBates));
    updateBates();
    bt.appendChild(el('div', { class: 'callout-info', style: { marginTop: '10px' } }, [svgIcon('info'), el('span', { text: 'Bates numbering stamps a unique sequential identifier on each page — standard for legal discovery and case files.' })]));
    bt.appendChild(el('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '12px' } }, el('button', { class: 'btn primary', onclick: async () => {
      const range = btRange.value.trim() ? parsePageRange(btRange.value, total) : Array.from({ length: total }, (_, i) => i + 1);
      if (!range.length) { PDFE.toast('No pages in that range', 'warn'); return; }
      const start = Number(btStart.value) || 0;
      const stamps = range.map((p, idx) => ({
        page: p, text: batesText(start + idx), position: btPos.value, margin: Number(btMargin.value) || 28,
        fontFamily: btFont.value, fontSize: Number(btSize.value) || 9, color: btColor.value, bold: false,
      }));
      const ok = await applyStamps(stamps, { label: 'Bates numbering', toast: 'Bates numbers applied to ' + range.length + ' page(s)' });
      if (ok) modal.close();
    } }, 'Apply Bates numbering')));

    tabs.addPane('hf', hf);
    tabs.addPane('pn', pn);
    tabs.addPane('bates', bt);
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Close', onclick: modal.close }));
  }

  /* ---------- Watermark ---------- */
  function openWatermark() {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    const total = state.pageSizes.length;
    const modal = PDFE.ui.modal({ title: 'Add Watermark', subtitle: 'Stamp text or an image across your pages.', icon: 'watermark', width: 'wide' });
    let imageData = null;

    const grid = el('div', { class: 'grid-2' });
    const wmText = input('CONFIDENTIAL');
    const wmFont = select(FONT_OPTS, 'sans');
    const wmSize = numberInput(64, 8, 300, 1);
    const wmColor = el('input', { type: 'color', value: '#94a3b8' });
    const wmOpacity = el('input', { type: 'range', min: 5, max: 100, step: 5, value: 25 });
    const wmOpacityVal = el('span', { text: '25%', style: { fontSize: '11.5px', color: 'var(--muted)' } });
    const wmRot = numberInput(-45, -180, 180, 5);
    const wmPos = select([['center', 'Center'], ['tile', 'Tiled across page']], 'center');
    const wmRange = input('', { placeholder: 'All pages (or e.g. 1-5)' });
    const wmScale = numberInput(50, 10, 150, 5);

    grid.append(field('Watermark text', wmText), field('Font', wmFont), field('Size (pt)', wmSize), field('Color', wmColor));
    const opField = field('Opacity', el('div', { class: 'field-row' }, [wmOpacity, wmOpacityVal]));
    wmOpacity.addEventListener('input', () => { wmOpacityVal.textContent = wmOpacity.value + '%'; });
    grid.append(opField, field('Rotation (degrees)', wmRot), field('Layout', wmPos), field('Page range', wmRange));
    modal.body.appendChild(grid);

    const imgRow = el('div', { class: 'field' });
    imgRow.appendChild(el('label', { text: 'Or use an image watermark' }));
    const imgBtn = el('button', { class: 'btn sm', onclick: () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        imageData = await PDFE.annotations.normalizeImageFile(f, 1200);
        imgLabel.textContent = 'Image selected: ' + f.name + ' (' + imageData.width + '×' + imageData.height + ')';
      };
      inp.click();
    } }, [svgIcon('image'), 'Choose image…']);
    const imgLabel = el('span', { style: { fontSize: '11.5px', color: 'var(--muted)', marginLeft: '8px' }, text: 'No image selected' });
    imgRow.appendChild(el('div', { class: 'field-row' }, [imgBtn, imgLabel]));
    modal.body.appendChild(imgRow);
    modal.body.appendChild(field('Image scale (% of page width)', wmScale));

    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    modal.footer.appendChild(el('button', { class: 'btn primary', onclick: async () => {
      const range = wmRange.value.trim() ? parsePageRange(wmRange.value, total) : Array.from({ length: total }, (_, i) => i + 1);
      if (!range.length) { PDFE.toast('No pages in that range', 'warn'); return; }
      PDFE.busy(true, 'Adding watermark…');
      try {
        const { rgb, degrees } = PDFLib;
        const doc = await loadDoc();
        const pages = doc.getPages();
        const opacity = Number(wmOpacity.value) / 100;
        const rot = Number(wmRot.value) || 0;
        const theta = rot * Math.PI / 180;
        const c = hexToRgb01(wmColor.value);
        let font = null, img = null;
        if (imageData) {
          const { bytes, mime } = PDFE.dataURLToBytes(imageData.dataURL);
          img = mime.includes('png') ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        } else {
          font = await embedFont(doc, wmFont.value, false);
        }
        for (const p of range) {
          const page = pages[p - 1];
          if (!page) continue;
          const pw = page.getWidth(), ph = page.getHeight();
          if (img) {
            const w = pw * (Number(wmScale.value) / 100);
            const h = w * (img.height / img.width);
            const cx = pw / 2, cy = ph / 2;
            const ax = cx - (Math.cos(theta) * w / 2 - Math.sin(theta) * h / 2);
            const ay = cy - (Math.sin(theta) * w / 2 + Math.cos(theta) * h / 2);
            page.drawImage(img, { x: ax, y: ay, width: w, height: h, rotate: degrees(rot), opacity });
          } else {
            const text = wmText.value || 'CONFIDENTIAL';
            const size = Number(wmSize.value) || 64;
            const tw = font.widthOfTextAtSize(text, size);
            const th = size;
            if (wmPos.value === 'tile') {
              const stepX = Math.max(tw * 1.25, 180), stepY = Math.max(th * 3.2, 150);
              for (let y = stepY / 2; y < ph + stepY; y += stepY) {
                for (let x = -stepX / 2; x < pw + stepX; x += stepX) {
                  const cx = x, cy = y;
                  const ax = cx - (Math.cos(theta) * tw / 2 - Math.sin(theta) * th / 2);
                  const ay = cy - (Math.sin(theta) * tw / 2 + Math.cos(theta) * th / 2);
                  page.drawText(text, { x: ax, y: ay, size, font, color: rgb(c.r, c.g, c.b), opacity, rotate: degrees(rot) });
                }
              }
            } else {
              const cx = pw / 2, cy = ph / 2;
              const ax = cx - (Math.cos(theta) * tw / 2 - Math.sin(theta) * th / 2);
              const ay = cy - (Math.sin(theta) * tw / 2 + Math.cos(theta) * th / 2);
              page.drawText(text, { x: ax, y: ay, size, font, color: rgb(c.r, c.g, c.b), opacity, rotate: degrees(rot) });
            }
          }
        }
        const bytes = await doc.save({ useObjectStreams: true });
        await PDFE.applyBytes(bytes, { label: 'watermark', keepAnnotations: true });
        modal.close();
        PDFE.toast('Watermark added to ' + range.length + ' page(s)');
      } catch (e) {
        console.error(e);
        PDFE.toast('Watermark failed: ' + e.message, 'error');
      } finally {
        PDFE.busy(false);
      }
    } }, 'Add watermark'));
  }

  /* ---------- Compress ---------- */
  function openCompress() {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    const modal = PDFE.ui.modal({ title: 'Compress PDF', subtitle: 'Optimize embedded images and fonts by re-encoding pages.', icon: 'compress', width: 'wide' });
    const before = state.bytes.length;
    modal.body.appendChild(el('div', { class: 'callout-info', style: { marginBottom: '12px' } }, [svgIcon('info'), el('span', { text: 'Compression rasterizes each page at the chosen resolution and JPEG quality, then rebuilds the PDF. Text stays readable and the file shrinks dramatically for image-heavy documents. Your original stays in Undo history.' })]));
    const grid = el('div', { class: 'grid-2' });
    const quality = el('input', { type: 'range', min: 30, max: 95, step: 5, value: 65 });
    const qVal = el('span', { text: '65%', style: { fontSize: '11.5px', color: 'var(--muted)' } });
    quality.addEventListener('input', () => { qVal.textContent = quality.value + '%'; });
    const dpi = select([['72', '72 DPI — screen / smallest'], ['96', '96 DPI — balanced'], ['150', '150 DPI — good print'], ['200', '200 DPI — high quality']], '96');
    const gray = check('Convert to grayscale', false);
    const rangeInp = input('', { placeholder: 'All pages (or e.g. 1-10)' });
    grid.append(field('JPEG quality', el('div', { class: 'field-row' }, [quality, qVal])), field('Resolution', dpi), field('Page range', rangeInp));
    modal.body.appendChild(grid);
    modal.body.appendChild(gray.el);
    const result = el('div', { style: { marginTop: '12px' } });
    modal.body.appendChild(result);

    modal.footer.appendChild(el('button', { class: 'btn', text: 'Close', onclick: modal.close }));
    const runBtn = el('button', { class: 'btn primary', onclick: async () => {
      runBtn.disabled = true;
      result.innerHTML = '';
      const prog = el('div', { class: 'progress' }, el('div'));
      const label = el('div', { class: 'progress-label' }, [el('span', { text: 'Compressing…' }), el('span', { text: '0%' })]);
      result.append(label, prog);
      try {
        const { PDFDocument } = PDFLib;
        const total = state.pageSizes.length;
        const range = rangeInp.value.trim() ? parsePageRange(rangeInp.value, total) : Array.from({ length: total }, (_, i) => i + 1);
        const scale = (Number(dpi.value) || 96) / 72;
        const q = Number(quality.value) / 100;
        const src = await pdfjsLib.getDocument({ data: state.bytes.slice() }).promise;
        const out = await PDFDocument.create();
        for (let k = 0; k < range.length; k++) {
          const p = range[k];
          const page = await src.getPage(p);
          const vp = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(vp.width));
          canvas.height = Math.max(1, Math.floor(vp.height));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          if (gray.input.checked) {
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const d = img.data;
            for (let i = 0; i < d.length; i += 4) {
              const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
              d[i] = d[i + 1] = d[i + 2] = g;
            }
            ctx.putImageData(img, 0, 0);
          }
          const blob = await PDFE.canvasToBlob(canvas, 'image/jpeg', q);
          const jpgBytes = new Uint8Array(await blob.arrayBuffer());
          const jpg = await out.embedJpg(jpgBytes);
          const base = page.getViewport({ scale: 1, rotation: 0 });
          const newPage = out.addPage([base.width, base.height]);
          newPage.drawImage(jpg, { x: 0, y: 0, width: base.width, height: base.height });
          const pct = Math.round(((k + 1) / range.length) * 100);
          prog.firstChild.style.width = pct + '%';
          label.lastChild.textContent = pct + '%';
        }
        try { src.destroy(); } catch (e) {}
        const bytes = await out.save({ useObjectStreams: true });
        const after = bytes.length;
        const saved = before - after;
        const pct = before ? Math.round((saved / before) * 100) : 0;
        result.innerHTML = '';
        const box = el('div', { class: 'result-box' });
        box.appendChild(el('div', { style: { fontWeight: '700', marginBottom: '6px' }, text: saved > 0 ? `Reduced by ${pct}%` : 'Result is larger than the original' }));
        const kv = el('dl', { class: 'kv' });
        kv.append(el('dt', { text: 'Before' }), el('dd', { text: fmtBytes(before) }), el('dt', { text: 'After' }), el('dd', { text: fmtBytes(after) }), el('dt', { text: 'Saved' }), el('dd', { text: fmtBytes(Math.max(0, saved)) + (saved > 0 ? ` (${pct}%)` : '') }));
        box.appendChild(kv);
        const actions = el('div', { class: 'prop-actions', style: { marginTop: '10px' } });
        actions.appendChild(el('button', { class: 'btn sm', onclick: () => PDFE.downloadBytes(bytes, state.name.replace(/\.pdf$/i, '') + '-compressed.pdf', 'application/pdf') }, [svgIcon('save'), 'Download']));
        actions.appendChild(el('button', { class: 'btn sm primary', onclick: async () => {
          modal.close();
          await PDFE.applyBytes(bytes, { label: 'compress', keepAnnotations: false, keepBookmarks: false });
          PDFE.toast('Compressed PDF applied (' + fmtBytes(before) + ' → ' + fmtBytes(after) + ')');
        } }, [svgIcon('check'), 'Apply to document']));
        box.appendChild(actions);
        result.appendChild(box);
      } catch (e) {
        console.error(e);
        result.innerHTML = '';
        result.appendChild(el('div', { class: 'callout-info warn' }, [svgIcon('info'), el('span', { text: 'Compression failed: ' + e.message })]));
      } finally {
        runBtn.disabled = false;
      }
    } }, 'Compress');
    modal.footer.appendChild(runBtn);
  }

  /* ---------- Bookmarks ---------- */
  let outlineCache = null;
  let outlineFor = null;

  async function getOutline() {
    if (!state.pdfDoc) return [];
    if (outlineFor === state.pdfDoc && outlineCache) return outlineCache;
    outlineFor = state.pdfDoc;
    outlineCache = [];
    try {
      const outline = await state.pdfDoc.getOutline();
      if (!outline) return outlineCache;
      const walk = async (items, depth) => {
        for (const it of items) {
          let page = null;
          try {
            let dest = it.dest;
            if (typeof dest === 'string') dest = await state.pdfDoc.getDestination(dest);
            if (Array.isArray(dest) && dest[0]) {
              const idx = await state.pdfDoc.getPageIndex(dest[0]);
              page = idx + 1;
            }
          } catch (e) {}
          outlineCache.push({ title: it.title || 'Untitled', page, depth });
          if (it.items && it.items.length) await walk(it.items, depth + 1);
        }
      };
      await walk(outline, 0);
    } catch (e) { console.warn('outline failed', e); }
    return outlineCache;
  }

  async function renderBookmarks() {
    const list = $('#bookmark-list');
    if (!list) return;
    list.innerHTML = '';
    const outline = await getOutline();
    if (outline.length) {
      list.appendChild(el('div', { class: 'panel-head', style: { padding: '6px 4px 4px' }, text: 'PDF outline' }));
      for (const it of outline) {
        const row = el('div', { class: 'bookmark-item' + (it.depth ? ' child' : ''), style: { paddingLeft: (8 + it.depth * 12) + 'px' }, title: it.title });
        row.appendChild(svgIcon('bookmark'));
        row.appendChild(el('span', { class: 'bm-title', text: it.title }));
        if (it.page) row.appendChild(el('span', { class: 'bm-page', text: 'p. ' + it.page }));
        row.addEventListener('click', () => { if (it.page) PDFE.viewer.goToPage(it.page); });
        list.appendChild(row);
      }
    }
    if (state.bookmarks.length) {
      list.appendChild(el('div', { class: 'panel-head', style: { padding: '10px 4px 4px' }, text: 'My bookmarks' }));
      for (const b of state.bookmarks) {
        const row = el('div', { class: 'bookmark-item', title: b.title });
        row.appendChild(svgIcon('bookmark'));
        row.appendChild(el('span', { class: 'bm-title', text: b.title }));
        row.appendChild(el('span', { class: 'bm-page', text: 'p. ' + b.page }));
        const del = el('button', { class: 'bm-del', title: 'Remove bookmark', onclick: (e) => { e.stopPropagation(); PDFE.history.snapshot('remove bookmark'); state.bookmarks = state.bookmarks.filter(x => x.id !== b.id); PDFE.markDirty(); renderBookmarks(); } }, svgIcon('close'));
        row.appendChild(del);
        row.addEventListener('click', () => PDFE.viewer.goToPage(b.page));
        list.appendChild(row);
      }
    }
    if (!outline.length && !state.bookmarks.length) {
      list.appendChild(el('div', { class: 'empty-note', text: 'No bookmarks yet. Click “Add” to bookmark the current page. Bookmarks are saved into the PDF outline when you save.' }));
    }
  }

  function addBookmark() {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    const page = state.currentPage;
    const m = PDFE.ui.modal({ title: 'Add bookmark', icon: 'bookmark', width: 'narrow' });
    m.body.appendChild(field('Bookmark title', input('Page ' + page, { id: 'bm-title-input' })));
    m.body.appendChild(el('div', { class: 'prop-hint', text: 'Bookmarks the current page (' + page + ') and is written into the PDF outline on save.' }));
    const ok = () => {
      const title = m.el.querySelector('#bm-title-input').value.trim() || ('Page ' + page);
      PDFE.history.snapshot('add bookmark');
      state.bookmarks.push({ id: uid('bm'), title, page });
      state.bookmarks.sort((a, b) => a.page - b.page);
      PDFE.markDirty();
      renderBookmarks();
      m.close();
      PDFE.toast('Bookmark added');
    };
    m.el.querySelector('#bm-title-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    m.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: m.close }));
    m.footer.appendChild(el('button', { class: 'btn primary', text: 'Add bookmark', onclick: ok }));
    setTimeout(() => { const i = m.el.querySelector('#bm-title-input'); if (i) { i.focus(); i.select(); } }, 30);
  }

  /* ---------- Accessibility & settings ---------- */
  const ACCENTS = ['#2563eb', '#4f46e5', '#7c3aed', '#0d9488', '#16a34a', '#e11d48', '#ea580c', '#475569'];
  const THEME_OPTIONS = [
    ['light', 'Light'], ['dark', 'Dark'], ['system', 'System'],
    ['sepia', 'Sepia'], ['sakura', 'Sakura'], ['mint', 'Mint'], ['lavender', 'Lavender'], ['arctic', 'Arctic'], ['sunset', 'Sunset'],
    ['midnight', 'Midnight'], ['ocean', 'Ocean'], ['nord', 'Nord'], ['forest', 'Forest'], ['ember', 'Ember'], ['royal', 'Royal'], ['anime', 'Anime'], ['cyber', 'Cyber'], ['espresso', 'Espresso'],
  ];
  const THEME_CLASSES = THEME_OPTIONS.map(([id]) => id).filter((id) => id !== 'light' && id !== 'dark' && id !== 'system');
  const DARK_THEMES = ['dark', 'midnight', 'ocean', 'nord', 'forest', 'ember', 'royal', 'anime', 'cyber', 'espresso'];

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return { r: 37, g: 99, b: 235 };
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function shadeHex(hex, amt) {
    const { r, g, b } = hexToRgb(hex);
    const f = (v) => Math.max(0, Math.min(255, Math.round(v + (amt < 0 ? v * amt : (255 - v) * amt))));
    return '#' + [f(r), f(g), f(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  function effectiveTheme() {
    const t = state.settings.theme || 'light';
    if (t === 'system') {
      try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch (e) { return 'light'; }
    }
    return DARK_THEMES.indexOf(t) !== -1 ? 'dark' : 'light';
  }

  function applyTheme() {
    const t = state.settings.theme || 'light';
    const dark = effectiveTheme() === 'dark';
    document.body.classList.toggle('dark', dark);
    THEME_CLASSES.forEach((n) => document.body.classList.toggle('theme-' + n, t === n));
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    const btn = document.getElementById('btn-theme');
    if (btn) {
      const use = btn.querySelector('use');
      if (use) use.setAttribute('href', dark ? '#i-sun' : '#i-moon');
      btn.title = dark ? 'Switch to light theme' : 'Switch to dark theme';
    }
  }

  function applyAccent() {
    const hex = /^#[0-9a-f]{6}$/i.test(state.settings.accent || '') ? state.settings.accent : '#2563eb';
    const { r, g, b } = hexToRgb(hex);
    const dark = document.body.classList.contains('dark');
    const root = document.documentElement.style;
    root.setProperty('--brand', hex);
    root.setProperty('--brand-2', shadeHex(hex, -0.22));
    root.setProperty('--brand-soft', dark ? 'rgba(' + r + ', ' + g + ', ' + b + ', .2)' : 'rgba(' + r + ', ' + g + ', ' + b + ', .1)');
    root.setProperty('--brand-ring', 'rgba(' + r + ', ' + g + ', ' + b + ', .3)');
  }

  function applySettings() {
    document.body.classList.toggle('hc', !!state.settings.highContrast);
    document.body.classList.toggle('large', !!state.settings.largeUI);
    document.body.classList.toggle('compact', !!state.settings.compact && !state.settings.largeUI);
    document.body.classList.toggle('theme-animations', state.settings.themeAnimations !== false);
    document.body.classList.toggle('no-tool-labels', !!state.settings.hideToolLabels);
    document.body.classList.toggle('no-statusbar', !!state.settings.hideStatusBar);
    const prevNoProps = document.body.classList.contains('no-props');
    const prevNoSide = document.body.classList.contains('no-sidebar');
    document.body.classList.toggle('no-props', !!state.settings.hideProps);
    document.body.classList.toggle('no-sidebar', !!state.settings.hideSidebar);
    const propsBtn = document.getElementById('btn-props');
    if (propsBtn) {
      const narrow = window.matchMedia('(max-width: 920px)').matches;
      propsBtn.classList.toggle('active', narrow ? document.body.classList.contains('mobile-props-open') : !state.settings.hideProps);
    }
    const sideBtn = document.getElementById('btn-sidebar');
    if (sideBtn) sideBtn.classList.toggle('active', !state.settings.hideSidebar);
    const panelsChanged = prevNoProps !== !!state.settings.hideProps || prevNoSide !== !!state.settings.hideSidebar;
    if (panelsChanged && state.bytes && PDFE.viewer) {
      if (state.fitMode === 'width') PDFE.viewer.fitWidth(true);
      else if (state.fitMode === 'page') PDFE.viewer.fitPage(true);
    }
    applyTheme();
    applyAccent();
    const scale = Math.max(85, Math.min(125, Number(state.settings.uiScale) || 100));
    document.documentElement.style.setProperty('--ui-scale', String(scale / 100));
    const bg = state.settings.viewerBg || 'default';
    const bgMap = { white: '#ffffff', dark: '#1e293b', sepia: '#f4ecd8' };
    if (bgMap[bg]) document.documentElement.style.setProperty('--viewer-bg', bgMap[bg]);
    else document.documentElement.style.removeProperty('--viewer-bg');
    if (state.settings.highlightColor && PDFE.annotations && PDFE.annotations.setHighlightColor) PDFE.annotations.setHighlightColor(state.settings.highlightColor);
    const rate = $('#ra-rate');
    if (rate) rate.value = state.settings.raRate || 1;
    PDFE.saveSettings();
  }

  function toggleTheme() {
    state.settings.theme = effectiveTheme() === 'dark' ? 'light' : 'dark';
    applySettings();
  }

  try {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq && mq.addEventListener) mq.addEventListener('change', () => { if ((state.settings.theme || 'light') === 'system') applySettings(); });
  } catch (e) {}

  async function setDefaultApp() {
    if (window.PDFStudioAndroid && window.PDFStudioAndroid.openDefaultAppsSettings) {
      window.PDFStudioAndroid.openDefaultAppsSettings();
      PDFE.toast('Choose PDF OP in Android default apps settings');
      return true;
    }
    try {
      const res = await fetch('/api/default-app', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json();
      if (data && data.ok) {
        const linux = String(data.platform || '').startsWith('linux');
        PDFE.toast(linux ? 'PDF OP registered as the default PDF app' : 'Windows Settings opened - select PDF OP for .pdf and click Set default');
        return true;
      }
      PDFE.toast('Could not register PDF OP as a PDF app', 'error');
    } catch (e) {
      PDFE.toast('Could not open default apps settings', 'error');
    }
    return false;
  }

  function openAccessibility(initialTab) {
    const modal = PDFE.ui.modal({ title: 'Customize & Settings', subtitle: 'Make PDF OP look and work the way you like.', icon: 'palette', width: 'wide' });
    const t = PDFE.ui.tabs([
      { id: 'appearance', label: 'Appearance', icon: 'palette' },
      { id: 'defaults', label: 'Layout & defaults', icon: 'organize' },
      { id: 'access', label: 'Accessibility', icon: 'access' },
      { id: 'read', label: 'Read aloud', icon: 'read' },
      { id: 'keys', label: 'Shortcuts', icon: 'settings' },
      { id: 'updates', label: 'Updates', icon: 'refresh' },
    ], initialTab || 'appearance');

    /* --- Appearance --- */
    const appearance = el('div');
    const themeSeg = el('div', { class: 'seg wrap' });
    THEME_OPTIONS.forEach(([val, label]) => {
      const b = el('button', { text: label, class: (state.settings.theme || 'light') === val ? 'active' : '', onclick: () => {
        state.settings.theme = val;
        applySettings();
        themeSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x.textContent === label));
      } });
      themeSeg.appendChild(b);
    });

    const swatchRow = el('div', { class: 'accent-row' });
    const customColor = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(state.settings.accent || '') ? state.settings.accent : '#2563eb', title: 'Custom accent color' });
    function markAccent() {
      const cur = (state.settings.accent || '#2563eb').toLowerCase();
      swatchRow.querySelectorAll('.accent-swatch').forEach((s) => s.classList.toggle('active', s.dataset.color === cur));
      customColor.value = /^#[0-9a-f]{6}$/i.test(cur) ? cur : '#2563eb';
    }
    ACCENTS.forEach((c) => {
      const sw = el('button', { class: 'accent-swatch', title: c, style: { background: c }, dataset: { color: c }, onclick: () => { state.settings.accent = c; applySettings(); markAccent(); } });
      swatchRow.appendChild(sw);
    });
    customColor.addEventListener('input', () => { state.settings.accent = customColor.value; applySettings(); markAccent(); });
    swatchRow.appendChild(customColor);
    markAccent();

    const scale = Math.max(85, Math.min(125, Number(state.settings.uiScale) || 100));
    const scaleVal = el('span', { text: scale + '%', style: { fontSize: '11.5px', color: 'var(--muted)', minWidth: '40px', textAlign: 'right' } });
    const scaleInp = el('input', { type: 'range', min: 85, max: 125, step: 5, value: scale });
    scaleInp.addEventListener('input', () => { state.settings.uiScale = Number(scaleInp.value); scaleVal.textContent = scaleInp.value + '%'; applySettings(); });

    const bgSeg = el('div', { class: 'seg wrap' });
    [['default', 'Default'], ['white', 'White'], ['dark', 'Dark'], ['sepia', 'Sepia']].forEach(([val, label]) => {
      const b = el('button', { text: label, class: (state.settings.viewerBg || 'default') === val ? 'active' : '', onclick: () => {
        state.settings.viewerBg = val;
        applySettings();
        bgSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x.textContent === label));
      } });
      bgSeg.appendChild(b);
    });

    const animChk = check('Animated theme effects (transitions and subtle motion)', state.settings.themeAnimations !== false);
    animChk.input.addEventListener('change', () => { state.settings.themeAnimations = animChk.input.checked; applySettings(); });
    const labelsChk = check('Hide tool labels (icons only)', state.settings.hideToolLabels);
    labelsChk.input.addEventListener('change', () => { state.settings.hideToolLabels = labelsChk.input.checked; applySettings(); });
    const statusChk = check('Hide the status bar', state.settings.hideStatusBar);
    statusChk.input.addEventListener('change', () => { state.settings.hideStatusBar = statusChk.input.checked; applySettings(); });
    const propsChk = check('Hide the Properties panel (wider PDF view)', state.settings.hideProps);
    propsChk.input.addEventListener('change', () => { state.settings.hideProps = propsChk.input.checked; applySettings(); });
    const sideChk = check('Hide the Pages panel (wider PDF view)', state.settings.hideSidebar);
    sideChk.input.addEventListener('change', () => { state.settings.hideSidebar = sideChk.input.checked; applySettings(); });

    appearance.append(
      field('Theme', themeSeg, 'Light, Dark, System (follows Windows), or a color theme.'),
      field('Accent color', swatchRow),
      field('Interface scale', el('div', { class: 'field-row' }, [scaleInp, scaleVal]), 'Scales the whole interface from 85% to 125%.'),
      field('Page background', bgSeg, 'Background behind the PDF pages.'),
      animChk.el, labelsChk.el, statusChk.el, propsChk.el, sideChk.el,
    );
    t.addPane('appearance', appearance);

    /* --- Layout & defaults --- */
    const defaultsPane = el('div');
    const layoutSel = el('select');
    [['continuous', 'Continuous'], ['single', 'Single page'], ['spread', 'Two-page spread'], ['spread-cover', 'Spread with cover']].forEach(([v, l]) => layoutSel.appendChild(el('option', { value: v, text: l })));
    layoutSel.value = state.settings.defaultLayout || 'continuous';
    layoutSel.addEventListener('change', () => { state.settings.defaultLayout = layoutSel.value; applySettings(); });

    const fitSel = el('select');
    [['width', 'Fit width'], ['page', 'Fit page'], ['none', '100%']].forEach(([v, l]) => fitSel.appendChild(el('option', { value: v, text: l })));
    fitSel.value = state.settings.defaultFit || 'width';
    fitSel.addEventListener('change', () => { state.settings.defaultFit = fitSel.value; applySettings(); });

    const panelSel = el('select');
    [['thumbs', 'Pages'], ['bookmarks', 'Bookmarks'], ['comments', 'Comments'], ['forms', 'Forms']].forEach(([v, l]) => panelSel.appendChild(el('option', { value: v, text: l })));
    panelSel.value = state.settings.defaultPanel || 'thumbs';
    panelSel.addEventListener('change', () => { state.settings.defaultPanel = panelSel.value; applySettings(); });

    const hlRow = el('div', { class: 'accent-row' });
    const HL_COLORS = ['#ffe066', '#a7f3d0', '#bfdbfe', '#fecaca', '#ddd6fe', '#fed7aa', '#fbcfe8', '#e2e8f0'];
    function markHl() {
      const cur = (state.settings.highlightColor || '#ffe066').toLowerCase();
      hlRow.querySelectorAll('.accent-swatch').forEach((s) => s.classList.toggle('active', s.dataset.color === cur));
    }
    HL_COLORS.forEach((c) => {
      const sw = el('button', { class: 'accent-swatch', title: c, style: { background: c }, dataset: { color: c }, onclick: () => { state.settings.highlightColor = c; applySettings(); markHl(); } });
      hlRow.appendChild(sw);
    });
    markHl();

    const authorInp = el('input', { type: 'text', value: state.author || 'You', placeholder: 'Your name' });
    authorInp.addEventListener('change', () => { state.author = authorInp.value.trim() || 'You'; applySettings(); });

    const transSel = el('select');
    (PDFE.translate && PDFE.translate.LANGS ? PDFE.translate.LANGS : [['en', 'English']]).forEach(([c, n]) => transSel.appendChild(el('option', { value: c, text: n })));
    transSel.value = state.settings.translateTo || 'en';
    transSel.addEventListener('change', () => { state.settings.translateTo = transSel.value; applySettings(); });

    defaultsPane.append(
      field('Default page layout', layoutSel, 'Applied when a document is opened.'),
      field('Default zoom', fitSel, 'Applied when a document is opened.'),
      field('Sidebar panel on startup', panelSel),
      field('Default highlight color', hlRow, 'Used for new highlights.'),
      field('Translation language', transSel, 'Target language for Translate text.'),
      field('Author name', authorInp, 'Shown on annotations and comments.'),
      field('Default PDF app', el('div', { class: 'field-row' }, [el('button', { class: 'btn sm primary', onclick: () => setDefaultApp() }, [svgIcon('check'), 'Set as default PDF app'])]), window.PDFStudioAndroid ? 'Opens Android Settings where you choose PDF OP as the default PDF app.' : /Win/i.test(navigator.platform || '') ? 'Registers PDF OP for .pdf files and opens Windows Settings where you confirm the switch.' : 'Registers PDF OP as the default handler for .pdf files.'),
    );
    t.addPane('defaults', defaultsPane);

    /* --- Accessibility --- */
    const access = el('div');
    const hc = check('High contrast mode', state.settings.highContrast);
    const lg = check('Larger interface text and buttons', state.settings.largeUI);
    const cp = check('Compact interface (tighter spacing)', state.settings.compact);
    hc.input.addEventListener('change', () => { state.settings.highContrast = hc.input.checked; applySettings(); });
    lg.input.addEventListener('change', () => { state.settings.largeUI = lg.input.checked; applySettings(); });
    cp.input.addEventListener('change', () => { state.settings.compact = cp.input.checked; applySettings(); });
    const resetBtn = el('button', { class: 'btn sm', onclick: () => {
      Object.assign(state.settings, { highContrast: false, largeUI: false, compact: false, theme: 'light', themeAnimations: true, accent: '#2563eb', uiScale: 100, viewerBg: 'default', hideToolLabels: false, hideStatusBar: false, hideProps: false, hideSidebar: false, defaultLayout: 'continuous', defaultFit: 'width', defaultPanel: 'thumbs', highlightColor: '#ffe066', translateTo: 'en' });
      applySettings();
      modal.close();
      openAccessibility();
    } }, [svgIcon('refresh'), 'Reset to defaults']);
    access.append(hc.el, lg.el, cp.el, el('div', { class: 'field-row', style: { marginTop: '10px' } }, [resetBtn]), el('div', { class: 'prop-hint', text: 'All customization is saved on this computer and restored every time PDF OP starts.' }));
    t.addPane('access', access);

    /* --- Read aloud --- */
    const readPane = el('div');
    const voiceSel = el('select');
    const voices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    voiceSel.appendChild(el('option', { value: '', text: 'System default voice' }));
    voices.forEach(v => voiceSel.appendChild(el('option', { value: v.name, text: v.name + ' (' + v.lang + ')' })));
    voiceSel.value = state.settings.raVoice || '';
    voiceSel.addEventListener('change', () => { state.settings.raVoice = voiceSel.value; applySettings(); });
    const rate = el('input', { type: 'range', min: 0.5, max: 2, step: 0.1, value: state.settings.raRate || 1 });
    const rateVal = el('span', { text: (state.settings.raRate || 1) + '×', style: { fontSize: '11.5px', color: 'var(--muted)' } });
    rate.addEventListener('input', () => { state.settings.raRate = Number(rate.value); rateVal.textContent = rate.value + '×'; applySettings(); });
    readPane.append(
      field('Voice', voiceSel),
      field('Reading speed', el('div', { class: 'field-row' }, [rate, rateVal])),
      el('div', { class: 'prop-hint', text: 'Use the speaker button in the top bar to read the current page aloud. Sentences highlight as they are spoken, and reading continues to the next page automatically.' }),
    );
    t.addPane('read', readPane);

    /* --- Shortcuts --- */
    const keysPane = el('div');
    const shortcuts = [
      ['Open PDF', 'Ctrl + O'], ['Save PDF', 'Ctrl + S'], ['Undo / Redo', 'Ctrl + Z / Ctrl + Y'],
      ['Find in document', 'Ctrl + F'], ['Zoom in / out', 'Ctrl + + / Ctrl + -'], ['Fit width', 'Ctrl + 0'],
      ['Select tool', 'V'], ['Hand tool', 'H'], ['Edit text', 'T'], ['Highlight', 'U'], ['Sticky note', 'N'],
      ['Draw', 'D'], ['Text box', 'X'], ['Callout', 'C'], ['Shape', 'S'], ['Link', 'L'], ['Image', 'P'], ['Signature', 'G'],
      ['Delete selected annotation', 'Delete'], ['Nudge selected annotation', 'Arrow keys'], ['Previous / next page', 'Page Up / Page Down'],
      ['Cancel tool / deselect', 'Esc'],
    ];
    const table = el('table', { class: 'shortcut-table' });
    shortcuts.forEach(([name, keys]) => {
      const tr = el('tr');
      tr.appendChild(el('td', { text: name }));
      const td = el('td');
      keys.split(' / ').forEach((k, i) => { if (i) td.appendChild(document.createTextNode(' / ')); td.appendChild(el('span', { class: 'kbd', text: k })); });
      tr.appendChild(td);
      table.appendChild(tr);
    });
    keysPane.appendChild(table);
    t.addPane('keys', keysPane);

    /* --- Updates --- */
    const updatesPane = el('div', { class: 'update-pane' });
    const updateStatusIcon = el('span', { class: 'update-status-icon' });
    const updateStatusText = el('span', { class: 'update-status-text', text: 'Check GitHub Releases for the latest PDF OP build.' });
    const updateStatus = el('div', { class: 'callout-info update-status' }, [updateStatusIcon, updateStatusText]);
    const updateProgressFill = el('div', { class: 'update-progress-fill' });
    const updateProgress = el('div', { class: 'update-progress' }, [updateProgressFill]);
    const updateProgressWrap = el('div', { class: 'update-progress-wrap', style: { display: 'none' } }, [updateProgress]);
    const updateDetail = el('div', { class: 'prop-hint update-detail', style: { whiteSpace: 'pre-wrap' } });
    const updateBtn = el('button', { class: 'btn sm primary update-btn' }, [svgIcon('refresh'), el('span', { class: 'btn-label', text: 'Check for updates' })]);
    const installBtn = el('button', { class: 'btn sm update-btn', style: { display: 'none' } }, [svgIcon('save'), el('span', { class: 'btn-label', text: 'Download & install' })]);
    const androidUpdate = !!(window.PDFStudioAndroid && window.PDFStudioAndroid.checkForUpdates);
    let pendingUpdate = null;
    let progressTimer = null;

    function setUpdateStatus(kind, text, busy) {
      updateStatus.className = 'callout-info update-status' + (kind ? ' ' + kind : '') + (busy ? ' busy' : '');
      updateStatusIcon.replaceChildren(busy ? el('span', { class: 'update-spinner' }) : svgIcon(kind === 'ok' ? 'check' : 'info'));
      updateStatusText.textContent = text;
      // Restart the entrance animation for every status change.
      updateStatus.classList.remove('flash');
      void updateStatus.offsetWidth;
      updateStatus.classList.add('flash');
    }
    function setBtnBusy(btn, busy, label) {
      btn.classList.toggle('loading', !!busy);
      btn.disabled = !!busy;
      const text = btn.querySelector('.btn-label');
      if (label) {
        if (!text) btn.appendChild(el('span', { class: 'btn-label', text: label }));
        else text.textContent = label;
      }
    }
    function setProgressValue(percent) {
      const p = Math.max(0, Math.min(100, Number(percent) || 0));
      updateProgress.style.setProperty('--p', p.toFixed(1));
      updateProgressFill.textContent = Math.round(p) + '%';
    }
    function stopProgress(finalPercent) {
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
      if (finalPercent != null) {
        updateProgress.classList.remove('indeterminate');
        setProgressValue(finalPercent);
        setTimeout(() => { if (!progressTimer) updateProgressWrap.style.display = 'none'; }, 650);
      } else {
        updateProgressWrap.style.display = 'none';
        updateProgress.classList.remove('indeterminate');
        setProgressValue(0);
      }
    }
    function startProgress(estimatedMs) {
      stopProgress(null);
      updateProgressWrap.style.display = '';
      updateProgress.classList.remove('indeterminate');
      let percent = 6;
      setProgressValue(percent);
      const started = Date.now();
      progressTimer = setInterval(() => {
        const elapsed = Date.now() - started;
        const target = Math.min(92, 92 * (1 - Math.exp(-elapsed / Math.max(800, estimatedMs * 0.55))));
        percent = Math.max(percent, target);
        setProgressValue(percent);
      }, 90);
    }
    function revealDetail(text) {
      updateDetail.textContent = text;
      updateDetail.classList.remove('reveal');
      void updateDetail.offsetWidth;
      if (text) updateDetail.classList.add('reveal');
    }
    async function checkUpdates() {
      if (androidUpdate) {
        setUpdateStatus('', 'Checking for updates…', true);
        setBtnBusy(updateBtn, true, 'Checking…');
        window.PDFStudioAndroid.checkForUpdates();
        setTimeout(() => {
          setBtnBusy(updateBtn, false, 'Check for updates');
          setUpdateStatus('', 'Follow the Android update prompt to download and install the latest APK.', false);
        }, 450);
        return;
      }
      setBtnBusy(updateBtn, true, 'Checking…');
      installBtn.style.display = 'none';
      revealDetail('');
      pendingUpdate = null;
      setUpdateStatus('', 'Checking GitHub for updates…', true);
      updateProgressWrap.style.display = '';
      updateProgress.classList.add('indeterminate');
      setProgressValue(0);
      try {
        const res = await fetch('/api/update/check', { headers: { 'Accept': 'application/json' } });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not check for updates');
        stopProgress(null);
        const cur = data.current || {};
        const latest = data.latest || {};
        const currentText = `Installed: PDF OP ${cur.version || ''} (build ${cur.build != null ? cur.build : '—'})`;
        if (data.available) {
          pendingUpdate = data;
          setUpdateStatus('ok', `Update available: PDF OP ${latest.version} (build ${latest.build})`, false);
          revealDetail(currentText + '\n' + (latest.notes || '') + (latest.publishedAt ? '\nPublished ' + latest.publishedAt : ''));
          installBtn.style.display = '';
          installBtn.classList.remove('pulse');
          void installBtn.offsetWidth;
          installBtn.classList.add('pulse');
        } else {
          setUpdateStatus('ok', 'PDF OP is up to date', false);
          revealDetail(currentText + (latest.build != null ? ` · Latest published build: ${latest.build}` : ''));
        }
      } catch (e) {
        stopProgress(null);
        setUpdateStatus('warn', e.message || 'Could not check for updates', false);
        revealDetail('Check your internet connection and try again.');
      } finally {
        setBtnBusy(updateBtn, false, 'Check for updates');
      }
    }
    installBtn.addEventListener('click', async () => {
      if (!pendingUpdate) return;
      installBtn.classList.remove('pulse');
      setBtnBusy(installBtn, true, 'Installing…');
      setBtnBusy(updateBtn, true, 'Please wait…');
      setUpdateStatus('', 'Downloading and verifying the update…', true);
      startProgress(6000);
      revealDetail('PDF OP will restart automatically when installation is ready.');
      try {
        const res = await fetch('/api/update/install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not install update');
        stopProgress(100);
        setUpdateStatus('ok', data.message || 'Update installed. Restarting…', false);
        PDFE.toast('Update ready - restarting PDF OP');
      } catch (e) {
        stopProgress(null);
        setBtnBusy(installBtn, false, 'Download & install');
        setBtnBusy(updateBtn, false, 'Check for updates');
        setUpdateStatus('warn', e.message || 'Could not install update', false);
      }
    });
    updateBtn.addEventListener('click', checkUpdates);
    setUpdateStatus('', 'Check GitHub Releases for the latest PDF OP build.', false);
    updatesPane.append(
      el('div', { class: 'prop-hint', style: { marginTop: '0', marginBottom: '10px' }, text: 'PDF OP updates are published from GitHub when new changes are pushed to the repository.' }),
      updateStatus,
      updateProgressWrap,
      updateDetail,
      el('div', { class: 'field-row', style: { marginTop: '12px' } }, [el('div', { class: 'shrink' }, updateBtn), el('div', { class: 'shrink' }, installBtn)]),
    );
    t.addPane('updates', updatesPane);
    t.onChange((id) => { if (id === 'updates' && updateBtn && !updateBtn.dataset.loaded) { updateBtn.dataset.loaded = '1'; checkUpdates(); } });

    modal.body.appendChild(t.el);
    modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Done', onclick: modal.close }));
  }
  let autoUpdateChecking = false;
  async function autoCheckForUpdates() {
    if (autoUpdateChecking) return;
    if (window.PDFStudioAndroid && window.PDFStudioAndroid.checkForUpdates) return;
    if (!state.serverOnline) return;
    const AUTO_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
    let store;
    try { store = window.localStorage; } catch (e) { store = null; }
    const now = Date.now();
    try {
      const last = Number(store && store.getItem('pdfop.update.autoCheckAt')) || 0;
      if (now - last < AUTO_CHECK_INTERVAL_MS) return;
    } catch (e) {}
    autoUpdateChecking = true;
    try {
      const res = await fetch('/api/update/check', { headers: { 'Accept': 'application/json' } });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data || !data.latest) return;
      try { store && store.setItem('pdfop.update.autoCheckAt', String(now)); } catch (e) {}
      if (!data.available) return;
      const latest = data.latest || {};
      try {
        if (store && String(store.getItem('pdfop.update.skippedBuild') || '') === String(latest.build)) return;
      } catch (e) {}
      const cur = data.current || {};
      if (!document.getElementById('modal-root')) return;
      const modal = PDFE.ui.modal({
        title: 'Update available',
        subtitle: `PDF OP ${latest.version || ''} (build ${latest.build != null ? latest.build : '—'}) is ready to install.`,
        icon: 'refresh',
        width: 'narrow',
      });
      const notes = el('div', { style: { whiteSpace: 'pre-wrap', fontSize: '13px', lineHeight: '1.6' } });
      notes.appendChild(el('div', { text: `Installed: PDF OP ${cur.version || ''} (build ${cur.build != null ? cur.build : '—'})` }));
      if (latest.notes) notes.appendChild(el('div', { style: { marginTop: '10px' }, text: latest.notes }));
      if (latest.publishedAt) notes.appendChild(el('div', { class: 'prop-hint', style: { marginTop: '10px' }, text: 'Published ' + latest.publishedAt }));
      modal.body.appendChild(notes);
      const later = el('button', { class: 'btn', text: 'Later', onclick: () => {
        try { store && store.setItem('pdfop.update.skippedBuild', String(latest.build)); } catch (e) {}
        modal.close();
      } });
      const install = el('button', { class: 'btn primary' }, [svgIcon('save'), el('span', { text: 'Download & install' })]);
      install.addEventListener('click', async () => {
        install.disabled = true;
        later.disabled = true;
        modal.close();
        PDFE.busy(true, 'Downloading and verifying update…');
        try {
          const r = await fetch('/api/update/install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          const out = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(out.error || 'Could not install update');
          PDFE.busy(false);
          PDFE.toast(out.message || 'Update installed - restarting PDF OP');
        } catch (e) {
          PDFE.busy(false);
          PDFE.toast(e.message || 'Could not install update', 'error');
        }
      });
      modal.footer.appendChild(later);
      modal.footer.appendChild(install);
    } catch (e) {
      // Automatic checks stay silent on network or server errors.
    } finally {
      autoUpdateChecking = false;
    }
  }

  PDFE.extras = { openHeaderFooter, openWatermark, openCompress, renderBookmarks, addBookmark, openAccessibility, applySettings, toggleTheme, getOutline, setDefaultApp, autoCheckForUpdates };
})();
