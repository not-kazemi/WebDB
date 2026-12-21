import { buildMergedValues, findDuplicateMatches } from './duplicates.js';
import {
  escapeHtml,
  fieldTypeLabelHu,
  fieldTypeOptions,
  formatDateHu,
  formatDateTimeHu,
  formatFieldDisplay,
  formatNumberHu,
  suggestFieldIndicators,
} from './format.js';
import { computeRecordFormulas, evaluateInlineExpression, normalizeIdentifier, validateFormula } from './formula.js';
import { renderQRSvg } from './qrcode.js';
import { openDuplicateDecisionModal } from './settings_hub.js';
import { clearRecordDraft, saveRecordDraft } from './state.js';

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

export function openModalShell({ id, title, wide = false, bodyHtml, footerHtml, onClose, focusSelector }) {
  ensureKeydownListener();
  if (activeCloseHandler) {
    const prev = activeCloseHandler;
    activeCloseHandler = null;
    prev();
  }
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

function isoDateWithOffset({ days = 0, months = 0 } = {}) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  if (days) d.setDate(d.getDate() + days);
  if (months) d.setMonth(d.getMonth() + months);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function renderDynamicFieldInput(field, rawValue) {
  const inputId = `rec-field-${field.id}`;
  const reqStar = field.required ? '<span class="required-star" aria-hidden="true">*</span>' : '';
  const hasAffix = Boolean(field.prefix || field.suffix);

  if (field.type === 'formula') {
    const disp = formatFieldDisplay(field, rawValue) || 'Automatikusan számolva';
    return `
      <div class="form-field">
        <label>${escapeHtml(field.name)} <span class="formula-tag">Képlet: ${escapeHtml(field.formula || '')}</span></label>
        <div id="rec-formula-${escapeHtml(field.id)}" class="formula-preview-box">${escapeHtml(disp)}</div>
      </div>
    `;
  }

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
    controlHtml = `<input id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}" type="text" inputmode="decimal" value="${escapeHtml(valStr)}" placeholder="pl. 12 vagy 3,5 vagy =2*5">`;
  } else if (field.type === 'date') {
    controlHtml = `
      <input id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}" type="date" value="${escapeHtml(rawValue ?? '')}">
      <div class="date-quick-pills" data-date-for="${escapeHtml(inputId)}">
        <button type="button" class="pill-btn" data-qdate="today">Ma</button>
        <button type="button" class="pill-btn" data-qdate="tomorrow">Holnap</button>
        <button type="button" class="pill-btn" data-qdate="week">+1 hét</button>
        <button type="button" class="pill-btn" data-qdate="2weeks">+2 hét</button>
        <button type="button" class="pill-btn" data-qdate="month">+1 hónap</button>
        <button type="button" class="pill-btn" data-qdate="clear">Törlés</button>
      </div>
    `;
  } else if (field.type === 'select') {
    const current = String(rawValue ?? '');
    const opts = Array.isArray(field.options) ? field.options : [];
    const listId = `${inputId}-list`;
    const optionsHtml = opts.map((opt) => `<option value="${escapeHtml(opt)}"></option>`).join('');
    controlHtml = `
      <input id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}" type="text" list="${escapeHtml(listId)}" value="${escapeHtml(current)}" placeholder="Válasszon vagy írjon be saját értéket…" autocomplete="off">
      <datalist id="${escapeHtml(listId)}">${optionsHtml}</datalist>
    `;
  } else {
    controlHtml = `<input id="${escapeHtml(inputId)}" name="${escapeHtml(field.id)}" type="text" value="${escapeHtml(rawValue ?? '')}">`;
  }

  if (hasAffix && (field.type === 'number' || field.type === 'text')) {
    controlHtml = `
      <div class="affix-input-wrap">
        ${field.prefix ? `<span class="affix-addon">${escapeHtml(field.prefix)}</span>` : ''}
        ${controlHtml}
        ${field.suffix ? `<span class="affix-addon">${escapeHtml(field.suffix)}</span>` : ''}
      </div>
    `;
  }

  return `
    <div class="form-field">
      <label for="${escapeHtml(inputId)}">${escapeHtml(field.name)}${reqStar}</label>
      ${controlHtml}
    </div>
  `;
}

