import { api, connectEvents, setUnauthorizedHandler } from './api.js';
import { closeBoardColumnMenus, optionToneClass, renderBoardView } from './board.js';
import { buildMergedValues, findDuplicateMatches } from './duplicates.js';
import { initErrorCenter, pushError } from './errors.js';
import {
  escapeHtml,
  evaluateFieldHighlight,
  formatBytesHu,
  formatDateHu,
  formatDateTimeHu,
  formatFieldDisplay,
  formatNumberHu,
  formatUtcAndLocalHu,
} from './format.js';
import {
  closeModal,
  openColumnNameModal,
  openDeleteColumnModal,
  openDeleteConfirmModal,
  openFieldsManagerModal,
  openModalShell,
  openNetworkInfoModal,
  openPartiesAuthModal,
  openRecordModal,
  openRenameAppModal,
} from './modals.js';
import { copyRecordsToClipboard } from './paste.js';
import {
  countCrossViewMatches,
  highlightHtml,
  normalizeText,
  parseSearchQuery,
  recordMatchesQuery,
  trashItemMatchesQuery,
} from './search.js';
import {
  openAlreadyRunningModal,
  openBulkEditModal,
  openDevicesModal,
  openDuplicateDecisionModal,
  openEmptyTrashModal,
  openPasteImportModal,
  openPortConflictModal,
  openSnapshotBrowserModal,
  openSystemSettingsModal,
} from './settings_hub.js';
import { sortRecords, sortTrashItems } from './sort.js';
import {
  addSearchHistory,
  applyTheme,
  clearRecordDraft,
  clearSearchHistory,
  clearSelectedIds,
  clearSnapshot,
  getColumnLimit,
  isColumnCollapsed,
  loadRecordDraft,
  loadSnapshot,
  removeSearchHistory,
  resetSortIfFieldMissing,
  saveScrollPositions,
  saveSnapshot,
  setAppName,
  setBoardFieldId,
  setBoardSortMode,
  setColumnLimit,
  setCreatorFilter,
  setDensity,
  setPartyState,
  setSearchQuery,
  setSelectedIds,
  setSortConfig,
  setSyncState,
  setTrashFilters,
  setUiScale,
  setView,
  state,
  stepUiScale,
  toggleCollapsedColumn,
  toggleSelectedId,
  toggleTheme,
  UI_SCALE_DEFAULT,
  UI_SCALE_MAX,
  UI_SCALE_MIN,
  UI_SCALE_STEP,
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
  setupParty3Enabled: document.getElementById('setup-party3-enabled'),
  setupParty3Fields: document.getElementById('setup-party3-fields'),
  setupParty3Name: document.getElementById('setup-party3-name'),
  setupParty3Passcode: document.getElementById('setup-party3-passcode'),
  setupParty3Confirm: document.getElementById('setup-party3-confirm'),
  setupPreventSleep: document.getElementById('setup-prevent-sleep'),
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

  userDeviceBtn: document.getElementById('user-device-btn'),
  layoutMenuBtn: document.getElementById('layout-menu-btn'),
  layoutMenuLabel: document.getElementById('layout-menu-label'),
  layoutDropdown: document.getElementById('layout-dropdown'),
  zoomOutBtn: document.getElementById('zoom-out-btn'),
  zoomResetBtn: document.getElementById('zoom-reset-btn'),
  zoomInBtn: document.getElementById('zoom-in-btn'),

  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  themeToggleIcon: document.getElementById('theme-toggle-icon'),
  themeToggleLabel: document.getElementById('theme-toggle-label'),

  settingsMenuBtn: document.getElementById('settings-menu-btn'),
  settingsDropdown: document.getElementById('settings-dropdown'),
  settingsPartyCaption: document.getElementById('settings-party-caption'),
  menuSystemSettings: document.getElementById('menu-system-settings'),
  menuSnapshots: document.getElementById('menu-snapshots'),
  menuLogs: document.getElementById('menu-logs'),
  menuRenameApp: document.getElementById('menu-rename-app'),
  menuManageAuth: document.getElementById('menu-manage-auth'),
  menuExportXlsx: document.getElementById('menu-export-xlsx'),
  menuExportCsv: document.getElementById('menu-export-csv'),
  menuBackupJson: document.getElementById('menu-backup-json'),
  menuImportJson: document.getElementById('menu-import-json'),
  importJsonFileInput: document.getElementById('import-json-file-input'),
  menuNetworkInfo: document.getElementById('menu-network-info'),
  menuSupportBundle: document.getElementById('menu-support-bundle'),
  menuLogout: document.getElementById('menu-logout'),

  liveEditingBar: document.getElementById('live-editing-bar'),
  updateBanner: document.getElementById('update-banner'),
  systemWarningBanner: document.getElementById('system-warning-banner'),
  timezoneBanner: document.getElementById('timezone-banner'),
  drainingBanner: document.getElementById('draining-banner'),
  wipWarningBanner: document.getElementById('wip-warning-banner'),
  crossViewSearchBanner: document.getElementById('cross-view-search-banner'),
  draftRecoveryBanner: document.getElementById('draft-recovery-banner'),

  recordsView: document.getElementById('records-view'),
  recordsMeta: document.getElementById('records-meta'),
  recordsCard: document.getElementById('records-card'),
  searchWrap: document.getElementById('search-wrap'),
  searchInput: document.getElementById('search-input'),
  searchClearBtn: document.getElementById('search-clear-btn'),
  searchDropdown: document.getElementById('search-dropdown'),
  creatorFilterGroup: document.getElementById('creator-filter-group'),
  pasteExcelBtn: document.getElementById('paste-excel-btn'),
  addRecordBtn: document.getElementById('add-record-btn'),
  sortByBtn: document.getElementById('sort-by-btn'),
  sortByLabel: document.getElementById('sort-by-label'),
  sortPopover: document.getElementById('sort-popover'),
  sortFieldsList: document.getElementById('sort-fields-list'),
  sortDirAsc: document.getElementById('sort-dir-asc'),
  sortDirDesc: document.getElementById('sort-dir-desc'),
  sortClearBtn: document.getElementById('sort-clear-btn'),
  manageFieldsBtn: document.getElementById('manage-fields-btn'),

  savedFiltersBar: document.getElementById('saved-filters-bar'),
  savedFiltersList: document.getElementById('saved-filters-list'),
  saveFilterBtn: document.getElementById('save-filter-btn'),

  bulkActionBar: document.getElementById('bulk-action-bar'),
  bulkCountLabel: document.getElementById('bulk-count-label'),
  bulkEditBtn: document.getElementById('bulk-edit-btn'),
  bulkCopyBtn: document.getElementById('bulk-copy-btn'),
  bulkDuplicateBtn: document.getElementById('bulk-duplicate-btn'),
  bulkDeleteBtn: document.getElementById('bulk-delete-btn'),
  bulkClearBtn: document.getElementById('bulk-clear-btn'),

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
  boardSortModeBtn: document.getElementById('board-sort-mode-btn'),
  boardAddColumnBtn: document.getElementById('board-add-column-btn'),
  boardColumns: document.getElementById('board-columns'),

  trashView: document.getElementById('trash-view'),
  backToRecordsBtn: document.getElementById('back-to-records-btn'),
  trashTabDeleted: document.getElementById('trash-tab-deleted'),
  trashTabChanges: document.getElementById('trash-tab-changes'),
  trashSearchInput: document.getElementById('trash-search-input'),
  trashActorSelect: document.getElementById('trash-actor-select'),
  trashSortSelect: document.getElementById('trash-sort-select'),
  emptyTrashBtn: document.getElementById('empty-trash-btn'),
  trashEmpty: document.getElementById('trash-empty'),
  trashTableWrap: document.getElementById('trash-table-wrap'),
  trashTbody: document.getElementById('trash-tbody'),
  trashChangesWrap: document.getElementById('trash-changes-wrap'),
  trashChangesTbody: document.getElementById('trash-changes-tbody'),

  recordsOfflineBanner: document.getElementById('records-offline-banner'),
  recordsOfflineTitle: document.getElementById('records-offline-title'),
  recordsOfflineDesc: document.getElementById('records-offline-desc'),
  recordsReconnectMeta: document.getElementById('records-reconnect-meta'),
  recordsReconnectProgress: document.getElementById('records-reconnect-progress'),
  recordsReconnectBar: document.getElementById('records-reconnect-bar'),
  recordsRetrySyncBtn: document.getElementById('records-retry-sync-btn'),
  trashOfflineBanner: document.getElementById('trash-offline-banner'),
  trashOfflineTitle: document.getElementById('trash-offline-title'),
  trashOfflineDesc: document.getElementById('trash-offline-desc'),
  trashReconnectMeta: document.getElementById('trash-reconnect-meta'),
  trashReconnectProgress: document.getElementById('trash-reconnect-progress'),
  trashReconnectBar: document.getElementById('trash-reconnect-bar'),
  trashRetrySyncBtn: document.getElementById('trash-retry-sync-btn'),

  appFooter: document.getElementById('app-footer'),
  errorDrawer: document.getElementById('error-drawer'),
  modalRoot: document.getElementById('modal-root'),
  toastContainer: document.getElementById('toast-container'),
};

let disconnectEvents = null;
let fieldsManagerHandle = null;
let currentBoardField = null;
let resyncSeq = 0;
let reconnectTimer = null;
let reconnectTickTimer = null;
let reconnectDelayTotalSec = 3;
let probeInFlight = false;
let updateBannerDismissed = false;
let warningBannerDismissed = false;
let timezoneBannerDismissed = false;
let lastHealthSummary = null;
let scrollSaveTimer = null;
let searchHistoryTimer = null;
let snapshotPreviewChecked = new Set();
let pendingStartupModals = { alreadyRunning: false, portFallback: false, requestedPort: 0 };
let latestWipWarnings = [];

function deviceGlyph(category) {
  const c = String(category || '').toLowerCase();
  if (c.includes('telefon') || c.includes('phone') || c.includes('mobil')) return '📱';
  if (c.includes('tablet')) return '▣';
  if (c.includes('pc') || c.includes('számítógép') || c.includes('desktop')) return '💻';
  return '◈';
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
  setTimeout(dismiss, action ? 6500 : 3400);
}

function reportError(title, err, source = 'ui') {
  if (!err || err.status === 401 || err.isOfflineBlock) return;
  const msg = err.message || 'Váratlan hiba történt.';
  pushError({ title, message: msg, error: err instanceof Error ? err : null, requestId: err.requestId || '', source });
  showToast(msg, 'error');
}

function captureServerMeta(data) {
  if (!data || typeof data !== 'object') return;
  if (data.version) state.version = data.version;
  if (data.update) state.updateInfo = data.update;
  if (data.currentDevice) state.currentDevice = data.currentDevice;
  if (Array.isArray(data.systemWarnings)) state.systemWarnings = data.systemWarnings;
  if (typeof data.draining === 'boolean') state.draining = data.draining;
  if (typeof data.isWindows === 'boolean') state.isWindows = data.isWindows;
  if (data.presence) state.presence = data.presence;
  if (data.portConflict) {
    state.portConflict = { requestedPort: data.requestedPort || 0, activePort: data.port || 0 };
  }
  if (data.serverTimeUtc && typeof data.serverUtcOffsetMin === 'number') {
    state.serverTimeMeta = {
      serverTimeUtc: data.serverTimeUtc,
      serverTimezone: data.serverTimezone || 'UTC',
      serverUtcOffsetMin: data.serverUtcOffsetMin,
    };
    const clientOffsetMin = -new Date().getTimezoneOffset();
    if (Math.abs(clientOffsetMin - data.serverUtcOffsetMin) >= 1) {
      state.timezoneMismatch = {
        clientOffsetMin,
        serverOffsetMin: data.serverUtcOffsetMin,
        serverTimezone: data.serverTimezone || 'UTC',
        serverTimeUtc: data.serverTimeUtc,
      };
    } else {
      state.timezoneMismatch = null;
    }
  }
}

