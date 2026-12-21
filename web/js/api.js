import { state } from './state.js';

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

async function request(path, options = {}, { notifyUnauthorized = true } = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const isReadMethod = method === 'GET' || method === 'HEAD';
  if (!isReadMethod && (state.isReadOnly || state.syncStatus === 'offline' || state.syncStatus === 'resyncing')) {
    const msg =
      state.syncStatus === 'resyncing'
        ? 'Újraszinkronizálás folyamatban — kérjük, várjon egy pillanatot a módosítás előtt.'
        : 'Offline mód (csak olvasható) — a módosítás az újracsatlakozásig le van tiltva.';
    const err = new Error(msg);
    err.code = state.syncStatus === 'resyncing' ? 'RESYNCING' : 'OFFLINE_READ_ONLY';
    err.isOfflineBlock = true;
    throw err;
  }

  const headers = new Headers(options.headers || {});
  if (options.body !== undefined && !headers.has('Content-Type')) {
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
    throw err;
  }

  return data;
}

function parseFilenameFromHeader(header) {
  if (!header) return 'adatbazis.csv';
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
  return 'adatbazis.csv';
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

  createField: (payload) =>
    request('/api/fields', { method: 'POST', body: JSON.stringify(payload) }),
  updateField: (id, payload) =>
    request(`/api/fields/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  reorderFields: (orderedIds) =>
    request('/api/fields/reorder', { method: 'PUT', body: JSON.stringify({ orderedIds }) }),
  updateFieldOptions: (id, payload) =>
    request(`/api/fields/${encodeURIComponent(id)}/options`, { method: 'PUT', body: JSON.stringify(payload) }),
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

  getServerInfo: () => request('/api/server-info', { method: 'GET' }),

  downloadExportCsv: async () => {
    await downloadAuthenticatedBlob('/api/export.csv', 'adatbazis.csv');
  },

  downloadBackupJson: async () => {
    await downloadAuthenticatedBlob('/api/backup.json', 'adatbazis_mentes.json');
  },
};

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
    throw new Error('Nem sikerült letölteni a fájlt.');
  }
  const blob = await response.blob();
  const filename = parseFilenameFromHeader(response.headers.get('Content-Disposition')) || fallbackName;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function connectEvents({ onStatus, onDataChanged, onFieldsChanged, onSettingsChanged, onAuthInvalidated }) {
  const es = new EventSource('/api/events', { withCredentials: true });
  let closedByApp = false;

  onStatus?.('connecting');

  es.onopen = () => {
    if (!closedByApp) {
      onStatus?.('connected');
    }
  };

  es.addEventListener('connected', () => {
    if (!closedByApp) {
      onStatus?.('connected');
    }
  });

  es.addEventListener('data_changed', () => {
    if (!closedByApp) {
      onDataChanged?.();
    }
  });

  es.addEventListener('fields_changed', () => {
    if (!closedByApp) {
      onFieldsChanged?.();
    }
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