export function openRecordModal({
  fields,
  record = null,
  initialValues = null,
  existingRecords = [],
  titleOverride = '',
  onSubmit,
  onReloadRecord,
  onDuplicate,
  onMergeWithRecord,
  onIgnoreDuplicate,
  onEditingChange,
  draftKey = null,
}) {
  const isEdit = Boolean(record);
  const seed = isEdit ? record?.values : initialValues;
  const fieldsHtml = fields.map((f) => renderDynamicFieldInput(f, seed?.[f.id])).join('');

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
        ${onDuplicate ? '<button id="record-duplicate-btn" type="button" class="btn btn-ghost btn-sm">Duplikálás</button>' : ''}
      </div>
      <div class="modal-footer-group">
        <span class="shortcut-hint">Ctrl+Enter = mentés</span>
        <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
        <button id="record-save-btn" type="submit" form="record-form" class="btn btn-primary">Módosítások mentése</button>
      </div>
    `
    : `
      <span class="shortcut-hint" style="margin-right:auto;">Ctrl+Enter = mentés</span>
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="record-save-btn" type="submit" form="record-form" class="btn btn-primary">Sor hozzáadása</button>
    `;

  const firstEditable = fields.find((f) => f.type !== 'formula');
  let heartbeatTimer = null;
  let bypassDuplicateOnce = false;
  let skippedDraftClear = false;

  const stopEditing = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    onEditingChange?.(false, null);
    if (!skippedDraftClear) clearRecordDraft();
  };

  const labelForPresence = (() => {
    const textField = fields.find((f) => f.type === 'text');
    const v = textField ? seed?.[textField.id] : '';
    return v ? String(v) : isEdit ? 'Sor szerkesztése' : 'Új sor';
  })();

  const dialog = openModalShell({
    id: 'modal-record',
    title: titleOverride || (isEdit ? 'Sor szerkesztése' : 'Új sor hozzáadása'),
    bodyHtml: `
      ${auditHtml}
      <div id="record-dup-hint" class="dup-soft-hint hidden" role="status"></div>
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
    focusSelector: firstEditable ? `#rec-field-${firstEditable.id}` : null,
    onClose: stopEditing,
  });

  if (onEditingChange) {
    onEditingChange(true, { targetType: 'record', targetId: record?.id || 'new', targetLabel: labelForPresence });
    heartbeatTimer = setInterval(() => {
      onEditingChange(true, { targetType: 'record', targetId: record?.id || 'new', targetLabel: labelForPresence });
    }, 20000);
  }

  if (isEdit && onDuplicate) {
    dialog.querySelector('.modal-footer')?.classList.add('modal-footer-split');
    dialog.querySelector('#record-duplicate-btn')?.addEventListener('click', () => {
      onDuplicate(record);
    });
  }

  const form = dialog.querySelector('#record-form');
  const errBox = dialog.querySelector('#record-form-error');
  const dupHint = dialog.querySelector('#record-dup-hint');
  const conflictBox = dialog.querySelector('#record-conflict-box');
  const conflictText = dialog.querySelector('#record-conflict-text');
  const reloadBtn = dialog.querySelector('#reload-conflict-btn');
  const saveBtn = dialog.querySelector('#record-save-btn');
  let latestRecord = null;

  // Quick date pills
  dialog.querySelectorAll('.date-quick-pills').forEach((group) => {
    const target = dialog.querySelector(`#${CSS.escape(group.dataset.dateFor)}`);
    if (!target) return;
    group.querySelectorAll('[data-qdate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.qdate;
        if (kind === 'today') target.value = isoDateWithOffset();
        else if (kind === 'tomorrow') target.value = isoDateWithOffset({ days: 1 });
        else if (kind === 'week') target.value = isoDateWithOffset({ days: 7 });
        else if (kind === '2weeks') target.value = isoDateWithOffset({ days: 14 });
        else if (kind === 'month') target.value = isoDateWithOffset({ months: 1 });
        else target.value = '';
        target.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
  });

  function collectDraftValues() {
    const vals = {};
    const vars = {};
    for (const f of fields) {
      if (f.type === 'formula') continue;
      const el = form.querySelector(`[name="${CSS.escape(f.id)}"]`);
      if (!el) continue;
      if (f.type === 'boolean') {
        vals[f.id] = el.checked;
        vars[normalizeIdentifier(f.name)] = el.checked ? 1 : 0;
      } else if (f.type === 'number') {
        const raw = el.value.trim();
        vals[f.id] = raw;
        const n = Number(raw.replace(/\s+/g, '').replace(',', '.'));
        if (raw && !raw.startsWith('=') && Number.isFinite(n)) vars[normalizeIdentifier(f.name)] = n;
      } else {
        vals[f.id] = el.value.trim();
      }
    }
    return { vals, vars };
  }

  function updateLivePreviews() {
    const { vals, vars } = collectDraftValues();
    // Evaluate inline =expressions for previewing formula fields.
    const evalVals = { ...vals };
    for (const f of fields) {
      if (f.type === 'number' && typeof evalVals[f.id] === 'string' && evalVals[f.id].startsWith('=')) {
        const ev = evaluateInlineExpression(evalVals[f.id], vars);
        if (ev.isFormula && !ev.error && ev.value !== null) {
          evalVals[f.id] = ev.value;
          vars[normalizeIdentifier(f.name)] = ev.value;
        }
      }
    }
    const computed = computeRecordFormulas(fields, evalVals);
    for (const f of fields) {
      if (f.type !== 'formula') continue;
      const box = dialog.querySelector(`#rec-formula-${CSS.escape(f.id)}`);
      if (!box) continue;
      const v = computed[f.id];
      box.textContent = v !== null && v !== undefined ? formatFieldDisplay(f, v) : '—';
    }

    // Soft live duplicate hint
    if (existingRecords.length > 0 && dupHint) {
      const matches = findDuplicateMatches({
        candidateValues: evalVals,
        fields,
        records: existingRecords,
        excludeRecordId: record?.id || null,
        ignoredIds: record?.ignoredDuplicates || [],
      });
      if (matches.length > 0) {
        const top = matches[0];
        const names = top.matchedFields.map((m) => m.name).join(', ');
        dupHint.innerHTML = `<strong>Figyelem:</strong> ${matches.length} ${top.matchType === 'exact' ? 'pontos' : 'hasonló'} egyezés már létezik (egyező mezők: ${escapeHtml(names)}). Folytathatja a kitöltést.`;
        dupHint.classList.remove('hidden');
      } else {
        dupHint.classList.add('hidden');
      }
    }

    // Draft autosave for crash/F5 recovery
    if (draftKey) {
      saveRecordDraft({ key: draftKey, recordId: record?.id || null, values: vals });
    }
  }

  form.addEventListener('input', updateLivePreviews);
  form.addEventListener('change', updateLivePreviews);
  updateLivePreviews();

  // Ctrl+Enter / Cmd+Enter saves from anywhere inside the modal.
  dialog.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  reloadBtn.addEventListener('click', () => {
    if (latestRecord && onReloadRecord) {
      onReloadRecord(latestRecord);
    } else {
      closeModal();
    }
  });

  async function finalizeSubmit(values) {
    saveBtn.disabled = true;
    try {
      await onSubmit(values, record?.updatedAt || null);
      clearRecordDraft();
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
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    conflictBox.classList.add('hidden');

    const values = {};
    const vars = {};
    for (const f of fields) {
      if (f.type === 'formula') continue;
      const el = form.querySelector(`[name="${CSS.escape(f.id)}"]`);
      if (!el) continue;

      if (f.type === 'boolean') {
        values[f.id] = el.checked;
        vars[normalizeIdentifier(f.name)] = el.checked ? 1 : 0;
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
        } else if (raw.startsWith('=')) {
          const ev = evaluateInlineExpression(raw, vars);
          if (ev.error) {
            errBox.textContent = `A(z) „${f.name}” mező képlethibája: ${ev.error}`;
            errBox.classList.remove('hidden');
            el.focus();
            return;
          }
          values[f.id] = raw;
          vars[normalizeIdentifier(f.name)] = ev.value;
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
          vars[normalizeIdentifier(f.name)] = num;
        }
      } else {
        values[f.id] = raw;
      }
    }

    if (!bypassDuplicateOnce && existingRecords.length > 0) {
      const matches = findDuplicateMatches({
        candidateValues: values,
        fields,
        records: existingRecords,
        excludeRecordId: record?.id || null,
        ignoredIds: record?.ignoredDuplicates || [],
      });
      if (matches.length > 0) {
        skippedDraftClear = true;
        openDuplicateDecisionModal({
          matches,
          fields,
          onKeepOriginal: () => {
            clearRecordDraft();
          },
          onMerge: onMergeWithRecord
            ? async (existingRec) => {
                const { values: mergedVals } = buildMergedValues(existingRec, values, fields);
                await onMergeWithRecord(existingRec, mergedVals);
                clearRecordDraft();
              }
            : null,
          onCreateAnyway: async () => {
            bypassDuplicateOnce = true;
            await onSubmit(values, record?.updatedAt || null);
            clearRecordDraft();
          },
          onIgnore: async (matchedIds) => {
            const created = await onSubmit(values, record?.updatedAt || null);
            clearRecordDraft();
            if (onIgnoreDuplicate) {
              const targetId = created?.id || record?.id;
              if (targetId) await onIgnoreDuplicate(targetId, matchedIds);
            }
          },
        });
        return;
      }
    }

    await finalizeSubmit(values);
  });
}