function updateRecordsMetaText(boardField, filteredCount, totalCount, fieldCount, hasFilter) {
  const dbName = state.appName || 'Adatbázis';
  const countPart = hasFilter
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
  if (state.authStatus.authenticated && state.view !== 'trash') {
    const { filtered, hasFilter } = getFilteredRecords();
    updateRecordsMetaText(
      state.view === 'board' ? currentBoardField : null,
      filtered.length,
      state.records.length,
      state.fields.length,
      hasFilter,
    );
  }
}

function updatePartyUI() {
  const partyName = state.currentParty?.name || '';
  const isRO = state.isAccountReadOnly;
  if (partyName) {
    els.settingsPartyCaption.textContent = isRO
      ? `Bejelentkezve: ${partyName} (csak olvasható)`
      : `Bejelentkezve: ${partyName}`;
    els.settingsPartyCaption.classList.remove('hidden');

    const dev = state.currentDevice || {};
    const onlineCount = (state.presence?.online || []).length;
    els.userDeviceBtn.classList.remove('hidden');
    els.userDeviceBtn.innerHTML = `
      <span class="device-glyph" aria-hidden="true">${deviceGlyph(dev.category)}</span>
      <span>${escapeHtml(partyName)}</span>
      ${isRO ? '<span class="role-badge-ro">Csak olvasható</span>' : ''}
      ${onlineCount > 0 ? `<span class="device-online-count" title="Online kapcsolatok">${onlineCount}</span>` : ''}
    `;
  } else {
    els.settingsPartyCaption.classList.add('hidden');
    els.userDeviceBtn.classList.add('hidden');
  }
}

function updateDensityUI() {
  const mode = state.density === 'compact' || state.density === 'wide' ? state.density : 'normal';
  els.workspace.classList.toggle('density-compact', mode === 'compact');
  els.workspace.classList.toggle('density-wide', mode === 'wide');
  const labels = { normal: 'Normál', compact: 'Kompakt', wide: 'Széles' };
  els.layoutMenuLabel.textContent = labels[mode];
  els.layoutDropdown.querySelectorAll('[data-layout-mode]').forEach((btn) => {
    const active = btn.dataset.layoutMode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  });
}

