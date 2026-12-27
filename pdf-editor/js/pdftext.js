/* PDF Studio — PDF content-stream analysis and in-place element editing (text & images) */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const state = PDFE.state;

  /* ---------- byte / string helpers ---------- */
  function bytesToLatin1(bytes) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return s;
  }
  function latin1ToBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
    return out;
  }
  function hexToBytes(hex) {
    const clean = hex.replace(/[^0-9a-fA-F]/g, '');
    const out = new Uint8Array(Math.floor(clean.length / 2));
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
    return out;
  }
  function literalToBytes(s) {
    const out = [];
    let i = 1;
    const n = s.length - 1;
    while (i < n) {
      let c = s.charCodeAt(i++);
      if (c === 92) {
        const e = s.charCodeAt(i++);
        if (e === 110) out.push(10);
        else if (e === 114) out.push(13);
        else if (e === 116) out.push(9);
        else if (e === 98) out.push(8);
        else if (e === 102) out.push(12);
        else if (e === 40 || e === 41 || e === 92) out.push(e);
        else if (e === 13) { if (s.charCodeAt(i) === 10) i++; }
        else if (e === 10) { /* line continuation */ }
        else if (e >= 48 && e <= 55) {
          let oct = e - 48;
          for (let k = 0; k < 2; k++) {
            const d = s.charCodeAt(i);
            if (d >= 48 && d <= 55) { oct = oct * 8 + (d - 48); i++; } else break;
          }
          out.push(oct & 0xff);
        } else out.push(e & 0xff);
      } else out.push(c & 0xff);
    }
    return new Uint8Array(out);
  }

  /* ---------- content stream tokenizer ---------- */
  function isWS(c) { return c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32; }
  function isDelim(c) { return c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37; }
  function isRegular(c) { return !isWS(c) && !isDelim(c); }

  function skipLiteral(s, i) {
    let depth = 0;
    const n = s.length;
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 92) { i += 2; continue; }
      if (c === 40) depth++;
      else if (c === 41) { depth--; if (depth === 0) return i + 1; }
      i++;
    }
    return i;
  }
  function skipDict(s, i) {
    let depth = 0;
    const n = s.length;
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 40) { i = skipLiteral(s, i); continue; }
      if (c === 60 && s.charCodeAt(i + 1) === 60) { depth++; i += 2; continue; }
      if (c === 62 && s.charCodeAt(i + 1) === 62) { depth--; i += 2; if (depth <= 0) return i; continue; }
      if (c === 37) { while (i < n && s.charCodeAt(i) !== 10 && s.charCodeAt(i) !== 13) i++; continue; }
      i++;
    }
    return i;
  }
  function skipArray(s, i) {
    let depth = 0;
    const n = s.length;
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 40) { i = skipLiteral(s, i); continue; }
      if (c === 60) {
        if (s.charCodeAt(i + 1) === 60) { i = skipDict(s, i); continue; }
        i++;
        while (i < n && s.charCodeAt(i) !== 62) i++;
        if (i < n) i++;
        continue;
      }
      if (c === 91) depth++;
      else if (c === 93) { depth--; if (depth === 0) return i + 1; }
      i++;
    }
    return i;
  }

  function parseContentStream(str) {
    const ops = [];
    const n = str.length;
    let i = 0;
    let operands = [];
    let opStart = -1;
    function pushOp(op, start, end) { ops.push({ op, operands, start, end }); operands = []; opStart = -1; }
    while (i < n) {
      const c = str.charCodeAt(i);
      if (isWS(c)) { i++; continue; }
      if (c === 37) { while (i < n && str.charCodeAt(i) !== 10 && str.charCodeAt(i) !== 13) i++; continue; }
      if (opStart < 0) opStart = i;
      if (c === 40) { const start = i; i = skipLiteral(str, i); operands.push({ type: 'str', start, end: i }); continue; }
      if (c === 60) {
        if (str.charCodeAt(i + 1) === 60) { const start = i; i = skipDict(str, i); operands.push({ type: 'dict', start, end: i }); continue; }
        const start = i; i++;
        while (i < n && str.charCodeAt(i) !== 62) i++;
        if (i < n) i++;
        operands.push({ type: 'hex', start, end: i });
        continue;
      }
      if (c === 91) { const start = i; i = skipArray(str, i); operands.push({ type: 'arr', start, end: i }); continue; }
      if (c === 47) {
        const start = i; i++;
        while (i < n && isRegular(str.charCodeAt(i))) i++;
        operands.push({ type: 'name', value: str.slice(start + 1, i), start, end: i });
        continue;
      }
      if (c === 93 || c === 62 || c === 41 || c === 123 || c === 125) { i++; continue; }
      const start = i;
      while (i < n && isRegular(str.charCodeAt(i))) i++;
      const word = str.slice(start, i);
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { operands.push({ type: 'num', value: parseFloat(word), start, end: i }); continue; }
      if (word === 'true' || word === 'false' || word === 'null') { operands.push({ type: 'bool', value: word, start, end: i }); continue; }
      if (word === 'BI') {
        let j = i;
        while (j < n) {
          while (j < n && isWS(str.charCodeAt(j))) j++;
          if (str.startsWith('ID', j) && (j + 2 >= n || isWS(str.charCodeAt(j + 2)))) { j += 2; break; }
          const cj = str.charCodeAt(j);
          if (cj === 40) { j = skipLiteral(str, j); continue; }
          if (cj === 60) {
            if (str.charCodeAt(j + 1) === 60) { j = skipDict(str, j); continue; }
            j++; while (j < n && str.charCodeAt(j) !== 62) j++; if (j < n) j++; continue;
          }
          if (cj === 91) { j = skipArray(str, j); continue; }
          if (cj === 47) { j++; while (j < n && isRegular(str.charCodeAt(j))) j++; continue; }
          const before = j;
          while (j < n && isRegular(str.charCodeAt(j))) j++;
          if (j === before) j++;
        }
        if (j < n && isWS(str.charCodeAt(j))) j++;
        let k = j;
        while (k < n - 1) {
          if (str.charCodeAt(k) === 69 && str.charCodeAt(k + 1) === 73 && (k === 0 || isWS(str.charCodeAt(k - 1))) && (k + 2 >= n || isWS(str.charCodeAt(k + 2)) || isDelim(str.charCodeAt(k + 2)))) { k += 2; break; }
          k++;
        }
        i = k;
        pushOp('BI', opStart, i);
        continue;
      }
      pushOp(word, opStart, i);
    }
    return ops;
  }

  /* ---------- matrix helpers ---------- */
  function mul(m, n) {
    return [
      m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
    ];
  }
  function applyM(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }

  function ctmGeometry(ctm) {
    const w = Math.hypot(ctm[0], ctm[1]);
    const h = Math.hypot(ctm[2], ctm[3]);
    if (!(w > 0.01) || !(h > 0.01)) return null;
    const rot = Math.atan2(ctm[1], ctm[0]);
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => applyM(ctm, x, y));
    const xs = corners.map(c => c[0]);
    const ys = corners.map(c => c[1]);
    const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
    return { x: ctm[4], y: ctm[5], w, h, rot, bx: x1, by: y1, bw: x2 - x1, bh: y2 - y1 };
  }

  /* ---------- font resolution ---------- */
  const STD_NAMES = {
    'helvetica': 'Helvetica', 'helvetica-bold': 'Helvetica-Bold', 'helvetica-oblique': 'Helvetica-Oblique', 'helvetica-boldoblique': 'Helvetica-BoldOblique',
    'times-roman': 'Times-Roman', 'times-bold': 'Times-Bold', 'times-italic': 'Times-Italic', 'times-bolditalic': 'Times-BoldItalic',
    'courier': 'Courier', 'courier-bold': 'Courier-Bold', 'courier-oblique': 'Courier-Oblique', 'courier-boldoblique': 'Courier-BoldOblique',
    'symbol': 'Symbol', 'zapfdingbats': 'ZapfDingbats',
  };

  function standardFor(family, bold, italic) {
    const S = PDFLib.StandardFonts;
    if (family === 'serif') return bold ? (italic ? S.TimesRomanBoldItalic : S.TimesRomanBold) : (italic ? S.TimesRomanItalic : S.TimesRoman);
    if (family === 'mono') return bold ? (italic ? S.CourierBoldOblique : S.CourierBold) : (italic ? S.CourierOblique : S.Courier);
    return bold ? (italic ? S.HelveticaBoldOblique : S.HelveticaBold) : (italic ? S.HelveticaOblique : S.Helvetica);
  }
  function dejavuKeyFor(family, bold) {
    if (family === 'serif') return bold ? 'serifBold' : 'serif';
    if (family === 'mono') return bold ? 'monoBold' : 'mono';
    return bold ? 'sansBold' : 'sans';
  }

  function familyFromName(name) {
    const n = String(name || '').toLowerCase().replace(/[\s_-]+/g, '');
    if (/courier|consolas|menlo|monaco|mono|typewriter|inconsolata|sourcecode|firacode|jetbrains|andale/.test(n)) return 'mono';
    if (/helvetica|arial|sans|calibri|segoe|verdana|tahoma|trebuchet|candara|corbel|franklin|gill|myriad|roboto|inter|lato|noto|ubuntu|poppins|montserrat|arimo|liberationsans|nimbussans/.test(n)) return 'sans';
    if (/times|serif|georgia|cambria|garamond|palatino|book|century|schoolbook|roman|minion|caslon|baskerville|didot|bodoni|merriweather|lora|playfair|tinos|liberationserif|nimbusroman/.test(n)) return 'serif';
    return 'sans';
  }

  function prettyFontName(clean) {
    let s = String(clean || '').replace(/^[A-Z]{6}\+/, '');
    s = s.replace(/[-_]?\d+$/, '');
    s = s.replace(/(?:PS)?MT$/, '');
    s = s.replace(/[_-]+/g, ' ');
    s = s.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    s = s.replace(/Deja ?Vu/gi, 'DejaVu');
    s = s.replace(/\s+/g, ' ').trim();
    return s || 'Helvetica';
  }

  function cssForFont(clean, family) {
    const n = String(clean || '').toLowerCase().replace(/[\s_-]+/g, '');
    if (/helvetica/.test(n)) return 'Helvetica, Arial, sans-serif';
    if (/arial/.test(n)) return 'Arial, Helvetica, sans-serif';
    if (/times/.test(n)) return "'Times New Roman', Times, serif";
    if (/courier/.test(n)) return "'Courier New', Courier, monospace";
    if (/calibri/.test(n)) return "Calibri, 'Segoe UI', sans-serif";
    if (/cambria/.test(n)) return 'Cambria, Georgia, serif';
    if (/georgia/.test(n)) return "Georgia, 'Times New Roman', serif";
    if (/verdana/.test(n)) return 'Verdana, sans-serif';
    if (/tahoma/.test(n)) return 'Tahoma, sans-serif';
    if (/segoe/.test(n)) return "'Segoe UI', sans-serif";
    if (/consolas/.test(n)) return "Consolas, 'Courier New', monospace";
    if (/dejavusansmono/.test(n)) return "'DejaVu Sans Mono', Consolas, monospace";
    if (/dejavuserif/.test(n)) return "'DejaVu Serif', Georgia, serif";
    if (/dejavusans/.test(n)) return "'DejaVu Sans', 'Segoe UI', sans-serif";
    if (/garamond/.test(n)) return 'Garamond, Georgia, serif';
    if (/palatino/.test(n)) return "'Palatino Linotype', Palatino, serif";
    if (/trebuchet/.test(n)) return "'Trebuchet MS', sans-serif";
    if (/franklin/.test(n)) return "'Franklin Gothic Medium', sans-serif";
    if (/myriad/.test(n)) return "Myriad Pro, 'Segoe UI', sans-serif";
    if (/roboto/.test(n)) return "Roboto, 'Segoe UI', sans-serif";
    if (/opensans/.test(n)) return "'Open Sans', 'Segoe UI', sans-serif";
    if (/liberationsans/.test(n)) return "'Liberation Sans', Arial, sans-serif";
    if (/liberationserif/.test(n)) return "'Liberation Serif', 'Times New Roman', serif";
    if (/liberationmono/.test(n)) return "'Liberation Mono', 'Courier New', monospace";
    if (family === 'serif') return "'Times New Roman', Times, serif";
    if (family === 'mono') return "'Courier New', Courier, monospace";
    return 'Helvetica, Arial, sans-serif';
  }

  function parseCidWidths(arr) {
    const ranges = [];
    let i = 0;
    while (i < arr.length) {
      const c1 = arr[i];
      if (c1 == null) break;
      const next = arr[i + 1];
      if (Array.isArray(next)) {
        ranges.push({ start: c1, widths: next });
        i += 2;
      } else {
        const c2 = next;
        const w = arr[i + 2];
        if (c2 == null || w == null) break;
        const widths = [];
        for (let c = c1; c <= c2 && widths.length < 65536; c++) widths.push(w);
        ranges.push({ start: c1, widths });
        i += 3;
      }
    }
    return ranges;
  }

  function stdWidthTable(stdName) {
    if (!stdWidthTable.cache) stdWidthTable.cache = {};
    if (stdWidthTable.cache[stdName]) return stdWidthTable.cache[stdName];
    const table = new Array(256).fill(null);
    try {
      const emb = PDFLib.StandardFontEmbedder.for(stdName);
      const font = emb.font;
      const dec = new TextDecoder('windows-1252');
      for (let c = 32; c < 256; c++) {
        const ch = dec.decode(new Uint8Array([c]));
        try { table[c] = font.widthOfTextAtSize(ch, 1000); } catch (e) {}
      }
    } catch (e) {}
    stdWidthTable.cache[stdName] = table;
    return table;
  }

  function resolveFontInfo(doc, resources, fontRes, cache) {
    if (cache.has(fontRes)) return cache.get(fontRes);
    const { PDFName } = PDFLib;
    const info = {
      baseFont: '', cleanName: '', displayName: 'Helvetica', family: 'sans', bold: false, italic: false,
      standardName: 'Helvetica', dejavuKey: null, css: 'Helvetica, Arial, sans-serif',
      embeddedBytes: null, subset: false, isType0: false, widths: null, firstChar: 0, cidWidths: null, dw: 1000,
      stdTable: null,
    };
    try {
      const fonts = resources && resources.lookup(PDFName.of('Font'));
      const fd = fonts && fonts.lookup(PDFName.of(fontRes));
      if (fd) {
        const get = (d, k) => { try { return d.lookup(PDFName.of(k)); } catch (e) { return null; } };
        const nameOf = (v) => v ? String(v).replace(/^\//, '') : '';
        const numOf = (v) => v == null ? null : (v.asNumber ? v.asNumber() : (typeof v === 'number' ? v : Number(v)));
        const subtype = nameOf(get(fd, 'Subtype'));
        let base = nameOf(get(fd, 'BaseFont'));
        let desc = get(fd, 'FontDescriptor');
        if (subtype === 'Type0') {
          info.isType0 = true;
          const df = get(fd, 'DescendantFonts');
          let d0 = null;
          try { if (df && df.lookup) d0 = df.lookup(0); } catch (e) {}
          if (d0) {
            const b2 = nameOf(get(d0, 'BaseFont'));
            if (b2) base = b2;
            desc = get(d0, 'FontDescriptor') || desc;
            const dw = numOf(get(d0, 'DW'));
            if (dw != null) info.dw = dw;
            const w = get(d0, 'W');
            if (w && w.asArray) {
              const raw = w.asArray().map(v => (v && v.asArray) ? v.asArray().map(x => numOf(x) || 0) : numOf(v));
              info.cidWidths = parseCidWidths(raw);
            }
          }
        }
        info.baseFont = base;
        info.subset = /^[A-Z]{6}\+/.test(base);
        const clean = base.replace(/^[A-Z]{6}\+/, '');
        info.cleanName = clean;
        let flags = 0, italicAngle = 0, stemV = 0;
        if (desc) {
          flags = numOf(get(desc, 'Flags')) || 0;
          italicAngle = numOf(get(desc, 'ItalicAngle')) || 0;
          stemV = numOf(get(desc, 'StemV')) || 0;
          if (!info.subset) {
            const ff2 = get(desc, 'FontFile2');
            if (ff2) { try { info.embeddedBytes = PDFLib.decodePDFRawStream(ff2).decode(); } catch (e) {} }
          }
        }
        if (!info.isType0) {
          const first = numOf(get(fd, 'FirstChar'));
          const w = get(fd, 'Widths');
          if (first != null && w && w.asArray) {
            info.firstChar = first;
            info.widths = w.asArray().map(v => numOf(v) || 0);
          }
        }
        const lower = clean.toLowerCase();
        info.bold = /bold|black|heavy|semibold|demibold|extrabold|ultrabold|demi\b|medi\b/.test(lower) || (flags & (1 << 18)) !== 0 || (!/light|thin|regular|book/.test(lower) && stemV >= 120);
        info.italic = /italic|oblique/.test(lower) || Math.abs(italicAngle) > 0.5 || (flags & (1 << 6)) !== 0;
        info.family = familyFromName(clean);
        const stdKey = clean.toLowerCase();
        if (STD_NAMES[stdKey]) info.standardName = STD_NAMES[stdKey];
        else if (/dejavusansmono/i.test(clean)) info.dejavuKey = info.bold ? 'monoBold' : 'mono';
        else if (/dejavuserif/i.test(clean)) info.dejavuKey = info.bold ? 'serifBold' : 'serif';
        else if (/dejavusans/i.test(clean)) info.dejavuKey = info.bold ? 'sansBold' : 'sans';
        else info.standardName = standardFor(info.family, info.bold, info.italic);
        if (info.dejavuKey) info.standardName = null;
        if (!info.widths && !info.isType0 && info.standardName) info.stdTable = stdWidthTable(info.standardName);
        info.displayName = prettyFontName(clean);
        info.css = cssForFont(clean, info.family);
      }
    } catch (e) { /* keep defaults */ }
    cache.set(fontRes, info);
    return info;
  }

  function fontWidthForCode(fi, code) {
    if (fi.widths) {
      const idx = code - fi.firstChar;
      if (idx >= 0 && idx < fi.widths.length) return fi.widths[idx];
      return 0;
    }
    if (fi.stdTable && fi.stdTable[code] != null) return fi.stdTable[code];
    return 500;
  }
  function fontWidthForCid(fi, cid) {
    if (fi.cidWidths) {
      for (const r of fi.cidWidths) {
        if (cid >= r.start && cid < r.start + r.widths.length) return r.widths[cid - r.start];
      }
    }
    return fi.dw || 1000;
  }

  /* ---------- show-text operand parsing ---------- */
  function parseArrayParts(arrStr) {
    const parts = [];
    const s = arrStr;
    const n = s.length;
    let i = 1; // skip '['
    const end = n - 1; // skip ']'
    while (i < end) {
      const c = s.charCodeAt(i);
      if (isWS(c)) { i++; continue; }
      if (c === 40) { const j = skipLiteral(s, i); parts.push({ bytes: literalToBytes(s.slice(i, j)) }); i = j; continue; }
      if (c === 60) {
        const j = s.indexOf('>', i);
        const stop = j < 0 ? end : j;
        parts.push({ bytes: hexToBytes(s.slice(i + 1, stop)) });
        i = stop + 1;
        continue;
      }
      const start = i;
      while (i < end && isRegular(s.charCodeAt(i))) i++;
      if (i === start) { i++; continue; }
      const word = s.slice(start, i);
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) parts.push({ num: parseFloat(word) });
    }
    return parts;
  }

  function showOpParts(op, str) {
    const a = op.operands;
    if (op.op === 'Tj' || op.op === "'" || op.op === '"') {
      const tok = a[a.length - 1];
      if (!tok) return [];
      if (tok.type === 'str') return [{ bytes: literalToBytes(str.slice(tok.start, tok.end)) }];
      if (tok.type === 'hex') return [{ bytes: hexToBytes(str.slice(tok.start + 1, tok.end - 1)) }];
      return [];
    }
    if (op.op === 'TJ') {
      const tok = a[a.length - 1];
      if (!tok || tok.type !== 'arr') return [];
      return parseArrayParts(str.slice(tok.start, tok.end));
    }
    return [];
  }

  function measureShowOp(op, str, fi, state) {
    const parts = showOpParts(op, str);
    if (!parts.length) return 0;
    let adv = 0;
    const fs = state.fontSize || 0;
    const th = state.hScale || 1;
    for (const p of parts) {
      if (p.num !== undefined) { adv -= (p.num / 1000) * fs * th; continue; }
      const bytes = p.bytes;
      if (fi.isType0) {
        for (let i = 0; i + 1 < bytes.length; i += 2) {
          const code = (bytes[i] << 8) | bytes[i + 1];
          adv += (fontWidthForCid(fi, code) / 1000 * fs + state.charSpace) * th;
        }
      } else {
        for (let i = 0; i < bytes.length; i++) {
          const code = bytes[i];
          adv += (fontWidthForCode(fi, code) / 1000 * fs + state.charSpace + (code === 32 ? state.wordSpace : 0)) * th;
        }
      }
    }
    return adv;
  }

  /* ---------- stream decoding ---------- */
  function streamToString(stream) {
    if (!stream) return '';
    try {
      if (typeof stream.getUnencodedContents === 'function') return bytesToLatin1(stream.getUnencodedContents());
      const decoded = PDFLib.decodePDFRawStream(stream).decode();
      return bytesToLatin1(decoded);
    } catch (e) {
      try { return bytesToLatin1(stream.contents || new Uint8Array()); } catch (e2) { return ''; }
    }
  }

  const PAINT_OPS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n', 'Do', 'BI', 'sh']);

  /* ---------- stream analysis ---------- */
  function analyzeStream(doc, str, resources, ctm0, streamKey, out, depth, pageH) {
    const { PDFName } = PDFLib;
    const ops = parseContentStream(str);
    out.streams.get(streamKey).ops = ops;
    const state = {
      ctm: ctm0.slice(), font: null, fontSize: 0, tm: [1, 0, 0, 1, 0, 0], tlm: [1, 0, 0, 1, 0, 0],
      leading: 0, hScale: 1, rise: 0, charSpace: 0, wordSpace: 0, tr: 0, fill: { r: 0, g: 0, b: 0 },
    };
    const stack = [];
    const fontCache = new Map();
    for (let oi = 0; oi < ops.length; oi++) {
      const o = ops[oi];
      const a = o.operands;
      const num = (k) => (a[k] && a[k].type === 'num') ? a[k].value : 0;
      switch (o.op) {
        case 'q':
          stack.push({
            ctm: state.ctm.slice(), font: state.font, fontSize: state.fontSize, tm: state.tm.slice(), tlm: state.tlm.slice(),
            leading: state.leading, hScale: state.hScale, rise: state.rise, charSpace: state.charSpace, wordSpace: state.wordSpace,
            tr: state.tr, fill: { r: state.fill.r, g: state.fill.g, b: state.fill.b },
          });
          break;
        case 'Q':
          if (stack.length) Object.assign(state, stack.pop());
          break;
        case 'cm':
          if (a.length >= 6) state.ctm = mul(state.ctm, [num(0), num(1), num(2), num(3), num(4), num(5)]);
          break;
        case 'BT':
          state.tm = [1, 0, 0, 1, 0, 0]; state.tlm = [1, 0, 0, 1, 0, 0];
          break;
        case 'Tf':
          if (a.length >= 2) { if (a[0].type === 'name') state.font = a[0].value; state.fontSize = num(1); }
          break;
        case 'Tm':
          if (a.length >= 6) { state.tm = [num(0), num(1), num(2), num(3), num(4), num(5)]; state.tlm = state.tm.slice(); }
          break;
        case 'Td':
          if (a.length >= 2) { state.tlm = mul(state.tlm, [1, 0, 0, 1, num(0), num(1)]); state.tm = state.tlm.slice(); }
          break;
        case 'TD':
          if (a.length >= 2) { state.leading = -num(1); state.tlm = mul(state.tlm, [1, 0, 0, 1, num(0), num(1)]); state.tm = state.tlm.slice(); }
          break;
        case 'T*':
          state.tlm = mul(state.tlm, [1, 0, 0, 1, 0, -state.leading]); state.tm = state.tlm.slice();
          break;
        case 'TL': state.leading = num(0); break;
        case 'Tz': state.hScale = num(0) / 100; break;
        case 'Ts': state.rise = num(0); break;
        case 'Tc': state.charSpace = num(0); break;
        case 'Tw': state.wordSpace = num(0); break;
        case 'Tr': state.tr = num(0); break;
        case 'rg': state.fill = { r: num(0), g: num(1), b: num(2) }; break;
        case 'g': { const v = num(0); state.fill = { r: v, g: v, b: v }; break; }
        case 'k': { const c = num(0), m = num(1), y = num(2), k = num(3); state.fill = { r: (1 - c) * (1 - k), g: (1 - m) * (1 - k), b: (1 - y) * (1 - k) }; break; }
        case 'sc': case 'scn': {
          const vals = a.filter(x => x.type === 'num').map(x => x.value);
          if (vals.length === 3) state.fill = { r: vals[0], g: vals[1], b: vals[2] };
          else if (vals.length === 1) state.fill = { r: vals[0], g: vals[0], b: vals[0] };
          else if (vals.length === 4) { const [c, m, y, k] = vals; state.fill = { r: (1 - c) * (1 - k), g: (1 - m) * (1 - k), b: (1 - y) * (1 - k) }; }
          break;
        }
        case 'Tj': case 'TJ': case "'": case '"': {
          if (o.op === "'") { state.tlm = mul(state.tlm, [1, 0, 0, 1, 0, -state.leading]); state.tm = state.tlm.slice(); }
          if (o.op === '"') {
            if (a.length >= 3) { state.wordSpace = num(0); state.charSpace = num(1); }
            state.tlm = mul(state.tlm, [1, 0, 0, 1, 0, -state.leading]); state.tm = state.tlm.slice();
          }
          const trm = mul(state.ctm, mul(state.tm, [state.fontSize * state.hScale, 0, 0, state.fontSize, 0, state.rise]));
          const size = Math.hypot(trm[2], trm[3]);
          const rot = Math.atan2(trm[1], trm[0]);
          const fi = resolveFontInfo(doc, resources, state.font, fontCache);
          const adv = measureShowOp(o, str, fi, state);
          const trmScale = (state.fontSize * state.hScale) ? (Math.hypot(trm[0], trm[1]) / (state.fontSize * state.hScale)) : 1;
          out.textOps.push({
            streamKey, opIndex: oi, op: o, origin: { x: trm[4], y: trm[5] }, size, rot, trm,
            fontRes: state.font, font: fi, color: { r: state.fill.r, g: state.fill.g, b: state.fill.b },
            tr: state.tr, advance: adv, advanceUser: adv * (trmScale || 1),
          });
          if (adv) { state.tm = mul(state.tm, [1, 0, 0, 1, adv, 0]); }
          break;
        }
        case 'Do': {
          if (a.length >= 1 && a[0].type === 'name') {
            const xname = a[0].value;
            let xref = null, xobj = null;
            try {
              const xobjs = resources && resources.lookup(PDFName.of('XObject'));
              if (xobjs) { xref = xobjs.get(PDFName.of(xname)); xobj = xref ? doc.context.lookup(xref) : null; }
            } catch (e) {}
            if (xobj && xobj.dict) {
              const sub = String(xobj.dict.get(PDFName.of('Subtype')) || '');
              if (sub === '/Image') {
                const g = ctmGeometry(state.ctm);
                if (g && g.bw > 1 && g.bh > 1) {
                  out.imageOps.push({
                    kind: 'xobject', name: xname, streamKey, start: o.start, end: o.end, opIndex: oi,
                    pdfOrigin: { x: g.x, y: g.y }, pdfW: g.w, pdfH: g.h, rot: g.rot,
                    rect: { x: g.bx, y: pageH - (g.by + g.bh), w: g.bw, h: g.bh },
                  });
                }
              } else if (sub === '/Form' && depth < 4 && xref) {
                const key = 'xobj:' + String(xref);
                if (!out.streams.has(key)) {
                  const fstr = streamToString(xobj);
                  out.streams.set(key, { str: fstr, ref: xref });
                  let fm = [1, 0, 0, 1, 0, 0];
                  try {
                    const m = xobj.dict.lookup(PDFName.of('Matrix'));
                    if (m && m.asArray) { const arr = m.asArray().map(v => v.asNumber ? v.asNumber() : Number(v)); if (arr.length === 6) fm = arr; }
                  } catch (e) {}
                  let fres = resources;
                  try { const r = xobj.dict.lookup(PDFName.of('Resources')); if (r) fres = r; } catch (e) {}
                  analyzeStream(doc, fstr, fres, mul(state.ctm, fm), key, out, depth + 1, pageH);
                }
              }
            }
          }
          break;
        }
        case 'BI': {
          const g = ctmGeometry(state.ctm);
          if (g && g.bw > 1 && g.bh > 1) {
            out.imageOps.push({
              kind: 'inline', name: '', streamKey, start: o.start, end: o.end, opIndex: oi,
              pdfOrigin: { x: g.x, y: g.y }, pdfW: g.w, pdfH: g.h, rot: g.rot,
              rect: { x: g.bx, y: pageH - (g.by + g.bh), w: g.bw, h: g.bh },
            });
          }
          break;
        }
      }
    }
  }

  /* ---------- item ↔ op matching ---------- */
  function itemStart(it) { return { x: it.transform[4], y: it.transform[5] }; }
  function itemSize(it) { return Math.hypot(it.transform[2], it.transform[3]) || Math.hypot(it.transform[0], it.transform[1]) || it.height || 1; }
  function itemRot(it) { return Math.atan2(it.transform[1], it.transform[0]); }
  function itemEnd(it) {
    const rot = itemRot(it);
    return { x: it.transform[4] + Math.cos(rot) * it.width, y: it.transform[5] + Math.sin(rot) * it.width };
  }
  function isSpaceItem(it) { return /^\s+$/.test(it.str); }
  function angleDiff(a, b) {
    let d = a - b;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  }
  function pointMatchesOp(x, y, op, alongTol, perpTol) {
    const dx = x - op.origin.x, dy = y - op.origin.y;
    const c = Math.cos(op.rot), s = Math.sin(op.rot);
    const along = dx * c + dy * s;
    const perp = -dx * s + dy * c;
    return Math.abs(perp) <= perpTol && Math.abs(along) <= alongTol;
  }
  function opMatchesItem(op, it) {
    const start = itemStart(it);
    const rot = itemRot(it);
    const size = itemSize(it);
    if (Math.abs(angleDiff(op.rot, rot)) > 0.05) return false;
    if (Math.abs(op.size - size) > Math.max(0.75, size * 0.12)) return false;
    const dx = op.origin.x - start.x, dy = op.origin.y - start.y;
    const c = Math.cos(rot), s = Math.sin(rot);
    const along = dx * c + dy * s;
    const perp = -dx * s + dy * c;
    const tol = Math.max(1.5, size * 0.25);
    if (Math.abs(perp) > tol) return false;
    return along >= -tol && along <= it.width + tol;
  }

  function itemCompatible(op, it) {
    const rot = itemRot(it);
    const size = itemSize(it);
    if (Math.abs(angleDiff(op.rot, rot)) > 0.05) return false;
    if (Math.abs(op.size - size) > Math.max(0.75, size * 0.12)) return false;
    return true;
  }

  function assignOpsToItems(textOps, items) {
    const result = items.map((it, i) => ({ item: it, index: i, ops: [] }));
    for (const op of textOps) {
      let best = -1, bestScore = Infinity;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!itemCompatible(op, it)) continue;
        const start = itemStart(it);
        const rot = itemRot(it);
        const c = Math.cos(rot), s = Math.sin(rot);
        const dx = op.origin.x - start.x, dy = op.origin.y - start.y;
        const along = dx * c + dy * s;
        const perp = -dx * s + dy * c;
        const tol = Math.max(1.5, op.size * 0.25);
        if (Math.abs(perp) > tol) continue;
        if (along < -tol || along > it.width + tol) continue;
        let score;
        if (Math.abs(along) <= tol) score = Math.abs(along);
        else if (isSpaceItem(it)) score = 5000 + it.width - along;
        else score = 1000 + it.width - along;
        if (score < bestScore) { bestScore = score; best = i; }
      }
      if (best >= 0) result[best].ops.push(op);
    }
    return result;
  }

  function sameColor(a, b) {
    return Math.abs(a.r - b.r) < 0.02 && Math.abs(a.g - b.g) < 0.02 && Math.abs(a.b - b.b) < 0.02;
  }

  function buildElements(assigned, out, pageNum) {
    const elements = [];
    for (const a of assigned) {
      const it = a.item;
      if (!it.str) continue;
      const start = itemStart(it);
      const end = itemEnd(it);
      const size = itemSize(it);
      const rot = itemRot(it);
      if (isSpaceItem(it) && it.width > size * 1.5) continue;
      const prev = elements[elements.length - 1];
      if (prev && canMergeItem(prev, a, out)) {
        const dx = start.x - prev.origin.x, dy = start.y - prev.origin.y;
        const c = Math.cos(prev.rot), s = Math.sin(prev.rot);
        const along = dx * c + dy * s;
        const gap = along - prev.advance;
        if (gap > Math.max(1.5, prev.size * 0.12) && !/\s$/.test(prev.text) && !/^\s/.test(it.str)) prev.text += ' ';
        prev.text += it.str;
        prev.items.push(it);
        prev.itemIndexes.push(a.index);
        for (const op of a.ops) {
          if (!prev.ops.some(o => o.streamKey === op.streamKey && o.start === op.op.start)) {
            prev.ops.push({ streamKey: op.streamKey, start: op.op.start, end: op.op.end, opIndex: op.opIndex });
          }
        }
        prev.advance = along + it.width;
        prev.end = end;
        continue;
      }
      if (!a.ops.length) continue;
      const op0 = a.ops[0];
      if (op0.tr === 3 || op0.tr === 7) continue;
      const ops = [];
      for (const op of a.ops) ops.push({ streamKey: op.streamKey, start: op.op.start, end: op.op.end, opIndex: op.opIndex });
      const c = Math.cos(op0.rot), s = Math.sin(op0.rot);
      const along0 = (start.x - op0.origin.x) * c + (start.y - op0.origin.y) * s;
      elements.push({
        page: pageNum,
        items: [it],
        itemIndexes: [a.index],
        text: it.str,
        origin: { x: op0.origin.x, y: op0.origin.y },
        size: op0.size,
        rot: op0.rot,
        color: { r: op0.color.r, g: op0.color.g, b: op0.color.b },
        colorHex: PDFE.rgb01ToHex(op0.color.r, op0.color.g, op0.color.b),
        font: op0.font,
        ops,
        advance: along0 + it.width,
        end,
        opIndex: op0.opIndex,
        streamKey: op0.streamKey,
        tr: op0.tr,
        lastOp: a.ops[a.ops.length - 1],
      });
    }
    for (const el of elements) {
      el.key = [pageNum, el.origin.x.toFixed(2), el.origin.y.toFixed(2), el.size.toFixed(2), el.text].join('|');
    }
    return elements;
  }

  function canMergeItem(prev, a, out) {
    const it = a.item;
    const start = itemStart(it);
    const size = itemSize(it);
    const rot = itemRot(it);
    if (Math.abs(angleDiff(rot, prev.rot)) > 0.02) return false;
    if (Math.abs(size - prev.size) > 0.35) return false;
    const dx = start.x - prev.origin.x, dy = start.y - prev.origin.y;
    const c = Math.cos(prev.rot), s = Math.sin(prev.rot);
    const perp = -dx * s + dy * c;
    if (Math.abs(perp) > 0.75) return false;
    const along = dx * c + dy * s;
    const gap = along - prev.advance;
    if (a.ops.length) {
      const op = a.ops[0];
      if (op.font.baseFont !== prev.font.baseFont && op.font.cleanName !== prev.font.cleanName) return false;
      if (!sameColor(op.color, prev.color)) return false;
      if (op.tr !== prev.tr) return false;
      if (op.streamKey !== prev.streamKey) return false;
      const info = out.streams.get(op.streamKey);
      if (info && info.ops) {
        for (let i = prev.ops[prev.ops.length - 1].opIndex + 1; i < op.opIndex; i++) {
          if (PAINT_OPS.has(info.ops[i].op)) return false;
        }
      }
      if (gap < -Math.max(2, prev.size * 0.5) || gap > Math.max(6, prev.size * 0.9)) return false;
      return true;
    }
    if (isSpaceItem(it) && it.width > size * 1.5) return false;
    const lastOp = prev.lastOp;
    if (lastOp) {
      const ldx = start.x - lastOp.origin.x, ldy = start.y - lastOp.origin.y;
      const lc = Math.cos(lastOp.rot), ls = Math.sin(lastOp.rot);
      const lalong = ldx * lc + ldy * ls;
      const lperp = -ldx * ls + ldy * lc;
      const tol = Math.max(1.5, lastOp.size * 0.25);
      if (Math.abs(lperp) <= tol && lalong >= -tol && lalong <= lastOp.advanceUser + tol) return true;
    }
    if (gap < -Math.max(2, prev.size * 0.5) || gap > Math.max(6, prev.size * 0.9)) return false;
    return true;
  }

  /* ---------- page analysis ---------- */
  function analyzeDocPage(doc, pageNum, items) {
    const { PDFName, PDFArray } = PDFLib;
    const page = doc.getPage(pageNum - 1);
    const pageH = page.getHeight();
    const resources = page.node.Resources();
    const out = { textOps: [], imageOps: [], streams: new Map() };
    let pageStr = '';
    try {
      const contents = page.node.Contents();
      if (contents) {
        if (contents instanceof PDFArray) {
          const parts = [];
          for (let i = 0; i < contents.size(); i++) parts.push(streamToString(doc.context.lookup(contents.get(i))));
          pageStr = parts.join('\n');
        } else {
          pageStr = streamToString(contents);
        }
      }
    } catch (e) { /* empty page */ }
    out.streams.set('page', { str: pageStr, ref: null });
    analyzeStream(doc, pageStr, resources, [1, 0, 0, 1, 0, 0], 'page', out, 0, pageH);
    const assigned = assignOpsToItems(out.textOps, items || []);
    const elements = buildElements(assigned, out, pageNum);
    return { elements, imageOps: out.imageOps, streams: out.streams, textOps: out.textOps, assigned };
  }

  const analysisCache = new WeakMap();

  async function getPageAnalysis(pageNum) {
    const bytes = state.bytes;
    if (!bytes) return { elements: [], imageOps: [] };
    let map = analysisCache.get(bytes);
    if (!map) { map = new Map(); analysisCache.set(bytes, map); }
    if (!map.has(pageNum)) {
      map.set(pageNum, (async () => {
        const tc = await PDFE.viewer.getTextContent(pageNum);
        const items = (tc ? tc.items : []).filter(it => it.str && it.str.length);
        const doc = await PDFLib.PDFDocument.load(bytes.slice(), { ignoreEncryption: true });
        const res = analyzeDocPage(doc, pageNum, items);
        return { elements: res.elements, imageOps: res.imageOps };
      })());
    }
    try { return await map.get(pageNum); } catch (e) { console.warn('page analysis failed', e); return { elements: [], imageOps: [] }; }
  }
  async function getElements(pageNum) { return (await getPageAnalysis(pageNum)).elements; }
  async function getImageOps(pageNum) { return (await getPageAnalysis(pageNum)).imageOps; }

  /* ---------- applying edits ---------- */
  function applyRemovals(doc, pageNum, streams, ops) {
    const { PDFName } = PDFLib;
    const page = doc.getPage(pageNum - 1);
    const byStream = new Map();
    for (const o of ops) {
      if (!byStream.has(o.streamKey)) byStream.set(o.streamKey, []);
      byStream.get(o.streamKey).push(o);
    }
    for (const [key, list] of byStream) {
      const info = streams.get(key);
      if (!info) continue;
      let str = info.str;
      const sorted = list.slice().sort((a, b) => b.start - a.start);
      for (const r of sorted) str = str.slice(0, r.start) + str.slice(r.end);
      const newBytes = latin1ToBytes(str);
      if (key === 'page') {
        const ns = doc.context.flateStream(newBytes);
        const ref = doc.context.register(ns);
        page.node.set(PDFName.of('Contents'), ref);
      } else {
        const ref = info.ref;
        const orig = doc.context.lookup(ref);
        const ns = doc.context.flateStream(newBytes);
        if (orig && orig.dict) {
          for (const [k, v] of orig.dict.entries()) {
            const kn = String(k).replace(/^\//, '');
            if (kn === 'Filter' || kn === 'Length' || kn === 'DecodeParms') continue;
            ns.dict.set(k, v);
          }
        }
        ns.updateDict();
        doc.context.assign(ref, ns);
      }
    }
  }

  function wrapWithFont(text, maxWidth, font, size) {
    const words = text.split(/(\s+)/);
    const lines = [];
    let line = '';
    for (const w of words) {
      const test = line + w;
      if (line && font.widthOfTextAtSize(test, size) > maxWidth) {
        lines.push(line.replace(/\s+$/, ''));
        line = w.replace(/^\s+/, '');
      } else line = test;
    }
    lines.push(line.replace(/\s+$/, ''));
    return lines.length ? lines : [''];
  }

  async function pickFont(doc, fontInfo, text, opts) {
    const tryStandard = async (name) => {
      const f = await doc.embedFont(name);
      f.encodeText(text);
      return f;
    };
    const family = opts.family || fontInfo.family;
    const bold = !!opts.bold;
    const italic = !!opts.italic;
    if (!opts.family && fontInfo.dejavuKey) {
      const key = dejavuKeyFor(fontInfo.family, bold);
      const bytes = PDFE.fonts.bytes[key] || PDFE.fonts.bytes.sans;
      return await doc.embedFont(bytes, { subset: true });
    }
    if (!opts.family && fontInfo.standardName && bold === fontInfo.bold && italic === fontInfo.italic) {
      try { return await tryStandard(fontInfo.standardName); } catch (e) {}
    }
    if (!opts.family && fontInfo.embeddedBytes && !fontInfo.subset && bold === fontInfo.bold && italic === fontInfo.italic) {
      try { return await doc.embedFont(fontInfo.embeddedBytes, { subset: true }); } catch (e) {}
    }
    const std = standardFor(family, bold, italic);
    try { return await tryStandard(std); } catch (e) {}
    const key = dejavuKeyFor(family, bold);
    return await doc.embedFont(PDFE.fonts.bytes[key] || PDFE.fonts.bytes.sans, { subset: true });
  }

  async function applyTextEdit(element, newText, opts) {
    opts = opts || {};
    const { PDFDocument, rgb, degrees } = PDFLib;
    const bytes = state.bytes;
    if (!bytes) throw new Error('No document open');
    const tc = await PDFE.viewer.getTextContent(element.page);
    const items = (tc ? tc.items : []).filter(it => it.str && it.str.length);
    const doc = await PDFDocument.load(bytes.slice(), { ignoreEncryption: true });
    doc.registerFontkit(fontkit);
    const res = analyzeDocPage(doc, element.page, items);
    const target = res.elements.find(e => e.key === element.key) ||
      res.elements.find(e => e.text === element.text && Math.abs(e.origin.x - element.origin.x) < 0.75 && Math.abs(e.origin.y - element.origin.y) < 0.75);
    if (!target) throw new Error('Text element not found in the PDF content');
    applyRemovals(doc, element.page, res.streams, target.ops);
    const page = doc.getPage(element.page - 1);
    const pageW = page.getWidth();
    const fontInfo = target.font;
    const family = opts.family || fontInfo.family;
    const bold = opts.bold !== undefined ? opts.bold : fontInfo.bold;
    const italic = opts.italic !== undefined ? opts.italic : fontInfo.italic;
    const size = opts.fontSize || target.size;
    const color = opts.color ? PDFE.hexToRgb01(opts.color) : target.color;
    const font = await pickFont(doc, fontInfo, String(newText), { family: opts.family || null, bold, italic });
    const rot = target.rot;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const rawLines = String(newText).split('\n');
    const lines = [];
    const maxW = Math.abs(rot) < 0.001 ? Math.max(40, pageW - target.origin.x - 36) : Infinity;
    for (const raw of rawLines) {
      if (!raw) { lines.push(''); continue; }
      if (isFinite(maxW)) lines.push(...wrapWithFont(raw, maxW, font, size));
      else lines.push(raw);
    }
    const lh = size * 1.25;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]) continue;
      const lx = target.origin.x + i * lh * sin;
      const ly = target.origin.y - i * lh * cos;
      page.drawText(lines[i], { x: lx, y: ly, size, font, color: rgb(color.r, color.g, color.b), rotate: degrees(rot * 180 / Math.PI) });
    }
    return await doc.save();
  }

  async function applyImageOp(pageNum, imageOp, opts) {
    opts = opts || {};
    const { PDFDocument, degrees } = PDFLib;
    const bytes = state.bytes;
    if (!bytes) throw new Error('No document open');
    const doc = await PDFDocument.load(bytes.slice(), { ignoreEncryption: true });
    const res = analyzeDocPage(doc, pageNum, []);
    const sameRect = (a, b) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1;
    let target = res.imageOps.find(o => o.streamKey === imageOp.streamKey && Math.abs(o.start - imageOp.start) < 1);
    if (!target) target = res.imageOps.find(o => sameRect(o.rect, imageOp.rect));
    if (!target) throw new Error('Image not found in the PDF content');
    applyRemovals(doc, pageNum, res.streams, [target]);
    if (!opts.remove) {
      const page = doc.getPage(pageNum - 1);
      const pageH = page.getHeight();
      const { bytes: imgBytes, mime } = PDFE.dataURLToBytes(opts.dataURL);
      const img = mime.includes('png') ? await doc.embedPng(imgBytes) : await doc.embedJpg(imgBytes);
      if (opts.rect) {
        const rotDeg = opts.rotation || 0;
        const w = opts.rect.w, h = opts.rect.h;
        const cx = opts.rect.x + w / 2, cy = pageH - (opts.rect.y + h / 2);
        const theta = -rotDeg * Math.PI / 180;
        const ax = cx - (Math.cos(theta) * w / 2 - Math.sin(theta) * h / 2);
        const ay = cy - (Math.sin(theta) * w / 2 + Math.cos(theta) * h / 2);
        page.drawImage(img, { x: ax, y: ay, width: w, height: h, rotate: degrees(-rotDeg) });
      } else {
        page.drawImage(img, { x: target.pdfOrigin.x, y: target.pdfOrigin.y, width: target.pdfW, height: target.pdfH, rotate: degrees(target.rot * 180 / Math.PI) });
      }
    }
    return await doc.save();
  }

  PDFE.pdftext = {
    getElements, getImageOps, getPageAnalysis, applyTextEdit, applyImageOp,
    parseContentStream, analyzeDocPage,
  };
})();
