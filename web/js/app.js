import { api, connectEvents, setUnauthorizedHandler } from './api.js';
import { closeBoardColumnMenus, optionToneClass, renderBoardView } from './board.js';
import { escapeHtml, formatDateHu, formatDateTimeHu, formatNumberHu } from './format.js';
import {
  closeModal,
  openColumnNameModal,
  openDeleteColumnModal,
  openDeleteConfirmModal,
  openFieldsManagerModal,
  openNetworkInfoModal,
  openPartiesAuthModal,
  openRecordModal,
  openRenameAppModal,
} from './modals.js';
import { sortRecords } from './sort.js';
import {
  applyTheme,
  clearSnapshot,
  isColumnCollapsed,
  loadSnapshot,
  resetSortIfFieldMissing,
  saveSnapshot,
  setAppName,
  setBoardFieldId,
  setPartyState,
  setSortConfig,
  setSyncState,
  setView,
  state,
  toggleCollapsedColumn,
  toggleTheme,
} from './state.js';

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
  activeViewBadge: document.getElementById('active-view-badge'),
  activeViewLabel: document.getElementById('active-view-label'),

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
  tabBoard: document.getElementById('tab-board'),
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
  menuBackupJson: document.getElementById('menu-backup-json'),
  menuNetworkInfo: document.getElementById('menu-network-info'),
  menuLogout: document.getElementById('menu-logout'),

  recordsView: document.getElementById('records-view'),
  recordsMeta: document.getElementById('records-meta'),
  recordsCard: document.getElementById('records-card'),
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

  boardContainer: document.getElementById('board-container'),
  boardNoSelect: document.getElementById('board-no-select'),
  boardQuickSetupBtn: document.getElementById('board-quick-setup-btn'),
  boardOpenFieldsBtn: document.getElementById('board-open-fields-btn'),
  boardSubbar: document.getElementById('board-subbar'),
  boardFieldSelectorWrap: document.getElementById('board-field-selector-wrap'),
  boardFieldSelect: document.getElementById('board-field-select'),
  boardAddColumnBtn: document.getElementById('board-add-column-btn'),
  boardColumns: document.getElementById('board-columns'),

  trashView: document.getElementById('trash-view'),
  backToRecordsBtn: document.getElementById('back-to-records-btn'),
  trashEmpty: document.getElementById('trash-empty'),
  trashTableWrap: document.getElementById('trash-table-wrap'),
  trashTbody: document.getElementById('trash-tbody'),

  recordsOfflineBanner: document.getElementById('records-offline-banner'),
  recordsOfflineTitle: document.getElementById('records-offline-title'),
  recordsOfflineDesc: document.getElementById('records-offline-desc'),
  recordsRetrySyncBtn: document.getElementById('records-retry-sync-btn'),
  trashOfflineBanner: document.getElementById('trash-offline-banner'),
  trashOfflineTitle: document.getElementById('trash-offline-title'),
  trashOfflineDesc: document.getElementById('trash-offline-desc'),
  trashRetrySyncBtn: document.getElementById('trash-retry-sync-btn'),

  modalRoot: document.getElementById('modal-root'),
  toastContainer: document.getElementById('toast-container'),
};

let disconnectEvents = null;
let fieldsManagerHandle = null;
let currentBoardField = null;
let resyncSeq = 0;
let reconnectTimer = null;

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

function showToast(message, type = 'default', action = null) {
  const toast = document.createElement('div');
  toast.className = `toast${type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : ''}${action ? ' toast-with-action' : ''}`;

  const msgSpan = document.createElement('span');
  msgSpan.textContent = message;
  toast.appendChild(msgSpan);

  let removed = false;
  const dismiss = () => {
    if (removed) return;
    removed = true;
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.2s ease';
    setTimeout(() => toast.remove(), 220);
  };

  if (action?.label && typeof action.onClick === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action-btn';
    btn.textContent = action.label;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await action.onClick();
      } finally {
        dismiss();
      }
    });
    toast.appendChild(btn);
  }

  els.toastContainer.appendChild(toast);
  setTimeout(dismiss, action ? 6500 : 3200);
}

function updateActiveViewIndicator(boardField = currentBoardField) {
  if (!els.activeViewBadge || !els.activeViewLabel) return;
  const dbName = state.appName || 'Adatbázis';
  if (state.view === 'board') {
    if (boardField) {
      els.activeViewLabel.textContent = `Aktív kategória: ${boardField.name}`;
      els.activeViewBadge.title = `Aktív adatbázis és kategória: ${dbName} — ${boardField.name} (Folyamat nézet)`;
    } else {
      els.activeViewLabel.textContent = 'Aktív nézet: Folyamat';
      els.activeViewBadge.title = `Aktív adatbázis és nézet: ${dbName} — Folyamat`;
    }
  } else {
    els.activeViewLabel.textContent = 'Aktív nézet: Táblázat';
    els.activeViewBadge.title = `Aktív adatbázis és nézet: ${dbName} — Táblázat`;
  }
}

