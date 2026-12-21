import { escapeHtml, formatDateHu, formatNumberHu } from './format.js';
import { sortRecords } from './sort.js';

const TONE_COUNT = 6;

export function optionToneClass(field, value) {
  if (!field || !Array.isArray(field.options) || !value) {
    return 'tone-neutral';
  }
  const idx = field.options.indexOf(value);
  if (idx < 0) {
    return 'tone-neutral';
  }
  return `tone-${idx % TONE_COUNT}`;
}

function resolveBoardField(fields, boardFieldId) {
  const selectFields = fields.filter((f) => f.type === 'select');
  if (selectFields.length === 0) {
    return { selectFields, boardField: null };
  }
  const found = selectFields.find((f) => f.id === boardFieldId);
  return { selectFields, boardField: found || selectFields[0] };
}

function pickCardTitleAndMeta(record, fields, boardFieldId) {
  const otherFields = fields.filter((f) => f.id !== boardFieldId);
  let titleField = otherFields.find((f) => f.type === 'text' && record.values?.[f.id]);
  if (!titleField) {
    titleField = otherFields.find((f) => {
      const v = record.values?.[f.id];
      return f.type !== 'boolean' && v !== null && v !== undefined && String(v).trim() !== '';
    });
  }

  let title = 'Névtelen elem';
  if (titleField) {
    const raw = record.values?.[titleField.id];
    if (titleField.type === 'number') title = formatNumberHu(raw);
    else if (titleField.type === 'date') title = formatDateHu(raw);
    else title = String(raw);
  }

  const metaItems = [];
  for (const f of otherFields) {
    if (titleField && f.id === titleField.id) continue;
    const val = record.values?.[f.id];
    if (f.type === 'boolean') {
      if (val) {
        metaItems.push({ label: f.name, text: 'Igen', tone: 'tone-2' });
      }
      continue;
    }
    if (val === null || val === undefined || String(val).trim() === '') continue;
    let text = String(val);
    let tone = '';
    if (f.type === 'number') text = formatNumberHu(val);
    else if (f.type === 'date') text = formatDateHu(val);
    else if (f.type === 'select') tone = optionToneClass(f, val);
    else if (text.length > 68) text = `${text.slice(0, 68)}…`;
    metaItems.push({ label: f.name, text, tone });
    if (metaItems.length >= 4) break;
  }

  return { title, metaItems };
}

let openColumnMenuKey = null;
let dragState = { recordId: null, sourceCol: null };

export function closeBoardColumnMenus(root = document) {
  openColumnMenuKey = null;
  root.querySelectorAll('.column-menu').forEach((menu) => menu.classList.add('hidden'));
  root.querySelectorAll('[data-col-menu-toggle]').forEach((btn) => btn.setAttribute('aria-expanded', 'false'));
}

