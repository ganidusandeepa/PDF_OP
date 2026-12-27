/* PDF Studio — signatures, Fill & Sign, send for e-signature, signer view, tracking */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, clamp, uid, deepClone, fmtTime, fmtClock, fmtBytes } = PDFE;
  const state = PDFE.state;

  const SIG_KEY = 'pdfe.signatures';
  const REQ_KEY = 'pdfe.sigRequests';

  function loadSaved() {
    try { return JSON.parse(localStorage.getItem(SIG_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveSaved(list) {
    try { localStorage.setItem(SIG_KEY, JSON.stringify(list.slice(0, 8))); } catch (e) {}
  }
  function loadRequests() {
    try { return JSON.parse(localStorage.getItem(REQ_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveRequests(list) {
    try { localStorage.setItem(REQ_KEY, JSON.stringify(list)); } catch (e) {}
  }

  function trimCanvas(canvas) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = 0, maxY = 0, found = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 12) {
          found = true;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (!found) return null;
    const pad = 10;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
    const out = document.createElement('canvas');
    out.width = maxX - minX + 1;
    out.height = maxY - minY + 1;
    out.getContext('2d').drawImage(canvas, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  function removeWhiteBackground(canvas) {
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 232 && d[i + 1] > 232 && d[i + 2] > 232) d[i + 3] = 0;
    }
    ctx.putImageData(img, 0, 0);
  }

  /* ---------- Signature pad modal ---------- */
  function openSignaturePad(opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      let resolved = false;
      const finish = (val) => { if (resolved) return; resolved = true; modal.close(); resolve(val); };
      const modal = PDFE.ui.modal({ title: opts.title || 'Create Signature', subtitle: 'Draw, type or upload your signature. It is stored only in this browser.', icon: 'signature', width: 'wide' });
      let method = 'drawn';
      let drawCanvas = null, typeCanvas = null, uploadCanvas = null;
      let penColor = '#0f172a';

      const saved = loadSaved();
      if (saved.length) {
        const savedWrap = el('div', { style: { marginBottom: '12px' } });
        savedWrap.appendChild(el('div', { class: 'prop-label', text: 'Saved signatures — click to use' }));
        const row = el('div', { class: 'saved-sigs' });
        saved.forEach(s => {
          const item = el('div', { class: 'saved-sig', title: 'Use this signature' });
          item.appendChild(el('img', { src: s.dataURL, alt: 'Saved signature' }));
          item.appendChild(el('button', { title: 'Delete', onclick: (e) => {
            e.stopPropagation();
            const list = loadSaved().filter(x => x.id !== s.id);
            saveSaved(list);
            item.remove();
          } }, svgIcon('close')));
          item.addEventListener('click', () => finish({ dataURL: s.dataURL, width: s.width, height: s.height, method: s.method || 'drawn', signer: state.author }));
          row.appendChild(item);
        });
        savedWrap.appendChild(row);
        modal.body.appendChild(savedWrap);
      }

      const tabs = PDFE.ui.tabs([
        { id: 'draw', label: 'Draw', icon: 'draw' },
        { id: 'type', label: 'Type', icon: 'text' },
        { id: 'upload', label: 'Upload', icon: 'image' },
      ], 'draw');
      modal.body.appendChild(tabs.el);

      /* Draw pane */
      const drawPane = el('div');
      const padWrap = el('div', { class: 'sig-pad-wrap' });
      drawCanvas = el('canvas');
      padWrap.appendChild(drawCanvas);
      padWrap.appendChild(el('div', { class: 'sig-baseline' }));
      padWrap.appendChild(el('button', { class: 'btn sm sig-clear', text: 'Clear', onclick: () => clearDraw() }));
      drawPane.appendChild(padWrap);
      const drawOpts = el('div', { class: 'field-row', style: { marginTop: '10px', justifyContent: 'space-between' } });
      const colorRow = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } });
      colorRow.appendChild(el('span', { style: { fontSize: '12px', color: 'var(--muted)' }, text: 'Ink:' }));
      [['#0f172a', 'Black'], ['#1d4ed8', 'Blue'], ['#b91c1c', 'Red']].forEach(([c, name]) => {
        const b = el('button', { class: 'swatch' + (c === penColor ? ' active' : ''), style: { background: c }, title: name, onclick: () => { penColor = c; colorRow.querySelectorAll('.swatch').forEach(x => x.classList.remove('active')); b.classList.add('active'); } });
        colorRow.appendChild(b);
      });
      drawOpts.appendChild(colorRow);
      drawOpts.appendChild(el('span', { style: { fontSize: '11.5px', color: 'var(--muted)' }, text: 'Use a mouse, trackpad, touch or stylus' }));
      drawPane.appendChild(drawOpts);

      const DPR = Math.min(window.devicePixelRatio || 1, 2);
      const CW = 560, CH = 180;
      drawCanvas.width = CW * DPR;
      drawCanvas.height = CH * DPR;
      const dctx = drawCanvas.getContext('2d');
      dctx.scale(DPR, DPR);
      dctx.lineCap = 'round';
      dctx.lineJoin = 'round';
      let drawing = false, lastPt = null, prevMid = null, hasInk = false;
      function clearDraw() { dctx.clearRect(0, 0, CW, CH); hasInk = false; }
      function pt(e) {
        const r = drawCanvas.getBoundingClientRect();
        return { x: (e.clientX - r.left) * (CW / r.width), y: (e.clientY - r.top) * (CH / r.height) };
      }
      drawCanvas.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        drawing = true;
        hasInk = true;
        lastPt = pt(e);
        prevMid = lastPt;
        try { drawCanvas.setPointerCapture(e.pointerId); } catch (err) {}
        dctx.strokeStyle = penColor;
        dctx.fillStyle = penColor;
        dctx.lineWidth = 2.6;
        dctx.beginPath();
        dctx.arc(lastPt.x, lastPt.y, 1.3, 0, Math.PI * 2);
        dctx.fill();
      });
      drawCanvas.addEventListener('pointermove', (e) => {
        if (!drawing) return;
        const p = pt(e);
        const mid = { x: (lastPt.x + p.x) / 2, y: (lastPt.y + p.y) / 2 };
        dctx.beginPath();
        dctx.moveTo(prevMid.x, prevMid.y);
        dctx.quadraticCurveTo(lastPt.x, lastPt.y, mid.x, mid.y);
        dctx.stroke();
        prevMid = mid;
        lastPt = p;
      });
      const endDraw = () => {
        if (drawing && lastPt && prevMid) {
          dctx.beginPath();
          dctx.moveTo(prevMid.x, prevMid.y);
          dctx.lineTo(lastPt.x, lastPt.y);
          dctx.stroke();
        }
        drawing = false;
        lastPt = null;
        prevMid = null;
      };
      drawCanvas.addEventListener('pointerup', endDraw);
      drawCanvas.addEventListener('pointercancel', endDraw);
      drawCanvas.addEventListener('pointerleave', endDraw);

      /* Type pane */
      const typePane = el('div');
      const typeInput = el('input', { type: 'text', class: 'sig-type-input', placeholder: 'Type your name', value: opts.defaultName || state.author === 'You' ? '' : state.author, style: { width: '100%' } });
      typePane.appendChild(el('div', { class: 'field' }, [el('label', { text: 'Type your signature' }), typeInput]));
      const typeOpts = el('div', { class: 'grid-2' });
      const fontSel = el('select');
      [['"Segoe Script", "Brush Script MT", cursive', 'Script'], ['"Lucida Handwriting", "Segoe Script", cursive', 'Handwriting'], ['"Brush Script MT", cursive', 'Brush'], ['Georgia, "Times New Roman", serif', 'Serif italic']].forEach(([v, t]) => fontSel.appendChild(el('option', { value: v, text: t })));
      const typeColor = el('input', { type: 'color', value: '#0f172a' });
      typeOpts.append(el('div', { class: 'field' }, [el('label', { text: 'Style' }), fontSel]), el('div', { class: 'field' }, [el('label', { text: 'Ink color' }), typeColor]));
      typePane.appendChild(typeOpts);
      const typePreview = el('div', { class: 'sig-preview', style: { marginTop: '8px', minHeight: '120px' } });
      typePreview.appendChild(el('div', { style: { color: 'var(--muted)', fontSize: '12px' }, text: 'Your typed signature preview appears here' }));
      typePane.appendChild(typePreview);
      const renderTypePreview = () => {
        const text = typeInput.value.trim();
        typePreview.innerHTML = '';
        if (!text) { typePreview.appendChild(el('div', { style: { color: 'var(--muted)', fontSize: '12px' }, text: 'Your typed signature preview appears here' })); typeCanvas = null; return; }
        typeCanvas = document.createElement('canvas');
        const font = `64px ${fontSel.value}`;
        const m = document.createElement('canvas').getContext('2d');
        m.font = font;
        const w = Math.ceil(m.measureText(text).width) + 60;
        typeCanvas.width = Math.max(200, w);
        typeCanvas.height = 130;
        const ctx = typeCanvas.getContext('2d');
        ctx.font = font;
        ctx.fillStyle = typeColor.value;
        ctx.textBaseline = 'middle';
        ctx.fillText(text, 24, 68);
        const img = el('img', { src: typeCanvas.toDataURL('image/png'), style: { maxHeight: '100px' } });
        typePreview.appendChild(img);
      };
      typeInput.addEventListener('input', renderTypePreview);
      fontSel.addEventListener('change', renderTypePreview);
      typeColor.addEventListener('input', renderTypePreview);

      /* Upload pane */
      const uploadPane = el('div');
      const uploadDrop = el('div', { class: 'dropzone' }, [svgIcon('image'), el('div', { html: '<b>Upload a signature image</b> or click to browse' }), el('div', { style: { fontSize: '11.5px', marginTop: '4px' }, text: 'PNG or JPG — white backgrounds are removed automatically' })]);
      const uploadInput = el('input', { type: 'file', accept: 'image/*', hidden: true });
      const uploadPreview = el('div', { class: 'sig-preview', style: { marginTop: '10px' } }, el('div', { style: { color: 'var(--muted)', fontSize: '12px' }, text: 'No image selected' }));
      uploadDrop.addEventListener('click', () => uploadInput.click());
      uploadInput.addEventListener('change', async () => {
        const f = uploadInput.files && uploadInput.files[0];
        if (!f) return;
        try {
          const dataURL = await PDFE.readFileAsDataURL(f);
          const img = await PDFE.loadImage(dataURL);
          const maxW = 700;
          const k = Math.min(1, maxW / img.naturalWidth);
          uploadCanvas = document.createElement('canvas');
          uploadCanvas.width = Math.round(img.naturalWidth * k);
          uploadCanvas.height = Math.round(img.naturalHeight * k);
          const ctx = uploadCanvas.getContext('2d');
          ctx.drawImage(img, 0, 0, uploadCanvas.width, uploadCanvas.height);
          removeWhiteBackground(uploadCanvas);
          const trimmed = trimCanvas(uploadCanvas);
          if (trimmed) uploadCanvas = trimmed;
          uploadPreview.innerHTML = '';
          uploadPreview.appendChild(el('img', { src: uploadCanvas.toDataURL('image/png'), style: { maxHeight: '110px' } }));
        } catch (e) {
          PDFE.toast('Could not load image: ' + e.message, 'error');
        }
      });
      uploadPane.append(uploadDrop, uploadInput, uploadPreview);

      tabs.addPane('draw', drawPane);
      tabs.addPane('type', typePane);
      tabs.addPane('upload', uploadPane);
      tabs.onChange((id) => { method = id === 'draw' ? 'drawn' : id === 'type' ? 'typed' : 'uploaded'; });

      modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: () => finish(null) }));
      modal.footer.appendChild(el('button', { class: 'btn primary', onclick: () => {
        let source = null;
        if (method === 'drawn') {
          if (!hasInk) { PDFE.toast('Draw your signature first', 'warn'); return; }
          source = trimCanvas(drawCanvas);
        } else if (method === 'typed') {
          if (!typeInput.value.trim()) { PDFE.toast('Type your name first', 'warn'); return; }
          renderTypePreview();
          source = typeCanvas ? trimCanvas(typeCanvas) : null;
        } else {
          source = uploadCanvas ? trimCanvas(uploadCanvas) : null;
          if (!source) { PDFE.toast('Upload a signature image first', 'warn'); return; }
        }
        if (!source) { PDFE.toast('Signature is empty', 'warn'); return; }
        const dataURL = source.toDataURL('image/png');
        const sig = { id: uid('sig'), dataURL, width: source.width, height: source.height, method, label: method === 'typed' ? typeInput.value.trim() : method };
        const list = loadSaved();
        list.unshift(sig);
        saveSaved(list);
        finish({ dataURL, width: source.width, height: source.height, method, signer: state.author });
      } }, [svgIcon('check'), 'Use signature']));
      setTimeout(() => { if (method === 'type') typeInput.focus(); }, 50);
    });
  }

  function pickSignature() {
    return openSignaturePad({ title: 'Place Signature' });
  }

  /* ---------- Send for signature ---------- */
  function openSend() {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    if (!PDFE.api.online) {
      PDFE.toast('Start the local server (python server.py) to send documents for signature', 'warn', 5000);
      return;
    }
    const modal = PDFE.ui.modal({ title: 'Send for E-Signature', subtitle: 'Recipients get a private link to review and sign. You get live status updates.', icon: 'send', width: 'wide' });
    const signers = [{ name: '', email: '' }];
    const listEl = el('div', { class: 'file-list' });
    const renderSigners = () => {
      listEl.innerHTML = '';
      signers.forEach((s, i) => {
        const row = el('div', { class: 'file-item', style: { gap: '6px' } });
        row.appendChild(el('span', { style: { fontSize: '11px', color: 'var(--muted)', width: '16px' }, text: String(i + 1) }));
        const nameInp = el('input', { type: 'text', placeholder: 'Full name', value: s.name, style: { flex: '1' } });
        nameInp.addEventListener('input', () => { s.name = nameInp.value; });
        const emailInp = el('input', { type: 'email', placeholder: 'Email (optional)', value: s.email, style: { flex: '1' } });
        emailInp.addEventListener('input', () => { s.email = emailInp.value; });
        row.append(nameInp, emailInp);
        if (signers.length > 1) row.appendChild(el('button', { class: 'btn sm ghost', title: 'Remove signer', onclick: () => { signers.splice(i, 1); renderSigners(); } }, svgIcon('close')));
        listEl.appendChild(row);
      });
    };
    renderSigners();
    modal.body.appendChild(el('div', { class: 'field' }, [el('label', { text: 'Signers' }), listEl]));
    modal.body.appendChild(el('button', { class: 'btn sm', style: { marginBottom: '12px' }, onclick: () => { if (signers.length < 5) { signers.push({ name: '', email: '' }); renderSigners(); } } }, [svgIcon('plus'), 'Add signer']));
    const msgField = el('div', { class: 'field' });
    msgField.appendChild(el('label', { text: 'Message to signers (optional)' }));
    const msgInp = el('textarea', { placeholder: 'Please review and sign this document at your earliest convenience.' });
    msgField.appendChild(msgInp);
    modal.body.appendChild(msgField);
    const senderField = el('div', { class: 'field' });
    senderField.appendChild(el('label', { text: 'Your name' }));
    const senderInp = el('input', { type: 'text', value: state.author === 'You' ? '' : state.author, placeholder: 'Sender name' });
    senderField.appendChild(senderInp);
    modal.body.appendChild(senderField);
    modal.body.appendChild(el('div', { class: 'callout-info' }, [svgIcon('info'), el('span', { text: 'Next you can place signature, initials, date and text fields on the page for each signer — or let them place their signature anywhere. Each signer gets a unique link, and every view and signature is recorded in an audit trail.' })]));

    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    modal.footer.appendChild(el('button', { class: 'btn', onclick: () => sendNow(signers, senderInp.value.trim() || 'Sender', msgInp.value.trim(), []) }, 'Send without fields'));
    modal.footer.appendChild(el('button', { class: 'btn primary', onclick: () => {
      const valid = signers.filter(s => s.name.trim());
      if (!valid.length) { PDFE.toast('Enter at least one signer name', 'warn'); return; }
      modal.close();
      enterPlacement(valid.map(s => ({ id: uid('sg'), name: s.name.trim(), email: (s.email || '').trim() })), senderInp.value.trim() || 'Sender', msgInp.value.trim());
    } }, [svgIcon('signature'), 'Next: Place fields']));
  }

  function enterPlacement(signers, sender, message) {
    state.sign = { signers, activeSignerId: signers[0].id, sender, message, placing: true };
    PDFE.setTool('sigfield');
    updateSignBanner();
    PDFE.toast('Click on the page to place fields. Choose the field type and signer in Properties.');
  }

  function exitPlacement(removeFields) {
    if (removeFields) {
      state.annotations = state.annotations.filter(a => a.type !== 'sigField');
      for (let i = 1; i <= state.pageSizes.length; i++) PDFE.viewer.renderAnnotations(i);
    }
    state.sign = null;
    updateSignBanner();
    PDFE.setTool('select');
    PDFE.ui.updateProps();
  }

  function updateSignBanner() {
    const banner = $('#sign-banner');
    if (!banner) return;
    if (state.mode === 'sign' && state.sign && state.sign.request) {
      const req = state.sign.request;
      const signer = req.signers.find(s => s.id === state.sign.signerId);
      const fields = state.annotations.filter(a => a.type === 'sigField' && (!a.signerId || a.signerId === state.sign.signerId));
      const done = fields.filter(f => f.filled).length;
      banner.className = 'banner sign';
      banner.innerHTML = '';
      banner.appendChild(el('span', { class: 'banner-title', text: 'Signature requested' }));
      banner.appendChild(el('span', { text: `${req.title} — from ${req.sender}${req.message ? ': “' + req.message + '”' : ''}` }));
      banner.appendChild(el('span', { class: 'banner-spacer' }));
      if (fields.length) banner.appendChild(el('span', { style: { fontWeight: '600' }, text: `${done} of ${fields.length} fields completed` }));
      banner.appendChild(el('button', { class: 'solid', onclick: () => finishSigning() }, [svgIcon('check'), 'Finish & Sign']));
      return;
    }
    if (state.sign && state.sign.placing) {
      banner.className = 'banner';
      banner.innerHTML = '';
      banner.appendChild(el('span', { class: 'banner-title', text: 'Placing signature fields' }));
      const signerSel = el('select', { style: { height: '28px', fontSize: '12px' } });
      state.sign.signers.forEach(s => signerSel.appendChild(el('option', { value: s.id, text: s.name })));
      signerSel.value = state.sign.activeSignerId;
      signerSel.addEventListener('change', () => { state.sign.activeSignerId = signerSel.value; PDFE.ui.updateProps(); });
      banner.appendChild(signerSel);
      const typeSel = el('select', { style: { height: '28px', fontSize: '12px' } });
      [['signature', 'Signature'], ['initials', 'Initials'], ['date', 'Date'], ['text', 'Text']].forEach(([v, t]) => typeSel.appendChild(el('option', { value: v, text: t })));
      typeSel.value = PDFE.annotations.defaults.sigField.fieldType || 'signature';
      typeSel.addEventListener('change', () => { PDFE.annotations.defaults.sigField.fieldType = typeSel.value; });
      banner.appendChild(typeSel);
      banner.appendChild(el('span', { class: 'banner-spacer' }));
      banner.appendChild(el('button', { class: 'solid', onclick: () => sendFromPlacement() }, [svgIcon('send'), 'Send request']));
      banner.appendChild(el('button', { onclick: () => exitPlacement(true) }, 'Cancel'));
      return;
    }
    banner.className = 'banner hidden';
    banner.innerHTML = '';
  }

  async function sendFromPlacement() {
    if (!state.sign || !state.sign.placing) return;
    const fields = state.annotations.filter(a => a.type === 'sigField').map(a => ({
      id: a.id, type: a.fieldType, page: a.page, x: a.x, y: a.y, w: a.w, h: a.h,
      signer: a.signerId || state.sign.signers[0].id, label: a.label || a.fieldType,
    }));
    const signers = state.sign.signers;
    const sender = state.sign.sender;
    const message = state.sign.message;
    exitPlacement(true);
    await sendNow(signers, sender, message, fields);
  }

  async function sendNow(signers, sender, message, fields) {
    PDFE.busy(true, 'Sending for signature…');
    try {
      const bytes = await PDFE.buildPdf();
      const res = await PDFE.api.createSignature({ title: state.name, sender, message, bytes, signers, fields });
      const reqs = loadRequests();
      reqs.unshift({ id: res.id, title: state.name, created: Date.now(), links: res.links });
      saveRequests(reqs);
      trackInBackground(res.id, state.name);
      PDFE.busy(false);
      showSentModal(res);
    } catch (e) {
      PDFE.busy(false);
      console.error(e);
      PDFE.toast('Could not send: ' + e.message, 'error', 5000);
    }
  }

  function absoluteLink(url) {
    if (/^https?:/i.test(url)) return url;
    return location.origin + url;
  }

  function showSentModal(res) {
    const modal = PDFE.ui.modal({ title: 'Sent for Signature', subtitle: 'Share each private link with its signer. You will be notified as they view and sign.', icon: 'send', width: 'wide' });
    modal.body.appendChild(el('div', { class: 'callout-info ok', style: { marginBottom: '12px' } }, [svgIcon('check'), el('span', { text: 'Signature request created. Each signer has a unique link — anyone with the link can view and sign.' })]));
    res.links.forEach(l => {
      const f = el('div', { class: 'field' });
      f.appendChild(el('label', { text: l.name }));
      const box = el('div', { class: 'link-box' });
      const inp = el('input', { type: 'text', readonly: true, value: absoluteLink(l.url) });
      inp.addEventListener('focus', () => inp.select());
      box.appendChild(inp);
      box.appendChild(el('button', { class: 'btn sm', onclick: () => { navigator.clipboard && navigator.clipboard.writeText(inp.value).then(() => PDFE.toast('Link copied')); } }, [svgIcon('copy'), 'Copy']));
      box.appendChild(el('button', { class: 'btn sm', onclick: () => window.open(inp.value, '_blank') }, [svgIcon('open'), 'Open']));
      f.appendChild(box);
      modal.body.appendChild(f);
    });
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Close', onclick: modal.close }));
    modal.footer.appendChild(el('button', { class: 'btn primary', onclick: () => { modal.close(); openTracker(); } }, [svgIcon('eye'), 'Track status']));
  }

  const tracked = new Map();
  function trackInBackground(id, title) {
    if (tracked.has(id)) return;
    const sub = PDFE.api.subscribe('signatures', id, {
      status: (data) => {
        const req = data.request;
        if (!req) return;
        const signed = req.signers.filter(s => s.status === 'signed').length;
        const viewed = req.signers.filter(s => s.status === 'viewed').length;
        PDFE.toast(`${req.title || title}: ${signed}/${req.signers.length} signed${viewed ? ', ' + viewed + ' viewing' : ''}`, signed === req.signers.length ? 'ok' : 'info', 4500);
        if (trackerRefresh) trackerRefresh();
      },
    });
    tracked.set(id, sub);
  }

  /* ---------- Tracking dashboard ---------- */
  let trackerRefresh = null;
  function openTracker() {
    const modal = PDFE.ui.modal({ title: 'Signature Requests', subtitle: 'Live status of documents you sent for signature.', icon: 'eye', width: 'wide' });
    const listEl = el('div');
    modal.body.appendChild(listEl);
    let reqs = loadRequests();
    let live = {};
    let closed = false;

    async function refresh() {
      if (closed) return;
      const fresh = [];
      for (const r of reqs) {
        try {
          const data = await PDFE.api.getSignature(r.id);
          fresh.push({ meta: r, data });
        } catch (e) {
          fresh.push({ meta: r, data: null, error: e.message });
        }
      }
      render(fresh);
    }
    trackerRefresh = refresh;

    function render(items) {
      listEl.innerHTML = '';
      if (!items.length) {
        listEl.appendChild(el('div', { class: 'empty-note', text: 'No signature requests yet. Open a PDF and click “Sign” in the top bar to send one.' }));
        return;
      }
      for (const item of items) {
        const { meta, data } = item;
        const card = el('div', { class: 'result-box', style: { marginBottom: '10px' } });
        const head = el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' } });
        head.appendChild(el('div', { style: { fontWeight: '700', fontSize: '13.5px', flex: '1' }, text: (data && data.title) || meta.title }));
        head.appendChild(el('span', { style: { fontSize: '11px', color: 'var(--muted)' }, text: fmtTime(meta.created) }));
        card.appendChild(head);
        if (!data) {
          card.appendChild(el('div', { class: 'callout-info warn' }, [svgIcon('info'), el('span', { text: 'Could not load status: ' + (item.error || 'server offline') })]));
          listEl.appendChild(card);
          continue;
        }
        const signersWrap = el('div', { class: 'sign-field-list', style: { marginBottom: '8px' } });
        data.signers.forEach(s => {
          const row = el('div', { class: 'sign-field-item' });
          row.appendChild(el('span', { class: 'sfi-type', text: s.name + (s.email ? ' · ' + s.email : '') }));
          row.appendChild(el('span', { class: 'status-pill ' + s.status, text: s.status }));
          const when = s.status === 'signed' ? s.signedAt : s.status === 'viewed' ? s.viewedAt : s.sentAt;
          row.appendChild(el('span', { class: 'sfi-page', text: when ? fmtTime(when) : '' }));
          const link = (meta.links || []).find(l => l.signer === s.id);
          if (link && s.status !== 'signed') {
            row.appendChild(el('button', { class: 'btn sm', title: 'Copy signing link', onclick: () => { navigator.clipboard && navigator.clipboard.writeText(absoluteLink(link.url)).then(() => PDFE.toast('Link copied')); } }, svgIcon('copy')));
          }
          signersWrap.appendChild(row);
        });
        card.appendChild(signersWrap);
        const actions = el('div', { class: 'prop-actions' });
        actions.appendChild(el('button', { class: 'btn sm', onclick: () => window.open(absoluteLink(data.pdfUrl), '_blank') }, [svgIcon('eye'), 'View PDF']));
        actions.appendChild(el('button', { class: 'btn sm', onclick: async () => {
          try {
            const r = await fetch(absoluteLink(data.pdfUrl));
            const blob = await r.blob();
            PDFE.downloadBlob(blob, data.title.replace(/\.pdf$/i, '') + '-signed.pdf');
          } catch (e) { PDFE.toast('Download failed', 'error'); }
        } }, [svgIcon('save'), 'Download']));
        actions.appendChild(el('button', { class: 'btn sm ghost', onclick: () => { reqs = reqs.filter(x => x.id !== meta.id); saveRequests(reqs); refresh(); } }, [svgIcon('trash'), 'Remove']));
        card.appendChild(actions);
        if (data.audit && data.audit.length) {
          card.appendChild(el('div', { class: 'prop-label', style: { marginTop: '10px' }, text: 'Audit trail' }));
          const audit = el('div', { class: 'audit-list' });
          data.audit.slice().reverse().forEach(a => {
            const row = el('div');
            row.appendChild(el('span', { class: 'au-time', text: fmtClock(a.ts) }));
            row.appendChild(el('span', { text: `${a.event} — ${a.actor}${a.ip ? ' · ' + a.ip : ''}` }));
            audit.appendChild(row);
          });
          card.appendChild(audit);
        }
        listEl.appendChild(card);
      }
    }

    const subs = [];
    reqs.forEach(r => {
      if (tracked.has(r.id)) return;
      const sub = PDFE.api.subscribe('signatures', r.id, { status: () => refresh() });
      subs.push(sub);
      tracked.set(r.id, sub);
    });
    modal.footer.appendChild(el('button', { class: 'btn', onclick: refresh }, [svgIcon('rotate'), 'Refresh']));
    modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Close', onclick: () => { closed = true; trackerRefresh = null; modal.close(); } }));
    refresh();
  }

  /* ---------- Signer view (/s/<id>?signer=<sid>) ---------- */
  async function openSignerView(requestId, signerId, token) {
    PDFE.busy(true, 'Loading signing request…');
    try {
      if (!signerId || !token) throw new Error('This signing link is missing its private access token — ask the sender to resend it.');
      const req = await PDFE.api.getSignature(requestId, signerId, token);
      if (!req.signers.length) throw new Error('No signers on this request');
      const signer = req.signers.find(s => s.id === signerId);
      if (!signer) throw new Error('Signer not found on this request');
      const res = await fetch(absoluteLink(req.pdfUrl));
      const bytes = new Uint8Array(await res.arrayBuffer());
      state.mode = 'sign';
      state.sign = { request: req, signerId: signer.id, signer, token };
      await PDFE.loadBytes(bytes, req.title || 'Document.pdf');
      state.mode = 'sign';
      state.sign = { request: req, signerId: signer.id, signer, token };
      // map request fields into annotations
      const fields = (req.fields || []).filter(f => f.signer === signer.id || !f.signer);
      for (const f of fields) {
        state.annotations.push({
          id: f.id || uid('sf'), type: 'sigField', page: f.page, x: f.x, y: f.y, w: f.w, h: f.h,
          fieldType: f.type || 'signature', signerId: signer.id, signerName: signer.name,
          label: f.label || (f.type === 'signature' ? 'Signature' : f.type === 'initials' ? 'Initials' : f.type === 'date' ? 'Date' : 'Text'),
          filled: false, requestFieldId: f.id,
        });
      }
      for (let i = 1; i <= state.pageSizes.length; i++) PDFE.viewer.renderAnnotations(i);
      updateSignBanner();
      PDFE.ui.updateAll();
      if (signer.status === 'sent') {
        try { await PDFE.api.markViewed(requestId, signer.id, token); } catch (e) {}
      }
      if (signer.status === 'signed') {
        PDFE.toast('This document has already been signed', 'info');
      } else if (!fields.length) {
        PDFE.toast('Click anywhere on the page to add your signature, then click Finish & Sign', 'info', 5000);
      }
    } catch (e) {
      console.error(e);
      PDFE.toast('Could not load signing request: ' + e.message, 'error', 5000);
    } finally {
      PDFE.busy(false);
    }
  }

  async function handleFieldClick(a) {
    if (state.mode !== 'sign' || !state.sign) return;
    if (a.filled) {
      if (confirm('Replace this field?')) { a.filled = false; a.src = null; a.text = null; PDFE.viewer.renderAnnotations(a.page); updateSignBanner(); }
      return;
    }
    if (a.fieldType === 'signature' || a.fieldType === 'initials') {
      const sig = await openSignaturePad({ title: a.fieldType === 'initials' ? 'Create Initials' : 'Sign Here', defaultName: state.sign.signer.name });
      if (!sig) return;
      a.src = sig.dataURL;
      a.filled = true;
      a.method = sig.method;
      a.signedAt = Date.now();
      PDFE.viewer.renderAnnotations(a.page);
      updateSignBanner();
    } else if (a.fieldType === 'date') {
      a.text = new Date().toLocaleDateString();
      a.filled = true;
      PDFE.viewer.renderAnnotations(a.page);
      updateSignBanner();
    } else {
      const val = prompt(a.label || 'Enter text', '');
      if (val === null) return;
      a.text = val;
      a.filled = true;
      PDFE.viewer.renderAnnotations(a.page);
      updateSignBanner();
    }
  }

  async function handleSignerPageClick(pageNum, x, y) {
    if (state.mode !== 'sign' || !state.sign || !state.sign.request) return;
    const signer = state.sign.signer;
    if (signer.status === 'signed') { PDFE.toast('Already signed', 'info'); return; }
    const sig = await openSignaturePad({ title: 'Add Your Signature', defaultName: signer.name });
    if (!sig) return;
    const w = 170, h = w * (sig.height / sig.width);
    const a = {
      id: uid('sf'), type: 'sigField', page: pageNum, x: x - w / 2, y: y - h / 2, w, h,
      fieldType: 'signature', signerId: signer.id, signerName: signer.name, label: 'Signature',
      filled: true, src: sig.dataURL, method: sig.method, signedAt: Date.now(),
    };
    state.annotations.push(a);
    PDFE.viewer.renderAnnotations(pageNum);
    updateSignBanner();
  }

  async function finishSigning() {
    if (!state.sign || !state.sign.request) return;
    const req = state.sign.request;
    const signer = state.sign.signer;
    const fields = state.annotations.filter(a => a.type === 'sigField' && (!a.signerId || a.signerId === signer.id));
    const pending = fields.filter(f => !f.filled);
    if (pending.length) { PDFE.toast(`Complete all fields first (${pending.length} remaining)`, 'warn'); return; }
    if (!fields.length) { PDFE.toast('Click on the page to add your signature first', 'warn'); return; }

    const modal = PDFE.ui.modal({ title: 'Finish & Sign', subtitle: 'Confirm your electronic signature.', icon: 'signature', width: 'narrow' });
    modal.body.appendChild(el('div', { class: 'callout-info', style: { marginBottom: '12px' } }, [svgIcon('lock'), el('span', { text: 'Your signature, IP address, browser and timestamp will be recorded in the document audit trail.' })]));
    const nameField = el('div', { class: 'field' });
    nameField.appendChild(el('label', { text: 'Type your full legal name' }));
    const nameInp = el('input', { type: 'text', value: signer.name, placeholder: 'Full name' });
    nameField.appendChild(nameInp);
    modal.body.appendChild(nameField);
    const consentLab = el('label', { class: 'check-row', style: { alignItems: 'flex-start', marginBottom: '8px' } });
    const consentInp = el('input', { type: 'checkbox', style: { marginTop: '2px' } });
    consentLab.append(consentInp, document.createTextNode('I agree that my electronic signature is the legal equivalent of my handwritten signature, and I consent to sign this document electronically.'));
    modal.body.appendChild(consentLab);
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    modal.footer.appendChild(el('button', { class: 'btn primary', onclick: async () => {
      if (!nameInp.value.trim()) { PDFE.toast('Type your full name', 'warn'); return; }
      if (!consentInp.checked) { PDFE.toast('Please check the consent box', 'warn'); return; }
      modal.close();
      PDFE.busy(true, 'Applying signature…');
      try {
        const bytes = await PDFE.buildPdf();
        const sigData = fields.filter(f => f.src).map(f => ({ fieldId: f.id, type: f.fieldType, dataURL: f.src, method: f.method || 'drawn', signedAt: f.signedAt }));
        await PDFE.api.sign(req.id, signer.id, state.sign.token, bytes, { name: nameInp.value.trim(), fields: sigData }, 'electronic', true);
        PDFE.busy(false);
        showSignedDone(req, signer, bytes);
      } catch (e) {
        PDFE.busy(false);
        console.error(e);
        PDFE.toast('Signing failed: ' + e.message, 'error', 5000);
      }
    } }, [svgIcon('check'), 'Sign & Finish']));
  }

  function showSignedDone(req, signer, bytes) {
    const modal = PDFE.ui.modal({ title: 'Document Signed', subtitle: 'Thank you — your signature has been recorded.', icon: 'check', width: 'narrow' });
    modal.body.appendChild(el('div', { style: { textAlign: 'center', padding: '8px 0 14px' } }, [
      el('div', { style: { width: '54px', height: '54px', borderRadius: '50%', background: 'var(--ok-soft)', color: 'var(--ok)', display: 'grid', placeItems: 'center', margin: '0 auto 10px' } }, svgIcon('check')),
      el('div', { style: { fontWeight: '700', fontSize: '15px' }, text: req.title }),
      el('div', { style: { fontSize: '12.5px', color: 'var(--muted)', marginTop: '4px' }, text: `Signed by ${signer.name} · ${new Date().toLocaleString()}` }),
    ]));
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Download signed copy', onclick: () => PDFE.downloadBytes(bytes, req.title.replace(/\.pdf$/i, '') + '-signed.pdf', 'application/pdf') }));
    modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Done', onclick: () => { modal.close(); PDFE.toast('You can close this tab now'); } }));
  }

  PDFE.sign = {
    openSignaturePad, pickSignature, openSend, openTracker, openSignerView,
    handleFieldClick, handleSignerPageClick, finishSigning, updateSignBanner, exitPlacement,
  };
})();
