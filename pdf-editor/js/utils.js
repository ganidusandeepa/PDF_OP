/* PDF Studio — shared utilities */
(function () {
  'use strict';
  const PDFE = window.PDFE = window.PDFE || {};

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else if (k === 'html') node.innerHTML = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, v);
      }
    }
    if (children !== undefined && children !== null) {
      const list = Array.isArray(children) ? children : [children];
      for (const c of list) {
        if (c === null || c === undefined || c === false) continue;
        node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
      }
    }
    return node;
  }

  function svgIcon(name, cls) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    if (cls) s.setAttribute('class', cls);
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', '#i-' + name);
    s.appendChild(u);
    return s;
  }

  let counter = 0;
  function uid(prefix) {
    counter++;
    return (prefix || 'a') + '_' + Date.now().toString(36) + '_' + counter.toString(36) + Math.random().toString(36).slice(2, 6);
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const round = (v, d = 2) => Math.round(v * Math.pow(10, d)) / Math.pow(10, d);

  function debounce(fn, ms) {
    let t;
    const wrapped = function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
    wrapped.cancel = () => clearTimeout(t);
    return wrapped;
  }

  function deepClone(obj) {
    if (obj === null || typeof obj !== 'object') return obj;
    try { return structuredClone(obj); } catch (e) { return JSON.parse(JSON.stringify(obj)); }
  }

  function fmtBytes(n) {
    if (n === null || n === undefined || isNaN(n)) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function fmtDate(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
  function fmtTime(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function fmtClock(ts) {
    if (!ts) return '—';
    return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function downloadBlob(blob, name) {
    const android = window.PDFStudioAndroid;
    if (android && android.saveBase64) {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const result = String(reader.result || '');
          const comma = result.indexOf(',');
          android.saveBase64(name || 'download', blob.type || 'application/octet-stream', comma >= 0 ? result.slice(comma + 1) : result);
        } catch (e) {
          console.error('Android save failed', e);
          PDFE.toast('Could not save file', 'error');
        }
      };
      reader.onerror = () => PDFE.toast('Could not read file for saving', 'error');
      reader.readAsDataURL(blob);
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name || 'download';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  function downloadBytes(bytes, name, mime) {
    downloadBlob(new Blob([bytes], { type: mime || 'application/octet-stream' }), name);
  }

  function readFileAsArrayBuffer(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error || new Error('read failed'));
      r.readAsArrayBuffer(file);
    });
  }
  function readFileAsDataURL(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error || new Error('read failed'));
      r.readAsDataURL(file);
    });
  }
  function readFileAsText(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error || new Error('read failed'));
      r.readAsText(file);
    });
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function dataURLToBytes(dataURL) {
    const [head, b64] = dataURL.split(',');
    const mime = (head.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
    return { bytes: base64ToBytes(b64), mime };
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((res, rej) => {
      canvas.toBlob(b => b ? res(b) : rej(new Error('canvas encode failed')), type || 'image/png', quality);
    });
  }
  function canvasToDataURL(canvas, type, quality) {
    return canvas.toDataURL(type || 'image/png', quality);
  }
  function loadImage(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('image failed to load'));
      img.src = src;
    });
  }

  function hexToRgb01(hex) {
    let h = String(hex || '#000000').replace('#', '').trim();
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    if (h.length !== 6) h = '000000';
    return {
      r: parseInt(h.slice(0, 2), 16) / 255,
      g: parseInt(h.slice(2, 4), 16) / 255,
      b: parseInt(h.slice(4, 6), 16) / 255,
    };
  }
  function hexToRgba(hex, alpha) {
    const c = hexToRgb01(hex);
    return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${alpha})`;
  }
  function rgb01ToHex(r, g, b) {
    const to = v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
    return '#' + to(r) + to(g) + to(b);
  }

  function rectsIntersect(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }
  function intersectRect(a, b) {
    const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    if (x2 <= x1 || y2 <= y1) return null;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  function unionRects(rects) {
    if (!rects || !rects.length) return null;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const r of rects) {
      x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y);
      x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h);
    }
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  function pointInRect(px, py, r) {
    return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
  }

  function normalizeUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (/^(https?:|mailto:|tel:)/i.test(u)) return u;
    if (/^www\./i.test(u)) return 'https://' + u;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u)) return 'mailto:' + u;
    return 'https://' + u;
  }

  function parsePageRange(str, total) {
    const out = [];
    const seen = new Set();
    String(str || '').split(',').forEach(part => {
      part = part.trim();
      if (!part) return;
      const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (m) {
        let a = parseInt(m[1], 10), b = parseInt(m[2], 10);
        if (a > b) [a, b] = [b, a];
        for (let i = a; i <= b; i++) if (i >= 1 && i <= total && !seen.has(i)) { seen.add(i); out.push(i); }
      } else if (/^\d+$/.test(part)) {
        const n = parseInt(part, 10);
        if (n >= 1 && n <= total && !seen.has(n)) { seen.add(n); out.push(n); }
      }
    });
    return out.sort((a, b) => a - b);
  }

  /* ---------- Fonts ---------- */
  const FONT_FILES = {
    sans: 'vendor/DejaVuSans.ttf',
    sansBold: 'vendor/DejaVuSans-Bold.ttf',
    serif: 'vendor/DejaVuSerif.ttf',
    serifBold: 'vendor/DejaVuSerif-Bold.ttf',
    mono: 'vendor/DejaVuSansMono.ttf',
    monoBold: 'vendor/DejaVuSansMono-Bold.ttf',
  };
  const FONT_CSS = {
    sans: "'DejaVu Sans', 'Segoe UI', Arial, sans-serif",
    serif: "'DejaVu Serif', Georgia, 'Times New Roman', serif",
    mono: "'DejaVu Sans Mono', Consolas, monospace",
  };
  const fonts = {
    bytes: {},
    loaded: false,
    async load() {
      if (this.loaded) return;
      const entries = Object.entries(FONT_FILES);
      const results = await Promise.allSettled(entries.map(async ([k, url]) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error('font ' + k);
        return [k, await res.arrayBuffer()];
      }));
      for (const r of results) if (r.status === 'fulfilled') this.bytes[r.value[0]] = r.value[1];
      this.loaded = true;
      try { await document.fonts.ready; } catch (e) {}
    },
    key(family, bold) {
      if (family === 'serif') return bold ? 'serifBold' : 'serif';
      if (family === 'mono') return bold ? 'monoBold' : 'mono';
      return bold ? 'sansBold' : 'sans';
    },
    css(family, bold) {
      const base = FONT_CSS[family] || FONT_CSS.sans;
      return base;
    },
    measure(text, family, size, bold) {
      if (!this._ctx) {
        this._canvas = document.createElement('canvas');
        this._ctx = this._canvas.getContext('2d');
      }
      const css = FONT_CSS[family] || FONT_CSS.sans;
      this._ctx.font = `${bold ? '700 ' : ''}${size}px ${css}`;
      return this._ctx.measureText(text).width;
    },
    wrap(text, maxWidth, family, size, bold) {
      const lines = [];
      const paragraphs = String(text == null ? '' : text).split('\n');
      for (const para of paragraphs) {
        if (para === '') { lines.push(''); continue; }
        const words = para.split(/(\s+)/);
        let line = '';
        for (const w of words) {
          const test = line + w;
          if (line && this.measure(test, family, size, bold) > maxWidth) {
            lines.push(line.replace(/\s+$/, ''));
            line = w.replace(/^\s+/, '');
            if (this.measure(line, family, size, bold) > maxWidth && line.length > 1) {
              let chunk = '';
              for (const ch of line) {
                if (chunk && this.measure(chunk + ch, family, size, bold) > maxWidth) {
                  lines.push(chunk); chunk = ch;
                } else chunk += ch;
              }
              line = chunk;
            }
          } else {
            line = test;
          }
        }
        lines.push(line.replace(/\s+$/, ''));
      }
      return lines.length ? lines : [''];
    },
  };

  /* ---------- Toasts ---------- */
  function toast(message, type, ms) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const iconName = type === 'error' ? 'close' : type === 'warn' ? 'info' : 'check';
    const node = el('div', { class: 'toast ' + (type || 'ok') }, [svgIcon(iconName), el('span', { text: message })]);
    root.appendChild(node);
    setTimeout(() => {
      node.style.transition = 'opacity .25s, transform .25s';
      node.style.opacity = '0';
      node.style.transform = 'translateY(6px)';
      setTimeout(() => node.remove(), 260);
    }, ms || 3200);
  }

  function busy(flag, text) {
    let overlay = document.getElementById('busy-overlay');
    if (!flag) { if (overlay) overlay.remove(); return; }
    if (!overlay) {
      overlay = el('div', { id: 'busy-overlay', style: { position: 'fixed', inset: '0', zIndex: '300', background: 'rgba(15,23,42,.45)', display: 'grid', placeItems: 'center', backdropFilter: 'blur(2px)' } });
      overlay.appendChild(el('div', { style: { background: '#fff', borderRadius: '14px', padding: '22px 28px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', boxShadow: 'var(--shadow-lg)', minWidth: '200px' } }, [
        el('div', { class: 'spinner' }),
        el('div', { id: 'busy-text', style: { fontSize: '13px', fontWeight: '600', color: 'var(--ink)' }, text: text || 'Working…' }),
      ]));
      document.body.appendChild(overlay);
    } else if (text) {
      const t = document.getElementById('busy-text');
      if (t) t.textContent = text;
    }
  }

  PDFE.$ = $; PDFE.$$ = $$; PDFE.el = el; PDFE.svgIcon = svgIcon;
  PDFE.uid = uid; PDFE.clamp = clamp; PDFE.round = round; PDFE.debounce = debounce; PDFE.deepClone = deepClone;
  PDFE.fmtBytes = fmtBytes; PDFE.fmtDate = fmtDate; PDFE.fmtTime = fmtTime; PDFE.fmtClock = fmtClock;
  PDFE.escapeHtml = escapeHtml;
  PDFE.downloadBlob = downloadBlob; PDFE.downloadBytes = downloadBytes;
  PDFE.readFileAsArrayBuffer = readFileAsArrayBuffer; PDFE.readFileAsDataURL = readFileAsDataURL; PDFE.readFileAsText = readFileAsText;
  PDFE.bytesToBase64 = bytesToBase64; PDFE.base64ToBytes = base64ToBytes; PDFE.dataURLToBytes = dataURLToBytes;
  PDFE.canvasToBlob = canvasToBlob; PDFE.canvasToDataURL = canvasToDataURL; PDFE.loadImage = loadImage;
  PDFE.hexToRgb01 = hexToRgb01; PDFE.hexToRgba = hexToRgba; PDFE.rgb01ToHex = rgb01ToHex;
  PDFE.rectsIntersect = rectsIntersect; PDFE.intersectRect = intersectRect; PDFE.unionRects = unionRects; PDFE.pointInRect = pointInRect;
  PDFE.normalizeUrl = normalizeUrl; PDFE.parsePageRange = parsePageRange;
  const LIB_SRC = {
    xlsx: 'vendor/xlsx.full.min.js',
    mammoth: 'vendor/mammoth.browser.min.js',
    docx: 'vendor/docx.umd.js',
    pptxgen: 'vendor/pptxgen.bundle.js',
    html2canvas: 'vendor/html2canvas.min.js',
    tesseract: 'vendor/tesseract.min.js',
    qrcode: 'vendor/qrcode.min.js',
  };
  const libPromises = {};
  function loadLib(name) {
    if (libPromises[name]) return libPromises[name];
    const src = LIB_SRC[name];
    if (!src) return Promise.reject(new Error('Unknown library: ' + name));
    libPromises[name] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = new URL(src, document.baseURI).href;
      s.async = true;
      s.onload = () => resolve(true);
      s.onerror = () => { delete libPromises[name]; reject(new Error('Could not load ' + name)); };
      document.head.appendChild(s);
    });
    return libPromises[name];
  }
  PDFE.loadLib = loadLib;
  PDFE.fonts = fonts; PDFE.toast = toast; PDFE.busy = busy;
})();
