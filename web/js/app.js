import { api, connectEvents, setUnauthorizedHandler } from './api.js';
import { escapeHtml, formatDateHu, formatDateTimeHu, formatNumberHu } from './format.js';
import {
  closeModal,
  openDeleteConfirmModal,
  openFieldsManagerModal,
  openNetworkInfoModal,
  openPartiesAuthModal,
  openRecordModal,
  openRenameAppModal,
} from './modals.js';
import { sortRecords } from './sort.js';
import { applyTheme, resetSortIfFieldMissing, setAppName, setPartyState, setSortConfig, state, toggleTheme } from './state.js';

const SUN_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
const MOON_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg>`;

const els = {
  loadingScreen: document.getElementById('loading-screen'),
  setupScreen: document.getElementById('setup-screen'),
  loginScreen: document.getElementById('login-screen'),
  workspace: document.getElementById('workspace'),

  setupBrandName: document.getElementById('setup-brand-name'),
  loginBrandName: document.getElementById('login-brand-name'),
  headerBrandName: document.getElementById('header-brand-name'),
  pageHeading: document.getElementById('page-heading'),

  setupForm: document.getElementById('setup-form'),
  setupAppName: document.getElementById('setup-app-name'),
  setupParty1Name: document.getElementById('setup-party1-name'),
  setupParty1Passcode: document.getElementById('setup-party1-passcode'),
  setupParty1Confirm: document.getElementById('setup-party1-confirm'),
  setupParty2Enabled: document.getElementById('setup-party2-enabled'),
  setupParty2Fields: document.getElementById('setup-party2-fields'),
  setupParty2Name: document.getElementById('setup-party2-name'),
  setupParty2Passcode: document.getElementById('setup-party2-passcode'),
  setupParty2Confirm: document.getElementById('setup-party2-confirm'),
  setupError: document.getElementById('setup-error'),
  setupSubmitBtn: document.getElementById('setup-submit-btn'),
  setupThemeToggle: document.getElementById('setup-theme-toggle'),

  loginForm: document.getElementById('login-form'),
  loginPasscode: document.getElementById('login-passcode'),
  loginError: document.getElementById('login-error'),
  loginBanner: document.getElementById('login-banner'),
  loginSubmitBtn: document.getElementById('login-submit-btn'),
  loginThemeToggle: document.getElementById('login-theme-toggle'),

  syncStatus: document.getElementById('sync-status'),
  syncLabel: document.getElementById('sync-label'),

  tabRecords: document.getElementById('tab-records'),
  tabTrash: document.getElementById('tab-trash'),
  trashCountBadge: document.getElementById('trash-count-badge'),

  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  themeToggleIcon: document.getElementById('theme-toggle-icon'),
  themeToggleLabel: document.getElementById('theme-toggle-label'),

  settingsMenuBtn: document.getElementById('settings-menu-btn'),
  settingsDropdown: document.getElementById('settings-dropdown'),
  settingsPartyCaption: document.getElementById('settings-party-caption'),
  menuRenameApp: document.getElementById('menu-rename-app'),
  menuManageAuth: document.getElementById('menu-manage-auth'),
  menuExportCsv: document.getElementById('menu-export-csv'),
  menuNetworkInfo: document.getElementById('menu-network-info'),
  menuLogout: document.getElementById('menu-logout'),

  recordsView: document.getElementById('records-view'),
  recordsMeta: document.getElementById('records-meta'),
  searchWrap: document.getElementById('search-wrap'),
  searchInput: document.getElementById('search-input'),
  searchClearBtn: document.getElementById('search-clear-btn'),
  addRecordBtn: document.getElementById('add-record-btn'),
  sortByBtn: document.getElementById('sort-by-btn'),
  sortByLabel: document.getElementById('sort-by-label'),
  sortPopover: document.getElementById('sort-popover'),
  sortFieldsList: document.getElementById('sort-fields-list'),
  sortDirAsc: document.getElementById('sort-dir-asc'),
  sortDirDesc: document.getElementById('sort-dir-desc'),
  sortClearBtn: document.getElementById('sort-clear-btn'),
  manageFieldsBtn: document.getElementById('manage-fields-btn'),

  recordsEmptyFields: document.getElementById('records-empty-fields'),
  recordsEmptyRows: document.getElementById('records-empty-rows'),
  recordsEmptySearch: document.getElementById('records-empty-search'),
  emptyCreateFieldBtn: document.getElementById('empty-create-field-btn'),
  emptyAddRecordBtn: document.getElementById('empty-add-record-btn'),
  clearSearchEmptyBtn: document.getElementById('clear-search-empty-btn'),
  recordsTableWrap: document.getElementById('records-table-wrap'),
  recordsThead: document.getElementById('records-thead'),
  recordsTbody: document.getElementById('records-tbody'),

  trashView: document.getElementById('trash-view'),
  backToRecordsBtn: document.getElementById('back-to-records-btn'),
  trashEmpty: document.getElementById('trash-empty'),
  trashTableWrap: document.getElementById('trash-table-wrap'),
  trashTbody: document.getElementById('trash-tbody'),

  toastContainer: document.getElementById('toast-container'),
};

let disconnectEvents = null;
let fieldsManagerHandle = null;

function normalizeForSearch(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

function recordMatchesSearch(record, fields, normalizedQuery) {
  if (!normalizedQuery) return true;
  for (const f of fields) {
    const val = record.values?.[f.id];
    if (val === null || val === undefined || val === '') continue;
    if (f.type === 'boolean') {
      if (normalizeForSearch(val ? 'Igen' : 'Nem').includes(normalizedQuery)) return true;
    } else if (f.type === 'number') {
      if (normalizeForSearch(val).includes(normalizedQuery) || normalizeForSearch(formatNumberHu(val)).includes(normalizedQuery)) return true;
    } else if (f.type === 'date') {
      if (normalizeForSearch(val).includes(normalizedQuery) || normalizeForSearch(formatDateHu(val)).includes(normalizedQuery)) return true;
    } else if (normalizeForSearch(val).includes(normalizedQuery)) {
      return true;
    }
  }
  if (record.createdBy && normalizeForSearch(record.createdBy).includes(normalizedQuery)) return true;
  if (record.updatedBy && normalizeForSearch(record.updatedBy).includes(normalizedQuery)) return true;
  return false;
}

function showToast(message, type = 'default') {
  const toast = document.createElement('div');
  toast.className = `toast${type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : ''}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.2s ease';
    setTimeout(() => toast.remove(), 220);
  }, 3200);
}