export function renderBoardView({
  noSelectEl,
  subbarEl,
  fieldSelectWrapEl,
  fieldSelectEl,
  columnsEl,
  fields,
  records,
  filteredRecords,
  sortConfig,
  boardFieldId,
  isCollapsed,
  readOnly = false,
  callbacks,
}) {
  const { selectFields, boardField } = resolveBoardField(fields, boardFieldId);

  if (!boardField) {
    noSelectEl.classList.remove('hidden');
    subbarEl.classList.add('hidden');
    columnsEl.classList.add('hidden');
    columnsEl.innerHTML = '';
    return { boardField: null, selectFields };
  }

  noSelectEl.classList.add('hidden');
  subbarEl.classList.remove('hidden');
  columnsEl.classList.remove('hidden');

  if (selectFields.length >= 2) {
    fieldSelectWrapEl.classList.remove('hidden');
    fieldSelectEl.innerHTML = selectFields
      .map(
        (f) =>
          `<option value="${escapeHtml(f.id)}"${f.id === boardField.id ? ' selected' : ''}>${escapeHtml(f.name)}</option>`,
      )
      .join('');
  } else {
    fieldSelectWrapEl.classList.add('hidden');
  }

  const options = Array.isArray(boardField.options) ? boardField.options : [];
  const optionSet = new Set(options);

  // Check total active records for uncategorized bucket so column visibility stays stable while searching.
  const totalUncategorizedCount = records.filter((r) => {
    const val = String(r.values?.[boardField.id] ?? '').trim();
    return !val || !optionSet.has(val);
  }).length;

  const grouped = new Map();
  if (totalUncategorizedCount > 0) {
    grouped.set('', []);
  }
  for (const opt of options) {
    grouped.set(opt, []);
  }

  for (const rec of filteredRecords) {
    const val = String(rec.values?.[boardField.id] ?? '').trim();
    if (!val || !optionSet.has(val)) {
      if (!grouped.has('')) grouped.set('', []);
      grouped.get('').push(rec);
    } else {
      grouped.get(val).push(rec);
    }
  }

  const colDefs = [];
  if (grouped.has('')) {
    colDefs.push({ key: '', label: 'Besorolatlan', tone: 'tone-neutral', isUncategorized: true, optionIndex: -1 });
  }
  options.forEach((opt, idx) => {
    colDefs.push({ key: opt, label: opt, tone: `tone-${idx % TONE_COUNT}`, isUncategorized: false, optionIndex: idx });
  });

  const recordById = new Map(filteredRecords.map((r) => [r.id, r]));

  columnsEl.innerHTML = colDefs
    .map((col, colPos) => {
      const colRecords = sortRecords(grouped.get(col.key) || [], fields, sortConfig);
      const collapsed = Boolean(isCollapsed(boardField.id, col.key));
      const countText = String(colRecords.length);

      if (collapsed) {
        return `
          <div class="board-column collapsed ${col.tone}" data-col-key="${escapeHtml(col.key)}">
            <button type="button" class="board-collapse-expand-btn" data-toggle-collapse="${escapeHtml(col.key)}" title="Oszlop kibontása: ${escapeHtml(col.label)}" aria-label="Oszlop kibontása">
              <span class="count-badge">${countText}</span>
              <span class="collapsed-col-label">${escapeHtml(col.label)}</span>
              <span class="collapse-chevron" aria-hidden="true">→</span>
            </button>
          </div>
        `;
      }

      const cardsHtml =
        colRecords.length === 0
          ? `<div class="board-column-empty">${readOnly ? 'Nincs kártya' : 'Húzzon ide kártyát'}</div>`
          : colRecords
              .map((rec) => {
                const { title, metaItems } = pickCardTitleAndMeta(rec, fields, boardField.id);
                const prevCol = colPos > 0 ? colDefs[colPos - 1] : null;
                const nextCol = colPos < colDefs.length - 1 ? colDefs[colPos + 1] : null;
                const metaHtml =
                  metaItems.length > 0
                    ? `<div class="board-card-meta">
                        ${metaItems
                          .map((m) =>
                            m.tone
                              ? `<span class="status-chip chip-xs ${m.tone}" title="${escapeHtml(m.label)}">${escapeHtml(m.text)}</span>`
                              : `<span class="card-meta-pill" title="${escapeHtml(m.label)}">${escapeHtml(m.text)}</span>`,
                          )
                          .join('')}
                      </div>`
                    : '';
                const actorText = rec.updatedBy || rec.createdBy || '';
                const disabledAttr = readOnly ? ' disabled' : '';
                return `
                  <article class="board-card${readOnly ? ' board-card-readonly' : ''}" draggable="${readOnly ? 'false' : 'true'}" data-card-id="${escapeHtml(rec.id)}" data-card-col="${escapeHtml(col.key)}">
                    <div class="board-card-title">${escapeHtml(title)}</div>
                    ${metaHtml}
                    <div class="board-card-footer">
                      <span class="board-card-actor">${escapeHtml(actorText)}</span>
                      <div class="board-card-actions">
                        ${
                          prevCol
                            ? `<button type="button" class="card-act-btn" data-card-move="${escapeHtml(rec.id)}" data-target-col="${escapeHtml(prevCol.key)}" title="Mozgatás balra: ${escapeHtml(prevCol.label)}" aria-label="Mozgatás balra"${disabledAttr}>←</button>`
                            : ''
                        }
                        ${
                          nextCol
                            ? `<button type="button" class="card-act-btn" data-card-move="${escapeHtml(rec.id)}" data-target-col="${escapeHtml(nextCol.key)}" title="Mozgatás jobbra: ${escapeHtml(nextCol.label)}" aria-label="Mozgatás jobbra"${disabledAttr}>→</button>`
                            : ''
                        }
                        <button type="button" class="card-act-btn" data-card-edit="${escapeHtml(rec.id)}" title="Szerkesztés" aria-label="Szerkesztés"${disabledAttr}>✎</button>
                        <button type="button" class="card-act-btn card-act-danger" data-card-delete="${escapeHtml(rec.id)}" title="Eltávolítás" aria-label="Eltávolítás"${disabledAttr}>×</button>
                      </div>
                    </div>
                  </article>
                `;
              })
              .join('');

      const menuKey = `${boardField.id}::${col.key}`;
      const menuOpen = !readOnly && openColumnMenuKey === menuKey;

      const menuHtml = col.isUncategorized
        ? ''
        : `
          <div class="menu-anchor">
            <button type="button" class="icon-btn-sm" data-col-menu-toggle="${escapeHtml(menuKey)}" aria-haspopup="menu" aria-expanded="${menuOpen ? 'true' : 'false'}" title="Oszlop műveletek" aria-label="Oszlop műveletek"${readOnly ? ' disabled' : ''}>⋯</button>
            <div class="popover-menu column-menu${menuOpen ? '' : ' hidden'}" role="menu">
              <button type="button" class="menu-item" role="menuitem" data-col-rename="${escapeHtml(col.key)}"${readOnly ? ' disabled' : ''}>Oszlop átnevezése</button>
              <button type="button" class="menu-item" role="menuitem" data-col-move-left="${escapeHtml(col.key)}" ${readOnly || col.optionIndex <= 0 ? 'disabled' : ''}>Mozgatás balra</button>
              <button type="button" class="menu-item" role="menuitem" data-col-move-right="${escapeHtml(col.key)}" ${readOnly || col.optionIndex >= options.length - 1 ? 'disabled' : ''}>Mozgatás jobbra</button>
              <div class="menu-separator" role="separator"></div>
              <button type="button" class="menu-item menu-item-danger" role="menuitem" data-col-delete="${escapeHtml(col.key)}" ${readOnly || options.length <= 1 ? 'disabled' : ''}>Oszlop eltávolítása</button>
            </div>
          </div>
        `;

      const addFooterHtml = col.isUncategorized
        ? ''
        : `<button type="button" class="board-add-card-btn" data-col-add-card="${escapeHtml(col.key)}"${readOnly ? ' disabled' : ''}>+ Új kártya</button>`;

      return `
        <div class="board-column ${col.tone}" data-col-key="${escapeHtml(col.key)}">
          <div class="board-column-header">
            <div class="board-column-heading">
              <span class="stage-dot ${col.tone}" aria-hidden="true"></span>
              <span class="board-column-title">${escapeHtml(col.label)}</span>
              <span class="count-badge">${countText}</span>
            </div>
            <div class="board-column-tools">
              <button type="button" class="icon-btn-sm" data-toggle-collapse="${escapeHtml(col.key)}" title="Oszlop összecsukása" aria-label="Oszlop összecsukása">−</button>
              ${menuHtml}
            </div>
          </div>
          <div class="board-column-body" data-drop-col="${escapeHtml(col.key)}">
            ${cardsHtml}
          </div>
          ${addFooterHtml}
        </div>
      `;
    })
    .join('');

  // Wire collapse/expand (local UI state, allowed offline)
  columnsEl.querySelectorAll('[data-toggle-collapse]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onToggleCollapse(boardField.id, btn.dataset.toggleCollapse);
    });
  });

  // Wire column menu toggles & items
  columnsEl.querySelectorAll('[data-col-menu-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (readOnly) return;
      const key = btn.dataset.colMenuToggle;
      const wasOpen = openColumnMenuKey === key;
      closeBoardColumnMenus(columnsEl);
      if (!wasOpen) {
        openColumnMenuKey = key;
        const menu = btn.parentElement.querySelector('.column-menu');
        if (menu) {
          menu.classList.remove('hidden');
          btn.setAttribute('aria-expanded', 'true');
        }
      }
    });
  });

  columnsEl.querySelectorAll('[data-col-rename]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      const colName = btn.dataset.colRename;
      closeBoardColumnMenus(columnsEl);
      callbacks.onRenameColumn(boardField, colName);
    });
  });
  columnsEl.querySelectorAll('[data-col-move-left]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      const colName = btn.dataset.colMoveLeft;
      closeBoardColumnMenus(columnsEl);
      callbacks.onReorderColumn(boardField, colName, -1);
    });
  });
  columnsEl.querySelectorAll('[data-col-move-right]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      const colName = btn.dataset.colMoveRight;
      closeBoardColumnMenus(columnsEl);
      callbacks.onReorderColumn(boardField, colName, 1);
    });
  });
  columnsEl.querySelectorAll('[data-col-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      const colName = btn.dataset.colDelete;
      closeBoardColumnMenus(columnsEl);
      const count = records.filter((r) => String(r.values?.[boardField.id] ?? '').trim() === colName).length;
      callbacks.onDeleteColumn(boardField, colName, count);
    });
  });

  // Wire add card directly to column
  columnsEl.querySelectorAll('[data-col-add-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      callbacks.onAddCardToColumn(boardField, btn.dataset.colAddCard);
    });
  });

  // Wire card quick buttons & double-click to edit
  columnsEl.querySelectorAll('[data-card-move]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (readOnly) return;
      const rec = recordById.get(btn.dataset.cardMove);
      if (rec) callbacks.onMoveCard(rec, boardField, btn.dataset.targetCol);
    });
  });
  columnsEl.querySelectorAll('[data-card-edit]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (readOnly) return;
      const rec = recordById.get(btn.dataset.cardEdit);
      if (rec) callbacks.onEditCard(rec);
    });
  });
  columnsEl.querySelectorAll('[data-card-delete]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (readOnly) return;
      const rec = recordById.get(btn.dataset.cardDelete);
      if (rec) callbacks.onDeleteCard(rec);
    });
  });

  // Wire drag & drop with flicker-free per-zone depth counter
  columnsEl.querySelectorAll('.board-card').forEach((card) => {
    card.addEventListener('dragstart', (e) => {
      if (readOnly) {
        e.preventDefault();
        return;
      }
      dragState = { recordId: card.dataset.cardId, sourceCol: card.dataset.cardCol };
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', card.dataset.cardId);
      }
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      dragState = { recordId: null, sourceCol: null };
      columnsEl.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
    });
    card.addEventListener('dblclick', (e) => {
      if (readOnly || e.target.closest('button')) return;
      const rec = recordById.get(card.dataset.cardId);
      if (rec) callbacks.onEditCard(rec);
    });
  });

  columnsEl.querySelectorAll('[data-drop-col]').forEach((zone) => {
    let depth = 0;
    const targetCol = zone.dataset.dropCol;

    zone.addEventListener('dragenter', (e) => {
      if (readOnly) return;
      e.preventDefault();
      depth++;
      zone.classList.add('drop-target');
    });
    zone.addEventListener('dragover', (e) => {
      if (readOnly) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'move';
      }
    });
    zone.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        zone.classList.remove('drop-target');
      }
    });
    zone.addEventListener('drop', (e) => {
      if (readOnly) return;
      e.preventDefault();
      depth = 0;
      zone.classList.remove('drop-target');
      const cardId = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || dragState.recordId;
      if (!cardId) return;
      const rec = recordById.get(cardId);
      if (!rec) return;
      const currentVal = String(rec.values?.[boardField.id] ?? '').trim();
      const normalizedCurrent = optionSet.has(currentVal) ? currentVal : '';
      if (normalizedCurrent === targetCol) return;
      callbacks.onMoveCard(rec, boardField, targetCol);
    });
  });

  return { boardField, selectFields };
}