function updateRecordsMetaText(boardField, filteredCount, totalCount, fieldCount, hasQuery) {
  const dbName = state.appName || 'Adatbázis';
  const countPart = hasQuery
    ? `${filteredCount} / ${totalCount} találat · ${fieldCount} mező`
    : `${totalCount} sor · ${fieldCount} mező`;
  if (state.view === 'board') {
    els.recordsMeta.textContent = boardField
      ? `Folyamat · ${boardField.name} · ${countPart}`
      : `Folyamat · ${countPart}`;
  } else {
    els.recordsMeta.textContent = `${dbName} · ${countPart}`;
  }
}

function updateAppNameUI() {
  const name = state.appName || 'Adatbázis';
  document.title = name;
  els.loginBrandName.textContent = name;
  els.headerBrandName.textContent = name;
  els.pageHeading.textContent = name;
  els.setupBrandName.textContent = state.appName || 'Új adatbázis';
  updateActiveViewIndicator(state.view === 'board' ? currentBoardField : null);
  if (state.authStatus.authenticated && state.view !== 'trash') {
    const { filtered, normalizedQuery } = getFilteredRecords();
    updateRecordsMetaText(
      state.view === 'board' ? currentBoardField : null,
      filtered.length,
      state.records.length,
      state.fields.length,
      Boolean(normalizedQuery),
    );
  }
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
  closeBoardColumnMenus(els.boardColumns);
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

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function applySnapshotToState(snapshot) {
  if (!snapshot) return false;
  if (typeof snapshot.appName === 'string' && snapshot.appName) {
    setAppName(snapshot.appName);
  }
  if (Array.isArray(snapshot.parties)) {
    setPartyState(state.currentParty, snapshot.parties);
  }
  state.fields = Array.isArray(snapshot.fields) ? snapshot.fields : [];
  state.records = Array.isArray(snapshot.records) ? snapshot.records : [];
  state.trashItems = Array.isArray(snapshot.trashItems) ? snapshot.trashItems : [];
  state.trashCount = Number(snapshot.trashCount ?? state.trashItems.length);
  state.trashLoaded = true;
  state.snapshotSavedAt = snapshot.savedAt || null;
  resetSortIfFieldMissing();
  updateAppNameUI();
  updatePartyUI();
  return true;
}

function applyReadOnlyControls() {
  const ro = state.isReadOnly;

  els.addRecordBtn.disabled = ro || state.fields.length === 0;
  els.addRecordBtn.title = ro
    ? 'Offline / újraszinkronizálás alatt a módosítás le van tiltva'
    : state.fields.length === 0
      ? 'Előbb hozzon létre legalább egy mezőt'
      : 'Új sor (N)';

  els.emptyAddRecordBtn.disabled = ro;
  els.manageFieldsBtn.disabled = ro;
  els.emptyCreateFieldBtn.disabled = ro;
  els.boardQuickSetupBtn.disabled = ro;
  els.boardOpenFieldsBtn.disabled = ro;
  els.boardAddColumnBtn.disabled = ro;

  els.settingsMenuBtn.disabled = ro;
  els.menuRenameApp.disabled = ro;
  els.menuManageAuth.disabled = ro;
  els.menuExportCsv.disabled = ro;
  els.menuBackupJson.disabled = ro;
  els.menuNetworkInfo.disabled = ro;
  els.menuLogout.disabled = ro;

  els.recordsTbody.querySelectorAll('[data-row-edit], [data-row-delete]').forEach((btn) => {
    btn.disabled = ro;
  });
  els.trashTbody.querySelectorAll('[data-restore-id]').forEach((btn) => {
    btn.disabled = ro;
  });
  els.modalRoot
    .querySelectorAll(
      'button[type="submit"], #record-save-btn, #record-duplicate-btn, #delete-confirm-btn, #col-delete-confirm-btn',
    )
    .forEach((btn) => {
      btn.disabled = ro;
    });
}

function updateSyncStatusUI() {
  const status = state.syncStatus;
  els.syncStatus.classList.remove('connected', 'offline', 'resyncing');
  if (status === 'connected') {
    els.syncStatus.classList.add('connected');
    els.syncLabel.textContent = 'Élő szinkron';
  } else if (status === 'offline') {
    els.syncStatus.classList.add('offline');
    els.syncLabel.textContent = 'Offline (csak olvasható)';
  } else if (status === 'resyncing') {
    els.syncStatus.classList.add('resyncing');
    els.syncLabel.textContent = 'Újraszinkronizálás…';
  } else {
    els.syncLabel.textContent = 'Csatlakozás…';
  }

  const showBanner = status === 'offline' || status === 'resyncing';
  const isResyncing = status === 'resyncing';
  const savedStamp = state.snapshotSavedAt ? ` (mentett állapot: ${formatDateTimeHu(state.snapshotSavedAt)})` : '';

  const banners = [
    {
      wrap: els.recordsOfflineBanner,
      title: els.recordsOfflineTitle,
      desc: els.recordsOfflineDesc,
      retry: els.recordsRetrySyncBtn,
      offlineDesc: `Nincs kapcsolat a szerverrel${savedStamp}. Az adatok megtekinthetők, de a módosítás az újracsatlakozás után lehetséges.`,
      resyncDesc: 'Kapcsolat helyreállt — a friss adatok és időbélyegek betöltése folyamatban, a módosítás utána engedélyeződik.',
    },
    {
      wrap: els.trashOfflineBanner,
      title: els.trashOfflineTitle,
      desc: els.trashOfflineDesc,
      retry: els.trashRetrySyncBtn,
      offlineDesc: `Nincs kapcsolat a szerverrel${savedStamp}. A lomtár megtekinthető, de a visszaállítás az újracsatlakozás után lehetséges.`,
      resyncDesc: 'Kapcsolat helyreállt — a lomtár frissítése folyamatban, a visszaállítás utána engedélyeződik.',
    },
  ];

  for (const b of banners) {
    if (!b.wrap) continue;
    b.wrap.classList.toggle('hidden', !showBanner);
    b.wrap.classList.toggle('resyncing', isResyncing);
    if (isResyncing) {
      b.title.textContent = 'Újraszinkronizálás folyamatban…';
      b.desc.textContent = b.resyncDesc;
      b.retry.disabled = true;
      b.retry.textContent = 'Szinkronizálás…';
    } else if (status === 'offline') {
      b.title.textContent = 'Offline — csak olvasható mód';
      b.desc.textContent = b.offlineDesc;
      b.retry.disabled = false;
      b.retry.textContent = 'Újrapróbálás';
    }
  }

  applyReadOnlyControls();
}

function forceLogoutToLogin(message = '', { clearCache = false } = {}) {
  resyncSeq++;
  clearReconnectTimer();
  if (disconnectEvents) {
    disconnectEvents();
    disconnectEvents = null;
  }
  closeModal();
  if (clearCache) {
    clearSnapshot();
  }
  state.authStatus.authenticated = false;
  state.fields = [];
  state.records = [];
  state.trashItems = [];
  state.trashCount = 0;
  state.trashLoaded = false;
  state.searchQuery = '';
  els.searchInput.value = '';
  setSyncState('connecting');
  updateSyncStatusUI();
  setPartyState(null, []);
  updatePartyUI();
  state.authBannerMessage = message;
  if (state.authStatus.initialized) {
    showScreen('login');
  } else {
    showScreen('setup');
  }
}

let probeInFlight = false;

function scheduleReconnectProbe() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    if (!state.authStatus.authenticated || state.syncStatus !== 'offline') return;
    await probeReconnect();
  }, 2500);
}

