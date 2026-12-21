const THEME_KEY = 'webdb_theme';
const SORT_KEY = 'webdb_sort';
const VIEW_KEY = 'webdb_view';
const BOARD_FIELD_KEY = 'webdb_board_field';
const COLLAPSED_COLS_KEY = 'webdb_collapsed_cols';
const SNAPSHOT_KEY = 'webdb_snapshot';
const UI_SESSION_KEY = 'webdb_ui_session';
const DRAFT_KEY = 'webdb_record_draft';

export const UI_SCALE_MIN = 70;
export const UI_SCALE_MAX = 150;
export const UI_SCALE_STEP = 10;
export const UI_SCALE_DEFAULT = 100;

function clampUiScale(pct) {
  const n = Math.round(Number(pct));
  if (!Number.isFinite(n)) return UI_SCALE_DEFAULT;
  return Math.max(UI_SCALE_MIN, Math.min(UI_SCALE_MAX, n));
}

function normalizeDensity(mode) {
  return mode === 'compact' || mode === 'wide' ? mode : 'normal';
}

function safeGetItem(key) {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetItem(key, val) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, val);
  } catch {
    // ignore storage quota or Node errors
  }
}

function safeRemoveItem(key) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function loadInitialTheme() {
  const saved = safeGetItem(THEME_KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  try {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // ignore
  }
  return 'light';
}

function loadInitialSort() {
  try {
    const raw = safeGetItem(SORT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.key === 'string' && (parsed.dir === 'asc' || parsed.dir === 'desc')) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return { key: '__createdAt', dir: 'desc' };
}

function loadInitialUISession() {
  const defaults = {
    view: safeGetItem(VIEW_KEY) === 'board' ? 'board' : 'records',
    boardFieldId: safeGetItem(BOARD_FIELD_KEY) || '',
    searchQuery: '',
    creatorFilter: 'all', // 'all' | 'mine' | 'others'
    density: 'normal', // 'normal' | 'compact' | 'wide'
    uiScale: UI_SCALE_DEFAULT,
    boardSortMode: 'manual', // 'manual' | 'sortConfig'
    trashTab: 'deleted', // 'deleted' | 'changes'
    trashSearch: '',
    trashActor: '',
    trashSort: 'deleted_desc',
    scrollPositions: { windowY: 0, tableTop: 0, tableLeft: 0, boardLeft: 0, colScrolls: {} },
    columnLimits: {},
    searchHistory: [],
  };
  try {
    const raw = safeGetItem(UI_SESSION_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return defaults;
    return {
      view: p.view === 'board' || p.view === 'trash' ? p.view : 'records',
      boardFieldId: typeof p.boardFieldId === 'string' ? p.boardFieldId : defaults.boardFieldId,
      searchQuery: typeof p.searchQuery === 'string' ? p.searchQuery : '',
      creatorFilter: p.creatorFilter === 'mine' || p.creatorFilter === 'others' ? p.creatorFilter : 'all',
      density: normalizeDensity(p.density),
      uiScale: clampUiScale(p.uiScale),
      boardSortMode: p.boardSortMode === 'sortConfig' ? 'sortConfig' : 'manual',
      trashTab: p.trashTab === 'changes' ? 'changes' : 'deleted',
      trashSearch: typeof p.trashSearch === 'string' ? p.trashSearch : '',
      trashActor: typeof p.trashActor === 'string' ? p.trashActor : '',
      trashSort: typeof p.trashSort === 'string' ? p.trashSort : 'deleted_desc',
      scrollPositions: p.scrollPositions && typeof p.scrollPositions === 'object'
        ? {
            windowY: Number(p.scrollPositions.windowY || 0),
            tableTop: Number(p.scrollPositions.tableTop || 0),
            tableLeft: Number(p.scrollPositions.tableLeft || 0),
            boardLeft: Number(p.scrollPositions.boardLeft || 0),
            colScrolls: p.scrollPositions.colScrolls && typeof p.scrollPositions.colScrolls === 'object'
              ? p.scrollPositions.colScrolls
              : {},
          }
        : defaults.scrollPositions,
      columnLimits: p.columnLimits && typeof p.columnLimits === 'object' ? p.columnLimits : {},
      searchHistory: Array.isArray(p.searchHistory)
        ? p.searchHistory.filter((s) => typeof s === 'string' && s.trim()).slice(0, 15)
        : [],
    };
  } catch {
    return defaults;
  }
}

function loadInitialCollapsedCols() {
  try {
    const raw = safeGetItem(COLLAPSED_COLS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

const ui = loadInitialUISession();

export const state = {
  appName: '',
  currentParty: null,
  parties: [],
  currentDevice: null,
  searchQuery: ui.searchQuery,
  creatorFilter: ui.creatorFilter,
  savedFilters: [],
  searchHistory: ui.searchHistory,
  density: ui.density,
  uiScale: ui.uiScale,
  boardSortMode: ui.boardSortMode,
  columnLimits: ui.columnLimits,
  scrollPositions: ui.scrollPositions,
  trashTab: ui.trashTab,
  trashSearch: ui.trashSearch,
  trashActor: ui.trashActor,
  trashSort: ui.trashSort,
  selectedIds: new Set(),
  theme: loadInitialTheme(),
  view: ui.view, // 'records' | 'board' | 'trash'
  boardFieldId: ui.boardFieldId,
  collapsedColumns: loadInitialCollapsedCols(),
  sortConfig: loadInitialSort(),
  fields: [],
  records: [],
  trashItems: [],
  trashChanges: [],
  trashCount: 0,
  changesCount: 0,
  trashLoaded: false,
  presence: { online: [], editing: [] },
  syncStatus: 'connecting', // 'connecting' | 'connected' | 'offline' | 'resyncing'
  isOfflineReadOnly: false,
  isAccountReadOnly: false,
  isReadOnly: false,
  snapshotSavedAt: null,
  version: '',
  updateInfo: null,
  systemWarnings: [],
  portConflict: null,
  serverTimeMeta: null,
  timezoneMismatch: null,
  draining: false,
  isWindows: false,
  reconnectAttempt: 0,
  reconnectCountdownSec: 0,
  reconnectStep: '',
  authStatus: { initialized: false, authenticated: false },
  authBannerMessage: '',
};

function persistUISession() {
  safeSetItem(
    UI_SESSION_KEY,
    JSON.stringify({
      view: state.view,
      boardFieldId: state.boardFieldId,
      searchQuery: state.searchQuery,
      creatorFilter: state.creatorFilter,
      density: state.density,
      uiScale: state.uiScale,
      boardSortMode: state.boardSortMode,
      trashTab: state.trashTab,
      trashSearch: state.trashSearch,
      trashActor: state.trashActor,
      trashSort: state.trashSort,
      scrollPositions: state.scrollPositions,
      columnLimits: state.columnLimits,
      searchHistory: state.searchHistory,
    }),
  );
}

function recomputeReadOnly() {
  state.isReadOnly = Boolean(state.isOfflineReadOnly || state.isAccountReadOnly);
}

export function setAppName(name) {
  state.appName = String(name || '').trim();
}

export function setPartyState(currentParty, parties) {
  if (currentParty !== undefined) {
    state.currentParty = currentParty || null;
  }
  if (Array.isArray(parties)) {
    state.parties = parties;
    if (state.currentParty) {
      const updated = parties.find((p) => p.id === state.currentParty.id);
      if (updated) {
        state.currentParty = {
          ...state.currentParty,
          name: updated.name,
          role: updated.role || state.currentParty.role || 'editor',
        };
      }
    }
  }
  state.isAccountReadOnly = state.currentParty?.role === 'readonly';
  recomputeReadOnly();
}

export function setView(viewName) {
  state.view = viewName === 'board' || viewName === 'trash' ? viewName : 'records';
  if (state.view === 'records' || state.view === 'board') {
    safeSetItem(VIEW_KEY, state.view);
  }
  persistUISession();
}

export function setBoardFieldId(fieldId) {
  state.boardFieldId = fieldId || '';
  safeSetItem(BOARD_FIELD_KEY, state.boardFieldId);
  persistUISession();
}

export function setSearchQuery(q) {
  state.searchQuery = String(q ?? '');
  persistUISession();
}

export function setCreatorFilter(val) {
  state.creatorFilter = val === 'mine' || val === 'others' ? val : 'all';
  persistUISession();
}

export function setDensity(mode) {
  state.density = normalizeDensity(mode);
  persistUISession();
}

export function setUiScale(pct) {
  state.uiScale = clampUiScale(pct);
  persistUISession();
  return state.uiScale;
}

export function stepUiScale(delta) {
  return setUiScale(state.uiScale + Number(delta || 0));
}

export function setBoardSortMode(mode) {
  state.boardSortMode = mode === 'sortConfig' ? 'sortConfig' : 'manual';
  persistUISession();
}

export function setColumnLimit(fieldId, colKey, limit) {
  const k = `${fieldId}::${colKey}`;
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) {
    delete state.columnLimits[k];
  } else {
    state.columnLimits[k] = Math.floor(n);
  }
  persistUISession();
}

export function getColumnLimit(fieldId, colKey, fallback = 25) {
  const k = `${fieldId}::${colKey}`;
  const n = Number(state.columnLimits?.[k]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function addSearchHistory(query) {
  const q = String(query ?? '').trim();
  if (!q) return;
  state.searchHistory = [q, ...state.searchHistory.filter((item) => item.toLowerCase() !== q.toLowerCase())].slice(0, 15);
  persistUISession();
}

export function removeSearchHistory(query) {
  state.searchHistory = state.searchHistory.filter((item) => item !== query);
  persistUISession();
}

export function clearSearchHistory() {
  state.searchHistory = [];
  persistUISession();
}

export function saveScrollPositions(patch) {
  state.scrollPositions = {
    ...state.scrollPositions,
    ...patch,
    colScrolls: patch?.colScrolls
      ? { ...(state.scrollPositions.colScrolls || {}), ...patch.colScrolls }
      : state.scrollPositions.colScrolls || {},
  };
  persistUISession();
}

export function setTrashFilters({ tab, search, actor, sort } = {}) {
  if (tab === 'deleted' || tab === 'changes') state.trashTab = tab;
  if (search !== undefined) state.trashSearch = String(search);
  if (actor !== undefined) state.trashActor = String(actor);
  if (sort !== undefined) state.trashSort = String(sort);
  persistUISession();
}

export function toggleSelectedId(id) {
  if (state.selectedIds.has(id)) state.selectedIds.delete(id);
  else state.selectedIds.add(id);
}

export function setSelectedIds(ids) {
  state.selectedIds = new Set(ids || []);
}

export function clearSelectedIds() {
  state.selectedIds.clear();
}

export function isColumnCollapsed(fieldId, colKey) {
  return Boolean(state.collapsedColumns[`${fieldId}::${colKey}`]);
}

export function toggleCollapsedColumn(fieldId, colKey) {
  const k = `${fieldId}::${colKey}`;
  if (state.collapsedColumns[k]) {
    delete state.collapsedColumns[k];
  } else {
    state.collapsedColumns[k] = true;
  }
  safeSetItem(COLLAPSED_COLS_KEY, JSON.stringify(state.collapsedColumns));
}

export function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.theme = state.theme;
  }
  safeSetItem(THEME_KEY, state.theme);
}

export function toggleTheme() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  return state.theme;
}

export function setSortConfig(key, dir) {
  state.sortConfig = {
    key: key || '__createdAt',
    dir: dir === 'asc' ? 'asc' : 'desc',
  };
  safeSetItem(SORT_KEY, JSON.stringify(state.sortConfig));
}

export function resetSortIfFieldMissing() {
  const k = state.sortConfig.key;
  if (k === '__createdAt' || k === '__updatedAt') return;
  if (!state.fields.some((f) => f.id === k)) {
    setSortConfig('__createdAt', 'desc');
  }
}

const VALID_SYNC_STATES = new Set(['connecting', 'connected', 'offline', 'resyncing']);

export function setSyncState(status) {
  const valid = VALID_SYNC_STATES.has(status) ? status : 'connecting';
  state.syncStatus = valid;
  state.isOfflineReadOnly = valid === 'offline' || valid === 'resyncing';
  recomputeReadOnly();
  return state.syncStatus;
}

export function saveRecordDraft(draft) {
  if (!draft) {
    safeRemoveItem(DRAFT_KEY);
    return;
  }
  safeSetItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: new Date().toISOString() }));
}

export function loadRecordDraft() {
  try {
    const raw = safeGetItem(DRAFT_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    return p && typeof p === 'object' ? p : null;
  } catch {
    return null;
  }
}

export function clearRecordDraft() {
  safeRemoveItem(DRAFT_KEY);
}

export function loadSnapshot() {
  try {
    const raw = safeGetItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (!Array.isArray(parsed.fields) || !Array.isArray(parsed.records)) return null;
    return {
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : null,
      appName: typeof parsed.appName === 'string' ? parsed.appName : '',
      parties: Array.isArray(parsed.parties) ? parsed.parties : [],
      fields: parsed.fields,
      records: parsed.records,
      trashItems: Array.isArray(parsed.trashItems) ? parsed.trashItems : [],
      trashCount: Number.isFinite(Number(parsed.trashCount))
        ? Number(parsed.trashCount)
        : Array.isArray(parsed.trashItems)
          ? parsed.trashItems.length
          : 0,
    };
  } catch {
    return null;
  }
}

export function saveSnapshot(override = null) {
  const src = override || state;
  let trashItems = Array.isArray(src.trashItems) ? src.trashItems : [];
  if (!override && !state.trashLoaded && state.trashCount > 0 && trashItems.length === 0) {
    const existing = loadSnapshot();
    if (existing?.trashItems?.length) {
      trashItems = existing.trashItems;
    }
  }
  const savedAt = new Date().toISOString();
  const snapshot = {
    savedAt,
    appName: String(src.appName || ''),
    parties: Array.isArray(src.parties) ? src.parties : [],
    fields: Array.isArray(src.fields) ? src.fields : [],
    records: Array.isArray(src.records) ? src.records : [],
    trashItems,
    trashCount: Number(src.trashCount ?? trashItems.length ?? 0),
  };
  safeSetItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  state.snapshotSavedAt = savedAt;
  return snapshot;
}

export function clearSnapshot() {
  state.snapshotSavedAt = null;
  safeRemoveItem(SNAPSHOT_KEY);
}
