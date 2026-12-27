/* PDF Studio — annotation layer, tools, selection, inline editing, properties */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, clamp, deepClone, uid, hexToRgba, unionRects, rectsIntersect, intersectRect, round } = PDFE;
  const state = PDFE.state;

  const SWATCHES = ['#ffe066', '#fca5a5', '#86efac', '#93c5fd', '#c4b5fd', '#fdba74', '#f9a8d4', '#e2e8f0', '#111827', '#e11d48', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed'];
  const TEXT_SWATCHES = ['#111827', '#334155', '#dc2626', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#ffffff'];
  const HIGHLIGHT_SWATCHES = ['#ffe066', '#a7f3d0', '#bfdbfe', '#fecaca', '#ddd6fe', '#fed7aa', '#fbcfe8', '#e2e8f0'];
  const SHAPE_TYPES = [['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['line', 'Line'], ['arrow', 'Arrow']];
  const FONT_FAMILIES = [['sans', 'Sans (DejaVu)'], ['serif', 'Serif (DejaVu)'], ['mono', 'Mono (DejaVu)']];

  const defaults = {
    highlight: { color: '#ffe066', opacity: 0.45 },
    underline: { color: '#e11d48', width: 1.5 },
    strikethrough: { color: '#e11d48', width: 1.5 },
    note: { color: '#fbbf24' },
    draw: { color: '#e11d48', width: 2, opacity: 1 },
    text: { fontSize: 14, fontFamily: 'sans', color: '#111827', bold: false, italic: false, align: 'left', bg: 'transparent', border: 'transparent' },
    callout: { fontSize: 13, fontFamily: 'sans', color: '#111827', bg: '#ffffff', border: '#2563eb' },
    shape: { shape: 'rect', stroke: '#2563eb', fill: 'transparent', strokeWidth: 2 },
    link: {},
    image: {},
    signature: {},
    formField: { fieldType: 'text', fontSize: 11, options: ['Option 1', 'Option 2'], required: false },
    sigField: { fieldType: 'signature' },
  };
  try {
    const saved = JSON.parse(localStorage.getItem('pdfe.defaults') || '{}');
    for (const k of Object.keys(defaults)) if (saved[k]) Object.assign(defaults[k], saved[k]);
  } catch (e) {}
  function saveDefaults() {
    try { localStorage.setItem('pdfe.defaults', JSON.stringify(defaults)); } catch (e) {}
  }

  let editingId = null;
  let activePopover = null;
  let formFieldCounter = 0;

  /* ---------- Rendering ---------- */
  function renderPage(pageNum) {
    const pv = PDFE.viewer.getPageView(pageNum);
    if (!pv || !pv.annotRot) return;
    const rot = pv.annotRot;
    const s = PDFE.viewer.getCurrentScale();
    rot.innerHTML = '';
    pv.annotLayer.classList.toggle('fill-mode', !!state.fillMode);
    const annots = PDFE.annotationsForPage(pageNum);
    for (const a of annots) {
      if (a.type === 'formField' && state.fillMode) { renderFormFill(a, rot, s); continue; }
      renderAnnotation(a, rot, s, pv);
    }
    if (state.fillMode) renderExistingFields(pageNum, rot, s);
    const sel = state.selectedId ? PDFE.getAnnotation(state.selectedId) : null;
    if (sel && sel.page === pageNum && !sel.imported && state.tool === 'select' && !state.fillMode) {
      renderHandles(sel, rot, s);
    }
  }

  function renderAnnotation(a, rot, s, pv) {
    if (a.type === 'highlight') {
      for (const r of (a.rects || [])) {
        const d = el('div', {
          class: 'annot annot-highlight' + (state.selectedId === a.id ? ' annot-selected' : ''),
          dataset: { id: a.id },
          style: { left: r.x * s + 'px', top: r.y * s + 'px', width: r.w * s + 'px', height: r.h * s + 'px', background: hexToRgba(a.color || '#ffe066', a.opacity !== undefined ? a.opacity : 0.45) },
        });
        rot.appendChild(d);
      }
    } else if (a.type === 'underline' || a.type === 'strikethrough') {
      for (const r of (a.rects || [])) {
        const d = el('div', {
          class: 'annot annot-' + (a.type === 'underline' ? 'underline' : 'strike') + (state.selectedId === a.id ? ' annot-selected' : ''),
          dataset: { id: a.id },
          style: { left: r.x * s + 'px', top: r.y * s + 'px', width: r.w * s + 'px', height: r.h * s + 'px' },
        });
        const line = el('div', { style: { position: 'absolute', left: '0', right: '0', height: Math.max(1, (a.width || 1.5) * s) + 'px', background: a.color || '#e11d48', top: a.type === 'underline' ? 'auto' : '50%', bottom: a.type === 'underline' ? '0' : 'auto', transform: a.type === 'strikethrough' ? 'translateY(-50%)' : 'none' } });
        d.appendChild(line);
        rot.appendChild(d);
      }
    } else if (a.type === 'draw') {
      const pts = a.points || [];
      if (pts.length < 2) return;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'annot-draw-svg');
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M ' + pts.map(p => (p[0] * s).toFixed(1) + ' ' + (p[1] * s).toFixed(1)).join(' L '));
      path.setAttribute('stroke', a.color || '#e11d48');
      path.setAttribute('stroke-width', Math.max(1, (a.width || 2) * s));
      path.setAttribute('opacity', a.opacity !== undefined ? a.opacity : 1);
      path.setAttribute('data-id', a.id);
      if (state.selectedId === a.id) path.classList.add('selected');
      svg.appendChild(path);
      rot.appendChild(svg);
    } else if (a.type === 'text' || a.type === 'textEdit') {
      const d = el('div', {
        class: 'annot ' + (a.type === 'text' ? 'annot-text' : 'annot-textedit') + (state.selectedId === a.id ? ' annot-selected' : ''),
        dataset: { id: a.id },
        style: Object.assign({ left: a.x * s + 'px', top: a.y * s + 'px', width: a.w * s + 'px', height: a.h * s + 'px' }, textStyle(a, s)),
      });
      d.textContent = a.text || '';
      if (editingId === a.id) { d.contentEditable = 'true'; d.spellcheck = false; }
      rot.appendChild(d);
    } else if (a.type === 'callout') {
      renderCallout(a, rot, s);
    } else if (a.type === 'shape') {
      renderShape(a, rot, s);
    } else if (a.type === 'image' || a.type === 'signature') {
      const img = el('img', {
        class: 'annot annot-image' + (state.selectedId === a.id ? ' annot-selected' : ''),
        dataset: { id: a.id },
        src: a.src, draggable: 'false',
        style: {
          left: a.x * s + 'px', top: a.y * s + 'px', width: a.w * s + 'px', height: a.h * s + 'px',
          transform: `rotate(${a.rotation || 0}deg)`, opacity: a.opacity !== undefined ? a.opacity : 1,
          clipPath: cropClip(a.crop),
        },
      });
      rot.appendChild(img);
    } else if (a.type === 'note') {
      const d = el('div', {
        class: 'annot annot-note' + (state.selectedId === a.id ? ' annot-selected' : ''),
        dataset: { id: a.id },
        title: (a.author ? a.author + ': ' : '') + (a.text || 'Empty note'),
        style: { left: a.x * s + 'px', top: a.y * s + 'px', width: Math.max(20, a.w * s) + 'px', height: Math.max(20, a.h * s) + 'px', background: a.color || '#fbbf24' },
      });
      const ic = svgIcon('note');
      ic.style.color = '#78350f';
      d.appendChild(ic);
      if (a.text) d.appendChild(el('span', { class: 'note-dot' }));
      rot.appendChild(d);
    } else if (a.type === 'link') {
      const d = el('div', {
        class: 'annot annot-link' + (state.selectedId === a.id ? ' annot-selected' : ''),
        dataset: { id: a.id },
        style: { left: a.x * s + 'px', top: a.y * s + 'px', width: a.w * s + 'px', height: a.h * s + 'px' },
      });
      d.appendChild(el('span', { class: 'link-tag', text: a.url || 'link' }));
      rot.appendChild(d);
    } else if (a.type === 'formField') {
      const d = el('div', {
        class: 'annot annot-form-edit' + (state.selectedId === a.id ? ' annot-selected' : ''),
        dataset: { id: a.id },
        style: { left: a.x * s + 'px', top: a.y * s + 'px', width: a.w * s + 'px', height: a.h * s + 'px', border: '1.5px dashed #2563eb', background: 'rgba(219,234,254,.45)', borderRadius: '3px', display: 'flex', alignItems: 'center', padding: '0 4px', fontSize: Math.max(9, (a.fontSize || 11) * s) + 'px', color: '#1e3a8a', overflow: 'visible' },
      });
      d.appendChild(el('span', { class: 'form-tag', text: (a.name || 'field') + ' · ' + a.fieldType }));
      const preview = a.fieldType === 'checkbox' ? (a.value ? '☑' : '☐') : a.fieldType === 'radio' ? '◉ ' + (a.options || []).join('  ○ ') : a.fieldType === 'dropdown' ? (a.value || (a.options && a.options[0]) || 'Select…') + ' ▾' : (a.value || (a.fieldType === 'calc' ? '= ' + (a.calculation || 'calc') : a.fieldType === 'date' ? 'MM/DD/YYYY' : a.name || 'Text field'));
      d.appendChild(el('span', { text: preview, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }));
      rot.appendChild(d);
    } else if (a.type === 'sigField') {
      const d = el('div', {
        class: 'annot annot-sigfield' + (state.selectedId === a.id ? ' annot-selected' : '') + (a.filled ? ' filled' : ''),
        dataset: { id: a.id },
        style: { left: a.x * s + 'px', top: a.y * s + 'px', width: a.w * s + 'px', height: a.h * s + 'px', fontSize: Math.max(9, 11 * s) + 'px' },
      });
      d.appendChild(el('span', { class: 'sigfield-tag', text: (a.label || a.fieldType) + (a.signerName ? ' · ' + a.signerName : '') }));
      if (a.filled && a.src) {
        d.appendChild(el('img', { src: a.src, style: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } }));
      } else if (a.filled && a.text) {
        d.appendChild(el('span', { text: a.text, style: { color: '#0f172a', fontWeight: '500' } }));
      } else {
        d.appendChild(el('span', { text: a.fieldType === 'signature' ? 'Click to sign' : a.fieldType === 'initials' ? 'Initials' : a.fieldType === 'date' ? 'Date' : (a.label || 'Text') }));
      }
      rot.appendChild(d);
    }
  }

  function textStyle(a, s) {
    const fs = (a.fontSize || 14) * s;
    const padX = (a.padX !== undefined ? a.padX : 4) * s;
    const padY = (a.padY !== undefined ? a.padY : 3) * s;
    return {
      fontSize: fs + 'px',
      fontFamily: PDFE.fonts.css(a.fontFamily || 'sans', a.bold),
      fontWeight: a.bold ? '700' : '400',
      fontStyle: a.italic ? 'italic' : 'normal',
      color: a.color || '#111827',
      textAlign: a.align || 'left',
      background: a.bg && a.bg !== 'transparent' ? a.bg : 'transparent',
      border: a.border && a.border !== 'transparent' ? `${Math.max(1, (a.borderWidth || 1) * s)}px solid ${a.border}` : 'none',
      padding: `${padY}px ${padX}px`,
      lineHeight: '1.25',
    };
  }

  function cropClip(crop) {
    if (!crop) return 'none';
    if (crop.x === 0 && crop.y === 0 && crop.w === 1 && crop.h === 1) return 'none';
    return `inset(${(crop.y * 100).toFixed(2)}% ${((1 - crop.x - crop.w) * 100).toFixed(2)}% ${((1 - crop.y - crop.h) * 100).toFixed(2)}% ${(crop.x * 100).toFixed(2)}%)`;
  }

  function renderCallout(a, rot, s) {
    const px = a.pointer ? a.pointer.x : a.x + a.w;
    const py = a.pointer ? a.pointer.y : a.y + a.h;
    const cx = clamp(px, a.x, a.x + a.w);
    const cy = clamp(py, a.y, a.y + a.h);
    const minX = Math.min(a.x, px) - 4, minY = Math.min(a.y, py) - 4;
    const maxX = Math.max(a.x + a.w, px) + 4, maxY = Math.max(a.y + a.h, py) + 4;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'callout-pointer');
    svg.style.left = (minX * s) + 'px';
    svg.style.top = (minY * s) + 'px';
    svg.style.width = ((maxX - minX) * s) + 'px';
    svg.style.height = ((maxY - minY) * s) + 'px';
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', (cx - minX) * s); line.setAttribute('y1', (cy - minY) * s);
    line.setAttribute('x2', (px - minX) * s); line.setAttribute('y2', (py - minY) * s);
    line.setAttribute('stroke', a.border || '#2563eb'); line.setAttribute('stroke-width', Math.max(1, 1.2 * s));
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', (px - minX) * s); dot.setAttribute('cy', (py - minY) * s); dot.setAttribute('r', Math.max(2, 2.4 * s));
    dot.setAttribute('fill', a.border || '#2563eb');
    svg.appendChild(line); svg.appendChild(dot);
    rot.appendChild(svg);

    const box = el('div', {
      class: 'annot annot-callout' + (state.selectedId === a.id ? ' annot-selected' : ''),
      dataset: { id: a.id },
      style: { left: a.x * s + 'px', top: a.y * s + 'px', width: a.w * s + 'px', height: a.h * s + 'px' },
    });
    const inner = el('div', {
      class: 'callout-box',
      style: Object.assign({ inset: '0', background: a.bg || '#ffffff', border: `${Math.max(1, 1.2 * s)}px solid ${a.border || '#2563eb'}`, borderRadius: (6 * s) + 'px' }, textStyle(Object.assign({}, a, { padX: 8, padY: 5, bg: 'transparent', border: 'transparent' }), s)),
    });
    inner.textContent = a.text || '';
    if (editingId === a.id) { inner.contentEditable = 'true'; inner.spellcheck = false; }
    box.appendChild(inner);
    rot.appendChild(box);
  }

  function renderShape(a, rot, s) {
    const sw = Math.max(1, (a.strokeWidth || 2) * s);
    let bx, by, bw, bh;
    if (a.shape === 'line' || a.shape === 'arrow') {
      const x1 = a.x, y1 = a.y, x2 = a.x + a.w, y2 = a.y + a.h;
      bx = Math.min(x1, x2); by = Math.min(y1, y2);
      bw = Math.max(1, Math.abs(x2 - x1)); bh = Math.max(1, Math.abs(y2 - y1));
    } else { bx = a.x; by = a.y; bw = a.w; bh = a.h; }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'annot annot-shape' + (state.selectedId === a.id ? ' annot-selected' : ''));
    svg.dataset.id = a.id;
    svg.style.left = bx * s + 'px'; svg.style.top = by * s + 'px';
    svg.style.width = bw * s + 'px'; svg.style.height = bh * s + 'px';
    svg.style.overflow = 'visible';
    svg.style.pointerEvents = 'auto';
    const fill = a.fill && a.fill !== 'transparent' ? a.fill : 'none';
    const stroke = a.stroke || '#2563eb';
    if (a.shape === 'rect') {
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('x', sw / 2); r.setAttribute('y', sw / 2);
      r.setAttribute('width', Math.max(1, bw * s - sw)); r.setAttribute('height', Math.max(1, bh * s - sw));
      r.setAttribute('fill', fill); r.setAttribute('stroke', stroke); r.setAttribute('stroke-width', sw);
      svg.appendChild(r);
    } else if (a.shape === 'ellipse') {
      const e = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
      e.setAttribute('cx', bw * s / 2); e.setAttribute('cy', bh * s / 2);
      e.setAttribute('rx', Math.max(1, bw * s / 2 - sw / 2)); e.setAttribute('ry', Math.max(1, bh * s / 2 - sw / 2));
      e.setAttribute('fill', fill); e.setAttribute('stroke', stroke); e.setAttribute('stroke-width', sw);
      svg.appendChild(e);
    } else {
      const x1 = (a.x - bx) * s, y1 = (a.y - by) * s, x2 = (a.x + a.w - bx) * s, y2 = (a.y + a.h - by) * s;
      const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      l.setAttribute('x1', x1); l.setAttribute('y1', y1); l.setAttribute('x2', x2); l.setAttribute('y2', y2);
      l.setAttribute('stroke', stroke); l.setAttribute('stroke-width', sw); l.setAttribute('stroke-linecap', 'round');
      svg.appendChild(l);
      if (a.shape === 'arrow') {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const hl = Math.max(9 * s, sw * 3.5);
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        const p1 = [x2, y2];
        const p2 = [x2 - hl * Math.cos(ang - 0.42), y2 - hl * Math.sin(ang - 0.42)];
        const p3 = [x2 - hl * Math.cos(ang + 0.42), y2 - hl * Math.sin(ang + 0.42)];
        p.setAttribute('points', [p1, p2, p3].map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' '));
        p.setAttribute('fill', stroke);
        svg.appendChild(p);
      }
    }
    rot.appendChild(svg);
  }

  function renderHandles(a, rot, s) {
    const b = getBBox(a);
    if (!b) return;
    const box = el('div', { class: 'annot-handles', style: { left: b.x * s + 'px', top: b.y * s + 'px', width: b.w * s + 'px', height: b.h * s + 'px' } });
    const dirs = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    for (const d of dirs) {
      box.appendChild(el('div', { class: 'handle ' + d, dataset: { id: a.id, dir: d } }));
    }
    if (a.type === 'image' || a.type === 'signature') {
      box.appendChild(el('div', { class: 'handle rot', dataset: { id: a.id, dir: 'rot' }, title: 'Rotate' }));
    }
    rot.appendChild(box);
  }

  function getBBox(a) {
    if (a.type === 'highlight' || a.type === 'underline' || a.type === 'strikethrough') return unionRects(a.rects || []);
    if (a.type === 'draw') {
      const pts = a.points || [];
      if (!pts.length) return null;
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const x1 = Math.min(...xs), y1 = Math.min(...ys), x2 = Math.max(...xs), y2 = Math.max(...ys);
      return { x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) };
    }
    if (a.type === 'shape' && (a.shape === 'line' || a.shape === 'arrow')) {
      const x1 = Math.min(a.x, a.x + a.w), y1 = Math.min(a.y, a.y + a.h);
      return { x: x1, y: y1, w: Math.max(1, Math.abs(a.w)), h: Math.max(1, Math.abs(a.h)) };
    }
    return { x: a.x, y: a.y, w: a.w, h: a.h };
  }

  /* ---------- Form fill rendering ---------- */
  function renderFormFill(a, rot, s) {
    const wrap = el('div', {
      class: 'annot annot-form', dataset: { id: a.id },
      style: { left: a.x * s + 'px', top: a.y * s + 'px', width: a.w * s + 'px', height: a.h * s + 'px', fontSize: Math.max(9, (a.fontSize || 11) * s) + 'px' },
    });
    wrap.appendChild(el('span', { class: 'form-tag', text: a.name || 'field' }));
    if (a.fieldType === 'checkbox') {
      const inp = el('input', { type: 'checkbox' });
      inp.checked = !!a.value;
      inp.addEventListener('change', () => { a.value = inp.checked; PDFE.markDirty(); recalcAll(); });
      wrap.appendChild(inp);
    } else if (a.fieldType === 'dropdown') {
      const sel = el('select');
      (a.options || []).forEach(o => sel.appendChild(el('option', { value: o, text: o })));
      if (a.value) sel.value = a.value;
      sel.addEventListener('change', () => { a.value = sel.value; PDFE.markDirty(); recalcAll(); });
      wrap.appendChild(sel);
    } else if (a.fieldType === 'radio') {
      const row = el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', width: '100%', overflow: 'hidden' } });
      (a.options || []).forEach((o, i) => {
        const lab = el('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap', fontSize: 'inherit' } });
        const inp = el('input', { type: 'radio', name: 'ff_' + a.id, value: o });
        inp.checked = a.value === o;
        inp.addEventListener('change', () => { if (inp.checked) { a.value = o; PDFE.markDirty(); recalcAll(); } });
        lab.appendChild(inp); lab.appendChild(document.createTextNode(o));
        row.appendChild(lab);
      });
      wrap.appendChild(row);
    } else {
      const inp = el('input', { type: 'text', value: a.value == null ? '' : a.value, placeholder: a.fieldType === 'date' ? 'MM/DD/YYYY' : a.fieldType === 'calc' ? 'Calculated' : '' });
      if (a.fieldType === 'calc') inp.readOnly = true;
      inp.addEventListener('input', () => { a.value = inp.value; PDFE.markDirty(); recalcAll(); });
      wrap.appendChild(inp);
    }
    rot.appendChild(wrap);
  }

  function renderExistingFields(pageNum, rot, s) {
    for (const f of state.pdfFields) {
      if (f.page !== pageNum) continue;
      if (f.type === 'Btn' && !f.checkBox && !f.radioButton) continue;
      const cur = state.formValues[f.name] !== undefined ? state.formValues[f.name] : f.value;
      const wrap = el('div', {
        class: 'annot annot-form existing-field', dataset: { field: f.name },
        style: { left: f.x * s + 'px', top: f.y * s + 'px', width: f.w * s + 'px', height: f.h * s + 'px', fontSize: Math.max(9, 11 * s) + 'px' },
      });
      wrap.appendChild(el('span', { class: 'form-tag', text: f.name }));
      if (f.type === 'Tx') {
        const inp = el('input', { type: 'text', value: cur == null ? '' : String(cur) });
        if (f.readOnly) inp.disabled = true;
        inp.addEventListener('input', () => { state.formValues[f.name] = inp.value; PDFE.markDirty(); recalcAll(); });
        wrap.appendChild(inp);
      } else if (f.type === 'Ch') {
        const sel = el('select');
        (f.options || []).forEach(o => sel.appendChild(el('option', { value: o, text: o })));
        if (cur) sel.value = String(cur);
        sel.addEventListener('change', () => { state.formValues[f.name] = sel.value; PDFE.markDirty(); recalcAll(); });
        wrap.appendChild(sel);
      } else if (f.checkBox) {
        const inp = el('input', { type: 'checkbox' });
        inp.checked = !!(cur && cur !== 'Off' && cur !== 'false');
        inp.addEventListener('change', () => { state.formValues[f.name] = inp.checked ? (f.exportValue || 'Yes') : 'Off'; PDFE.markDirty(); recalcAll(); });
        wrap.appendChild(inp);
      } else if (f.radioButton) {
        const inp = el('input', { type: 'radio', name: 'pf_' + f.name, value: f.exportValue || 'Yes' });
        inp.checked = cur === (f.exportValue || 'Yes');
        inp.addEventListener('change', () => { if (inp.checked) { state.formValues[f.name] = f.exportValue || 'Yes'; PDFE.markDirty(); recalcAll(); } });
        wrap.appendChild(inp);
      }
      rot.appendChild(wrap);
    }
  }

  function collectFormValues() {
    const values = Object.assign({}, state.formValues);
    for (const a of state.annotations) if (a.type === 'formField' && a.name) values[a.name] = a.value;
    return values;
  }

  function recalcAll() {
    const values = collectFormValues();
    let changed = false;
    for (const a of state.annotations) {
      if (a.type === 'formField' && a.fieldType === 'calc' && a.calculation) {
        const out = PDFE.evalCalc(a.calculation, values);
        if (String(a.value == null ? '' : a.value) !== String(out)) { a.value = out; changed = true; }
        values[a.name] = out;
      }
    }
    if (changed) {
      for (const a of state.annotations) {
        if (a.type === 'formField' && a.fieldType === 'calc') {
          const inp = document.querySelector(`.annot-form[data-id="${a.id}"] input`);
          if (inp) inp.value = a.value == null ? '' : a.value;
        }
      }
      PDFE.ui.updatePanels();
    }
  }

  function setFillMode(flag) {
    state.fillMode = !!flag;
    if (state.fillMode) PDFE.setTool('select');
    for (let i = 1; i <= state.pageSizes.length; i++) {
      const pv = PDFE.viewer.getPageView(i);
      if (pv && pv.rendered) renderPage(i);
    }
    PDFE.ui.updatePanels();
    PDFE.ui.updateProps();
    PDFE.toast(state.fillMode ? 'Fill mode on — click any field to type or select' : 'Fill mode off');
  }

  /* ---------- Selection & drag ---------- */
  function refreshSelection() {
    for (let i = 1; i <= state.pageSizes.length; i++) {
      const pv = PDFE.viewer.getPageView(i);
      if (pv && pv.rendered) renderPage(i);
    }
  }

  function applyMove(a, orig, dx, dy) {
    if (a.type === 'highlight' || a.type === 'underline' || a.type === 'strikethrough') {
      a.rects = (orig.rects || []).map(r => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }));
    } else if (a.type === 'draw') {
      a.points = (orig.points || []).map(p => [p[0] + dx, p[1] + dy]);
    } else {
      a.x = orig.x + dx; a.y = orig.y + dy;
      if (a.type === 'callout' && orig.pointer) a.pointer = { x: orig.pointer.x + dx, y: orig.pointer.y + dy };
    }
  }

  function applyResize(a, orig, ob, nb) {
    const sx = ob.w > 0 ? nb.w / ob.w : 1;
    const sy = ob.h > 0 ? nb.h / ob.h : 1;
    if (a.type === 'highlight' || a.type === 'underline' || a.type === 'strikethrough') {
      a.rects = (orig.rects || []).map(r => ({ x: nb.x + (r.x - ob.x) * sx, y: nb.y + (r.y - ob.y) * sy, w: Math.max(1, r.w * sx), h: Math.max(1, r.h * sy) }));
    } else if (a.type === 'draw') {
      a.points = (orig.points || []).map(p => [nb.x + (p[0] - ob.x) * sx, nb.y + (p[1] - ob.y) * sy]);
    } else if (a.type === 'shape' && (a.shape === 'line' || a.shape === 'arrow')) {
      const x1 = nb.x + (orig.x - ob.x) * sx, y1 = nb.y + (orig.y - ob.y) * sy;
      const x2 = nb.x + (orig.x + orig.w - ob.x) * sx, y2 = nb.y + (orig.y + orig.h - ob.y) * sy;
      a.x = x1; a.y = y1; a.w = x2 - x1; a.h = y2 - y1;
    } else {
      a.x = nb.x; a.y = nb.y; a.w = nb.w; a.h = nb.h;
    }
  }

  function autoHeight(a) {
    if (!['text', 'textEdit', 'callout'].includes(a.type)) return;
    const padX = (a.padX !== undefined ? a.padX : (a.type === 'callout' ? 8 : 4));
    const padY = (a.padY !== undefined ? a.padY : (a.type === 'callout' ? 5 : 3));
    const lines = PDFE.fonts.wrap(a.text || '', Math.max(8, a.w - padX * 2), a.fontFamily || 'sans', a.fontSize || 14, !!a.bold);
    const need = lines.length * (a.fontSize || 14) * 1.25 + padY * 2 + 2;
    if (need > a.h) a.h = Math.ceil(need);
  }

  function startDrag(e, a, pageNum, opts) {
    opts = opts || {};
    const start = PDFE.viewer.screenToPage(pageNum, e.clientX, e.clientY);
    const orig = deepClone(a);
    let moved = false, snapTaken = false;
    e.preventDefault();
    const onMove = (ev) => {
      const cur = PDFE.viewer.screenToPage(pageNum, ev.clientX, ev.clientY);
      const dx = cur.x - start.x, dy = cur.y - start.y;
      if (!moved && Math.hypot(dx, dy) * PDFE.viewer.getCurrentScale() < 3) return;
      if (!moved) {
        moved = true;
        if (!snapTaken) { PDFE.history.snapshot('move ' + a.type); snapTaken = true; }
      }
      applyMove(a, orig, dx, dy);
      a.updatedAt = Date.now();
      PDFE.viewer.renderAnnotations(pageNum);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        PDFE.markDirty();
        PDFE.scheduleReviewSync();
        PDFE.ui.updateProps();
        PDFE.ui.updatePanels();
      } else if (opts.clickOpensNote) {
        openNotePopover(a);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function startResize(e, handle, pageNum) {
    const id = handle.dataset.id, dir = handle.dataset.dir;
    const a = PDFE.getAnnotation(id);
    if (!a) return;
    const orig = deepClone(a);
    const ob = getBBox(a);
    if (!ob) return;
    const start = PDFE.viewer.screenToPage(pageNum, e.clientX, e.clientY);
    let snapTaken = false;
    const isRotate = dir === 'rot';
    const cx = ob.x + ob.w / 2, cy = ob.y + ob.h / 2;
    const startAngle = Math.atan2(start.y - cy, start.x - cx);
    const origRot = a.rotation || 0;
    e.preventDefault();
    e.stopPropagation();
    const onMove = (ev) => {
      const cur = PDFE.viewer.screenToPage(pageNum, ev.clientX, ev.clientY);
      if (!snapTaken) { PDFE.history.snapshot(isRotate ? 'rotate' : 'resize'); snapTaken = true; }
      if (isRotate) {
        const ang = Math.atan2(cur.y - cy, cur.x - cx);
        let deg = origRot + (ang - startAngle) * 180 / Math.PI;
        if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
        a.rotation = Math.round(deg * 10) / 10;
      } else {
        const dx = cur.x - start.x, dy = cur.y - start.y;
        let x1 = ob.x, y1 = ob.y, x2 = ob.x + ob.w, y2 = ob.y + ob.h;
        if (dir.includes('w')) x1 += dx;
        if (dir.includes('e')) x2 += dx;
        if (dir.includes('n')) y1 += dy;
        if (dir.includes('s')) y2 += dy;
        const min = a.type === 'note' ? 16 : 8;
        if (x2 - x1 < min) { if (dir.includes('w')) x1 = x2 - min; else x2 = x1 + min; }
        if (y2 - y1 < min) { if (dir.includes('n')) y1 = y2 - min; else y2 = y1 + min; }
        applyResize(a, orig, ob, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
      }
      a.updatedAt = Date.now();
      PDFE.viewer.renderAnnotations(pageNum);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (snapTaken) {
        autoHeight(a);
        PDFE.markDirty();
        PDFE.scheduleReviewSync();
        PDFE.viewer.renderAnnotations(pageNum);
        PDFE.ui.updateProps();
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  /* ---------- Creation ---------- */
  function startCreate(e, pageNum, tool) {
    const start = PDFE.viewer.screenToPage(pageNum, e.clientX, e.clientY);
    const pv = PDFE.viewer.getPageView(pageNum);
    const s = PDFE.viewer.getCurrentScale();
    e.preventDefault();

    if (tool === 'note') {
      const a = { type: 'note', page: pageNum, x: start.x - 13, y: start.y - 13, w: 26, h: 26, text: '', color: defaults.note.color };
      PDFE.history.snapshot('add note');
      PDFE.addAnnotation(a);
      PDFE.setTool('select');
      PDFE.selectAnnotation(a.id);
      openNotePopover(a);
      return;
    }
    if (tool === 'text') {
      const onUp = (ev) => {
        window.removeEventListener('pointerup', onUp);
        const end = PDFE.viewer.screenToPage(pageNum, ev.clientX, ev.clientY);
        const dragW = Math.abs(end.x - start.x), dragH = Math.abs(end.y - start.y);
        const ps = PDFE.getPageSize(pageNum);
        const w = dragW > 30 ? dragW : 190;
        const h = dragH > 14 ? dragH : 26;
        const x = clamp(Math.min(start.x, end.x), 4, Math.max(4, ps.w - w - 4));
        const y = clamp(Math.min(start.y, end.y), 4, Math.max(4, ps.h - h - 4));
        const a = Object.assign({ type: 'text', page: pageNum, x, y, w, h, text: 'Text', padX: 4, padY: 3 }, deepClone(defaults.text));
        PDFE.history.snapshot('add text');
        PDFE.addAnnotation(a);
        PDFE.setTool('select');
        PDFE.selectAnnotation(a.id);
        setTimeout(() => beginInlineEdit(a.id), 30);
      };
      window.addEventListener('pointerup', onUp);
      return;
    }
    if (tool === 'callout') {
      const ps = PDFE.getPageSize(pageNum);
      const cw = 180, ch = 46;
      let cx = start.x + 14;
      if (cx + cw > ps.w - 8) cx = start.x - 14 - cw;
      cx = clamp(cx, 6, Math.max(6, ps.w - cw - 6));
      const cy = clamp(start.y - ch - 8, 6, Math.max(6, ps.h - ch - 6));
      const a = Object.assign({ type: 'callout', page: pageNum, x: cx, y: cy, w: cw, h: ch, text: 'Callout text', pointer: { x: start.x, y: start.y }, padX: 8, padY: 5 }, deepClone(defaults.callout));
      PDFE.history.snapshot('add callout');
      PDFE.addAnnotation(a);
      PDFE.setTool('select');
      PDFE.selectAnnotation(a.id);
      setTimeout(() => beginInlineEdit(a.id), 30);
      return;
    }
    if (tool === 'draw') {
      const pts = [[start.x, start.y]];
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'annot-draw-svg');
      svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('stroke', defaults.draw.color);
      path.setAttribute('stroke-width', Math.max(1, defaults.draw.width * s));
      path.setAttribute('opacity', defaults.draw.opacity);
      svg.appendChild(path);
      if (pv && pv.annotRot) pv.annotRot.appendChild(svg);
      const onMove = (ev) => {
        const cur = PDFE.viewer.screenToPage(pageNum, ev.clientX, ev.clientY);
        const last = pts[pts.length - 1];
        if (Math.hypot(cur.x - last[0], cur.y - last[1]) * s < 1.5) return;
        pts.push([cur.x, cur.y]);
        path.setAttribute('d', 'M ' + pts.map(p => (p[0] * s).toFixed(1) + ' ' + (p[1] * s).toFixed(1)).join(' L '));
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        svg.remove();
        if (pts.length < 2) return;
        const a = { type: 'draw', page: pageNum, points: pts, color: defaults.draw.color, width: defaults.draw.width, opacity: defaults.draw.opacity };
        PDFE.history.snapshot('draw');
        PDFE.addAnnotation(a);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }
    if (tool === 'image') {
      pickImageFile().then(async (file) => {
        if (!file) return;
        const data = await normalizeImageFile(file, 1600);
        const w = Math.min(260, data.width * 0.75), h = w * data.height / data.width;
        const a = { type: 'image', page: pageNum, x: start.x - w / 2, y: start.y - h / 2, w, h, rotation: 0, src: data.dataURL, crop: { x: 0, y: 0, w: 1, h: 1 }, opacity: 1 };
        PDFE.history.snapshot('insert image');
        PDFE.addAnnotation(a);
        PDFE.setTool('select');
        PDFE.selectAnnotation(a.id);
      });
      return;
    }
    if (tool === 'signature') {
      PDFE.sign.pickSignature().then((sig) => {
        if (!sig) return;
        const w = 170, h = w * (sig.height / sig.width);
        const a = { type: 'signature', page: pageNum, x: start.x - w / 2, y: start.y - h / 2, w, h, rotation: 0, src: sig.dataURL, crop: { x: 0, y: 0, w: 1, h: 1 }, opacity: 1, signer: sig.signer || state.author };
        PDFE.history.snapshot('add signature');
        PDFE.addAnnotation(a);
        PDFE.setTool('select');
        PDFE.selectAnnotation(a.id);
      });
      return;
    }
    if (tool === 'sigfield') {
      const ft = defaults.sigField.fieldType || 'signature';
      const dims = ft === 'signature' ? [180, 50] : ft === 'initials' ? [80, 36] : ft === 'date' ? [110, 26] : [160, 26];
      const signer = state.sign && state.sign.signers ? state.sign.signers.find(s => s.id === state.sign.activeSignerId) || state.sign.signers[0] : null;
      const a = { type: 'sigField', page: pageNum, x: start.x - dims[0] / 2, y: start.y - dims[1] / 2, w: dims[0], h: dims[1], fieldType: ft, signerId: signer ? signer.id : null, signerName: signer ? signer.name : '', label: ft === 'signature' ? 'Signature' : ft === 'initials' ? 'Initials' : ft === 'date' ? 'Date' : 'Text field' };
      PDFE.history.snapshot('add signature field');
      PDFE.addAnnotation(a);
      if (state.sign && state.sign.placing) {
        PDFE.ui.updateProps();
      } else {
        PDFE.setTool('select');
        PDFE.selectAnnotation(a.id);
      }
      return;
    }
    if (tool.startsWith('form-')) {
      const ft = tool.slice(5);
      const dims = { text: [160, 24], checkbox: [18, 18], dropdown: [150, 24], radio: [190, 24], date: [120, 24], calc: [120, 24] }[ft] || [150, 24];
      formFieldCounter++;
      const a = Object.assign({
        type: 'formField', page: pageNum, x: start.x - dims[0] / 2, y: start.y - dims[1] / 2, w: dims[0], h: dims[1],
        fieldType: ft, name: ft + '_' + formFieldCounter, value: ft === 'checkbox' ? false : '', defaultValue: '', calculation: '', tooltip: '',
      }, deepClone(defaults.formField), { fieldType: ft });
      if (ft === 'radio' || ft === 'dropdown') a.options = deepClone(defaults.formField.options);
      PDFE.history.snapshot('add form field');
      PDFE.addAnnotation(a);
      PDFE.setTool('select');
      PDFE.selectAnnotation(a.id);
      return;
    }

    // drag-rect tools: highlight, underline, strikethrough, shape, link
    const preview = el('div', { style: { position: 'absolute', border: '1.5px dashed #2563eb', background: 'rgba(37,99,235,.12)', pointerEvents: 'none', zIndex: '5' } });
    if (pv && pv.annotRot) pv.annotRot.appendChild(preview);
    let end = start;
    const onMove = (ev) => {
      end = PDFE.viewer.screenToPage(pageNum, ev.clientX, ev.clientY);
      const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
      const w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
      preview.style.left = x * s + 'px'; preview.style.top = y * s + 'px';
      preview.style.width = w * s + 'px'; preview.style.height = h * s + 'px';
    };
    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      preview.remove();
      end = PDFE.viewer.screenToPage(pageNum, ev.clientX, ev.clientY);
      const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
      const w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
      const dragged = w * s > 4 && h * s > 4;

      if (tool === 'highlight' || tool === 'underline' || tool === 'strikethrough') {
        let rects = [];
        const dragRect = { x, y, w: Math.max(w, 2), h: Math.max(h, 2) };
        if (dragged) {
          const textRects = PDFE.viewer.getTextRects(pageNum);
          const hits = [];
          for (const tr of textRects) {
            const inter = intersectRect(dragRect, tr);
            if (inter && inter.w > 1 && inter.h > 1) hits.push(inter);
          }
          if (hits.length) {
            hits.sort((a, b) => (a.y - b.y) || (a.x - b.x));
            const lines = [];
            for (const r of hits) {
              const line = lines.find(l => Math.abs(l.y - r.y) < Math.max(2, r.h * 0.4));
              if (line) {
                const x1 = Math.min(line.x, r.x), x2 = Math.max(line.x + line.w, r.x + r.w);
                line.x = x1; line.w = x2 - x1;
                line.y = Math.min(line.y, r.y);
                line.h = Math.max(line.h, r.y + r.h - line.y);
              } else lines.push({ x: r.x, y: r.y, w: r.w, h: r.h });
            }
            rects = lines;
          } else rects = [dragRect];
        } else {
          const textRects = PDFE.viewer.getTextRects(pageNum);
          const hit = textRects.find(tr => start.x >= tr.x && start.x <= tr.x + tr.w && start.y >= tr.y && start.y <= tr.y + tr.h);
          if (hit) rects = [{ x: hit.x, y: hit.y, w: hit.w, h: hit.h }];
          else { PDFE.toast('Drag across text to mark it up', 'warn'); return; }
        }
        const a = { type: tool, page: pageNum, rects };
        if (tool === 'highlight') { a.color = defaults.highlight.color; a.opacity = defaults.highlight.opacity; }
        else { a.color = defaults[tool].color; a.width = defaults[tool].width; }
        PDFE.history.snapshot('add ' + tool);
        PDFE.addAnnotation(a);
        return;
      }
      if (tool === 'shape') {
        let sx = x, sy = y, sw = w, sh = h;
        if (!dragged) { sw = 120; sh = 80; sx = start.x; sy = start.y; }
        if (defaults.shape.shape === 'line' || defaults.shape.shape === 'arrow') {
          sx = start.x; sy = start.y; sw = end.x - start.x; sh = end.y - start.y;
          if (Math.abs(sw) < 4 && Math.abs(sh) < 4) { sw = 120; sh = 0; }
        }
        const a = Object.assign({ type: 'shape', page: pageNum, x: sx, y: sy, w: sw, h: sh }, deepClone(defaults.shape));
        PDFE.history.snapshot('add shape');
        PDFE.addAnnotation(a);
        PDFE.setTool('select');
        PDFE.selectAnnotation(a.id);
        return;
      }
      if (tool === 'link') {
        const rect = dragged ? { x, y, w, h } : { x: start.x, y: start.y, w: 140, h: 20 };
        openLinkPopover(rect, pageNum);
        return;
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  /* ---------- Inline text editing ---------- */
  function beginInlineEdit(id) {
    const a = PDFE.getAnnotation(id);
    if (!a) return;
    const pv = PDFE.viewer.getPageView(a.page);
    if (!pv || !pv.annotRot) return;
    const sel = pv.annotRot.querySelector(`.annot[data-id="${id}"]`);
    if (!sel) return;
    const target = a.type === 'callout' ? sel.querySelector('.callout-box') : sel;
    if (!target) return;
    editingId = id;
    target.contentEditable = 'true';
    target.spellcheck = false;
    target.focus();
    const range = document.createRange();
    range.selectNodeContents(target);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const before = a.text;
    const finish = () => {
      if (editingId !== id) return;
      editingId = null;
      const text = (target.innerText || '').replace(/\n$/, '');
      target.contentEditable = 'false';
      if (text !== before) {
        PDFE.history.snapshot('edit text');
        a.text = text;
        a.updatedAt = Date.now();
        autoHeight(a);
        PDFE.markDirty();
        PDFE.scheduleReviewSync();
      }
      PDFE.viewer.renderAnnotations(a.page);
      PDFE.ui.updateProps();
    };
    target.addEventListener('blur', finish, { once: true });
    target.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { target.blur(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); target.blur(); }
    });
  }

  /* ---------- Popovers ---------- */
  function closePopover() {
    if (activePopover) { activePopover.remove(); activePopover = null; }
  }

  function openNotePopover(a) {
    closePopover();
    const pos = PDFE.viewer.pageToClient(a.page, a.x + a.w, a.y);
    const pop = el('div', { class: 'popover', style: { left: Math.min(window.innerWidth - 270, Math.max(8, pos.x + 10)) + 'px', top: Math.max(56, Math.min(window.innerHeight - 230, pos.y - 10)) + 'px' } });
    pop.appendChild(el('div', { style: { fontWeight: '700', fontSize: '12.5px', marginBottom: '6px' }, text: 'Sticky note' + (a.author ? ' · ' + a.author : '') }));
    const ta = el('textarea', { placeholder: 'Write a note…', style: { width: '100%', minHeight: '86px' } });
    ta.value = a.text || '';
    pop.appendChild(ta);
    const actions = el('div', { class: 'pop-actions' });
    if (!a.imported) {
      actions.appendChild(el('button', { class: 'btn sm danger', text: 'Delete', onclick: () => { closePopover(); PDFE.history.snapshot('delete note'); PDFE.removeAnnotation(a.id); } }));
    }
    actions.appendChild(el('button', { class: 'btn sm', text: 'Cancel', onclick: closePopover }));
    actions.appendChild(el('button', { class: 'btn sm primary', text: 'Save note', onclick: () => {
      const text = ta.value.trim();
      if (text !== (a.text || '')) {
        PDFE.history.snapshot('edit note');
        a.text = text;
        a.updatedAt = Date.now();
        PDFE.markDirty();
        PDFE.scheduleReviewSync();
        PDFE.viewer.renderAnnotations(a.page);
        PDFE.ui.updateProps();
      }
      closePopover();
    } }));
    pop.appendChild(actions);
    $('#popover-root').appendChild(pop);
    activePopover = pop;
    setTimeout(() => ta.focus(), 20);
    ta.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closePopover(); });
  }

  function openLinkPopover(rect, pageNum) {
    closePopover();
    const pos = PDFE.viewer.pageToClient(pageNum, rect.x, rect.y + rect.h);
    const pop = el('div', { class: 'popover', style: { left: Math.min(window.innerWidth - 270, Math.max(8, pos.x)) + 'px', top: Math.max(56, Math.min(window.innerHeight - 150, pos.y + 8)) + 'px' } });
    pop.appendChild(el('div', { style: { fontWeight: '700', fontSize: '12.5px', marginBottom: '6px' }, text: 'Add hyperlink' }));
    const inp = el('input', { type: 'url', placeholder: 'https://example.com', style: { width: '100%' } });
    pop.appendChild(inp);
    const actions = el('div', { class: 'pop-actions' });
    actions.appendChild(el('button', { class: 'btn sm', text: 'Cancel', onclick: closePopover }));
    actions.appendChild(el('button', { class: 'btn sm primary', text: 'Add link', onclick: () => {
      const url = PDFE.normalizeUrl(inp.value);
      if (!url) { PDFE.toast('Enter a URL', 'warn'); return; }
      const a = { type: 'link', page: pageNum, x: rect.x, y: rect.y, w: rect.w, h: rect.h, url };
      PDFE.history.snapshot('add link');
      PDFE.addAnnotation(a);
      closePopover();
      PDFE.setTool('select');
      PDFE.selectAnnotation(a.id);
    } }));
    pop.appendChild(actions);
    $('#popover-root').appendChild(pop);
    activePopover = pop;
    setTimeout(() => inp.focus(), 20);
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') actions.querySelector('.primary').click(); if (e.key === 'Escape') closePopover(); });
  }

  /* ---------- Pointer events ---------- */
  function onPointerDown(e) {
    if (e.button !== 0) return;
    if (e.target.closest('.inline-editor, .inline-editor-toolbar, .popover, .modal, .menu')) return;
    if (e.target.isContentEditable) return;
    const wrap = e.target.closest('.page-wrap');
    if (!wrap) return;
    const pageNum = Number(wrap.dataset.page);
    if (!pageNum) return;

    if (state.tool === 'hand') {
      const scroll = $('#viewer-scroll');
      const sx = e.clientX, sy = e.clientY, sl = scroll.scrollLeft, st = scroll.scrollTop;
      scroll.style.cursor = 'grabbing';
      const onMove = (ev) => { scroll.scrollLeft = sl - (ev.clientX - sx); scroll.scrollTop = st - (ev.clientY - sy); };
      const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); scroll.style.cursor = ''; };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      e.preventDefault();
      return;
    }

    if (state.fillMode && e.target.closest('.annot-form')) return;

    if (state.mode === 'sign') {
      const sf = e.target.closest('.annot-sigfield');
      if (sf) {
        const a = PDFE.getAnnotation(sf.dataset.id);
        if (a) PDFE.sign.handleFieldClick(a);
      } else {
        const pt = PDFE.viewer.screenToPage(pageNum, e.clientX, e.clientY);
        PDFE.sign.handleSignerPageClick(pageNum, pt.x, pt.y);
      }
      return;
    }

    if (state.tool === 'select') {
      const handle = e.target.closest('.handle');
      if (handle) { startResize(e, handle, pageNum); return; }
      const path = e.target.closest('.annot-draw-svg path');
      if (path) {
        const a = PDFE.getAnnotation(path.dataset.id);
        if (a) { PDFE.selectAnnotation(a.id); startDrag(e, a, pageNum); }
        return;
      }
      const annotEl = e.target.closest('.annot');
      if (annotEl) {
        const a = PDFE.getAnnotation(annotEl.dataset.id);
        if (!a) return;
        if (a.imported) { PDFE.selectAnnotation(a.id); return; }
        PDFE.selectAnnotation(a.id);
        if (a.type === 'note') { startDrag(e, a, pageNum, { clickOpensNote: true }); return; }
        startDrag(e, a, pageNum);
        return;
      }
      PDFE.selectAnnotation(null);
      return;
    }

    if (state.tool === 'editText' || state.tool === 'editImage') return;
    startCreate(e, pageNum, state.tool);
  }

  function onDoubleClick(e) {
    if (state.tool !== 'select' || state.fillMode) return;
    const annotEl = e.target.closest('.annot');
    if (!annotEl) return;
    const a = PDFE.getAnnotation(annotEl.dataset.id);
    if (!a) return;
    if (a.type === 'text' || a.type === 'textEdit' || a.type === 'callout') {
      if (!a.imported) beginInlineEdit(a.id);
    } else if (a.type === 'note') {
      openNotePopover(a);
    } else if (a.type === 'link') {
      if (a.url) window.open(PDFE.normalizeUrl(a.url), '_blank', 'noopener');
    }
  }

  /* ---------- Image helpers ---------- */
  function pickImageFile() {
    return new Promise((resolve) => {
      const input = $('#file-image');
      input.value = '';
      const onChange = () => { input.removeEventListener('change', onChange); resolve(input.files && input.files[0]); };
      input.addEventListener('change', onChange);
      input.click();
    });
  }

  async function normalizeImageFile(file, maxSide) {
    const url = URL.createObjectURL(file);
    try {
      const img = await PDFE.loadImage(url);
      const max = maxSide || 1600;
      let w = img.naturalWidth, h = img.naturalHeight;
      if (Math.max(w, h) > max) { const k = max / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const isJpg = /jpe?g/i.test(file.type || file.name || '');
      const dataURL = c.toDataURL(isJpg ? 'image/jpeg' : 'image/png', 0.9);
      return { dataURL, width: w, height: h };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /* ---------- Properties panel ---------- */
  function propSection(title, children) {
    const sec = el('div', { class: 'prop-section' });
    if (title) sec.appendChild(el('label', { text: title }));
    for (const c of (Array.isArray(children) ? children : [children])) if (c) sec.appendChild(c);
    return sec;
  }
  function propRow(children) { return el('div', { class: 'prop-row' }, children); }

  function colorControl(label, value, onChange, swatches, allowTransparent) {
    const wrap = el('div', { class: 'prop-section' });
    wrap.appendChild(el('label', { text: label }));
    const sw = el('div', { class: 'swatches' });
    const list = swatches || SWATCHES;
    for (const c of list) {
      const b = el('button', { class: 'swatch' + (value === c ? ' active' : ''), style: { background: c }, title: c, onclick: () => onChange(c) });
      sw.appendChild(b);
    }
    if (allowTransparent) {
      const b = el('button', { class: 'swatch' + (value === 'transparent' ? ' active' : ''), style: { background: 'repeating-conic-gradient(#e2e8f0 0% 25%, #fff 0% 50%) 50% / 8px 8px' }, title: 'Transparent', onclick: () => onChange('transparent') });
      sw.appendChild(b);
    }
    wrap.appendChild(sw);
    const row = el('div', { class: 'prop-row', style: { marginTop: '6px' } });
    const picker = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(value || '') ? value : '#2563eb' });
    picker.addEventListener('input', () => onChange(picker.value));
    row.appendChild(picker);
    row.appendChild(el('span', { style: { fontSize: '11.5px', color: 'var(--muted)' }, text: value === 'transparent' ? 'Transparent' : (value || '') }));
    wrap.appendChild(row);
    return wrap;
  }

  function numberControl(label, value, min, max, step, onChange) {
    const row = propRow([el('label', { text: label, style: { flex: '1' } })]);
    const inp = el('input', { type: 'number', value: round(value, 2), min, max, step: step || 1, style: { width: '84px' } });
    inp.addEventListener('change', () => { const v = parseFloat(inp.value); if (!isNaN(v)) onChange(clamp(v, min, max)); });
    row.appendChild(inp);
    return row;
  }

  function selectControl(label, value, options, onChange) {
    const row = propRow([el('label', { text: label, style: { flex: '1' } })]);
    const sel = el('select', { style: { width: '130px' } });
    options.forEach(([v, t]) => sel.appendChild(el('option', { value: v, text: t })));
    sel.value = value;
    sel.addEventListener('change', () => onChange(sel.value));
    row.appendChild(sel);
    return row;
  }

  function textControl(label, value, onChange, placeholder) {
    const wrap = el('div', { class: 'prop-section' });
    if (label) wrap.appendChild(el('label', { text: label }));
    const inp = el('input', { type: 'text', value: value || '', placeholder: placeholder || '', style: { width: '100%' } });
    inp.addEventListener('change', () => onChange(inp.value));
    wrap.appendChild(inp);
    return wrap;
  }

  function textareaControl(label, value, onChange, placeholder) {
    const wrap = el('div', { class: 'prop-section' });
    if (label) wrap.appendChild(el('label', { text: label }));
    const ta = el('textarea', { placeholder: placeholder || '', style: { width: '100%', minHeight: '70px' } });
    ta.value = value || '';
    ta.addEventListener('change', () => onChange(ta.value));
    wrap.appendChild(ta);
    return wrap;
  }

  function checkControl(label, checked, onChange) {
    const lab = el('label', { class: 'check-row', style: { marginBottom: '7px' } });
    const inp = el('input', { type: 'checkbox' });
    inp.checked = !!checked;
    inp.addEventListener('change', () => onChange(inp.checked));
    lab.appendChild(inp); lab.appendChild(document.createTextNode(label));
    return lab;
  }

  function livePatch(a, patch) {
    Object.assign(a, patch);
    a.updatedAt = Date.now();
    PDFE.markDirty();
    PDFE.viewer.renderAnnotations(a.page);
    PDFE.scheduleReviewSync();
  }

  function fontControls(a, rebuild) {
    const out = [];
    out.push(selectControl('Font', a.fontFamily || 'sans', FONT_FAMILIES, (v) => { livePatch(a, { fontFamily: v }); rebuild(); }));
    const row = propRow([]);
    const size = el('input', { type: 'number', value: a.fontSize || 14, min: 6, max: 144, step: 1, style: { width: '64px' } });
    size.addEventListener('change', () => { const v = parseFloat(size.value); if (!isNaN(v)) { livePatch(a, { fontSize: clamp(v, 6, 144) }); autoHeight(a); PDFE.viewer.renderAnnotations(a.page); rebuild(); } });
    row.appendChild(el('label', { text: 'Size', style: { flex: '1' } }));
    row.appendChild(size);
    const boldBtn = el('button', { class: 'btn sm' + (a.bold ? ' primary' : ''), title: 'Bold', onclick: () => { livePatch(a, { bold: !a.bold }); rebuild(); } }, svgIcon('bold'));
    const italBtn = el('button', { class: 'btn sm' + (a.italic ? ' primary' : ''), title: 'Italic', onclick: () => { livePatch(a, { italic: !a.italic }); rebuild(); } }, svgIcon('italic'));
    row.appendChild(boldBtn); row.appendChild(italBtn);
    out.push(row);
    const alignRow = propRow([]);
    alignRow.appendChild(el('label', { text: 'Align', style: { flex: '1' } }));
    for (const al of ['left', 'center', 'right']) {
      alignRow.appendChild(el('button', { class: 'btn sm' + ((a.align || 'left') === al ? ' primary' : ''), title: al, onclick: () => { livePatch(a, { align: al }); rebuild(); } }, svgIcon('align-' + al)));
    }
    out.push(alignRow);
    return out;
  }

  function renderProps() {
    const root = $('#props-content');
    if (!root) return;
    root.innerHTML = '';
    const sel = state.selectedId ? PDFE.getAnnotation(state.selectedId) : null;
    if (sel) { renderAnnotationProps(root, sel); return; }
    if (state.tool !== 'select' && state.tool !== 'hand' && state.tool !== 'editText' && state.tool !== 'editImage') {
      renderToolProps(root, state.tool);
      return;
    }
    if (state.tool === 'editText' || state.tool === 'editImage') {
      root.appendChild(el('div', { class: 'prop-title' }, [svgIcon(state.tool === 'editText' ? 'edit-text' : 'edit-image'), el('span', { text: state.tool === 'editText' ? 'Edit Text' : 'Edit Images' })]));
      root.appendChild(el('div', { class: 'props-empty', text: state.tool === 'editText' ? 'Click any text element on the page to edit it in place. Each line is edited separately: the original text is removed from the PDF content and replaced with your text using the same font, size and color. Adjust style in the floating toolbar, then click outside or press Ctrl+Enter to apply.' : 'Click an image on the page to select it. You can replace it, crop it, resize it, rotate it or remove it — the change is applied directly to the PDF content. Inserted images and signatures can be selected directly with the Select tool.' }));
      root.appendChild(el('div', { class: 'prop-divider' }));
      root.appendChild(el('button', { class: 'btn block', onclick: () => PDFE.setTool('select') }, 'Done editing'));
      return;
    }
    renderDocProps(root);
  }

  function renderDocProps(root) {
    root.appendChild(el('div', { class: 'prop-title' }, [svgIcon('page'), el('span', { text: 'Document' })]));
    const kv = el('dl', { class: 'kv' });
    kv.appendChild(el('dt', { text: 'Name' })); kv.appendChild(el('dd', { text: state.name, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }));
    kv.appendChild(el('dt', { text: 'Pages' })); kv.appendChild(el('dd', { text: String(state.pageSizes.length) }));
    kv.appendChild(el('dt', { text: 'Size' })); kv.appendChild(el('dd', { text: PDFE.fmtBytes(state.bytes ? state.bytes.length : 0) }));
    kv.appendChild(el('dt', { text: 'Annotations' })); kv.appendChild(el('dd', { text: String(state.annotations.filter(a => !a.imported).length) }));
    root.appendChild(kv);
    root.appendChild(el('div', { class: 'prop-divider' }));
    root.appendChild(el('div', { class: 'prop-section' }, [
      el('label', { text: 'Quick actions' }),
      el('div', { class: 'prop-actions' }, [
        el('button', { class: 'btn sm', onclick: () => PDFE.save() }, [svgIcon('save'), 'Save']),
        el('button', { class: 'btn sm', onclick: () => PDFE.export.open() }, [svgIcon('export'), 'Export']),
      ]),
      el('div', { class: 'prop-actions', style: { marginTop: '6px' } }, [
        el('button', { class: 'btn sm', onclick: () => PDFE.collab.openShare() }, [svgIcon('share'), 'Share']),
        el('button', { class: 'btn sm', onclick: () => PDFE.sign.openSend() }, [svgIcon('send'), 'Send to sign']),
      ]),
      el('div', { class: 'prop-actions', style: { marginTop: '6px' } }, [
        el('button', { class: 'btn sm', onclick: () => PDFE.cloud.save() }, [svgIcon('cloud'), 'Save to Cloud']),
        el('button', { class: 'btn sm', onclick: () => PDFE.protect.open() }, [svgIcon('lock'), 'Protect']),
      ]),
    ]));
    root.appendChild(el('div', { class: 'prop-divider' }));
    root.appendChild(el('div', { class: 'prop-section' }, [
      el('label', { text: 'Tips' }),
      el('div', { class: 'prop-hint', text: 'Pick a tool from the toolbar and drag on the page. Select any annotation to move, resize or restyle it. Double-click text boxes, callouts and notes to edit their content.' }),
    ]));
  }

  function renderToolProps(root, tool) {
    const titles = { highlight: 'Highlight', underline: 'Underline', strikethrough: 'Strikethrough', note: 'Sticky Note', draw: 'Freehand Draw', text: 'Text Box', callout: 'Callout', shape: 'Shape', link: 'Hyperlink', image: 'Insert Image', signature: 'Signature', sigfield: 'Signature Field' };
    const icons = { highlight: 'highlight', underline: 'underline', strikethrough: 'strike', note: 'note', draw: 'draw', text: 'text', callout: 'callout', shape: 'shape', link: 'link', image: 'image', signature: 'signature', sigfield: 'signature' };
    let title = titles[tool], icon = icons[tool] || 'forms';
    if (tool.startsWith('form-')) { title = 'Form Field · ' + tool.slice(5); icon = 'forms'; }
    root.appendChild(el('div', { class: 'prop-title' }, [svgIcon(icon), el('span', { text: title }), el('span', { class: 'prop-type', text: 'Tool' })]));
    const hint = el('div', { class: 'prop-hint', style: { marginBottom: '12px' } });
    root.appendChild(hint);

    if (tool === 'highlight') {
      hint.textContent = 'Drag across text to highlight it. Highlights snap to text lines.';
      root.appendChild(colorControl('Highlight color', defaults.highlight.color, (c) => { defaults.highlight.color = c; saveDefaults(); renderProps(); }, HIGHLIGHT_SWATCHES));
      root.appendChild(propSection('Opacity', numberControl('Opacity %', Math.round(defaults.highlight.opacity * 100), 10, 100, 5, (v) => { defaults.highlight.opacity = v / 100; saveDefaults(); })));
    } else if (tool === 'underline' || tool === 'strikethrough') {
      hint.textContent = 'Drag across text to ' + tool + ' it.';
      root.appendChild(colorControl('Color', defaults[tool].color, (c) => { defaults[tool].color = c; saveDefaults(); renderProps(); }));
      root.appendChild(propSection('Line', numberControl('Width (pt)', defaults[tool].width, 0.5, 8, 0.5, (v) => { defaults[tool].width = v; saveDefaults(); })));
    } else if (tool === 'note') {
      hint.textContent = 'Click anywhere on the page to drop a sticky note.';
      root.appendChild(colorControl('Note color', defaults.note.color, (c) => { defaults.note.color = c; saveDefaults(); renderProps(); }, ['#fbbf24', '#fca5a5', '#86efac', '#93c5fd', '#c4b5fd', '#fdba74', '#f9a8d4']));
    } else if (tool === 'draw') {
      hint.textContent = 'Draw freehand on the page. Great for signatures, circles and arrows.';
      root.appendChild(colorControl('Ink color', defaults.draw.color, (c) => { defaults.draw.color = c; saveDefaults(); renderProps(); }));
      root.appendChild(propSection('Stroke', numberControl('Width (pt)', defaults.draw.width, 0.5, 24, 0.5, (v) => { defaults.draw.width = v; saveDefaults(); })));
      root.appendChild(propSection('Opacity', numberControl('Opacity %', Math.round(defaults.draw.opacity * 100), 10, 100, 5, (v) => { defaults.draw.opacity = v / 100; saveDefaults(); })));
    } else if (tool === 'text') {
      hint.textContent = 'Click to place a text box or drag to set its width. Type directly on the page.';
      const fake = Object.assign({ type: 'text', page: 1, x: 0, y: 0, w: 190, h: 26, text: '' }, defaults.text);
      for (const c of fontControls(fake, () => { Object.assign(defaults.text, { fontFamily: fake.fontFamily, fontSize: fake.fontSize, bold: fake.bold, italic: fake.italic, align: fake.align }); saveDefaults(); renderProps(); })) root.appendChild(c);
      root.appendChild(colorControl('Text color', defaults.text.color, (c) => { defaults.text.color = c; saveDefaults(); renderProps(); }, TEXT_SWATCHES));
      root.appendChild(colorControl('Background', defaults.text.bg, (c) => { defaults.text.bg = c; saveDefaults(); renderProps(); }, ['#ffffff', '#fef3c7', '#dbeafe', '#dcfce7', '#fee2e2', '#111827'], true));
    } else if (tool === 'callout') {
      hint.textContent = 'Click to place a callout with a pointer to that spot.';
      const fake = Object.assign({ type: 'callout', page: 1, x: 0, y: 0, w: 180, h: 46, text: '' }, defaults.callout);
      for (const c of fontControls(fake, () => { Object.assign(defaults.callout, { fontFamily: fake.fontFamily, fontSize: fake.fontSize, bold: fake.bold, italic: fake.italic, align: fake.align }); saveDefaults(); renderProps(); })) root.appendChild(c);
      root.appendChild(colorControl('Text color', defaults.callout.color, (c) => { defaults.callout.color = c; saveDefaults(); renderProps(); }, TEXT_SWATCHES));
      root.appendChild(colorControl('Fill', defaults.callout.bg, (c) => { defaults.callout.bg = c === 'transparent' ? '#ffffff' : c; saveDefaults(); renderProps(); }, ['#ffffff', '#fef3c7', '#dbeafe', '#dcfce7', '#fee2e2', '#111827']));
      root.appendChild(colorControl('Border', defaults.callout.border, (c) => { defaults.callout.border = c === 'transparent' ? '#2563eb' : c; saveDefaults(); renderProps(); }, ['#2563eb', '#e11d48', '#16a34a', '#f59e0b', '#7c3aed', '#111827']));
    } else if (tool === 'shape') {
      hint.textContent = 'Drag on the page to draw the shape.';
      root.appendChild(selectControl('Shape', defaults.shape.shape, SHAPE_TYPES, (v) => { defaults.shape.shape = v; saveDefaults(); renderProps(); }));
      root.appendChild(colorControl('Stroke', defaults.shape.stroke, (c) => { defaults.shape.stroke = c; saveDefaults(); renderProps(); }));
      root.appendChild(colorControl('Fill', defaults.shape.fill, (c) => { defaults.shape.fill = c; saveDefaults(); renderProps(); }, ['#ffffff', '#fef3c7', '#dbeafe', '#dcfce7', '#fee2e2', '#111827'], true));
      root.appendChild(propSection('Stroke', numberControl('Width (pt)', defaults.shape.strokeWidth, 0.5, 20, 0.5, (v) => { defaults.shape.strokeWidth = v; saveDefaults(); })));
    } else if (tool === 'link') {
      hint.textContent = 'Drag a rectangle over the area that should be clickable, then enter the URL.';
    } else if (tool === 'image') {
      hint.textContent = 'Click on the page to choose an image (JPG, PNG, WebP, GIF) and place it there.';
    } else if (tool === 'signature') {
      hint.textContent = 'Click where the signature should go. You can draw, type or upload your signature.';
    } else if (tool === 'sigfield') {
      hint.textContent = 'Click on the page to place a field for the signer. Choose the field type below.';
      root.appendChild(selectControl('Field type', defaults.sigField.fieldType, [['signature', 'Signature'], ['initials', 'Initials'], ['date', 'Date'], ['text', 'Text']], (v) => { defaults.sigField.fieldType = v; saveDefaults(); renderProps(); }));
      if (state.sign && state.sign.signers && state.sign.signers.length) {
        const opts = state.sign.signers.map(s => [s.id, s.name]);
        root.appendChild(selectControl('Assign to', state.sign.activeSignerId || opts[0][0], opts, (v) => { state.sign.activeSignerId = v; }));
      }
    } else if (tool.startsWith('form-')) {
      const ft = tool.slice(5);
      hint.textContent = 'Click on the page to place the field. You can rename it, set defaults and options after placing.';
      if (ft === 'dropdown' || ft === 'radio') {
        root.appendChild(textareaControl('Options (one per line)', (defaults.formField.options || []).join('\n'), (v) => { defaults.formField.options = v.split('\n').map(s => s.trim()).filter(Boolean); saveDefaults(); }, 'Option 1\nOption 2'));
      }
      if (ft === 'calc') {
        root.appendChild(el('div', { class: 'callout-info' }, [svgIcon('info'), el('span', { text: 'Calculation fields compute their value from other fields using JavaScript expressions, e.g. qty * price or sum(a, b).' })]));
      }
    }
  }

  function renderAnnotationProps(root, a) {
    const typeNames = { highlight: 'Highlight', underline: 'Underline', strikethrough: 'Strikethrough', note: 'Sticky Note', draw: 'Drawing', text: 'Text Box', textEdit: 'Edited Text', callout: 'Callout', shape: 'Shape', image: 'Image', signature: 'Signature', link: 'Hyperlink', formField: 'Form Field', sigField: 'Signature Field' };
    const icons = { highlight: 'highlight', underline: 'underline', strikethrough: 'strike', note: 'note', draw: 'draw', text: 'text', textEdit: 'edit-text', callout: 'callout', shape: 'shape', image: 'image', signature: 'signature', link: 'link', formField: 'forms', sigField: 'signature' };
    const rebuild = () => renderProps();
    root.appendChild(el('div', { class: 'prop-title' }, [svgIcon(icons[a.type] || 'select'), el('span', { text: typeNames[a.type] || a.type }), el('span', { class: 'prop-type', text: a.imported ? 'PDF' : (a.author || '') })]));
    if (a.imported) {
      root.appendChild(el('div', { class: 'callout-info', style: { marginBottom: '10px' } }, [svgIcon('info'), el('span', { text: 'This note is embedded in the PDF. Its text is shown below and it is preserved when you save.' })]));
    }

    if (a.type === 'highlight') {
      root.appendChild(colorControl('Color', a.color, (c) => { livePatch(a, { color: c }); rebuild(); }, HIGHLIGHT_SWATCHES));
      root.appendChild(propSection('Opacity', numberControl('Opacity %', Math.round((a.opacity !== undefined ? a.opacity : 0.45) * 100), 10, 100, 5, (v) => { livePatch(a, { opacity: v / 100 }); })));
    } else if (a.type === 'underline' || a.type === 'strikethrough') {
      root.appendChild(colorControl('Color', a.color, (c) => { livePatch(a, { color: c }); rebuild(); }));
      root.appendChild(propSection('Line', numberControl('Width (pt)', a.width || 1.5, 0.5, 8, 0.5, (v) => { livePatch(a, { width: v }); })));
    } else if (a.type === 'note') {
      root.appendChild(colorControl('Color', a.color, (c) => { livePatch(a, { color: c }); rebuild(); }, ['#fbbf24', '#fca5a5', '#86efac', '#93c5fd', '#c4b5fd', '#fdba74', '#f9a8d4']));
      root.appendChild(textareaControl('Note text', a.text, (v) => { if (!a.imported) { PDFE.history.snapshot('edit note'); livePatch(a, { text: v }); rebuild(); } }, 'Write a note…'));
      if (a.imported) root.querySelector('textarea').disabled = true;
    } else if (a.type === 'draw') {
      root.appendChild(colorControl('Ink color', a.color, (c) => { livePatch(a, { color: c }); rebuild(); }));
      root.appendChild(propSection('Stroke', numberControl('Width (pt)', a.width || 2, 0.5, 24, 0.5, (v) => { livePatch(a, { width: v }); })));
      root.appendChild(propSection('Opacity', numberControl('Opacity %', Math.round((a.opacity !== undefined ? a.opacity : 1) * 100), 10, 100, 5, (v) => { livePatch(a, { opacity: v / 100 }); })));
    } else if (a.type === 'text' || a.type === 'textEdit') {
      root.appendChild(textareaControl('Text', a.text, (v) => { PDFE.history.snapshot('edit text'); livePatch(a, { text: v }); autoHeight(a); PDFE.viewer.renderAnnotations(a.page); rebuild(); }));
      for (const c of fontControls(a, rebuild)) root.appendChild(c);
      root.appendChild(colorControl('Text color', a.color, (c) => { livePatch(a, { color: c }); rebuild(); }, TEXT_SWATCHES));
      root.appendChild(colorControl('Background', a.bg || 'transparent', (c) => { livePatch(a, { bg: c }); rebuild(); }, ['#ffffff', '#fef3c7', '#dbeafe', '#dcfce7', '#fee2e2', '#111827'], a.type === 'text'));
      if (a.type === 'text') root.appendChild(colorControl('Border', a.border || 'transparent', (c) => { livePatch(a, { border: c }); rebuild(); }, ['#2563eb', '#e11d48', '#16a34a', '#f59e0b', '#111827'], true));
    } else if (a.type === 'callout') {
      root.appendChild(textareaControl('Text', a.text, (v) => { PDFE.history.snapshot('edit callout'); livePatch(a, { text: v }); autoHeight(a); PDFE.viewer.renderAnnotations(a.page); rebuild(); }));
      for (const c of fontControls(a, rebuild)) root.appendChild(c);
      root.appendChild(colorControl('Text color', a.color, (c) => { livePatch(a, { color: c }); rebuild(); }, TEXT_SWATCHES));
      root.appendChild(colorControl('Fill', a.bg, (c) => { livePatch(a, { bg: c === 'transparent' ? '#ffffff' : c }); rebuild(); }, ['#ffffff', '#fef3c7', '#dbeafe', '#dcfce7', '#fee2e2', '#111827']));
      root.appendChild(colorControl('Border', a.border, (c) => { livePatch(a, { border: c === 'transparent' ? '#2563eb' : c }); rebuild(); }, ['#2563eb', '#e11d48', '#16a34a', '#f59e0b', '#7c3aed', '#111827']));
    } else if (a.type === 'shape') {
      root.appendChild(selectControl('Shape', a.shape, SHAPE_TYPES, (v) => { livePatch(a, { shape: v }); rebuild(); }));
      root.appendChild(colorControl('Stroke', a.stroke, (c) => { livePatch(a, { stroke: c }); rebuild(); }));
      root.appendChild(colorControl('Fill', a.fill || 'transparent', (c) => { livePatch(a, { fill: c }); rebuild(); }, ['#ffffff', '#fef3c7', '#dbeafe', '#dcfce7', '#fee2e2', '#111827'], true));
      root.appendChild(propSection('Stroke', numberControl('Width (pt)', a.strokeWidth || 2, 0.5, 20, 0.5, (v) => { livePatch(a, { strokeWidth: v }); })));
    } else if (a.type === 'image' || a.type === 'signature') {
      const actions = el('div', { class: 'prop-actions', style: { marginBottom: '10px' } });
      actions.appendChild(el('button', { class: 'btn sm', onclick: async () => {
        const file = await pickImageFile();
        if (!file) return;
        const data = await normalizeImageFile(file, 1600);
        PDFE.history.snapshot('replace image');
        livePatch(a, { src: data.dataURL, crop: { x: 0, y: 0, w: 1, h: 1 } });
        rebuild();
      } }, [svgIcon('replace'), 'Replace']));
      actions.appendChild(el('button', { class: 'btn sm', onclick: () => openCropModal(a) }, [svgIcon('crop'), 'Crop']));
      root.appendChild(actions);
      root.appendChild(propSection('Rotation', numberControl('Degrees', a.rotation || 0, -360, 360, 1, (v) => { livePatch(a, { rotation: v }); })));
      const rotRow = propRow([
        el('button', { class: 'btn sm', style: { flex: '1' }, onclick: () => { livePatch(a, { rotation: ((a.rotation || 0) - 90) }); rebuild(); } }, [svgIcon('rotate-left'), '90° left']),
        el('button', { class: 'btn sm', style: { flex: '1' }, onclick: () => { livePatch(a, { rotation: ((a.rotation || 0) + 90) }); rebuild(); } }, [svgIcon('rotate'), '90° right']),
      ]);
      root.appendChild(rotRow);
      root.appendChild(propSection('Opacity', numberControl('Opacity %', Math.round((a.opacity !== undefined ? a.opacity : 1) * 100), 10, 100, 5, (v) => { livePatch(a, { opacity: v / 100 }); })));
      if (a.crop && (a.crop.x || a.crop.y || a.crop.w !== 1 || a.crop.h !== 1)) {
        root.appendChild(el('button', { class: 'btn sm block', style: { marginTop: '6px' }, onclick: () => { PDFE.history.snapshot('reset crop'); livePatch(a, { crop: { x: 0, y: 0, w: 1, h: 1 } }); rebuild(); } }, 'Reset crop'));
      }
    } else if (a.type === 'link') {
      root.appendChild(textControl('URL', a.url, (v) => { PDFE.history.snapshot('edit link'); livePatch(a, { url: PDFE.normalizeUrl(v) }); rebuild(); }, 'https://example.com'));
      root.appendChild(el('button', { class: 'btn sm block', style: { marginBottom: '8px' }, onclick: () => { if (a.url) window.open(PDFE.normalizeUrl(a.url), '_blank', 'noopener'); } }, [svgIcon('link'), 'Open link']));
    } else if (a.type === 'formField') {
      root.appendChild(textControl('Field name', a.name, (v) => { const name = v.trim().replace(/\s+/g, '_') || a.name; PDFE.history.snapshot('rename field'); livePatch(a, { name }); rebuild(); }));
      root.appendChild(el('div', { class: 'prop-hint', style: { marginBottom: '8px' }, text: 'Type: ' + a.fieldType + (a.fieldType === 'calc' ? ' · computed via JavaScript' : '') }));
      if (a.fieldType === 'dropdown' || a.fieldType === 'radio') {
        root.appendChild(textareaControl('Options (one per line)', (a.options || []).join('\n'), (v) => { PDFE.history.snapshot('edit options'); livePatch(a, { options: v.split('\n').map(s => s.trim()).filter(Boolean) }); rebuild(); }));
      }
      if (a.fieldType === 'calc') {
        root.appendChild(textControl('Calculation', a.calculation, (v) => { PDFE.history.snapshot('edit calculation'); livePatch(a, { calculation: v }); recalcAll(); rebuild(); }, 'qty * price'));
        root.appendChild(el('div', { class: 'prop-hint', text: 'Use field names as variables. Supports + - * / ( ), sum(a,b), min(), max(), round(), abs().' }));
      } else if (a.fieldType === 'checkbox') {
        root.appendChild(checkControl('Checked by default', !!a.value, (v) => { livePatch(a, { value: v }); }));
      } else {
        root.appendChild(textControl('Default value', a.value, (v) => { livePatch(a, { value: v }); }));
      }
      root.appendChild(propSection('Text size', numberControl('Font size', a.fontSize || 11, 6, 36, 1, (v) => { livePatch(a, { fontSize: v }); })));
      root.appendChild(checkControl('Required field', !!a.required, (v) => { livePatch(a, { required: v }); }));
      root.appendChild(textControl('Tooltip', a.tooltip, (v) => { livePatch(a, { tooltip: v }); }));
    } else if (a.type === 'sigField') {
      if (state.sign && state.sign.signers) {
        root.appendChild(selectControl('Signer', a.signerId || '', state.sign.signers.map(s => [s.id, s.name]), (v) => { const s = state.sign.signers.find(x => x.id === v); livePatch(a, { signerId: v, signerName: s ? s.name : '' }); rebuild(); }));
      }
      root.appendChild(selectControl('Field type', a.fieldType, [['signature', 'Signature'], ['initials', 'Initials'], ['date', 'Date'], ['text', 'Text']], (v) => { livePatch(a, { fieldType: v, label: v === 'signature' ? 'Signature' : v === 'initials' ? 'Initials' : v === 'date' ? 'Date' : 'Text field' }); rebuild(); }));
      root.appendChild(textControl('Label', a.label, (v) => { livePatch(a, { label: v }); }));
    }

    if (['text', 'textEdit', 'callout', 'shape', 'image', 'signature', 'link', 'formField', 'sigField', 'note'].includes(a.type) && !a.imported) {
      root.appendChild(el('div', { class: 'prop-divider' }));
      const geo = el('div', { class: 'grid-2' });
      const mk = (label, key, min) => {
        const f = el('div', { class: 'field', style: { marginBottom: '0' } });
        f.appendChild(el('label', { text: label }));
        const inp = el('input', { type: 'number', value: round(a[key] || 0, 1), step: 1 });
        inp.addEventListener('change', () => { const v = parseFloat(inp.value); if (!isNaN(v)) { PDFE.history.snapshot('resize'); livePatch(a, { [key]: min !== undefined ? Math.max(min, v) : v }); rebuild(); } });
        f.appendChild(inp);
        return f;
      };
      geo.appendChild(mk('X (pt)', 'x')); geo.appendChild(mk('Y (pt)', 'y'));
      geo.appendChild(mk('Width (pt)', 'w', 4)); geo.appendChild(mk('Height (pt)', 'h', 4));
      root.appendChild(propSection('Position & size', geo));
    }

    if (!a.imported) {
      root.appendChild(el('div', { class: 'prop-divider' }));
      const arrange = el('div', { class: 'prop-actions', style: { marginBottom: '6px' } });
      arrange.appendChild(el('button', { class: 'btn sm', title: 'Bring to front', onclick: () => { PDFE.history.snapshot('arrange'); const i = state.annotations.indexOf(a); state.annotations.splice(i, 1); state.annotations.push(a); PDFE.viewer.renderAnnotations(a.page); } }, [svgIcon('front'), 'Front']));
      arrange.appendChild(el('button', { class: 'btn sm', title: 'Send to back', onclick: () => { PDFE.history.snapshot('arrange'); const i = state.annotations.indexOf(a); state.annotations.splice(i, 1); state.annotations.unshift(a); PDFE.viewer.renderAnnotations(a.page); } }, [svgIcon('back'), 'Back']));
      root.appendChild(arrange);
      root.appendChild(el('button', { class: 'btn danger block', onclick: () => { PDFE.history.snapshot('delete'); PDFE.removeAnnotation(a.id); } }, [svgIcon('trash'), 'Delete']));
    }
  }

  /* ---------- Crop modal ---------- */
  function openCropModal(a, onApply) {
    const crop = Object.assign({ x: 0, y: 0, w: 1, h: 1 }, a.crop || {});
    const modal = PDFE.ui.modal({ title: 'Crop image', icon: 'crop', width: 'wide', body: null, footer: null });
    const body = modal.body;
    const layout = el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 240px', gap: '16px', alignItems: 'start' } });
    const previewWrap = el('div', { style: { position: 'relative', background: '#0f172a', borderRadius: '10px', padding: '12px', display: 'grid', placeItems: 'center', minHeight: '280px' } });
    const img = el('img', { src: a.src, style: { maxWidth: '100%', maxHeight: '360px', display: 'block' } });
    const overlay = el('div', { style: { position: 'absolute', border: '2px solid #38bdf8', boxShadow: '0 0 0 9999px rgba(15,23,42,.55)', pointerEvents: 'none' } });
    previewWrap.appendChild(img);
    previewWrap.appendChild(overlay);
    layout.appendChild(previewWrap);
    const controls = el('div');
    const sliders = {};
    const updatePreview = () => {
      const r = img.getBoundingClientRect();
      const pr = previewWrap.getBoundingClientRect();
      const left = r.left - pr.left + crop.x * r.width;
      const top = r.top - pr.top + crop.y * r.height;
      overlay.style.left = left + 'px'; overlay.style.top = top + 'px';
      overlay.style.width = crop.w * r.width + 'px'; overlay.style.height = crop.h * r.height + 'px';
    };
    const mkSlider = (label, key, max) => {
      const f = el('div', { class: 'field' });
      f.appendChild(el('label', { text: label + ': ' + Math.round(crop[key] * 100) + '%' }));
      const inp = el('input', { type: 'range', min: 0, max: max, step: 1, value: Math.round(crop[key] * 100) });
      inp.addEventListener('input', () => {
        const v = Number(inp.value) / 100;
        if (key === 'x') crop.x = Math.min(v, 1 - crop.w);
        else if (key === 'y') crop.y = Math.min(v, 1 - crop.h);
        else if (key === 'w') crop.w = Math.max(0.05, Math.min(v, 1 - crop.x));
        else crop.h = Math.max(0.05, Math.min(v, 1 - crop.y));
        f.querySelector('label').textContent = label + ': ' + Math.round(crop[key] * 100) + '%';
        updatePreview();
      });
      sliders[key] = inp;
      f.appendChild(inp);
      return f;
    };
    controls.appendChild(mkSlider('Trim left', 'x', 95));
    controls.appendChild(mkSlider('Trim top', 'y', 95));
    controls.appendChild(mkSlider('Visible width', 'w', 100));
    controls.appendChild(mkSlider('Visible height', 'h', 100));
    controls.appendChild(el('div', { class: 'prop-hint', text: onApply ? 'The cropped image replaces the original image in the PDF content.' : 'Crop is non-destructive: the full image stays in the file and the visible region is applied when saving.' }));
    layout.appendChild(controls);
    body.appendChild(layout);
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Apply crop', onclick: () => {
      const c = { x: round(crop.x, 4), y: round(crop.y, 4), w: round(crop.w, 4), h: round(crop.h, 4) };
      modal.close();
      if (onApply) { onApply(c); return; }
      PDFE.history.snapshot('crop image');
      livePatch(a, { crop: c });
      renderProps();
    } }));
    setTimeout(updatePreview, 60);
    img.addEventListener('load', updatePreview);
  }

  function init() {
    const viewer = $('#viewer');
    viewer.addEventListener('pointerdown', onPointerDown);
    viewer.addEventListener('dblclick', onDoubleClick);
    document.addEventListener('pointerdown', (e) => {
      if (activePopover && !e.target.closest('.popover') && !e.target.closest('.annot-note')) closePopover();
    }, true);
  }

  function setHighlightColor(color) {
    if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return;
    if (defaults.highlight.color === color) return;
    defaults.highlight.color = color;
    saveDefaults();
  }

  PDFE.annotations = {
    renderPage, refreshSelection, renderProps, init, setFillMode, recalcAll, collectFormValues,
    beginInlineEdit, openNotePopover, openLinkPopover, normalizeImageFile, pickImageFile,
    openCropModal, defaults, getBBox, SWATCHES, setHighlightColor,
  };
})();
