import { escapeHtml, fieldTypeLabelHu, fieldTypeOptions, formatDateHu, formatDateTimeHu, formatNumberHu } from './format.js';

const modalRoot = document.getElementById('modal-root');
let activeCloseHandler = null;
let keydownBound = false;

function ensureKeydownListener() {
  if (keydownBound) return;
  keydownBound = true;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalRoot.classList.contains('hidden')) {
      closeModal();
    }
  });
}

export function closeModal() {
  if (activeCloseHandler) {
    const fn = activeCloseHandler;
    activeCloseHandler = null;
    fn();
  }
  modalRoot.innerHTML = '';
  modalRoot.classList.add('hidden');
  modalRoot.setAttribute('aria-hidden', 'true');
}

function openModalShell({ id, title, wide = false, bodyHtml, footerHtml, onClose, focusSelector }) {
  ensureKeydownListener();
  activeCloseHandler = onClose || null;

  modalRoot.innerHTML = `
    <div class="modal-backdrop" data-modal-close></div>
    <div id="${escapeHtml(id)}" class="modal-dialog${wide ? ' modal-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="${escapeHtml(id)}-title">
      <div class="modal-header">
        <h2 id="${escapeHtml(id)}-title" class="modal-title">${escapeHtml(title)}</h2>
        <button type="button" class="icon-btn-sm" data-modal-close aria-label="Bezárás" title="Bezárás">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M18 6 6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;
  modalRoot.classList.remove('hidden');
  modalRoot.setAttribute('aria-hidden', 'false');

  modalRoot.querySelectorAll('[data-modal-close]').forEach((el) => {
    el.addEventListener('click', () => closeModal());
  });

  const dialog = modalRoot.querySelector('.modal-dialog');
  if (focusSelector) {
    const target = dialog.querySelector(focusSelector);
    if (target) requestAnimationFrame(() => target.focus());
  }
  return dialog;
}

function wirePasswordToggles(root) {
  root.querySelectorAll('.toggle-visibility-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = root.querySelector(`#${btn.dataset.target}`);
      if (!input) return;
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      btn.textContent = showing ? 'Mutat' : 'Elrejt';
    });
  });
}

function renderDynamicFieldInput(field, rawValue) {
  const inputId = `rec-field-${field.id}`;
  const reqStar = field.required ? '<span class="required-star" aria-hidden="true">*</span>' : '';

  if (field.type === 'boolean') {
    const checked = Boolean(rawValue);
    return `
      <div class="form-field">
        <label class="checkbox-row" for="${escapeHtml(inputId)}">
          <input id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}" type="checkbox" ${checked ? 'checked' : ''}>
          <span>${escapeHtml(field.name)}</span>
        </label>
      </div>
    `;
  }

  let controlHtml = '';
  if (field.type === 'textarea') {
    controlHtml = `<textarea id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}" rows="3">${escapeHtml(rawValue ?? '')}</textarea>`;
  } else if (field.type === 'number') {
    const valStr = rawValue === null || rawValue === undefined ? '' : String(rawValue);
    controlHtml = `<input id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}" type="text" inputmode="decimal" value="${escapeHtml(valStr)}" placeholder="pl. 12 vagy 3,5">`;
  } else if (field.type === 'date') {
    controlHtml = `<input id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}" type="date" value="${escapeHtml(rawValue ?? '')}">`;
  } else if (field.type === 'select') {
    const current = String(rawValue ?? '');
    const opts = Array.isArray(field.options) ? field.options : [];
    const optionsHtml = [
      `<option value="">— Válasszon —</option>`,
      ...opts.map(
        (opt) => `<option value="${escapeHtml(opt)}"${opt === current ? ' selected' : ''}>${escapeHtml(opt)}</option>`,
      ),
    ];
    if (current && !opts.includes(current)) {
      optionsHtml.push(`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)} (korábbi)</option>`);
    }
    controlHtml = `<select id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}">${optionsHtml.join('')}</select>`;
  } else {
    controlHtml = `<input id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}" type="text" value="${escapeHtml(rawValue ?? '')}">`;
  }

  return `
    <div class="form-field">
      <label for="${escapeHtml(inputId)}">${escapeHtml(field.name)}${reqStar}</label>
      ${controlHtml}
    </div>
  `;
}