function applyUiScale() {
  const pct = state.uiScale;
  document.documentElement.style.zoom = pct === UI_SCALE_DEFAULT ? '' : String(pct / 100);
  if (els.zoomResetBtn) {
    els.zoomResetBtn.textContent = `${pct}%`;
  }
  if (els.zoomOutBtn) {
    els.zoomOutBtn.disabled = pct <= UI_SCALE_MIN;
  }
  if (els.zoomInBtn) {
    els.zoomInBtn.disabled = pct >= UI_SCALE_MAX;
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

function renderLiveEditingBar() {
  const editors = Array.isArray(state.presence?.editing) ? state.presence.editing : [];
  if (editors.length === 0) {
    els.liveEditingBar.classList.add('hidden');
    els.liveEditingBar.innerHTML = '';
    return;
  }
  const summary = editors
    .map((e) => {
      const who = escapeHtml(e.partyName || 'Ismeretlen');
      const dev = e.deviceCategory ? ` (${escapeHtml(e.deviceCategory)})` : '';
      const target = escapeHtml(e.targetLabel || 'egy bejegyzést');
      return `<span><strong>${who}</strong>${dev} épp szerkeszti: <em>${target}</em></span>`;
    })
    .join('<span aria-hidden="true">·</span>');

  els.liveEditingBar.classList.remove('hidden');
  els.liveEditingBar.innerHTML = `<span class="live-editing-dot" aria-hidden="true"></span>${summary}`;
}

function renderBanners() {
  // Update banner
  const upd = state.updateInfo;
  if (upd?.updateAvailable && !updateBannerDismissed) {
    els.updateBanner.classList.remove('hidden');
    els.updateBanner.innerHTML = `
      <div class="notice-bar-body">
        <strong>Új verzió érhető el: ${escapeHtml(upd.latestVersion)}</strong>
        <span>(jelenlegi: ${escapeHtml(state.version || upd.currentVersion || 'v1.2.1')})</span>
      </div>
      <div class="notice-bar-actions">
        ${!state.isReadOnly ? '<button type="button" class="btn btn-primary btn-xs" id="banner-update-now-btn">Frissítés most</button>' : ''}
        <button type="button" class="btn btn-ghost btn-xs" id="banner-update-details-btn">Részletek</button>
        <button type="button" class="btn btn-ghost btn-xs" id="banner-update-dismiss-btn" aria-label="Bezárás">×</button>
      </div>
    `;
    els.updateBanner.querySelector('#banner-update-now-btn')?.addEventListener('click', async () => {
      const btn = els.updateBanner.querySelector('#banner-update-now-btn');
      btn.disabled = true;
      btn.textContent = 'Frissítés…';
      try {
        const res = await api.applySystemUpdate();
        showToast(res?.message || 'A frissítés elindult — az oldal hamarosan újraindul.', 'success');
      } catch (err) {
        reportError('Frissítési hiba', err, 'auto_update');
        btn.disabled = false;
        btn.textContent = 'Frissítés most';
      }
    });
    els.updateBanner.querySelector('#banner-update-details-btn')?.addEventListener('click', () => openSettingsHub('version'));
    els.updateBanner.querySelector('#banner-update-dismiss-btn')?.addEventListener('click', () => {
      updateBannerDismissed = true;
      renderBanners();
    });
  } else {
    els.updateBanner.classList.add('hidden');
  }

  // System warning banner (disk / RAM / heap)
  const warns = state.systemWarnings || [];
  if (warns.length > 0 && !warningBannerDismissed) {
    els.systemWarningBanner.classList.remove('hidden');
    els.systemWarningBanner.innerHTML = `
      <div class="notice-bar-body">
        <strong>Rendszerfigyelmeztetés:</strong>
        <span>${warns.map((w) => escapeHtml(w.message || w)).join(' · ')}</span>
      </div>
      <div class="notice-bar-actions">
        <button type="button" class="btn btn-secondary btn-xs" id="banner-sys-open-btn">Állapot megnyitása</button>
        <button type="button" class="btn btn-ghost btn-xs" id="banner-sys-dismiss-btn" aria-label="Bezárás">×</button>
      </div>
    `;
    els.systemWarningBanner.querySelector('#banner-sys-open-btn')?.addEventListener('click', () => openSettingsHub('system'));
    els.systemWarningBanner.querySelector('#banner-sys-dismiss-btn')?.addEventListener('click', () => {
      warningBannerDismissed = true;
      renderBanners();
    });
  } else {
    els.systemWarningBanner.classList.add('hidden');
  }

  // Timezone mismatch banner
  const tz = state.timezoneMismatch;
  if (tz && !timezoneBannerDismissed) {
    const clientTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'helyi';
    const sample = formatUtcAndLocalHu(new Date().toISOString());
    const fmtOff = (m) => {
      const sign = m >= 0 ? '+' : '-';
      const abs = Math.abs(m);
      return `UTC${sign}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`;
    };
    els.timezoneBanner.classList.remove('hidden');
    els.timezoneBanner.innerHTML = `
      <div class="notice-bar-body">
        <strong>Eltérő időzóna:</strong>
        <span>Szerver: ${escapeHtml(tz.serverTimezone)} (${fmtOff(tz.serverOffsetMin)}) · Eszköz: ${escapeHtml(clientTz)} (${fmtOff(tz.clientOffsetMin)}) · ${escapeHtml(sample)}</span>
      </div>
      <div class="notice-bar-actions">
        <button type="button" class="btn btn-ghost btn-xs" id="banner-tz-dismiss-btn" aria-label="Bezárás">×</button>
      </div>
    `;
    els.timezoneBanner.querySelector('#banner-tz-dismiss-btn')?.addEventListener('click', () => {
      timezoneBannerDismissed = true;
      renderBanners();
    });
  } else {
    els.timezoneBanner.classList.add('hidden');
  }

  // Server draining banner
  if (state.draining) {
    els.drainingBanner.classList.remove('hidden');
    els.drainingBanner.innerHTML = `
      <div class="notice-bar-body">
        <strong>A szerver biztonságos leállítása folyamatban…</strong>
        <span>Minden folyamatban lévő művelet befejeződik, új módosítás jelenleg nem fogadható.</span>
      </div>
    `;
  } else {
    els.drainingBanner.classList.add('hidden');
  }

  // WIP limit banner (Board view)
  if (state.view === 'board' && latestWipWarnings.length > 0) {
    els.wipWarningBanner.classList.remove('hidden');
    const text = latestWipWarnings
      .map((w) => `${w.colLabel || w.label || 'Oszlop'} (${w.count}/${w.limit}${w.over ? ' — túllépve' : ' — közel a határhoz'})`)
      .join(' · ');
    els.wipWarningBanner.innerHTML = `
      <div class="notice-bar-body">
        <strong>Oszloplimit figyelmeztetés:</strong>
        <span>${escapeHtml(text)}</span>
      </div>
    `;
  } else {
    els.wipWarningBanner.classList.add('hidden');
  }

  // Draft recovery banner
  const draft = loadRecordDraft();
  if (draft && !state.isReadOnly && state.fields.length > 0 && els.modalRoot.classList.contains('hidden')) {
    els.draftRecoveryBanner.classList.remove('hidden');
    const stamp = draft.savedAt ? formatDateTimeHu(draft.savedAt) : '';
    els.draftRecoveryBanner.innerHTML = `
      <div class="notice-bar-body">
        <strong>Nem mentett piszkozat található</strong>
        <span>${stamp ? `(${escapeHtml(stamp)})` : ''} — folytatja a félbehagyott bejegyzést?</span>
      </div>
      <div class="notice-bar-actions">
        <button type="button" class="btn btn-primary btn-xs" id="draft-resume-btn">Folytatás</button>
        <button type="button" class="btn btn-ghost btn-xs" id="draft-discard-btn">Elvetés</button>
      </div>
    `;
    els.draftRecoveryBanner.querySelector('#draft-resume-btn')?.addEventListener('click', () => {
      if (draft.recordId) {
        const rec = state.records.find((r) => r.id === draft.recordId);
        if (rec) {
          openEditRecord({ ...rec, values: { ...rec.values, ...(draft.values || {}) } });
          return;
        }
      }
      openAddRecord(draft.values || {});
    });
    els.draftRecoveryBanner.querySelector('#draft-discard-btn')?.addEventListener('click', () => {
      clearRecordDraft();
      renderBanners();
    });
  } else {
    els.draftRecoveryBanner.classList.add('hidden');
  }
}

function renderFooter() {
  if (!els.appFooter) return;
  const ver = state.version || 'v1.2.1';
  const upd = state.updateInfo;
  let updText = 'Naprakész';
  let updCls = 'pill-ok';
  if (upd?.updateAvailable) {
    updText = `Frissítés: ${upd.latestVersion}`;
    updCls = 'pill-warn';
  } else if (upd?.checkError) {
    updText = 'Frissítés nem ellenőrizhető';
    updCls = 'pill-neutral';
  }
  const diskFree = lastHealthSummary?.resources?.diskFreeBytes;
  const diskText = diskFree
    ? `Szabad lemez: ${formatBytesHu(diskFree)}`
    : '';
  const rawDir = lastHealthSummary?.resources?.diskPath || lastHealthSummary?.dataDir || '';
  const dataDir = rawDir ? `Mappa: ${rawDir}` : '';

  els.appFooter.innerHTML = `
    <div class="footer-inner">
      <div class="footer-group">
        <strong>WebDB ${escapeHtml(ver)}</strong>
        <button type="button" class="status-pill ${updCls}" style="border:none;cursor:pointer;" id="footer-upd-btn">${escapeHtml(updText)}</button>
        <span>${state.records.length} sor · ${state.fields.length} mező · Lomtár: ${state.trashCount}</span>
      </div>
      <div class="footer-group">
        ${dataDir ? `<span>${escapeHtml(dataDir)}</span>` : ''}
        ${diskText ? `<span>${escapeHtml(diskText)}</span>` : ''}
        <button type="button" class="footer-link-btn" id="footer-snaps-btn">Pillanatképek</button>
        <button type="button" class="footer-link-btn" id="footer-logs-btn">Napló</button>
        <button type="button" class="footer-link-btn" id="footer-sys-btn">Rendszer</button>
      </div>
    </div>
  `;
  els.appFooter.querySelector('#footer-upd-btn')?.addEventListener('click', () => openSettingsHub('version'));
  els.appFooter.querySelector('#footer-snaps-btn')?.addEventListener('click', openSnapshotsBrowser);
  els.appFooter.querySelector('#footer-logs-btn')?.addEventListener('click', () => openSettingsHub('logs'));
  els.appFooter.querySelector('#footer-sys-btn')?.addEventListener('click', () => openSettingsHub('system'));
}

function closePopovers() {
  els.settingsDropdown.classList.add('hidden');
  els.settingsMenuBtn.setAttribute('aria-expanded', 'false');
  els.layoutDropdown.classList.add('hidden');
  els.layoutMenuBtn.setAttribute('aria-expanded', 'false');
  els.sortPopover.classList.add('hidden');
  els.sortByBtn.setAttribute('aria-expanded', 'false');
  els.searchDropdown.classList.add('hidden');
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
    updateDensityUI();
    applyUiScale();
  } else {
    els.loadingScreen.classList.remove('hidden');
  }
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (reconnectTickTimer) {
    clearInterval(reconnectTickTimer);
    reconnectTickTimer = null;
  }
}

function updateReconnectProgressUI() {
  const isOffline = state.syncStatus === 'offline';
  const isResyncing = state.syncStatus === 'resyncing';
  const metaText = isResyncing
    ? state.reconnectStep || 'Kapcsolat helyreállt — adatok letöltése…'
    : isOffline
      ? `Próba #${Math.max(1, state.reconnectAttempt)} · Újrapróbálás ${state.reconnectCountdownSec} mp múlva${state.reconnectStep ? ` · ${state.reconnectStep}` : ''}`
      : '';
  const pct = isResyncing
    ? 100
    : reconnectDelayTotalSec > 0
      ? Math.max(0, Math.min(100, Math.round(((reconnectDelayTotalSec - state.reconnectCountdownSec) / reconnectDelayTotalSec) * 100)))
      : 0;

  for (const pair of [
    { meta: els.recordsReconnectMeta, wrap: els.recordsReconnectProgress, bar: els.recordsReconnectBar },
    { meta: els.trashReconnectMeta, wrap: els.trashReconnectProgress, bar: els.trashReconnectBar },
  ]) {
    if (!pair.meta || !pair.wrap || !pair.bar) continue;
    pair.meta.classList.toggle('hidden', !metaText);
    pair.meta.textContent = metaText;
    pair.wrap.classList.toggle('hidden', !isOffline && !isResyncing);
    pair.bar.style.width = `${pct}%`;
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
  const offline = state.isOfflineReadOnly;
  const roTitle = state.isAccountReadOnly
    ? 'Csak olvasható fiókkal a módosítás nem engedélyezett'
    : 'Offline / újraszinkronizálás alatt a módosítás le van tiltva';

  els.addRecordBtn.disabled = ro || state.fields.length === 0;
  els.addRecordBtn.title = ro ? roTitle : state.fields.length === 0 ? 'Előbb hozzon létre legalább egy mezőt' : 'Új sor (N)';
  els.pasteExcelBtn.disabled = ro || state.fields.length === 0;
  els.emptyAddRecordBtn.disabled = ro;
  els.manageFieldsBtn.disabled = ro;
  els.emptyCreateFieldBtn.disabled = ro;
  els.boardQuickSetupBtn.disabled = ro;
  els.boardOpenFieldsBtn.disabled = ro;
  els.boardAddColumnBtn.disabled = ro;
  els.emptyTrashBtn.disabled = ro || (state.trashItems.length === 0 && state.trashChanges.length === 0);

  // Settings menu remains usable for read-only accounts (logout, exports, QR, snapshots, logs, version).
  els.settingsMenuBtn.disabled = offline;
  els.menuRenameApp.disabled = ro;
  els.menuManageAuth.disabled = ro;
  els.menuImportJson.disabled = ro;
  els.menuExportXlsx.disabled = offline;
  els.menuExportCsv.disabled = offline;
  els.menuBackupJson.disabled = offline;
  els.menuNetworkInfo.disabled = offline;
  els.menuSupportBundle.disabled = offline;
  els.menuSystemSettings.disabled = offline;
  els.menuSnapshots.disabled = offline;
  els.menuLogs.disabled = offline;
  els.menuLogout.disabled = offline;

  els.bulkEditBtn.disabled = ro;
  els.bulkDuplicateBtn.disabled = ro;
  els.bulkDeleteBtn.disabled = ro;

  els.recordsTbody.querySelectorAll('[data-row-edit], [data-row-delete], [data-row-duplicate]').forEach((btn) => {
    btn.disabled = ro;
  });
  els.trashTbody.querySelectorAll('[data-restore-id]').forEach((btn) => {
    btn.disabled = ro;
  });
  els.trashChangesTbody.querySelectorAll('[data-revert-change-id]').forEach((btn) => {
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

  updateReconnectProgressUI();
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
  clearSelectedIds();
  if (clearCache) {
    clearSnapshot();
  }
  state.authStatus.authenticated = false;
  state.fields = [];
  state.records = [];
  state.trashItems = [];
  state.trashChanges = [];
  state.trashCount = 0;
  state.changesCount = 0;
  state.trashLoaded = false;
  state.presence = { online: [], editing: [] };
  setSyncState('connecting');
  updateSyncStatusUI();
  setPartyState(null, []);
  updatePartyUI();
  renderLiveEditingBar();
  state.authBannerMessage = message;
  if (state.authStatus.initialized) {
    showScreen('login');
  } else {
    showScreen('setup');
  }
}

function scheduleReconnectProbe() {
  if (reconnectTimer) return;
  state.reconnectAttempt = (state.reconnectAttempt || 0) + 1;
  const delays = [3, 5, 8, 10];
  const delaySec = delays[Math.min(state.reconnectAttempt - 1, delays.length - 1)];
  reconnectDelayTotalSec = delaySec;
  state.reconnectCountdownSec = delaySec;
  state.reconnectStep = 'Várakozás a szerver válaszára';
  updateReconnectProgressUI();

  reconnectTickTimer = setInterval(() => {
    if (state.syncStatus !== 'offline') {
      clearReconnectTimer();
      return;
    }
    state.reconnectCountdownSec = Math.max(0, state.reconnectCountdownSec - 1);
    updateReconnectProgressUI();
  }, 1000);

  reconnectTimer = setTimeout(async () => {
    clearReconnectTimer();
    if (!state.authStatus.authenticated || state.syncStatus !== 'offline') return;
    await probeReconnect();
  }, delaySec * 1000);
}

async function probeReconnect() {
  if (probeInFlight || !state.authStatus.authenticated || state.syncStatus !== 'offline') return;
  probeInFlight = true;
  state.reconnectStep = 'Kapcsolat ellenőrzése…';
  updateReconnectProgressUI();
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
    state.reconnectStep = 'A szerver még nem elérhető';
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
  state.reconnectStep = 'Munkamenet ellenőrzése…';
  setSyncState('resyncing');
  updateSyncStatusUI();
  renderWorkspace();

  try {
    const status = await api.authStatus();
    if (seq !== resyncSeq) return;
    state.authStatus = status;
    captureServerMeta(status);
    if (!status.initialized || !status.authenticated) {
      forceLogoutToLogin('A munkamenet lejárt. Kérjük, jelentkezzen be újra.');
      return;
    }
    state.reconnectStep = 'Adatok és időbélyegek frissítése…';
    updateReconnectProgressUI();
    await loadAllData();
    if (seq !== resyncSeq) return;
    state.reconnectAttempt = 0;
    state.reconnectCountdownSec = 0;
    state.reconnectStep = '';
    setSyncState('connected');
    updateSyncStatusUI();
    renderWorkspace();
    if (ensureRealtime || !disconnectEvents) {
      connectRealtime();
    }
    showToast('A kapcsolat helyreállt, az adatok frissültek.', 'success');
  } catch (err) {
    if (seq !== resyncSeq || err.status === 401) return;
    state.reconnectStep = 'Újraszinkronizálás sikertelen';
    setSyncState('offline');
    updateSyncStatusUI();
    renderWorkspace();
    scheduleReconnectProbe();
  }
}

function setSyncStatus(status, meta = {}) {
  const prevStatus = state.syncStatus;

  if (status === 'connected') {
    if (meta?.presence) {
      state.presence = meta.presence;
      updatePartyUI();
      renderLiveEditingBar();
    }
    if (meta?.update) {
      state.updateInfo = meta.update;
      renderBanners();
      renderFooter();
    }
    if (prevStatus === 'resyncing') return;
    if (prevStatus === 'offline') {
      clearReconnectTimer();
      resyncAfterReconnect({ ensureRealtime: false });
      return;
    }
    if (prevStatus === 'connected') return;
    clearReconnectTimer();
    state.reconnectAttempt = 0;
    state.reconnectCountdownSec = 0;
    state.reconnectStep = '';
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
    if (prevStatus === 'offline' || prevStatus === 'resyncing' || prevStatus === 'connected') return;
    setSyncState('connecting');
    updateSyncStatusUI();
  }
}

function getFilteredRecords() {
  const parsed = parseSearchQuery(state.searchQuery);
  const hasFilter = parsed.hasAny || state.creatorFilter !== 'all';
  const filtered = state.records.filter((r) =>
    recordMatchesQuery(r, state.fields, parsed, state.creatorFilter, state.currentParty),
  );
  return { filtered, parsed, hasFilter };
}

function renderSearchDropdown() {
  const syntaxChips = [
    { label: 'status:', val: 'status:' },
    { label: 'letrehozta:', val: 'letrehozta:' },
    { label: '-kizárás', val: '-' },
    { label: 'szám>=10', val: '>=10' },
  ];
  const fieldChips = state.fields.slice(0, 6).map((f) => ({
    label: `${f.name}:`,
    val: `${normalizeText(f.name).replace(/\s+/g, '')}:`,
  }));

  const histRows = (state.searchHistory || [])
    .map(
      (q) => `
      <div class="search-dd-row">
        <button type="button" class="search-dd-item" data-hist-apply="${escapeHtml(q)}">${escapeHtml(q)}</button>
        <button type="button" class="icon-btn-sm" data-hist-del="${escapeHtml(q)}" title="Törlés az előzményekből">×</button>
      </div>`,
    )
    .join('');

  els.searchDropdown.innerHTML = `
    <div class="search-dd-section">
      <div class="search-dd-head"><span>Szűrőszintaxis</span></div>
      <div class="search-dd-chips">
        ${[...syntaxChips, ...fieldChips]
          .map((c) => `<button type="button" class="pill-btn" data-syntax-ins="${escapeHtml(c.val)}">${escapeHtml(c.label)}</button>`)
          .join('')}
      </div>
    </div>
    ${
      state.searchHistory.length > 0
        ? `<div class="search-dd-section">
            <div class="search-dd-head">
              <span>Előzmények</span>
              <button type="button" class="footer-link-btn" id="search-hist-clear-btn">Összes törlése</button>
            </div>
            ${histRows}
          </div>`
        : ''
    }
  `;

  els.searchDropdown.querySelectorAll('[data-syntax-ins]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const val = btn.dataset.syntaxIns;
      const cur = els.searchInput.value;
      const next = cur && !cur.endsWith(' ') ? `${cur} ${val}` : `${cur}${val}`;
      els.searchInput.value = next;
      setSearchQuery(next);
      els.searchInput.focus();
      renderRecordsSection();
    });
  });
  els.searchDropdown.querySelectorAll('[data-hist-apply]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const q = btn.dataset.histApply;
      els.searchInput.value = q;
      setSearchQuery(q);
      addSearchHistory(q);
      els.searchDropdown.classList.add('hidden');
      renderRecordsSection();
    });
  });
  els.searchDropdown.querySelectorAll('[data-hist-del]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      removeSearchHistory(btn.dataset.histDel);
      renderSearchDropdown();
    });
  });
  els.searchDropdown.querySelector('#search-hist-clear-btn')?.addEventListener('mousedown', (e) => {
    e.preventDefault();
    clearSearchHistory();
    renderSearchDropdown();
  });
}