function updateAppNameUI() {
  const name = state.appName || 'Adatbázis';
  document.title = name;
  els.loginBrandName.textContent = name;
  els.headerBrandName.textContent = name;
  els.pageHeading.textContent = name;
  els.setupBrandName.textContent = state.appName || 'Új adatbázis';
}

function updatePartyUI() {
  const partyName = state.currentParty?.name || '';
  if (partyName) {
    els.settingsPartyCaption.textContent = `Bejelentkezve: ${partyName}`;
    els.settingsPartyCaption.classList.remove('hidden');
  } else {
    els.settingsPartyCaption.classList.add('hidden');
  }
}

function updateThemeUI() {
  const isDark = state.theme === 'dark';
  const icon = isDark ? SUN_SVG : MOON_SVG;
  const label = isDark ? 'Világos mód' : 'Sötét mód';
  els.themeToggleIcon.innerHTML = icon;
  els.themeToggleLabel.textContent = label;
  els.setupThemeToggle.innerHTML = icon;
  els.setupThemeToggle.title = label;
  els.loginThemeToggle.innerHTML = icon;
  els.loginThemeToggle.title = label;
}

function closePopovers() {
  els.settingsDropdown.classList.add('hidden');
  els.settingsMenuBtn.setAttribute('aria-expanded', 'false');
  els.sortPopover.classList.add('hidden');
  els.sortByBtn.setAttribute('aria-expanded', 'false');
}

function showScreen(screenName) {
  els.loadingScreen.classList.add('hidden');
  els.setupScreen.classList.add('hidden');
  els.loginScreen.classList.add('hidden');
  els.workspace.classList.add('hidden');
  closePopovers();

  if (screenName === 'setup') {
    els.setupScreen.classList.remove('hidden');
    if (state.appName && !els.setupAppName.value) {
      els.setupAppName.value = state.appName;
      els.setupBrandName.textContent = state.appName;
    }
    requestAnimationFrame(() => els.setupAppName.focus());
  } else if (screenName === 'login') {
    els.loginScreen.classList.remove('hidden');
    if (state.authBannerMessage) {
      els.loginBanner.textContent = state.authBannerMessage;
      els.loginBanner.classList.remove('hidden');
    } else {
      els.loginBanner.classList.add('hidden');
    }
    els.loginError.classList.add('hidden');
    els.loginPasscode.value = '';
    requestAnimationFrame(() => els.loginPasscode.focus());
  } else if (screenName === 'workspace') {
    els.workspace.classList.remove('hidden');
  } else {
    els.loadingScreen.classList.remove('hidden');
  }
}

