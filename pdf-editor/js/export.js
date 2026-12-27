/* PDF Studio — export PDFs to Word, Excel, PowerPoint, images, RTF, HTML and text */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, escapeHtml, downloadBlob, downloadBytes, parsePageRange, fmtBytes } = PDFE;
  const state = PDFE.state;

  async function openPdfJs() {
    return await pdfjsLib.getDocument({ data: state.bytes.slice() }).promise;
  }

  async function extractLines(pdfDoc, pageNum) {
    const page = await pdfDoc.getPage(pageNum);
    const tc = await page.getTextContent();
    const rows = [];
    for (const it of tc.items) {
      const str = it.str || '';
      if (!str.trim()) continue;
      const tr = it.transform || [1, 0, 0, 1, 0, 0];
      const x = tr[4], y = tr[5];
      const fh = Math.hypot(tr[2], tr[3]) || it.height || 10;
      const w = it.width || 0;
      let row = rows.find(r => Math.abs(r.y - y) <= Math.max(2, fh * 0.4));
      if (!row) { row = { y, items: [], fh }; rows.push(row); }
      row.items.push({ str, x, w, fh });
    }
    rows.sort((a, b) => b.y - a.y);
    const lines = [];
    for (const row of rows) {
      row.items.sort((a, b) => a.x - b.x);
      let text = '', prevEnd = null;
      for (const it of row.items) {
        if (prevEnd !== null) {
          const gap = it.x - prevEnd;
          if (gap > Math.max(1.5, it.fh * 0.18) && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' ';
        }
        text += it.str;
        prevEnd = it.x + it.w;
      }
      const fh = row.items.reduce((s, i) => s + i.fh, 0) / row.items.length;
      const clean = text.replace(/\s+/g, ' ').trim();
      if (clean) lines.push({ text: clean, y: row.y, x: row.items[0].x, fh, items: row.items });
    }
    return lines;
  }

  function linesToBlocks(lines) {
    if (!lines.length) return [];
    const sizes = lines.map(l => l.fh).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)] || 11;
    const blocks = [];
    let cur = null;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const prev = i > 0 ? lines[i - 1] : null;
      const isHeading = l.fh > median * 1.28 && l.text.length < 160;
      const gap = prev ? prev.y - l.y : 0;
      const paraBreak = !prev || gap > Math.max(prev.fh, l.fh) * 2.0 || Math.abs(l.fh - prev.fh) > median * 0.35 || isHeading;
      if (isHeading) {
        if (cur) { blocks.push(cur); cur = null; }
        const ratio = l.fh / median;
        blocks.push({ type: 'heading', level: ratio > 1.9 ? 1 : ratio > 1.5 ? 2 : 3, text: l.text });
        continue;
      }
      if (paraBreak || !cur) {
        if (cur) blocks.push(cur);
        cur = { type: 'paragraph', text: l.text };
      } else {
        cur.text += (/[.!?:;]$/.test(cur.text) && l.text.length > 0 ? ' ' : ' ') + l.text;
      }
    }
    if (cur) blocks.push(cur);
    return blocks;
  }

  async function pageBlocks(pdfDoc, pageNum) {
    return linesToBlocks(await extractLines(pdfDoc, pageNum));
  }

  async function pagePlainText(pdfDoc, pageNum) {
    const lines = await extractLines(pdfDoc, pageNum);
    return lines.map(l => l.text).join('\n');
  }

  async function renderPageCanvas(pdfDoc, pageNum, scale) {
    const page = await pdfDoc.getPage(pageNum);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return canvas;
  }

  function baseName() { return state.name.replace(/\.pdf$/i, ''); }

  /* ---------- Word ---------- */
  async function exportWord(opts) {
    const pdfDoc = await openPdfJs();
    const total = pdfDoc.numPages;
    const pages = opts.range ? parsePageRange(opts.range, total) : Array.from({ length: total }, (_, i) => i + 1);
    if (!pages.length) throw new Error('No pages in range');
    await PDFE.loadLib('docx');
    const { Document, Packer, Paragraph, TextRun, HeadingLevel, PageBreak, ImageRun } = docx;
    const children = [];
    for (let k = 0; k < pages.length; k++) {
      const p = pages[k];
      if (k > 0) children.push(new Paragraph({ children: [new PageBreak()] }));
      if (opts.mode === 'images') {
        const page = await pdfDoc.getPage(p);
        const vp = page.getViewport({ scale: 1 });
        const canvas = await renderPageCanvas(pdfDoc, p, 1.6);
        const blob = await PDFE.canvasToBlob(canvas, 'image/png');
        const data = new Uint8Array(await blob.arrayBuffer());
        const width = 612;
        const height = Math.round(width * vp.height / vp.width);
        children.push(new Paragraph({ children: [new ImageRun({ data, transformation: { width, height } })] }));
      } else {
        const blocks = await pageBlocks(pdfDoc, p);
        if (!blocks.length) children.push(new Paragraph({ children: [new TextRun({ text: '', size: 22 })] }));
        for (const b of blocks) {
          if (b.type === 'heading') {
            children.push(new Paragraph({
              children: [new TextRun({ text: b.text, bold: true, size: b.level === 1 ? 36 : b.level === 2 ? 30 : 26 })],
              heading: b.level === 1 ? HeadingLevel.HEADING_1 : b.level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3,
              spacing: { before: 240, after: 120 },
            }));
          } else {
            children.push(new Paragraph({ children: [new TextRun({ text: b.text, size: 22 })], spacing: { after: 120, line: 300 } }));
          }
        }
      }
    }
    const doc = new Document({ sections: [{ properties: {}, children }] });
    const blob = await Packer.toBlob(doc);
    downloadBlob(blob, baseName() + '.docx');
    try { pdfDoc.destroy(); } catch (e) {}
    return pages.length;
  }

  /* ---------- Excel ---------- */
  async function extractTableRows(pdfDoc, pageNum) {
    const lines = await extractLines(pdfDoc, pageNum);
    const all = [];
    for (const l of lines) for (const it of l.items) all.push({ x: it.x, str: it.str });
    const xs = all.map(i => i.x).sort((a, b) => a - b);
    const cols = [];
    for (const x of xs) {
      const last = cols[cols.length - 1];
      if (!last || x - last.max > 14) cols.push({ min: x, max: x });
      else last.max = Math.max(last.max, x);
    }
    const rows = [];
    for (const l of lines) {
      const row = new Array(Math.max(1, cols.length)).fill('');
      for (const it of l.items) {
        let ci = 0, best = Infinity;
        cols.forEach((c, i) => { const d = Math.abs(c.min - it.x); if (d < best) { best = d; ci = i; } });
        row[ci] = (row[ci] ? row[ci] + ' ' : '') + it.str.trim();
      }
      rows.push(row);
    }
    return rows;
  }

  async function exportExcel(opts) {
    const pdfDoc = await openPdfJs();
    const total = pdfDoc.numPages;
    const pages = opts.range ? parsePageRange(opts.range, total) : Array.from({ length: total }, (_, i) => i + 1);
    if (!pages.length) throw new Error('No pages in range');
    await PDFE.loadLib('xlsx');
    const wb = XLSX.utils.book_new();
    for (const p of pages) {
      const rows = await extractTableRows(pdfDoc, p);
      const aoa = rows.length ? rows : [['(no text found on this page)']];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const widths = [];
      aoa.forEach(r => r.forEach((c, i) => { widths[i] = Math.min(60, Math.max(widths[i] || 8, String(c).length + 2)); }));
      ws['!cols'] = widths.map(w => ({ wch: w }));
      XLSX.utils.book_append_sheet(wb, ws, 'Page ' + p);
    }
    XLSX.writeFile(wb, baseName() + '.xlsx');
    try { pdfDoc.destroy(); } catch (e) {}
    return pages.length;
  }

  /* ---------- PowerPoint ---------- */
  async function exportPptx(opts) {
    const pdfDoc = await openPdfJs();
    const total = pdfDoc.numPages;
    const pages = opts.range ? parsePageRange(opts.range, total) : Array.from({ length: total }, (_, i) => i + 1);
    if (!pages.length) throw new Error('No pages in range');
    await PDFE.loadLib('pptxgen');
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_16x9';
    pptx.author = state.author || 'PDF Studio';
    pptx.title = baseName();
    const slideW = 13.333, slideH = 7.5;
    for (const p of pages) {
      const slide = pptx.addSlide();
      slide.background = { color: 'FFFFFF' };
      const page = await pdfDoc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const canvas = await renderPageCanvas(pdfDoc, p, 1.6);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      const aspect = vp.width / vp.height;
      let w = slideW, h = w / aspect;
      if (h > slideH) { h = slideH; w = h * aspect; }
      slide.addImage({ data: dataUrl, x: (slideW - w) / 2, y: (slideH - h) / 2, w, h });
      const text = await pagePlainText(pdfDoc, p);
      if (text) slide.addNotes(text);
    }
    await pptx.writeFile({ fileName: baseName() + '.pptx' });
    try { pdfDoc.destroy(); } catch (e) {}
    return pages.length;
  }

  /* ---------- Images ---------- */
  async function exportImages(opts) {
    const pdfDoc = await openPdfJs();
    const total = pdfDoc.numPages;
    const pages = opts.range ? parsePageRange(opts.range, total) : Array.from({ length: total }, (_, i) => i + 1);
    if (!pages.length) throw new Error('No pages in range');
    const scale = Number(opts.scale) || 2;
    const fmt = opts.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const ext = fmt === 'image/jpeg' ? 'jpg' : 'png';
    const blobs = [];
    for (const p of pages) {
      const canvas = await renderPageCanvas(pdfDoc, p, scale);
      const blob = await PDFE.canvasToBlob(canvas, fmt, 0.92);
      blobs.push({ p, blob });
    }
    try { pdfDoc.destroy(); } catch (e) {}
    if (blobs.length === 1) {
      downloadBlob(blobs[0].blob, `${baseName()}-page-${blobs[0].p}.${ext}`);
    } else {
      const zip = new JSZip();
      blobs.forEach(({ p, blob }) => zip.file(`${baseName()}-page-${String(p).padStart(3, '0')}.${ext}`, blob));
      const zblob = await zip.generateAsync({ type: 'blob' });
      downloadBlob(zblob, baseName() + '-images.zip');
    }
    return pages.length;
  }

  /* ---------- RTF ---------- */
  function rtfEscape(s) {
    let out = '';
    for (const ch of String(s)) {
      const code = ch.codePointAt(0);
      if (ch === '\\' || ch === '{' || ch === '}') out += '\\' + ch;
      else if (code > 127) out += '\\u' + (code > 32767 ? code - 65536 : code) + '?';
      else out += ch;
    }
    return out;
  }

  async function exportRtf(opts) {
    const pdfDoc = await openPdfJs();
    const total = pdfDoc.numPages;
    const pages = opts.range ? parsePageRange(opts.range, total) : Array.from({ length: total }, (_, i) => i + 1);
    if (!pages.length) throw new Error('No pages in range');
    let body = '';
    for (let k = 0; k < pages.length; k++) {
      if (k > 0) body += '\\page\n';
      const blocks = await pageBlocks(pdfDoc, pages[k]);
      for (const b of blocks) {
        if (b.type === 'heading') body += `\\pard\\sa160\\sb240\\b\\fs${b.level === 1 ? 36 : b.level === 2 ? 30 : 26} ${rtfEscape(b.text)}\\b0\\fs22\\par\n`;
        else body += `\\pard\\sa120\\sl300\\slmult1\\fs22 ${rtfEscape(b.text)}\\par\n`;
      }
    }
    const rtf = `{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fnil\\fcharset0 Segoe UI;}}\\viewkind4\\uc1\\pard\\f0\\fs22\n${body}}`;
    downloadBlob(new Blob([rtf], { type: 'application/rtf' }), baseName() + '.rtf');
    try { pdfDoc.destroy(); } catch (e) {}
    return pages.length;
  }

  /* ---------- HTML ---------- */
  async function exportHtml(opts) {
    const pdfDoc = await openPdfJs();
    const total = pdfDoc.numPages;
    const pages = opts.range ? parsePageRange(opts.range, total) : Array.from({ length: total }, (_, i) => i + 1);
    if (!pages.length) throw new Error('No pages in range');
    let pagesHtml = '';
    for (const p of pages) {
      const page = await pdfDoc.getPage(p);
      const vp = page.getViewport({ scale: 1, rotation: 0 });
      const tc = await page.getTextContent();
      let spans = '';
      for (const it of tc.items) {
        if (!it.str || !it.str.trim()) continue;
        const tr = it.transform;
        const fh = Math.hypot(tr[2], tr[3]) || it.height || 10;
        const x = tr[4];
        const y = vp.height - tr[5] - fh * 0.85;
        const fam = /mono|courier/i.test(it.fontName || '') ? "'DejaVu Sans Mono', monospace" : /serif|times/i.test(it.fontName || '') ? "Georgia, serif" : "Arial, sans-serif";
        spans += `<span style="left:${x.toFixed(1)}pt;top:${y.toFixed(1)}pt;font-size:${fh.toFixed(1)}pt;font-family:${fam}">${escapeHtml(it.str)}</span>\n`;
      }
      pagesHtml += `<section class="page" style="width:${vp.width}pt;height:${vp.height}pt">\n${spans}</section>\n`;
    }
    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(baseName())}</title>