function summarizeRecord(record, fields) {
  const parts = [];
  for (const f of fields.slice(0, 4)) {
    const val = record.values?.[f.id];
    if (val === null || val === undefined || val === '') continue;
    parts.push(`<div><strong>${escapeHtml(f.name)}:</strong> ${escapeHtml(formatFieldDisplay(f, val))}</div>`);
  }
  return parts.length === 0 ? '<div class="muted-text">Üres sor</div>' : parts.join('');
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
  let draftRules = [];

  const dialog = openModalShell({
    id: 'modal-fields',
    title: 'Mezők kezelése',
    wide: true,
    bodyHtml: `<div id="fields-manager-content"></div>`,
    footerHtml: `<button type="button" class="btn btn-primary" data-modal-close>Kész</button>`,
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
                const affixLabel = f.prefix || f.suffix ? ` · [${[f.prefix, f.suffix].filter(Boolean).join(' / ')}]` : '';
                const formulaLabel = f.type === 'formula' && f.formula ? ` · =${f.formula}` : '';
                const isConfirming = pendingDeleteId === f.id;
                return `
                  <div class="field-row" data-field-id="${escapeHtml(f.id)}">
                    <div class="field-row-info">
                      <span class="field-row-name">${escapeHtml(f.name)}</span>
                      <span class="field-row-meta">${escapeHtml(fieldTypeLabelHu(f.type))}${escapeHtml(optLabel)}${escapeHtml(affixLabel)}${escapeHtml(formulaLabel)}${escapeHtml(reqLabel)}</span>
                    </div>
                    <div class="field-row-actions">
                      ${
                        isConfirming
                          ? `
                            <button type="button" class="btn btn-danger btn-sm" data-action="confirm-delete" data-id="${escapeHtml(f.id)}">Biztosan eltávolít</button>
                            <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-delete">Mégse</button>
                          `
                          : `
                            <button type="button" class="icon-btn-sm" data-action="move-up" data-id="${escapeHtml(f.id)}" ${idx === 0 ? 'disabled' : ''} title="Feljebb">↑</button>
                            <button type="button" class="icon-btn-sm" data-action="move-down" data-id="${escapeHtml(f.id)}" ${idx === fields.length - 1 ? 'disabled' : ''} title="Lejjebb">↓</button>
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
      .map((opt) => `<option value="${escapeHtml(opt.value)}"${opt.value === selectedType ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`)
      .join('');
    const selectOptsText = editingField?.options ? editingField.options.join(', ') : '';
    const numericChips = fields
      .filter((f) => f.id !== editingId && (f.type === 'number' || f.type === 'formula' || f.type === 'boolean'))
      .map((f) => `<button type="button" class="pill-btn" data-ins-var="${escapeHtml(normalizeIdentifier(f.name))}">${escapeHtml(f.name)}</button>`)
      .join('');

    container.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:16px;">
        ${listHtml}
        <form id="field-editor-form" novalidate class="field-editor-box">
          <h3 class="field-editor-heading">${editingField ? `Mező szerkesztése: ${escapeHtml(editingField.name)}` : 'Új mező létrehozása'}</h3>
          <div class="field-grid-two">
            <div class="form-field">
              <label for="field-name-input">Mező neve</label>
              <input id="field-name-input" type="text" maxlength="80" value="${escapeHtml(editingField?.name || '')}" placeholder="pl. Mennyiség, Egységár, Végső Ár">
            </div>
            <div class="form-field">
              <label for="field-type-select">Mező típusa</label>
              <select id="field-type-select">${typeOptionsHtml}</select>
            </div>
          </div>

          <div id="field-options-wrap" class="form-field${selectedType === 'select' ? '' : ' hidden'}">
            <label for="field-options-input">Választható opciók</label>
            <input id="field-options-input" type="text" value="${escapeHtml(selectOptsText)}" placeholder="Vesszővel elválasztva, pl. Beérkezett, Folyamatban, Kész">
          </div>

          <div id="field-formula-wrap" class="form-field${selectedType === 'formula' ? '' : ' hidden'}">
            <label for="field-formula-input">Képlet kifejezés</label>
            <input id="field-formula-input" type="text" value="${escapeHtml(editingField?.formula || '')}" placeholder="pl. mennyiseg * egysegar">
            <div class="indicator-chips">${numericChips || '<span class="form-hint">Hozzon létre szám mezőket a hivatkozáshoz.</span>'}</div>
            <p class="form-hint">Függvények: SUM, AVG, MIN, MAX, ROUND, FLOOR, CEIL, ABS, IF, COALESCE</p>
            <div id="field-formula-status" class="form-hint"></div>
          </div>

          <div id="field-affix-wrap" class="${selectedType === 'number' || selectedType === 'formula' || selectedType === 'text' ? '' : 'hidden'}">
            <div class="field-grid-two">
              <div class="form-field">
                <label for="field-prefix-input">Előtag / jelölő (opcionális)</label>
                <input id="field-prefix-input" type="text" maxlength="20" value="${escapeHtml(editingField?.prefix || '')}" placeholder="pl. #, ≈, $">
              </div>
              <div class="form-field">
                <label for="field-suffix-input">Utótag / mértékegység (opcionális)</label>
                <input id="field-suffix-input" type="text" maxlength="20" value="${escapeHtml(editingField?.suffix || '')}" placeholder="pl. Ft, db, kg, %">
              </div>
            </div>
            <div id="field-indicator-suggestions" class="indicator-chips" style="margin-top:6px;"></div>
          </div>

          <details class="rules-details"${draftRules.length ? ' open' : ''}>
            <summary>Színkódolt kiemelési szabályok (${draftRules.length})</summary>
            <div id="field-rules-list" class="rules-list"></div>
            <button id="field-add-rule-btn" type="button" class="btn btn-secondary btn-sm" style="margin-top:6px;">+ Szabály hozzáadása</button>
          </details>

          <label id="field-req-wrap" class="checkbox-row${selectedType === 'formula' ? ' hidden' : ''}" for="field-required-input">
            <input id="field-required-input" type="checkbox" ${editingField?.required ? 'checked' : ''}>
            <span>Kötelező mező</span>
          </label>

          <div id="field-form-error" class="form-error hidden" role="alert"></div>

          <div style="display:flex; gap:8px; align-items:center;">
            <button id="field-save-btn" type="submit" class="btn btn-primary btn-sm">${editingField ? 'Mező mentése' : 'Mező hozzáadása'}</button>
            ${editingField ? `<button id="field-cancel-edit-btn" type="button" class="btn btn-ghost btn-sm">Szerkesztés megszakítása</button>` : ''}
          </div>
        </form>
      </div>
    `;

    const nameInput = container.querySelector('#field-name-input');
    const typeSelect = container.querySelector('#field-type-select');
    const prefixInput = container.querySelector('#field-prefix-input');
    const suffixInput = container.querySelector('#field-suffix-input');
    const suggWrap = container.querySelector('#field-indicator-suggestions');
    const formulaInput = container.querySelector('#field-formula-input');
    const formulaStatus = container.querySelector('#field-formula-status');
    const rulesList = container.querySelector('#field-rules-list');

    function renderSuggestions() {
      const items = suggestFieldIndicators(nameInput.value, typeSelect.value);
      suggWrap.innerHTML = items
        .map(
          (s) =>
            `<button type="button" class="pill-btn" data-sugg-pre="${escapeHtml(s.prefix)}" data-sugg-suf="${escapeHtml(s.suffix)}">Javaslat: ${escapeHtml(s.label)}</button>`,
        )
        .join('');
      suggWrap.querySelectorAll('[data-sugg-pre]').forEach((b) => {
        b.addEventListener('click', () => {
          prefixInput.value = b.dataset.suggPre;
          suffixInput.value = b.dataset.suggSuf;
        });
      });
    }

    function renderRules() {
      rulesList.innerHTML = draftRules
        .map(
          (r, i) => `
          <div class="rule-row">
            <select data-r-idx="${i}" data-r-k="condition">
              ${[
                ['lte', '≤'], ['lt', '<'], ['gte', '≥'], ['gt', '>'],
                ['eq', '='], ['neq', '≠'], ['contains', 'tartalmazza'],
                ['overdue', 'lejárt dátum'], ['due_soon', 'közelgő (nap)'],
                ['empty', 'üres'], ['not_empty', 'kitöltött'],
              ].map(([v, l]) => `<option value="${v}"${r.condition === v ? ' selected' : ''}>${l}</option>`).join('')}
            </select>
            <input type="text" data-r-idx="${i}" data-r-k="value" value="${escapeHtml(r.value || '')}" placeholder="érték">
            <select data-r-idx="${i}" data-r-k="color">
              ${[['red', 'Piros'], ['amber', 'Sárga'], ['green', 'Zöld'], ['blue', 'Kék'], ['slate', 'Szürke']]
                .map(([v, l]) => `<option value="${v}"${r.color === v ? ' selected' : ''}>${l}</option>`).join('')}
            </select>
            <input type="text" data-r-idx="${i}" data-r-k="label" value="${escapeHtml(r.label || '')}" placeholder="címke">
            <button type="button" class="icon-btn-sm" data-r-del="${i}" title="Törlés">×</button>
          </div>
        `,
        )
        .join('');
      rulesList.querySelectorAll('[data-r-idx]').forEach((el) => {
        el.addEventListener('input', () => {
          draftRules[Number(el.dataset.rIdx)][el.dataset.rK] = el.value;
        });
        el.addEventListener('change', () => {
          draftRules[Number(el.dataset.rIdx)][el.dataset.rK] = el.value;
        });
      });
      rulesList.querySelectorAll('[data-r-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          draftRules.splice(Number(btn.dataset.rDel), 1);
          renderRules();
        });
      });
    }

    function updateFormulaValidity() {
      if (typeSelect.value !== 'formula') return;
      const err = validateFormula(formulaInput.value, fields.filter((f) => f.id !== editingId));
      formulaStatus.textContent = err ? `⚠ ${err}` : '✓ Érvényes képlet.';
      formulaStatus.style.color = err ? 'var(--danger)' : 'var(--success)';
    }

    renderSuggestions();
    renderRules();
    updateFormulaValidity();

    container.querySelector('#field-add-rule-btn')?.addEventListener('click', () => {
      draftRules.push({ condition: typeSelect.value === 'date' ? 'overdue' : 'lte', value: typeSelect.value === 'date' ? '' : '0', color: 'red', label: '' });
      renderRules();
    });
    container.querySelectorAll('[data-ins-var]').forEach((b) => {
      b.addEventListener('click', () => {
        const cur = formulaInput.value;
        formulaInput.value = cur ? `${cur} ${b.dataset.insVar}` : b.dataset.insVar;
        formulaInput.focus();
        updateFormulaValidity();
      });
    });

    nameInput.addEventListener('input', renderSuggestions);
    formulaInput?.addEventListener('input', updateFormulaValidity);
    typeSelect.addEventListener('change', () => {
      const t = typeSelect.value;
      container.querySelector('#field-options-wrap').classList.toggle('hidden', t !== 'select');
      container.querySelector('#field-formula-wrap').classList.toggle('hidden', t !== 'formula');
      container.querySelector('#field-affix-wrap').classList.toggle('hidden', !(t === 'number' || t === 'formula' || t === 'text'));
      container.querySelector('#field-req-wrap').classList.toggle('hidden', t === 'formula');
      renderSuggestions();
      updateFormulaValidity();
    });

    container.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.action;
        const id = btn.dataset.id;
        const currentFields = getFields();
        const errBox = container.querySelector('#field-form-error');
        try {
          if (action === 'edit') {
            editingId = id;
            const target = currentFields.find((f) => f.id === id);
            draftRules = Array.isArray(target?.highlightRules) ? target.highlightRules.map((r) => ({ ...r })) : [];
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
            if (editingId === id) { editingId = null; draftRules = []; }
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

    container.querySelector('#field-cancel-edit-btn')?.addEventListener('click', () => {
      editingId = null;
      draftRules = [];
      render();
    });

    const form = container.querySelector('#field-editor-form');
    const errBox = container.querySelector('#field-form-error');
    const saveBtn = container.querySelector('#field-save-btn');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.classList.add('hidden');
      const name = nameInput.value.trim();
      const type = typeSelect.value;
      const required = container.querySelector('#field-required-input').checked;
      const rawOpts = container.querySelector('#field-options-input').value;
      const options = type === 'select' ? rawOpts.split(/[,\n]/).map((s) => s.trim()).filter(Boolean) : [];
      const payload = {
        name,
        type,
        required: type === 'formula' ? false : required,
        options,
        prefix: prefixInput.value.trim(),
        suffix: suffixInput.value.trim(),
        formula: type === 'formula' ? formulaInput.value.trim() : '',
        highlightRules: draftRules,
      };
      if (!name) {
        errBox.textContent = 'A mező neve nem lehet üres.';
        errBox.classList.remove('hidden');
        return;
      }
      if (type === 'select' && options.length === 0) {
        errBox.textContent = 'A legördülő listához legalább egy választható értéket meg kell adni.';
        errBox.classList.remove('hidden');
        return;
      }
      if (type === 'formula') {
        const ferr = validateFormula(payload.formula, fields.filter((f) => f.id !== editingId));
        if (ferr) {
          errBox.textContent = ferr;
          errBox.classList.remove('hidden');
          return;
        }
      }
      saveBtn.disabled = true;
      try {
        if (editingId) {
          await onUpdateField(editingId, payload);
          editingId = null;
        } else {
          await onCreateField(payload);
        }
        draftRules = [];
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
  const p3 = parties.find((p) => p.id === 'party3') || null;
  const p2InitiallyEnabled = Boolean(p2 && p2.hasPasscode);
  const p3InitiallyEnabled = Boolean(p3 && p3.hasPasscode);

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
          <p class="party-box-title">1. fél (szerkesztő)</p>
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
          <span>Külön jelszó a 2. fél részére (szerkesztő)</span>
        </label>

        <div id="auth-party2-fields" class="party-setup-box${p2InitiallyEnabled ? '' : ' hidden'}">
          <p class="party-box-title">2. fél (szerkesztő)</p>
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

        <label class="checkbox-row" for="auth-party3-enabled">
          <input id="auth-party3-enabled" type="checkbox" ${p3InitiallyEnabled ? 'checked' : ''}>
          <span>Opcionális csak olvasható fiók (megtekintő, módosítási jog nélkül)</span>
        </label>

        <div id="auth-party3-fields" class="party-setup-box${p3InitiallyEnabled ? '' : ' hidden'}">
          <p class="party-box-title">Megtekintő (csak olvasható)</p>
          <div class="form-field">
            <label for="auth-party3-name">Megtekintő neve</label>
            <input id="auth-party3-name" type="text" maxlength="50" value="${escapeHtml(p3?.name || 'Megtekintő (csak olvasható)')}">
          </div>
          <div class="field-grid-two">
            <div class="form-field">
              <label for="auth-party3-passcode">${p3InitiallyEnabled ? 'Új jelszó (opcionális)' : 'Megtekintő jelszava'}</label>
              <div class="password-input-wrap">
                <input id="auth-party3-passcode" type="password" autocomplete="new-password" placeholder="${p3InitiallyEnabled ? 'Üresen hagyva változatlan' : 'Legalább 4 karakter'}">
                <button type="button" class="toggle-visibility-btn" data-target="auth-party3-passcode">Mutat</button>
              </div>
            </div>
            <div class="form-field">
              <label for="auth-party3-confirm">Megerősítés</label>
              <div class="password-input-wrap">
                <input id="auth-party3-confirm" type="password" autocomplete="new-password" placeholder="Jelszó újra">
                <button type="button" class="toggle-visibility-btn" data-target="auth-party3-confirm">Mutat</button>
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
      <button id="save-parties-auth-btn" type="submit" form="parties-auth-form" class="btn btn-primary">Beállítások mentése</button>
    `,
    focusSelector: '#auth-party1-name',
  });

  wirePasswordToggles(dialog);
  const p2Toggle = dialog.querySelector('#auth-party2-enabled');
  const p2Fields = dialog.querySelector('#auth-party2-fields');
  p2Toggle.addEventListener('change', () => p2Fields.classList.toggle('hidden', !p2Toggle.checked));
  const p3Toggle = dialog.querySelector('#auth-party3-enabled');
  const p3Fields = dialog.querySelector('#auth-party3-fields');
  p3Toggle.addEventListener('change', () => p3Fields.classList.toggle('hidden', !p3Toggle.checked));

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
    const party3Enabled = p3Toggle.checked;
    const party3Name = dialog.querySelector('#auth-party3-name').value.trim();
    const party3NewPasscode = dialog.querySelector('#auth-party3-passcode').value;
    const party3Confirm = dialog.querySelector('#auth-party3-confirm').value;
    const currentPasscode = dialog.querySelector('#auth-current-passcode').value;

    const fail = (msg) => {
      errBox.textContent = msg;
      errBox.classList.remove('hidden');
    };
    if (!party1Name) return fail('Az 1. fél neve nem lehet üres.');
    if (party2Enabled && !party2Name) return fail('A 2. fél neve nem lehet üres.');
    if (party1NewPasscode && (Array.from(party1NewPasscode).length < 4 || party1NewPasscode !== party1Confirm)) {
      return fail('Az 1. fél új jelszava legalább 4 karakter kell legyen, és egyeznie kell a megerősítéssel.');
    }
    const addingP2 = party2Enabled && !p2InitiallyEnabled;
    if (party2Enabled && (addingP2 || party2NewPasscode) && (Array.from(party2NewPasscode).length < 4 || party2NewPasscode !== party2Confirm)) {
      return fail('A 2. fél jelszava legalább 4 karakter kell legyen, és egyeznie kell a megerősítéssel.');
    }
    const addingP3 = party3Enabled && !p3InitiallyEnabled;
    if (party3Enabled && (addingP3 || party3NewPasscode) && (Array.from(party3NewPasscode).length < 4 || party3NewPasscode !== party3Confirm)) {
      return fail('A megtekintő jelszava legalább 4 karakter kell legyen, és egyeznie kell a megerősítéssel.');
    }
    const passcodesChanged = Boolean(party1NewPasscode) || Boolean(party2Enabled && party2NewPasscode) || addingP2 || (!party2Enabled && p2InitiallyEnabled) || Boolean(party3Enabled && party3NewPasscode) || addingP3 || (!party3Enabled && p3InitiallyEnabled);
    if (passcodesChanged && !currentPasscode) {
      return fail('Jelszó módosításához adja meg a jelenlegi jelszavát.');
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
        party3Enabled,
        party3Name,
        party3NewPasscode: party3Enabled ? party3NewPasscode : '',
      });
      closeModal();
    } catch (err) {
      fail(err.message || 'Nem sikerült menteni a beállításokat.');
      saveBtn.disabled = false;
    }
  });
}