function forceLogoutToLogin(message = '') {
  if (disconnectEvents) {
    disconnectEvents();
    disconnectEvents = null;
  }
  closeModal();
  state.authStatus.authenticated = false;
  state.fields = [];
  state.records = [];
  state.trashItems = [];
  state.trashCount = 0;
  state.searchQuery = '';
  els.searchInput.value = '';
  setPartyState(null, []);
  updatePartyUI();
  state.authBannerMessage = message;
  if (state.authStatus.initialized) {
    showScreen('login');
  } else {
    showScreen('setup');
  }
}

function setSyncStatus(status) {
  els.syncStatus.classList.remove('connected', 'offline');
  if (status === 'connected') {
    els.syncStatus.classList.add('connected');
    els.syncLabel.textContent = 'Élő szinkron';
  } else if (status === 'offline') {
    els.syncStatus.classList.add('offline');
    els.syncLabel.textContent = 'Újracsatlakozás…';
  } else {
    els.syncLabel.textContent = 'Csatlakozás…';
  }
}

function getSortLabel() {
  const { key, dir } = state.sortConfig;
  const arrow = dir === 'asc' ? '↑' : '↓';
  if (key === '__createdAt' && dir === 'desc') {
    return 'Rendezés...';
  }
  if (key === '__createdAt') {
    return `Rendezés: Létrehozás ${arrow}`;
  }
  if (key === '__updatedAt') {
    return `Rendezés: Módosítás ${arrow}`;
  }
  const f = state.fields.find((item) => item.id === key);
  if (!f) {
    return 'Rendezés...';
  }
  return `Rendezés: ${f.name} ${arrow}`;
}

function renderSortPopover() {
  els.sortByLabel.textContent = getSortLabel();

  const fieldButtons = state.fields.map((f) => {
    const active = state.sortConfig.key === f.id;
    return `
      <button type="button" class="sort-option-btn${active ? ' active' : ''}" data-sort-key="${escapeHtml(f.id)}">
        <span>${escapeHtml(f.name)}</span>
        ${active ? '<span aria-hidden="true">✓</span>' : ''}
      </button>
    `;
  });

  const metaButtons = [
    { key: '__createdAt', label: 'Létrehozás ideje' },
    { key: '__updatedAt', label: 'Utolsó módosítás' },
  ].map((item) => {
    const active = state.sortConfig.key === item.key;
    return `
      <button type="button" class="sort-option-btn${active ? ' active' : ''}" data-sort-key="${escapeHtml(item.key)}">
        <span>${escapeHtml(item.label)}</span>
        ${active ? '<span aria-hidden="true">✓</span>' : ''}
      </button>
    `;
  });

  els.sortFieldsList.innerHTML = [
    ...fieldButtons,
    fieldButtons.length > 0 ? '<div class="sort-option-divider"></div>' : '',
    ...metaButtons,
  ].join('');

  els.sortFieldsList.querySelectorAll('[data-sort-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextKey = btn.dataset.sortKey;
      const defaultDir = nextKey === '__createdAt' || nextKey === '__updatedAt' ? 'desc' : 'asc';
      const nextDir = state.sortConfig.key === nextKey ? state.sortConfig.dir : defaultDir;
      setSortConfig(nextKey, nextDir);
      renderWorkspace();
    });
  });

  els.sortDirAsc.classList.toggle('active', state.sortConfig.dir === 'asc');
  els.sortDirDesc.classList.toggle('active', state.sortConfig.dir === 'desc');
}

function renderCell(field, value) {
  if (field.type === 'boolean') {
    const yes = Boolean(value);
    return `<td><span class="bool-chip${yes ? ' yes' : ''}">${yes ? 'Igen' : 'Nem'}</span></td>`;
  }
  if (value === null || value === undefined || value === '') {
    return `<td class="cell-empty">—</td>`;
  }
  if (field.type === 'number') {
    return `<td class="cell-number">${escapeHtml(formatNumberHu(value))}</td>`;
  }
  if (field.type === 'date') {
    return `<td class="cell-date">${escapeHtml(formatDateHu(value))}</td>`;
  }
  if (field.type === 'select') {
    return `<td><span class="status-chip">${escapeHtml(value)}</span></td>`;
  }
  if (field.type === 'textarea') {
    return `<td class="cell-multiline">${escapeHtml(value)}</td>`;
  }
  return `<td>${escapeHtml(value)}</td>`;
}

