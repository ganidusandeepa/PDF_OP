/* PDF Studio — page organizer: reorder, rotate, delete, duplicate, extract, split, insert */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, deepClone, downloadBlob } = PDFE;
  const state = PDFE.state;

  async function open() {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    PDFE.busy(true, 'Preparing pages…');
    let workingBytes;
    try {
      workingBytes = await PDFE.buildPdf();
    } catch (e) {
      PDFE.busy(false);
      PDFE.toast('Could not prepare pages: ' + e.message, 'error');
      return;
    }
    PDFE.busy(false);

    let selected = new Set();
    let pageCount = 0;
    let dragIndex = -1;
    let thumbToken = 0;
    let dirty = false;

    const modal = PDFE.ui.modal({
      title: 'Organize Pages',
      subtitle: 'Drag thumbnails to reorder, or select pages and use the toolbar.',
      icon: 'organize', width: 'xwide',
    });
    const body = modal.body;

    const toolbar = el('div', { class: 'org-toolbar' });
    const grid = el('div', { class: 'org-grid' });
    const status = el('div', { class: 'org-count' });

    const btn = (icon, label, fn, title) => el('button', { class: 'btn sm', title: title || label, onclick: fn }, [svgIcon(icon), label]);

    toolbar.appendChild(btn('check', 'Select all', () => { for (let i = 0; i < pageCount; i++) selected.add(i); renderGrid(); }));
    toolbar.appendChild(btn('close', 'Clear', () => { selected.clear(); renderGrid(); }));
    toolbar.appendChild(el('div', { class: 'tool-sep' }));
    toolbar.appendChild(btn('rotate-left', 'Rotate left', () => rotateSelected(-90), 'Rotate selected pages 90° counter-clockwise'));
    toolbar.appendChild(btn('rotate', 'Rotate right', () => rotateSelected(90), 'Rotate selected pages 90° clockwise'));
    toolbar.appendChild(btn('copy', 'Duplicate', () => duplicateSelected()));
    toolbar.appendChild(btn('trash', 'Delete', () => deleteSelected()));
    toolbar.appendChild(el('div', { class: 'tool-sep' }));
    toolbar.appendChild(btn('prev', 'Move left', () => moveSelected(-1), 'Move selected pages earlier'));
    toolbar.appendChild(btn('next', 'Move right', () => moveSelected(1), 'Move selected pages later'));
    toolbar.appendChild(el('div', { class: 'tool-sep' }));
    toolbar.appendChild(btn('extract', 'Extract', () => extractSelected(), 'Download selected pages as a new PDF'));
    toolbar.appendChild(btn('split', 'Split', () => openSplitDialog()));
    toolbar.appendChild(btn('insert', 'Blank page', () => insertBlank()));
    toolbar.appendChild(btn('plus', 'Insert file', () => insertFromFile()));
    toolbar.appendChild(status);
    body.appendChild(toolbar);
    body.appendChild(grid);

    modal.footer.appendChild(el('div', { class: 'foot-left', text: 'Changes apply when you click Apply. Annotations are baked into the pages first.' }));
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    const applyBtn = el('button', { class: 'btn primary', onclick: async () => {
      modal.close();
      await PDFE.applyBytes(workingBytes, { label: 'organize pages', keepAnnotations: false, keepBookmarks: false });
      PDFE.toast('Page changes applied');
    } }, [svgIcon('check'), 'Apply changes']);
    modal.footer.appendChild(applyBtn);

    async function loadDoc() {
      const { PDFDocument } = PDFLib;
      return PDFDocument.load(workingBytes.slice(), { ignoreEncryption: true });
    }
    async function saveDoc(doc) {
      workingBytes = await doc.save({ useObjectStreams: true });
      dirty = true;
      await refresh();
    }

    async function refresh() {
      const doc = await loadDoc();
      pageCount = doc.getPageCount();
      selected = new Set([...selected].filter(i => i < pageCount));
      renderGrid();
    }

    function updateStatus() {
      status.textContent = `${pageCount} page${pageCount === 1 ? '' : 's'} · ${selected.size} selected`;
      applyBtn.disabled = false;
    }

    function renderGrid() {
      updateStatus();
      grid.innerHTML = '';
      const token = ++thumbToken;
      for (let i = 0; i < pageCount; i++) {
        const item = el('div', {
          class: 'org-item' + (selected.has(i) ? ' selected' : ''),
          draggable: 'true', dataset: { index: i },
        });
        const canvas = el('canvas');
        item.appendChild(canvas);
        const numRow = el('div', { class: 'org-num' });
        const check = el('input', { type: 'checkbox', class: 'org-check' });
        check.checked = selected.has(i);
        check.addEventListener('click', (e) => e.stopPropagation());
        check.addEventListener('change', () => { if (check.checked) selected.add(i); else selected.delete(i); item.classList.toggle('selected', check.checked); updateStatus(); });
        numRow.appendChild(el('span', { text: 'Page ' + (i + 1) }));
        numRow.appendChild(check);
        item.appendChild(numRow);
        item.addEventListener('click', (e) => {
          if (e.target.closest('input')) return;
          if (selected.has(i)) selected.delete(i); else selected.add(i);
          item.classList.toggle('selected', selected.has(i));
          check.checked = selected.has(i);
          updateStatus();
        });
        item.addEventListener('dragstart', (e) => { dragIndex = i; item.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(i)); } catch (err) {} });
        item.addEventListener('dragend', () => { item.classList.remove('dragging'); $$('.org-item', grid).forEach(x => x.classList.remove('drop-target')); dragIndex = -1; });
        item.addEventListener('dragover', (e) => { e.preventDefault(); if (dragIndex !== -1 && dragIndex !== i) item.classList.add('drop-target'); });
        item.addEventListener('dragleave', () => item.classList.remove('drop-target'));
        item.addEventListener('drop', async (e) => {
          e.preventDefault();
          item.classList.remove('drop-target');
          const from = dragIndex;
          if (from === -1 || from === i) return;
          await reorder(from, i);
        });
        grid.appendChild(item);
        renderOrgThumb(token, i, canvas);
      }
    }

    async function renderOrgThumb(token, index, canvas) {
      try {
        const doc = await pdfjsLib.getDocument({ data: workingBytes.slice() }).promise;
        if (token !== thumbToken) { try { doc.destroy(); } catch (e) {} return; }
        const page = await doc.getPage(index + 1);
        if (token !== thumbToken) { try { doc.destroy(); } catch (e) {} return; }
        const base = page.getViewport({ scale: 1 });
        const scale = 150 / base.width;
        const vp = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(vp.width * dpr);
        canvas.height = Math.floor(vp.height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: scale * dpr }) }).promise;
        try { doc.destroy(); } catch (e) {}
      } catch (e) { /* ignore thumb errors */ }
    }

    function selectedSorted() { return [...selected].sort((a, b) => a - b); }

    async function rotateSelected(delta) {
      const idx = selectedSorted();
      if (!idx.length) { PDFE.toast('Select pages first', 'warn'); return; }
      const { degrees } = PDFLib;
      const doc = await loadDoc();
      const pages = doc.getPages();
      for (const i of idx) {
        const p = pages[i];
        const cur = p.getRotation().angle || 0;
        p.setRotation(degrees(((cur + delta) % 360 + 360) % 360));
      }
      await saveDoc(doc);
    }

    async function deleteSelected() {
      const idx = selectedSorted();
      if (!idx.length) { PDFE.toast('Select pages first', 'warn'); return; }
      if (idx.length >= pageCount) { PDFE.toast('A PDF needs at least one page', 'warn'); return; }
      const doc = await loadDoc();
      for (let k = idx.length - 1; k >= 0; k--) doc.removePage(idx[k]);
      selected.clear();
      await saveDoc(doc);
    }

    async function duplicateSelected() {
      const idx = selectedSorted();
      if (!idx.length) { PDFE.toast('Select pages first', 'warn'); return; }
      const doc = await loadDoc();
      let offset = 0;
      const newSel = new Set();
      for (const i of idx) {
        const [copied] = await doc.copyPages(doc, [i]);
        doc.insertPage(i + 1 + offset, copied);
        newSel.add(i + 1 + offset);
        offset++;
      }
      selected = newSel;
      await saveDoc(doc);
    }

    async function moveSelected(dir) {
      const idx = selectedSorted();
      if (!idx.length) { PDFE.toast('Select pages first', 'warn'); return; }
      const { PDFDocument } = PDFLib;
      const doc = await loadDoc();
      const order = Array.from({ length: pageCount }, (_, i) => i);
      const moving = new Set(idx);
      if (dir < 0) {
        for (let i = 1; i < order.length; i++) {
          if (moving.has(order[i]) && !moving.has(order[i - 1])) {
            const tmp = order[i - 1]; order[i - 1] = order[i]; order[i] = tmp;
          }
        }
      } else {
        for (let i = order.length - 2; i >= 0; i--) {
          if (moving.has(order[i]) && !moving.has(order[i + 1])) {
            const tmp = order[i + 1]; order[i + 1] = order[i]; order[i] = tmp;
          }
        }
      }
      const newDoc = await PDFDocument.create();
      const copied = await newDoc.copyPages(doc, order);
      copied.forEach(p => newDoc.addPage(p));
      const newSel = new Set();
      order.forEach((orig, newIdx) => { if (moving.has(orig)) newSel.add(newIdx); });
      selected = newSel;
      await saveDoc(newDoc);
    }

    async function reorder(from, to) {
      const { PDFDocument } = PDFLib;
      const doc = await loadDoc();
      const order = Array.from({ length: pageCount }, (_, i) => i);
      const [moved] = order.splice(from, 1);
      order.splice(to, 0, moved);
      const newDoc = await PDFDocument.create();
      const copied = await newDoc.copyPages(doc, order);
      copied.forEach(p => newDoc.addPage(p));
      selected.clear();
      await saveDoc(newDoc);
    }

    async function insertBlank() {
      const doc = await loadDoc();
      const at = selected.size ? Math.max(...selected) + 1 : pageCount;
      doc.insertPage(at, [595.28, 841.89]);
      selected.clear();
      await saveDoc(doc);
      PDFE.toast('Blank page inserted at position ' + (at + 1));
    }

    function insertFromFile() {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.pdf,application/pdf';
      input.onchange = async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        try {
          const { PDFDocument } = PDFLib;
          const srcBytes = new Uint8Array(await PDFE.readFileAsArrayBuffer(file));
          const src = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
          const doc = await loadDoc();
          const at = selected.size ? Math.max(...selected) + 1 : pageCount;
          const copied = await doc.copyPages(src, src.getPageIndices());
          copied.forEach((p, k) => doc.insertPage(at + k, p));
          selected.clear();
          await saveDoc(doc);
          PDFE.toast(`Inserted ${copied.length} page${copied.length === 1 ? '' : 's'} from ${file.name}`);
        } catch (e) {
          PDFE.toast('Could not insert PDF: ' + e.message, 'error');
        }
      };
      input.click();
    }

    async function extractSelected() {
      const idx = selectedSorted();
      if (!idx.length) { PDFE.toast('Select pages to extract', 'warn'); return; }
      const { PDFDocument } = PDFLib;
      const doc = await loadDoc();
      const out = await PDFDocument.create();
      const copied = await out.copyPages(doc, idx);
      copied.forEach(p => out.addPage(p));
      const bytes = await out.save();
      PDFE.downloadBytes(bytes, state.name.replace(/\.pdf$/i, '') + '-extracted.pdf', 'application/pdf');
      PDFE.toast(`Extracted ${idx.length} page${idx.length === 1 ? '' : 's'}`);
    }

    function openSplitDialog() {
      const m = PDFE.ui.modal({ title: 'Split PDF', icon: 'split', width: 'narrow' });
      m.body.appendChild(el('div', { class: 'callout-info', style: { marginBottom: '12px' } }, [svgIcon('info'), el('span', { text: 'Split the document into separate PDFs, delivered as a ZIP archive.' })]));
      const modeField = el('div', { class: 'field' });
      modeField.appendChild(el('label', { text: 'Split method' }));
      const modeSel = el('select');
      modeSel.appendChild(el('option', { value: 'every', text: 'Every N pages' }));
      modeSel.appendChild(el('option', { value: 'ranges', text: 'Custom page ranges' }));
      modeSel.appendChild(el('option', { value: 'selected', text: 'At selected pages (each selection starts a new file)' }));
      modeField.appendChild(modeSel);
      m.body.appendChild(modeField);
      const valField = el('div', { class: 'field' });
      valField.appendChild(el('label', { text: 'Pages per file' }));
      const valInp = el('input', { type: 'number', min: 1, max: 9999, value: 1 });
      valField.appendChild(valInp);
      m.body.appendChild(valField);
      const hint = el('div', { class: 'field hint', text: '' });
      m.body.appendChild(hint);
      const sync = () => {
        if (modeSel.value === 'every') { valField.style.display = ''; valField.querySelector('label').textContent = 'Pages per file'; valInp.type = 'number'; valInp.value = 1; hint.textContent = 'Each output file gets this many consecutive pages.'; }
        else if (modeSel.value === 'ranges') { valField.style.display = ''; valField.querySelector('label').textContent = 'Ranges (e.g. 1-3, 4-6, 7)'; valInp.type = 'text'; valInp.value = '1-' + Math.max(1, Math.ceil(pageCount / 2)) + ', ' + (Math.ceil(pageCount / 2) + 1) + '-' + pageCount; hint.textContent = 'Each comma-separated range becomes its own PDF.'; }
        else { valField.style.display = 'none'; hint.textContent = selected.size ? `Selected pages: ${selectedSorted().map(i => i + 1).join(', ')}` : 'Select pages in the grid first; each selected page starts a new file.'; }
      };
      modeSel.addEventListener('change', sync);
      sync();
      m.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: m.close }));
      m.footer.appendChild(el('button', { class: 'btn primary', text: 'Split & download ZIP', onclick: async () => {
        try {
          const { PDFDocument } = PDFLib;
          const doc = await loadDoc();
          const groups = [];
          if (modeSel.value === 'every') {
            const n = Math.max(1, parseInt(valInp.value, 10) || 1);
            for (let i = 0; i < pageCount; i += n) groups.push(Array.from({ length: Math.min(n, pageCount - i) }, (_, k) => i + k));
          } else if (modeSel.value === 'ranges') {
            for (const part of String(valInp.value).split(',')) {
              const pages = PDFE.parsePageRange(part, pageCount);
              if (pages.length) groups.push(pages.map(p => p - 1));
            }
          } else {
            const sel = selectedSorted();
            if (!sel.length) { PDFE.toast('Select pages first', 'warn'); return; }
            for (const p of sel) groups.push([p]);
          }
          if (!groups.length) { PDFE.toast('No valid ranges', 'warn'); return; }
          const zip = new JSZip();
          const base = state.name.replace(/\.pdf$/i, '');
          for (let g = 0; g < groups.length; g++) {
            const out = await PDFDocument.create();
            const copied = await out.copyPages(doc, groups[g]);
            copied.forEach(p => out.addPage(p));
            const bytes = await out.save();
            const label = groups[g].length === 1 ? `page-${groups[g][0] + 1}` : `pages-${groups[g][0] + 1}-${groups[g][groups[g].length - 1] + 1}`;
            zip.file(`${base}-${label}.pdf`, bytes);
          }
          const blob = await zip.generateAsync({ type: 'blob' });
          downloadBlob(blob, base + '-split.zip');
          m.close();
          PDFE.toast(`Split into ${groups.length} file${groups.length === 1 ? '' : 's'}`);
        } catch (e) {
          PDFE.toast('Split failed: ' + e.message, 'error');
        }
      } }));
    }

    await refresh();
  }

  PDFE.pages = { open };
})();
