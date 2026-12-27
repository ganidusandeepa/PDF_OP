/* PDF Studio — shared reviews: share links, threaded comments, live annotation sync */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, uid, fmtTime, escapeHtml } = PDFE;
  const state = PDFE.state;

  let sse = null;
  let applyingRemote = false;

  function absolute(url) {
    if (/^https?:/i.test(url)) return url;
    return location.origin + url;
  }

  function initials(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
  }

  function ensureName() {
    return new Promise((resolve) => {
      let saved = '';
      try { saved = localStorage.getItem('pdfe.reviewName') || ''; } catch (e) {}
      if (saved) { state.author = saved; resolve(saved); return; }
      const modal = PDFE.ui.modal({ title: 'Join the review', subtitle: 'Your name appears next to your comments and annotations.', icon: 'share', width: 'narrow' });
      const f = el('div', { class: 'field' });
      f.appendChild(el('label', { text: 'Your name' }));
      const inp = el('input', { type: 'text', placeholder: 'e.g. Alex Morgan', value: state.author === 'You' ? '' : state.author });
      f.appendChild(inp);
      modal.body.appendChild(f);
      const ok = () => {
        const name = inp.value.trim() || 'Guest';
        state.author = name;
        try { localStorage.setItem('pdfe.reviewName', name); } catch (e) {}
        PDFE.saveSettings();
        modal.close();
        resolve(name);
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
      modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Join review', onclick: ok }));
      setTimeout(() => inp.focus(), 40);
    });
  }

  function subscribeReview(id) {
    if (sse) { try { sse.close(); } catch (e) {} sse = null; }
    sse = PDFE.api.subscribe('reviews', id, {
      comment: (comment) => {
        if (!state.comments.some(c => c.id === comment.id)) state.comments.push(comment);
        PDFE.ui.updatePanels();
        if (comment.author !== state.author) PDFE.toast(comment.author + ' commented on page ' + (comment.page || '—'), 'info');
      },
      comments: (comments) => {
        state.comments = comments || [];
        PDFE.ui.updatePanels();
      },
      annotations: (data) => {
        applyRemoteAnnotations(data);
      },
    });
  }

  function applyRemoteAnnotations(data) {
    applyingRemote = true;
    try {
      const incoming = data.annotations || [];
      const deleted = new Set(data.deleted || []);
      const byId = new Map(state.annotations.map(a => [a.id, a]));
      for (const id of deleted) byId.delete(id);
      for (const a of incoming) {
        const prev = byId.get(a.id);
        if (prev) {
          if ((a.updatedAt || 0) >= (prev.updatedAt || 0)) {
            for (const k of Object.keys(prev)) if (!(k in a)) delete prev[k];
            Object.assign(prev, a);
          }
        } else {
          byId.set(a.id, a);
        }
      }
      state.annotations = Array.from(byId.values());
      if (state.selectedId && !state.annotations.some(a => a.id === state.selectedId)) state.selectedId = null;
      for (let i = 1; i <= state.pageSizes.length; i++) PDFE.viewer.renderAnnotations(i);
      PDFE.ui.updatePanels();
      PDFE.ui.updateProps();
    } finally {
      applyingRemote = false;
    }
  }

  /* ---------- Share modal ---------- */
  function openShare() {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    if (!PDFE.api.online) {
      const modal = PDFE.ui.modal({ title: 'Share for Review', icon: 'share', width: 'wide' });
      modal.body.appendChild(el('div', { class: 'callout-info warn', style: { marginBottom: '12px' } }, [svgIcon('info'), el('span', { text: 'Shared reviews need the local server. Start it from the project folder, then reload this page:' })]));
      modal.body.appendChild(el('pre', { style: { background: 'var(--panel-2)', border: '1px solid var(--line)', borderRadius: '8px', padding: '10px 12px', fontSize: '12.5px', margin: '0 0 10px' }, text: 'python server.py' }));
      modal.body.appendChild(el('div', { class: 'prop-hint', text: 'Everything else in PDF Studio works without the server. With the server running you get share links, live comments, threaded replies, e-signature tracking and phone camera capture.' }));
      modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Got it', onclick: modal.close }));
      return;
    }
    if (state.review) { showShareLink(state.review); return; }

    const modal = PDFE.ui.modal({ title: 'Share for Review', subtitle: 'Anyone with the link can view the PDF, leave comments and reply in threads — no attachments needed.', icon: 'share', width: 'wide' });
    const nameField = el('div', { class: 'field' });
    nameField.appendChild(el('label', { text: 'Your name (shown on comments and annotations)' }));
    const nameInp = el('input', { type: 'text', value: state.author === 'You' ? '' : state.author, placeholder: 'Your name' });
    nameField.appendChild(nameInp);
    modal.body.appendChild(nameField);
    const titleField = el('div', { class: 'field' });
    titleField.appendChild(el('label', { text: 'Document title' }));
    const titleInp = el('input', { type: 'text', value: state.name });
    titleField.appendChild(titleInp);
    modal.body.appendChild(titleField);
    modal.body.appendChild(el('div', { class: 'callout-info' }, [svgIcon('info'), el('span', { text: 'Reviewers see the current PDF plus your annotations. New comments, replies and markup sync live between everyone who has the link.' })]));
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    modal.footer.appendChild(el('button', { class: 'btn primary', onclick: async () => {
      const owner = nameInp.value.trim() || 'Owner';
      state.author = owner;
      PDFE.saveSettings();
      modal.close();
      PDFE.busy(true, 'Creating share link…');
      try {
        const res = await PDFE.api.createReview({
          title: titleInp.value.trim() || state.name,
          owner,
          bytes: state.bytes,
          annotations: state.annotations.filter(a => !a.imported),
        });
        state.review = { id: res.id, title: titleInp.value.trim() || state.name, owner, url: absolute(res.url), _deleted: [] };
        state.comments = [];
        subscribeReview(res.id);
        PDFE.busy(false);
        showShareLink(state.review);
        PDFE.ui.updateStatus();
        PDFE.ui.updatePanels();
      } catch (e) {
        PDFE.busy(false);
        PDFE.toast('Could not create share link: ' + e.message, 'error', 5000);
      }
    } }, [svgIcon('share'), 'Create share link']));
  }

  function showShareLink(review) {
    const modal = PDFE.ui.modal({ title: 'Shared Review is Live', subtitle: 'Share this link with reviewers. Comments and markup sync in real time.', icon: 'share', width: 'wide' });
    modal.body.appendChild(el('div', { class: 'callout-info ok', style: { marginBottom: '12px' } }, [svgIcon('check'), el('span', { text: 'Live — anyone with this link can view, comment, reply and annotate.' })]));
    const f = el('div', { class: 'field' });
    f.appendChild(el('label', { text: 'Review link' }));
    const box = el('div', { class: 'link-box' });
    const inp = el('input', { type: 'text', readonly: true, value: review.url });
    inp.addEventListener('focus', () => inp.select());
    box.appendChild(inp);
    box.appendChild(el('button', { class: 'btn sm', onclick: () => { navigator.clipboard && navigator.clipboard.writeText(review.url).then(() => PDFE.toast('Link copied')); } }, [svgIcon('copy'), 'Copy']));
    box.appendChild(el('button', { class: 'btn sm', onclick: () => window.open(review.url, '_blank') }, [svgIcon('open'), 'Open']));
    f.appendChild(box);
    modal.body.appendChild(f);
    modal.body.appendChild(el('div', { class: 'prop-hint', text: 'Open the link in another tab or send it to reviewers. Comments appear in the Comments panel on the left; annotations sync automatically.' }));
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Stop sharing', onclick: () => {
      state.review = null;
      if (sse) { try { sse.close(); } catch (e) {} sse = null; }
      modal.close();
      PDFE.ui.updateStatus();
      PDFE.ui.updatePanels();
      PDFE.toast('Stopped sharing in this tab');
    } }));
    modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Done', onclick: modal.close }));
  }

  /* ---------- Review view (/r/<id>) ---------- */
  async function openReviewView(id) {
    PDFE.busy(true, 'Joining shared review…');
    try {
      const rev = await PDFE.api.getReview(id);
      const res = await fetch(absolute(rev.pdfUrl));
      const bytes = new Uint8Array(await res.arrayBuffer());
      state.mode = 'review';
      state.review = { id: rev.id, title: rev.title, owner: rev.owner, url: location.origin + '/r/' + rev.id, _deleted: [] };
      state.comments = rev.comments || [];
      await PDFE.loadBytes(bytes, rev.title || 'Shared review.pdf');
      state.mode = 'review';
      state.review = { id: rev.id, title: rev.title, owner: rev.owner, url: location.origin + '/r/' + rev.id, _deleted: [] };
      state.comments = rev.comments || [];
      state.annotations = (rev.annotations || []).concat(state.annotations.filter(a => a.imported));
      for (let i = 1; i <= state.pageSizes.length; i++) PDFE.viewer.renderAnnotations(i);
      PDFE.busy(false);
      await ensureName();
      subscribeReview(rev.id);
      updateReviewBanner();
      PDFE.ui.updateAll();
      PDFE.ui.showPanel('comments');
      PDFE.toast('Joined review — ' + rev.title);
    } catch (e) {
      PDFE.busy(false);
      console.error(e);
      PDFE.toast('Could not join review: ' + e.message, 'error', 5000);
    }
  }

  function updateReviewBanner() {
    const banner = $('#review-banner');
    if (!banner) return;
    if (state.mode !== 'review' || !state.review) { banner.className = 'banner hidden'; banner.innerHTML = ''; return; }
    banner.className = 'banner review';
    banner.innerHTML = '';
    banner.appendChild(el('span', { class: 'banner-title', text: 'Shared review' }));
    banner.appendChild(el('span', { text: `${state.review.title} · Owner: ${state.review.owner} · You are ${state.author}` }));
    banner.appendChild(el('span', { class: 'banner-spacer' }));
    banner.appendChild(el('button', { onclick: () => { PDFE.ui.showPanel('comments'); } }, [svgIcon('comment'), 'Comments']));
    banner.appendChild(el('button', { onclick: () => { navigator.clipboard && navigator.clipboard.writeText(state.review.url).then(() => PDFE.toast('Link copied')); } }, [svgIcon('copy'), 'Copy link']));
    banner.appendChild(el('button', { onclick: () => changeName() }, [svgIcon('edit-text'), 'Change name']));
  }

  function changeName() {
    const modal = PDFE.ui.modal({ title: 'Change display name', icon: 'edit-text', width: 'narrow' });
    const f = el('div', { class: 'field' });
    f.appendChild(el('label', { text: 'Your name' }));
    const inp = el('input', { type: 'text', value: state.author });
    f.appendChild(inp);
    modal.body.appendChild(f);
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Save', onclick: () => {
      state.author = inp.value.trim() || 'Guest';
      try { localStorage.setItem('pdfe.reviewName', state.author); } catch (e) {}
      PDFE.saveSettings();
      modal.close();
      updateReviewBanner();
      PDFE.ui.updatePanels();
    } }));
  }

  /* ---------- Comments ---------- */
  async function postComment(text, opts) {
    opts = opts || {};
    if (!state.review) { PDFE.toast('Share the document first to add comments', 'warn'); return; }
    text = String(text || '').trim();
    if (!text) return;
    try {
      const res = await PDFE.api.addComment(state.review.id, {
        author: state.author, text, page: opts.page !== undefined ? opts.page : state.currentPage,
        x: opts.x, y: opts.y, parentId: opts.parentId || null,
      });
      if (res && res.comment && !state.comments.some(c => c.id === res.comment.id)) state.comments.push(res.comment);
      PDFE.ui.updatePanels();
    } catch (e) {
      PDFE.toast('Could not post comment: ' + e.message, 'error');
    }
  }

  async function resolveComment(cid, resolved) {
    if (!state.review) return;
    try {
      await PDFE.api.resolveComment(state.review.id, cid, resolved);
      const c = state.comments.find(x => x.id === cid);
      if (c) c.resolved = resolved;
      PDFE.ui.updatePanels();
    } catch (e) { PDFE.toast('Could not update comment', 'error'); }
  }

  async function deleteComment(cid) {
    if (!state.review) return;
    try {
      await PDFE.api.deleteComment(state.review.id, cid);
      state.comments = state.comments.filter(c => c.id !== cid && c.parentId !== cid);
      PDFE.ui.updatePanels();
    } catch (e) { PDFE.toast('Could not delete comment', 'error'); }
  }

  function openCommentComposer() {
    if (!state.review) { openShare(); return; }
    const page = state.currentPage;
    const modal = PDFE.ui.modal({ title: 'Add comment', subtitle: 'Commenting on page ' + page, icon: 'comment', width: 'narrow' });
    const ta = el('textarea', { placeholder: 'Write your comment…', style: { width: '100%', minHeight: '100px' } });
    modal.body.appendChild(ta);
    modal.footer.appendChild(el('button', { class: 'btn', text: 'Cancel', onclick: modal.close }));
    modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Post comment', onclick: async () => {
      if (!ta.value.trim()) { PDFE.toast('Write a comment first', 'warn'); return; }
      modal.close();
      await postComment(ta.value, { page });
    } }));
    setTimeout(() => ta.focus(), 40);
  }

  function renderComments() {
    const list = $('#comment-list');
    if (!list) return;
    list.innerHTML = '';
    const badge = $('#comment-badge');
    if (!state.review) {
      if (badge) badge.classList.add('hidden');
      list.appendChild(el('div', { class: 'empty-note', text: 'Share this PDF for review to collect comments and reply in threads. Everyone with the link sees comments and annotations live.' }));
      list.appendChild(el('button', { class: 'btn sm primary', style: { margin: '4px 8px' }, onclick: () => openShare() }, [svgIcon('share'), 'Share for review']));
      return;
    }
    const top = state.comments.filter(c => !c.parentId);
    const unresolved = top.filter(c => !c.resolved).length;
    if (badge) { badge.classList.toggle('hidden', unresolved === 0); badge.textContent = String(unresolved); }
    if (!top.length) {
      list.appendChild(el('div', { class: 'empty-note', text: 'No comments yet. Click “Comment” to start a thread on the current page.' }));
      return;
    }
    top.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    for (const c of top) {
      const card = el('div', { class: 'comment-card' + (c.resolved ? ' resolved' : '') });
      const head = el('div', { class: 'cc-head' });
      head.appendChild(el('div', { class: 'cc-avatar', text: initials(c.author) }));
      head.appendChild(el('span', { class: 'cc-author', text: c.author }));
      head.appendChild(el('span', { class: 'cc-time', text: fmtTime(c.createdAt) }));
      card.appendChild(head);
      card.appendChild(el('div', { class: 'cc-text', text: c.text }));
      if (c.page) {
        const pg = el('span', { class: 'cc-page', text: 'Page ' + c.page, onclick: () => PDFE.viewer.goToPage(c.page) });
        card.appendChild(pg);
      }
      const replies = state.comments.filter(r => r.parentId === c.id).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      if (replies.length) {
        const rep = el('div', { class: 'comment-replies' });
        for (const r of replies) {
          const rc = el('div', { class: 'comment-reply' });
          const rh = el('div', { class: 'cc-head' });
          rh.appendChild(el('div', { class: 'cc-avatar', text: initials(r.author) }));
          rh.appendChild(el('span', { class: 'cc-author', text: r.author }));
          rh.appendChild(el('span', { class: 'cc-time', text: fmtTime(r.createdAt) }));
          rc.appendChild(rh);
          rc.appendChild(el('div', { class: 'cc-text', text: r.text }));
          rep.appendChild(rc);
        }
        card.appendChild(rep);
      }
      const actions = el('div', { class: 'cc-actions' });
      const replyBtn = el('button', { onclick: () => {
        const box = card.querySelector('.reply-box');
        if (box) { box.remove(); return; }
        const rb = el('div', { class: 'reply-box' });
        const inp = el('input', { type: 'text', placeholder: 'Reply…' });
        const send = el('button', { text: 'Reply', onclick: async () => { const v = inp.value.trim(); if (!v) return; await postComment(v, { page: c.page, parentId: c.id }); } });
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') send.click(); });
        rb.append(inp, send);
        card.appendChild(rb);
        inp.focus();
      } }, [svgIcon('reply'), 'Reply']);
      actions.appendChild(replyBtn);
      actions.appendChild(el('button', { onclick: () => resolveComment(c.id, !c.resolved) }, [svgIcon('check'), c.resolved ? 'Reopen' : 'Resolve']));
      if (c.author === state.author || state.review.owner === state.author) {
        actions.appendChild(el('button', { onclick: () => deleteComment(c.id) }, [svgIcon('trash'), 'Delete']));
      }
      card.appendChild(actions);
      list.appendChild(card);
    }
  }

  PDFE.collab = { openShare, openReviewView, updateReviewBanner, renderComments, openCommentComposer, postComment };
})();
