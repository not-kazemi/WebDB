import { escapeHtml, evaluateFieldHighlight, formatFieldDisplay } from './format.js';
import { highlightHtml } from './search.js';
import { sortBoardColumnRecords } from './sort.js';

const TONE_COUNT = 6;

export function optionToneClass(field, value) {
  if (!field || !Array.isArray(field.options) || !value) {
    return 'tone-neutral';
  }
  const idx = field.options.indexOf(value);
  if (idx < 0) return 'tone-neutral';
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

function pickCardTitleAndMeta(record, fields, boardFieldId, searchTerms) {
  const otherFields = fields.filter((f) => f.id !== boardFieldId);
  let titleField = otherFields.find((f) => f.type === 'text' && record.values?.[f.id]);
  if (!titleField) {
    titleField = otherFields.find((f) => {
      const v = record.values?.[f.id];
      return f.type !== 'boolean' && v !== null && v !== undefined && String(v).trim() !== '';
    });
  }

  let title = 'Névtelen elem';
  let cardHighlight = null;
  if (titleField) {
    const raw = record.values?.[titleField.id];
    title = formatFieldDisplay(titleField, raw) || 'Névtelen elem';
    cardHighlight = evaluateFieldHighlight(titleField, raw);
  }

  const metaItems = [];
  for (const f of otherFields) {
    if (titleField && f.id === titleField.id) continue;
    const val = record.values?.[f.id];
    const hl = evaluateFieldHighlight(f, val);
    if (hl && (!cardHighlight || hl.color === 'red')) {
      cardHighlight = hl;
    }
    if (f.type === 'boolean') {
      if (val) metaItems.push({ label: f.name, text: 'Igen', tone: 'tone-2', hl, type: f.type });
      continue;
    }
    if (val === null || val === undefined || String(val).trim() === '') continue;
    let text = formatFieldDisplay(f, val);
    let tone = '';
    if (f.type === 'select') tone = optionToneClass(f, val);
    else if (text.length > 68) text = `${text.slice(0, 68)}…`;
    metaItems.push({ label: f.name, text, tone, hl, type: f.type });
    if (metaItems.length >= 6) break;
  }

  return {
    titleHtml: highlightHtml(title, searchTerms),
    metaItems,
    cardHighlight,
  };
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
  boardSortMode = 'manual',
  selectedIds = new Set(),
  searchTerms = [],
  isCollapsed,
  getColumnLimit = () => 25,
  readOnly = false,
  callbacks,
}) {
  const { selectFields, boardField } = resolveBoardField(fields, boardFieldId);

  if (!boardField) {
    noSelectEl.classList.remove('hidden');
    subbarEl.classList.add('hidden');
    columnsEl.classList.add('hidden');
    columnsEl.innerHTML = '';
    return { boardField: null, selectFields, wipWarnings: [] };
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

  const totalUncategorizedCount = records.filter((r) => {
    const val = String(r.values?.[boardField.id] ?? '').trim();
    return !val || !optionSet.has(val);
  }).length;

  const grouped = new Map();
  if (totalUncategorizedCount > 0) grouped.set('', []);
  for (const opt of options) grouped.set(opt, []);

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
  const orderedByCol = new Map();
  const wipWarnings = [];

  columnsEl.innerHTML = colDefs
    .map((col, colPos) => {
      const colRecords = sortBoardColumnRecords(grouped.get(col.key) || [], fields, sortConfig, boardSortMode);
      orderedByCol.set(col.key, colRecords);
      const collapsed = Boolean(isCollapsed(boardField.id, col.key));
      const countText = String(colRecords.length);
      const wipLimit = Number(boardField.wipLimits?.[col.key] || 0);
      const isWipOver = wipLimit > 0 && colRecords.length > wipLimit;
      const isWipNear = wipLimit > 0 && !isWipOver && colRecords.length >= Math.ceil(wipLimit * 0.8);
      if (isWipOver || isWipNear) {
        wipWarnings.push({ colLabel: col.label, count: colRecords.length, limit: wipLimit, over: isWipOver });
      }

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

      const limit = Number(getColumnLimit(boardField.id, col.key) || 25);
      const visible = limit >= 9999 ? colRecords : colRecords.slice(0, limit);
      const remaining = Math.max(0, colRecords.length - visible.length);

      const cardsHtml =
        colRecords.length === 0
          ? `<div class="board-column-empty">${readOnly ? 'Nincs kártya' : 'Húzzon ide kártyát'}</div>`
          : visible
              .map((rec, cardIdx) => {
                const { titleHtml, metaItems, cardHighlight } = pickCardTitleAndMeta(rec, fields, boardField.id, searchTerms);
                const prevCol = colPos > 0 ? colDefs[colPos - 1] : null;
                const nextCol = colPos < colDefs.length - 1 ? colDefs[colPos + 1] : null;
                const isSelected = selectedIds.has(rec.id);
                const hlClass = cardHighlight ? ` hl-border-${cardHighlight.color}` : '';
                const metaHtml =
                  metaItems.length > 0
                    ? `<div class="board-card-meta">
                        ${metaItems
                          .map((m) => {
                            const hlCls = m.hl ? ` hl-chip-${m.hl.color}` : '';
                            const inner = highlightHtml(m.text, searchTerms);
                            const isNumeric = m.type === 'number' || m.type === 'formula';
                            const tooltip = m.hl?.label ? `${m.label}: ${m.hl.label}` : m.label;
                            if (m.tone) {
                              return `<span class="status-chip chip-xs ${m.tone}${hlCls}" title="${escapeHtml(tooltip)}">${inner}</span>`;
                            }
                            if (isNumeric) {
                              return `<span class="card-meta-pill card-meta-pill-labeled${hlCls}" title="${escapeHtml(tooltip)}"><span class="card-meta-key">${escapeHtml(m.label)}:</span><span class="card-meta-val">${inner}</span></span>`;
                            }
                            return `<span class="card-meta-pill${hlCls}" title="${escapeHtml(tooltip)}">${inner}</span>`;
                          })
                          .join('')}
                      </div>`
                    : '';
                const actorText = rec.updatedBy || rec.createdBy || '';
                const disabledAttr = readOnly ? ' disabled' : '';
                const manualArrows =
                  boardSortMode === 'manual' && colRecords.length > 1
                    ? `
                      <button type="button" class="card-act-btn" data-card-vmove="${escapeHtml(rec.id)}" data-vdelta="-1" data-vcol="${escapeHtml(col.key)}" title="Prioritás fel" aria-label="Feljebb"${readOnly || cardIdx === 0 ? ' disabled' : ''}>↑</button>
                      <button type="button" class="card-act-btn" data-card-vmove="${escapeHtml(rec.id)}" data-vdelta="1" data-vcol="${escapeHtml(col.key)}" title="Prioritás le" aria-label="Lejjebb"${readOnly || cardIdx === colRecords.length - 1 ? ' disabled' : ''}>↓</button>
                    `
                    : '';

                return `
                  <article class="board-card${readOnly ? ' board-card-readonly' : ''}${isSelected ? ' is-selected' : ''}${hlClass}" draggable="${readOnly ? 'false' : 'true'}" data-card-id="${escapeHtml(rec.id)}" data-card-col="${escapeHtml(col.key)}">
                    <div class="board-card-top">
                      <label class="card-select-wrap" title="Kijelölés">
                        <input type="checkbox" class="row-checkbox" data-card-select="${escapeHtml(rec.id)}"${isSelected ? ' checked' : ''}>
                      </label>
                      <div class="board-card-title">${titleHtml}</div>
                    </div>
                    ${metaHtml}
                    <div class="board-card-footer">
                      <span class="board-card-actor">${escapeHtml(actorText)}</span>
                      <div class="board-card-actions">
                        ${manualArrows}
                        ${prevCol ? `<button type="button" class="card-act-btn" data-card-move="${escapeHtml(rec.id)}" data-target-col="${escapeHtml(prevCol.key)}" title="Balra: ${escapeHtml(prevCol.label)}" aria-label="Balra"${disabledAttr}>←</button>` : ''}
                        ${nextCol ? `<button type="button" class="card-act-btn" data-card-move="${escapeHtml(rec.id)}" data-target-col="${escapeHtml(nextCol.key)}" title="Jobbra: ${escapeHtml(nextCol.label)}" aria-label="Jobbra"${disabledAttr}>→</button>` : ''}
                        <button type="button" class="card-act-btn" data-card-copy="${escapeHtml(rec.id)}" title="Másolás (Excel-barát)" aria-label="Másolás">⧉</button>
                        <button type="button" class="card-act-btn" data-card-dup="${escapeHtml(rec.id)}" title="Duplikálás" aria-label="Duplikálás"${disabledAttr}>+</button>
                        <button type="button" class="card-act-btn" data-card-edit="${escapeHtml(rec.id)}" title="Szerkesztés" aria-label="Szerkesztés"${disabledAttr}>✎</button>
                        <button type="button" class="card-act-btn card-act-danger" data-card-delete="${escapeHtml(rec.id)}" title="Eltávolítás" aria-label="Eltávolítás"${disabledAttr}>×</button>
                      </div>
                    </div>
                  </article>
                `;
              })
              .join('');

      const showMoreHtml = remaining > 0
        ? `<button type="button" class="board-show-more-btn" data-col-show-more="${escapeHtml(col.key)}">Továbbiak megjelenítése (+${remaining})</button>`
        : '';

      const menuKey = `${boardField.id}::${col.key}`;
      const menuOpen = openColumnMenuKey === menuKey;

      const limitSelectHtml = `
        <div class="col-limit-menu-row">
          <label>Megjelenítés:</label>
          <select data-col-limit-select="${escapeHtml(col.key)}" class="col-limit-select">
            ${[5, 10, 25, 50, 9999]
              .map((n) => `<option value="${n}"${limit === n ? ' selected' : ''}>${n === 9999 ? 'Összes' : `${n} elem`}</option>`)
              .join('')}
          </select>
        </div>
      `;

      const menuHtml = col.isUncategorized
        ? `
          <div class="menu-anchor">
            <button type="button" class="icon-btn-sm" data-col-menu-toggle="${escapeHtml(menuKey)}" aria-expanded="${menuOpen ? 'true' : 'false'}" title="Oszlop műveletek">⋯</button>
            <div class="popover-menu column-menu${menuOpen ? '' : ' hidden'}" role="menu">
              ${limitSelectHtml}
            </div>
          </div>`
        : `
          <div class="menu-anchor">
            <button type="button" class="icon-btn-sm" data-col-menu-toggle="${escapeHtml(menuKey)}" aria-haspopup="menu" aria-expanded="${menuOpen ? 'true' : 'false'}" title="Oszlop műveletek">⋯</button>
            <div class="popover-menu column-menu${menuOpen ? '' : ' hidden'}" role="menu">
              ${limitSelectHtml}
              <div class="menu-separator" role="separator"></div>
              <button type="button" class="menu-item" role="menuitem" data-col-wip="${escapeHtml(col.key)}"${readOnly ? ' disabled' : ''}>WIP limit (${wipLimit || 'nincs'})</button>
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

      const wipBadge = wipLimit > 0
        ? `<span class="wip-badge ${isWipOver ? 'over' : isWipNear ? 'near' : ''}" title="WIP figyelmeztetési határ">${countText}/${wipLimit}</span>`
        : `<span class="count-badge">${countText}</span>`;

      return `
        <div class="board-column ${col.tone}${isWipOver ? ' col-wip-over' : isWipNear ? ' col-wip-near' : ''}" data-col-key="${escapeHtml(col.key)}">
          <div class="board-column-header">
            <div class="board-column-heading">
              <span class="stage-dot ${col.tone}" aria-hidden="true"></span>
              <span class="board-column-title">${escapeHtml(col.label)}</span>
              ${wipBadge}
            </div>
            <div class="board-column-tools">
              <button type="button" class="icon-btn-sm" data-toggle-collapse="${escapeHtml(col.key)}" title="Oszlop összecsukása">−</button>
              ${menuHtml}
            </div>
          </div>
          <div class="board-column-body" data-drop-col="${escapeHtml(col.key)}">
            ${cardsHtml}
            ${showMoreHtml}
          </div>
          ${addFooterHtml}
        </div>
      `;
    })
    .join('');

  if (callbacks.onWipWarning) {
    callbacks.onWipWarning(wipWarnings);
  }

  // Collapse/expand
  columnsEl.querySelectorAll('[data-toggle-collapse]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onToggleCollapse(boardField.id, btn.dataset.toggleCollapse));
  });

  // Column menus
  columnsEl.querySelectorAll('[data-col-menu-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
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

  columnsEl.querySelectorAll('[data-col-limit-select]').forEach((sel) => {
    sel.addEventListener('click', (e) => e.stopPropagation());
    sel.addEventListener('change', () => {
      callbacks.onChangeColumnLimit?.(boardField.id, sel.dataset.colLimitSelect, Number(sel.value));
    });
  });
  columnsEl.querySelectorAll('[data-col-show-more]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const colKey = btn.dataset.colShowMore;
      const cur = Number(getColumnLimit(boardField.id, colKey) || 25);
      callbacks.onChangeColumnLimit?.(boardField.id, colKey, cur + 25);
    });
  });
  columnsEl.querySelectorAll('[data-col-wip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      const colKey = btn.dataset.colWip;
      closeBoardColumnMenus(columnsEl);
      callbacks.onEditWipLimit?.(boardField, colKey);
    });
  });
  columnsEl.querySelectorAll('[data-col-rename]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      closeBoardColumnMenus(columnsEl);
      callbacks.onRenameColumn(boardField, btn.dataset.colRename);
    });
  });
  columnsEl.querySelectorAll('[data-col-move-left]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      closeBoardColumnMenus(columnsEl);
      callbacks.onReorderColumn(boardField, btn.dataset.colMoveLeft, -1);
    });
  });
  columnsEl.querySelectorAll('[data-col-move-right]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      closeBoardColumnMenus(columnsEl);
      callbacks.onReorderColumn(boardField, btn.dataset.colMoveRight, 1);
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

  columnsEl.querySelectorAll('[data-col-add-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (readOnly) return;
      callbacks.onAddCardToColumn(boardField, btn.dataset.colAddCard);
    });
  });

  // Card controls
  columnsEl.querySelectorAll('[data-card-select]').forEach((cb) => {
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => callbacks.onToggleSelect?.(cb.dataset.cardSelect));
  });
  columnsEl.querySelectorAll('[data-card-move]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (readOnly) return;
      const rec = recordById.get(btn.dataset.cardMove);
      if (rec) callbacks.onMoveCard(rec, boardField, btn.dataset.targetCol);
    });
  });
  columnsEl.querySelectorAll('[data-card-vmove]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (readOnly) return;
      const colKey = btn.dataset.vcol;
      const delta = Number(btn.dataset.vdelta);
      const list = (orderedByCol.get(colKey) || []).map((r) => r.id);
      const idx = list.indexOf(btn.dataset.cardVmove);
      const targetIdx = idx + delta;
      if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return;
      [list[idx], list[targetIdx]] = [list[targetIdx], list[idx]];
      callbacks.onReorderColumnCards?.(boardField, colKey, list);
    });
  });
  columnsEl.querySelectorAll('[data-card-copy]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const rec = recordById.get(btn.dataset.cardCopy);
      if (rec) callbacks.onCopyCard?.(rec);
    });
  });
  columnsEl.querySelectorAll('[data-card-dup]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (readOnly) return;
      const rec = recordById.get(btn.dataset.cardDup);
      if (rec) callbacks.onDuplicateCard?.(rec);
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

  function clearInsertIndicators() {
    columnsEl.querySelectorAll('.drop-insert-before, .drop-insert-after, .drop-target').forEach((el) => {
      el.classList.remove('drop-insert-before', 'drop-insert-after', 'drop-target');
    });
  }

  // Desktop DnD + Mobile Touch Swipe / Long-press Drag
  columnsEl.querySelectorAll('.board-card').forEach((card) => {
    const cardId = card.dataset.cardId;
    const sourceCol = card.dataset.cardCol;

    card.addEventListener('dragstart', (e) => {
      if (readOnly) { e.preventDefault(); return; }
      dragState = { recordId: cardId, sourceCol };
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', cardId);
      }
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      dragState = { recordId: null, sourceCol: null };
      clearInsertIndicators();
    });
    card.addEventListener('dragover', (e) => {
      if (readOnly || !dragState.recordId || dragState.recordId === cardId) return;
      e.preventDefault();
      const rect = card.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      card.classList.toggle('drop-insert-before', before);
      card.classList.toggle('drop-insert-after', !before);
    });
    card.addEventListener('dragleave', () => {
      card.classList.remove('drop-insert-before', 'drop-insert-after');
    });
    card.addEventListener('drop', (e) => {
      if (readOnly) return;
      e.preventDefault();
      e.stopPropagation();
      const draggedId = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || dragState.recordId;
      const targetCol = sourceCol;
      const rect = card.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      clearInsertIndicators();
      if (!draggedId || draggedId === cardId) return;

      const list = (orderedByCol.get(targetCol) || []).map((r) => r.id).filter((id) => id !== draggedId);
      const anchorIdx = list.indexOf(cardId);
      if (anchorIdx < 0) list.push(draggedId);
      else list.splice(before ? anchorIdx : anchorIdx + 1, 0, draggedId);
      callbacks.onReorderColumnCards?.(boardField, targetCol, list);
    });
    card.addEventListener('dblclick', (e) => {
      if (readOnly || e.target.closest('button, input, label')) return;
      const rec = recordById.get(cardId);
      if (rec) callbacks.onEditCard(rec);
    });

    // Touch swipe (left/right between columns) & long-press drag
    if (!readOnly) {
      let startX = 0;
      let startY = 0;
      let longPressTimer = null;
      let touchDragging = false;

      card.addEventListener('touchstart', (e) => {
        if (e.target.closest('button, input, label')) return;
        const t = e.touches[0];
        startX = t.clientX;
        startY = t.clientY;
        touchDragging = false;
        longPressTimer = setTimeout(() => {
          touchDragging = true;
          card.classList.add('dragging');
        }, 280);
      }, { passive: true });

      card.addEventListener('touchmove', (e) => {
        const t = e.touches[0];
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        if (!touchDragging && (Math.abs(dx) > 12 || Math.abs(dy) > 12)) {
          clearTimeout(longPressTimer);
        }
        if (touchDragging) {
          clearInsertIndicators();
          const el = document.elementFromPoint(t.clientX, t.clientY);
          const dropCol = el?.closest('[data-drop-col]');
          if (dropCol) dropCol.classList.add('drop-target');
        }
      }, { passive: true });

      card.addEventListener('touchend', (e) => {
        clearTimeout(longPressTimer);
        const t = e.changedTouches[0];
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        card.classList.remove('dragging');
        if (touchDragging) {
          touchDragging = false;
          const el = document.elementFromPoint(t.clientX, t.clientY);
          const dropCol = el?.closest('[data-drop-col]');
          clearInsertIndicators();
          if (dropCol && dropCol.dataset.dropCol !== sourceCol) {
            const rec = recordById.get(cardId);
            if (rec) callbacks.onMoveCard(rec, boardField, dropCol.dataset.dropCol);
          }
          return;
        }
        // Horizontal swipe moves to prev/next column
        if (Math.abs(dx) > 65 && Math.abs(dy) < 48) {
          const colIdx = colDefs.findIndex((c) => c.key === sourceCol);
          const targetCol = dx > 0 ? colDefs[colIdx + 1] : colDefs[colIdx - 1];
          if (targetCol) {
            const rec = recordById.get(cardId);
            if (rec) callbacks.onMoveCard(rec, boardField, targetCol.key);
          }
        }
      }, { passive: true });
    }
  });

  columnsEl.querySelectorAll('[data-drop-col]').forEach((zone) => {
    const targetCol = zone.dataset.dropCol;
    zone.addEventListener('dragenter', (e) => {
      if (readOnly) return;
      e.preventDefault();
      zone.classList.add('drop-target');
    });
    zone.addEventListener('dragover', (e) => {
      if (readOnly) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    });
    zone.addEventListener('dragleave', (e) => {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove('drop-target');
    });
    zone.addEventListener('drop', (e) => {
      if (readOnly) return;
      e.preventDefault();
      clearInsertIndicators();
      const cardId = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || dragState.recordId;
      if (!cardId) return;
      const rec = recordById.get(cardId);
      if (!rec) return;
      const list = (orderedByCol.get(targetCol) || []).map((r) => r.id).filter((id) => id !== cardId);
      list.push(cardId);
      callbacks.onReorderColumnCards?.(boardField, targetCol, list);
    });
  });

  return { boardField, selectFields, wipWarnings };
}
