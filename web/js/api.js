import { state } from './state.js';

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

const READONLY_ALLOWED_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/setup',
  '/api/auth/logout',
  '/api/logs/client',
  '/api/presence/editing',
]);

async function request(path, options = {}, { notifyUnauthorized = true } = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const isReadMethod = method === 'GET' || method === 'HEAD';
  const cleanPath = String(path).split('?')[0];

  if (!isReadMethod) {
    if (state.isOfflineReadOnly || state.syncStatus === 'offline' || state.syncStatus === 'resyncing') {
      const msg =
        state.syncStatus === 'resyncing'
          ? 'Újraszinkronizálás folyamatban — kérjük, várjon egy pillanatot a módosítás előtt.'
          : 'Offline mód (csak olvasható) — a módosítás az újracsatlakozásig le van tiltva.';
      const err = new Error(msg);
      err.code = state.syncStatus === 'resyncing' ? 'RESYNCING' : 'OFFLINE_READ_ONLY';
      err.isOfflineBlock = true;
      throw err;
    }
    const allowedForRO =
      READONLY_ALLOWED_PATHS.has(cleanPath) ||
      (cleanPath.startsWith('/api/snapshots/') && cleanPath.includes('/preview/'));
    if (state.isAccountReadOnly && !allowedForRO) {
      const err = new Error('Csak olvasható fiókkal a módosítás nem engedélyezett.');
      err.code = 'READ_ONLY_ROLE';
      err.status = 403;
      throw err;
    }
    // Keep backwards compatibility if a caller only toggled state.isReadOnly manually.
    if (state.isReadOnly && !state.isAccountReadOnly && !allowedForRO) {
      const err = new Error('Offline mód (csak olvasható) — a módosítás az újracsatlakozásig le van tiltva.');
      err.code = 'OFFLINE_READ_ONLY';
      err.isOfflineBlock = true;
      throw err;
    }
  }

  const headers = new Headers(options.headers || {});
  if (options.body !== undefined && !(options.body instanceof ArrayBuffer) && !(options.body instanceof Uint8Array) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json; charset=utf-8');
  }

  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers,
      credentials: 'same-origin',
    });
  } catch {
    const err = new Error('Nem sikerült elérni a szervert. Ellenőrizze a hálózati kapcsolatot.');
    err.code = 'NETWORK_ERROR';
    err.isNetworkError = true;
    throw err;
  }

  const requestId = response.headers.get('X-Request-ID') || '';
  let data = null;
  const contentType = response.headers.get('Content-Type') || '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (response.status === 401 && notifyUnauthorized && unauthorizedHandler) {
    unauthorizedHandler(data?.error || 'A munkamenet lejárt. Kérjük, jelentkezzen be újra.');
  }

  if (!response.ok) {
    const err = new Error(data?.error || 'Váratlan hiba történt a kérés során.');
    err.status = response.status;
    err.code = data?.code;
    err.data = data;
    err.requestId = requestId;
    throw err;
  }

  return data;
}

function parseFilenameFromHeader(header, fallback) {
  if (!header) return fallback;
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      // ignore
    }
  }
  const plainMatch = /filename="([^"]+)"/i.exec(header);
  if (plainMatch) return plainMatch[1];
  return fallback;
}