<style>
  body { margin: 0; background: #e2e8f0; font-family: Arial, sans-serif; }
  .page { position: relative; background: #fff; margin: 16px auto; box-shadow: 0 2px 10px rgba(0,0,0,.15); overflow: hidden; page-break-after: always; }
  .page span { position: absolute; white-space: pre; color: #111; line-height: 1; }
  @media print { body { background: #fff; } .page { margin: 0; box-shadow: none; } }
</style></head><body>
${pagesHtml}</body></html>`;
    downloadBlob(new Blob([html], { type: 'text/html' }), baseName() + '.html');
    try { pdfDoc.destroy(); } catch (e) {}
    return pages.length;
  }

  /* ---------- Text ---------- */
  async function exportText(opts) {
    const pdfDoc = await openPdfJs();
    const total = pdfDoc.numPages;
    const pages = opts.range ? parsePageRange(opts.range, total) : Array.from({ length: total }, (_, i) => i + 1);
    if (!pages.length) throw new Error('No pages in range');
    const parts = [];
    for (const p of pages) {
      parts.push(`----- Page ${p} -----\n` + await pagePlainText(pdfDoc, p));
    }
    downloadBlob(new Blob([parts.join('\n\n')], { type: 'text/plain;charset=utf-8' }), baseName() + '.txt');
    try { pdfDoc.destroy(); } catch (e) {}
    return pages.length;
  }

  /* ---------- Export modal ---------- */
  const FORMATS = [
    { id: 'word', label: 'Word', desc: 'Editable .docx document', icon: 'edit-text' },
    { id: 'excel', label: 'Excel', desc: 'Tables in .xlsx sheets', icon: 'organize' },
    { id: 'pptx', label: 'PowerPoint', desc: 'One slide per page + notes', icon: 'front' },
    { id: 'images', label: 'Images', desc: 'PNG / JPEG pages (ZIP)', icon: 'image' },
    { id: 'rtf', label: 'RTF', desc: 'Rich text format', icon: 'text' },
    { id: 'html', label: 'HTML', desc: 'Positioned web page', icon: 'link' },
    { id: 'text', label: 'Text', desc: 'Plain .txt', icon: 'page' },
  ];

  function open() {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    const modal = PDFE.ui.modal({ title: 'Export PDF', subtitle: 'Convert this PDF into editable Office files, images or web formats.', icon: 'export', width: 'wide' });
    let selected = 'word';
    const grid = el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '8px', marginBottom: '14px' } });
    const cards = {};
    FORMATS.forEach(f => {
      const card = el('button', { class: 'btn', style: { height: 'auto', padding: '10px', flexDirection: 'column', alignItems: 'flex-start', gap: '3px', textAlign: 'left', whiteSpace: 'normal' } }, [
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontWeight: '700' } }, [svgIcon(f.icon), f.label]),
        el('div', { style: { fontSize: '11px', color: 'var(--muted)', fontWeight: '400' }, text: f.desc }),
      ]);
      card.addEventListener('click', () => { selected = f.id; Object.entries(cards).forEach(([id, c]) => c.classList.toggle('primary', id === selected)); renderOptions(); });
      cards[f.id] = card;
      grid.appendChild(card);
    });
    cards.word.classList.add('primary');
    modal.body.appendChild(grid);

    const optWrap = el('div');
    modal.body.appendChild(optWrap);
    const rangeField = el('div', { class: 'field' });
    rangeField.appendChild(el('label', { text: 'Page range (leave empty for all pages)' }));
    const rangeInp = el('input', { type: 'text', placeholder: 'e.g. 1-3, 5' });
    rangeField.appendChild(rangeInp);
    modal.body.appendChild(rangeField);
    const progressWrap = el('div', { style: { marginTop: '10px' } });
    modal.body.appendChild(progressWrap);

    let wordMode = 'text', imgFormat = 'png', imgScale = '2';
    function renderOptions() {
      optWrap.innerHTML = '';
      if (selected === 'word') {
        const f = el('div', { class: 'field' });
        f.appendChild(el('label', { text: 'Word output mode' }));
        const sel = el('select');
        sel.appendChild(el('option', { value: 'text', text: 'Editable text — paragraphs and headings you can edit' }));
        sel.appendChild(el('option', { value: 'images', text: 'Exact layout — each page as a high-resolution image' }));
        sel.value = wordMode;
        sel.addEventListener('change', () => { wordMode = sel.value; });
        f.appendChild(sel);
        optWrap.appendChild(f);
      } else if (selected === 'images') {
        const g = el('div', { class: 'grid-2' });
        const fmt = el('select');
        fmt.append(el('option', { value: 'png', text: 'PNG (lossless)' }), el('option', { value: 'jpeg', text: 'JPEG (smaller)' }));
        fmt.value = imgFormat;
        fmt.addEventListener('change', () => { imgFormat = fmt.value; });
        const sc = el('select');
        sc.append(el('option', { value: '1', text: '1× (72 DPI)' }), el('option', { value: '2', text: '2× (144 DPI)' }), el('option', { value: '3', text: '3× (216 DPI)' }));
        sc.value = imgScale;
        sc.addEventListener('change', () => { imgScale = sc.value; });
        g.append(el('div', { class: 'field' }, [el('label', { text: 'Image format' }), fmt]), el('div', { class: 'field' }, [el('label', { text: 'Resolution' }), sc]));
        optWrap.appendChild(g);
      } else if (selected === 'excel') {
        optWrap.appendChild(el('div', { class: 'callout-info' }, [svgIcon('info'), el('span', { text: 'Text is grouped into rows and columns per page, with one worksheet per page.' })]));
      } else if (selected === 'pptx') {
        optWrap.appendChild(el('div', { class: 'callout-info' }, [svgIcon('info'), el('span', { text: 'Each page becomes a 16:9 slide with the page image, and the extracted text is added to the speaker notes.' })]));
      } else if (selected === 'html') {
        optWrap.appendChild(el('div', { class: 'callout-info' }, [svgIcon('info'), el('span', { text: 'Text is placed at its original position on each page for a faithful, selectable web version.' })]));
      }
    }
    renderOptions();

    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    const goBtn = el('button', { class: 'btn primary', onclick: async () => {
      goBtn.disabled = true;
      progressWrap.innerHTML = '';
      const label = el('div', { class: 'progress-label' }, [el('span', { text: 'Exporting…' }), el('span', { text: '' })]);
      const bar = el('div', { class: 'progress' }, el('div', { style: { width: '35%' } }));
      progressWrap.append(label, bar);
      const opts = { range: rangeInp.value.trim(), mode: wordMode, format: imgFormat, scale: imgScale };
      try {
        let count = 0;
        if (selected === 'word') count = await exportWord(opts);
        else if (selected === 'excel') count = await exportExcel(opts);
        else if (selected === 'pptx') count = await exportPptx(opts);
        else if (selected === 'images') count = await exportImages(opts);
        else if (selected === 'rtf') count = await exportRtf(opts);
        else if (selected === 'html') count = await exportHtml(opts);
        else count = await exportText(opts);
        bar.firstChild.style.width = '100%';
        modal.close();
        PDFE.toast(`Exported ${count} page${count === 1 ? '' : 's'} as ${FORMATS.find(f => f.id === selected).label}`);
      } catch (e) {
        console.error(e);
        progressWrap.innerHTML = '';
        progressWrap.appendChild(el('div', { class: 'callout-info warn' }, [svgIcon('info'), el('span', { text: 'Export failed: ' + e.message })]));
      } finally {
        goBtn.disabled = false;
      }
    } }, [svgIcon('export'), 'Export']);
    modal.footer.appendChild(goBtn);
  }

  PDFE.export = { open, exportWord, exportExcel, exportPptx, exportImages, exportRtf, exportHtml, exportText, extractLines, linesToBlocks };
})();