function renderSavedFiltersBar() {
  const filters = state.savedFilters || [];
  const hasQuery = Boolean(state.searchQuery.trim() || state.creatorFilter !== 'all');
  const showBar = filters.length > 0 || (hasQuery && !state.isReadOnly);
  els.savedFiltersBar.classList.toggle('hidden', !showBar);
  els.saveFilterBtn.classList.toggle('hidden', !hasQuery || state.isReadOnly);

  els.savedFiltersList.innerHTML = filters
    .map((f) => {
      const active = f.query === state.searchQuery && (f.creatorFilter || 'all') === state.creatorFilter;
      return `
        <span class="saved-filter-chip${active ? ' active' : ''}">
          <button type="button" data-sf-apply="${escapeHtml(f.id)}">${escapeHtml(f.name)}</button>
          ${!state.isReadOnly ? `<button type="button" class="sf-del" data-sf-del="${escapeHtml(f.id)}" title="Mentett szűrő törlése">×</button>` : ''}
        </span>
      `;
    })
    .join('');

  els.savedFiltersList.querySelectorAll('[data-sf-apply]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const f = filters.find((x) => x.id === btn.dataset.sfApply);
      if (!f) return;
      els.searchInput.value = f.query || '';
      setSearchQuery(f.query || '');
      setCreatorFilter(f.creatorFilter || 'all');
      if (f.sortKey) setSortConfig(f.sortKey, f.sortDir || 'asc');
      renderWorkspace();
    });
  });
  els.savedFiltersList.querySelectorAll('[data-sf-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.deleteSavedFilter(btn.dataset.sfDel);
        state.savedFilters = state.savedFilters.filter((x) => x.id !== btn.dataset.sfDel);
        renderSavedFiltersBar();
        showToast('Mentett szűrő eltávolítva.', 'success');
      } catch (err) {
        reportError('Szűrő törlési hiba', err, 'delete_filter');
      }
    });
  });
}

function renderBulkBar() {
  // Prune any selected IDs that no longer exist.
  const validIds = new Set(state.records.map((r) => r.id));
  for (const id of [...state.selectedIds]) {
    if (!validIds.has(id)) state.selectedIds.delete(id);
  }
  const count = state.selectedIds.size;
  els.bulkActionBar.classList.toggle('hidden', count === 0 || state.view === 'trash');
  els.bulkCountLabel.textContent = `${count} elem kijelölve`;
}