export function openRecordModal({ fields, record = null, initialValues = null, onSubmit, onReloadRecord, onDuplicate }) {
  const isEdit = Boolean(record);
  const seed = isEdit ? record?.values : initialValues;
  const fieldsHtml = fields
    .map((f) => renderDynamicFieldInput(f, seed?.[f.id]))
    .join('');

  let auditHtml = '';
  if (isEdit) {
    const createdBy = record.createdBy || 'Ismeretlen';
    const updatedBy = record.updatedBy || createdBy;
    auditHtml = `
      <div class="record-audit-meta">
        <span><strong>Létrehozta:</strong> ${escapeHtml(createdBy)} (${escapeHtml(formatDateTimeHu(record.createdAt))})</span>
        <span><strong>Utoljára módosította:</strong> ${escapeHtml(updatedBy)} (${escapeHtml(formatDateTimeHu(record.updatedAt))})</span>
      </div>
    `;
  }

  const footerHtml = isEdit
    ? `
      <div class="modal-footer-group">
        ${onDuplicate ? '<button id="record-duplicate-btn" type="button" class="btn btn-ghost btn-sm">Másolás</button>' : ''}
      </div>
      <div class="modal-footer-group">
        <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
        <button id="record-save-btn" type="submit" form="record-form" class="btn btn-primary">Módosítások mentése</button>
      </div>
    `
    : `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="record-save-btn" type="submit" form="record-form" class="btn btn-primary">Sor hozzáadása</button>
    `;

  const dialog = openModalShell({
    id: 'modal-record',
    title: isEdit ? 'Sor szerkesztése' : 'Új sor hozzáadása',
    bodyHtml: `
      ${auditHtml}
      <form id="record-form" novalidate class="stack-form">
        ${fieldsHtml}
        <div id="record-conflict-box" class="conflict-box hidden" role="alert">
          <span id="record-conflict-text"></span>
          <div>
            <button id="reload-conflict-btn" type="button" class="btn btn-secondary btn-sm">Friss adatok betöltése</button>
          </div>
        </div>
        <div id="record-form-error" class="form-error hidden" role="alert"></div>
      </form>
    `,
    footerHtml,
    focusSelector: fields[0] ? `#rec-field-${fields[0].id}` : null,
  });

  if (isEdit && onDuplicate) {
    dialog.querySelector('.modal-footer')?.classList.add('modal-footer-split');
    dialog.querySelector('#record-duplicate-btn')?.addEventListener('click', () => {
      onDuplicate(record);
    });
  }

  const form = dialog.querySelector('#record-form');
  const errBox = dialog.querySelector('#record-form-error');
  const conflictBox = dialog.querySelector('#record-conflict-box');
  const conflictText = dialog.querySelector('#record-conflict-text');
  const reloadBtn = dialog.querySelector('#reload-conflict-btn');
  const saveBtn = dialog.querySelector('#record-save-btn');
  let latestRecord = null;

  reloadBtn.addEventListener('click', () => {
    if (latestRecord && onReloadRecord) {
      onReloadRecord(latestRecord);
    } else {
      closeModal();
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    conflictBox.classList.add('hidden');

    const values = {};
    for (const f of fields) {
      const el = form.querySelector(`[name="${CSS.escape(f.id)}"]`);
      if (!el) continue;

      if (f.type === 'boolean') {
        values[f.id] = el.checked;
        continue;
      }

      const raw = el.value.trim();
      if (f.required && raw === '') {
        errBox.textContent = `A(z) „${f.name}” mező kitöltése kötelező.`;
        errBox.classList.remove('hidden');
        el.focus();
        return;
      }

      if (f.type === 'number') {
        if (raw === '') {
          values[f.id] = null;
        } else {
          const normalized = raw.replaceAll(' ', '').replaceAll(',', '.');
          const num = Number(normalized);
          if (!Number.isFinite(num)) {
            errBox.textContent = `A(z) „${f.name}” mezőbe érvényes számot adjon meg.`;
            errBox.classList.remove('hidden');
            el.focus();
            return;
          }
          values[f.id] = num;
        }
      } else {
        values[f.id] = raw;
      }
    }

    saveBtn.disabled = true;
    try {
      await onSubmit(values, record?.updatedAt || null);
      closeModal();
    } catch (err) {
      if (err.code === 'CONFLICT') {
        latestRecord = err.data?.latestRecord || null;
        conflictText.textContent = err.message || 'Ezt a sort közben a másik fél módosította.';
        conflictBox.classList.remove('hidden');
        saveBtn.disabled = false;
        return;
      }
      errBox.textContent = err.message || 'Nem sikerült menteni a sort.';
      errBox.classList.remove('hidden');
      saveBtn.disabled = false;
    }
  });
}

function summarizeRecord(record, fields) {
  const parts = [];
  for (const f of fields.slice(0, 4)) {
    const val = record.values?.[f.id];
    if (val === null || val === undefined || val === '') continue;
    let formatted = String(val);
    if (f.type === 'number') formatted = formatNumberHu(val);
    if (f.type === 'date') formatted = formatDateHu(val);
    if (f.type === 'boolean') formatted = val ? 'Igen' : 'Nem';
    parts.push(`<div><strong>${escapeHtml(f.name)}:</strong> ${escapeHtml(formatted)}</div>`);
  }
  if (parts.length === 0) {
    return '<div class="muted-text">Üres sor</div>';
  }
  return parts.join('');
}

export function openDeleteConfirmModal({ record, fields, onConfirm }) {
  const dialog = openModalShell({
    id: 'modal-delete-confirm',
    title: 'Sor eltávolítása',
    bodyHtml: `
      <p class="muted-text" style="color: var(--text-primary);">Biztosan el szeretné távolítani ezt a sort az adatbázisból?</p>
      <div class="delete-preview">${summarizeRecord(record, fields)}</div>
      <p class="delete-backup-note">
        Az adat nem vész el véglegesen: külön biztonsági mentésbe (<strong>Lomtár</strong>) kerül, ahonnan bármikor visszaállítható.
      </p>
      <div id="delete-confirm-error" class="form-error hidden" role="alert"></div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="confirm-delete-btn" type="button" class="btn btn-danger">Eltávolítás</button>
    `,
    focusSelector: '#confirm-delete-btn',
  });

  const btn = dialog.querySelector('#confirm-delete-btn');
  const errBox = dialog.querySelector('#delete-confirm-error');

  btn.addEventListener('click', async () => {
    errBox.classList.add('hidden');
    btn.disabled = true;
    try {
      await onConfirm();
      closeModal();
    } catch (err) {
      errBox.textContent = err.message || 'Nem sikerült eltávolítani a sort.';
      errBox.classList.remove('hidden');
      btn.disabled = false;
    }
  });
}

export function openFieldsManagerModal({
  getFields,
  onCreateField,
  onUpdateField,
  onReorderFields,
  onDeleteField,
}) {
  let editingId = null;
  let pendingDeleteId = null;

  const dialog = openModalShell({
    id: 'modal-fields',
    title: 'Mezők kezelése',
    wide: true,
    bodyHtml: `
      <div id="fields-manager-content"></div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-primary" data-modal-close>Kész</button>
    `,
  });

  const container = dialog.querySelector('#fields-manager-content');

  function render() {
    const fields = getFields();
    const editingField = editingId ? fields.find((f) => f.id === editingId) : null;
    if (editingId && !editingField) editingId = null;

    const listHtml =
      fields.length === 0
        ? `<p class="muted-text">Még nincs létrehozott mező. Hozza létre az elsőt alább!</p>`
        : `<div class="fields-list">
            ${fields
              .map((f, idx) => {
                const reqLabel = f.required ? ' · Kötelező' : '';
                const optLabel = f.type === 'select' && f.options?.length ? ` (${f.options.length} opció)` : '';
                const isConfirming = pendingDeleteId === f.id;
                return `
                  <div class="field-row" data-field-id="${escapeHtml(f.id)}">
                    <div class="field-row-info">
                      <span class="field-row-name">${escapeHtml(f.name)}</span>
                      <span class="field-row-meta">${escapeHtml(fieldTypeLabelHu(f.type))}${escapeHtml(optLabel)}${escapeHtml(reqLabel)}</span>
                    </div>
                    <div class="field-row-actions">
                      ${
                        isConfirming
                          ? `
                            <button type="button" class="btn btn-danger btn-sm" data-action="confirm-delete" data-id="${escapeHtml(f.id)}">Biztosan eltávolít</button>
                            <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-delete">Mégse</button>
                          `
                          : `
                            <button type="button" class="icon-btn-sm" data-action="move-up" data-id="${escapeHtml(f.id)}" ${idx === 0 ? 'disabled' : ''} title="Feljebb" aria-label="Feljebb mozgatás">↑</button>
                            <button type="button" class="icon-btn-sm" data-action="move-down" data-id="${escapeHtml(f.id)}" ${idx === fields.length - 1 ? 'disabled' : ''} title="Lejjebb" aria-label="Lejjebb mozgatás">↓</button>
                            <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-id="${escapeHtml(f.id)}">Szerkesztés</button>
                            <button type="button" class="btn btn-danger-ghost btn-sm" data-action="ask-delete" data-id="${escapeHtml(f.id)}">Eltávolítás</button>
                          `
                      }
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>`;

    const selectedType = editingField?.type || 'text';
    const typeOptionsHtml = fieldTypeOptions()
      .map(
        (opt) =>
          `<option value="${escapeHtml(opt.value)}"${opt.value === selectedType ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`,
      )
      .join('');

    const selectOptsText = editingField?.options ? editingField.options.join(', ') : '';

    container.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:16px;">
        ${listHtml}
        <form id="field-editor-form" novalidate class="field-editor-box">
          <h3 class="field-editor-heading">${editingField ? `Mező szerkesztése: ${escapeHtml(editingField.name)}` : 'Új mező létrehozása'}</h3>
          <div class="field-grid-two">
            <div class="form-field">
              <label for="field-name-input">Mező neve</label>
              <input id="field-name-input" type="text" maxlength="80" value="${escapeHtml(editingField?.name || '')}" placeholder="pl. Név, Mennyiség, Határidő">
            </div>
            <div class="form-field">
              <label for="field-type-select">Mező típusa</label>
              <select id="field-type-select">${typeOptionsHtml}</select>
            </div>
          </div>

          <div id="field-options-wrap" class="form-field${selectedType === 'select' ? '' : ' hidden'}">
            <label for="field-options-input">Választható opciók</label>
            <input id="field-options-input" type="text" value="${escapeHtml(selectOptsText)}" placeholder="Vesszővel elválasztva, pl. Folyamatban, Kész, Sürgős">
            <p class="form-hint">Adja meg vesszővel elválasztva a legördülő lista elemeit.</p>
          </div>

          <label class="checkbox-row" for="field-required-input">
            <input id="field-required-input" type="checkbox" ${editingField?.required ? 'checked' : ''}>
            <span>Kötelező mező</span>
          </label>

          <div id="field-form-error" class="form-error hidden" role="alert"></div>

          <div style="display:flex; gap:8px; align-items:center;">
            <button id="field-save-btn" type="submit" class="btn btn-primary btn-sm">
              ${editingField ? 'Mező mentése' : 'Mező hozzáadása'}
            </button>
            ${
              editingField
                ? `<button id="field-cancel-edit-btn" type="button" class="btn btn-ghost btn-sm">Szerkesztés megszakítása</button>`
                : ''
            }
          </div>
        </form>
      </div>
    `;

    container.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.action;
        const id = btn.dataset.id;
        const currentFields = getFields();
        const errBox = container.querySelector('#field-form-error');

        try {
          if (action === 'edit') {
            editingId = id;
            pendingDeleteId = null;
            render();
            container.querySelector('#field-name-input')?.focus();
          } else if (action === 'ask-delete') {
            pendingDeleteId = id;
            render();
          } else if (action === 'cancel-delete') {
            pendingDeleteId = null;
            render();
          } else if (action === 'confirm-delete') {
            btn.disabled = true;
            await onDeleteField(id);
            if (editingId === id) editingId = null;
            pendingDeleteId = null;
            render();
          } else if (action === 'move-up' || action === 'move-down') {
            const idx = currentFields.findIndex((f) => f.id === id);
            const targetIdx = action === 'move-up' ? idx - 1 : idx + 1;
            if (idx < 0 || targetIdx < 0 || targetIdx >= currentFields.length) return;
            const ids = currentFields.map((f) => f.id);
            [ids[idx], ids[targetIdx]] = [ids[targetIdx], ids[idx]];
            await onReorderFields(ids);
            render();
          }
        } catch (err) {
          if (errBox) {
            errBox.textContent = err.message || 'A művelet nem sikerült.';
            errBox.classList.remove('hidden');
          }
          btn.disabled = false;
        }
      });
    });

    const typeSelect = container.querySelector('#field-type-select');
    const optionsWrap = container.querySelector('#field-options-wrap');
    typeSelect.addEventListener('change', () => {
      optionsWrap.classList.toggle('hidden', typeSelect.value !== 'select');
    });

    const cancelEditBtn = container.querySelector('#field-cancel-edit-btn');
    if (cancelEditBtn) {
      cancelEditBtn.addEventListener('click', () => {
        editingId = null;
        render();
      });
    }

    const form = container.querySelector('#field-editor-form');
    const errBox = container.querySelector('#field-form-error');
    const saveBtn = container.querySelector('#field-save-btn');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.classList.add('hidden');

      const name = container.querySelector('#field-name-input').value.trim();
      const type = typeSelect.value;
      const required = container.querySelector('#field-required-input').checked;
      const rawOpts = container.querySelector('#field-options-input').value;
      const options =
        type === 'select'
          ? rawOpts
              .split(/[,\n]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [];

      if (!name) {
        errBox.textContent = 'A mező neve nem lehet üres.';
        errBox.classList.remove('hidden');
        container.querySelector('#field-name-input').focus();
        return;
      }
      if (type === 'select' && options.length === 0) {
        errBox.textContent = 'A legördülő listához legalább egy választható értéket meg kell adni.';
        errBox.classList.remove('hidden');
        container.querySelector('#field-options-input').focus();
        return;
      }

      saveBtn.disabled = true;
      try {
        if (editingId) {
          await onUpdateField(editingId, { name, type, required, options });
          editingId = null;
        } else {
          await onCreateField({ name, type, required, options });
        }
        render();
        container.querySelector('#field-name-input')?.focus();
      } catch (err) {
        errBox.textContent = err.message || 'Nem sikerült menteni a mezőt.';
        errBox.classList.remove('hidden');
        saveBtn.disabled = false;
      }
    });
  }

  render();
  container.querySelector('#field-name-input')?.focus();
  return { refresh: render };
}

