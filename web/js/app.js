import { api, connectEvents, setUnauthorizedHandler } from './api.js';
import { escapeHtml, formatDateHu, formatDateTimeHu, formatNumberHu } from './format.js';
import {
  closeModal,
  openChangePasscodeModal,
  openDeleteConfirmModal,
  openFieldsManagerModal,
  openNetworkInfoModal,
  openRecordModal,
  openRenameAppModal,
} from './modals.js';
import { sortRecords } from './sort.js';
import { applyTheme, resetSortIfFieldMissing, setAppName, setSortConfig, state, toggleTheme } from './state.js';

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
  setupPasscode: document.getElementById('setup-passcode'),
  setupPasscodeConfirm: document.getElementById('setup-passcode-confirm'),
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
  menuRenameApp: document.getElementById('menu-rename-app'),
  menuChangePasscode: document.getElementById('menu-change-passcode'),
  menuNetworkInfo: document.getElementById('menu-network-info'),
  menuLogout: document.getElementById('menu-logout'),

  recordsView: document.getElementById('records-view'),
  recordsMeta: document.getElementById('records-meta'),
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
  emptyCreateFieldBtn: document.getElementById('empty-create-field-btn'),
  emptyAddRecordBtn: document.getElementById('empty-add-record-btn'),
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
  const recordCount = state.records.length;
  els.recordsMeta.textContent = `${recordCount} sor · ${fieldCount} mező`;

  els.addRecordBtn.disabled = fieldCount === 0;
  els.addRecordBtn.title = fieldCount === 0 ? 'Előbb hozzon létre legalább egy mezőt' : '';

  els.recordsEmptyFields.classList.add('hidden');
  els.recordsEmptyRows.classList.add('hidden');
  els.recordsTableWrap.classList.add('hidden');

  if (fieldCount === 0) {
    els.recordsEmptyFields.classList.remove('hidden');
    return;
  }

  if (recordCount === 0) {
    els.recordsEmptyRows.classList.remove('hidden');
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

  const sorted = sortRecords(state.records, state.fields, state.sortConfig);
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

      return `
        <tr>
          <td class="cell-date">${escapeHtml(formatDateTimeHu(item.deletedAt))}</td>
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
    onSubmit: async (values) => {
      await api.updateRecord(record.id, values);
      await loadActiveData();
      showToast('A sor sikeresen módosítva.', 'success');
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

  // Setup form
  els.setupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.setupError.classList.add('hidden');
    const appName = els.setupAppName.value.trim();
    const passcode = els.setupPasscode.value;
    const confirm = els.setupPasscodeConfirm.value;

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
    if (Array.from(passcode).length < 4) {
      els.setupError.textContent = 'A jelszónak legalább 4 karakter hosszúnak kell lennie.';
      els.setupError.classList.remove('hidden');
      els.setupPasscode.focus();
      return;
    }
    if (passcode !== confirm) {
      els.setupError.textContent = 'A két jelszó nem egyezik meg.';
      els.setupError.classList.remove('hidden');
      els.setupPasscodeConfirm.focus();
      return;
    }

    els.setupSubmitBtn.disabled = true;
    try {
      const res = await api.setupPasscode(appName, passcode);
      setAppName(res?.appName || appName);
      updateAppNameUI();
      els.setupAppName.value = '';
      els.setupPasscode.value = '';
      els.setupPasscodeConfirm.value = '';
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

  els.menuChangePasscode.addEventListener('click', () => {
    closePopovers();
    openChangePasscodeModal({
      onSubmit: async (currentPasscode, newPasscode) => {
        await api.changePasscode(currentPasscode, newPasscode);
        forceLogoutToLogin('A jelszó módosult. Kérjük, jelentkezzen be az új jelszóval.');
        showToast('A jelszó módosult. Minden eszközön újra be kell jelentkezni.', 'success');
      },
    });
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
    updateAppNameUI();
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