function renderCrossViewNotice(parsed) {
  if (!parsed || !parsed.hasAny) {
    els.crossViewSearchBanner.classList.add('hidden');
    return;
  }
  const cross = countCrossViewMatches({
    records: state.records,
    trashItems: state.trashItems,
    trashChanges: state.trashChanges,
    fields: state.fields,
    parsed,
    creatorFilter: state.creatorFilter,
    currentParty: state.currentParty,
    view: state.view,
    boardField: currentBoardField,
    isCollapsed: isColumnCollapsed,
  });

  const parts = [];
  if (state.view !== 'trash' && cross.trashMatches > 0) {
    parts.push(`<strong>${cross.trashMatches}</strong> találat a Lomtárban / változásnaplóban is.`);
  }
  if (state.view === 'board' && cross.collapsedMatches.length > 0) {
    parts.push(
      'Összecsukott oszlopokban: ' +
        cross.collapsedMatches.map((c) => `<strong>${escapeHtml(c.label)}</strong> (${c.count})`).join(', '),
    );
  }
  if (parts.length === 0) {
    els.crossViewSearchBanner.classList.add('hidden');
    return;
  }
  els.crossViewSearchBanner.classList.remove('hidden');
  els.crossViewSearchBanner.innerHTML = `<div class="notice-bar-body"><span>🔎 További találatok (nem ugrottunk át): ${parts.join(' · ')}</span></div>`;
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

function renderCell(field, value, searchTerms) {
  const hl = evaluateFieldHighlight(field, value);
  if (field.type === 'boolean') {
    const yes = Boolean(value);
    const cls = hl ? `hl-chip-${hl.color}` : yes ? 'yes' : '';
    return `<td><span class="bool-chip ${cls}"${hl?.label ? ` title="${escapeHtml(hl.label)}"` : ''}>${yes ? 'Igen' : 'Nem'}</span></td>`;
  }
  if (value === null || value === undefined || value === '') {
    return `<td class="cell-empty">—</td>`;
  }
  const formatted = formatFieldDisplay(field, value);
  const contentHtml = highlightHtml(formatted, searchTerms);
  const titleAttr = hl?.label ? ` title="${escapeHtml(hl.label)}"` : '';

  if (field.type === 'select') {
    const tone = optionToneClass(field, value);
    const hlCls = hl ? ` hl-chip-${hl.color}` : '';
    return `<td><span class="status-chip ${tone}${hlCls}"${titleAttr}>${contentHtml}</span></td>`;
  }
  const wrapped = hl ? `<span class="hl-cell-badge hl-chip-${hl.color}"${titleAttr}>${contentHtml}</span>` : contentHtml;
  if (field.type === 'number' || field.type === 'formula') {
    return `<td class="cell-number">${wrapped}</td>`;
  }
  if (field.type === 'date') {
    return `<td class="cell-date">${wrapped}</td>`;
  }
  if (field.type === 'textarea') {
    return `<td class="cell-multiline">${wrapped}</td>`;
  }
  return `<td>${wrapped}</td>`;
}

function renderRecordsSection() {
  const fieldCount = state.fields.length;
  const totalCount = state.records.length;
  const { filtered, parsed, hasFilter } = getFilteredRecords();

  els.searchWrap.classList.toggle('hidden', fieldCount === 0);
  els.searchClearBtn.classList.toggle('hidden', !state.searchQuery);
  els.creatorFilterGroup.classList.toggle('hidden', fieldCount === 0 || !state.currentParty);
  els.creatorFilterGroup.querySelectorAll('[data-creator]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.creator === state.creatorFilter);
  });

  renderSavedFiltersBar();
  renderBulkBar();

  els.boardSortModeBtn.textContent = state.boardSortMode === 'manual' ? 'Kézi sorrend' : 'Automatikus rendezés';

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
      boardSortMode: state.boardSortMode,
      selectedIds: state.selectedIds,
      searchTerms: parsed.terms,
      isCollapsed: isColumnCollapsed,
      getColumnLimit,
      readOnly: state.isReadOnly,
      callbacks: {
        onToggleCollapse: (fieldId, colKey) => {
          toggleCollapsedColumn(fieldId, colKey);
          renderRecordsSection();
        },
        onChangeColumnLimit: (fieldId, colKey, limit) => {
          setColumnLimit(fieldId, colKey, limit);
          renderRecordsSection();
        },
        onEditWipLimit: (field, colKey) => openWipLimitModal(field, colKey),
        onWipWarning: (warnings) => {
          latestWipWarnings = Array.isArray(warnings) ? warnings : [];
          renderBanners();
        },
        onToggleSelect: (id) => {
          toggleSelectedId(id);
          renderBulkBar();
          renderRecordsSection();
        },
        onAddCardToColumn: (field, optionVal) => {
          openAddRecord({ [field.id]: optionVal });
        },
        onCopyCard: async (rec) => {
          try {
            await copyRecordsToClipboard([rec], state.fields);
            showToast('Kártya adatai másolva (Excelbe beilleszthető).', 'success');
          } catch (err) {
            reportError('Másolási hiba', err, 'copy_card');
          }
        },
        onDuplicateCard: (rec) => {
          openAddRecord({ ...rec.values }, 'Kártya duplikálása — módosítsa és mentse');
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
            } else {
              reportError('Áthelyezési hiba', err, 'move_card');
            }
          }
        },
        onReorderColumnCards: async (field, colKey, orderedIds) => {
          try {
            await api.reorderRecords(field.id, colKey, orderedIds);
            await loadActiveData();
          } catch (err) {
            reportError('Sorrend mentési hiba', err, 'reorder_cards');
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
              showToast(moved > 0 ? `Oszlop átnevezve (${moved} kártya frissítve).` : 'Oszlop átnevezve.', 'success');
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
            reportError('Oszlopsorrend hiba', err, 'reorder_column');
          }
        },
        onDeleteColumn: (field, colName, cardCount) => {
          openDeleteColumnModal({
            columnName: colName,
            cardCount,
            onConfirm: async () => {
              const nextOpts = (field.options || []).filter((o) => o !== colName);
              await api.updateFieldOptions(field.id, { options: nextOpts, clearRemoved: true });
              await loadActiveData();
              showToast('Oszlop eltávolítva.', 'success');
            },
          });
        },
      },
    });
    currentBoardField = result.boardField;
    latestWipWarnings = result.wipWarnings || [];
    updateRecordsMetaText(result.boardField, filtered.length, totalCount, fieldCount, hasFilter);
    renderCrossViewNotice(parsed);
    renderBanners();
    return;
  }

  // Table view
  latestWipWarnings = [];
  updateRecordsMetaText(null, filtered.length, totalCount, fieldCount, hasFilter);
  els.boardContainer.classList.add('hidden');
  els.recordsCard.classList.remove('hidden');

  els.recordsEmptyFields.classList.add('hidden');
  els.recordsEmptyRows.classList.add('hidden');
  els.recordsEmptySearch.classList.add('hidden');
  els.recordsTableWrap.classList.add('hidden');

  renderCrossViewNotice(parsed);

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

  const sorted = sortRecords(filtered, state.fields, state.sortConfig);
  const allVisibleSelected = sorted.length > 0 && sorted.every((r) => state.selectedIds.has(r.id));

  const headerCells = state.fields
    .map((f) => {
      const isSorted = state.sortConfig.key === f.id;
      const indicator = isSorted ? (state.sortConfig.dir === 'asc' ? '↑' : '↓') : '';
      const fTag = f.type === 'formula' ? '<span class="formula-tag" title="Automatikus képlet">fx</span>' : '';
      return `
        <th>
          <button type="button" class="th-sort-btn${isSorted ? ' active' : ''}" data-header-sort="${escapeHtml(f.id)}">
            <span>${escapeHtml(f.name)}</span>
            ${fTag}
            ${indicator ? `<span class="sort-indicator" aria-hidden="true">${indicator}</span>` : ''}
          </button>
        </th>
      `;
    })
    .join('');

  els.recordsThead.innerHTML = `
    <tr>
      <th class="checkbox-col">
        <input id="select-all-visible-cb" type="checkbox" class="row-checkbox" aria-label="Összes látható sor kijelölése"${allVisibleSelected ? ' checked' : ''}>
      </th>
      ${headerCells}
      <th class="actions-col">Műveletek</th>
    </tr>
  `;
  els.recordsThead.querySelector('#select-all-visible-cb')?.addEventListener('change', (e) => {
    const next = new Set(state.selectedIds);
    if (e.target.checked) {
      for (const r of sorted) next.add(r.id);
    } else {
      for (const r of sorted) next.delete(r.id);
    }
    setSelectedIds(next);
    renderBulkBar();
    renderRecordsSection();
  });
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

  const recordById = new Map(sorted.map((r) => [r.id, r]));

  els.recordsTbody.innerHTML = sorted
    .map((rec) => {
      const isSelected = state.selectedIds.has(rec.id);
      let rowTone = '';
      for (const f of state.fields) {
        const hl = evaluateFieldHighlight(f, rec.values?.[f.id]);
        if (hl?.color === 'red') {
          rowTone = ' hl-row-red';
          break;
        }
        if (hl?.color === 'amber' && !rowTone) {
          rowTone = ' hl-row-amber';
        }
      }
      const tds = state.fields.map((f) => renderCell(f, rec.values?.[f.id], parsed.terms)).join('');
      const disabledAttr = state.isReadOnly ? ' disabled' : '';
      return `
        <tr class="${isSelected ? 'is-selected' : ''}${rowTone}" data-record-id="${escapeHtml(rec.id)}">
          <td class="checkbox-col">
            <input type="checkbox" class="row-checkbox" data-row-select="${escapeHtml(rec.id)}" aria-label="Sor kijelölése"${isSelected ? ' checked' : ''}>
          </td>
          ${tds}
          <td class="actions-col">
            <div class="row-actions">
              <button type="button" class="icon-btn-sm" data-row-copy="${escapeHtml(rec.id)}" title="Másolás Excelbe">⧉</button>
              <button type="button" class="icon-btn-sm" data-row-duplicate="${escapeHtml(rec.id)}" title="Duplikálás (szerkesztéssel)"${disabledAttr}>+</button>
              <button type="button" class="btn btn-ghost btn-sm" data-row-edit="${escapeHtml(rec.id)}"${disabledAttr}>Szerkesztés</button>
              <button type="button" class="btn btn-danger-ghost btn-sm" data-row-delete="${escapeHtml(rec.id)}"${disabledAttr}>Törlés</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  els.recordsTbody.querySelectorAll('[data-row-select]').forEach((cb) => {
    cb.addEventListener('change', () => {
      toggleSelectedId(cb.dataset.rowSelect);
      renderBulkBar();
      renderRecordsSection();
    });
  });
  els.recordsTbody.querySelectorAll('[data-row-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rec = recordById.get(btn.dataset.rowCopy);
      if (!rec) return;
      try {
        await copyRecordsToClipboard([rec], state.fields);
        showToast('Sor adatai másolva (Excelbe beilleszthető).', 'success');
      } catch (err) {
        reportError('Másolási hiba', err, 'copy_row');
      }
    });
  });
  els.recordsTbody.querySelectorAll('[data-row-duplicate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.isReadOnly) return;
      const rec = recordById.get(btn.dataset.rowDuplicate);
      if (rec) openAddRecord({ ...rec.values }, 'Sor duplikálása — módosítsa és mentse');
    });
  });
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
      if (state.isReadOnly || e.target.closest('button, input, label')) return;
      const rec = recordById.get(tr.dataset.recordId);
      if (rec) openEditRecord(rec);
    });
  });
}

function renderTrashView() {
  const isChanges = state.trashTab === 'changes';
  els.trashTabDeleted.classList.toggle('active', !isChanges);
  els.trashTabDeleted.setAttribute('aria-selected', String(!isChanges));
  els.trashTabDeleted.textContent = `Törölt sorok (${state.trashItems.length})`;
  els.trashTabChanges.classList.toggle('active', isChanges);
  els.trashTabChanges.setAttribute('aria-selected', String(isChanges));
  els.trashTabChanges.textContent = `Módosítások (${state.trashChanges.length})`;

  // Populate actor filter options preserving selection
  const actors = new Set();
  for (const it of state.trashItems) if (it.deletedBy) actors.add(it.deletedBy);
  for (const ch of state.trashChanges) if (ch.changedBy) actors.add(ch.changedBy);
  const curActor = state.trashActor;
  els.trashActorSelect.innerHTML =
    '<option value="">Minden fél</option>' +
    [...actors]
      .sort()
      .map((a) => `<option value="${escapeHtml(a)}"${a === curActor ? ' selected' : ''}>${escapeHtml(a)}</option>`)
      .join('');
  els.trashSearchInput.value = state.trashSearch;
  els.trashSortSelect.value = state.trashSort;

  const parsed = parseSearchQuery(state.trashSearch);
  els.trashEmpty.classList.add('hidden');
  els.trashTableWrap.classList.add('hidden');
  els.trashChangesWrap.classList.add('hidden');
  const disabledAttr = state.isReadOnly ? ' disabled' : '';

  if (isChanges) {
    const filtered = sortTrashItems(
      state.trashChanges.filter((ch) => trashItemMatchesQuery(ch, parsed, state.trashActor)),
      state.trashSort,
    );
    if (filtered.length === 0) {
      els.trashEmpty.classList.remove('hidden');
      return;
    }
    els.trashChangesWrap.classList.remove('hidden');
    els.trashChangesTbody.innerHTML = filtered
      .map((ch) => {
        const diffHtml = (ch.changes || [])
          .map((c) => {
            const oldS = c.oldValue === null || c.oldValue === undefined || c.oldValue === '' ? 'üres' : String(c.oldValue);
            const newS = c.newValue === null || c.newValue === undefined || c.newValue === '' ? 'üres' : String(c.newValue);
            return `<span class="diff-chip"><strong>${escapeHtml(c.fieldName)}:</strong> <span class="diff-old">${escapeHtml(oldS)}</span> → <span class="diff-new">${escapeHtml(newS)}</span></span>`;
          })
          .join('');
        return `
          <tr>
            <td class="cell-date">
              ${escapeHtml(formatDateTimeHu(ch.changedAt))}
              ${ch.changedBy ? `<span class="trash-actor-meta">${escapeHtml(ch.changedBy)}</span>` : ''}
            </td>
            <td><strong>${escapeHtml(ch.recordLabel || ch.recordId)}</strong></td>
            <td><div class="trash-details">${diffHtml || '<span class="cell-empty">—</span>'}</div></td>
            <td class="actions-col">
              <button type="button" class="btn btn-secondary btn-sm" data-revert-change-id="${escapeHtml(ch.id)}"${disabledAttr}>Visszavonás</button>
            </td>
          </tr>
        `;
      })
      .join('');

    els.trashChangesTbody.querySelectorAll('[data-revert-change-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (state.isReadOnly) return;
        btn.disabled = true;
        try {
          await api.revertChange(btn.dataset.revertChangeId);
          await loadAllData();
          showToast('A mezőváltozás visszaállítva.', 'success');
        } catch (err) {
          if (err.isNetworkError) setSyncStatus('offline');
          else reportError('Visszavonási hiba', err, 'revert_change');
          btn.disabled = state.isReadOnly;
        }
      });
    });
    return;
  }

  const filtered = sortTrashItems(
    state.trashItems.filter((item) => trashItemMatchesQuery(item, parsed, state.trashActor)),
    state.trashSort,
  );
  if (filtered.length === 0) {
    els.trashEmpty.classList.remove('hidden');
    return;
  }

  els.trashTableWrap.classList.remove('hidden');
  els.trashTbody.innerHTML = filtered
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
          if (meta.type === 'number' || meta.type === 'formula') display = formatNumberHu(val);
          if (meta.type === 'date') display = formatDateHu(val);
          return `<span class="trash-kv"><strong>${escapeHtml(meta.name)}:</strong> ${highlightHtml(display, parsed.terms)}</span>`;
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
        if (err.isNetworkError) setSyncStatus('offline');
        else reportError('Visszaállítási hiba', err, 'restore_trash');
        btn.disabled = state.isReadOnly;
      }
    });
  });
}

function renderWorkspace() {
  els.trashCountBadge.textContent = String(state.trashCount + state.trashChanges.length);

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
  updateDensityUI();
  renderLiveEditingBar();
  renderSortPopover();
  if (isTrash) {
    renderTrashView();
    renderCrossViewNotice(null);
  } else {
    renderRecordsSection();
  }
  renderBanners();
  renderFooter();
  applyReadOnlyControls();
  fieldsManagerHandle?.refresh();
}

function restoreSavedScrollPositions() {
  const sp = state.scrollPositions || {};
  requestAnimationFrame(() => {
    if (sp.windowY) window.scrollTo(0, sp.windowY);
    if (els.recordsTableWrap && (sp.tableTop || sp.tableLeft)) {
      els.recordsTableWrap.scrollTop = sp.tableTop || 0;
      els.recordsTableWrap.scrollLeft = sp.tableLeft || 0;
    }
    if (els.boardColumns && sp.boardLeft) {
      els.boardColumns.scrollLeft = sp.boardLeft;
    }
  });
}

function scheduleScrollSave() {
  if (scrollSaveTimer) clearTimeout(scrollSaveTimer);
  scrollSaveTimer = setTimeout(() => {
    saveScrollPositions({
      windowY: Math.round(window.scrollY || 0),
      tableTop: Math.round(els.recordsTableWrap?.scrollTop || 0),
      tableLeft: Math.round(els.recordsTableWrap?.scrollLeft || 0),
      boardLeft: Math.round(els.boardColumns?.scrollLeft || 0),
    });
  }, 220);
}

async function refreshHealthForFooter() {
  if (state.isOfflineReadOnly || !state.authStatus.authenticated) return;
  try {
    const h = await api.getSystemHealth();
    lastHealthSummary = h;
    if (Array.isArray(h?.resources?.warnings)) state.systemWarnings = h.resources.warnings;
    renderBanners();
    renderFooter();
  } catch {
    // ignore background footer refresh errors
  }
}

function buildSnapshotSvg(view) {
  const width = 640;
  const height = 340;
  const fields = state.fields.slice(0, 6);
  const recs = state.records.slice(0, 8);
  const bg = '#f6f8fa';
  const card = '#ffffff';
  const accent = '#166f89';
  const ink = '#1e293b';
  const muted = '#64748b';
  const line = '#e2e8f0';

  if (view === 'board') {
    const selectField = state.fields.find((f) => f.type === 'select');
    const cols = selectField ? (selectField.options || []).slice(0, 4) : ['Beérkezett', 'Folyamatban', 'Kész'];
    const colW = Math.floor((width - 32 - (cols.length - 1) * 10) / Math.max(1, cols.length));
    let body = '';
    cols.forEach((c, idx) => {
      const x = 16 + idx * (colW + 10);
      body += `<rect x="${x}" y="50" width="${colW}" height="270" rx="8" fill="#eef2f6" stroke="${line}"/>`;
      body += `<text x="${x + 10}" y="72" font-family="Segoe UI, Arial, sans-serif" font-size="12" font-weight="700" fill="${ink}">${escapeHtml(String(c).slice(0, 18))}</text>`;
      const items = selectField
        ? state.records.filter((r) => String(r.values?.[selectField.id] ?? '') === c).slice(0, 5)
        : [];
      items.forEach((r, ri) => {
        const cy = 84 + ri * 44;
        const label = fields[0] ? formatFieldDisplay(fields[0], r.values?.[fields[0].id]) : r.id;
        body += `<rect x="${x + 8}" y="${cy}" width="${colW - 16}" height="36" rx="6" fill="${card}" stroke="${line}"/>`;
        body += `<text x="${x + 16}" y="${cy + 22}" font-family="Segoe UI, Arial, sans-serif" font-size="11" fill="${ink}">${escapeHtml(String(label || '—').slice(0, 20))}</text>`;
      });
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="${bg}"/><text x="16" y="30" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="700" fill="${accent}">${escapeHtml(state.appName || 'WebDB')} — Folyamat</text>${body}</svg>`;
  }

  const colW = Math.floor((width - 32) / Math.max(1, fields.length || 1));
  let grid = `<rect x="16" y="50" width="${width - 32}" height="28" rx="6" fill="#e6f2f6"/>`;
  fields.forEach((f, i) => {
    grid += `<text x="${24 + i * colW}" y="69" font-family="Segoe UI, Arial, sans-serif" font-size="11" font-weight="700" fill="${accent}">${escapeHtml(f.name.slice(0, 14))}</text>`;
  });
  recs.forEach((r, ri) => {
    const ry = 78 + ri * 30;
    grid += `<rect x="16" y="${ry}" width="${width - 32}" height="30" fill="${ri % 2 ? '#fafbfc' : card}" stroke="${line}"/>`;
    fields.forEach((f, i) => {
      const txt = formatFieldDisplay(f, r.values?.[f.id]) || '—';
      grid += `<text x="${24 + i * colW}" y="${ry + 19}" font-family="Segoe UI, Arial, sans-serif" font-size="10.5" fill="${muted}">${escapeHtml(txt.slice(0, 16))}</text>`;
    });
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="${bg}"/><text x="16" y="30" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="700" fill="${accent}">${escapeHtml(state.appName || 'WebDB')} — Táblázat (${state.records.length} sor)</text>${grid}</svg>`;
}

async function ensureLatestSnapshotPreviews() {
  if (state.isOfflineReadOnly || !state.authStatus.authenticated) return;
  try {
    const summary = await api.listSnapshots();
    const newest = summary?.snapshots?.[0];
    if (!newest || snapshotPreviewChecked.has(newest.name)) return;
    snapshotPreviewChecked.add(newest.name);
    if (!newest.hasTablePreview) {
      await api.uploadSnapshotPreview(newest.name, 'table', 'image/svg+xml', buildSnapshotSvg('table'));
    }
    if (!newest.hasBoardPreview) {
      await api.uploadSnapshotPreview(newest.name, 'board', 'image/svg+xml', buildSnapshotSvg('board'));
    }
  } catch {
    // non-fatal best-effort preview generation
  }
}

async function loadActiveData() {
  const data = await api.getData();
  if (typeof data.appName === 'string') {
    setAppName(data.appName);
    updateAppNameUI();
  }
  captureServerMeta(data);
  setPartyState(data.currentParty, data.parties);
  state.fields = data.fields || [];
  state.records = data.records || [];
  state.savedFilters = Array.isArray(data.savedFilters) ? data.savedFilters : [];
  state.trashCount = Number(data.trashCount || 0);
  state.changesCount = Number(data.changesCount || 0);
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
  state.trashChanges = data.changes || [];
  state.trashCount = Number(data.count ?? state.trashItems.length);
  state.changesCount = Number(data.changesCount ?? state.trashChanges.length);
  state.trashLoaded = true;
  saveSnapshot();
  renderWorkspace();
}

async function loadAllData() {
  const [data, trash] = await Promise.all([api.getData(), api.getTrash()]);
  if (typeof data.appName === 'string') {
    setAppName(data.appName);
  }
  captureServerMeta(data);
  setPartyState(data.currentParty, data.parties);
  state.fields = data.fields || [];
  state.records = data.records || [];
  state.savedFilters = Array.isArray(data.savedFilters) ? data.savedFilters : [];
  state.trashItems = trash.items || [];
  state.trashChanges = trash.changes || [];
  state.trashCount = Number(trash.count ?? data.trashCount ?? state.trashItems.length);
  state.changesCount = Number(trash.changesCount ?? data.changesCount ?? state.trashChanges.length);
  state.trashLoaded = true;
  saveSnapshot();
  resetSortIfFieldMissing();
  updateAppNameUI();
  updatePartyUI();
  renderWorkspace();
}

function sendEditingHeartbeat(editing, recordId = '', targetLabel = '') {
  if (state.isOfflineReadOnly || !state.authStatus.authenticated) return;
  api.setEditing({ active: Boolean(editing), targetType: 'record', targetId: recordId || '', targetLabel: targetLabel || '' }).catch(() => {});
}

function openAddRecord(initialValues = null, titleOverride = '') {
  if (state.isReadOnly) return;
  if (state.fields.length === 0) {
    openFieldsManager();
    return;
  }
  openRecordModal({
    fields: state.fields,
    initialValues,
    existingRecords: state.records,
    titleOverride,
    draftKey: 'new',
    onEditingChange: (active) => sendEditingHeartbeat(active, '', titleOverride || 'Új sor'),
    onSubmit: async (values) => {
      const res = await api.createRecord(values);
      clearRecordDraft();
      await loadActiveData();
      showToast('Új sor sikeresen hozzáadva.', 'success');
      return res?.record;
    },
    onMergeWithRecord: async (existingRec, mergedValues) => {
      await api.updateRecord(existingRec.id, mergedValues, existingRec.updatedAt);
      clearRecordDraft();
      await loadActiveData();
      showToast('A két bejegyzés sikeresen összevonva.', 'success');
    },
    onIgnoreDuplicate: async (targetId, matchedIds) => {
      try {
        await api.ignoreDuplicates(targetId, matchedIds);
        await loadActiveData();
      } catch {
        // non-fatal
      }
    },
  });
}

function openEditRecord(record) {
  if (state.isReadOnly) return;
  const labelField = state.fields.find((f) => f.type === 'text') || state.fields[0];
  const label = (labelField && record.values?.[labelField.id]) || record.id;
  openRecordModal({
    fields: state.fields,
    record,
    existingRecords: state.records,
    draftKey: `edit:${record.id}`,
    onEditingChange: (active) => sendEditingHeartbeat(active, record.id, String(label)),
    onSubmit: async (values, expectedUpdatedAt) => {
      const res = await api.updateRecord(record.id, values, expectedUpdatedAt);
      clearRecordDraft();
      await loadAllData();
      showToast('A sor sikeresen módosítva.', 'success');
      return res?.record || record;
    },
    onMergeWithRecord: async (existingRec, mergedValues) => {
      await api.updateRecord(existingRec.id, mergedValues, existingRec.updatedAt);
      clearRecordDraft();
      await loadAllData();
      showToast('A két bejegyzés sikeresen összevonva.', 'success');
    },
    onIgnoreDuplicate: async (targetId, matchedIds) => {
      try {
        await api.ignoreDuplicates(targetId, matchedIds);
        await loadActiveData();
      } catch {
        // non-fatal
      }
    },
    onReloadRecord: async (latest) => {
      await loadActiveData();
      const fresh = state.records.find((r) => r.id === latest.id) || latest;
      openEditRecord(fresh);
    },
    onDuplicate: (orig) => {
      closeModal();
      openAddRecord({ ...orig.values }, 'Sor duplikálása — módosítsa és mentse');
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
            if (err.isNetworkError) setSyncStatus('offline');
            else reportError('Visszaállítási hiba', err, 'undo_delete');
          }
        },
      });
    },
  });
}

function openWipLimitModal(field, colKey) {
  if (state.isReadOnly) return;
  const colLabel = colKey || 'Besorolatlan';
  const cur = Number(field.wipLimits?.[colKey] || 0);
  const dialog = openModalShell({
    id: 'modal-wip-limit',
    title: `Oszloplimit (WIP) — ${colLabel}`,
    bodyHtml: `
      <p class="muted-text">Adja meg a javasolt maximum elemszámot ehhez az oszlophoz. 0 = nincs figyelmeztetés.</p>
      <div class="form-field">
        <label for="wip-limit-input">Maximum elemek száma</label>
        <input id="wip-limit-input" type="number" min="0" max="9999" value="${cur}">
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="wip-save-btn" type="button" class="btn btn-primary">Mentés</button>
    `,
    focusSelector: '#wip-limit-input',
  });
  dialog.querySelector('#wip-save-btn')?.addEventListener('click', async () => {
    const val = Math.max(0, Math.floor(Number(dialog.querySelector('#wip-limit-input').value || 0)));
    const next = { ...(field.wipLimits || {}) };
    if (val > 0) next[colKey] = val;
    else delete next[colKey];
    try {
      await api.updateFieldWipLimits(field.id, next);
      await loadActiveData();
      closeModal();
      showToast('Oszloplimit mentve.', 'success');
    } catch (err) {
      reportError('Oszloplimit mentési hiba', err, 'wip_limit');
    }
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

function openSettingsHub(initialTab = 'version') {
  openSystemSettingsModal({
    initialTab,
    state,
    api,
    onToast: showToast,
    onReloadData: async () => {
      await loadAllData();
      await refreshHealthForFooter();
    },
    onConfigSaved: () => {
      refreshHealthForFooter();
    },
    onUpdateStatus: (v) => {
      state.updateInfo = v;
      updateBannerDismissed = false;
      renderBanners();
      renderFooter();
    },
  });
}

function openSnapshotsBrowser() {
  openSnapshotBrowserModal({
    state,
    api,
    onToast: showToast,
    onRestored: async () => {
      await loadAllData();
    },
    onConfigUpdated: () => {
      refreshHealthForFooter();
    },
  });
}

function openPasteFlow(rawText = '') {
  if (state.isReadOnly) return;
  if (state.fields.length === 0) {
    showToast('Előbb hozzon létre legalább egy mezőt a beillesztéshez.', 'error');
    return;
  }
  openPasteImportModal({
    rawText,
    fields: state.fields,
    onImport: async (items) => {
      const res = await api.bulkCreateRecords(items);
      await loadActiveData();
      showToast(`${res?.count ?? items.length} sor sikeresen beillesztve.`, 'success');
    },
  });
}

function openSaveFilterPrompt() {
  const dialog = openModalShell({
    id: 'modal-save-filter',
    title: 'Szűrő mentése',
    bodyHtml: `
      <div class="form-field">
        <label for="save-filter-name">Szűrő neve</label>
        <input id="save-filter-name" type="text" maxlength="60" placeholder="pl. Saját függőben lévők">
      </div>
      <p class="form-hint">Kifejezés: <strong>${escapeHtml(state.searchQuery || '(üres)')}</strong> · Hatókör: ${state.creatorFilter === 'mine' ? 'Saját' : state.creatorFilter === 'others' ? 'Másoké' : 'Összes'}</p>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="save-filter-confirm-btn" type="button" class="btn btn-primary">Mentés</button>
    `,
    focusSelector: '#save-filter-name',
  });
  dialog.querySelector('#save-filter-confirm-btn')?.addEventListener('click', async () => {
    const name = dialog.querySelector('#save-filter-name').value.trim();
    if (!name) {
      dialog.querySelector('#save-filter-name').focus();
      return;
    }
    try {
      const res = await api.saveFilter({
        name,
        query: state.searchQuery,
        creatorFilter: state.creatorFilter,
      });
      if (Array.isArray(res?.filters)) state.savedFilters = res.filters;
      else if (res?.filter) state.savedFilters = [...state.savedFilters, res.filter];
      closeModal();
      renderSavedFiltersBar();
      showToast('Szűrő elmentve.', 'success');
    } catch (err) {
      reportError('Szűrő mentési hiba', err, 'save_filter');
    }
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
        if (err?.isNetworkError) setSyncStatus('offline');
      }
    },
    onFieldsChanged: async () => {
      if (!state.authStatus.authenticated) return;
      try {
        await loadActiveData();
      } catch (err) {
        if (err?.isNetworkError) setSyncStatus('offline');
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
    onPresenceChanged: (payload) => {
      if (payload && typeof payload === 'object') {
        state.presence = payload.presence || payload;
        updatePartyUI();
        renderLiveEditingBar();
      }
    },
    onUpdateAvailable: (payload) => {
      state.updateInfo = payload?.update || payload;
      updateBannerDismissed = false;
      renderBanners();
      renderFooter();
    },
    onSystemWarning: (payload) => {
      if (Array.isArray(payload?.warnings)) state.systemWarnings = payload.warnings;
      else if (payload?.message) state.systemWarnings = [payload];
      warningBannerDismissed = false;
      renderBanners();
    },
    onShuttingDown: () => {
      state.draining = true;
      renderBanners();
    },
    onAuthInvalidated: (msg) => {
      forceLogoutToLogin(msg, { clearCache: true });
    },
  });
}

function showPendingStartupModals() {
  if (pendingStartupModals.alreadyRunning) {
    pendingStartupModals.alreadyRunning = false;
    openAlreadyRunningModal({
      port: Number(window.location.port) || 8080,
      onLaunchAnother: async () => {
        try {
          const r = await api.launchExtraInstance();
          showToast(r?.message || 'Új példány elindítva.', 'success');
        } catch (err) {
          reportError('Új példány indítási hiba', err, 'launch_instance');
        }
      },
    });
    return;
  }
  if (pendingStartupModals.portFallback || state.portConflict) {
    const info = pendingStartupModals.portFallback
      ? { requestedPort: pendingStartupModals.requestedPort, activePort: Number(window.location.port) || 8080 }
      : state.portConflict;
    pendingStartupModals.portFallback = false;
    state.portConflict = null;
    if (info && !state.isAccountReadOnly) {
      openPortConflictModal({
        requestedPort: info.requestedPort,
        activePort: info.activePort,
        onSavePort: async (payload) => {
          const res = await api.switchPort(payload);
          showToast(`Alapértelmezett port mentve: ${res?.port || payload.port}`, 'success');
          if (res?.switched && res?.url) {
            window.location.href = res.url;
          }
        },
      });
    }
  }
}

async function enterWorkspace() {
  state.authStatus.initialized = true;
  state.authStatus.authenticated = true;
  state.authBannerMessage = '';
  els.searchInput.value = state.searchQuery || '';
  showScreen('workspace');

  try {
    await loadAllData();
  } catch (err) {
    if (err.isNetworkError) {
      const snapshot = loadSnapshot();
      if (snapshot) applySnapshotToState(snapshot);
      setSyncStatus('offline');
      renderWorkspace();
      connectRealtime();
      return;
    }
    reportError('Adatbetöltési hiba', err, 'enter_workspace');
    return;
  }

  connectRealtime();
  restoreSavedScrollPositions();
  refreshHealthForFooter();
  setTimeout(ensureLatestSnapshotPreviews, 1800);
  setTimeout(showPendingStartupModals, 300);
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
  setSearchQuery('');
  els.searchInput.value = '';
  renderRecordsSection();
  els.searchInput.focus();
}

function bindEvents() {
  setUnauthorizedHandler((msg) => forceLogoutToLogin(msg));
  bindPasswordToggles();

  initErrorCenter({
    drawerEl: els.errorDrawer,
    onReportClientLog: (payload) => {
      if (state.isOfflineReadOnly) return;
      api.sendClientLog(payload).catch(() => {});
    },
    onDownloadSupportBundle: () => {
      api.downloadSupportBundle().catch((err) => reportError('Támogatási csomag hiba', err, 'support_bundle'));
    },
  });

  const onThemeToggle = () => {
    toggleTheme();
    updateThemeUI();
  };
  els.themeToggleBtn.addEventListener('click', onThemeToggle);
  els.setupThemeToggle.addEventListener('click', onThemeToggle);
  els.loginThemeToggle.addEventListener('click', onThemeToggle);

  els.layoutMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = els.layoutDropdown.classList.contains('hidden');
    closePopovers();
    if (opening) {
      els.layoutDropdown.classList.remove('hidden');
      els.layoutMenuBtn.setAttribute('aria-expanded', 'true');
    }
  });
  els.layoutDropdown.querySelectorAll('[data-layout-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setDensity(btn.dataset.layoutMode);
      updateDensityUI();
      closePopovers();
    });
  });

  els.zoomOutBtn.addEventListener('click', () => {
    stepUiScale(-UI_SCALE_STEP);
    applyUiScale();
  });
  els.zoomInBtn.addEventListener('click', () => {
    stepUiScale(UI_SCALE_STEP);
    applyUiScale();
  });
  els.zoomResetBtn.addEventListener('click', () => {
    setUiScale(UI_SCALE_DEFAULT);
    applyUiScale();
  });

  els.userDeviceBtn.addEventListener('click', () => {
    openDevicesModal({
      presence: state.presence,
      parties: state.parties,
      currentParty: state.currentParty,
      currentDevice: state.currentDevice,
    });
  });

  els.setupAppName.addEventListener('input', () => {
    els.setupBrandName.textContent = els.setupAppName.value.trim() || 'Új adatbázis';
  });
  els.setupParty2Enabled.addEventListener('change', () => {
    els.setupParty2Fields.classList.toggle('hidden', !els.setupParty2Enabled.checked);
  });
  els.setupParty3Enabled.addEventListener('change', () => {
    els.setupParty3Fields.classList.toggle('hidden', !els.setupParty3Enabled.checked);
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
    const party3Enabled = els.setupParty3Enabled.checked;
    const party3Name = els.setupParty3Name.value.trim() || 'Megtekintő';
    const party3Passcode = els.setupParty3Passcode.value;
    const party3Confirm = els.setupParty3Confirm.value;
    const preventSleep = els.setupPreventSleep.checked;

    const showErr = (msg, focusEl) => {
      els.setupError.textContent = msg;
      els.setupError.classList.remove('hidden');
      focusEl?.focus();
    };

    if (!appName) return showErr('Adjon meg egy nevet az adatbázisnak.', els.setupAppName);
    if (Array.from(appName).length > 80) return showErr('A név legfeljebb 80 karakter lehet.', els.setupAppName);
    if (Array.from(party1Passcode).length < 4) return showErr('Az 1. fél jelszavának legalább 4 karakter hosszúnak kell lennie.', els.setupParty1Passcode);
    if (party1Passcode !== party1Confirm) return showErr('Az 1. fél két jelszava nem egyezik meg.', els.setupParty1Confirm);

    if (party2Enabled) {
      if (party1Name.toLowerCase() === party2Name.toLowerCase()) return showErr('A két fél neve nem lehet azonos.', els.setupParty2Name);
      if (Array.from(party2Passcode).length < 4) return showErr('A 2. fél jelszavának legalább 4 karakter hosszúnak kell lennie.', els.setupParty2Passcode);
      if (party2Passcode !== party2Confirm) return showErr('A 2. fél két jelszava nem egyezik meg.', els.setupParty2Confirm);
      if (party2Passcode === party1Passcode) return showErr('A két fél jelszava nem lehet azonos.', els.setupParty2Passcode);
    }

    if (party3Enabled) {
      if (party3Name.toLowerCase() === party1Name.toLowerCase() || (party2Enabled && party3Name.toLowerCase() === party2Name.toLowerCase())) {
        return showErr('A megtekintő neve nem egyezhet más fél nevével.', els.setupParty3Name);
      }
      if (Array.from(party3Passcode).length < 4) return showErr('A megtekintő jelszavának legalább 4 karakter hosszúnak kell lennie.', els.setupParty3Passcode);
      if (party3Passcode !== party3Confirm) return showErr('A megtekintő két jelszava nem egyezik meg.', els.setupParty3Confirm);
      if (party3Passcode === party1Passcode || (party2Enabled && party3Passcode === party2Passcode)) {
        return showErr('A megtekintő jelszavának el kell térnie a többi jelszótól.', els.setupParty3Passcode);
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
        party3Enabled,
        party3Name: party3Enabled ? party3Name : '',
        party3Passcode: party3Enabled ? party3Passcode : '',
        preventSleep,
      });
      setAppName(res?.appName || appName);
      setPartyState(res?.currentParty, res?.parties);
      updateAppNameUI();
      updatePartyUI();
      els.setupParty1Passcode.value = '';
      els.setupParty1Confirm.value = '';
      els.setupParty2Passcode.value = '';
      els.setupParty2Confirm.value = '';
      els.setupParty3Passcode.value = '';
      els.setupParty3Confirm.value = '';
      await enterWorkspace();
    } catch (err) {
      showErr(err.message || 'Nem sikerült elmenteni a beállításokat.');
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
      captureServerMeta(res);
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

  // Search box & dropdown
  els.searchInput.addEventListener('focus', () => {
    renderSearchDropdown();
    els.searchDropdown.classList.remove('hidden');
  });
  els.searchInput.addEventListener('input', () => {
    setSearchQuery(els.searchInput.value);
    renderRecordsSection();
    if (searchHistoryTimer) clearTimeout(searchHistoryTimer);
    if (els.searchInput.value.trim().length >= 2) {
      searchHistoryTimer = setTimeout(() => addSearchHistory(els.searchInput.value), 1200);
    }
  });
  els.searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && els.searchInput.value.trim()) {
      addSearchHistory(els.searchInput.value);
      els.searchDropdown.classList.add('hidden');
    } else if (e.key === 'Escape') {
      els.searchDropdown.classList.add('hidden');
    }
  });
  els.searchClearBtn.addEventListener('click', clearSearch);
  els.clearSearchEmptyBtn.addEventListener('click', clearSearch);

  // Saved filter button
  els.saveFilterBtn.addEventListener('click', () => {
    if (state.isReadOnly) return;
    openSaveFilterPrompt();
  });

  // Creator filter toggle
  els.creatorFilterGroup.querySelectorAll('[data-creator]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setCreatorFilter(btn.dataset.creator);
      renderRecordsSection();
    });
  });

  // Paste Excel button + global paste listener
  els.pasteExcelBtn.addEventListener('click', async () => {
    if (state.isReadOnly) return;
    let raw = '';
    try {
      if (navigator.clipboard?.readText) {
        raw = await navigator.clipboard.readText();
      }
    } catch {
      raw = '';
    }
    openPasteFlow(raw);
  });
  document.addEventListener('paste', (e) => {
    if (!state.authStatus.authenticated || state.isReadOnly || state.view === 'trash') return;
    if (!els.modalRoot.classList.contains('hidden')) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    const txt = e.clipboardData?.getData('text/plain') || '';
    if (txt.includes('\t') || txt.includes('\n')) {
      e.preventDefault();
      openPasteFlow(txt);
    }
  });

  // Bulk actions
  els.bulkClearBtn.addEventListener('click', () => {
    clearSelectedIds();
    renderBulkBar();
    renderRecordsSection();
  });
  els.bulkCopyBtn.addEventListener('click', async () => {
    const selected = state.records.filter((r) => state.selectedIds.has(r.id));
    if (selected.length === 0) return;
    try {
      await copyRecordsToClipboard(selected, state.fields);
      showToast(`${selected.length} sor másolva (Excelbe beilleszthető).`, 'success');
    } catch (err) {
      reportError('Másolási hiba', err, 'bulk_copy');
    }
  });
  els.bulkEditBtn.addEventListener('click', () => {
    if (state.isReadOnly) return;
    const ids = [...state.selectedIds];
    if (ids.length === 0) return;
    openBulkEditModal({
      count: ids.length,
      fields: state.fields,
      onSubmit: async (patchValues) => {
        await api.bulkUpdateRecords(ids, patchValues);
        clearSelectedIds();
        await loadAllData();
        showToast(`${ids.length} sor frissítve.`, 'success');
      },
    });
  });
  els.bulkDuplicateBtn.addEventListener('click', async () => {
    if (state.isReadOnly) return;
    const ids = [...state.selectedIds];
    if (ids.length === 0) return;
    try {
      const res = await api.bulkDuplicateRecords(ids);
      clearSelectedIds();
      await loadActiveData();
      showToast(`${res?.count ?? ids.length} sor duplikálva.`, 'success');
    } catch (err) {
      reportError('Csoportos duplikálási hiba', err, 'bulk_duplicate');
    }
  });
  els.bulkDeleteBtn.addEventListener('click', () => {
    if (state.isReadOnly) return;
    const ids = [...state.selectedIds];
    if (ids.length === 0) return;
    const dialog = openModalShell({
      id: 'modal-bulk-delete',
      title: 'Kijelölt sorok eltávolítása',
      bodyHtml: `<p>Biztosan a lomtárba helyezi a kijelölt <strong>${ids.length}</strong> sort?</p>`,
      footerHtml: `
        <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
        <button id="bulk-del-confirm-btn" type="button" class="btn btn-danger">Eltávolítás lomtárba</button>
      `,
    });
    dialog.querySelector('#bulk-del-confirm-btn')?.addEventListener('click', async () => {
      try {
        await api.bulkDeleteRecords(ids);
        clearSelectedIds();
        await loadAllData();
        closeModal();
        showToast(`${ids.length} sor a lomtárba került.`, 'success');
      } catch (err) {
        reportError('Csoportos törlési hiba', err, 'bulk_delete');
      }
    });
  });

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
    if (state.isOfflineReadOnly) return;
    try {
      await loadTrashData();
    } catch (err) {
      if (err.isNetworkError) setSyncStatus('offline');
      else reportError('Lomtár betöltési hiba', err, 'load_trash');
    }
  });
  els.backToRecordsBtn.addEventListener('click', () => {
    setView('records');
    renderWorkspace();
  });

  // Trash controls
  els.trashTabDeleted.addEventListener('click', () => {
    setTrashFilters({ tab: 'deleted' });
    renderTrashView();
  });
  els.trashTabChanges.addEventListener('click', () => {
    setTrashFilters({ tab: 'changes' });
    renderTrashView();
  });
  els.trashSearchInput.addEventListener('input', () => {
    setTrashFilters({ search: els.trashSearchInput.value });
    renderTrashView();
  });
  els.trashActorSelect.addEventListener('change', () => {
    setTrashFilters({ actor: els.trashActorSelect.value });
    renderTrashView();
  });
  els.trashSortSelect.addEventListener('change', () => {
    setTrashFilters({ sort: els.trashSortSelect.value });
    renderTrashView();
  });
  els.emptyTrashBtn.addEventListener('click', () => {
    if (state.isReadOnly) return;
    openEmptyTrashModal({
      deletedCount: state.trashItems.length,
      changesCount: state.trashChanges.length,
      onConfirm: async (step, phrase) => {
        await api.emptyTrash(step, phrase);
        await loadAllData();
        showToast('A lomtár véglegesen kiürítve.', 'success');
      },
    });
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

  // Scroll persistence
  window.addEventListener('scroll', scheduleScrollSave, { passive: true });
  els.recordsTableWrap.addEventListener('scroll', scheduleScrollSave, { passive: true });
  els.boardColumns.addEventListener('scroll', scheduleScrollSave, { passive: true });

  // Board controls
  els.boardFieldSelect.addEventListener('change', () => {
    setBoardFieldId(els.boardFieldSelect.value);
    renderRecordsSection();
  });
  els.boardSortModeBtn.addEventListener('click', () => {
    setBoardSortMode(state.boardSortMode === 'manual' ? 'sortConfig' : 'manual');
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
      if (err.isNetworkError) setSyncStatus('offline');
      else reportError('Folyamat létrehozási hiba', err, 'board_quick_setup');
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
    if (state.isOfflineReadOnly) return;
    const opening = els.settingsDropdown.classList.contains('hidden');
    closePopovers();
    if (opening) {
      els.settingsDropdown.classList.remove('hidden');
      els.settingsMenuBtn.setAttribute('aria-expanded', 'true');
    }
  });
  els.menuSystemSettings.addEventListener('click', () => {
    closePopovers();
    openSettingsHub('version');
  });
  els.menuSnapshots.addEventListener('click', () => {
    closePopovers();
    openSnapshotsBrowser();
  });
  els.menuLogs.addEventListener('click', () => {
    closePopovers();
    openSettingsHub('logs');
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
          showToast('A felek beállításai frissültek.', 'success');
        }
      },
    });
  });
  els.menuExportXlsx.addEventListener('click', async () => {
    closePopovers();
    try {
      await api.downloadExportXlsx();
      showToast('Az Excel (.xlsx) fájl letöltése elindult.', 'success');
    } catch (err) {
      if (err.isNetworkError) setSyncStatus('offline');
      else reportError('Excel export hiba', err, 'export_xlsx');
    }
  });
  els.menuExportCsv.addEventListener('click', async () => {
    closePopovers();
    try {
      await api.downloadExportCsv();
      showToast('A CSV fájl letöltése elindult.', 'success');
    } catch (err) {
      if (err.isNetworkError) setSyncStatus('offline');
      else reportError('CSV export hiba', err, 'export_csv');
    }
  });
  els.menuBackupJson.addEventListener('click', async () => {
    closePopovers();
    try {
      await api.downloadBackupJson();
      showToast('A teljes biztonsági mentés letöltése elindult.', 'success');
    } catch (err) {
      if (err.isNetworkError) setSyncStatus('offline');
      else reportError('JSON mentési hiba', err, 'backup_json');
    }
  });
  els.menuImportJson.addEventListener('click', () => {
    if (state.isReadOnly) return;
    closePopovers();
    els.importJsonFileInput.value = '';
    els.importJsonFileInput.click();
  });
  els.importJsonFileInput.addEventListener('change', async () => {
    const file = els.importJsonFileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const dialog = openModalShell({
        id: 'modal-quick-import-json',
        title: 'JSON importálás',
        bodyHtml: `
          <p class="muted-text">Fájl: <strong>${escapeHtml(file.name)}</strong></p>
          <div class="form-field">
            <label for="quick-import-mode">Import módja</label>
            <select id="quick-import-mode">
              <option value="merge">Összefésülés (meglévők megtartása)</option>
              <option value="replace">Teljes csere (aktuális állapot felülírása)</option>
            </select>
          </div>
        `,
        footerHtml: `
          <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
          <button id="quick-import-confirm-btn" type="button" class="btn btn-primary">Importálás</button>
        `,
      });
      dialog.querySelector('#quick-import-confirm-btn')?.addEventListener('click', async () => {
        const mode = dialog.querySelector('#quick-import-mode').value;
        try {
          const res = await api.importJson(mode, parsed);
          closeModal();
          await loadAllData();
          showToast(res?.message || 'JSON importálás kész.', 'success');
        } catch (err) {
          reportError('JSON import hiba', err, 'import_json');
        }
      });
    } catch (err) {
      reportError('Érvénytelen JSON fájl', err, 'import_json_parse');
    }
  });
  els.menuNetworkInfo.addEventListener('click', async () => {
    closePopovers();
    try {
      const info = await api.getServerInfo();
      openNetworkInfoModal({ info, onCopied: (msg) => showToast(msg, 'success') });
    } catch (err) {
      if (err.isNetworkError) setSyncStatus('offline');
      else reportError('Hálózati adat lekérési hiba', err, 'server_info');
    }
  });
  els.menuSupportBundle.addEventListener('click', async () => {
    closePopovers();
    try {
      await api.downloadSupportBundle();
      showToast('A támogatási csomag (.zip) letöltése elindult.', 'success');
    } catch (err) {
      reportError('Támogatási csomag hiba', err, 'support_bundle');
    }
  });
  els.menuLogout.addEventListener('click', async () => {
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
    if (!e.target.closest('.menu-anchor') && !e.target.closest('#search-wrap')) {
      closePopovers();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePopovers();
      return;
    }
    if (!state.authStatus.authenticated || !els.modalRoot.classList.contains('hidden')) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
      e.preventDefault();
      stepUiScale(UI_SCALE_STEP);
      applyUiScale();
    } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
      e.preventDefault();
      stepUiScale(-UI_SCALE_STEP);
      applyUiScale();
    } else if (e.key === '/' && state.view !== 'trash' && state.fields.length > 0) {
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
  applyUiScale();
  updateThemeUI();
  updateAppNameUI();

  // Check launch query flags once and clear them from the URL bar.
  const qp = new URLSearchParams(window.location.search);
  if (qp.get('alreadyRunning') === '1') pendingStartupModals.alreadyRunning = true;
  if (qp.get('portFallback') === '1') {
    pendingStartupModals.portFallback = true;
    pendingStartupModals.requestedPort = Number(qp.get('requested') || 0);
  }
  if (qp.has('alreadyRunning') || qp.has('portFallback') || qp.has('requested')) {
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  bindEvents();

  try {
    const status = await api.authStatus();
    state.authStatus = status;
    captureServerMeta(status);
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