async function probeReconnect() {
  if (probeInFlight || !state.authStatus.authenticated || state.syncStatus !== 'offline') return;
  probeInFlight = true;
  try {
    const status = await api.authStatus();
    if (!status.initialized || !status.authenticated) {
      state.authStatus = status;
      forceLogoutToLogin('A munkamenet lejárt. Kérjük, jelentkezzen be újra.');
      return;
    }
    if (disconnectEvents) {
      disconnectEvents();
      disconnectEvents = null;
    }
    await resyncAfterReconnect({ ensureRealtime: true });
  } catch (err) {
    if (err?.status === 401) return;
    if (state.authStatus.authenticated && state.syncStatus === 'offline') {
      scheduleReconnectProbe();
    }
  } finally {
    probeInFlight = false;
  }
}

async function resyncAfterReconnect({ ensureRealtime = false } = {}) {
  clearReconnectTimer();
  const seq = ++resyncSeq;
  setSyncState('resyncing');
  updateSyncStatusUI();
  renderWorkspace();

  try {
    const status = await api.authStatus();
    if (seq !== resyncSeq) return;
    state.authStatus = status;
    if (!status.initialized || !status.authenticated) {
      forceLogoutToLogin('A munkamenet lejárt. Kérjük, jelentkezzen be újra.');
      return;
    }
    await loadAllData();
    if (seq !== resyncSeq) return;
    setSyncState('connected');
    updateSyncStatusUI();
    renderWorkspace();
    if (ensureRealtime || !disconnectEvents) {
      connectRealtime();
    }
    showToast('A kapcsolat helyreállt, az adatok frissültek.', 'success');
  } catch (err) {
    if (seq !== resyncSeq || err.status === 401) return;
    setSyncState('offline');
    updateSyncStatusUI();
    renderWorkspace();
    scheduleReconnectProbe();
  }
}

