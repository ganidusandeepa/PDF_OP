/* PDF Studio — password protection: encrypt on save, remove password, prompt for password on open */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { el, svgIcon, bytesToBase64, base64ToBytes } = PDFE;
  const state = PDFE.state;

  const ALGOS = [
    { id: 'AES-256', name: 'AES-256 (recommended)' },
    { id: 'AES-128', name: 'AES-128' },
    { id: 'RC4-128', name: 'RC4-128 (legacy readers)' },
  ];

  async function apiPost(path, obj) {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error((data && data.error) || ('Request failed (' + res.status + ')'));
    return data;
  }

  async function protectBytes(bytes, protection) {
    const res = await apiPost('/api/pdf/protect', {
      pdfBase64: bytesToBase64(bytes),
      userPassword: protection.userPassword,
      ownerPassword: protection.ownerPassword || protection.userPassword,
      algorithm: protection.algorithm || 'AES-256',
      permissions: protection.permissions || {},
    });
    return base64ToBytes(res.pdfBase64);
  }

  async function unprotectBytes(bytes, password) {
    const res = await apiPost('/api/pdf/unprotect', { pdfBase64: bytesToBase64(bytes), password });
    return base64ToBytes(res.pdfBase64);
  }

  function askPassword(name, wrong) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (done) return; done = true; resolve(v); };
      const m = PDFE.ui.modal({
        title: 'Password required',
        subtitle: (name || 'This PDF') + ' is protected. Enter the password to open it.',
        icon: 'lock',
        width: 'narrow',
      });
      const field = el('div', { class: 'field' });
      field.appendChild(el('label', { text: 'Password' }));
      const inp = el('input', { type: 'password', placeholder: 'Enter password', autocomplete: 'off' });
      field.appendChild(inp);
      const err = el('div', { class: 'protect-error' });
      if (wrong) err.textContent = 'Incorrect password — try again.';
      m.body.append(field, err);
      const submit = () => {
        const v = inp.value;
        if (!v) { err.textContent = 'Enter the password.'; inp.focus(); return; }
        finish(v);
        m.close();
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
      m.footer.append(
        el('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        el('button', { class: 'btn primary', onclick: submit }, [svgIcon('lock'), 'Unlock']),
      );
      const origClose = m.close;
      m.close = () => { origClose(); finish(null); };
      setTimeout(() => inp.focus(), 30);
    });
  }

  function updateButton() {
    const btn = document.getElementById('btn-protect');
    if (!btn) return;
    const on = !!state.protection;
    btn.classList.toggle('active', on);
    btn.title = on ? 'Password protection is on — click to change or remove it' : 'Password protect this PDF';
  }

  function openDialog() {
    if (!state.bytes) { PDFE.toast('Open a PDF first.', 'warn'); return; }
    const m = PDFE.ui.modal({
      title: 'Password protect PDF',
      subtitle: 'Encrypt this PDF so it asks for a password before opening.',
      icon: 'lock',
      width: 'narrow',
    });
    const protectedNow = !!state.protection;
    if (protectedNow) {
      const box = el('div', { class: 'protect-banner' });
      box.appendChild(el('div', { class: 'protect-banner-title', text: 'This document is password protected' }));
      box.appendChild(el('div', { class: 'protect-banner-sub', text: 'Saving writes an encrypted PDF (' + (state.protection.algorithm || 'AES-256') + ').' }));
      m.body.appendChild(box);
    }

    const userField = el('div', { class: 'field' });
    userField.appendChild(el('label', { text: 'Password to open' }));
    const userInp = el('input', { type: 'password', placeholder: 'Enter a password', autocomplete: 'new-password' });
    userField.appendChild(userInp);
    m.body.appendChild(userField);

    const confirmField = el('div', { class: 'field' });
    confirmField.appendChild(el('label', { text: 'Confirm password' }));
    const confirmInp = el('input', { type: 'password', placeholder: 'Repeat the password', autocomplete: 'new-password' });
    confirmField.appendChild(confirmInp);
    m.body.appendChild(confirmField);

    const ownerField = el('div', { class: 'field' });
    ownerField.appendChild(el('label', { text: 'Owner password (optional)' }));
    const ownerInp = el('input', { type: 'password', placeholder: 'Defaults to the password above', autocomplete: 'new-password' });
    ownerField.appendChild(ownerInp);
    ownerField.appendChild(el('div', { class: 'hint', text: 'Used to change permissions or remove the password. Set a different one if others should only open the file.' }));
    m.body.appendChild(ownerField);

    const algoField = el('div', { class: 'field' });
    algoField.appendChild(el('label', { text: 'Encryption' }));
    const algoSel = el('select');
    ALGOS.forEach((a) => algoSel.appendChild(el('option', { value: a.id, text: a.name })));
    if (state.protection && state.protection.algorithm) algoSel.value = state.protection.algorithm;
    algoField.appendChild(algoSel);
    m.body.appendChild(algoField);

    const permField = el('div', { class: 'field' });
    permField.appendChild(el('label', { text: 'Allow' }));
    const perms = { print: true, copy: true, modify: true, annotate: true };
    if (state.protection && state.protection.permissions) Object.assign(perms, state.protection.permissions);
    const permBox = el('div', { class: 'protect-perms' });
    [['print', 'Printing'], ['copy', 'Copying text and graphics'], ['modify', 'Editing content and pages'], ['annotate', 'Annotations and form filling']].forEach(([key, label]) => {
      const row = el('label', { class: 'protect-check' });
      const cb = el('input', { type: 'checkbox' });
      cb.checked = !!perms[key];
      cb.dataset.perm = key;
      row.append(cb, el('span', { text: label }));
      permBox.appendChild(row);
    });
    permField.appendChild(permBox);
    m.body.appendChild(permField);

    const err = el('div', { class: 'protect-error' });
    m.body.appendChild(err);

    async function apply(saveNow) {
      err.textContent = '';
      const pwd = userInp.value;
      if (!pwd) { err.textContent = 'Enter a password to open the PDF.'; userInp.focus(); return; }
      if (pwd !== confirmInp.value) { err.textContent = 'The passwords do not match.'; confirmInp.focus(); return; }
      const permissions = {};
      permBox.querySelectorAll('input[data-perm]').forEach((cb) => { permissions[cb.dataset.perm] = cb.checked; });
      state.protection = {
        userPassword: pwd,
        ownerPassword: ownerInp.value || pwd,
        algorithm: algoSel.value,
        permissions,
      };
      PDFE.markDirty();
      updateButton();
      m.close();
      PDFE.toast('Password protection on — saving writes an encrypted PDF');
      if (saveNow) await PDFE.save();
    }

    if (protectedNow) {
      m.footer.appendChild(el('button', { class: 'btn', onclick: () => {
        state.protection = null;
        PDFE.markDirty();
        updateButton();
        m.close();
        PDFE.toast('Password protection removed — saving writes an unprotected PDF');
      } }, [svgIcon('lock'), 'Remove password']));
    }
    m.footer.appendChild(el('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'));
    m.footer.appendChild(el('button', { class: 'btn', onclick: () => apply(false) }, 'Apply'));
    m.footer.appendChild(el('button', { class: 'btn primary', onclick: () => apply(true) }, [svgIcon('lock'), 'Protect & Save']));
    setTimeout(() => userInp.focus(), 30);
  }

  function init() {
    const btn = document.getElementById('btn-protect');
    if (btn) btn.addEventListener('click', openDialog);
    updateButton();
  }

  PDFE.protect = { open: openDialog, askPassword, protectBytes, unprotectBytes, refresh: updateButton, init };
})();
