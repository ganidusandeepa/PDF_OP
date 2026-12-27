/* PDF Studio — create PDFs from Office files, images, web pages and text; combine files */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, fmtBytes, escapeHtml, readFileAsArrayBuffer, readFileAsText, readFileAsDataURL, downloadBlob } = PDFE;
  const state = PDFE.state;

  const PAGE_SIZES = {
    a4: { w: 595.28, h: 841.89, pxW: 794, pxH: 1123, label: 'A4' },
    letter: { w: 612, h: 792, pxW: 816, pxH: 1056, label: 'US Letter' },
  };

  function fileExt(name) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }

  function fileKind(name, type) {
    const ext = fileExt(name);
    if (ext === 'pdf' || type === 'application/pdf') return 'pdf';
    if (['docx', 'doc'].includes(ext)) return 'word';
    if (['xlsx', 'xls', 'csv'].includes(ext)) return 'excel';
    if (['pptx', 'ppt'].includes(ext)) return 'ppt';
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'heif'].includes(ext) || (type || '').startsWith('image/')) return 'image';
    if (['txt', 'md', 'markdown', 'log', 'rtf'].includes(ext) || (type || '').startsWith('text/')) return 'text';
    if (['html', 'htm'].includes(ext)) return 'html';
    return 'other';
  }

  function kindIcon(kind) {
    return { pdf: 'page', word: 'edit-text', excel: 'organize', ppt: 'front', image: 'image', text: 'text', html: 'link', other: 'page' }[kind] || 'page';
  }
  function kindLabel(kind) {
    return { pdf: 'PDF', word: 'Word', excel: 'Excel', ppt: 'PowerPoint', image: 'Image', text: 'Text', html: 'HTML', other: 'File' }[kind] || 'File';
  }

  /* ---------- HTML sanitizing (untrusted HTML must never run script) ---------- */
  const HTML_DROP_TAGS = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base', 'link', 'meta', 'form', 'input', 'button', 'textarea', 'select', 'option', 'optgroup', 'svg', 'math', 'template', 'noscript', 'audio', 'video', 'source', 'track', 'canvas', 'portal', 'dialog']);
  const HTML_ALLOWED_TAGS = new Set(['a', 'abbr', 'article', 'aside', 'b', 'blockquote', 'br', 'caption', 'center', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'main', 'mark', 'nav', 'ol', 'p', 'pre', 'q', 's', 'section', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'tt', 'u', 'ul', 'var']);
  const HTML_ALLOWED_ATTRS = {
    a: new Set(['href']),
    img: new Set(['src', 'alt', 'width', 'height']),
    td: new Set(['colspan', 'rowspan', 'width', 'height', 'valign']),
    th: new Set(['colspan', 'rowspan', 'width', 'height', 'valign']),
    table: new Set(['border', 'cellpadding', 'cellspacing', 'width']),
    col: new Set(['span', 'width']), colgroup: new Set(['span', 'width']),
    ol: new Set(['start', 'reversed', 'type']), li: new Set(['value']),
  };
  const HTML_GLOBAL_ATTRS = new Set(['class', 'title', 'dir', 'lang', 'align', 'style']);

  function sanitizeCss(css) {
    return String(css || '')
      .replace(/<\/style/gi, '<\\/style')
      .replace(/@import[^;]*;?/gi, '')
      .replace(/expression\s*\(/gi, '')
      .replace(/javascript\s*:/gi, '')
      .replace(/(?:behavior|-moz-binding)\s*:[^;}]*;?/gi, '');
  }

  function sanitizeHtmlAttr(tag, name, value) {
    const v = String(value || '').trim();
    if (name === 'style') return sanitizeCss(v);
    if (name === 'href') {
      if (/^(https?:|mailto:|#)/i.test(v)) return v;
      return null;
    }
    if (name === 'src') {
      if (/^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,/i.test(v)) return v;
      if (/^blob:/i.test(v)) return v;
      return null;
    }
    if (name === 'width' || name === 'height' || name === 'colspan' || name === 'rowspan' || name === 'span' || name === 'start' || name === 'value' || name === 'border' || name === 'cellpadding' || name === 'cellspacing') {
      return /^-?\d+(?:\.\d+)?%?$/.test(v) ? v : null;
    }
    if (name === 'align' || name === 'valign') return /^(left|right|center|justify|top|middle|bottom|baseline)$/i.test(v) ? v : null;
    if (name === 'dir') return /^(ltr|rtl|auto)$/i.test(v) ? v : null;
    if (name === 'reversed') return '';
    return v;
  }

  function cleanHtmlTree(node) {
    for (const child of Array.from(node.children || [])) cleanHtmlTree(child);
    const tag = (node.tagName || '').toLowerCase();
    if (!tag) return;
    if (HTML_DROP_TAGS.has(tag)) { node.remove(); return; }
    if (!HTML_ALLOWED_TAGS.has(tag)) {
      const parent = node.parentNode;
      if (!parent) return;
      while (node.firstChild) parent.insertBefore(node.firstChild, node);
      node.remove();
      return;
    }
    const perTag = HTML_ALLOWED_ATTRS[tag] || null;
    for (const attr of Array.from(node.attributes || [])) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || !(HTML_GLOBAL_ATTRS.has(name) || (perTag && perTag.has(name)))) {
        node.removeAttribute(attr.name);
        continue;
      }
      const clean = sanitizeHtmlAttr(tag, name, attr.value);
      if (clean === null) node.removeAttribute(attr.name);
      else node.setAttribute(name, clean);
    }
    if (tag === 'a') {
      node.setAttribute('rel', 'noopener noreferrer');
    }
  }

  function sanitizeHtml(raw) {
    try {
      const doc = new DOMParser().parseFromString(String(raw || ''), 'text/html');
      let styles = '';
      for (const s of Array.from(doc.querySelectorAll('style'))) {
        styles += '<style>' + sanitizeCss(s.textContent) + '</style>';
        s.remove();
      }
      for (const child of Array.from(doc.body.children)) cleanHtmlTree(child);
      return styles + (doc.body ? doc.body.innerHTML : '');
    } catch (e) {
      return '';
    }
  }

  /* ---------- HTML → PDF ---------- */
  const BASE_CSS = `
    * { box-sizing: border-box; }
    body { margin: 0; }
    .doc-root { background: #fff; color: #111827; font-family: 'Segoe UI', Calibri, Arial, sans-serif; font-size: 14px; line-height: 1.55; }
    .doc-root h1 { font-size: 26px; margin: 0 0 14px; line-height: 1.2; }
    .doc-root h2 { font-size: 20px; margin: 22px 0 10px; line-height: 1.25; }
    .doc-root h3 { font-size: 16px; margin: 18px 0 8px; }
    .doc-root h4, .doc-root h5, .doc-root h6 { font-size: 14px; margin: 14px 0 6px; }
    .doc-root p { margin: 0 0 10px; }
    .doc-root ul, .doc-root ol { margin: 0 0 10px; padding-left: 24px; }
    .doc-root li { margin-bottom: 4px; }
    .doc-root table { border-collapse: collapse; width: 100%; margin: 8px 0 14px; font-size: 12.5px; }
    .doc-root th, .doc-root td { border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; vertical-align: top; }
    .doc-root th { background: #f1f5f9; font-weight: 700; }
    .doc-root img { max-width: 100%; height: auto; }
    .doc-root pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; white-space: pre-wrap; font-family: 'DejaVu Sans Mono', Consolas, monospace; font-size: 12px; }
    .doc-root code { font-family: 'DejaVu Sans Mono', Consolas, monospace; background: #f1f5f9; padding: 1px 4px; border-radius: 3px; font-size: 12.5px; }
    .doc-root blockquote { border-left: 3px solid #cbd5e1; margin: 8px 0; padding: 2px 12px; color: #475569; }
    .doc-root a { color: #2563eb; }
    .sheet-title { font-size: 16px; font-weight: 700; margin: 0 0 8px; padding: 6px 8px; background: #1e293b; color: #fff; border-radius: 4px; }
    .sheet { margin-bottom: 24px; }
    .sheet table { font-size: 11.5px; }
    .sheet td, .sheet th { white-space: nowrap; }
    .slide-root { position: relative; overflow: hidden; background: #fff; font-family: 'Segoe UI', Calibri, Arial, sans-serif; color: #111827; }
    .slide-root .sl-shape { position: absolute; overflow: hidden; display: flex; flex-direction: column; justify-content: center; white-space: pre-wrap; word-break: break-word; }
    .slide-root .sl-img { position: absolute; object-fit: contain; }
    .slide-root table { border-collapse: collapse; width: 100%; height: 100%; font-size: 14px; }
    .slide-root td { border: 1px solid #94a3b8; padding: 4px 6px; vertical-align: top; }
  `;

  async function waitForImages(root) {
    const imgs = Array.from(root.querySelectorAll('img'));
    await Promise.all(imgs.map(img => {
      if (img.complete && img.naturalWidth) return Promise.resolve();
      return new Promise(res => { img.onload = res; img.onerror = res; setTimeout(res, 4000); });
    }));
    try { await document.fonts.ready; } catch (e) {}
  }

  async function renderElementToPdf(container, opts) {
    opts = opts || {};
    const pageW = opts.pageW || PAGE_SIZES.a4.w;
    const pageH = opts.pageH || PAGE_SIZES.a4.h;
    const pxW = opts.pxW || PAGE_SIZES.a4.pxW;
    const pxH = opts.pxH || PAGE_SIZES.a4.pxH;
    const scale = opts.scale || 1.5;
    const { PDFDocument } = PDFLib;
    const pdfDoc = await PDFDocument.create();
    const fullHeight = Math.max(1, Math.ceil(container.scrollHeight));
    const maxChunk = 6000;
    const chunks = [];
    if (fullHeight <= maxChunk) chunks.push({ y: 0, h: fullHeight });
    else for (let y = 0; y < fullHeight; y += maxChunk) chunks.push({ y, h: Math.min(maxChunk, fullHeight - y) });

    for (const ch of chunks) {
      await PDFE.loadLib('html2canvas');
      const canvas = await html2canvas(container, {
        scale, backgroundColor: '#ffffff', useCORS: true, logging: false,
        width: pxW, height: ch.h, y: ch.y, windowWidth: pxW, windowHeight: ch.h,
        scrollX: 0, scrollY: -ch.y,
      });
      const pxPerPage = Math.max(1, Math.floor(pxH * scale));
      const totalPages = Math.max(1, Math.ceil(canvas.height / pxPerPage));
      for (let p = 0; p < totalPages; p++) {
        const sliceH = Math.min(pxPerPage, canvas.height - p * pxPerPage);
        if (sliceH <= 0) continue;
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = sliceH;
        const ctx = pageCanvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.drawImage(canvas, 0, p * pxPerPage, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
        const blob = await PDFE.canvasToBlob(pageCanvas, 'image/jpeg', 0.92);
        const jpgBytes = new Uint8Array(await blob.arrayBuffer());
        const jpg = await pdfDoc.embedJpg(jpgBytes);
        const page = pdfDoc.addPage([pageW, pageH]);
        const drawH = pageH * (sliceH / pxPerPage);
        page.drawImage(jpg, { x: 0, y: pageH - drawH, width: pageW, height: drawH });
      }
    }
    return await pdfDoc.save({ useObjectStreams: true });
  }

  async function htmlToPdf(html, opts) {
    opts = opts || {};
    const size = PAGE_SIZES[opts.pageSize || 'a4'] || PAGE_SIZES.a4;
    const landscape = !!opts.landscape;
    const pageW = landscape ? size.h : size.w;
    const pageH = landscape ? size.w : size.h;
    const pxW = landscape ? size.pxH : size.pxW;
    const pxH = landscape ? size.pxW : size.pxH;
    const margin = opts.margin !== undefined ? opts.margin : 40;
    const wrap = document.createElement('div');
    wrap.style.cssText = `position:fixed;left:-20000px;top:0;width:${pxW}px;background:#fff;z-index:-1;`;
    const style = document.createElement('style');
    style.textContent = BASE_CSS;
    wrap.appendChild(style);
    const root = document.createElement('div');
    root.className = 'doc-root';
    root.style.cssText = `width:${pxW}px;padding:${margin}px;background:#fff;`;
    root.innerHTML = sanitizeHtml(html);
    wrap.appendChild(root);
    document.body.appendChild(wrap);
    try {
      await waitForImages(root);
      return await renderElementToPdf(root, { pageW, pageH, pxW, pxH, scale: opts.scale || 1.5 });
    } finally {
      wrap.remove();
    }
  }

  /* ---------- Markdown / CSV helpers ---------- */
  function markdownToHtml(md) {
    const lines = String(md).replace(/\r\n/g, '\n').split('\n');
    let html = '', inList = null, inCode = false, para = [];
    const flushPara = () => { if (para.length) { html += '<p>' + inlineMd(para.join(' ')) + '</p>'; para = []; } };
    const closeList = () => { if (inList) { html += '</' + inList + '>'; inList = null; } };
    const inlineMd = (s) => escapeHtml(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
    for (const line of lines) {
      if (/^```/.test(line)) { flushPara(); closeList(); if (!inCode) { html += '<pre>'; inCode = true; } else { html += '</pre>'; inCode = false; } continue; }
      if (inCode) { html += escapeHtml(line) + '\n'; continue; }
      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) { flushPara(); closeList(); html += `<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`; continue; }
      const ul = line.match(/^\s*[-*+]\s+(.*)$/);
      if (ul) { flushPara(); if (inList !== 'ul') { closeList(); html += '<ul>'; inList = 'ul'; } html += '<li>' + inlineMd(ul[1]) + '</li>'; continue; }
      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (ol) { flushPara(); if (inList !== 'ol') { closeList(); html += '<ol>'; inList = 'ol'; } html += '<li>' + inlineMd(ol[1]) + '</li>'; continue; }
      if (!line.trim()) { flushPara(); closeList(); continue; }
      para.push(line.trim());
    }
    flushPara(); closeList();
    if (inCode) html += '</pre>';
    return html;
  }

  function parseCsv(text) {
    const rows = [];
    let row = [], cur = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else if (c !== '\r') cur += c;
    }
    if (cur.length || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim() !== ''));
  }

  function csvToHtml(text) {
    const rows = parseCsv(text);
    if (!rows.length) return '<p>(empty)</p>';
    let html = '<table>';
    rows.forEach((r, i) => {
      html += '<tr>' + r.map(c => i === 0 ? `<th>${escapeHtml(c)}</th>` : `<td>${escapeHtml(c)}</td>`).join('') + '</tr>';
    });
    return html + '</table>';
  }

  /* ---------- PPTX ---------- */
  function emuToPx(v) { return Number(v || 0) / 9525; }

  async function pptxToPdf(file) {
    const zip = await JSZip.loadAsync(await readFileAsArrayBuffer(file));
    const parser = new DOMParser();
    const presFile = zip.file('ppt/presentation.xml');
    let slideW = 1280, slideH = 720;
    if (presFile) {
      const doc = parser.parseFromString(await presFile.async('string'), 'application/xml');
      const sz = doc.getElementsByTagName('sldSz')[0];
      if (sz) { slideW = emuToPx(sz.getAttribute('cx')) || 1280; slideH = emuToPx(sz.getAttribute('cy')) || 720; }
    }
    const slideFiles = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => parseInt(a.match(/slide(\d+)/)[1], 10) - parseInt(b.match(/slide(\d+)/)[1], 10));
    const { PDFDocument } = PDFLib;
    const pdfDoc = await PDFDocument.create();
    const pageW = slideW * 0.75, pageH = slideH * 0.75;
    const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

    for (const slidePath of slideFiles) {
      const xml = await zip.file(slidePath).async('string');
      const doc = parser.parseFromString(xml, 'application/xml');
      const num = slidePath.match(/slide(\d+)/)[1];
      const relsPath = `ppt/slides/_rels/slide${num}.xml.rels`;
      const rels = {};
      const relsFile = zip.file(relsPath);
      if (relsFile) {
        const rdoc = parser.parseFromString(await relsFile.async('string'), 'application/xml');
        Array.from(rdoc.getElementsByTagName('Relationship')).forEach(r => { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
      }
      const bgNode = doc.getElementsByTagName('p:bg')[0];
      const bgEl = bgNode ? bgNode.getElementsByTagName('a:srgbClr')[0] : null;
      const bg = bgEl ? '#' + bgEl.getAttribute('val') : '#ffffff';
      const root = document.createElement('div');
      root.className = 'slide-root';
      root.style.cssText = `width:${slideW}px;height:${slideH}px;background:${bg};`;
      const spTree = doc.getElementsByTagName('p:spTree')[0] || doc.documentElement;
      const children = Array.from(spTree.children).filter(c => ['p:sp', 'p:pic', 'p:graphicFrame'].includes(c.tagName));

      for (const node of children) {
        const xfrm = node.getElementsByTagName('a:xfrm')[0];
        let x = 0, y = 0, w = 0, h = 0;
        if (xfrm) {
          const off = xfrm.getElementsByTagName('a:off')[0], ext = xfrm.getElementsByTagName('a:ext')[0];
          if (off) { x = emuToPx(off.getAttribute('x')); y = emuToPx(off.getAttribute('y')); }
          if (ext) { w = emuToPx(ext.getAttribute('cx')); h = emuToPx(ext.getAttribute('cy')); }
        }
        if (node.tagName === 'p:pic') {
          const blip = node.getElementsByTagName('a:blip')[0];
          const rid = blip && (blip.getAttribute('r:embed') || blip.getAttributeNS(R_NS, 'embed'));
          const target = rid ? rels[rid] : null;
          if (target) {
            let path = target.replace(/^\.\.\//, 'ppt/');
            if (!path.startsWith('ppt/')) path = 'ppt/' + path.replace(/^\/+/, '');
            const f = zip.file(path);
            if (f) {
              const b64 = await f.async('base64');
              const ext = fileExt(path);
              const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'svg' ? 'image/svg+xml' : 'image/png';
              const img = el('img', { class: 'sl-img', src: `data:${mime};base64,${b64}`, style: { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' } });
              root.appendChild(img);
            }
          }
        } else if (node.tagName === 'p:graphicFrame') {
          const tbl = node.getElementsByTagName('a:tbl')[0];
          if (tbl) {
            const table = el('table');
            Array.from(tbl.children).filter(c => c.tagName === 'a:tr').forEach(tr => {
              const row = el('tr');
              Array.from(tr.children).filter(c => c.tagName === 'a:tc').forEach(tc => {
                const td = el('td', { text: Array.from(tc.getElementsByTagName('a:t')).map(t => t.textContent).join('') });
                row.appendChild(td);
              });
              table.appendChild(row);
            });
            const wrap = el('div', { style: { position: 'absolute', left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', overflow: 'hidden' } });
            wrap.appendChild(table);
            root.appendChild(wrap);
          }
        } else if (node.tagName === 'p:sp') {
          const txBody = node.getElementsByTagName('p:txBody')[0];
          if (!txBody) continue;
          const paras = Array.from(txBody.getElementsByTagName('a:p'));
          const textLines = [];
          let fontSize = 18, color = '#111827', bold = false, align = 'left';
          for (const p of paras) {
            const runs = Array.from(p.getElementsByTagName('a:r'));
            let line = '';
            for (const r of runs) {
              const t = r.getElementsByTagName('a:t')[0];
              if (t) line += t.textContent;
              const rPr = r.getElementsByTagName('a:rPr')[0];
              if (rPr) {
                if (rPr.getAttribute('sz')) fontSize = parseInt(rPr.getAttribute('sz'), 10) / 100 * 96 / 72;
                if (rPr.getAttribute('b') === '1') bold = true;
                const sf = rPr.getElementsByTagName('a:solidFill')[0];
                const clr = sf ? sf.getElementsByTagName('a:srgbClr')[0] : null;
                if (clr) color = '#' + clr.getAttribute('val');
              }
            }
            const pPr = p.getElementsByTagName('a:pPr')[0];
            if (pPr && pPr.getAttribute('algn')) align = { ctr: 'center', r: 'right', l: 'left', just: 'justify' }[pPr.getAttribute('algn')] || 'left';
            textLines.push(line);
          }
          const text = textLines.join('\n').trim();
          if (!text) continue;
          const div = el('div', { class: 'sl-shape', text });
          div.style.cssText += `left:${x}px;top:${y}px;width:${Math.max(w, 40)}px;height:${Math.max(h, 24)}px;font-size:${fontSize}px;color:${color};font-weight:${bold ? '700' : '400'};text-align:${align};padding:4px 6px;line-height:1.25;`;
          root.appendChild(div);
        }
      }

      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-20000px;top:0;z-index:-1;background:#fff;';
      host.appendChild(root);
      document.body.appendChild(host);
      try {
        await waitForImages(root);
        await PDFE.loadLib('html2canvas');
        const canvas = await html2canvas(root, { scale: 1.5, backgroundColor: bg, useCORS: true, logging: false, width: slideW, height: slideH });
        const blob = await PDFE.canvasToBlob(canvas, 'image/jpeg', 0.92);
        const jpg = await pdfDoc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
        const page = pdfDoc.addPage([pageW, pageH]);
        page.drawImage(jpg, { x: 0, y: 0, width: pageW, height: pageH });
      } finally {
        host.remove();
      }
    }
    if (!slideFiles.length) throw new Error('No slides found in the PowerPoint file');
    return await pdfDoc.save({ useObjectStreams: true });
  }

  /* ---------- File → PDF ---------- */
  async function imageToPdf(file, opts) {
    opts = opts || {};
    const dataURL = await readFileAsDataURL(file);
    const img = await PDFE.loadImage(dataURL);
    const max = 2400;
    let w = img.naturalWidth, h = img.naturalHeight;
    if (Math.max(w, h) > max) { const k = max / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const isJpg = /jpe?g/i.test(file.type || file.name || '');
    const blob = await PDFE.canvasToBlob(c, isJpg ? 'image/jpeg' : 'image/png', 0.92);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const { PDFDocument } = PDFLib;
    const doc = await PDFDocument.create();
    const embedded = isJpg ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
    if (opts.pageSize && PAGE_SIZES[opts.pageSize]) {
      const ps = PAGE_SIZES[opts.pageSize];
      const page = doc.addPage([ps.w, ps.h]);
      const margin = 24;
      const k = Math.min((ps.w - margin * 2) / embedded.width, (ps.h - margin * 2) / embedded.height);
      const dw = embedded.width * k, dh = embedded.height * k;
      page.drawImage(embedded, { x: (ps.w - dw) / 2, y: (ps.h - dh) / 2, width: dw, height: dh });
    } else {
      const pw = w * 0.75, ph = h * 0.75;
      const page = doc.addPage([pw, ph]);
      page.drawImage(embedded, { x: 0, y: 0, width: pw, height: ph });
    }
    return await doc.save();
  }

  async function fileToPdf(file, opts) {
    opts = opts || {};
    const kind = fileKind(file.name, file.type);
    const pageSize = opts.pageSize || 'a4';
    if (kind === 'pdf') {
      const bytes = new Uint8Array(await readFileAsArrayBuffer(file));
      if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== '%PDF') throw new Error('Not a valid PDF: ' + file.name);
      return bytes;
    }
    if (kind === 'image') return await imageToPdf(file, opts);
    if (kind === 'word') {
      if (fileExt(file.name) === 'doc') throw new Error('Legacy .doc is not supported — save as .docx first');
      const arrayBuffer = await readFileAsArrayBuffer(file);
      await PDFE.loadLib('mammoth');
      const result = await mammoth.convertToHtml({ arrayBuffer });
      const html = `<div style="font-family:Calibri,'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.55;">${result.value || '<p>(empty document)</p>'}</div>`;
      return await htmlToPdf(html, { pageSize });
    }
    if (kind === 'excel') {
      if (fileExt(file.name) === 'csv') {
        const text = await readFileAsText(file);
        return await htmlToPdf(csvToHtml(text), { pageSize, landscape: true });
      }
      await PDFE.loadLib('xlsx');
      const wb = XLSX.read(await readFileAsArrayBuffer(file), { type: 'array' });
      let html = '';
      for (const name of wb.SheetNames) {
        const sheet = wb.Sheets[name];
        const table = XLSX.utils.sheet_to_html(sheet, { editable: false });
        html += `<div class="sheet"><div class="sheet-title">${escapeHtml(name)}</div>${table}</div>`;
      }
      return await htmlToPdf(html || '<p>(empty workbook)</p>', { pageSize, landscape: true, margin: 28 });
    }
    if (kind === 'ppt') {
      if (fileExt(file.name) === 'ppt') throw new Error('Legacy .ppt is not supported — save as .pptx first');
      return await pptxToPdf(file);
    }
    if (kind === 'html') {
      const raw = await readFileAsText(file);
      return await htmlToPdf(extractHtmlBody(raw), { pageSize });
    }
    if (kind === 'text') {
      const text = await readFileAsText(file);
      const ext = fileExt(file.name);
      if (ext === 'md' || ext === 'markdown') return await htmlToPdf(markdownToHtml(text), { pageSize });
      if (ext === 'csv') return await htmlToPdf(csvToHtml(text), { pageSize, landscape: true });
      return await htmlToPdf(`<pre style="white-space:pre-wrap;font-family:'DejaVu Sans',Consolas,monospace;font-size:12.5px;line-height:1.55;margin:0;">${escapeHtml(text)}</pre>`, { pageSize });
    }
    throw new Error('Unsupported file type: ' + (fileExt(file.name) || file.type || 'unknown'));
  }

  function extractHtmlBody(raw) {
    return sanitizeHtml(raw);
  }

  async function mergePdfBytes(list) {
    const { PDFDocument } = PDFLib;
    const out = await PDFDocument.create();
    for (const item of list) {
      const src = await PDFDocument.load(item.bytes, { ignoreEncryption: true });
      const copied = await out.copyPages(src, src.getPageIndices());
      copied.forEach(p => out.addPage(p));
    }
    return await out.save({ useObjectStreams: true });
  }

  /* ---------- Create PDF modal ---------- */
  function openCreate(initialTab, initialFiles) {
    const modal = PDFE.ui.modal({ title: 'Create PDF', subtitle: 'Convert Office files, images, web pages or plain text into a PDF.', icon: 'create', width: 'wide' });
    const tabs = PDFE.ui.tabs([
      { id: 'files', label: 'Files', icon: 'open' },
      { id: 'web', label: 'Web Page', icon: 'link' },
      { id: 'text', label: 'Text', icon: 'text' },
    ], initialTab || 'files');
    modal.body.appendChild(tabs.el);

    /* --- Files tab --- */
    const filesPane = el('div');
    let files = [];
    const drop = el('div', { class: 'dropzone' }, [svgIcon('create'), el('div', { html: '<b>Drop files here</b> or click to browse' }), el('div', { style: { fontSize: '11.5px', marginTop: '4px' }, text: 'Word (.docx), Excel (.xlsx/.csv), PowerPoint (.pptx), images, text, HTML, PDF' })]);
    const fileInput = el('input', { type: 'file', multiple: true, hidden: true, accept: '.docx,.xlsx,.xls,.csv,.pptx,.pdf,.txt,.md,.html,.htm,image/*' });
    drop.addEventListener('click', () => fileInput.click());
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); addFiles(e.dataTransfer.files); });
    fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
    filesPane.appendChild(drop);
    filesPane.appendChild(fileInput);
    const listEl = el('div', { class: 'file-list' });
    filesPane.appendChild(listEl);
    const sizeField = el('div', { class: 'field', style: { marginTop: '12px' } });
    sizeField.appendChild(el('label', { text: 'Page size for converted documents' }));
    const sizeSel = el('select');
    [['a4', 'A4 (210 × 297 mm)'], ['letter', 'US Letter (8.5 × 11 in)']].forEach(([v, t]) => sizeSel.appendChild(el('option', { value: v, text: t })));
    sizeField.appendChild(sizeSel);
    filesPane.appendChild(sizeField);
    const progressWrap = el('div', { style: { marginTop: '10px' } });
    filesPane.appendChild(progressWrap);

    function addFiles(fileList) {
      for (const f of Array.from(fileList || [])) files.push(f);
      renderFiles();
    }
    function renderFiles() {
      listEl.innerHTML = '';
      files.forEach((f, i) => {
        const kind = fileKind(f.name, f.type);
        const row = el('div', { class: 'file-item' });
        row.appendChild(el('div', { class: 'fi-icon' }, svgIcon(kindIcon(kind))));
        row.appendChild(el('div', { class: 'fi-name', text: f.name }));
        row.appendChild(el('span', { class: 'fi-meta', text: kindLabel(kind) + ' · ' + fmtBytes(f.size) }));
        const acts = el('div', { class: 'fi-actions' });
        acts.appendChild(el('button', { title: 'Move up', onclick: () => { if (i > 0) { [files[i - 1], files[i]] = [files[i], files[i - 1]]; renderFiles(); } } }, svgIcon('prev')));
        acts.appendChild(el('button', { title: 'Move down', onclick: () => { if (i < files.length - 1) { [files[i + 1], files[i]] = [files[i], files[i + 1]]; renderFiles(); } } }, svgIcon('next')));
        acts.appendChild(el('button', { title: 'Remove', onclick: () => { files.splice(i, 1); renderFiles(); } }, svgIcon('close')));
        row.appendChild(acts);
        listEl.appendChild(row);
      });
    }

    const createFromFiles = async () => {
      if (!files.length) { PDFE.toast('Add at least one file', 'warn'); return; }
      const btn = modal.footer.querySelector('.primary');
      btn.disabled = true;
      progressWrap.innerHTML = '';
      const label = el('div', { class: 'progress-label' }, [el('span', { text: 'Converting…' }), el('span', { text: '0%' })]);
      const bar = el('div', { class: 'progress' }, el('div'));
      progressWrap.append(label, bar);
      try {
        const parts = [];
        for (let i = 0; i < files.length; i++) {
          label.firstChild.textContent = `Converting ${files[i].name} (${i + 1}/${files.length})…`;
          const bytes = await fileToPdf(files[i], { pageSize: sizeSel.value });
          parts.push({ bytes, name: files[i].name });
          const pct = Math.round(((i + 1) / files.length) * 100);
          bar.firstChild.style.width = pct + '%';
          label.lastChild.textContent = pct + '%';
        }
        const merged = parts.length === 1 ? parts[0].bytes : await mergePdfBytes(parts);
        const outName = (parts.length === 1 ? parts[0].name.replace(/\.[^.]+$/, '') : 'Created') + '.pdf';
        modal.close();
        await PDFE.loadBytes(merged, outName);
        PDFE.toast('Created ' + outName + ' (' + PDFE.fmtBytes(merged.length) + ')');
      } catch (e) {
        console.error(e);
        progressWrap.innerHTML = '';
        progressWrap.appendChild(el('div', { class: 'callout-info warn' }, [svgIcon('info'), el('span', { text: 'Conversion failed: ' + e.message })]));
      } finally {
        btn.disabled = false;
      }
    };

    /* --- Web tab --- */
    const webPane = el('div');
    const urlField = el('div', { class: 'field' });
    urlField.appendChild(el('label', { text: 'Web page URL' }));
    const urlInp = el('input', { type: 'url', placeholder: 'https://example.com/article' });
    urlField.appendChild(urlInp);
    webPane.appendChild(urlField);
    const htmlField = el('div', { class: 'field' });
    htmlField.appendChild(el('label', { text: 'Or paste HTML directly' }));
    const htmlTa = el('textarea', { placeholder: '<h1>Title</h1><p>Content…</p>', style: { minHeight: '110px', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '12px' } });
    htmlField.appendChild(htmlTa);
    webPane.appendChild(htmlField);
    webPane.appendChild(el('div', { class: 'callout-info' }, [svgIcon('info'), el('span', { text: 'The local server fetches the page, inlines its stylesheets and images, and strips scripts so the PDF keeps the page layout. Start server.py if the fetch fails.' })]));
    const webProgress = el('div', { style: { marginTop: '10px' } });
    webPane.appendChild(webProgress);

    const createFromWeb = async () => {
      const url = urlInp.value.trim();
      const pasted = htmlTa.value.trim();
      if (!url && !pasted) { PDFE.toast('Enter a URL or paste HTML', 'warn'); return; }
      const btn = modal.footer.querySelector('.primary');
      btn.disabled = true;
      webProgress.innerHTML = '';
      webProgress.appendChild(el('div', { class: 'progress-label' }, [el('span', { text: 'Rendering page…' }), el('span', { text: '' })]));
      try {
        let html = pasted;
        let title = 'Web page';
        if (url) {
          const res = await PDFE.api.proxy(url);
          html = res.html;
          title = res.title || url.replace(/^https?:\/\//, '').split('/')[0];
        }
        const body = extractHtmlBody(html);
        const bytes = await htmlToPdf(body, { pageSize: 'a4', margin: 32, scale: 1.5 });
        modal.close();
        await PDFE.loadBytes(bytes, (title || 'web-page').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) + '.pdf');
        PDFE.toast('Web page converted to PDF');
      } catch (e) {
        console.error(e);
        webProgress.innerHTML = '';
        webProgress.appendChild(el('div', { class: 'callout-info warn' }, [svgIcon('info'), el('span', { text: 'Could not convert page: ' + e.message })]));
      } finally {
        btn.disabled = false;
      }
    };

    /* --- Text tab --- */
    const textPane = el('div');
    const textTa = el('textarea', { placeholder: 'Type or paste your text here…', style: { minHeight: '180px', width: '100%' } });
    textPane.appendChild(el('div', { class: 'field' }, [el('label', { text: 'Text' }), textTa]));
    const textGrid = el('div', { class: 'grid-3' });
    const titleInp = el('input', { type: 'text', placeholder: 'Document title (optional)' });
    const fontSel = el('select');
    [['sans', 'Sans (DejaVu)'], ['serif', 'Serif (DejaVu)'], ['mono', 'Mono (DejaVu)']].forEach(([v, t]) => fontSel.appendChild(el('option', { value: v, text: t })));
    const sizeInp = el('input', { type: 'number', value: 12, min: 7, max: 36, step: 1 });
    textGrid.append(el('div', { class: 'field' }, [el('label', { text: 'Title' }), titleInp]), el('div', { class: 'field' }, [el('label', { text: 'Font' }), fontSel]), el('div', { class: 'field' }, [el('label', { text: 'Size (pt)' }), sizeInp]));
    textPane.appendChild(textGrid);
    const textProgress = el('div', { style: { marginTop: '10px' } });
    textPane.appendChild(textProgress);

    const createFromText = async () => {
      const text = textTa.value;
      if (!text.trim()) { PDFE.toast('Enter some text first', 'warn'); return; }
      const btn = modal.footer.querySelector('.primary');
      btn.disabled = true;
      try {
        const fam = fontSel.value === 'serif' ? "'DejaVu Serif', Georgia, serif" : fontSel.value === 'mono' ? "'DejaVu Sans Mono', Consolas, monospace" : "'DejaVu Sans', 'Segoe UI', sans-serif";
        const sizePx = (Number(sizeInp.value) || 12) * 96 / 72;
        const titleHtml = titleInp.value.trim() ? `<h1 style="font-size:${Math.round(sizePx * 1.9)}px;margin:0 0 18px;">${escapeHtml(titleInp.value.trim())}</h1>` : '';
        const html = `<div style="font-family:${fam};font-size:${sizePx}px;line-height:1.6;">${titleHtml}<div style="white-space:pre-wrap;">${escapeHtml(text)}</div></div>`;
        const bytes = await htmlToPdf(html, { pageSize: 'a4', margin: 56, scale: 1.5 });
        modal.close();
        await PDFE.loadBytes(bytes, (titleInp.value.trim() || 'Text document').replace(/[^\w\- ]+/g, '').slice(0, 60) + '.pdf');
        PDFE.toast('Text converted to PDF');
      } catch (e) {
        console.error(e);
        textProgress.innerHTML = '';
        textProgress.appendChild(el('div', { class: 'callout-info warn' }, [svgIcon('info'), el('span', { text: 'Could not create PDF: ' + e.message })]));
      } finally {
        btn.disabled = false;
      }
    };

    tabs.addPane('files', filesPane);
    tabs.addPane('web', webPane);
    tabs.addPane('text', textPane);
    if (initialFiles && initialFiles.length) addFiles(initialFiles);

    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    const primary = el('button', { class: 'btn primary', onclick: () => {
      const active = tabs.active();
      if (active === 'files') createFromFiles();
      else if (active === 'web') createFromWeb();
      else createFromText();
    } }, [svgIcon('create'), 'Create PDF']);
    modal.footer.appendChild(primary);
    tabs.onChange((id) => { primary.lastChild.textContent = id === 'files' ? 'Create PDF' : id === 'web' ? 'Convert to PDF' : 'Create PDF'; });
  }

  /* ---------- Combine Files modal ---------- */
  function openCombine(initialFiles) {
    const modal = PDFE.ui.modal({ title: 'Combine Files', subtitle: 'Merge PDFs, Word, Excel, PowerPoint, images and text into one ordered PDF.', icon: 'combine', width: 'wide' });
    let files = [];
    const drop = el('div', { class: 'dropzone' }, [svgIcon('combine'), el('div', { html: '<b>Drop files here</b> or click to browse' }), el('div', { style: { fontSize: '11.5px', marginTop: '4px' }, text: 'Mix any file types — they are converted and merged in the order shown' })]);
    const fileInput = el('input', { type: 'file', multiple: true, hidden: true, accept: '.pdf,.docx,.xlsx,.xls,.csv,.pptx,.txt,.md,.html,.htm,image/*' });
    drop.addEventListener('click', () => fileInput.click());
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); addFiles(e.dataTransfer.files); });
    fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
    modal.body.appendChild(drop);
    modal.body.appendChild(fileInput);
    const listEl = el('div', { class: 'file-list' });
    modal.body.appendChild(listEl);
    const opts = el('div', { class: 'grid-2', style: { marginTop: '12px' } });
    const sizeSel = el('select');
    [['a4', 'A4'], ['letter', 'US Letter']].forEach(([v, t]) => sizeSel.appendChild(el('option', { value: v, text: t })));
    opts.append(el('div', { class: 'field' }, [el('label', { text: 'Page size for converted files' }), sizeSel]));
    const appendChk = el('label', { class: 'check-row', style: { alignSelf: 'end', paddingBottom: '8px' } });
    const appendInp = el('input', { type: 'checkbox' });
    appendChk.append(appendInp, document.createTextNode('Append to the currently open PDF'));
    opts.appendChild(appendChk);
    modal.body.appendChild(opts);
    const progressWrap = el('div', { style: { marginTop: '10px' } });
    modal.body.appendChild(progressWrap);

    function addFiles(fileList) {
      for (const f of Array.from(fileList || [])) files.push(f);
      renderFiles();
    }
    function renderFiles() {
      listEl.innerHTML = '';
      if (!files.length) { listEl.appendChild(el('div', { class: 'empty-note', text: 'No files added yet.' })); return; }
      files.forEach((f, i) => {
        const kind = fileKind(f.name, f.type);
        const row = el('div', { class: 'file-item' });
        row.appendChild(el('span', { style: { fontSize: '11px', color: 'var(--muted)', width: '18px', textAlign: 'right' }, text: String(i + 1) }));
        row.appendChild(el('div', { class: 'fi-icon' }, svgIcon(kindIcon(kind))));
        row.appendChild(el('div', { class: 'fi-name', text: f.name }));
        row.appendChild(el('span', { class: 'fi-meta', text: kindLabel(kind) + ' · ' + fmtBytes(f.size) }));
        const acts = el('div', { class: 'fi-actions' });
        acts.appendChild(el('button', { title: 'Move up', onclick: () => { if (i > 0) { [files[i - 1], files[i]] = [files[i], files[i - 1]]; renderFiles(); } } }, svgIcon('prev')));
        acts.appendChild(el('button', { title: 'Move down', onclick: () => { if (i < files.length - 1) { [files[i + 1], files[i]] = [files[i], files[i + 1]]; renderFiles(); } } }, svgIcon('next')));
        acts.appendChild(el('button', { title: 'Remove', onclick: () => { files.splice(i, 1); renderFiles(); } }, svgIcon('close')));
        row.appendChild(acts);
        listEl.appendChild(row);
      });
    }
    renderFiles();
    if (initialFiles && initialFiles.length) addFiles(initialFiles);

    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    const goBtn = el('button', { class: 'btn primary', onclick: async () => {
      if (!files.length) { PDFE.toast('Add files to combine', 'warn'); return; }
      goBtn.disabled = true;
      progressWrap.innerHTML = '';
      const label = el('div', { class: 'progress-label' }, [el('span', { text: 'Converting…' }), el('span', { text: '0%' })]);
      const bar = el('div', { class: 'progress' }, el('div'));
      progressWrap.append(label, bar);
      try {
        const parts = [];
        if (appendInp.checked && state.bytes) parts.push({ bytes: await PDFE.buildPdf(), name: state.name });
        for (let i = 0; i < files.length; i++) {
          label.firstChild.textContent = `Converting ${files[i].name} (${i + 1}/${files.length})…`;
          const bytes = await fileToPdf(files[i], { pageSize: sizeSel.value });
          parts.push({ bytes, name: files[i].name });
          const pct = Math.round(((i + 1) / files.length) * 100);
          bar.firstChild.style.width = pct + '%';
          label.lastChild.textContent = pct + '%';
        }
        const merged = await mergePdfBytes(parts);
        modal.close();
        await PDFE.loadBytes(merged, appendInp.checked && state.bytes ? state.name : 'Combined.pdf');
        PDFE.toast('Combined ' + files.length + ' file' + (files.length === 1 ? '' : 's') + ' into one PDF (' + PDFE.fmtBytes(merged.length) + ')');
      } catch (e) {
        console.error(e);
        progressWrap.innerHTML = '';
        progressWrap.appendChild(el('div', { class: 'callout-info warn' }, [svgIcon('info'), el('span', { text: 'Combine failed: ' + e.message })]));
      } finally {
        goBtn.disabled = false;
      }
    } }, [svgIcon('combine'), 'Combine & Open']);
    modal.footer.appendChild(goBtn);
  }

  PDFE.create = { openCreate, openCombine, fileToPdf, htmlToPdf, mergePdfBytes, fileKind, kindIcon, kindLabel, PAGE_SIZES, extractHtmlBody, sanitizeHtml };
})();
