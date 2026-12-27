/* PDF Studio — local server API client (shared reviews, e-signatures, capture, proxy) */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { bytesToBase64 } = PDFE;

  async function request(path, opts) {
    let res;
    try {
      res = await fetch(path, Object.assign({ cache: 'no-store' }, opts || {}));
    } catch (e) {
      const err = new Error('Local server is not reachable. Start it with: python server.py');
      err.offline = true;
      throw err;
    }
    let data = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      try { data = await res.json(); } catch (e) {}
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || ('Request failed (' + res.status + ')'));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function jsonBody(obj) {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) };
  }

  const api = {
    online: false,
    info: null,
    baseUrl() {
      return location.origin && location.protocol.startsWith('http') ? location.origin : '';
    },
    async detect() {
      if (!location.protocol.startsWith('http')) { this.online = false; return null; }
      try {
        const r = await fetch('/api/health', { cache: 'no-store' });
        if (!r.ok) throw new Error('bad status');
        const j = await r.json();
        this.online = !!j.ok;
        this.info = j;
        return j;
      } catch (e) {
        this.online = false;
        return null;
      }
    },
    async createReview({ title, owner, bytes, annotations }) {
      return request('/api/reviews', jsonBody({
        title, owner, annotations: annotations || [], pdfBase64: bytesToBase64(bytes),
      }));
    },
    getReview(id) { return request('/api/reviews/' + encodeURIComponent(id)); },
    addComment(id, comment) { return request('/api/reviews/' + encodeURIComponent(id) + '/comments', jsonBody(comment)); },
    resolveComment(id, cid, resolved) { return request('/api/reviews/' + encodeURIComponent(id) + '/comments/' + encodeURIComponent(cid) + '/resolve', jsonBody({ resolved })); },
    deleteComment(id, cid) { return request('/api/reviews/' + encodeURIComponent(id) + '/comments/' + encodeURIComponent(cid), { method: 'DELETE' }); },
    updateAnnotations(id, annotations, deleted, author) {
      return request('/api/reviews/' + encodeURIComponent(id) + '/annotations', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ annotations, deleted: deleted || [], author }),
      });
    },
    async createSignature({ title, sender, message, bytes, signers, fields }) {
      return request('/api/signatures', jsonBody({
        title, sender, message, signers, fields: fields || [], pdfBase64: bytesToBase64(bytes),
      }));
    },
    getSignature(id, signer, token) {
      let qs = '';
      if (signer) qs = '?signer=' + encodeURIComponent(signer) + '&token=' + encodeURIComponent(token || '');
      return request('/api/signatures/' + encodeURIComponent(id) + qs);
    },
    markViewed(id, signer, token) { return request('/api/signatures/' + encodeURIComponent(id) + '/view', jsonBody({ signer, token })); },
    sign(id, signer, token, signedBytes, signatureData, method, consent) {
      return request('/api/signatures/' + encodeURIComponent(id) + '/sign', jsonBody({
        signer, token, signedPdfBase64: bytesToBase64(signedBytes), signatureData, method: method || 'drawn', consent: !!consent,
      }));
    },
    createCapture() { return request('/api/captures', jsonBody({})); },
    proxy(url) { return request('/api/proxy', jsonBody({ url })); },
    subscribe(kind, id, handlers) {
      if (!location.protocol.startsWith('http')) return { close() {} };
      const es = new EventSource('/api/' + kind + '/' + encodeURIComponent(id) + '/events');
      const names = Object.keys(handlers || {});
      for (const name of names) {
        es.addEventListener(name, ev => {
          try {
            const msg = JSON.parse(ev.data);
            handlers[name](msg.data, msg);
          } catch (e) { console.warn('SSE handler error', e); }
        });
      }
      return {
        close() { try { es.close(); } catch (e) {} },
        source: es,
      };
    },
  };

  PDFE.api = api;
})();