export function openPartiesAuthModal({ currentParty, parties, onSubmit }) {
  const p1 = parties.find((p) => p.id === 'party1') || { id: 'party1', name: '1. fél', hasPasscode: true };
  const p2 = parties.find((p) => p.id === 'party2') || null;
  const p2InitiallyEnabled = Boolean(p2 && p2.hasPasscode);

  const dialog = openModalShell({
    id: 'modal-parties-auth',
    title: 'Jelszavak és felek',
    wide: true,
    bodyHtml: `
      <p class="info-banner" style="margin:0;">
        Jelenleg bejelentkezve: <strong>${escapeHtml(currentParty?.name || p1.name)}</strong>.
        A jelszó módosítása, hozzáadása vagy törlése esetén <strong>minden csatlakozott eszközön újra be kell jelentkezni</strong>. A nevek átírása kijelentkeztetés nélkül történik.
      </p>
      <form id="parties-auth-form" novalidate class="stack-form">
        <div class="party-setup-box">
          <p class="party-box-title">1. fél</p>
          <div class="form-field">
            <label for="auth-party1-name">1. fél neve</label>
            <input id="auth-party1-name" type="text" maxlength="50" value="${escapeHtml(p1.name)}">
          </div>
          <div class="field-grid-two">
            <div class="form-field">
              <label for="auth-party1-passcode">Új jelszó (opcionális)</label>
              <div class="password-input-wrap">
                <input id="auth-party1-passcode" type="password" autocomplete="new-password" placeholder="Üresen hagyva változatlan">
                <button type="button" class="toggle-visibility-btn" data-target="auth-party1-passcode">Mutat</button>
              </div>
            </div>
            <div class="form-field">
              <label for="auth-party1-confirm">Megerősítés</label>
              <div class="password-input-wrap">
                <input id="auth-party1-confirm" type="password" autocomplete="new-password" placeholder="Új jelszó újra">
                <button type="button" class="toggle-visibility-btn" data-target="auth-party1-confirm">Mutat</button>
              </div>
            </div>
          </div>
        </div>

        <label class="checkbox-row" for="auth-party2-enabled">
          <input id="auth-party2-enabled" type="checkbox" ${p2InitiallyEnabled ? 'checked' : ''}>
          <span>Külön jelszó a 2. fél részére (változások követéséhez)</span>
        </label>

        <div id="auth-party2-fields" class="party-setup-box${p2InitiallyEnabled ? '' : ' hidden'}">
          <p class="party-box-title">2. fél</p>
          <div class="form-field">
            <label for="auth-party2-name">2. fél neve</label>
            <input id="auth-party2-name" type="text" maxlength="50" value="${escapeHtml(p2?.name || '2. fél')}">
          </div>
          <div class="field-grid-two">
            <div class="form-field">
              <label for="auth-party2-passcode">${p2InitiallyEnabled ? 'Új jelszó (opcionális)' : '2. fél jelszava'}</label>
              <div class="password-input-wrap">
                <input id="auth-party2-passcode" type="password" autocomplete="new-password" placeholder="${p2InitiallyEnabled ? 'Üresen hagyva változatlan' : 'Legalább 4 karakter'}">
                <button type="button" class="toggle-visibility-btn" data-target="auth-party2-passcode">Mutat</button>
              </div>
            </div>
            <div class="form-field">
              <label for="auth-party2-confirm">Megerősítés</label>
              <div class="password-input-wrap">
                <input id="auth-party2-confirm" type="password" autocomplete="new-password" placeholder="Jelszó újra">
                <button type="button" class="toggle-visibility-btn" data-target="auth-party2-confirm">Mutat</button>
              </div>
            </div>
          </div>
        </div>

        <div id="auth-current-wrap" class="form-field">
          <label for="auth-current-passcode">Jelenlegi jelszó</label>
          <div class="password-input-wrap">
            <input id="auth-current-passcode" type="password" autocomplete="current-password" placeholder="Csak jelszó módosításához kötelező">
            <button type="button" class="toggle-visibility-btn" data-target="auth-current-passcode">Mutat</button>
          </div>
        </div>

        <div id="parties-auth-error" class="form-error hidden" role="alert"></div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="save-parties-auth-btn" type="submit" form="parties-auth-form" class="btn btn-primary">
        Beállítások mentése
      </button>
    `,
    focusSelector: '#auth-party1-name',
  });

  wirePasswordToggles(dialog);

  const p2Toggle = dialog.querySelector('#auth-party2-enabled');
  const p2Fields = dialog.querySelector('#auth-party2-fields');
  p2Toggle.addEventListener('change', () => {
    p2Fields.classList.toggle('hidden', !p2Toggle.checked);
  });

  const form = dialog.querySelector('#parties-auth-form');
  const errBox = dialog.querySelector('#parties-auth-error');
  const saveBtn = dialog.querySelector('#save-parties-auth-btn');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');

    const party1Name = dialog.querySelector('#auth-party1-name').value.trim();
    const party1NewPasscode = dialog.querySelector('#auth-party1-passcode').value;
    const party1Confirm = dialog.querySelector('#auth-party1-confirm').value;

    const party2Enabled = p2Toggle.checked;
    const party2Name = dialog.querySelector('#auth-party2-name').value.trim();
    const party2NewPasscode = dialog.querySelector('#auth-party2-passcode').value;
    const party2Confirm = dialog.querySelector('#auth-party2-confirm').value;

    const currentPasscode = dialog.querySelector('#auth-current-passcode').value;

    if (!party1Name) {
      errBox.textContent = 'Az 1. fél neve nem lehet üres.';
      errBox.classList.remove('hidden');
      return;
    }
    if (party2Enabled && !party2Name) {
      errBox.textContent = 'A 2. fél neve nem lehet üres.';
      errBox.classList.remove('hidden');
      return;
    }
    if (party2Enabled && party1Name.toLowerCase() === party2Name.toLowerCase()) {
      errBox.textContent = 'A két fél neve nem lehet azonos.';
      errBox.classList.remove('hidden');
      return;
    }

    if (party1NewPasscode) {
      if (Array.from(party1NewPasscode).length < 4) {
        errBox.textContent = 'Az 1. fél új jelszavának legalább 4 karakter hosszúnak kell lennie.';
        errBox.classList.remove('hidden');
        return;
      }
      if (party1NewPasscode !== party1Confirm) {
        errBox.textContent = 'Az 1. fél új jelszavai nem egyeznek meg.';
        errBox.classList.remove('hidden');
        return;
      }
    }

    const addingParty2 = party2Enabled && !p2InitiallyEnabled;
    if (party2Enabled && (addingParty2 || party2NewPasscode)) {
      if (Array.from(party2NewPasscode).length < 4) {
        errBox.textContent = 'A 2. fél jelszavának legalább 4 karakter hosszúnak kell lennie.';
        errBox.classList.remove('hidden');
        return;
      }
      if (party2NewPasscode !== party2Confirm) {
        errBox.textContent = 'A 2. fél jelszavai nem egyeznek meg.';
        errBox.classList.remove('hidden');
        return;
      }
    }

    const removingParty2 = !party2Enabled && p2InitiallyEnabled;
    const passcodesChanged = Boolean(party1NewPasscode) || Boolean(party2Enabled && party2NewPasscode) || addingParty2 || removingParty2;
    if (passcodesChanged && !currentPasscode) {
      errBox.textContent = 'Jelszó módosításához adja meg a jelenlegi jelszavát.';
      errBox.classList.remove('hidden');
      dialog.querySelector('#auth-current-passcode').focus();
      return;
    }

    saveBtn.disabled = true;
    try {
      await onSubmit({
        currentPasscode,
        party1Name,
        party1NewPasscode,
        party2Enabled,
        party2Name,
        party2NewPasscode: party2Enabled ? party2NewPasscode : '',
      });
      closeModal();
    } catch (err) {
      errBox.textContent = err.message || 'Nem sikerült menteni a beállításokat.';
      errBox.classList.remove('hidden');
      saveBtn.disabled = false;
    }
  });
}

