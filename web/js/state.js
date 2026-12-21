const THEME_KEY = 'webdb_theme';
const SORT_KEY = 'webdb_sort';
const VIEW_KEY = 'webdb_view';
const BOARD_FIELD_KEY = 'webdb_board_field';
const COLLAPSED_COLS_KEY = 'webdb_collapsed_cols';
const SNAPSHOT_KEY = 'webdb_snapshot';

function loadInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function loadInitialSort() {
  try {
    const raw = localStorage.getItem(SORT_KEY);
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

function loadInitialView() {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === 'board' || saved === 'records') return saved;
  } catch {
    // ignore
  }
  return 'records';
}

function loadInitialBoardField() {
  try {
    return localStorage.getItem(BOARD_FIELD_KEY) || '';
  } catch {
    return '';
  }
}

function loadInitialCollapsedCols() {
  try {
    const raw = localStorage.getItem(COLLAPSED_COLS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

export const state = {
  appName: '',
  currentParty: null,
  parties: [],
  searchQuery: '',
  theme: loadInitialTheme(),
  view: loadInitialView(), // 'records' | 'board' | 'trash'
  boardFieldId: loadInitialBoardField(),
  collapsedColumns: loadInitialCollapsedCols(),
  sortConfig: loadInitialSort(),
  fields: [],
  records: [],
  trashItems: [],
  trashCount: 0,
  trashLoaded: false,
  syncStatus: 'connecting', // 'connecting' | 'connected' | 'offline' | 'resyncing'
  isReadOnly: false,
  snapshotSavedAt: null,
  authStatus: { initialized: false, authenticated: false },
  authBannerMessage: '',
};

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
        state.currentParty = { ...state.currentParty, name: updated.name };
      }
    }
  }
}

export function setView(viewName) {
  state.view = viewName === 'board' || viewName === 'trash' ? viewName : 'records';
  if (state.view === 'records' || state.view === 'board') {
    try {
      localStorage.setItem(VIEW_KEY, state.view);
    } catch {
      // ignore
    }
  }
}

export function setBoardFieldId(fieldId) {
  state.boardFieldId = fieldId || '';
  try {
    localStorage.setItem(BOARD_FIELD_KEY, state.boardFieldId);
  } catch {
    // ignore
  }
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
  try {
    localStorage.setItem(COLLAPSED_COLS_KEY, JSON.stringify(state.collapsedColumns));
  } catch {
    // ignore
  }
}

export function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = state.theme;
  try {
    localStorage.setItem(THEME_KEY, state.theme);
  } catch {
    // ignore
  }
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
  try {
    localStorage.setItem(SORT_KEY, JSON.stringify(state.sortConfig));
  } catch {
    // ignore
  }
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
  state.isReadOnly = valid === 'offline' || valid === 'resyncing';
  return state.syncStatus;
}

export function loadSnapshot() {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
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
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
    state.snapshotSavedAt = savedAt;
  } catch {
    // ignore storage quota errors
  }
  return snapshot;
}

export function clearSnapshot() {
  state.snapshotSavedAt = null;
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    // ignore
  }
}