export function openNetworkInfoModal({ info, onCopied }) {
  const lanList = info.lanUrls || [];
  const tsList = info.tailscaleUrls || [];

  const renderUrlCards = (urls, withQR = true) =>
    urls
      .map((u) => {
        let qrHtml = '';
        if (withQR) {
          try {
            qrHtml = `<div class="qr-box">${renderQRSvg(u, { size: 112, margin: 3 })}</div>`;
          } catch {
            qrHtml = '';
          }
        }
        return `
          <div class="url-qr-card">
            ${qrHtml}
            <div class="url-qr-meta">
              <span class="url-code">${escapeHtml(u)}</span>
              <div style="display:flex;gap:6px;margin-top:6px;">
                <button type="button" class="btn btn-secondary btn-sm" data-copy-url="${escapeHtml(u)}">Cím másolása</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

  const dialog = openModalShell({
    id: 'modal-network',
    title: 'Hálózati elérés (Wi-Fi / LAN és QR-kód)',
    wide: true,
    bodyHtml: `
      <div class="form-field">
        <span class="field-label">Helyi hálózat (Wi-Fi / LAN)</span>
        <p class="form-hint">Olvassa be a QR-kódot telefonról, vagy nyissa meg a címet a böngészőben ugyanazon a Wi-Fi hálózaton.</p>
        <div class="url-box-list">
          ${lanList.length > 0 ? renderUrlCards(lanList, true) : '<p class="muted-text">Nem észlelhető aktív helyi Wi-Fi/LAN cím.</p>'}
        </div>
      </div>

      ${
        tsList.length > 0
          ? `<div class="form-field">
              <span class="field-label">Tailscale távoli elérés</span>
              <div class="url-box-list">${renderUrlCards(tsList, true)}</div>
            </div>`
          : `<p class="delete-backup-note"><strong>Tipp távoli eléréshez:</strong> Külön hálózaton lévő géphez a <strong>Tailscale</strong> ajánlott — a részletes magyar útmutató a <strong>HASZNALAT.md</strong> fájlban található.</p>`
      }

      <div class="form-field">
        <span class="field-label">Ez a gép (host)</span>
        <div class="url-box-list">${renderUrlCards([info.localUrl], false)}</div>
      </div>

      <div class="form-field">
        <span class="field-label">Adatok és rendszeradatok</span>
        <div class="delete-preview">
          <div><strong>Verzió:</strong> ${escapeHtml(info.version || 'v1.2.0')}</div>
          <div><strong>Adatbázis mappa:</strong> <span class="url-code">${escapeHtml(info.dataDir)}</span></div>
          <div><strong>Biztonsági mentések:</strong> <span class="url-code">${escapeHtml(info.backupDir)}</span></div>
          <div><strong>Aktív munkamenetek:</strong> ${escapeHtml(info.activeSessions)}</div>
        </div>
      </div>
    `,
    footerHtml: `<button type="button" class="btn btn-primary" data-modal-close>Bezárás</button>`,
  });

  dialog.querySelectorAll('[data-copy-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copyUrl);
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
        </div>
        <div id="rename-app-error" class="form-error hidden" role="alert"></div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="save-app-name-btn" type="submit" form="rename-app-form" class="btn btn-primary">Név mentése</button>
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
          <input id="column-name-input" type="text" maxlength="60" value="${escapeHtml(currentName)}" placeholder="pl. Beérkezett, Folyamatban, Kész">
        </div>
        <div id="column-name-error" class="form-error hidden" role="alert"></div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="save-column-name-btn" type="submit" form="column-name-form" class="btn btn-primary">${isRename ? 'Átnevezés mentése' : 'Oszlop hozzáadása'}</button>
    `,
    focusSelector: '#column-name-input',
  });
  const form = dialog.querySelector('#column-name-form');
  const input = dialog.querySelector('#column-name-input');
  const errBox = dialog.querySelector('#column-name-error');
  const saveBtn = dialog.querySelector('#save-column-name-btn');
  if (isRename) requestAnimationFrame(() => input.select());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    const name = input.value.trim();
    if (!name) {
      errBox.textContent = 'Az oszlop neve nem lehet üres.';
      errBox.classList.remove('hidden');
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