export function openNetworkInfoModal({ info, onCopied }) {
  const lanList = info.lanUrls || [];
  const tsList = info.tailscaleUrls || [];

  const renderUrlRows = (urls) =>
    urls
      .map(
        (u) => `
        <div class="url-box">
          <span class="url-code">${escapeHtml(u)}</span>
          <button type="button" class="btn btn-secondary btn-sm" data-copy-url="${escapeHtml(u)}">Másolás</button>
        </div>
      `,
      )
      .join('');

  const dialog = openModalShell({
    id: 'modal-network',
    title: 'Hálózati elérés (Wi-Fi és távoli kapcsolat)',
    wide: true,
    bodyHtml: `
      <div class="form-field">
        <span class="field-label">Helyi hálózat (Wi-Fi / LAN)</span>
        <p class="form-hint">Ezeket a címeket nyissa meg a többi számítógépen vagy telefonon ugyanazon a Wi-Fi hálózaton.</p>
        <div class="url-box-list">
          ${lanList.length > 0 ? renderUrlRows(lanList) : '<p class="muted-text">Nem észlelhető aktív helyi Wi-Fi/LAN cím.</p>'}
        </div>
      </div>

      ${
        tsList.length > 0
          ? `
        <div class="form-field">
          <span class="field-label">Tailscale távoli elérés</span>
          <p class="form-hint">A másik fél távoli gépéről ezen a titkosított címen érhető el az adatbázis.</p>
          <div class="url-box-list">${renderUrlRows(tsList)}</div>
        </div>`
          : `
        <p class="delete-backup-note">
          <strong>Tipp a távoli fél csatlakoztatásához:</strong> Külön hálózaton lévő géphez a teljesen ingyenes <strong>Tailscale</strong> ajánlott — a lépésről lépésre szóló magyar útmutatót megtalálja a <strong>HASZNALAT.md</strong> fájlban.
        </p>`
      }

      <div class="form-field">
        <span class="field-label">Ez a gép (host)</span>
        <div class="url-box-list">${renderUrlRows([info.localUrl])}</div>
      </div>

      <div class="form-field">
        <span class="field-label">Adatok és biztonsági mentések helye</span>
        <div class="delete-preview">
          <div><strong>Adatbázis mappa:</strong> <span class="url-code">${escapeHtml(info.dataDir)}</span></div>
          <div><strong>Biztonsági mentések:</strong> <span class="url-code">${escapeHtml(info.backupDir)}</span></div>
          ${info.dailyBackupDir ? `<div><strong>Napi pillanatképek:</strong> <span class="url-code">${escapeHtml(info.dailyBackupDir)}</span></div>` : ''}
          <div><strong>Aktív munkamenetek:</strong> ${escapeHtml(info.activeSessions)}</div>
        </div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-primary" data-modal-close>Bezárás</button>
    `,
  });

  dialog.querySelectorAll('[data-copy-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.dataset.copyUrl;
      try {
        await navigator.clipboard.writeText(url);
        onCopied?.('Cím kimásolva a vágólapra.');
      } catch {
        onCopied?.('Jelölje ki és másolja ki a címet manuálisan.');
      }
    });
  });
}

