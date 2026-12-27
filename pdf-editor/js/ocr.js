/* PDF Studio — OCR (tesseract.js) and Scan to PDF (camera, phone, import) */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, clamp, escapeHtml, parsePageRange, fmtBytes } = PDFE;
  const state = PDFE.state;

  function baseUrl() {
    return new URL('./', document.baseURI).href;
  }

  /* ---------- OCR ---------- */
  function openOcr(opts) {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    const total = state.pageSizes.length;
    const modal = PDFE.ui.modal({ title: 'OCR — Make Scans Searchable', subtitle: 'Recognize text in scanned pages with traditional OCR (Tesseract). No generative AI involved.', icon: 'ocr', width: 'wide' });

    modal.body.appendChild(el('div', { class: 'callout-info', style: { marginBottom: '12px' } }, [svgIcon('info'), el('span', { text: 'OCR reads the page image and adds an invisible text layer behind the scan. The result is searchable, selectable, copyable and highlightable — the page looks exactly the same.' })]));

    const grid = el('div', { class: 'grid-2' });
    const rangeInp = el('input', { type: 'text', placeholder: 'All pages (or e.g. 1-5)', value: opts && opts.range ? opts.range : '' });
    const dpiSel = el('select');
    [['1.5', '1.5× — fast'], ['2', '2× — balanced (recommended)'], ['3', '3× — best accuracy, slower']].forEach(([v, t]) => dpiSel.appendChild(el('option', { value: v, text: t })));
    dpiSel.value = '2';
    const langSel = el('select');
    langSel.appendChild(el('option', { value: 'eng', text: 'English' }));
    const searchableChk = el('label', { class: 'check-row' });
    const searchableInp = el('input', { type: 'checkbox' });
    searchableInp.checked = true;
    searchableChk.append(searchableInp, document.createTextNode('Add invisible searchable text layer to the PDF'));
    grid.append(el('div', { class: 'field' }, [el('label', { text: 'Pages' }), rangeInp]), el('div', { class: 'field' }, [el('label', { text: 'Resolution' }), dpiSel]), el('div', { class: 'field' }, [el('label', { text: 'Language' }), langSel]));
    modal.body.appendChild(grid);
    modal.body.appendChild(searchableChk);

    const progressWrap = el('div', { style: { marginTop: '12px' } });
    const label = el('div', { class: 'progress-label' }, [el('span', { text: 'Ready' }), el('span', { text: '' })]);
    const bar = el('div', { class: 'progress' }, el('div'));
    progressWrap.append(label, bar);
    modal.body.appendChild(progressWrap);

    const resultWrap = el('div', { style: { marginTop: '12px' } });
    modal.body.appendChild(resultWrap);

    let worker = null;
    let cancelled = false;

    const cancelBtn = el('button', { class: 'btn', text: 'Close', onclick: async () => {
      cancelled = true;
      if (worker) { try { await worker.terminate(); } catch (e) {} worker = null; }
      modal.close();
    } });
    modal.footer.appendChild(cancelBtn);
    const runBtn = el('button', { class: 'btn primary', onclick: run }, [svgIcon('ocr'), 'Run OCR']);
    modal.footer.appendChild(runBtn);

    async function run() {
      const pages = rangeInp.value.trim() ? parsePageRange(rangeInp.value, total) : Array.from({ length: total }, (_, i) => i + 1);
      if (!pages.length) { PDFE.toast('No pages in that range', 'warn'); return; }
      runBtn.disabled = true;
      cancelBtn.textContent = 'Cancel';
      cancelled = false;
      resultWrap.innerHTML = '';
      const scale = Number(dpiSel.value) || 2;
      const allText = [];
      const pageWords = {};
      try {
        label.firstChild.textContent = 'Loading OCR engine…';
        bar.firstChild.style.width = '2%';
        const base = baseUrl();
        await PDFE.loadLib('tesseract');
        worker = await Tesseract.createWorker(langSel.value, 1, {
          workerPath: base + 'vendor/tesseract-worker.min.js',
          corePath: base + 'vendor',
          langPath: base + 'vendor',
          gzip: true,
          logger: (m) => {
            if (cancelled) return;
            if (m.status === 'recognizing text') {
              const overall = ((currentPageIdx + (m.progress || 0)) / pages.length) * 100;
              bar.firstChild.style.width = Math.min(100, overall).toFixed(1) + '%';
              label.lastChild.textContent = Math.round(overall) + '%';
            } else if (m.status) {
              label.firstChild.textContent = 'Page ' + (currentPageIdx + 1) + ' of ' + pages.length + ' · ' + m.status + '…';
            }
          },
        });
        if (cancelled) { try { await worker.terminate(); } catch (e) {} worker = null; return; }
        const pdfjsDoc = await pdfjsLib.getDocument({ data: state.bytes.slice() }).promise;
        for (let k = 0; k < pages.length; k++) {
          if (cancelled) break;
          currentPageIdx = k;
          const p = pages[k];
          label.firstChild.textContent = `Recognizing page ${p} (${k + 1}/${pages.length})…`;
          const page = await pdfjsDoc.getPage(p);
          const vp = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(vp.width));
          canvas.height = Math.max(1, Math.floor(vp.height));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const { data } = await worker.recognize(canvas);
          if (cancelled) break;
          allText.push(`--- Page ${p} ---\n` + (data.text || '').trim());
          const words = [];
          const rawWords = data.words && data.words.length ? data.words : [];
          for (const w of rawWords) {
            const t = (w.text || '').trim();
            if (!t || !w.bbox) continue;
            if (w.confidence !== undefined && w.confidence < 25) continue;
            words.push({ text: t, bbox: w.bbox, confidence: w.confidence });
          }
          pageWords[p] = { words, scale, vpWidth: vp.width, vpHeight: vp.height };
        }
        try { pdfjsDoc.destroy(); } catch (e) {}
        try { await worker.terminate(); } catch (e) {}
        worker = null;
        if (cancelled) { label.firstChild.textContent = 'Cancelled'; return; }

        if (searchableInp.checked) {
          label.firstChild.textContent = 'Writing searchable text layer…';
          const { PDFDocument, beginText, endText, setFontAndSize, setTextMatrix, setCharacterSqueeze, setTextRenderingMode, showText, pushGraphicsState, popGraphicsState } = PDFLib;
          const doc = await PDFDocument.load(state.bytes.slice(), { ignoreEncryption: true });
          doc.registerFontkit(fontkit);
          const font = await doc.embedFont(PDFE.fonts.bytes.sans, { subset: true });
          const fm = (font.embedder && font.embedder.font) || null;
          const upm = (fm && fm.unitsPerEm) || 2048;
          const asc = fm && typeof fm.ascent === 'number' ? fm.ascent / upm : 0.928;
          const desc = fm && typeof fm.descent === 'number' ? fm.descent / upm : -0.236;
          const glyphH = Math.max(0.5, asc - desc);
          const pdfPages = doc.getPages();
          let wordCount = 0;
          for (const p of pages) {
            const info = pageWords[p];
            if (!info || !info.words.length) continue;
            const page = pdfPages[p - 1];
            if (!page) continue;
            const fontKey = page.node.newFontDictionary(font.name, font.ref);
            const ps = state.pageSizes[p - 1];
            const rot = ((ps.rotate % 360) + 360) % 360;
            const s = info.scale;
            const theta = rot * Math.PI / 180;
            const cos = Math.cos(theta), sin = Math.sin(theta);
            for (const w of info.words) {
              const { x0, y0, x1, y1 } = w.bbox;
              const cxPx = (x0 + x1) / 2, cyPx = (y0 + y1) / 2;
              const wPt = Math.max(1, (x1 - x0) / s);
              const hPt = Math.max(1, (y1 - y0) / s);
              let ux, uy;
              if (rot === 90) { ux = cyPx / s; uy = ps.h - cxPx / s; }
              else if (rot === 180) { ux = ps.w - cxPx / s; uy = ps.h - cyPx / s; }
              else if (rot === 270) { ux = ps.w - cyPx / s; uy = cxPx / s; }
              else { ux = cxPx / s; uy = cyPx / s; }
              const text = w.text.replace(/[^\x20-\x7E\u00A0-\u024F]/g, '');
              if (!text) continue;
              try {
                const size = Math.max(3, hPt / glyphH);
                const natW = font.widthOfTextAtSize(text, size);
                if (!natW) continue;
                const squeeze = Math.max(0.2, Math.min(6, wPt / natW));
                const cyT = ((asc + desc) / 2) * size;
                const ax = ux - (cos * (wPt / 2) - sin * cyT);
                const ay = (ps.h - uy) - (sin * (wPt / 2) + cos * cyT);
                page.pushOperators(
                  pushGraphicsState(),
                  beginText(),
                  setFontAndSize(fontKey, size),
                  setCharacterSqueeze(squeeze * 100),
                  setTextMatrix(cos, sin, -sin, cos, ax, ay),
                  setTextRenderingMode(3),
                  showText(font.encodeText(text)),
                  endText(),
                  popGraphicsState(),
                );
                wordCount++;
              } catch (e) {}
            }
          }
          const bytes = await doc.save({ useObjectStreams: true });
          await PDFE.applyBytes(bytes, { label: 'OCR', keepAnnotations: true });
          state.ocrText = allText.join('\n\n');
          resultWrap.innerHTML = '';
          resultWrap.appendChild(el('div', { class: 'callout-info ok', style: { marginBottom: '10px' } }, [svgIcon('check'), el('span', { text: `OCR complete — ${wordCount} words added as an invisible text layer across ${pages.length} page${pages.length === 1 ? '' : 's'}. Try searching or selecting text on the page.` })]));
        } else {
          state.ocrText = allText.join('\n\n');
          resultWrap.innerHTML = '';
          resultWrap.appendChild(el('div', { class: 'callout-info ok', style: { marginBottom: '10px' } }, [svgIcon('check'), el('span', { text: `OCR complete — text extracted from ${pages.length} page${pages.length === 1 ? '' : 's'}.` })]));
        }
        bar.firstChild.style.width = '100%';
        label.firstChild.textContent = 'Done';
        label.lastChild.textContent = '100%';
        const textBox = el('div', { class: 'ocr-text', text: state.ocrText || '(no text recognized)' });
        resultWrap.appendChild(textBox);
        const actions = el('div', { class: 'prop-actions', style: { marginTop: '8px' } });
        actions.appendChild(el('button', { class: 'btn sm', onclick: () => { navigator.clipboard && navigator.clipboard.writeText(state.ocrText || '').then(() => PDFE.toast('OCR text copied')); } }, [svgIcon('copy'), 'Copy text']));
        actions.appendChild(el('button', { class: 'btn sm', onclick: () => PDFE.translate.open(state.ocrText || '', { autoRun: true }) }, [svgIcon('translate'), 'Translate']));
        actions.appendChild(el('button', { class: 'btn sm', onclick: () => PDFE.downloadBlob(new Blob([state.ocrText || ''], { type: 'text/plain' }), state.name.replace(/\.pdf$/i, '') + '-ocr.txt') }, [svgIcon('save'), 'Download .txt']));
        resultWrap.appendChild(actions);
        cancelBtn.textContent = 'Close';
      } catch (e) {
        console.error('OCR failed', e);
        if (worker) { try { await worker.terminate(); } catch (err) {} worker = null; }
        label.firstChild.textContent = 'OCR failed';
        resultWrap.innerHTML = '';
        resultWrap.appendChild(el('div', { class: 'callout-info warn' }, [svgIcon('info'), el('span', { text: 'OCR failed: ' + ((e && e.message) || String(e)) + '. Make sure the app is served from server.py (not opened as a file) so the OCR worker and language data can load.' })]));
        cancelBtn.textContent = 'Close';
      } finally {
        runBtn.disabled = false;
      }
    }
    let currentPageIdx = 0;
    if (opts && opts.autoStart) setTimeout(run, 100);
  }

  /* ---------- Reusable page OCR (used by Translate for image-only pages) ---------- */
  let sharedWorker = null;
  let sharedLang = '';

  async function getSharedWorker(lang, onLog) {
    if (sharedWorker && sharedLang === lang) return sharedWorker;
    if (sharedWorker) { try { await sharedWorker.terminate(); } catch (e) {} sharedWorker = null; }
    const base = baseUrl();
    await PDFE.loadLib('tesseract');
    sharedWorker = await Tesseract.createWorker(lang, 1, {
      workerPath: base + 'vendor/tesseract-worker.min.js',
      corePath: base + 'vendor',
      langPath: base + 'vendor',
      gzip: true,
      logger: onLog || (() => {}),
    });
    sharedLang = lang;
    return sharedWorker;
  }

  async function recognizePage(pageNum, opts) {
    opts = opts || {};
    if (!state.bytes) throw new Error('Open a PDF first');
    const scale = opts.scale || 2;
    const lang = opts.lang || 'eng';
    const worker = await getSharedWorker(lang, opts.onLog);
    const pdfjsDoc = await pdfjsLib.getDocument({ data: state.bytes.slice() }).promise;
    try {
      const page = await pdfjsDoc.getPage(pageNum);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const { data } = await worker.recognize(canvas);
      const words = [];
      for (const w of (data.words || [])) {
        const t = (w.text || '').trim();
        if (!t || !w.bbox) continue;
        if (w.confidence !== undefined && w.confidence < 25) continue;
        words.push({ text: t, bbox: w.bbox, confidence: w.confidence });
      }
      return { text: (data.text || '').trim(), words, scale, vpWidth: vp.width, vpHeight: vp.height };
    } finally {
      try { pdfjsDoc.destroy(); } catch (e) {}
    }
  }

  /* ---------- Scan to PDF ---------- */
  function otsuThreshold(data) {
    const hist = new Array(256).fill(0);
    for (let i = 0; i < data.length; i += 4) {
      const g = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      hist[g]++;
    }
    const total = data.length / 4;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, max = 0, thresh = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > max) { max = between; thresh = t; }
    }
    return thresh;
  }

  function applyScanFilter(canvas, mode) {
    if (!mode || mode === 'color') return;
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    if (mode === 'bw') {
      const th = otsuThreshold(d);
      for (let i = 0; i < d.length; i += 4) {
        const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const v = g > th ? 255 : 0;
        d[i] = d[i + 1] = d[i + 2] = v;
      }
    } else if (mode === 'gray') {
      for (let i = 0; i < d.length; i += 4) {
        const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        d[i] = d[i + 1] = d[i + 2] = g;
      }
    } else if (mode === 'enhance') {
      const contrast = 1.28, brightness = 10;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = clamp((d[i] - 128) * contrast + 128 + brightness, 0, 255);
        d[i + 1] = clamp((d[i + 1] - 128) * contrast + 128 + brightness, 0, 255);
        d[i + 2] = clamp((d[i + 2] - 128) * contrast + 128 + brightness, 0, 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function blobToDataURL(blob) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.readAsDataURL(blob);
    });
  }

  function openScan() {
    const modal = PDFE.ui.modal({ title: 'Scan to PDF', subtitle: 'Capture paper documents with your camera, your phone, or import from a scanner.', icon: 'scan', width: 'wide' });
    const captured = [];
    let stream = null;
    let captureSSE = null;
    let captureId = null;
    let activeTab = 'camera';
    let filterMode = 'enhance';

    const tabs = PDFE.ui.tabs([
      { id: 'camera', label: 'Camera', icon: 'camera' },
      { id: 'phone', label: 'Phone Camera', icon: 'phone' },
      { id: 'import', label: 'Scanner / Files', icon: 'open' },
    ], 'camera');
    modal.body.appendChild(tabs.el);

    /* --- Camera pane --- */
    const camPane = el('div');
    const preview = el('div', { class: 'camera-preview' });
    const video = el('video', { playsinline: true, autoplay: true, muted: true });
    const camPlaceholder = el('div', { class: 'cam-placeholder', text: 'Camera preview will appear here. Click “Start camera”.' });
    preview.append(video, camPlaceholder);
    camPane.appendChild(preview);
    const camControls = el('div', { class: 'prop-actions', style: { marginTop: '10px' } });
    const startCamBtn = el('button', { class: 'btn sm', onclick: startCamera }, [svgIcon('camera'), 'Start camera']);
    const captureBtn = el('button', { class: 'btn sm primary', onclick: captureFrame, disabled: true }, [svgIcon('scan'), 'Capture page']);
    camControls.append(startCamBtn, captureBtn);
    camPane.appendChild(camControls);
    camPane.appendChild(el('div', { class: 'prop-hint', style: { marginTop: '6px' }, text: 'Hold the page flat and fill the frame. Capture as many pages as you like, then click “Create PDF”.' }));

    async function startCamera() {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Camera API not available');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
        video.srcObject = stream;
        await video.play().catch(() => {});
        camPlaceholder.style.display = 'none';
        captureBtn.disabled = false;
        startCamBtn.textContent = 'Restart camera';
      } catch (e) {
        camPlaceholder.textContent = 'Camera unavailable: ' + e.message + '. Use the Phone Camera or Scanner / Files tab instead.';
        camPlaceholder.style.display = '';
      }
    }
    function stopCamera() {
      if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
      video.srcObject = null;
      captureBtn.disabled = true;
    }
    function captureFrame() {
      if (!video.videoWidth) { PDFE.toast('Camera is not ready yet', 'warn'); return; }
      const maxSide = 2200;
      let w = video.videoWidth, h = video.videoHeight;
      if (Math.max(w, h) > maxSide) { const k = maxSide / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(video, 0, 0, w, h);
      applyScanFilter(c, filterMode);
      addCaptured(c.toDataURL('image/jpeg', 0.9), w, h);
    }

    /* --- Phone pane --- */
    const phonePane = el('div');
    const phoneInfo = el('div', { class: 'callout-info', style: { marginBottom: '12px' } }, [svgIcon('info'), el('span', { text: 'Scan the QR code with your phone camera. Photos you take on the phone appear here instantly — no app needed.' })]);
    phonePane.appendChild(phoneInfo);
    const phoneBody = el('div', { style: { display: 'grid', gridTemplateColumns: '220px 1fr', gap: '16px', alignItems: 'start' } });
    const qrWrap = el('div', { class: 'qr-wrap' }, el('div', { class: 'spinner' }));
    const phoneRight = el('div');
    const phoneStatus = el('div', { style: { fontWeight: '600', marginBottom: '8px' }, text: 'Starting phone pairing…' });
    phoneRight.appendChild(phoneStatus);
    const linkBox = el('div', { class: 'link-box', style: { marginBottom: '8px' } });
    const linkInp = el('input', { type: 'text', readonly: true, placeholder: 'Waiting for server…' });
    const copyBtn = el('button', { class: 'btn sm', onclick: () => { linkInp.select(); navigator.clipboard && navigator.clipboard.writeText(linkInp.value).then(() => PDFE.toast('Link copied')); } }, [svgIcon('copy'), 'Copy']);
    linkBox.append(linkInp, copyBtn);
    phoneRight.appendChild(linkBox);
    phoneRight.appendChild(el('div', { class: 'prop-hint', text: 'The phone must be on the same Wi-Fi network as this computer. If the QR link uses localhost, restart with --lan so the server listens on your network.' }));
    phoneBody.append(qrWrap, phoneRight);
    phonePane.appendChild(phoneBody);

    async function startPhonePairing() {
      if (!PDFE.api.online) {
        qrWrap.innerHTML = '';
        qrWrap.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--muted)', textAlign: 'center' }, text: 'Phone pairing needs the local server. Run “python server.py” and reload.' }));
        phoneStatus.textContent = 'Server offline';
        return;
      }
      try {
        const res = await PDFE.api.createCapture();
        captureId = res.id;
        let origin = location.origin;
        const info = PDFE.api.info || await PDFE.api.detect();
        if (info && info.lan && info.lan.length && /localhost|127\.0\.0\.1/.test(location.hostname)) {
          origin = 'http://' + info.lan[0] + ':' + (location.port || '80');
        }
        const url = origin + '/capture/' + captureId;
        linkInp.value = url;
        qrWrap.innerHTML = '';
        try {
          await PDFE.loadLib('qrcode');
          const qr = qrcode(0, 'M');
          qr.addData(url);
          qr.make();
          qrWrap.innerHTML = qr.createSvgTag(5, 4);
          const svg = qrWrap.querySelector('svg');
          if (svg) { svg.style.width = '190px'; svg.style.height = '190px'; svg.style.display = 'block'; }
        } catch (e) {
          qrWrap.appendChild(el('div', { style: { fontSize: '11px', wordBreak: 'break-all' }, text: url }));
        }
        qrWrap.appendChild(el('div', { style: { fontSize: '11px', color: 'var(--muted)' }, text: 'Scan with your phone' }));
        phoneStatus.textContent = 'Waiting for photos from your phone…';
        captureSSE = PDFE.api.subscribe('captures', captureId, {
          image: async (data) => {
            try {
              const r = await fetch('/api/captures/' + captureId + '/images/' + data.id);
              const blob = await r.blob();
              const dataURL = await blobToDataURL(blob);
              const img = await PDFE.loadImage(dataURL);
              addCaptured(dataURL, img.naturalWidth, img.naturalHeight);
              phoneStatus.textContent = `Received ${captured.length} page${captured.length === 1 ? '' : 's'} from phone`;
            } catch (e) { console.warn('capture image failed', e); }
          },
        });
      } catch (e) {
        qrWrap.innerHTML = '';
        phoneStatus.textContent = 'Could not start pairing: ' + e.message;
      }
    }

    /* --- Import pane --- */
    const importPane = el('div');
    importPane.appendChild(el('div', { class: 'callout-info', style: { marginBottom: '12px' } }, [svgIcon('info'), el('span', { text: 'Connect a scanner: use your scanner’s software to scan to a folder (or save as PDF), then import the scanned images or PDF here. You can also pick photos taken with any camera.' })]));
    const importDrop = el('div', { class: 'dropzone' }, [svgIcon('scan'), el('div', { html: '<b>Import scanned images or PDFs</b> or click to browse' }), el('div', { style: { fontSize: '11.5px', marginTop: '4px' }, text: 'JPG, PNG, WebP, BMP, PDF — each page becomes a scan page' })]);
    const importInput = el('input', { type: 'file', multiple: true, hidden: true, accept: 'image/*,.pdf,application/pdf' });
    importDrop.addEventListener('click', () => importInput.click());
    importDrop.addEventListener('dragover', (e) => { e.preventDefault(); importDrop.classList.add('drag'); });
    importDrop.addEventListener('dragleave', () => importDrop.classList.remove('drag'));
    importDrop.addEventListener('drop', (e) => { e.preventDefault(); importDrop.classList.remove('drag'); importFiles(e.dataTransfer.files); });
    importInput.addEventListener('change', () => { importFiles(importInput.files); importInput.value = ''; });
    importPane.appendChild(importDrop);
    importPane.appendChild(importInput);

    async function importFiles(fileList) {
      for (const file of Array.from(fileList || [])) {
        try {
          if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
            const bytes = new Uint8Array(await PDFE.readFileAsArrayBuffer(file));
            const doc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
            for (let p = 1; p <= doc.numPages; p++) {
              const page = await doc.getPage(p);
              const vp = page.getViewport({ scale: 1.6 });
              const c = document.createElement('canvas');
              c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
              const ctx = c.getContext('2d');
              ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
              await page.render({ canvasContext: ctx, viewport: vp }).promise;
              applyScanFilter(c, filterMode);
              addCaptured(c.toDataURL('image/jpeg', 0.9), c.width, c.height);
            }
            try { doc.destroy(); } catch (e) {}
          } else {
            const dataURL = await PDFE.readFileAsDataURL(file);
            const img = await PDFE.loadImage(dataURL);
            const maxSide = 2200;
            let w = img.naturalWidth, h = img.naturalHeight;
            if (Math.max(w, h) > maxSide) { const k = maxSide / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
            const c = document.createElement('canvas');
            c.width = w; c.height = h;
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            applyScanFilter(c, filterMode);
            addCaptured(c.toDataURL('image/jpeg', 0.9), w, h);
          }
        } catch (e) {
          PDFE.toast('Could not import ' + file.name + ': ' + e.message, 'error');
        }
      }
    }

    /* --- Shared captured list & options --- */
    const listSection = el('div', { style: { marginTop: '14px' } });
    const listHead = el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' } });
    const listTitle = el('div', { style: { fontWeight: '700', fontSize: '12.5px' }, text: 'Captured pages (0)' });
    listHead.appendChild(listTitle);
    const filterRow = el('div', { class: 'field-row', style: { maxWidth: '320px' } });
    const filterSel = el('select', { title: 'Image enhancement' });
    [['enhance', 'Enhance (contrast)'], ['color', 'Color'], ['gray', 'Grayscale'], ['bw', 'Black & white']].forEach(([v, t]) => filterSel.appendChild(el('option', { value: v, text: t })));
    filterSel.value = filterMode;
    filterSel.addEventListener('change', () => { filterMode = filterSel.value; });
    filterRow.append(el('span', { style: { fontSize: '11.5px', color: 'var(--muted)', flex: '0 0 auto' }, text: 'Filter for new captures:' }), filterSel);
    listHead.appendChild(filterRow);
    listSection.appendChild(listHead);
    const thumbs = el('div', { class: 'scan-thumbs' });
    listSection.appendChild(thumbs);
    modal.body.appendChild(listSection);

    const optsRow = el('div', { class: 'grid-2', style: { marginTop: '12px' } });
    const pageSizeSel = el('select');
    [['a4', 'A4 page (fit image)'], ['letter', 'US Letter page (fit image)'], ['auto', 'Page matches image size']].forEach(([v, t]) => pageSizeSel.appendChild(el('option', { value: v, text: t })));
    optsRow.append(el('div', { class: 'field', style: { marginBottom: '0' } }, [el('label', { text: 'Output page size' }), pageSizeSel]));
    modal.body.appendChild(optsRow);

    function addCaptured(dataURL, w, h) {
      captured.push({ id: PDFE.uid('scan'), dataURL, w, h });
      renderCaptured();
    }
    function renderCaptured() {
      listTitle.textContent = `Captured pages (${captured.length})`;
      thumbs.innerHTML = '';
      captured.forEach((c, i) => {
        const t = el('div', { class: 'scan-thumb' });
        t.appendChild(el('img', { src: c.dataURL, alt: 'Page ' + (i + 1) }));
        t.appendChild(el('span', { class: 'st-num', text: String(i + 1) }));
        t.appendChild(el('button', { title: 'Remove', onclick: () => { captured.splice(i, 1); renderCaptured(); } }, svgIcon('close')));
        thumbs.appendChild(t);
      });
      if (!captured.length) thumbs.appendChild(el('div', { class: 'empty-note', text: 'No pages captured yet.' }));
      createBtn.disabled = !captured.length;
    }

    tabs.addPane('camera', camPane);
    tabs.addPane('phone', phonePane);
    tabs.addPane('import', importPane);
    tabs.onChange((id) => {
      activeTab = id;
      if (id === 'camera') { if (!stream) startCamera(); }
      else stopCamera();
      if (id === 'phone' && !captureId) startPhonePairing();
    });

    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: () => { cleanup(); modal.close(); } }));
    const createBtn = el('button', { class: 'btn primary', disabled: true, onclick: async () => {
      if (!captured.length) return;
      PDFE.busy(true, 'Building scanned PDF…');
      try {
        const { PDFDocument } = PDFLib;
        const doc = await PDFDocument.create();
        for (const c of captured) {
          const { bytes, mime } = PDFE.dataURLToBytes(c.dataURL);
          const img = mime.includes('png') ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
          if (pageSizeSel.value === 'auto') {
            const pw = c.w * 0.75, ph = c.h * 0.75;
            const page = doc.addPage([pw, ph]);
            page.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
          } else {
            const ps = PDFE.create.PAGE_SIZES[pageSizeSel.value] || PDFE.create.PAGE_SIZES.a4;
            const page = doc.addPage([ps.w, ps.h]);
            const margin = 14;
            const k = Math.min((ps.w - margin * 2) / img.width, (ps.h - margin * 2) / img.height);
            const dw = img.width * k, dh = img.height * k;
            page.drawImage(img, { x: (ps.w - dw) / 2, y: (ps.h - dh) / 2, width: dw, height: dh });
          }
        }
        const bytes = await doc.save({ useObjectStreams: true });
        cleanup();
        modal.close();
        await PDFE.loadBytes(bytes, 'Scan.pdf');
        PDFE.toast(`Scanned PDF created — ${captured.length} page${captured.length === 1 ? '' : 's'}`);
      } catch (e) {
        console.error(e);
        PDFE.toast('Could not create scanned PDF: ' + e.message, 'error');
      } finally {
        PDFE.busy(false);
      }
    } }, [svgIcon('check'), 'Create PDF']);
    modal.footer.appendChild(createBtn);

    function cleanup() {
      stopCamera();
      if (captureSSE) { try { captureSSE.close(); } catch (e) {} captureSSE = null; }
    }
    const origClose = modal.close;
    modal.close = () => { cleanup(); origClose(); };
    renderCaptured();
    setTimeout(() => { if (activeTab === 'camera') startCamera(); }, 80);
  }

  PDFE.ocr = { open: openOcr, openScan, recognizePage };
})();