function setSyncStatus(status, meta = {}) {
  const prevStatus = state.syncStatus;

  if (status === 'connected') {
    if (prevStatus === 'resyncing') {
      return;
    }
    if (prevStatus === 'offline') {
      clearReconnectTimer();
      resyncAfterReconnect({ ensureRealtime: false });
      return;
    }
    if (prevStatus === 'connected') {
      return;
    }
    clearReconnectTimer();
    setSyncState('connected');
    updateSyncStatusUI();
    renderWorkspace();
    return;
  }

  if (status === 'resyncing') {
    setSyncState('resyncing');
    updateSyncStatusUI();
    renderWorkspace();
    return;
  }

  if (status === 'offline') {
    resyncSeq++;
    const changed = prevStatus !== 'offline';
    setSyncState('offline');
    updateSyncStatusUI();
    if (changed) {
      closePopovers();
      renderWorkspace();
    }
    if (meta?.closed) {
      probeReconnect();
    } else if (!reconnectTimer) {
      scheduleReconnectProbe();
    }
    return;
  }

  if (status === 'connecting') {
    if (prevStatus === 'offline' || prevStatus === 'resyncing' || prevStatus === 'connected') {
      return;
    }
    setSyncState('connecting');
    updateSyncStatusUI();
  }
}

function getSortLabel() {
  const { key, dir } = state.sortConfig;
  const arrow = dir === 'asc' ? '↑' : '↓';
  if (key === '__createdAt' && dir === 'desc') return 'Rendezés...';
  if (key === '__createdAt') return `Rendezés: Létrehozás ${arrow}`;
  if (key === '__updatedAt') return `Rendezés: Módosítás ${arrow}`;
  const f = state.fields.find((item) => item.id === key);
  if (!f) return 'Rendezés...';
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
    const tone = optionToneClass(field, value);
    return `<td><span class="status-chip ${tone}">${escapeHtml(value)}</span></td>`;
  }
  if (field.type === 'textarea') {
    return `<td class="cell-multiline">${escapeHtml(value)}</td>`;
  }
  return `<td>${escapeHtml(value)}</td>`;
}

function getFilteredRecords() {
  const normalizedQuery = normalizeForSearch(state.searchQuery.trim());
  if (!normalizedQuery) return { filtered: state.records, normalizedQuery };
  return {
    filtered: state.records.filter((r) => recordMatchesSearch(r, state.fields, normalizedQuery)),
    normalizedQuery,
  };
}