export function openRenameAppModal({ currentName, onSubmit }) {
  const dialog = openModalShell({
    id: 'modal-rename-app',
    title: 'Adatbázis nevének módosítása',
    bodyHtml: `
      <form id="rename-app-form" novalidate class="stack-form">
        <div class="form-field">
          <label for="rename-app-input">Új név</label>
          <input id="rename-app-input" type="text" maxlength="80" value="${escapeHtml(currentName || '')}" placeholder="pl. Közös nyilvántartás">
          <p class="form-hint">A módosítás minden csatlakozott eszközön azonnal megjelenik.</p>
        </div>
        <div id="rename-app-error" class="form-error hidden" role="alert"></div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="save-app-name-btn" type="submit" form="rename-app-form" class="btn btn-primary">
        Név mentése
      </button>
    `,
    focusSelector: '#rename-app-input',
  });

  const form = dialog.querySelector('#rename-app-form');
  const input = dialog.querySelector('#rename-app-input');
  const errBox = dialog.querySelector('#rename-app-error');
  const saveBtn = dialog.querySelector('#save-app-name-btn');

  requestAnimationFrame(() => input.select());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');

    const name = input.value.trim();
    if (!name) {
      errBox.textContent = 'A név nem lehet üres.';
      errBox.classList.remove('hidden');
      input.focus();
      return;
    }
    if (Array.from(name).length > 80) {
      errBox.textContent = 'A név legfeljebb 80 karakter lehet.';
      errBox.classList.remove('hidden');
      input.focus();
      return;
    }

    saveBtn.disabled = true;
    try {
      await onSubmit(name);
      closeModal();
    } catch (err) {
      errBox.textContent = err.message || 'Nem sikerült módosítani a nevet.';
      errBox.classList.remove('hidden');
      saveBtn.disabled = false;
    }
  });
}

