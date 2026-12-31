/* PDF OP — application bootstrap */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const state = PDFE.state;

  async function boot() {
    PDFE.ui.init();
    PDFE.cloud.init();
    PDFE.protect.init();
    PDFE.translate.init();
    try {
      await PDFE.fonts.load();
    } catch (e) {
      console.warn('font load failed', e);
    }
    try {
      const info = await PDFE.api.detect();
      state.serverOnline = !!info;
    } catch (e) {
      state.serverOnline = false;
    }
    PDFE.ui.updateStatus();
    setTimeout(() => {
      if (PDFE.extras && PDFE.extras.autoCheckForUpdates) PDFE.extras.autoCheckForUpdates();
    }, 1200);

    const path = location.pathname;
    const mReview = path.match(/^\/r\/([^/]+)/);
    const mSign = path.match(/^\/s\/([^/]+)/);
    if (mReview) {
      await PDFE.collab.openReviewView(decodeURIComponent(mReview[1]));
    } else if (mSign) {
      const params = new URLSearchParams(location.search);
      const signer = params.get('signer');
      const token = params.get('token');
      await PDFE.sign.openSignerView(decodeURIComponent(mSign[1]), signer, token);
    }

    let launchBusy = false;
    function fetchLaunchRaw() {
      return new Promise((resolve) => {
        try {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', '/api/launch-file/raw', true);
          xhr.responseType = 'arraybuffer';
          xhr.onload = () => {
            if (xhr.status !== 200) return resolve(null);
            const ctype = (xhr.getResponseHeader('Content-Type') || '').toLowerCase();
            if (ctype.indexOf('application/pdf') !== 0) return resolve(null);
            const name = decodeURIComponent(xhr.getResponseHeader('X-File-Name') || 'document.pdf');
            resolve({ name, bytes: new Uint8Array(xhr.response) });
          };
          xhr.onerror = () => resolve(null);
          xhr.send();
        } catch (e) { resolve(null); }
      });
    }
    async function checkLaunchFile() {
      if (launchBusy) return;
      launchBusy = true;
      try {
        const item = await fetchLaunchRaw();
        if (item && item.bytes && item.bytes.length) {
          await PDFE.loadBytes(item.bytes, item.name);
          PDFE.toast('Opened ' + item.name);
        }
      } catch (e) {
      } finally {
        launchBusy = false;
      }
    }
    checkLaunchFile();
    setInterval(checkLaunchFile, 1500);

    window.addEventListener('beforeunload', (e) => {
      if (state.dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