function renderRecordsSection() {
  const fieldCount = state.fields.length;
  const totalCount = state.records.length;
  const { filtered, normalizedQuery } = getFilteredRecords();

  els.searchWrap.classList.toggle('hidden', fieldCount === 0);
  els.searchClearBtn.classList.toggle('hidden', !state.searchQuery);

  els.addRecordBtn.disabled = state.isReadOnly || fieldCount === 0;
  els.addRecordBtn.title = state.isReadOnly
    ? 'Offline / újraszinkronizálás alatt a módosítás le van tiltva'
    : fieldCount === 0
      ? 'Előbb hozzon létre legalább egy mezőt'
      : 'Új sor (N)';

  if (state.view === 'board') {
    els.recordsCard.classList.add('hidden');
    els.boardContainer.classList.remove('hidden');
    const result = renderBoardView({
      noSelectEl: els.boardNoSelect,
      subbarEl: els.boardSubbar,
      fieldSelectWrapEl: els.boardFieldSelectorWrap,
      fieldSelectEl: els.boardFieldSelect,
      columnsEl: els.boardColumns,
      fields: state.fields,
      records: state.records,
      filteredRecords: filtered,
      sortConfig: state.sortConfig,
      boardFieldId: state.boardFieldId,
      isCollapsed: isColumnCollapsed,
      readOnly: state.isReadOnly,
      callbacks: {
        onToggleCollapse: (fieldId, colKey) => {
          toggleCollapsedColumn(fieldId, colKey);
          renderRecordsSection();
        },
        onAddCardToColumn: (field, optionVal) => {
          openAddRecord({ [field.id]: optionVal });
        },
        onMoveCard: async (record, field, targetOption) => {
          const updatedValues = { ...record.values, [field.id]: targetOption };
          try {
            await api.updateRecord(record.id, updatedValues, record.updatedAt);
            await loadActiveData();
          } catch (err) {
            if (err.code === 'CONFLICT') {
              await loadActiveData();
              showToast('Ezt a kártyát közben a másik fél módosította — frissítettük az adatokat.', 'error');
            } else if (err.status !== 401) {
              showToast(err.message || 'Nem sikerült áthelyezni a kártyát.', 'error');
            }
          }
        },
        onEditCard: (record) => openEditRecord(record),
        onDeleteCard: (record) => openDeleteRecord(record),
        onRenameColumn: (field, oldName) => {
          openColumnNameModal({
            mode: 'rename',
            currentName: oldName,
            onSubmit: async (newName) => {
              if (newName === oldName) return;
              if (field.options.some((o) => o !== oldName && o.toLowerCase() === newName.toLowerCase())) {
                throw new Error('Már létezik ilyen nevű oszlop.');
              }
              const nextOpts = field.options.map((o) => (o === oldName ? newName : o));
              const res = await api.updateFieldOptions(field.id, {
                options: nextOpts,
                renameMap: { [oldName]: newName },
                clearRemoved: false,
              });
              await loadActiveData();
              const moved = res?.migratedRecords || 0;
              showToast(
                moved > 0 ? `Oszlop átnevezve (${moved} kártya frissítve).` : 'Oszlop átnevezve.',
                'success',
              );
            },
          });
        },
        onReorderColumn: async (field, colName, delta) => {
          const opts = [...(field.options || [])];
          const idx = opts.indexOf(colName);
          const targetIdx = idx + delta;
          if (idx < 0 || targetIdx < 0 || targetIdx >= opts.length) return;
          [opts[idx], opts[targetIdx]] = [opts[targetIdx], opts[idx]];
          try {
            await api.updateFieldOptions(field.id, { options: opts });
            await loadActiveData();
          } catch (err) {
            if (err.status !== 401) {
              showToast(err.message || 'Nem sikerült módosítani az oszlopsorrendet.', 'error');
            }
          }
        },
        onDeleteColumn: (field, colName, cardCount) => {
          openDeleteColumnModal({
            columnName: colName,
            cardCount,
            onConfirm: async () => {
              const nextOpts = (field.options || []).filter((o) => o !== colName);
              await api.updateFieldOptions(field.id, {
                options: nextOpts,
                clearRemoved: true,
              });
              await loadActiveData();
              showToast('Oszlop eltávolítva.', 'success');
            },
          });
        },
      },
    });
    currentBoardField = result.boardField;
    updateActiveViewIndicator(result.boardField);
    updateRecordsMetaText(result.boardField, filtered.length, totalCount, fieldCount, Boolean(normalizedQuery));
    return;
  }

  // Table view (Táblázat)
  updateActiveViewIndicator(null);
  updateRecordsMetaText(null, filtered.length, totalCount, fieldCount, Boolean(normalizedQuery));
  els.boardContainer.classList.add('hidden');
  els.recordsCard.classList.remove('hidden');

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
      const disabledAttr = state.isReadOnly ? ' disabled' : '';
      return `
        <tr data-record-id="${escapeHtml(rec.id)}">
          ${tds}
          <td class="actions-col">
            <div class="row-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-row-edit="${escapeHtml(rec.id)}"${disabledAttr}>Szerkesztés</button>
              <button type="button" class="btn btn-danger-ghost btn-sm" data-row-delete="${escapeHtml(rec.id)}"${disabledAttr}>Eltávolítás</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  els.recordsTbody.querySelectorAll('[data-row-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.isReadOnly) return;
      const rec = recordById.get(btn.dataset.rowEdit);
      if (rec) openEditRecord(rec);
    });
  });
  els.recordsTbody.querySelectorAll('[data-row-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.isReadOnly) return;
      const rec = recordById.get(btn.dataset.rowDelete);
      if (rec) openDeleteRecord(rec);
    });
  });
  els.recordsTbody.querySelectorAll('tr[data-record-id]').forEach((tr) => {
    tr.addEventListener('dblclick', (e) => {
      if (state.isReadOnly || e.target.closest('button')) return;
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
  const disabledAttr = state.isReadOnly ? ' disabled' : '';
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
          if (val === null || val === undefined || val === '') return '';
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
            <button type="button" class="btn btn-secondary btn-sm" data-restore-id="${escapeHtml(item.id)}"${disabledAttr}>Visszaállítás</button>
          </td>
        </tr>
      `;
    })
    .join('');

  els.trashTbody.querySelectorAll('[data-restore-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (state.isReadOnly) return;
      const id = btn.dataset.restoreId;
      btn.disabled = true;
      try {
        await api.restoreTrash(id);
        await loadAllData();
        showToast('A sor visszaállítva az adatbázisba.', 'success');
      } catch (err) {
        if (err.isNetworkError) {
          setSyncStatus('offline');
        }
        showToast(err.message || 'Nem sikerült visszaállítani a sort.', 'error');
        btn.disabled = state.isReadOnly;
      }
    });
  });
}