function renderRecordsView() {
  const fieldCount = state.fields.length;
  const totalCount = state.records.length;
  const normalizedQuery = normalizeForSearch(state.searchQuery.trim());
  const filtered = normalizedQuery
    ? state.records.filter((r) => recordMatchesSearch(r, state.fields, normalizedQuery))
    : state.records;

  els.searchWrap.classList.toggle('hidden', fieldCount === 0);
  els.searchClearBtn.classList.toggle('hidden', !state.searchQuery);

  if (normalizedQuery) {
    els.recordsMeta.textContent = `${filtered.length} / ${totalCount} találat · ${fieldCount} mező`;
  } else {
    els.recordsMeta.textContent = `${totalCount} sor · ${fieldCount} mező`;
  }

  els.addRecordBtn.disabled = fieldCount === 0;
  els.addRecordBtn.title = fieldCount === 0 ? 'Előbb hozzon létre legalább egy mezőt' : '';

  els.recordsEmptyFields.classList.add('hidden');
  els.recordsEmptyRows.classList.add('hidden');
  els.recordsEmptySearch.classList.add('hidden');
  els.recordsTableWrap.classList.add('hidden');

  if (fieldCount === 0) {
    els.recordsEmptyFields.classList.remove('hidden');
    return;
  }

  if (totalCount === 0) {
    els.recordsEmptyRows.classList.remove('hidden');
    return;
  }

  if (filtered.length === 0) {
    els.recordsEmptySearch.classList.remove('hidden');
    return;
  }

  els.recordsTableWrap.classList.remove('hidden');

  const headerCells = state.fields
    .map((f) => {
      const isSorted = state.sortConfig.key === f.id;
      const indicator = isSorted ? (state.sortConfig.dir === 'asc' ? '↑' : '↓') : '';
      return `
        <th>
          <button type="button" class="th-sort-btn${isSorted ? ' active' : ''}" data-header-sort="${escapeHtml(f.id)}">
            <span>${escapeHtml(f.name)}</span>
            ${indicator ? `<span class="sort-indicator" aria-hidden="true">${indicator}</span>` : ''}
          </button>
        </th>
      `;
    })
    .join('');

  els.recordsThead.innerHTML = `<tr>${headerCells}<th class="actions-col">Műveletek</th></tr>`;

  els.recordsThead.querySelectorAll('[data-header-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fieldId = btn.dataset.headerSort;
      if (state.sortConfig.key === fieldId) {
        setSortConfig(fieldId, state.sortConfig.dir === 'asc' ? 'desc' : 'asc');
      } else {
        setSortConfig(fieldId, 'asc');
      }
      renderWorkspace();
    });
  });

  const sorted = sortRecords(filtered, state.fields, state.sortConfig);
  const recordById = new Map(sorted.map((r) => [r.id, r]));

  els.recordsTbody.innerHTML = sorted
    .map((rec) => {
      const tds = state.fields.map((f) => renderCell(f, rec.values?.[f.id])).join('');
      return `
        <tr data-record-id="${escapeHtml(rec.id)}">
          ${tds}
          <td class="actions-col">
            <div class="row-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-row-edit="${escapeHtml(rec.id)}">Szerkesztés</button>
              <button type="button" class="btn btn-danger-ghost btn-sm" data-row-delete="${escapeHtml(rec.id)}">Eltávolítás</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  els.recordsTbody.querySelectorAll('[data-row-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = recordById.get(btn.dataset.rowEdit);
      if (rec) openEditRecord(rec);
    });
  });

  els.recordsTbody.querySelectorAll('[data-row-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = recordById.get(btn.dataset.rowDelete);
      if (rec) openDeleteRecord(rec);
    });
  });

  els.recordsTbody.querySelectorAll('tr[data-record-id]').forEach((tr) => {
    tr.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      const rec = recordById.get(tr.dataset.recordId);
      if (rec) openEditRecord(rec);
    });
  });
}

function renderTrashView() {
  els.trashEmpty.classList.add('hidden');
  els.trashTableWrap.classList.add('hidden');

  if (state.trashItems.length === 0) {
    els.trashEmpty.classList.remove('hidden');
    return;
  }

  els.trashTableWrap.classList.remove('hidden');

  els.trashTbody.innerHTML = state.trashItems
    .map((item) => {
      const snapshot = item.fieldSnapshot || {};
      const entries = Object.entries(item.values || {});
      const kvHtml = entries
        .map(([fid, val]) => {
          const meta = snapshot[fid] || { name: fid, type: 'text' };
          if (meta.type === 'boolean') {
            return `<span class="trash-kv"><strong>${escapeHtml(meta.name)}:</strong> ${val ? 'Igen' : 'Nem'}</span>`;
          }
          if (val === null || val === undefined || val === '') {
            return '';
          }
          let display = String(val);
          if (meta.type === 'number') display = formatNumberHu(val);
          if (meta.type === 'date') display = formatDateHu(val);
          return `<span class="trash-kv"><strong>${escapeHtml(meta.name)}:</strong> ${escapeHtml(display)}</span>`;
        })
        .filter(Boolean)
        .join('');

      const deletedByHtml = item.deletedBy
        ? `<span class="trash-actor-meta">Eltávolította: ${escapeHtml(item.deletedBy)}</span>`
        : '';

      return `
        <tr>
          <td class="cell-date">
            ${escapeHtml(formatDateTimeHu(item.deletedAt))}
            ${deletedByHtml}
          </td>
          <td><div class="trash-details">${kvHtml || '<span class="cell-empty">Üres sor</span>'}</div></td>
          <td class="actions-col">
            <button type="button" class="btn btn-secondary btn-sm" data-restore-id="${escapeHtml(item.id)}">Visszaállítás</button>
          </td>
        </tr>
      `;
    })
    .join('');

  els.trashTbody.querySelectorAll('[data-restore-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.restoreId;
      btn.disabled = true;
      try {
        await api.restoreTrash(id);
        await loadAllData();
        showToast('A sor visszaállítva az adatbázisba.', 'success');
      } catch (err) {
        showToast(err.message || 'Nem sikerült visszaállítani a sort.', 'error');
        btn.disabled = false;
      }
    });
  });
}

function renderWorkspace() {
  els.trashCountBadge.textContent = String(state.trashCount);

  const isRecords = state.view === 'records';
  els.tabRecords.classList.toggle('active', isRecords);
  els.tabRecords.setAttribute('aria-pressed', String(isRecords));
  els.tabTrash.classList.toggle('active', !isRecords);
  els.tabTrash.setAttribute('aria-pressed', String(!isRecords));

  els.recordsView.classList.toggle('hidden', !isRecords);
  els.trashView.classList.toggle('hidden', isRecords);

  updatePartyUI();
  renderSortPopover();
  if (isRecords) {
    renderRecordsView();
  } else {
    renderTrashView();
  }

  fieldsManagerHandle?.refresh();
}

async function loadActiveData() {
  const data = await api.getData();
  if (typeof data.appName === 'string') {
    setAppName(data.appName);
    updateAppNameUI();
  }
  setPartyState(data.currentParty, data.parties);
  state.fields = data.fields || [];
  state.records = data.records || [];
  state.trashCount = Number(data.trashCount || 0);
  resetSortIfFieldMissing();
  renderWorkspace();
}

async function loadTrashData() {
  const data = await api.getTrash();
  state.trashItems = data.items || [];
  state.trashCount = Number(data.count ?? state.trashItems.length);
  renderWorkspace();
}

async function loadAllData() {
  await loadActiveData();
  if (state.view === 'trash') {
    await loadTrashData();
  }
}

function openAddRecord() {
  if (state.fields.length === 0) {
    openFieldsManager();
    return;
  }
  openRecordModal({
    fields: state.fields,
    onSubmit: async (values) => {
      await api.createRecord(values);
      await loadActiveData();
      showToast('Új sor sikeresen hozzáadva.', 'success');
    },
  });
}

function openEditRecord(record) {
  openRecordModal({
    fields: state.fields,
    record,
    onSubmit: async (values, expectedUpdatedAt) => {
      await api.updateRecord(record.id, values, expectedUpdatedAt);
      await loadActiveData();
      showToast('A sor sikeresen módosítva.', 'success');
    },
    onReloadRecord: async (latest) => {
      await loadActiveData();
      const fresh = state.records.find((r) => r.id === latest.id) || latest;
      openEditRecord(fresh);
    },
  });
}

function openDeleteRecord(record) {
  openDeleteConfirmModal({
    record,
    fields: state.fields,
    onConfirm: async () => {
      await api.deleteRecord(record.id);
      await loadAllData();
      showToast('A sor a lomtárba (biztonsági mentésbe) került.', 'success');
    },
  });
}

function openFieldsManager() {
  fieldsManagerHandle = openFieldsManagerModal({
    getFields: () => state.fields,
    onCreateField: async (payload) => {
      await api.createField(payload);
      await loadActiveData();
      showToast('Új mező létrehozva.', 'success');
    },
    onUpdateField: async (id, payload) => {
      await api.updateField(id, payload);
      await loadActiveData();
      showToast('Mező módosítva.', 'success');
    },
    onReorderFields: async (orderedIds) => {
      await api.reorderFields(orderedIds);
      await loadActiveData();
    },
    onDeleteField: async (id) => {
      await api.deleteField(id);
      await loadActiveData();
      showToast('Mező eltávolítva.', 'success');
    },
  });
}

async function enterWorkspace() {
  state.authStatus.initialized = true;
  state.authStatus.authenticated = true;
  state.authBannerMessage = '';
  state.view = 'records';
  showScreen('workspace');

  try {
    await loadActiveData();
  } catch (err) {
    if (err.status !== 401) {
      showToast(err.message || 'Nem sikerült betölteni az adatokat.', 'error');
    }
    return;
  }

  if (disconnectEvents) {
    disconnectEvents();
  }
  disconnectEvents = connectEvents({
    onStatus: setSyncStatus,
    onDataChanged: async () => {
      if (!state.authStatus.authenticated) return;
      try {
        await loadAllData();
      } catch {
        // 401 handled globally
      }
    },
    onFieldsChanged: async () => {
      if (!state.authStatus.authenticated) return;
      try {
        await loadActiveData();
      } catch {
        // 401 handled globally
      }
    },
    onSettingsChanged: (payload) => {
      if (!state.authStatus.authenticated) return;
      if (typeof payload?.appName === 'string') {
        setAppName(payload.appName);
        updateAppNameUI();
      }
      if (Array.isArray(payload?.parties)) {
        setPartyState(undefined, payload.parties);
        updatePartyUI();
      }
    },
    onAuthInvalidated: (msg) => {
      forceLogoutToLogin(msg);
    },
  });
}

function bindPasswordToggles() {
  document.querySelectorAll('.toggle-visibility-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.target);
      if (!target) return;
      const showing = target.type === 'text';
      target.type = showing ? 'password' : 'text';
      btn.textContent = showing ? 'Mutat' : 'Elrejt';
    });
  });
}

function clearSearch() {
  state.searchQuery = '';
  els.searchInput.value = '';
  renderRecordsView();
  els.searchInput.focus();
}

function bindEvents() {
  setUnauthorizedHandler((msg) => forceLogoutToLogin(msg));
  bindPasswordToggles();

  const onThemeToggle = () => {
    toggleTheme();
    updateThemeUI();
  };
  els.themeToggleBtn.addEventListener('click', onThemeToggle);
  els.setupThemeToggle.addEventListener('click', onThemeToggle);
  els.loginThemeToggle.addEventListener('click', onThemeToggle);

  els.setupAppName.addEventListener('input', () => {
    const draft = els.setupAppName.value.trim();
    els.setupBrandName.textContent = draft || 'Új adatbázis';
  });

  els.setupParty2Enabled.addEventListener('change', () => {
    els.setupParty2Fields.classList.toggle('hidden', !els.setupParty2Enabled.checked);
  });

  // Setup form
  els.setupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.setupError.classList.add('hidden');
    const appName = els.setupAppName.value.trim();
    const party1Name = els.setupParty1Name.value.trim() || '1. fél';
    const party1Passcode = els.setupParty1Passcode.value;
    const party1Confirm = els.setupParty1Confirm.value;
    const party2Enabled = els.setupParty2Enabled.checked;
    const party2Name = els.setupParty2Name.value.trim() || '2. fél';
    const party2Passcode = els.setupParty2Passcode.value;
    const party2Confirm = els.setupParty2Confirm.value;

    if (!appName) {
      els.setupError.textContent = 'Adjon meg egy nevet az adatbázisnak.';
      els.setupError.classList.remove('hidden');
      els.setupAppName.focus();
      return;
    }
    if (Array.from(appName).length > 80) {
      els.setupError.textContent = 'A név legfeljebb 80 karakter lehet.';
      els.setupError.classList.remove('hidden');
      els.setupAppName.focus();
      return;
    }
    if (Array.from(party1Passcode).length < 4) {
      els.setupError.textContent = 'Az 1. fél jelszavának legalább 4 karakter hosszúnak kell lennie.';
      els.setupError.classList.remove('hidden');
      els.setupParty1Passcode.focus();
      return;
    }
    if (party1Passcode !== party1Confirm) {
      els.setupError.textContent = 'Az 1. fél két jelszava nem egyezik meg.';
      els.setupError.classList.remove('hidden');
      els.setupParty1Confirm.focus();
      return;
    }
    if (party2Enabled) {
      if (party1Name.toLowerCase() === party2Name.toLowerCase()) {
        els.setupError.textContent = 'A két fél neve nem lehet azonos.';
        els.setupError.classList.remove('hidden');
        els.setupParty2Name.focus();
        return;
      }
      if (Array.from(party2Passcode).length < 4) {
        els.setupError.textContent = 'A 2. fél jelszavának legalább 4 karakter hosszúnak kell lennie.';
        els.setupError.classList.remove('hidden');
        els.setupParty2Passcode.focus();
        return;
      }
      if (party2Passcode !== party2Confirm) {
        els.setupError.textContent = 'A 2. fél két jelszava nem egyezik meg.';
        els.setupError.classList.remove('hidden');
        els.setupParty2Confirm.focus();
        return;
      }
      if (party2Passcode === party1Passcode) {
        els.setupError.textContent = 'A két fél jelszava nem lehet azonos, hogy a rendszer meg tudja különböztetni őket.';
        els.setupError.classList.remove('hidden');
        els.setupParty2Passcode.focus();
        return;
      }
    }

    els.setupSubmitBtn.disabled = true;
    try {
      const res = await api.setupPasscode({
        appName,
        party1Name,
        party1Passcode,
        party2Enabled,
        party2Name: party2Enabled ? party2Name : '',
        party2Passcode: party2Enabled ? party2Passcode : '',
      });
      setAppName(res?.appName || appName);
      setPartyState(res?.currentParty, res?.parties);
      updateAppNameUI();
      updatePartyUI();
      els.setupParty1Passcode.value = '';
      els.setupParty1Confirm.value = '';
      els.setupParty2Passcode.value = '';
      els.setupParty2Confirm.value = '';
      await enterWorkspace();
    } catch (err) {
      els.setupError.textContent = err.message || 'Nem sikerült elmenteni a beállításokat.';
      els.setupError.classList.remove('hidden');
    } finally {
      els.setupSubmitBtn.disabled = false;
    }
  });

  // Login form
  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.loginError.classList.add('hidden');
    const passcode = els.loginPasscode.value;
    if (!passcode) {
      els.loginError.textContent = 'Adja meg a jelszót.';
      els.loginError.classList.remove('hidden');
      els.loginPasscode.focus();
      return;
    }

    els.loginSubmitBtn.disabled = true;
    try {
      const res = await api.login(passcode);
      if (typeof res?.appName === 'string') {
        setAppName(res.appName);
        updateAppNameUI();
      }
      setPartyState(res?.currentParty, res?.parties);
      els.loginPasscode.value = '';
      await enterWorkspace();
    } catch (err) {
      els.loginError.textContent = err.message || 'Hibás jelszó.';
      els.loginError.classList.remove('hidden');
      els.loginPasscode.select();
    } finally {
      els.loginSubmitBtn.disabled = false;
    }
  });

  // Search box
  els.searchInput.addEventListener('input', () => {
    state.searchQuery = els.searchInput.value;
    renderRecordsView();
  });
  els.searchClearBtn.addEventListener('click', clearSearch);
  els.clearSearchEmptyBtn.addEventListener('click', clearSearch);

  // View tabs
  els.tabRecords.addEventListener('click', () => {
    state.view = 'records';
    closePopovers();
    renderWorkspace();
  });

  els.tabTrash.addEventListener('click', async () => {
    state.view = 'trash';
    closePopovers();
    renderWorkspace();
    try {
      await loadTrashData();
    } catch (err) {
      if (err.status !== 401) {
        showToast(err.message || 'Nem sikerült betölteni a lomtárat.', 'error');
      }
    }
  });

  els.backToRecordsBtn.addEventListener('click', () => {
    state.view = 'records';
    renderWorkspace();
  });

  // Toolbar buttons
  els.addRecordBtn.addEventListener('click', () => {
    closePopovers();
    openAddRecord();
  });
  els.emptyAddRecordBtn.addEventListener('click', openAddRecord);
  els.manageFieldsBtn.addEventListener('click', () => {
    closePopovers();
    openFieldsManager();
  });
  els.emptyCreateFieldBtn.addEventListener('click', openFieldsManager);

  // Sort popover
  els.sortByBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = els.sortPopover.classList.contains('hidden');
    closePopovers();
    if (opening) {
      renderSortPopover();
      els.sortPopover.classList.remove('hidden');
      els.sortByBtn.setAttribute('aria-expanded', 'true');
    }
  });

  els.sortDirAsc.addEventListener('click', () => {
    setSortConfig(state.sortConfig.key, 'asc');
    renderWorkspace();
  });
  els.sortDirDesc.addEventListener('click', () => {
    setSortConfig(state.sortConfig.key, 'desc');
    renderWorkspace();
  });
  els.sortClearBtn.addEventListener('click', () => {
    setSortConfig('__createdAt', 'desc');
    closePopovers();
    renderWorkspace();
  });

  // Settings dropdown
  els.settingsMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = els.settingsDropdown.classList.contains('hidden');
    closePopovers();
    if (opening) {
      els.settingsDropdown.classList.remove('hidden');
      els.settingsMenuBtn.setAttribute('aria-expanded', 'true');
    }
  });

  els.menuRenameApp.addEventListener('click', () => {
    closePopovers();
    openRenameAppModal({
      currentName: state.appName,
      onSubmit: async (newName) => {
        const res = await api.updateAppName(newName);
        setAppName(res?.appName || newName);
        updateAppNameUI();
        showToast('Az adatbázis neve módosítva.', 'success');
      },
    });
  });

  els.menuManageAuth.addEventListener('click', () => {
    closePopovers();
    openPartiesAuthModal({
      currentParty: state.currentParty,
      parties: state.parties,
      onSubmit: async (payload) => {
        const res = await api.updateParties(payload);
        if (res?.reauthentication) {
          forceLogoutToLogin('A jelszavak módosultak. Kérjük, jelentkezzen be újra.');
          showToast('A jelszavak módosultak. Minden eszközön újra be kell jelentkezni.', 'success');
        } else {
          setPartyState(undefined, res?.parties);
          updatePartyUI();
          showToast('A felek nevei frissültek.', 'success');
        }
      },
    });
  });

  els.menuExportCsv.addEventListener('click', async () => {
    closePopovers();
    try {
      await api.downloadExportCsv();
      showToast('Az Excel/CSV fájl letöltése elindult.', 'success');
    } catch (err) {
      if (err.status !== 401) {
        showToast(err.message || 'Nem sikerült exportálni az adatokat.', 'error');
      }
    }
  });

  els.menuNetworkInfo.addEventListener('click', async () => {
    closePopovers();
    try {
      const info = await api.getServerInfo();
      openNetworkInfoModal({
        info,
        onCopied: (msg) => showToast(msg, 'success'),
      });
    } catch (err) {
      if (err.status !== 401) {
        showToast(err.message || 'Nem sikerült lekérni a hálózati adatokat.', 'error');
      }
    }
  });

  els.menuLogout.addEventListener('click', async () => {
    closePopovers();
    try {
      await api.logout();
    } catch {
      // ignore
    }
    forceLogoutToLogin('');
  });

  // Close popovers on outside click / Escape
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-anchor')) {
      closePopovers();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePopovers();
    }
  });
}

async function init() {
  applyTheme(state.theme);
  updateThemeUI();
  updateAppNameUI();
  bindEvents();

  try {
    const status = await api.authStatus();
    state.authStatus = status;
    setAppName(status.appName || '');
    setPartyState(status.currentParty, status.parties);
    updateAppNameUI();
    updatePartyUI();
    if (!status.initialized) {
      showScreen('setup');
    } else if (!status.authenticated) {
      showScreen('login');
    } else {
      await enterWorkspace();
    }
  } catch (err) {
    showScreen('login');
    els.loginError.textContent = err.message || 'Nem sikerült csatlakozni a szerverhez.';
    els.loginError.classList.remove('hidden');
  }
}

init();
