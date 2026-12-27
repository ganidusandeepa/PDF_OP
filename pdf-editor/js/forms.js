/* PDF Studio — forms: builder tools, fill mode, field list, Fill & Sign */
(function () {
  'use strict';
  const PDFE = window.PDFE;
  const { $, $$, el, svgIcon, uid } = PDFE;
  const state = PDFE.state;

  const FIELD_TOOLS = [
    ['form-text', 'Text field', 'textfield'],
    ['form-checkbox', 'Checkbox', 'checkbox'],
    ['form-dropdown', 'Dropdown menu', 'dropdown'],
    ['form-radio', 'Radio buttons', 'radio'],
    ['form-date', 'Date field', 'calendar'],
    ['form-calc', 'Calculation field', 'calc'],
  ];

  function openFormsMenu(anchor) {
    const items = [
      { label: 'Fill & Sign', icon: 'signature', sub: 'Fill forms, sign', action: openFillSign },
      { sep: true },
      { label: 'Fill form fields', icon: 'edit-text', sub: state.fillMode ? 'On' : 'Off', action: () => PDFE.annotations.setFillMode(!state.fillMode) },
      { label: 'Place signature', icon: 'signature', sub: 'G', action: () => { PDFE.setTool('signature'); PDFE.toast('Click on the page to place your signature'); } },
      { sep: true },
      { label: 'Build a form', icon: 'forms', sub: 'Add fields', action: () => {
        PDFE.ui.menu(anchor, FIELD_TOOLS.map(([tool, label, icon]) => ({
          label, icon, action: () => { PDFE.setTool(tool); PDFE.toast('Click on the page to place: ' + label); },
        })));
      } },
      { label: 'Show form fields panel', icon: 'organize', action: () => PDFE.ui.showPanel('forms') },
    ];
    PDFE.ui.menu(anchor, items);
  }

  function openFillSign() {
    if (!state.bytes) { PDFE.toast('Open a PDF first', 'warn'); return; }
    const fields = state.pdfFields.length + state.annotations.filter(a => a.type === 'formField').length;
    const modal = PDFE.ui.modal({ title: 'Fill & Sign', subtitle: 'Fill out form fields and place your signature anywhere on the document.', icon: 'signature', width: 'wide' });
    modal.body.appendChild(el('div', { class: 'callout-info', style: { marginBottom: '12px' } }, [svgIcon('info'), el('span', { text: fields ? `${fields} form field${fields === 1 ? '' : 's'} detected in this document. Turn on filling to type, check and select values directly on the page.` : 'No form fields detected yet — you can still sign, add text or build fields with the Forms menu.' })]));

    const grid = el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' } });
    const card = (icon, title, desc, onClick) => {
      const b = el('button', { class: 'btn', style: { height: 'auto', padding: '12px', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', textAlign: 'left', whiteSpace: 'normal' }, onclick: onClick }, [
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '7px', fontWeight: '700', fontSize: '13px' } }, [svgIcon(icon), title]),
        el('div', { style: { fontSize: '11.5px', color: 'var(--muted)', fontWeight: '400', lineHeight: '1.45' }, text: desc }),
      ]);
      return b;
    };
    grid.appendChild(card('edit-text', 'Fill form fields', 'Turn on fill mode and click any field to type, check boxes or pick from dropdowns. Values are written into the PDF when you save.', () => {
      modal.close();
      PDFE.annotations.setFillMode(true);
    }));
    grid.appendChild(card('signature', 'Place signature', 'Draw, type or upload a signature, then click on the page to place it. Resize and rotate it with the handles.', () => {
      modal.close();
      PDFE.setTool('signature');
      PDFE.toast('Click on the page where the signature should go');
    }));
    grid.appendChild(card('calendar', 'Add today’s date', 'Stamp the current date as an editable text box on this page.', () => {
      modal.close();
      const a = { type: 'text', page: state.currentPage, x: 60, y: 60, w: 140, h: 26, text: new Date().toLocaleDateString(), fontSize: 12, fontFamily: 'sans', color: '#111827', bold: false, italic: false, align: 'left', bg: '#ffffff', border: '#cbd5e1', padX: 4, padY: 3 };
      PDFE.history.snapshot('add date');
      PDFE.addAnnotation(a);
      PDFE.setTool('select');
      PDFE.selectAnnotation(a.id);
    }));
    grid.appendChild(card('text', 'Add text', 'Place a text box anywhere — name, title, address or notes.', () => {
      modal.close();
      PDFE.setTool('text');
      PDFE.toast('Click on the page to place a text box');
    }));
    grid.appendChild(card('forms', 'Build form fields', 'Add text fields, checkboxes, dropdowns, radio buttons, date pickers and calculation fields.', () => {
      modal.close();
      PDFE.setTool('form-text');
      PDFE.toast('Click on the page to place a text field');
    }));
    grid.appendChild(card('check', 'Done filling', 'Turn off fill mode and review the document. Save to write all values into the PDF.', () => {
      modal.close();
      PDFE.annotations.setFillMode(false);
    }));
    modal.body.appendChild(grid);
    modal.footer.appendChild(el('button', { class: 'btn primary', text: 'Close', onclick: modal.close }));
  }

  function renderFormList() {
    const list = $('#form-list');
    if (!list) return;
    list.innerHTML = '';
    const built = state.annotations.filter(a => a.type === 'formField');
    const existing = state.pdfFields;
    if (!built.length && !existing.length) {
      list.appendChild(el('div', { class: 'empty-note', text: 'No form fields in this document. Use the Forms menu to add text fields, checkboxes, dropdowns, radio buttons, date pickers or calculation fields.' }));
      return;
    }
    if (existing.length) {
      list.appendChild(el('div', { class: 'panel-head', style: { padding: '6px 4px 4px' }, text: 'PDF form fields' }));
      const seen = new Set();
      for (const f of existing) {
        if (seen.has(f.name)) continue;
        seen.add(f.name);
        const typeLabel = f.type === 'Tx' ? 'text' : f.type === 'Ch' ? 'choice' : f.checkBox ? 'checkbox' : f.radioButton ? 'radio' : 'field';
        const row = el('div', { class: 'fl-item', title: 'Go to field on page ' + f.page, onclick: () => { PDFE.viewer.goToPage(f.page); if (!state.fillMode) PDFE.annotations.setFillMode(true); } });
        row.appendChild(svgIcon(typeLabel === 'checkbox' ? 'checkbox' : typeLabel === 'radio' ? 'radio' : typeLabel === 'choice' ? 'dropdown' : 'textfield'));
        row.appendChild(el('span', { class: 'fl-name', text: f.name }));
        row.appendChild(el('span', { class: 'fl-type', text: typeLabel + ' · p.' + f.page }));
        list.appendChild(row);
      }
    }
    if (built.length) {
      list.appendChild(el('div', { class: 'panel-head', style: { padding: '10px 4px 4px' }, text: 'Built in PDF Studio' }));
      for (const a of built) {
        const icon = { text: 'textfield', checkbox: 'checkbox', dropdown: 'dropdown', radio: 'radio', date: 'calendar', calc: 'calc' }[a.fieldType] || 'forms';
        const row = el('div', { class: 'fl-item', title: 'Select field on page ' + a.page, onclick: () => { PDFE.viewer.goToPage(a.page); PDFE.setTool('select'); PDFE.selectAnnotation(a.id); } });
        row.appendChild(svgIcon(icon));
        row.appendChild(el('span', { class: 'fl-name', text: a.name || '(unnamed)' }));
        row.appendChild(el('span', { class: 'fl-type', text: a.fieldType + ' · p.' + a.page }));
        list.appendChild(row);
      }
    }
  }

  PDFE.forms = { openFormsMenu, openFillSign, renderFormList, FIELD_TOOLS };
})();