export function openColumnNameModal({ mode, currentName = '', onSubmit }) {
  const isRename = mode === 'rename';
  const dialog = openModalShell({
    id: 'modal-column-name',
    title: isRename ? 'Oszlop átnevezése' : 'Új oszlop hozzáadása',
    bodyHtml: `
      <form id="column-name-form" novalidate class="stack-form">
        <div class="form-field">
          <label for="column-name-input">Oszlop neve</label>
          <input id="column-name-input" type="text" maxlength="60" value="${escapeHtml(currentName)}" placeholder="pl. Beérkezett, Ellenőrzés, Elküldve">
          ${isRename ? '<p class="form-hint">Az ebben az oszlopban lévő kártyák automatikusan megkapják az új nevet.</p>' : ''}
        </div>
        <div id="column-name-error" class="form-error hidden" role="alert"></div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="save-column-name-btn" type="submit" form="column-name-form" class="btn btn-primary">
        ${isRename ? 'Átnevezés mentése' : 'Oszlop hozzáadása'}
      </button>
    `,
    focusSelector: '#column-name-input',
  });

  const form = dialog.querySelector('#column-name-form');
  const input = dialog.querySelector('#column-name-input');
  const errBox = dialog.querySelector('#column-name-error');
  const saveBtn = dialog.querySelector('#save-column-name-btn');

  if (isRename) {
    requestAnimationFrame(() => input.select());
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    const name = input.value.trim();
    if (!name) {
      errBox.textContent = 'Az oszlop neve nem lehet üres.';
      errBox.classList.remove('hidden');
      input.focus();
      return;
    }
    if (Array.from(name).length > 60) {
      errBox.textContent = 'Az oszlop neve legfeljebb 60 karakter lehet.';
      errBox.classList.remove('hidden');
      input.focus();
      return;
    }

    saveBtn.disabled = true;
    try {
      await onSubmit(name);
      closeModal();
    } catch (err) {
      errBox.textContent = err.message || 'Nem sikerült menteni az oszlopot.';
      errBox.classList.remove('hidden');
      saveBtn.disabled = false;
    }
  });
}