function renderWorkspace() {
  els.trashCountBadge.textContent = String(state.trashCount);

  const isTable = state.view === 'records';
  const isBoard = state.view === 'board';
  const isTrash = state.view === 'trash';

  els.tabRecords.classList.toggle('active', isTable);
  els.tabRecords.setAttribute('aria-pressed', String(isTable));
  els.tabBoard.classList.toggle('active', isBoard);
  els.tabBoard.setAttribute('aria-pressed', String(isBoard));
  els.tabTrash.classList.toggle('active', isTrash);
  els.tabTrash.setAttribute('aria-pressed', String(isTrash));

  els.recordsView.classList.toggle('hidden', isTrash);
  els.trashView.classList.toggle('hidden', !isTrash);

  updatePartyUI();
  renderSortPopover();
  if (isTrash) {
    renderTrashView();
  } else {
    renderRecordsSection();
  }

  applyReadOnlyControls();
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
  if (state.trashCount === 0) {
    state.trashItems = [];
    state.trashLoaded = true;
  }
  saveSnapshot();
  resetSortIfFieldMissing();
  renderWorkspace();
}

async function loadTrashData() {
  const data = await api.getTrash();
  state.trashItems = data.items || [];
  state.trashCount = Number(data.count ?? state.trashItems.length);
  state.trashLoaded = true;
  saveSnapshot();
  renderWorkspace();
}

async function loadAllData() {
  const [data, trash] = await Promise.all([api.getData(), api.getTrash()]);
  if (typeof data.appName === 'string') {
    setAppName(data.appName);
  }
  setPartyState(data.currentParty, data.parties);
  state.fields = data.fields || [];
  state.records = data.records || [];
  state.trashItems = trash.items || [];
  state.trashCount = Number(trash.count ?? data.trashCount ?? state.trashItems.length);
  state.trashLoaded = true;
  saveSnapshot();
  resetSortIfFieldMissing();
  updateAppNameUI();
  updatePartyUI();
  renderWorkspace();
}

function openAddRecord(initialValues = null) {
  if (state.isReadOnly) return;
  if (state.fields.length === 0) {
    openFieldsManager();
    return;
  }
  openRecordModal({
    fields: state.fields,
    initialValues,
    onSubmit: async (values) => {
      await api.createRecord(values);
      await loadActiveData();
      showToast('Új sor sikeresen hozzáadva.', 'success');
    },
  });
}

function openEditRecord(record) {
  if (state.isReadOnly) return;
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
    onDuplicate: (orig) => {
      closeModal();
      openAddRecord({ ...orig.values });
    },
  });
}

function openDeleteRecord(record) {
  if (state.isReadOnly) return;
  openDeleteConfirmModal({
    record,
    fields: state.fields,
    onConfirm: async () => {
      const deletedId = record.id;
      await api.deleteRecord(deletedId);
      await loadAllData();
      showToast('A sor a lomtárba került.', 'success', {
        label: 'Visszavonás',
        onClick: async () => {
          try {
            await api.restoreTrash(deletedId);
            await loadAllData();
            showToast('A sor visszaállítva.', 'success');
          } catch (err) {
            if (err.isNetworkError) {
              setSyncStatus('offline');
            }
            if (err.status !== 401) {
              showToast(err.message || 'Nem sikerült visszaállítani a sort.', 'error');
            }
          }
        },
      });
    },
  });
}

