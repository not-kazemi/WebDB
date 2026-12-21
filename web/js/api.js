let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

async function request(path, options = {}, { notifyUnauthorized = true } = {}) {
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
    throw new Error('Nem sikerült elérni a szervert. Ellenőrizze a hálózati kapcsolatot.');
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
    throw err;
  }

  return data;
}

export const api = {
  authStatus: () => request('/api/auth/status', { method: 'GET' }, { notifyUnauthorized: false }),
  setupPasscode: (appName, passcode) =>
    request('/api/auth/setup', { method: 'POST', body: JSON.stringify({ appName, passcode }) }, { notifyUnauthorized: false }),
  login: (passcode) =>
    request('/api/auth/login', { method: 'POST', body: JSON.stringify({ passcode }) }, { notifyUnauthorized: false }),
  logout: () => request('/api/auth/logout', { method: 'POST' }, { notifyUnauthorized: false }),
  updateAppName: (appName) =>
    request('/api/settings/name', { method: 'PUT', body: JSON.stringify({ appName }) }),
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
  deleteField: (id) =>
    request(`/api/fields/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  createRecord: (values) =>
    request('/api/records', { method: 'POST', body: JSON.stringify({ values }) }),
  updateRecord: (id, values) =>
    request(`/api/records/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ values }) }),
  deleteRecord: (id) =>
    request(`/api/records/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getServerInfo: () => request('/api/server-info', { method: 'GET' }),
};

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
      onAuthInvalidated?.('A jelszót módosították. A biztonság érdekében minden eszközön újra be kell jelentkezni.');
    }
  });

  es.onerror = () => {
    if (!closedByApp) {
      onStatus?.('offline');
    }
  };

  return () => {
    closedByApp = true;
    es.close();
  };
}
