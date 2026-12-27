/* PDF Studio — Cloud Drives: direct cloud accounts (Google Drive, Dropbox, OneDrive, WebDAV) and synced local folders — browse, open, save and upload */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { el, svgIcon, fmtBytes, bytesToBase64, escapeHtml } = PDFE;
  const state = PDFE.state;

  const OPENABLE = ['pdf', 'docx', 'doc', 'xlsx', 'xls', 'csv', 'pptx', 'ppt', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'heif', 'txt', 'md', 'markdown', 'log', 'rtf', 'html', 'htm'];

  const PROVIDER_SVG = {
    onedrive: '<svg viewBox="0 0 24 24"><path fill="#0364b8" d="M9.4 7.4a5.2 5.2 0 019.8 1.5 4.1 4.1 0 01-.6 8.1H6.5a4.3 4.3 0 01-.7-8.5 5.2 5.2 0 013.6-1.1z"/></svg>',
    'google-drive': '<svg viewBox="0 0 24 24"><path fill="#0f9d58" d="M8.3 3h7.4l6.3 10.9h-7.4z"/><path fill="#f4b400" d="M8.3 3L2 13.9l3.7 6.4L12 9.7z"/><path fill="#4285f4" d="M5.7 20.3h12.6l3.7-6.4H9.4z"/></svg>',
    google: '<svg viewBox="0 0 24 24"><path fill="#0f9d58" d="M8.3 3h7.4l6.3 10.9h-7.4z"/><path fill="#f4b400" d="M8.3 3L2 13.9l3.7 6.4L12 9.7z"/><path fill="#4285f4" d="M5.7 20.3h12.6l3.7-6.4H9.4z"/></svg>',
    dropbox: '<svg viewBox="0 0 24 24"><path fill="#0061ff" d="M7 3l5 3.2L7 9.4 2 6.2zM17 3l5 3.2-5 3.2-5-3.2zM2 12.6l5-3.2 5 3.2-5 3.2zM17 9.4l5 3.2-5 3.2-5-3.2zM7 16.8l5-3.2 5 3.2-5 3.2z"/></svg>',
    icloud: '<svg viewBox="0 0 24 24"><path fill="#64748b" d="M7.5 18a4.5 4.5 0 01-.6-8.96A5.5 5.5 0 0117.6 8.4 4.3 4.3 0 0117 17z"/></svg>',
    box: '<svg viewBox="0 0 24 24"><path fill="#0061d5" d="M4 7l8-4 8 4v10l-8 4-8-4z"/><path fill="none" stroke="#fff" stroke-width="1.4" d="M4 7l8 4 8-4M12 11v10"/></svg>',
    nextcloud: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#0082c9"/><circle cx="12" cy="12" r="4" fill="#fff"/></svg>',
    webdav: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#0ea5e9"/><path fill="none" stroke="#fff" stroke-width="1.8" d="M12 7v10M8 11l4-4 4 4"/></svg>',
    folder: '<svg viewBox="0 0 24 24"><path fill="#f59e0b" d="M3 6h6l2 2h10v11H3z"/></svg>',
  };

  const CONNECT_KINDS = [
    { kind: 'google', name: 'Google Drive', desc: 'Sign in with your Google account — files stay in your Drive.' },
    { kind: 'dropbox', name: 'Dropbox', desc: 'Sign in with your Dropbox account.' },
    { kind: 'onedrive', name: 'OneDrive', desc: 'Sign in with your Microsoft account.' },
    { kind: 'webdav', name: 'WebDAV / Nextcloud', desc: 'Server URL and app password — works immediately, no setup.' },
  ];

  const OAUTH_GUIDES = {
    google: {
      consoleUrl: 'https://console.cloud.google.com/apis/library/drive.googleapis.com',
      consoleLabel: 'Open Google Cloud Console',
      needsSecret: true,
      secretLabel: 'Client secret',
      steps: [
        'Open the Google Cloud Console and enable the <b>Google Drive API</b> for a project.',
        'Go to <b>APIs &amp; Services → Credentials → Create credentials → OAuth client ID</b>.',
        'Choose <b>Desktop app</b> as the application type and create it.',
        'Copy the <b>Client ID</b> and <b>Client secret</b> into the fields below, then click Save &amp; Connect.',
      ],
    },
    dropbox: {
      consoleUrl: 'https://www.dropbox.com/developers/apps',
      consoleLabel: 'Open Dropbox App Console',
      needsSecret: false,
      secretLabel: 'App secret (optional)',
      steps: [
        'Open the Dropbox App Console and click <b>Create app</b> (Scoped access; Full Dropbox or App folder).',
        'In the <b>Permissions</b> tab enable <code>files.metadata.read</code>, <code>files.content.read</code>, <code>files.content.write</code> and <code>account_info.read</code>.',
        'In the <b>Settings</b> tab add this redirect URI: <code>{redirect}</code>',
        'Copy the <b>App key</b> (and <b>App secret</b> if shown) into the fields below, then click Save &amp; Connect.',
      ],
    },
    onedrive: {
      consoleUrl: 'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
      consoleLabel: 'Open Azure App registrations',
      needsSecret: false,
      secretLabel: 'Client secret (optional)',
      steps: [
        'Open Azure <b>App registrations</b> and click <b>New registration</b>.',
        'Under <b>Redirect URI</b> choose <b>Public client/native (mobile &amp; desktop)</b> and enter <code>{redirect}</code>',
        'Copy the <b>Application (client) ID</b> into the field below, then click Save &amp; Connect.',
      ],
    },
  };

  function providerIcon(id) {
    const key = PROVIDER_SVG[id] ? id : 'folder';
    const span = el('span', { class: 'cloud-prov-icon' });
    span.innerHTML = PROVIDER_SVG[key];
    return span;
  }

  async function apiGet(path) {
    const res = await fetch(path, { cache: 'no-store' });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error((data && data.error) || ('Request failed (' + res.status + ')'));
    return data;
  }

  async function apiPost(path, obj) {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error((data && data.error) || ('Request failed (' + res.status + ')'));
    return data;
  }

  function copyText(text, msg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => PDFE.toast(msg || 'Copied')).catch(() => {});
      }
    } catch (e) {}
  }

  function mimeFor(ext) {
    return {
      pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
      txt: 'text/plain', md: 'text/markdown', html: 'text/html', htm: 'text/html', csv: 'text/csv', rtf: 'application/rtf',
    }[ext] || 'application/octet-stream';
  }

  function fileIconClass(ext) {
    if (ext === 'pdf') return 'pdf';
    if (['docx', 'doc', 'xlsx', 'xls', 'csv', 'pptx', 'ppt', 'txt', 'md', 'markdown', 'rtf', 'html', 'htm', 'log'].includes(ext)) return 'doc';
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'heif'].includes(ext)) return 'img';
    return 'other';
  }

  function fileIcon(entry) {
    const ext = (entry.ext || '').toLowerCase();
    const kind = PDFE.create.fileKind(entry.name);
    const icon = PDFE.create.kindIcon(kind);
    const span = el('span', { class: 'cloud-row-icon ' + fileIconClass(ext) });
    span.appendChild(svgIcon(icon));
    return span;
  }

  function fmtDate(ms) {
    if (!ms) return '';
    try {
      const d = new Date(ms);
      const now = new Date();
      const sameYear = d.getFullYear() === now.getFullYear();
      return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
    } catch (e) { return ''; }
  }

  function defaultSaveName() {
    let name = state.name || 'document.pdf';
    if (!/\.pdf$/i.test(name)) name = name.replace(/\.[^.]+$/, '') + '.pdf';
    return name;
  }

  /* ---------- Connect account dialog ---------- */
  function openConnectDialog(initialKind, onConnected) {
    let kind = initialKind || null;
    let info = null;
    let pollTimer = null;
    let pollState = null;

    const d = PDFE.ui.modal({
      title: 'Connect a cloud account',
      subtitle: 'Sign in directly — no desktop cloud app needed.',
      icon: 'cloud',
      width: 'wide',
    });
    d.el.classList.add('cloud-connect-modal');
    const body = d.body;
    const foot = d.footer;

    function stopPoll() {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }

    async function refreshInfo() {
      try {
        info = await apiGet('/api/cloud/accounts');
      } catch (e) {
        info = { accounts: [], clients: {}, redirectUri: location.origin + '/oauth/callback' };
      }
    }

    async function showChooser() {
      stopPoll();
      kind = null;
      await refreshInfo();
      body.innerHTML = '';
      foot.innerHTML = '';
      foot.append(el('button', { class: 'btn', onclick: () => d.close() }, 'Close'));
      const grid = el('div', { class: 'cloud-connect-grid' });
      CONNECT_KINDS.forEach((k) => {
        const card = el('button', { class: 'cloud-connect-card', onclick: () => { kind = k.kind; showProvider(); } });
        card.appendChild(providerIcon(k.kind));
        const t = el('div', { class: 'cloud-connect-text' });
        t.appendChild(el('div', { class: 'cloud-connect-name', text: k.name }));
        t.appendChild(el('div', { class: 'cloud-connect-desc', text: k.desc }));
        card.appendChild(t);
        grid.appendChild(card);
      });
      body.appendChild(grid);
    }

    async function showProvider() {
      stopPoll();
      await refreshInfo();
      body.innerHTML = '';
      foot.innerHTML = '';
      const k = CONNECT_KINDS.find((x) => x.kind === kind);
      const head = el('div', { class: 'cloud-connect-head' });
      head.appendChild(el('button', { class: 'btn sm', onclick: showChooser }, [svgIcon('prev'), 'All providers']));
      head.appendChild(providerIcon(kind));
      head.appendChild(el('div', { class: 'cloud-connect-title', text: k.name }));
      body.appendChild(head);

      if (kind === 'webdav') {
        showWebdavForm();
        return;
      }

      const guide = OAUTH_GUIDES[kind];
      const client = (info.clients || {})[kind] || {};
      const redirect = info.redirectUri || (location.origin + '/oauth/callback');
      const statusBox = el('div', { class: 'cloud-connect-status' });
      body.appendChild(statusBox);

      function showConnectButton() {
        statusBox.innerHTML = '';
        statusBox.appendChild(el('button', { class: 'btn primary', onclick: startOAuth }, [svgIcon('cloud'), 'Connect with ' + k.name]));
        statusBox.appendChild(el('div', { class: 'cloud-connect-hint', text: 'A browser tab opens for sign-in. PDF Studio never sees your password.' }));
        statusBox.appendChild(el('button', { class: 'btn ghost sm', onclick: showSetupForm }, 'Use a different client ID'));
      }

      function showSetupForm() {
        statusBox.innerHTML = '';
        const steps = el('ol', { class: 'cloud-steps' });
        guide.steps.forEach((s) => steps.appendChild(el('li', { html: s.replace('{redirect}', '<code>' + escapeHtml(redirect) + '</code>') })));
        statusBox.appendChild(steps);
        const linkRow = el('div', { class: 'cloud-connect-links' });
        linkRow.appendChild(el('button', { class: 'btn sm', onclick: () => window.open(guide.consoleUrl, '_blank', 'noopener') }, [svgIcon('open'), guide.consoleLabel]));
        linkRow.appendChild(el('button', { class: 'btn sm', onclick: () => copyText(redirect, 'Redirect URI copied') }, [svgIcon('copy'), 'Copy redirect URI']));
        statusBox.appendChild(linkRow);

        const idField = el('div', { class: 'field' });
        idField.appendChild(el('label', { text: 'Client ID' }));
        const idInp = el('input', { type: 'text', value: client.clientId || '', placeholder: 'Paste the client ID' });
        idField.appendChild(idInp);
        statusBox.appendChild(idField);

        const secField = el('div', { class: 'field' });
        secField.appendChild(el('label', { text: guide.secretLabel }));
        const secInp = el('input', { type: 'password', placeholder: client.hasSecret ? 'Saved — leave blank to keep' : 'Paste the client secret' });
        secField.appendChild(secInp);
        statusBox.appendChild(secField);

        const err = el('div', { class: 'cloud-status error' });
        statusBox.appendChild(err);
        const saveBtn = el('button', { class: 'btn primary', onclick: saveAndConnect }, [svgIcon('check'), 'Save & Connect']);
        statusBox.appendChild(saveBtn);

        async function saveAndConnect() {
          err.textContent = '';
          const cid = idInp.value.trim();
          if (!cid) { err.textContent = 'Client ID is required.'; return; }
          saveBtn.disabled = true;
          try {
            await apiPost('/api/cloud/oauth/clients', { kind, clientId: cid, clientSecret: secInp.value.trim() || undefined });
            await refreshInfo();
            await startOAuth();
          } catch (e) {
            err.textContent = e.message;
            saveBtn.disabled = false;
          }
        }
      }

      async function openSignIn(url, state) {
        let native = false;
        try {
          const info = await apiGet('/api/info');
          native = !!(info && info.native);
        } catch (e) {}
        if (native) await apiPost('/api/cloud/oauth/open', { state });
        else window.open(url, '_blank', 'noopener');
      }

      async function startOAuth() {
        statusBox.innerHTML = '';
        const wait = el('div', { class: 'cloud-wait' });
        const spinner = el('div', { class: 'cloud-spinner' });
        const wt = el('div', { class: 'cloud-wait-text', text: 'Waiting for sign-in…' });
        const hint = el('div', { class: 'cloud-connect-hint', text: 'Complete the sign-in in the browser tab that just opened. This window updates automatically.' });
        let currentUrl = '';
        const reopen = el('button', { class: 'btn sm', onclick: () => { openSignIn(currentUrl, pollState).catch((e) => PDFE.toast('Could not open the browser: ' + e.message, 'error')); } }, [svgIcon('open'), 'Open sign-in page']);
        wait.append(spinner, wt, hint, reopen);
        statusBox.appendChild(wait);
        function fail(msg) {
          spinner.style.display = 'none';
          hint.style.display = 'none';
          reopen.style.display = 'none';
          wt.textContent = msg;
          statusBox.appendChild(el('button', { class: 'btn primary', onclick: startOAuth }, [svgIcon('refresh'), 'Try again']));
        }
        try {
          const res = await apiPost('/api/cloud/oauth/start', { kind });
          pollState = res.state;
          currentUrl = res.url;
          await openSignIn(res.url, res.state);
          let tries = 0;
          pollTimer = setInterval(async () => {
            if (!document.body.contains(d.el)) { stopPoll(); return; }
            tries++;
            if (tries > 120) {
              stopPoll();
              fail('Sign-in timed out.');
              return;
            }
            try {
              const st = await apiGet('/api/cloud/oauth/poll?state=' + encodeURIComponent(pollState));
              if (st.status === 'connected') {
                stopPoll();
                d.close();
                PDFE.toast('Connected to ' + k.name + (st.account && st.account.account ? ' (' + st.account.account + ')' : ''));
                if (onConnected) onConnected(st.account && st.account.id);
              } else if (st.status === 'error') {
                stopPoll();
                fail('Sign-in failed: ' + (st.error || 'unknown error'));
              }
            } catch (e) { /* keep polling */ }
          }, 1500);
        } catch (e) {
          fail('Could not start sign-in: ' + e.message);
        }
      }

      if (client.configured) showConnectButton();
      else showSetupForm();
    }

    function showWebdavForm() {
      const form = el('div', { class: 'cloud-webdav-form' });
      const urlField = el('div', { class: 'field' });
      urlField.appendChild(el('label', { text: 'Server URL' }));
      const urlInp = el('input', { type: 'text', placeholder: 'https://cloud.example.com/remote.php/dav/files/you' });
      urlField.appendChild(urlInp);
      urlField.appendChild(el('div', { class: 'hint', text: 'Nextcloud: https://your-server/remote.php/dav/files/USERNAME — https:// is required.' }));
      form.appendChild(urlField);

      const userField = el('div', { class: 'field' });
      userField.appendChild(el('label', { text: 'Username' }));
      const userInp = el('input', { type: 'text', placeholder: 'Username' });
      userField.appendChild(userInp);
      form.appendChild(userField);

      const passField = el('div', { class: 'field' });
      passField.appendChild(el('label', { text: 'Password / app password' }));
      const passInp = el('input', { type: 'password', placeholder: 'App password' });
      passField.appendChild(passInp);
      passField.appendChild(el('div', { class: 'hint', text: 'Use an app password rather than your main account password. It is stored encrypted on this computer.' }));
      form.appendChild(passField);

      const nameField = el('div', { class: 'field' });
      nameField.appendChild(el('label', { text: 'Display name (optional)' }));
      const nameInp = el('input', { type: 'text', placeholder: 'e.g. Nextcloud' });
      nameField.appendChild(nameInp);
      form.appendChild(nameField);

      const err = el('div', { class: 'cloud-status error' });
      form.appendChild(err);
      const btn = el('button', { class: 'btn primary', onclick: connect }, [svgIcon('cloud'), 'Connect']);
      form.appendChild(btn);
      body.appendChild(form);
      foot.append(el('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'));

      async function connect() {
        err.textContent = '';
        btn.disabled = true;
        try {
          const res = await apiPost('/api/cloud/webdav/connect', {
            url: urlInp.value.trim(), username: userInp.value.trim(), password: passInp.value, name: nameInp.value.trim(),
          });
          d.close();
          PDFE.toast('Connected to ' + res.account.name);
          if (onConnected) onConnected(res.account.id);
        } catch (e) {
          err.textContent = e.message;
          btn.disabled = false;
        }
      }
    }

    if (kind) showProvider();
    else showChooser();
    return d;
  }

  /* ---------- Cloud browser ---------- */
  function openCloud(opts) {
    opts = opts || {};
    let mode = opts.mode === 'save' ? 'save' : 'open';
    let providers = [];
    let current = null;
    let cwd = '';
    let listing = null;
    let loading = false;

    const m = PDFE.ui.modal({
      title: 'Cloud Drives',
      subtitle: 'Open a file from your cloud drive, or save and upload to it.',
      icon: 'cloud',
      width: 'wide',
    });
    m.el.classList.add('cloud-modal');

    const seg = el('div', { class: 'seg cloud-mode' });
    const btnOpen = el('button', { onclick: () => setMode('open') }, [svgIcon('open'), 'Open from cloud']);
    const btnSave = el('button', { onclick: () => setMode('save') }, [svgIcon('save'), 'Save to cloud']);
    seg.append(btnOpen, btnSave);

    const layout = el('div', { class: 'cloud-layout' });
    const side = el('div', { class: 'cloud-side' });
    const provList = el('div', { class: 'cloud-providers' });
    side.append(provList);

    const main = el('div', { class: 'cloud-main' });
    const bar = el('div', { class: 'cloud-bar' });
    const upBtn = el('button', { class: 'cloud-up', title: 'Up one folder', onclick: goUp }, svgIcon('up'));
    const crumbs = el('div', { class: 'cloud-crumbs' });
    bar.append(upBtn, crumbs);

    const actions = el('div', { class: 'cloud-actions' });
    const uploadInput = el('input', { type: 'file', style: { display: 'none' } });
    uploadInput.addEventListener('change', () => {
      const f = uploadInput.files && uploadInput.files[0];
      uploadInput.value = '';
      if (f) uploadLocalFile(f);
    });
    const uploadBtn = el('button', { class: 'btn sm', onclick: () => uploadInput.click() }, [svgIcon('upload'), 'Upload file']);
    const newFolderBtn = el('button', { class: 'btn sm', onclick: showNewFolder }, [svgIcon('plus'), 'New folder']);
    const refreshBtn = el('button', { class: 'btn sm', onclick: () => loadListing() }, [svgIcon('refresh'), 'Refresh']);
    actions.append(uploadBtn, newFolderBtn, refreshBtn, uploadInput);

    const saveBar = el('div', { class: 'cloud-savebar' });
    const saveName = el('input', { type: 'text', placeholder: 'File name', value: defaultSaveName() });
    const saveBtn = el('button', { class: 'btn primary', onclick: saveHere }, [svgIcon('cloud'), 'Save to this folder']);
    saveBar.append(el('span', { class: 'cloud-save-label', text: 'Save as' }), saveName, saveBtn);

    const list = el('div', { class: 'cloud-list' });
    const status = el('div', { class: 'cloud-status' });
    main.append(bar, actions, saveBar, list, status);

    layout.append(side, main);
    m.body.append(seg, layout);
    m.footer.append(
      el('div', { class: 'foot-left', text: 'Accounts sign in through your browser; tokens and passwords are stored encrypted on this computer.' }),
      el('button', { class: 'btn', onclick: () => m.close() }, 'Close'),
    );

    function setMode(next) {
      mode = next;
      btnOpen.classList.toggle('active', mode === 'open');
      btnSave.classList.toggle('active', mode === 'save');
      saveBar.classList.toggle('hidden', mode !== 'save');
      uploadBtn.classList.toggle('hidden', mode !== 'open');
      renderMain();
    }

    function setStatus(text, isError) {
      status.textContent = text || '';
      status.classList.toggle('error', !!isError);
    }

    function provButton(p) {
      const btn = el('button', { class: 'cloud-prov' + (current && current.id === p.id ? ' active' : '') + (p.available ? '' : ' unavailable'), onclick: () => selectProvider(p) });
      btn.appendChild(providerIcon(p.type === 'account' ? p.kind : p.id));
      const txt = el('span', { class: 'cloud-prov-text' });
      txt.appendChild(el('div', { class: 'cloud-prov-name', text: p.name }));
      txt.appendChild(el('div', { class: 'cloud-prov-sub', text: p.type === 'account' ? (p.account || 'Connected') : (p.available ? p.path : 'Not installed') }));
      btn.appendChild(txt);
      if (p.type === 'account' || p.custom) {
        const x = el('span', { class: 'cloud-prov-x', title: p.type === 'account' ? 'Disconnect account' : 'Remove from cloud drives', onclick: (e) => { e.stopPropagation(); removeProvider(p); } }, svgIcon('close'));
        btn.appendChild(x);
      }
      return btn;
    }

    function renderProviders() {
      provList.innerHTML = '';
      const accounts = providers.filter((p) => p.type === 'account');
      const folders = providers.filter((p) => p.type === 'folder' && (p.available || p.custom));

      provList.appendChild(el('div', { class: 'cloud-side-title', text: 'Accounts' }));
      if (!accounts.length) provList.appendChild(el('div', { class: 'cloud-side-hint', text: 'No accounts connected yet.' }));
      accounts.forEach((p) => provList.appendChild(provButton(p)));
      provList.appendChild(el('button', { class: 'btn sm cloud-add', onclick: () => openConnectDialog(null, (id) => loadProviders(id)) }, [svgIcon('plus'), 'Connect account…']));

      provList.appendChild(el('div', { class: 'cloud-side-title', style: { marginTop: '10px' }, text: 'Synced folders' }));
      if (!folders.length) provList.appendChild(el('div', { class: 'cloud-side-hint', text: 'No synced folders found.' }));
      folders.forEach((p) => provList.appendChild(provButton(p)));
      provList.appendChild(el('button', { class: 'btn sm cloud-add', onclick: addFolderDialog }, [svgIcon('plus'), 'Add folder…']));
    }

    function selectProvider(p) {
      current = p;
      cwd = '';
      listing = null;
      renderProviders();
      if (!p.available) {
        renderMain();
        return;
      }
      loadListing();
    }

    async function loadProviders(selectId) {
      try {
        const data = await apiGet('/api/cloud/providers');
        providers = data.providers || [];
      } catch (e) {
        providers = [];
        setStatus('Could not load cloud drives: ' + e.message, true);
      }
      renderProviders();
      const pick = providers.find((p) => p.id === selectId) || providers.find((p) => p.type === 'account') || providers.find((p) => p.type === 'folder' && p.available) || providers[0];
      if (pick) selectProvider(pick);
      else renderMain();
    }

    async function loadListing() {
      if (!current || !current.available) return;
      loading = true;
      setStatus('Loading…');
      renderMain();
      try {
        let data;
        if (current.type === 'account') {
          data = await apiGet('/api/cloud/account/list?account=' + encodeURIComponent(current.id) + '&path=' + encodeURIComponent(cwd));
        } else {
          data = await apiGet('/api/cloud/list?provider=' + encodeURIComponent(current.id) + '&path=' + encodeURIComponent(cwd));
        }
        listing = data;
        cwd = data.path || '';
        setStatus('');
      } catch (e) {
        listing = null;
        setStatus(e.message, true);
      } finally {
        loading = false;
        renderMain();
      }
    }

    function goUp() {
      if (!listing || listing.parent === null || listing.parent === undefined) return;
      cwd = listing.parent;
      loadListing();
    }

    function renderCrumbs() {
      crumbs.innerHTML = '';
      if (!current) return;
      let items;
      if (listing && Array.isArray(listing.crumbs) && listing.crumbs.length) {
        items = listing.crumbs.map((c) => ({ name: c.name, path: c.path }));
      } else {
        items = [{ name: current.name, path: '' }];
        let acc = '';
        (cwd || '').split('/').filter(Boolean).forEach((part) => {
          acc = acc ? acc + '/' + part : part;
          items.push({ name: part, path: acc });
        });
      }
      items.forEach((it, i) => {
        if (i) crumbs.appendChild(el('span', { class: 'cloud-crumb-sep', text: '/' }));
        crumbs.appendChild(el('button', {
          class: 'cloud-crumb' + (i === items.length - 1 ? ' last' : ''), text: it.name, title: it.name,
          onclick: () => { cwd = it.path; loadListing(); },
        }));
      });
    }

    function renderMain() {
      renderCrumbs();
      upBtn.disabled = !listing || listing.parent === null || listing.parent === undefined;
      const canUse = !!(current && current.available);
      actions.classList.toggle('hidden', !canUse || mode !== 'open');
      saveBar.classList.toggle('hidden', !canUse || mode !== 'save');
      list.innerHTML = '';

      if (!current) {
        list.appendChild(el('div', { class: 'cloud-empty', text: 'Connect a cloud account or pick a synced folder on the left.' }));
        return;
      }
      if (!current.available) {
        const box = el('div', { class: 'cloud-unavail' });
        const ic = el('div', { class: 'cloud-unavail-icon' });
        ic.innerHTML = PROVIDER_SVG[current.id] || PROVIDER_SVG.folder;
        box.appendChild(ic);
        box.appendChild(el('h3', { text: current.name + ' folder was not found' }));
        box.appendChild(el('p', { text: 'The folder this entry points to no longer exists on this computer. Remove it or add the folder again.' }));
        const acts = el('div', { class: 'cloud-unavail-actions' });
        acts.appendChild(el('button', { class: 'btn sm', onclick: addFolderDialog }, [svgIcon('plus'), 'Add folder…']));
        box.appendChild(acts);
        list.appendChild(box);
        return;
      }
      if (loading) {
        list.appendChild(el('div', { class: 'cloud-empty', text: 'Loading…' }));
        return;
      }
      if (!listing) {
        list.appendChild(el('div', { class: 'cloud-empty', text: status.textContent || 'Could not open this folder.' }));
        return;
      }
      if (!listing.entries.length) {
        list.appendChild(el('div', { class: 'cloud-empty', text: 'This folder is empty.' }));
        return;
      }
      listing.entries.forEach((entry) => {
        const ext = (entry.ext || '').toLowerCase();
        const openable = entry.isDir || OPENABLE.includes(ext);
        const row = el('div', { class: 'cloud-row' + (!openable && mode === 'open' ? ' disabled' : ''), title: entry.name, onclick: () => entryClick(entry, openable) });
        if (entry.isDir) {
          const ic = el('span', { class: 'cloud-row-icon dir' });
          ic.appendChild(svgIcon('folder'));
          row.appendChild(ic);
        } else {
          row.appendChild(fileIcon(entry));
        }
        row.appendChild(el('div', { class: 'cloud-row-name', text: entry.name }));
        row.appendChild(el('div', { class: 'cloud-row-meta', text: entry.isDir ? '' : fmtBytes(entry.size) }));
        row.appendChild(el('div', { class: 'cloud-row-meta', text: fmtDate(entry.mtime) }));
        list.appendChild(row);
      });
    }

    function entryClick(entry, openable) {
      if (entry.isDir) {
        cwd = entry.path;
        loadListing();
        return;
      }
      if (mode === 'save') {
        saveName.value = entry.name;
        return;
      }
      if (!openable) {
        PDFE.toast('This file type cannot be opened in PDF Studio.', 'warn');
        return;
      }
      openEntry(entry);
    }

    async function openEntry(entry) {
      const ext = (entry.ext || '').toLowerCase();
      PDFE.busy(true, 'Opening ' + entry.name + '…');
      try {
        const url = current.type === 'account'
          ? '/api/cloud/account/file?account=' + encodeURIComponent(current.id) + '&path=' + encodeURIComponent(entry.path)
          : '/api/cloud/file?provider=' + encodeURIComponent(current.id) + '&path=' + encodeURIComponent(entry.path);
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) {
          let msg = 'Could not read file';
          try { msg = (await res.json()).error || msg; } catch (e) {}
          throw new Error(msg);
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (ext === 'pdf') {
          if (bytes.length < 5 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== '%PDF') throw new Error('Not a valid PDF file');
          await PDFE.loadBytes(bytes, entry.name);
          PDFE.toast('Opened ' + entry.name + ' from ' + current.name);
        } else {
          const file = new File([bytes], entry.name, { type: mimeFor(ext) });
          const pdfBytes = await PDFE.create.fileToPdf(file);
          await PDFE.loadBytes(pdfBytes, entry.name.replace(/\.[^.]+$/, '') + '.pdf');
          PDFE.toast('Converted ' + entry.name + ' to PDF');
        }
        m.close();
      } catch (e) {
        console.error(e);
        PDFE.toast('Could not open file: ' + e.message, 'error');
      } finally {
        PDFE.busy(false);
      }
    }

    async function saveHere() {
      if (!state.bytes) {
        PDFE.toast('Open or create a document first.', 'warn');
        return;
      }
      if (!current || !current.available) return;
      let name = (saveName.value || '').trim() || defaultSaveName();
      if (!/\.pdf$/i.test(name)) name += '.pdf';
      saveBtn.disabled = true;
      PDFE.busy(true, 'Saving to ' + current.name + '…');
      try {
        const bytes = await PDFE.buildPdf({});
        const res = current.type === 'account'
          ? await apiPost('/api/cloud/account/upload', { account: current.id, path: cwd, name, dataBase64: bytesToBase64(bytes) })
          : await apiPost('/api/cloud/upload', { provider: current.id, path: cwd, name, dataBase64: bytesToBase64(bytes) });
        state.dirty = false;
        PDFE.ui.updateStatus();
        PDFE.toast('Saved to ' + current.name + ': ' + (res.name || res.path));
        m.close();
      } catch (e) {
        console.error(e);
        PDFE.toast('Save to cloud failed: ' + e.message, 'error');
      } finally {
        PDFE.busy(false);
        saveBtn.disabled = false;
      }
    }

    async function uploadLocalFile(file) {
      if (!current || !current.available) return;
      PDFE.busy(true, 'Uploading ' + file.name + '…');
      try {
        const buf = await PDFE.readFileAsArrayBuffer(file);
        const b64 = bytesToBase64(new Uint8Array(buf));
        const res = current.type === 'account'
          ? await apiPost('/api/cloud/account/upload', { account: current.id, path: cwd, name: file.name, dataBase64: b64, overwrite: false })
          : await apiPost('/api/cloud/upload', { provider: current.id, path: cwd, name: file.name, dataBase64: b64, overwrite: false });
        PDFE.toast('Uploaded ' + res.name + ' to ' + current.name);
        await loadListing();
      } catch (e) {
        console.error(e);
        PDFE.toast('Upload failed: ' + e.message, 'error');
      } finally {
        PDFE.busy(false);
      }
    }

    function showNewFolder() {
      if (!current || !current.available) return;
      const existing = list.querySelector('.cloud-newfolder');
      if (existing) { existing.querySelector('input').focus(); return; }
      const row = el('div', { class: 'cloud-newfolder' });
      const inp = el('input', { type: 'text', placeholder: 'New folder name' });
      const create = async () => {
        const name = (inp.value || '').trim();
        if (!name) return;
        try {
          if (current.type === 'account') await apiPost('/api/cloud/account/folder', { account: current.id, path: cwd, name });
          else await apiPost('/api/cloud/folder', { provider: current.id, path: cwd, name });
          PDFE.toast('Created folder ' + name);
          await loadListing();
        } catch (e) {
          PDFE.toast('Could not create folder: ' + e.message, 'error');
        }
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
      row.append(inp, el('button', { class: 'btn sm primary', onclick: create }, 'Create'), el('button', { class: 'btn sm', onclick: () => row.remove() }, 'Cancel'));
      list.prepend(row);
      inp.focus();
    }

    async function removeProvider(p) {
      try {
        if (p.type === 'account') {
          await apiPost('/api/cloud/accounts/remove', { id: p.id });
          PDFE.toast('Disconnected ' + p.name);
        } else {
          await apiPost('/api/cloud/remove', { provider: p.id });
          PDFE.toast('Removed ' + p.name + ' from cloud drives');
        }
        const wasCurrent = current && current.id === p.id;
        await loadProviders(wasCurrent ? null : (current && current.id));
      } catch (e) {
        PDFE.toast('Could not remove: ' + e.message, 'error');
      }
    }

    function addFolderDialog() {
      const d = PDFE.ui.modal({
        title: 'Add synced folder',
        subtitle: 'Add a local folder that your cloud app syncs, or any folder on a network drive.',
        icon: 'folder',
        width: 'narrow',
      });
      const pathField = el('div', { class: 'field' });
      pathField.appendChild(el('label', { text: 'Folder path' }));
      const pathRow = el('div', { class: 'field-row' });
      const pathInp = el('input', { type: 'text', placeholder: 'C:\\Users\\You\\Google Drive' });
      const browseBtn = el('button', { class: 'btn shrink', onclick: pickFolder }, 'Browse…');
      pathRow.append(pathInp, browseBtn);
      pathField.appendChild(pathRow);
      pathField.appendChild(el('div', { class: 'hint', text: 'Pick the folder your cloud app syncs to, or any folder on a network drive.' }));

      const nameField = el('div', { class: 'field' });
      nameField.appendChild(el('label', { text: 'Display name (optional)' }));
      const nameInp = el('input', { type: 'text', placeholder: 'e.g. Google Drive' });
      nameField.appendChild(nameInp);

      const err = el('div', { class: 'cloud-status error' });
      d.body.append(pathField, nameField, err);
      d.footer.append(
        el('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'),
        el('button', { class: 'btn primary', onclick: submit }, [svgIcon('plus'), 'Add folder']),
      );

      async function pickFolder() {
        browseBtn.disabled = true;
        try {
          const res = await apiPost('/api/cloud/pick-folder', {});
          if (res && res.path) {
            pathInp.value = res.path;
            if (!nameInp.value.trim()) {
              const base = res.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
              if (base) nameInp.value = base;
            }
          }
        } catch (e) {
          err.textContent = 'Could not open the folder picker: ' + e.message;
        } finally {
          browseBtn.disabled = false;
        }
      }

      async function submit() {
        err.textContent = '';
        const path = (pathInp.value || '').trim();
        if (!path) { err.textContent = 'Enter a folder path or click Browse…'; return; }
        try {
          const res = await apiPost('/api/cloud/add', { path, name: (nameInp.value || '').trim() });
          d.close();
          PDFE.toast('Added synced folder');
          await loadProviders(res.id);
        } catch (e) {
          err.textContent = e.message;
        }
      }
    }

    setMode(mode);
    renderMain();
    loadProviders(opts.provider);
    return m;
  }

  function saveToCloud() {
    if (!state.bytes) {
      PDFE.toast('Open or create a document first.', 'warn');
      return;
    }
    openCloud({ mode: 'save' });
  }

  function init() {
    const btn = document.getElementById('btn-cloud');
    if (btn) btn.addEventListener('click', () => openCloud({ mode: 'open' }));
    const empty = document.getElementById('empty-cloud');
    if (empty) empty.addEventListener('click', () => openCloud({ mode: 'open' }));
  }

  PDFE.cloud = { open: openCloud, save: saveToCloud, connect: openConnectDialog, init };
})();