function openFieldsManager() {
  if (state.isReadOnly) return;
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

function connectRealtime() {
  if (disconnectEvents) {
    disconnectEvents();
    disconnectEvents = null;
  }
  disconnectEvents = connectEvents({
    onStatus: setSyncStatus,
    onDataChanged: async () => {
      if (!state.authStatus.authenticated) return;
      try {
        await loadAllData();
      } catch (err) {
        if (err?.isNetworkError) {
          setSyncStatus('offline');
        }
      }
    },
    onFieldsChanged: async () => {
      if (!state.authStatus.authenticated) return;
      try {
        await loadActiveData();
      } catch (err) {
        if (err?.isNetworkError) {
          setSyncStatus('offline');
        }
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
      saveSnapshot();
    },
    onAuthInvalidated: (msg) => {
      forceLogoutToLogin(msg, { clearCache: true });
    },
  });
}

async function enterWorkspace() {
  state.authStatus.initialized = true;
  state.authStatus.authenticated = true;
  state.authBannerMessage = '';
  if (state.view === 'trash') {
    setView('records');
  }
  showScreen('workspace');

  try {
    await loadAllData();
  } catch (err) {
    if (err.isNetworkError) {
      const snapshot = loadSnapshot();
      if (snapshot) {
        applySnapshotToState(snapshot);
      }
      setSyncStatus('offline');
      renderWorkspace();
      connectRealtime();
      return;
    }
    if (err.status !== 401) {
      showToast(err.message || 'Nem sikerült betölteni az adatokat.', 'error');
    }
    return;
  }

  connectRealtime();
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
  renderRecordsSection();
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
    renderRecordsSection();
  });
  els.searchClearBtn.addEventListener('click', clearSearch);
  els.clearSearchEmptyBtn.addEventListener('click', clearSearch);

  // View tabs
  els.tabRecords.addEventListener('click', () => {
    setView('records');
    closePopovers();
    renderWorkspace();
  });
  els.tabBoard.addEventListener('click', () => {
    setView('board');
    closePopovers();
    renderWorkspace();
  });
  els.tabTrash.addEventListener('click', async () => {
    setView('trash');
    closePopovers();
    renderWorkspace();
    if (state.isReadOnly) return;
    try {
      await loadTrashData();
    } catch (err) {
      if (err.isNetworkError) {
        setSyncStatus('offline');
      } else if (err.status !== 401) {
        showToast(err.message || 'Nem sikerült betölteni a lomtárat.', 'error');
      }
    }
  });
  els.backToRecordsBtn.addEventListener('click', () => {
    setView('records');
    renderWorkspace();
  });

  // Offline banner retry buttons
  const handleManualRetry = async () => {
    if (!state.authStatus.authenticated || state.syncStatus !== 'offline') return;
    clearReconnectTimer();
    if (disconnectEvents) {
      disconnectEvents();
      disconnectEvents = null;
    }
    await resyncAfterReconnect({ ensureRealtime: true });
  };
  els.recordsRetrySyncBtn.addEventListener('click', handleManualRetry);
  els.trashRetrySyncBtn.addEventListener('click', handleManualRetry);

  window.addEventListener('offline', () => {
    if (state.authStatus.authenticated && !els.workspace.classList.contains('hidden')) {
      setSyncStatus('offline');
    }
  });
  window.addEventListener('online', () => {
    if (state.authStatus.authenticated && !els.workspace.classList.contains('hidden') && state.syncStatus === 'offline') {
      handleManualRetry();
    }
  });

  // Board controls
  els.boardFieldSelect.addEventListener('change', () => {
    setBoardFieldId(els.boardFieldSelect.value);
    renderRecordsSection();
  });
  els.boardOpenFieldsBtn.addEventListener('click', openFieldsManager);
  els.boardQuickSetupBtn.addEventListener('click', async () => {
    if (state.isReadOnly) return;
    els.boardQuickSetupBtn.disabled = true;
    try {
      if (state.fields.length === 0) {
        await api.createField({ name: 'Megnevezés', type: 'text', required: true, options: [] });
      }
      const hasName = state.fields.some((f) => f.name.toLowerCase() === 'állapot');
      const created = await api.createField({
        name: hasName ? 'Folyamat állapota' : 'Állapot',
        type: 'select',
        required: false,
        options: ['Beérkezett', 'Folyamatban', 'Kész', 'Elküldve'],
      });
      setBoardFieldId(created?.field?.id || '');
      await loadActiveData();
      showToast('Alapértelmezett folyamat létrehozva.', 'success');
    } catch (err) {
      if (err.isNetworkError) {
        setSyncStatus('offline');
      } else if (err.status !== 401) {
        showToast(err.message || 'Nem sikerült létrehozni a folyamatot.', 'error');
      }
    } finally {
      els.boardQuickSetupBtn.disabled = state.isReadOnly;
    }
  });
  els.boardAddColumnBtn.addEventListener('click', () => {
    if (state.isReadOnly || !currentBoardField) return;
    const field = currentBoardField;
    openColumnNameModal({
      mode: 'create',
      onSubmit: async (colName) => {
        if ((field.options || []).some((o) => o.toLowerCase() === colName.toLowerCase())) {
          throw new Error('Már létezik ilyen nevű oszlop.');
        }
        const nextOpts = [...(field.options || []), colName];
        await api.updateFieldOptions(field.id, { options: nextOpts });
        await loadActiveData();
        showToast('Új oszlop hozzáadva.', 'success');
      },
    });
  });

  // Toolbar buttons
  els.addRecordBtn.addEventListener('click', () => {
    closePopovers();
    openAddRecord();
  });
  els.emptyAddRecordBtn.addEventListener('click', () => openAddRecord());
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
    if (state.isReadOnly) return;
    const opening = els.settingsDropdown.classList.contains('hidden');
    closePopovers();
    if (opening) {
      els.settingsDropdown.classList.remove('hidden');
      els.settingsMenuBtn.setAttribute('aria-expanded', 'true');
    }
  });
  els.menuRenameApp.addEventListener('click', () => {
    if (state.isReadOnly) return;
    closePopovers();
    openRenameAppModal({
      currentName: state.appName,
      onSubmit: async (newName) => {
        const res = await api.updateAppName(newName);
        setAppName(res?.appName || newName);
        updateAppNameUI();
        saveSnapshot();
        showToast('Az adatbázis neve módosítva.', 'success');
      },
    });
  });
  els.menuManageAuth.addEventListener('click', () => {
    if (state.isReadOnly) return;
    closePopovers();
    openPartiesAuthModal({
      currentParty: state.currentParty,
      parties: state.parties,
      onSubmit: async (payload) => {
        const res = await api.updateParties(payload);
        if (res?.reauthentication) {
          forceLogoutToLogin('A jelszavak módosultak. Kérjük, jelentkezzen be újra.', { clearCache: true });
          showToast('A jelszavak módosultak. Minden eszközön újra be kell jelentkezni.', 'success');
        } else {
          setPartyState(undefined, res?.parties);
          updatePartyUI();
          saveSnapshot();
          showToast('A felek nevei frissültek.', 'success');
        }
      },
    });
  });
  els.menuExportCsv.addEventListener('click', async () => {
    if (state.isReadOnly) return;
    closePopovers();
    try {
      await api.downloadExportCsv();
      showToast('Az Excel/CSV fájl letöltése elindult.', 'success');
    } catch (err) {
      if (err.isNetworkError) {
        setSyncStatus('offline');
      } else if (err.status !== 401) {
        showToast(err.message || 'Nem sikerült exportálni az adatokat.', 'error');
      }
    }
  });
  els.menuBackupJson.addEventListener('click', async () => {
    if (state.isReadOnly) return;
    closePopovers();
    try {
      await api.downloadBackupJson();
      showToast('A teljes biztonsági mentés letöltése elindult.', 'success');
    } catch (err) {
      if (err.isNetworkError) {
        setSyncStatus('offline');
      } else if (err.status !== 401) {
        showToast(err.message || 'Nem sikerült letölteni a mentést.', 'error');
      }
    }
  });
  els.menuNetworkInfo.addEventListener('click', async () => {
    if (state.isReadOnly) return;
    closePopovers();
    try {
      const info = await api.getServerInfo();
      openNetworkInfoModal({
        info,
        onCopied: (msg) => showToast(msg, 'success'),
      });
    } catch (err) {
      if (err.isNetworkError) {
        setSyncStatus('offline');
      } else if (err.status !== 401) {
        showToast(err.message || 'Nem sikerült lekérni a hálózati adatokat.', 'error');
      }
    }
  });
  els.menuLogout.addEventListener('click', async () => {
    if (state.isReadOnly) return;
    closePopovers();
    try {
      await api.logout();
    } catch {
      // ignore
    }
    forceLogoutToLogin('', { clearCache: true });
  });

  // Close popovers on outside click / Escape + keyboard shortcuts (/ and n)
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-anchor')) {
      closePopovers();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePopovers();
      return;
    }
    if (!state.authStatus.authenticated || !els.modalRoot.classList.contains('hidden')) {
      return;
    }
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === '/' && state.view !== 'trash' && state.fields.length > 0) {
      e.preventDefault();
      els.searchInput.focus();
      els.searchInput.select();
    } else if ((e.key === 'n' || e.key === 'N') && !state.isReadOnly && state.view !== 'trash' && state.fields.length > 0) {
      e.preventDefault();
      openAddRecord();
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
    const snapshot = err.isNetworkError ? loadSnapshot() : null;
    if (snapshot) {
      state.authStatus = { initialized: true, authenticated: true };
      applySnapshotToState(snapshot);
      showScreen('workspace');
      setSyncStatus('offline');
      renderWorkspace();
      connectRealtime();
      return;
    }
    showScreen('login');
    els.loginError.textContent = err.message || 'Nem sikerült csatlakozni a szerverhez.';
    els.loginError.classList.remove('hidden');
  }
}

init();
