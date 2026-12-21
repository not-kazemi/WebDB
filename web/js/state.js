const THEME_KEY = 'webdb_theme';
const SORT_KEY = 'webdb_sort';

function loadInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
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
    // ignore storage errors
  }
  return { key: '__createdAt', dir: 'desc' };
}

export const state = {
  appName: '',
  currentParty: null,
  parties: [],
  searchQuery: '',
  theme: loadInitialTheme(),
  view: 'records', // 'records' | 'trash'
  sortConfig: loadInitialSort(),
  fields: [],
  records: [],
  trashItems: [],
  trashCount: 0,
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
  if (k === '__createdAt' || k === '__updatedAt') {
    return;
  }
  if (!state.fields.some((f) => f.id === k)) {
    setSortConfig('__createdAt', 'desc');
  }
}