async function downloadAuthenticatedBlob(path, fallbackName) {
  let response;
  try {
    response = await fetch(path, { method: 'GET', credentials: 'same-origin' });
  } catch {
    const err = new Error('Nem sikerült elérni a szervert. Ellenőrizze a hálózati kapcsolatot.');
    err.code = 'NETWORK_ERROR';
    err.isNetworkError = true;
    throw err;
  }
  if (response.status === 401 && unauthorizedHandler) {
    unauthorizedHandler('A munkamenet lejárt. Kérjük, jelentkezzen be újra.');
    const err = new Error('A munkamenet lejárt.');
    err.status = 401;
    throw err;
  }
  if (!response.ok) {
    const err = new Error('Nem sikerült letölteni a fájlt.');
    err.requestId = response.headers.get('X-Request-ID') || '';
    throw err;
  }
  const blob = await response.blob();
  const filename = parseFilenameFromHeader(response.headers.get('Content-Disposition'), fallbackName);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const api = {
  authStatus: () => request('/api/auth/status', { method: 'GET' }, { notifyUnauthorized: false }),
  setupPasscode: (payload) =>
    request('/api/auth/setup', { method: 'POST', body: JSON.stringify(payload) }, { notifyUnauthorized: false }),
  login: (passcode) =>
    request('/api/auth/login', { method: 'POST', body: JSON.stringify({ passcode }) }, { notifyUnauthorized: false }),
  logout: () => request('/api/auth/logout', { method: 'POST' }, { notifyUnauthorized: false }),
  updateAppName: (appName) =>
    request('/api/settings/name', { method: 'PUT', body: JSON.stringify({ appName }) }),
  updateParties: (payload) =>
    request('/api/settings/parties', { method: 'PUT', body: JSON.stringify(payload) }, { notifyUnauthorized: false }),
  changePasscode: (currentPasscode, newPasscode) =>
    request(
      '/api/auth/change-passcode',
      { method: 'POST', body: JSON.stringify({ currentPasscode, newPasscode }) },
      { notifyUnauthorized: false },
    ),

  getData: () => request('/api/data', { method: 'GET' }),
  getTrash: () => request('/api/trash', { method: 'GET' }),
  restoreTrash: (id) => request(`/api/trash/${encodeURIComponent(id)}/restore`, { method: 'POST' }),
  revertChange: (id) => request(`/api/trash/changes/${encodeURIComponent(id)}/revert`, { method: 'POST' }),
  emptyTrash: (confirmStep, confirmPhrase) =>
    request('/api/trash', {
      method: 'DELETE',
      body: JSON.stringify({ confirmStep, confirmPhrase }),
    }),

  createField: (payload) =>
    request('/api/fields', { method: 'POST', body: JSON.stringify(payload) }),
  updateField: (id, payload) =>
    request(`/api/fields/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  reorderFields: (orderedIds) =>
    request('/api/fields/reorder', { method: 'PUT', body: JSON.stringify({ orderedIds }) }),
  updateFieldOptions: (id, payload) =>
    request(`/api/fields/${encodeURIComponent(id)}/options`, { method: 'PUT', body: JSON.stringify(payload) }),
  updateFieldWipLimits: (id, wipLimits) =>
    request(`/api/fields/${encodeURIComponent(id)}/wip`, { method: 'PUT', body: JSON.stringify({ wipLimits }) }),
  deleteField: (id) =>
    request(`/api/fields/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  createRecord: (values) =>
    request('/api/records', { method: 'POST', body: JSON.stringify({ values }) }),
  updateRecord: (id, values, expectedUpdatedAt) =>
    request(`/api/records/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ values, expectedUpdatedAt }),
    }),
  deleteRecord: (id) =>
    request(`/api/records/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  ignoreDuplicates: (id, ignoredDuplicates) =>
    request(`/api/records/${encodeURIComponent(id)}/ignore-duplicates`, {
      method: 'PUT',
      body: JSON.stringify({ ignoredDuplicates }),
    }),

  bulkCreateRecords: (items) =>
    request('/api/records/bulk-create', { method: 'POST', body: JSON.stringify({ items }) }),
  bulkUpdateRecords: (ids, patchValues) =>
    request('/api/records/bulk-update', { method: 'POST', body: JSON.stringify({ ids, patchValues }) }),
  bulkDeleteRecords: (ids) =>
    request('/api/records/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) }),
  bulkDuplicateRecords: (ids) =>
    request('/api/records/bulk-duplicate', { method: 'POST', body: JSON.stringify({ ids }) }),
  reorderRecords: (fieldId, columnValue, orderedIds) =>
    request('/api/records/reorder', {
      method: 'POST',
      body: JSON.stringify({ fieldId, columnValue, orderedIds }),
    }),

  listSavedFilters: () => request('/api/saved-filters', { method: 'GET' }),
  saveFilter: (payload) =>
    request('/api/saved-filters', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSavedFilter: (id) =>
    request(`/api/saved-filters/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getPresence: () => request('/api/presence', { method: 'GET' }),
  setEditing: (payload) =>
    request('/api/presence/editing', { method: 'POST', body: JSON.stringify(payload) }),

  importJson: (mode, rawJsonObjectOrText) => {
    const body = typeof rawJsonObjectOrText === 'string'
      ? JSON.stringify({ mode, data: JSON.parse(rawJsonObjectOrText) })
      : JSON.stringify({ mode, data: rawJsonObjectOrText });
    return request(`/api/import/json?mode=${encodeURIComponent(mode)}`, { method: 'POST', body });
  },

  listSnapshots: () => request('/api/snapshots', { method: 'GET' }),
  createSnapshot: () => request('/api/snapshots', { method: 'POST' }),
  getSnapshot: (name) => request(`/api/snapshots/${encodeURIComponent(name)}`, { method: 'GET' }),
  deleteSnapshot: (name) => request(`/api/snapshots/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  pruneSnapshots: (keepCount) =>
    request('/api/snapshots/prune', { method: 'POST', body: JSON.stringify({ keepCount }) }),
  uploadSnapshotPreview: (name, view, mime, bodyData) =>
    request(`/api/snapshots/${encodeURIComponent(name)}/preview/${encodeURIComponent(view)}`, {
      method: 'POST',
      headers: { 'Content-Type': mime },
      body: bodyData,
    }),

  downloadExportXlsx: () => downloadAuthenticatedBlob('/api/export.xlsx', 'adatbazis.xlsx'),
  downloadExportCsv: () => downloadAuthenticatedBlob('/api/export.csv', 'adatbazis.csv'),
  downloadBackupJson: () => downloadAuthenticatedBlob('/api/backup.json', 'adatbazis_mentes.json'),
  downloadSnapshotJson: (name) =>
    downloadAuthenticatedBlob(`/api/snapshots/${encodeURIComponent(name)}?download=1`, name),
  downloadMigrationZip: ({ includeAuth = false, includeProgram = false } = {}) =>
    downloadAuthenticatedBlob(
      `/api/migration/export?includeAuth=${includeAuth ? 1 : 0}&includeProgram=${includeProgram ? 1 : 0}`,
      'webdb_migracio.zip',
    ),
  importMigrationZip: (arrayBuffer) =>
    request('/api/migration/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: arrayBuffer,
    }),

  getServerInfo: () => request('/api/server-info', { method: 'GET' }),
  getSystemVersion: (refresh = false) =>
    request(`/api/system/version${refresh ? '?refresh=1' : ''}`, { method: 'GET' }),
  applySystemUpdate: () => request('/api/system/update', { method: 'POST' }),
  getSystemHealth: () => request('/api/system/health', { method: 'GET' }),
  getSystemConfig: () => request('/api/system/config', { method: 'GET' }),
  updateSystemConfig: (cfg) =>
    request('/api/system/config', { method: 'PUT', body: JSON.stringify(cfg) }),
  switchPort: (payload) =>
    request('/api/system/port', { method: 'POST', body: JSON.stringify(payload) }),
  updateDataDir: (payload) =>
    request('/api/system/data-dir', { method: 'PUT', body: JSON.stringify(payload) }),
  applyWindowsPowerPlan: () => request('/api/system/power-plan', { method: 'POST' }),
  requestShutdown: () => request('/api/system/shutdown', { method: 'POST' }),
  launchExtraInstance: () => request('/api/system/launch-instance', { method: 'POST' }),
  downloadSupportBundle: () => downloadAuthenticatedBlob('/api/system/support-bundle.zip', 'webdb_tamogatas.zip'),

  getLogs: ({ level = '', party = '', search = '', limit = 200 } = {}) => {
    const params = new URLSearchParams();
    if (level) params.set('level', level);
    if (party) params.set('party', party);
    if (search) params.set('search', search);
    if (limit) params.set('limit', String(limit));
    return request(`/api/logs?${params.toString()}`, { method: 'GET' });
  },
  sendClientLog: (payload) =>
    request('/api/logs/client', { method: 'POST', body: JSON.stringify(payload) }, { notifyUnauthorized: false }),
};

export function connectEvents({
  onStatus,
  onDataChanged,
  onFieldsChanged,
  onSettingsChanged,
  onAuthInvalidated,
  onPresenceChanged,
  onUpdateAvailable,
  onSystemWarning,
  onShuttingDown,
}) {
  const es = new EventSource('/api/events', { withCredentials: true });
  let closedByApp = false;

  onStatus?.('connecting');

  es.onopen = () => {
    if (!closedByApp) {
      onStatus?.('connected');
    }
  };

  es.addEventListener('connected', (e) => {
    if (!closedByApp) {
      let payload = {};
      try {
        payload = JSON.parse(e.data || '{}');
      } catch {
        payload = {};
      }
      onStatus?.('connected', payload);
    }
  });

  es.addEventListener('data_changed', () => {
    if (!closedByApp) onDataChanged?.();
  });

  es.addEventListener('fields_changed', () => {
    if (!closedByApp) onFieldsChanged?.();
  });

  es.addEventListener('settings_changed', (e) => {
    if (!closedByApp) {
      let payload = {};
      try {
        payload = JSON.parse(e.data || '{}');
      } catch {
        payload = {};
      }
      onSettingsChanged?.(payload);
    }
  });

  es.addEventListener('presence_changed', (e) => {
    if (!closedByApp) {
      try {
        onPresenceChanged?.(JSON.parse(e.data || '{}'));
      } catch {
        // ignore
      }
    }
  });

  es.addEventListener('update_available', (e) => {
    if (!closedByApp) {
      try {
        onUpdateAvailable?.(JSON.parse(e.data || '{}'));
      } catch {
        // ignore
      }
    }
  });

  es.addEventListener('system_warning', (e) => {
    if (!closedByApp) {
      try {
        onSystemWarning?.(JSON.parse(e.data || '{}'));
      } catch {
        // ignore
      }
    }
  });

  es.addEventListener('server_shutting_down', (e) => {
    if (!closedByApp) {
      try {
        onShuttingDown?.(JSON.parse(e.data || '{}'));
      } catch {
        // ignore
      }
    }
  });

  es.addEventListener('auth_invalidated', () => {
    if (!closedByApp) {
      closedByApp = true;
      es.close();
      onAuthInvalidated?.('A jelszavakat módosították. A biztonság érdekében minden eszközön újra be kell jelentkezni.');
    }
  });

  es.onerror = () => {
    if (!closedByApp) {
      onStatus?.('offline', { closed: es.readyState === EventSource.CLOSED });
    }
  };

  return () => {
    closedByApp = true;
    es.close();
  };
}