export function openDeleteColumnModal({ columnName, cardCount, onConfirm }) {
  const note =
    cardCount > 0
      ? `Az oszlopban lévő <strong>${escapeHtml(cardCount)} kártya</strong> nem törlődik — a <strong>Besorolatlan</strong> oszlopba kerül.`
      : 'Az oszlop jelenleg üres.';

  const dialog = openModalShell({
    id: 'modal-delete-column',
    title: 'Oszlop eltávolítása',
    bodyHtml: `
      <p style="margin:0;">Biztosan el szeretné távolítani a(z) <strong>${escapeHtml(columnName)}</strong> oszlopot?</p>
      <p class="delete-backup-note">${note}</p>
      <div id="delete-column-error" class="form-error hidden" role="alert"></div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="confirm-delete-column-btn" type="button" class="btn btn-danger">Oszlop eltávolítása</button>
    `,
    focusSelector: '#confirm-delete-column-btn',
  });

  const btn = dialog.querySelector('#confirm-delete-column-btn');
  const errBox = dialog.querySelector('#delete-column-error');
  btn.addEventListener('click', async () => {
    errBox.classList.add('hidden');
    btn.disabled = true;
    try {
      await onConfirm();
      closeModal();
    } catch (err) {
      errBox.textContent = err.message || 'Nem sikerült eltávolítani az oszlopot.';
      errBox.classList.remove('hidden');
      btn.disabled = false;
    }
  });
}
