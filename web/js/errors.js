import { escapeHtml, formatDateTimeHu } from './format.js';

const errorLog = [];
let drawerRef = null;
let reportFn = null;
let supportBundleFn = null;
let listenersBound = false;
let isExpanded = false;

export function getErrorLog() {
  return [...errorLog];
}

export function clearErrorLog() {
  errorLog.length = 0;
  renderDrawer();
}

export function formatVerboseErrorReport() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';
  const loc = typeof window !== 'undefined' ? window.location.href : '';
  const header = [
    '=== WebDB Kliens Hibanapló ===',
    `Időpont (helyi): ${new Date().toLocaleString('hu-HU')}`,
    `Időpont (UTC): ${new Date().toISOString()}`,
    `Oldal: ${loc}`,
    `Böngésző: ${ua}`,
    `Bejegyzések száma: ${errorLog.length}`,
    '==============================',
  ].join('\n');
  const body = errorLog
    .map((e, i) => [
      `#${i + 1} [${e.timestamp}] ${e.title}`,
      `  Üzenet: ${e.message}`,
      e.requestId ? `  Kérés-azonosító: ${e.requestId}` : '',
      e.source ? `  Forrás: ${e.source}` : '',
      e.detail ? `  Részletek: ${e.detail}` : '',
    ].filter(Boolean).join('\n'))
    .join('\n\n');
  return `${header}\n\n${body}`;
}

export function pushError({ title = 'Hiba történt', message = '', error = null, requestId = '', source = '', detail = '' }) {
  const entry = {
    id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    title: String(title || 'Hiba'),
    message: String(message || error?.message || 'Ismeretlen hiba'),
    requestId: String(requestId || error?.requestId || ''),
    source: String(source || ''),
    detail: String(detail || (error?.stack ? String(error.stack).split('\n').slice(0, 4).join(' | ') : '')),
  };
  errorLog.unshift(entry);
  if (errorLog.length > 50) errorLog.length = 50;
  renderDrawer();
  if (typeof reportFn === 'function' && entry.source !== 'client_log_api') {
    try {
      reportFn({
        level: 'error',
        action: entry.source || 'client_error',
        message: `${entry.title}: ${entry.message}`,
        error: entry.detail || entry.message,
        extra: { requestId: entry.requestId },
      });
    } catch {
      // never recurse on error logging
    }
  }
  return entry;
}

function renderDrawer() {
  if (!drawerRef) return;
  if (errorLog.length === 0) {
    drawerRef.classList.add('hidden');
    drawerRef.innerHTML = '';
    return;
  }
  const latest = errorLog[0];
  drawerRef.classList.remove('hidden');

  const listHtml = isExpanded
    ? `<div class="error-drawer-list">
        ${errorLog
          .map(
            (e) => `
          <div class="error-drawer-item">
            <div class="error-drawer-item-top">
              <strong>${escapeHtml(e.title)}</strong>
              <span>${escapeHtml(formatDateTimeHu(e.timestamp))}</span>
            </div>
            <p>${escapeHtml(e.message)}</p>
            ${e.requestId ? `<code class="error-req-id">ID: ${escapeHtml(e.requestId)}</code>` : ''}
            ${e.detail ? `<pre class="error-detail-pre">${escapeHtml(e.detail)}</pre>` : ''}
          </div>
        `,
          )
          .join('')}
      </div>`
    : '';

  drawerRef.innerHTML = `
    <div class="error-drawer-bar">
      <button type="button" class="error-drawer-toggle" data-err-toggle>
        <span class="error-badge-dot" aria-hidden="true"></span>
        <span>${errorLog.length} hiba — ${escapeHtml(latest.message.slice(0, 72))}${latest.message.length > 72 ? '…' : ''}</span>
      </button>
      <div class="error-drawer-actions">
        <button type="button" class="btn btn-ghost btn-xs" data-err-copy title="Részletes napló másolása">Másolás</button>
        ${supportBundleFn ? '<button type="button" class="btn btn-ghost btn-xs" data-err-bundle>Támogatási csomag</button>' : ''}
        <button type="button" class="btn btn-ghost btn-xs" data-err-clear>Törlés</button>
      </div>
    </div>
    ${listHtml}
  `;

  drawerRef.querySelector('[data-err-toggle]')?.addEventListener('click', () => {
    isExpanded = !isExpanded;
    renderDrawer();
  });
  drawerRef.querySelector('[data-err-copy]')?.addEventListener('click', async () => {
    const text = formatVerboseErrorReport();
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
    } catch {
      // ignore
    }
  });
  drawerRef.querySelector('[data-err-bundle]')?.addEventListener('click', () => {
    supportBundleFn?.();
  });
  drawerRef.querySelector('[data-err-clear]')?.addEventListener('click', () => {
    isExpanded = false;
    clearErrorLog();
  });
}

export function initErrorCenter({ drawerEl = null, onReportClientLog = null, onDownloadSupportBundle = null } = {}) {
  drawerRef = drawerEl;
  reportFn = onReportClientLog;
  supportBundleFn = onDownloadSupportBundle;

  if (!listenersBound && typeof window !== 'undefined') {
    listenersBound = true;
    window.addEventListener('error', (ev) => {
      pushError({
        title: 'Futásidejű hiba',
        message: ev.message || 'Váratlan böngésző hiba.',
        source: 'window_error',
        detail: `${ev.filename || ''}:${ev.lineno || 0}:${ev.colno || 0}`,
      });
    });
    window.addEventListener('unhandledrejection', (ev) => {
      const reason = ev.reason;
      if (reason?.isOfflineBlock) return;
      pushError({
        title: 'Kezeletlen ígéret-hiba',
        message: reason?.message || String(reason || 'Váratlan hiba'),
        error: reason instanceof Error ? reason : null,
        requestId: reason?.requestId || '',
        source: 'unhandled_rejection',
      });
    });
  }
  renderDrawer();
}
