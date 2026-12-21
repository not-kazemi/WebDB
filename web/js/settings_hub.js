import {
  escapeHtml,
  fieldTypeLabelHu,
  formatBytesHu,
  formatDateTimeHu,
  formatFieldDisplay,
  formatUtcAndLocalHu,
} from './format.js';
import { closeModal, openModalShell } from './modals.js';
import { coercePastedValue, inferColumnMapping, parseClipboardTable } from './paste.js';

function deviceGlyph(category) {
  switch (category) {
    case 'Telefon': return '📱';
    case 'Tablet': return '📲';
    case 'PC': return '💻';
    default: return '🌐';
  }
}

function renderSnapshotTablePreview(snap) {
  const fields = Array.isArray(snap?.fields) ? snap.fields.filter((f) => !f.archived) : [];
  const records = Array.isArray(snap?.records) ? snap.records : [];
  if (fields.length === 0) return '<p class="muted-text">Ez a pillanatkép még nem tartalmaz mezőket.</p>';
  if (records.length === 0) return '<p class="muted-text">Ez a pillanatkép 0 sort tartalmaz.</p>';
  const head = fields.map((f) => `<th>${escapeHtml(f.name)}</th>`).join('');
  const body = records
    .slice(0, 60)
    .map(
      (r) =>
        `<tr>${fields
          .map((f) => `<td>${escapeHtml(formatFieldDisplay(f, r.values?.[f.id]) || '—')}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  return `
    <div class="table-wrap snap-table-wrap">
      <table class="data-table data-table-compact">
        <thead><tr>${head}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    ${records.length > 60 ? `<p class="form-hint">Első 60 / ${records.length} sor látható.</p>` : ''}
  `;
}

function renderSnapshotBoardPreview(snap) {
  const fields = Array.isArray(snap?.fields) ? snap.fields.filter((f) => !f.archived) : [];
  const records = Array.isArray(snap?.records) ? snap.records : [];
  const selectField = fields.find((f) => f.type === 'select');
  if (!selectField) {
    return '<p class="muted-text">Ehhez a pillanatképhez nem tartozik legördülő lista (Folyamat oszlopok).</p>';
  }
  const options = Array.isArray(selectField.options) ? selectField.options : [];
  const titleField = fields.find((f) => f.id !== selectField.id && f.type === 'text') || fields.find((f) => f.id !== selectField.id);
  const optSet = new Set(options);
  const grouped = new Map();
  for (const o of options) grouped.set(o, []);
  for (const r of records) {
    const val = String(r.values?.[selectField.id] ?? '').trim();
    const k = val && optSet.has(val) ? val : 'Besorolatlan';
    if (!grouped.has(k)) grouped.set(k, []);
    grouped.get(k).push(r);
  }
  return `
    <div class="snap-board-grid">
      ${[...grouped.entries()]
        .map(
          ([col, list]) => `
        <div class="snap-board-col">
          <div class="snap-board-col-head">
            <span>${escapeHtml(col)}</span>
            <span class="count-badge">${list.length}</span>
          </div>
          <div class="snap-board-col-body">
            ${
              list.length === 0
                ? '<div class="muted-text" style="font-size:12px;">Üres</div>'
                : list
                    .slice(0, 20)
                    .map((r) => {
                      const title = titleField ? formatFieldDisplay(titleField, r.values?.[titleField.id]) || 'Névtelen' : r.id;
                      return `<div class="snap-board-card">${escapeHtml(title)}</div>`;
                    })
                    .join('')
            }
          </div>
        </div>
      `,
        )
        .join('')}
    </div>
  `;
}

export function openSystemSettingsModal({
  initialTab = 'version',
  state,
  api,
  onToast,
  onReloadData,
  onConfigSaved,
  onUpdateStatus,
}) {
  let activeTab = initialTab;
  let sysConfig = null;
  let sysHealth = null;
  let presenceData = null;
  let versionData = state.updateInfo || { currentVersion: state.version, isNewest: true };
  let logsData = { entries: [], sizeBytes: 0, logDir: '', settings: {} };
  let logFilter = { level: '', party: '', search: '' };
  let pendingImportJson = null;

  const dialog = openModalShell({
    id: 'modal-system-settings',
    title: 'Rendszer, frissítés és beállítások',
    wide: true,
    bodyHtml: `
      <div class="settings-tabs" role="tablist">
        <button type="button" class="settings-tab${activeTab === 'version' ? ' active' : ''}" data-stab="version">Frissítés</button>
        <button type="button" class="settings-tab${activeTab === 'activity' ? ' active' : ''}" data-stab="activity">Aktivitás</button>
        <button type="button" class="settings-tab${activeTab === 'migration' ? ' active' : ''}" data-stab="migration">Import / Költöztetés</button>
        <button type="button" class="settings-tab${activeTab === 'system' ? ' active' : ''}" data-stab="system">Rendszer / Windows</button>
        <button type="button" class="settings-tab${activeTab === 'logs' ? ' active' : ''}" data-stab="logs">Napló</button>
      </div>
      <div id="settings-tab-body" class="settings-tab-body"><p class="muted-text">Betöltés…</p></div>
    `,
    footerHtml: `<button type="button" class="btn btn-primary" data-modal-close>Bezárás</button>`,
  });

  const bodyEl = dialog.querySelector('#settings-tab-body');

  const isRO = Boolean(state.isReadOnly);

  function setActiveTab(tab) {
    activeTab = tab;
    dialog.querySelectorAll('[data-stab]').forEach((b) => b.classList.toggle('active', b.dataset.stab === tab));
    loadAndRenderTab();
  }

  dialog.querySelectorAll('[data-stab]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.stab));
  });

  async function loadAndRenderTab() {
    bodyEl.innerHTML = '<p class="muted-text">Betöltés…</p>';
    try {
      if (activeTab === 'version') {
        versionData = await api.getSystemVersion(false);
        onUpdateStatus?.(versionData);
        renderVersionTab();
      } else if (activeTab === 'activity') {
        presenceData = await api.getPresence();
        renderActivityTab();
      } else if (activeTab === 'migration') {
        sysConfig = await api.getSystemConfig();
        renderMigrationTab();
      } else if (activeTab === 'system') {
        const [cfgRes, healthRes] = await Promise.all([api.getSystemConfig(), api.getSystemHealth()]);
        sysConfig = cfgRes;
        sysHealth = healthRes;
        renderSystemTab();
      } else if (activeTab === 'logs') {
        const [cfgRes, logsRes] = await Promise.all([
          api.getSystemConfig(),
          api.getLogs({ ...logFilter, limit: 200 }),
        ]);
        sysConfig = cfgRes;
        logsData = logsRes;
        renderLogsTab();
      }
    } catch (err) {
      bodyEl.innerHTML = `<div class="form-error">${escapeHtml(err.message || 'Nem sikerült betölteni a fület.')}</div>`;
    }
  }

  function renderVersionTab() {
    const v = versionData || {};
    const badgeClass = v.updateAvailable ? 'pill-warn' : v.checkError ? 'pill-neutral' : 'pill-ok';
    const badgeText = v.updateAvailable
      ? `Frissítés elérhető: ${v.latestVersion}`
      : v.checkError
        ? 'Nem ellenőrizhető'
        : 'A legfrissebb verzió fut';
    bodyEl.innerHTML = `
      <div class="settings-card">
        <div class="settings-row-split">
          <div>
            <div class="settings-card-title">Jelenlegi verzió: <strong>${escapeHtml(v.currentVersion || state.version || 'v1.2.0')}</strong></div>
            <div class="form-hint">${v.checkedAt ? `Utolsó ellenőrzés: ${escapeHtml(formatUtcAndLocalHu(v.checkedAt))}` : 'Még nem történt ellenőrzés.'}</div>
          </div>
          <span class="status-pill ${badgeClass}">${escapeHtml(badgeText)}</span>
        </div>
        ${v.checkError ? `<div class="info-banner" style="margin-top:10px;">${escapeHtml(v.checkError)}</div>` : ''}
        ${
          v.updateAvailable
            ? `<div class="settings-update-box">
                <p style="margin:0 0 8px;"><strong>Új verzió:</strong> ${escapeHtml(v.latestVersion)}${v.publishedAt ? ` (${escapeHtml(formatDateTimeHu(v.publishedAt))})` : ''}</p>
                ${v.releaseNotes ? `<pre class="release-notes-pre">${escapeHtml(String(v.releaseNotes).slice(0, 1200))}</pre>` : ''}
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
                  <button id="sys-apply-update-btn" type="button" class="btn btn-primary btn-sm"${isRO || !v.canAutoUpdate ? ' disabled' : ''}>Automatikus frissítés most</button>
                  ${v.downloadUrl ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(v.downloadUrl)}" target="_blank" rel="noopener">Kézi letöltés (WebDB.exe)</a>` : ''}
                  ${v.releaseUrl ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(v.releaseUrl)}" target="_blank" rel="noopener">Kiadási megjegyzések</a>` : ''}
                </div>
                ${!v.canAutoUpdate ? '<p class="form-hint">Az automatikus fájlcsere csak a Windows WebDB.exe futtatásakor érhető el.</p>' : ''}
              </div>`
            : ''
        }
        <div style="margin-top:12px;">
          <button id="sys-check-update-btn" type="button" class="btn btn-secondary btn-sm">Frissítés ellenőrzése most</button>
        </div>
        <div id="sys-update-msg" class="form-hint" style="margin-top:8px;"></div>
      </div>
    `;

    bodyEl.querySelector('#sys-check-update-btn')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        versionData = await api.getSystemVersion(true);
        onUpdateStatus?.(versionData);
        renderVersionTab();
      } catch (err) {
        onToast?.(err.message || 'Sikertelen ellenőrzés.', 'error');
        e.target.disabled = false;
      }
    });
    bodyEl.querySelector('#sys-apply-update-btn')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      const msg = bodyEl.querySelector('#sys-update-msg');
      if (msg) msg.textContent = 'Frissítés letöltése és előkészítése…';
      try {
        const res = await api.applySystemUpdate();
        if (msg) msg.textContent = res.message || 'Frissítés elindítva.';
        onToast?.(res.message || 'A frissítés elindult.', 'success');
      } catch (err) {
        if (msg) msg.textContent = err.message || 'A frissítés sikertelen.';
        onToast?.(err.message || 'A frissítés sikertelen.', 'error');
        e.target.disabled = false;
      }
    });
  }

  function renderActivityTab() {
    const online = presenceData?.online || [];
    const editing = presenceData?.editing || [];
    const parties = presenceData?.parties || state.parties || [];
    const onlineByParty = new Map();
    for (const s of online) {
      if (!onlineByParty.has(s.partyId)) onlineByParty.set(s.partyId, []);
      onlineByParty.get(s.partyId).push(s);
    }

    bodyEl.innerHTML = `
      <div class="settings-card">
        <div class="settings-row-split" style="margin-bottom:10px;">
          <div class="settings-card-title">Felhasználók online állapota és eszközei</div>
          <button id="sys-refresh-activity-btn" type="button" class="btn btn-secondary btn-sm">Frissítés</button>
        </div>
        <div class="activity-list">
          ${parties
            .map((p) => {
              const sessions = onlineByParty.get(p.id) || [];
              const isOnline = sessions.length > 0;
              const ed = editing.find((x) => x.partyId === p.id);
              const deviceSummary = isOnline
                ? sessions.map((s) => `${deviceGlyph(s.deviceCategory)} ${s.deviceCategory} (${s.deviceDetail || ''})`).join(', ')
                : p.lastDevice || 'Ismeretlen eszköz';
              return `
                <div class="activity-item">
                  <div class="activity-item-main">
                    <span class="presence-dot${isOnline ? ' online' : ''}" aria-hidden="true"></span>
                    <div>
                      <strong>${escapeHtml(p.name)}</strong>
                      ${p.role === 'readonly' ? '<span class="role-badge-ro">Csak olvasható</span>' : ''}
                      <div class="form-hint">${escapeHtml(deviceSummary)}${p.lastIp ? ` · ${escapeHtml(p.lastIp)}` : ''}</div>
                    </div>
                  </div>
                  <div class="activity-item-right">
                    ${isOnline ? '<span class="status-pill pill-ok">Most online</span>' : `<span class="form-hint">Utoljára: ${escapeHtml(formatDateTimeHu(p.lastSeenAt) || 'még nem')}</span>`}
                    ${ed ? `<div class="editing-pill-mini">Szerkeszti: ${escapeHtml(ed.targetLabel || 'sor')}</div>` : ''}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
    bodyEl.querySelector('#sys-refresh-activity-btn')?.addEventListener('click', loadAndRenderTab);
  }

  function renderMigrationTab() {
    const dataDir = sysConfig?.dataDir || '';
    bodyEl.innerHTML = `
      <div class="settings-card">
        <div class="settings-card-title">JSON biztonsági mentés importálása</div>
        <p class="form-hint">Töltsön fel korábban exportált <code>.json</code> mentést. Importálás előtt automatikus biztonsági pillanatkép készül.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:8px;">
          <input id="imp-json-file" type="file" accept=".json,application/json"${isRO ? ' disabled' : ''}>
          <select id="imp-json-mode"${isRO ? ' disabled' : ''}>
            <option value="merge">Összefésülés (meglévők megtartásával)</option>
            <option value="replace">Teljes csere (felülírja a jelenlegi adatokat)</option>
          </select>
          <button id="imp-json-btn" type="button" class="btn btn-primary btn-sm"${isRO ? ' disabled' : ''}>JSON importálása</button>
        </div>
        <div id="imp-json-preview" class="form-hint" style="margin-top:6px;"></div>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">Teljes költöztető csomag (.zip) — új gépre</div>
        <p class="form-hint">Egyetlen hordozható archívumba menti az adatbázist, mentéseket és igény szerint a beállításokat/programfájlokat.</p>
        <div style="display:flex;flex-direction:column;gap:6px;margin:8px 0;">
          <label class="checkbox-row"><input id="mig-inc-auth" type="checkbox" checked><span>Jelszavak és felek belefoglalása (aktív munkamenetek nélkül)</span></label>
          <label class="checkbox-row"><input id="mig-inc-prog" type="checkbox"><span>Programfájlok (WebDB.exe, .bat segédfájlok, útmutató) belefoglalása</span></label>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
          <button id="mig-export-btn" type="button" class="btn btn-secondary btn-sm"${isRO ? ' disabled' : ''}>Költöztető csomag letöltése (.zip)</button>
          <input id="mig-import-file" type="file" accept=".zip,application/zip"${isRO ? ' disabled' : ''}>
          <button id="mig-import-btn" type="button" class="btn btn-primary btn-sm"${isRO ? ' disabled' : ''}>ZIP visszaállítása</button>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">Egyéni adatmappa beállítása</div>
        <p class="form-hint">Jelenlegi mappa: <code>${escapeHtml(dataDir)}</code></p>
        <div class="form-field" style="margin-top:8px;">
          <label for="sys-datadir-input">Új adatmappa elérési útja</label>
          <input id="sys-datadir-input" type="text" value="${escapeHtml(dataDir)}" placeholder="pl. D:\\WebDB_Adatok"${isRO ? ' disabled' : ''}>
        </div>
        <label class="checkbox-row" style="margin-top:6px;">
          <input id="sys-datadir-copy" type="checkbox" checked${isRO ? ' disabled' : ''}>
          <span>Meglévő adatok és mentések másolása az új mappába</span>
        </label>
        <div style="margin-top:8px;">
          <button id="sys-datadir-save-btn" type="button" class="btn btn-secondary btn-sm"${isRO ? ' disabled' : ''}>Adatmappa mentése</button>
        </div>
      </div>
    `;

    bodyEl.querySelector('#imp-json-file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      const preview = bodyEl.querySelector('#imp-json-preview');
      pendingImportJson = null;
      if (!file) return;
      try {
        const text = await file.text();
        const obj = JSON.parse(text);
        pendingImportJson = obj;
        preview.textContent = `Fájl rendben: ${(obj.fields || []).length} mező, ${(obj.records || []).length} sor, ${(obj.trash || []).length} lomtár-elem.`;
      } catch {
        preview.textContent = 'Hiba: érvénytelen JSON fájl.';
      }
    });
    bodyEl.querySelector('#imp-json-btn')?.addEventListener('click', async (e) => {
      if (!pendingImportJson) {
        onToast?.('Előbb válasszon ki egy érvényes JSON mentési fájlt.', 'error');
        return;
      }
      const mode = bodyEl.querySelector('#imp-json-mode').value;
      e.target.disabled = true;
      try {
        const res = await api.importJson(mode, pendingImportJson);
        const r = res.result || {};
        onToast?.(`Import kész: +${r.recordsAdded || 0} új sor, ${r.recordsMerged || 0} összefésülve.`, 'success');
        await onReloadData?.();
        pendingImportJson = null;
      } catch (err) {
        onToast?.(err.message || 'Sikertelen importálás.', 'error');
      } finally {
        e.target.disabled = isRO;
      }
    });
    bodyEl.querySelector('#mig-export-btn')?.addEventListener('click', async () => {
      const includeAuth = bodyEl.querySelector('#mig-inc-auth').checked;
      const includeProgram = bodyEl.querySelector('#mig-inc-prog').checked;
      try {
        await api.downloadMigrationZip({ includeAuth, includeProgram });
        onToast?.('A költöztető csomag (.zip) letöltése elindult.', 'success');
      } catch (err) {
        onToast?.(err.message || 'Sikertelen exportálás.', 'error');
      }
    });
    bodyEl.querySelector('#mig-import-btn')?.addEventListener('click', async (e) => {
      const file = bodyEl.querySelector('#mig-import-file')?.files?.[0];
      if (!file) {
        onToast?.('Válasszon ki egy WebDB költöztető ZIP fájlt.', 'error');
        return;
      }
      e.target.disabled = true;
      try {
        const buf = await file.arrayBuffer();
        await api.importMigrationZip(buf);
        onToast?.('A költöztető csomag sikeresen visszaállítva!', 'success');
        await onReloadData?.();
      } catch (err) {
        onToast?.(err.message || 'Sikertelen ZIP importálás.', 'error');
      } finally {
        e.target.disabled = isRO;
      }
    });
    bodyEl.querySelector('#sys-datadir-save-btn')?.addEventListener('click', async (e) => {
      const dir = bodyEl.querySelector('#sys-datadir-input').value.trim();
      const copyExisting = bodyEl.querySelector('#sys-datadir-copy').checked;
      e.target.disabled = true;
      try {
        const res = await api.updateDataDir({ dataDir: dir, copyExisting });
        onToast?.(`Adatmappa frissítve: ${res.dataDir}`, 'success');
        await onReloadData?.();
      } catch (err) {
        onToast?.(err.message || 'Nem sikerült módosítani az adatmappát.', 'error');
      } finally {
        e.target.disabled = isRO;
      }
    });
  }

  function renderSystemTab() {
    const cfg = sysConfig?.config || {};
    const h = sysHealth || {};
    const res = h.resources || {};
    const jsonFiles = h.jsonHealth?.files || [];
    const diskPct = Math.min(100, Math.round(res.diskUsedPct || 0));
    const ramPct = Math.min(100, Math.round(res.ramUsedPct || 0));

    bodyEl.innerHTML = `
      <div class="settings-card">
        <div class="settings-card-title">Port-beállítás</div>
        <p class="form-hint">Jelenlegi port: <strong>${escapeHtml(h.port)}</strong>${h.portConflict ? ` (eredetileg kért port foglalt volt: ${escapeHtml(h.requestedPort)})` : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px;">
          <input id="sys-port-input" type="number" min="1" max="65535" value="${escapeHtml(h.port || cfg.defaultPort || 8080)}" style="width:110px;"${isRO ? ' disabled' : ''}>
          <button id="sys-port-auto-btn" type="button" class="btn btn-secondary btn-sm"${isRO ? ' disabled' : ''}>Szabad port keresése</button>
          <label class="checkbox-row" style="margin:0;"><input id="sys-port-default" type="checkbox" checked${isRO ? ' disabled' : ''}><span>Alapértelmezettként mentés</span></label>
          <button id="sys-port-save-btn" type="button" class="btn btn-primary btn-sm"${isRO ? ' disabled' : ''}>Mentés / Port váltás</button>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">Windows és futási viselkedés</div>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
          <label class="checkbox-row"><input id="sys-tray-toggle" type="checkbox" ${cfg.closeToTray ? 'checked' : ''}${isRO ? ' disabled' : ''}><span>Bezárás a tálcára (ablak bezárásakor ne lépjen ki teljesen)</span></label>
          <label class="checkbox-row"><input id="sys-sleep-toggle" type="checkbox" ${cfg.preventSleep ? 'checked' : ''}${isRO ? ' disabled' : ''}><span>Alvás megakadályozása futás közben</span></label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="sys-save-cfg-btn" type="button" class="btn btn-primary btn-sm"${isRO ? ' disabled' : ''}>Beállítások mentése</button>
            <button id="sys-power-plan-btn" type="button" class="btn btn-secondary btn-sm"${isRO ? ' disabled' : ''}>Windows energiagazdálkodás alkalmazása (ne kapcsoljon ki)</button>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-row-split" style="margin-bottom:8px;">
          <div class="settings-card-title">Rendszererőforrások és JSON fájlok állapota</div>
          <button id="sys-refresh-health-btn" type="button" class="btn btn-secondary btn-sm">Frissítés</button>
        </div>
        <div class="gauge-grid">
          <div class="gauge-box">
            <div class="gauge-label"><span>Lemezterület (${escapeHtml(formatBytesHu(res.diskFreeBytes))} szabad)</span><span>${diskPct}%</span></div>
            <div class="gauge-track"><div class="gauge-fill${diskPct >= 92 ? ' crit' : diskPct >= 80 ? ' warn' : ''}" style="width:${diskPct}%"></div></div>
          </div>
          <div class="gauge-box">
            <div class="gauge-label"><span>Rendszermemória (${escapeHtml(formatBytesHu(res.ramFreeBytes))} szabad)</span><span>${ramPct}%</span></div>
            <div class="gauge-track"><div class="gauge-fill${ramPct >= 90 ? ' crit' : ramPct >= 75 ? ' warn' : ''}" style="width:${ramPct}%"></div></div>
          </div>
        </div>
        <p class="form-hint" style="margin-top:8px;">
          WebDB memória: <strong>${escapeHtml(formatBytesHu(res.appHeapBytes))}</strong> · Aktív műveletek: <strong>${escapeHtml(h.activeOps ?? 0)}</strong> · Szerveridő: ${escapeHtml(formatUtcAndLocalHu(h.serverTimeUtc))}
        </p>
        <div class="health-file-list">
          ${jsonFiles
            .map(
              (f) => `
            <span class="health-chip ${f.healthy ? 'ok' : 'bad'}" title="${escapeHtml(f.error || f.path)}">
              ${escapeHtml(f.name)}: ${f.repaired ? 'Helyreállítva' : f.healthy ? 'Rendben' : 'Hiba'}
            </span>
          `,
            )
            .join('')}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
          <button id="sys-support-zip-btn" type="button" class="btn btn-secondary btn-sm">Támogatási csomag letöltése (.zip)</button>
          <button id="sys-shutdown-btn" type="button" class="btn btn-danger-ghost btn-sm"${isRO ? ' disabled' : ''}>Biztonságos leállítás (soft exit)</button>
        </div>
      </div>
    `;

    bodyEl.querySelector('#sys-refresh-health-btn')?.addEventListener('click', loadAndRenderTab);
    bodyEl.querySelector('#sys-port-auto-btn')?.addEventListener('click', async () => {
      try {
        const r = await api.switchPort({ auto: true, saveAsDefault: false, switchNow: false });
        bodyEl.querySelector('#sys-port-input').value = r.port;
        onToast?.(`Talált szabad port: ${r.port}`, 'success');
      } catch (err) {
        onToast?.(err.message || 'Nem sikerült szabad portot keresni.', 'error');
      }
    });
    bodyEl.querySelector('#sys-port-save-btn')?.addEventListener('click', async () => {
      const port = Number(bodyEl.querySelector('#sys-port-input').value);
      const saveAsDefault = bodyEl.querySelector('#sys-port-default').checked;
      try {
        const r = await api.switchPort({ port, saveAsDefault, switchNow: true });
        onToast?.(
          r.switched
            ? `Váltás a(z) ${r.port} portra folyamatban…`
            : `Port mentve: ${r.port}`,
          'success',
        );
      } catch (err) {
        onToast?.(err.message || 'Nem sikerült módosítani a portot.', 'error');
      }
    });
    bodyEl.querySelector('#sys-save-cfg-btn')?.addEventListener('click', async () => {
      const next = {
        ...(sysConfig?.config || {}),
        closeToTray: bodyEl.querySelector('#sys-tray-toggle').checked,
        preventSleep: bodyEl.querySelector('#sys-sleep-toggle').checked,
      };
      try {
        const r = await api.updateSystemConfig(next);
        sysConfig.config = r.config;
        onConfigSaved?.(r.config);
        onToast?.('Rendszerbeállítások elmentve.', 'success');
      } catch (err) {
        onToast?.(err.message || 'Nem sikerült menteni.', 'error');
      }
    });
    bodyEl.querySelector('#sys-power-plan-btn')?.addEventListener('click', async () => {
      try {
        const r = await api.applyWindowsPowerPlan();
        onToast?.(r.message || 'Windows energiabeállítás alkalmazva.', 'success');
      } catch (err) {
        onToast?.(err.message || 'Sikertelen Windows energiabeállítás.', 'error');
      }
    });
    bodyEl.querySelector('#sys-support-zip-btn')?.addEventListener('click', async () => {
      try {
        await api.downloadSupportBundle();
        onToast?.('A támogatási csomag (.zip) letöltése elindult.', 'success');
      } catch (err) {
        onToast?.(err.message || 'Nem sikerült letölteni a csomagot.', 'error');
      }
    });
    bodyEl.querySelector('#sys-shutdown-btn')?.addEventListener('click', async () => {
      try {
        const r = await api.requestShutdown();
        onToast?.(r.message || 'Biztonságos leállítás elindítva.', 'success');
        closeModal();
      } catch (err) {
        onToast?.(err.message || 'Nem sikerült elindítani a leállítást.', 'error');
      }
    });
  }

  function renderLogsTab() {
    const cfg = sysConfig?.config || {};
    const entries = logsData?.entries || [];
    bodyEl.innerHTML = `
      <div class="settings-card">
        <div class="settings-card-title">Naplózási beállítások</div>
        <div class="log-settings-row">
          <label class="inline-field">Törlés ennyi nap után: <input id="log-ret-days" type="number" min="1" max="3650" value="${escapeHtml(cfg.logRetentionDays || 30)}" style="width:72px;"${isRO ? ' disabled' : ''}></label>
          <label class="inline-field">Max méret (MB): <input id="log-max-mb" type="number" min="1" max="1024" value="${escapeHtml(cfg.logMaxMb || 20)}" style="width:72px;"${isRO ? ' disabled' : ''}></label>
          <label class="checkbox-row" style="margin:0;"><input id="log-verbose" type="checkbox" ${cfg.verboseLogging !== false ? 'checked' : ''}${isRO ? ' disabled' : ''}><span>Részletes naplózás</span></label>
          <button id="log-save-cfg-btn" type="button" class="btn btn-primary btn-sm"${isRO ? ' disabled' : ''}>Mentés</button>
        </div>
        <p class="form-hint">Jelenlegi méret: <strong>${escapeHtml(formatBytesHu(logsData?.sizeBytes || 0))}</strong> · Kapcsolja ki a részletes naplózást, ha lassítja a programot (a hibák és módosítások ettől függetlenül naplózódnak).</p>
      </div>

      <div class="settings-card">
        <div class="log-filter-row">
          <select id="log-filter-level">
            <option value=""${logFilter.level === '' ? ' selected' : ''}>Minden szint</option>
            <option value="error"${logFilter.level === 'error' ? ' selected' : ''}>Hiba (error)</option>
            <option value="warn"${logFilter.level === 'warn' ? ' selected' : ''}>Figyelmeztetés (warn)</option>
            <option value="info"${logFilter.level === 'info' ? ' selected' : ''}>Információ (info)</option>
          </select>
          <input id="log-filter-party" type="text" value="${escapeHtml(logFilter.party)}" placeholder="Fél szűrése…">
          <input id="log-filter-search" type="text" value="${escapeHtml(logFilter.search)}" placeholder="Keresés (ID, hiba…)" style="min-width:190px;">
          <button id="log-refresh-btn" type="button" class="btn btn-secondary btn-sm">Szűrés / Frissítés</button>
          <button id="log-bundle-btn" type="button" class="btn btn-secondary btn-sm">Támogatási ZIP</button>
        </div>
        <div class="table-wrap log-table-wrap">
          <table class="data-table data-table-compact">
            <thead>
              <tr>
                <th>Időpont</th>
                <th>Szint</th>
                <th>Fél / Eszköz</th>
                <th>Üzenet / Hiba</th>
                <th>Request ID</th>
              </tr>
            </thead>
            <tbody>
              ${
                entries.length === 0
                  ? '<tr><td colspan="5" class="muted-text">Nincs megjeleníthető naplóbejegyzés.</td></tr>'
                  : entries
                      .map(
                        (e) => `
                  <tr>
                    <td class="mono-sm">${escapeHtml(formatDateTimeHu(e.timestampUtc || e.timestampLocal))}</td>
                    <td><span class="log-lvl log-lvl-${escapeHtml(e.level)}">${escapeHtml(e.level)}</span></td>
                    <td>${escapeHtml(e.partyName || '—')}<div class="form-hint">${escapeHtml(e.deviceType || e.clientIp || '')}</div></td>
                    <td>${escapeHtml(e.message || '')}${e.error ? `<div class="log-err-line">${escapeHtml(e.error)}</div>` : ''}</td>
                    <td class="mono-sm">${escapeHtml(e.requestId || '—')}</td>
                  </tr>`,
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    bodyEl.querySelector('#log-save-cfg-btn')?.addEventListener('click', async () => {
      const next = {
        ...(sysConfig?.config || {}),
        logRetentionDays: Number(bodyEl.querySelector('#log-ret-days').value || 30),
        logMaxMb: Number(bodyEl.querySelector('#log-max-mb').value || 20),
        verboseLogging: bodyEl.querySelector('#log-verbose').checked,
      };
      try {
        const r = await api.updateSystemConfig(next);
        sysConfig.config = r.config;
        onConfigSaved?.(r.config);
        onToast?.('Naplózási beállítások mentve.', 'success');
      } catch (err) {
        onToast?.(err.message || 'Sikertelen mentés.', 'error');
      }
    });
    bodyEl.querySelector('#log-refresh-btn')?.addEventListener('click', () => {
      logFilter = {
        level: bodyEl.querySelector('#log-filter-level').value,
        party: bodyEl.querySelector('#log-filter-party').value.trim(),
        search: bodyEl.querySelector('#log-filter-search').value.trim(),
      };
      loadAndRenderTab();
    });
    bodyEl.querySelector('#log-bundle-btn')?.addEventListener('click', () => api.downloadSupportBundle());
  }

  loadAndRenderTab();
}

export function openSnapshotBrowserModal({ state, api, onToast, onRestored, onConfigUpdated }) {
  let summary = null;
  let selectedName = null;
  let selectedSnap = null;
  let previewTab = 'table'; // 'table' | 'board' | 'json'

  const dialog = openModalShell({
    id: 'modal-snapshots',
    title: 'Pillanatképek böngészője',
    wide: true,
    bodyHtml: `<div id="snap-browser-body"><p class="muted-text">Pillanatképek betöltése…</p></div>`,
    footerHtml: `<button type="button" class="btn btn-primary" data-modal-close>Bezárás</button>`,
  });
  const bodyEl = dialog.querySelector('#snap-browser-body');
  const isRO = Boolean(state.isReadOnly);

  async function refresh(pickFirst = true) {
    try {
      summary = await api.listSnapshots();
      if (pickFirst && !selectedName && summary.snapshots.length > 0) {
        selectedName = summary.snapshots[0].name;
      }
      if (selectedName && !summary.snapshots.some((s) => s.name === selectedName)) {
        selectedName = summary.snapshots[0]?.name || null;
      }
      selectedSnap = selectedName ? await api.getSnapshot(selectedName) : null;
      render();
    } catch (err) {
      bodyEl.innerHTML = `<div class="form-error">${escapeHtml(err.message || 'Nem sikerült betölteni a pillanatképeket.')}</div>`;
    }
  }

  function render() {
    if (!summary) return;
    const totalMB = (summary.totalBytes / (1024 * 1024)).toFixed(2).replace('.', ',');
    const selectedMeta = summary.snapshots.find((s) => s.name === selectedName) || null;
    const limitBanner = summary.atLimit || summary.nearLimit
      ? `<div class="notice-inline ${summary.atLimit ? 'notice-danger' : 'notice-warn'}">
          <span><strong>${summary.atLimit ? 'Elérte a napi pillanatkép limitet!' : 'Közeledik a pillanatkép limithez.'}</strong> (${summary.count}/${summary.maxCount} db, ${totalMB}/${summary.maxMb} MB)</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button id="snap-prune-btn" type="button" class="btn btn-secondary btn-sm"${isRO ? ' disabled' : ''}>Régi pillanatképek törlése</button>
            <button id="snap-inc-limit-btn" type="button" class="btn btn-primary btn-sm"${isRO ? ' disabled' : ''}>Limit növelése (+20 db / +50 MB)</button>
          </div>
        </div>`
      : '';

    let rightHtml = '<p class="muted-text">Válasszon egy pillanatképet a bal oldali listából.</p>';
    if (selectedSnap && selectedMeta) {
      let paneHtml = '';
      if (previewTab === 'table') {
        paneHtml = `
          ${selectedMeta.hasTablePreview ? `<div class="snap-img-wrap"><img src="/api/snapshots/${encodeURIComponent(selectedMeta.name)}/preview/table" alt="Táblázat előnézet"></div>` : ''}
          ${renderSnapshotTablePreview(selectedSnap)}
        `;
      } else if (previewTab === 'board') {
        paneHtml = `
          ${selectedMeta.hasBoardPreview ? `<div class="snap-img-wrap"><img src="/api/snapshots/${encodeURIComponent(selectedMeta.name)}/preview/board" alt="Folyamat előnézet"></div>` : ''}
          ${renderSnapshotBoardPreview(selectedSnap)}
        `;
      } else {
        paneHtml = `<pre class="snap-json-pre">${escapeHtml(JSON.stringify(selectedSnap, null, 2))}</pre>`;
      }

      rightHtml = `
        <div class="snap-detail-top">
          <div>
            <strong>${escapeHtml(selectedMeta.name)}</strong>
            <div class="form-hint">${escapeHtml(formatDateTimeHu(selectedMeta.createdAt))} · ${selectedMeta.recordCount} sor · ${selectedMeta.fieldCount} mező · ${escapeHtml(formatBytesHu(selectedMeta.sizeBytes))}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button id="snap-dl-btn" type="button" class="btn btn-secondary btn-sm">Letöltés (.json)</button>
            <button id="snap-copy-btn" type="button" class="btn btn-ghost btn-sm">Másolás</button>
            <button id="snap-restore-btn" type="button" class="btn btn-primary btn-sm"${isRO ? ' disabled' : ''}>Visszaállítás</button>
            <button id="snap-del-btn" type="button" class="btn btn-danger-ghost btn-sm"${isRO ? ' disabled' : ''}>Törlés</button>
          </div>
        </div>
        <div class="settings-tabs" style="margin:8px 0;">
          <button type="button" class="settings-tab${previewTab === 'table' ? ' active' : ''}" data-ptab="table">Táblázat nézet</button>
          <button type="button" class="settings-tab${previewTab === 'board' ? ' active' : ''}" data-ptab="board">Folyamat nézet</button>
          <button type="button" class="settings-tab${previewTab === 'json' ? ' active' : ''}" data-ptab="json">Pillanatkép fájl (.json)</button>
        </div>
        <div class="snap-pane">${paneHtml}</div>
      `;
    }

    bodyEl.innerHTML = `
      <div class="snap-meta-bar">
        <span><strong>Utolsó napi:</strong> ${escapeHtml(summary.lastDailyAt ? formatDateTimeHu(summary.lastDailyAt) : 'nincs')}</span>
        <span><strong>Utolsó írás előtti:</strong> ${escapeHtml(summary.lastPreWriteAt ? formatDateTimeHu(summary.lastPreWriteAt) : 'nincs')}</span>
        <span><strong>Böngésző (offline):</strong> ${escapeHtml(state.snapshotSavedAt ? formatDateTimeHu(state.snapshotSavedAt) : 'nincs')}</span>
        <span><strong>Tárhely:</strong> ${summary.count}/${summary.maxCount} db (${totalMB}/${summary.maxMb} MB)</span>
        <button id="snap-create-now-btn" type="button" class="btn btn-primary btn-sm"${isRO ? ' disabled' : ''}>+ Új pillanatkép most</button>
      </div>
      ${limitBanner}
      <div class="snap-split">
        <div class="snap-list">
          ${
            summary.snapshots.length === 0
              ? '<p class="muted-text" style="padding:10px;">Még nincs mentett pillanatkép.</p>'
              : summary.snapshots
                  .map(
                    (s) => `
                <button type="button" class="snap-list-item${s.name === selectedName ? ' active' : ''}" data-snap-pick="${escapeHtml(s.name)}">
                  <span class="snap-item-name">${escapeHtml(s.backupDate || s.name)}</span>
                  <span class="snap-item-meta">${s.recordCount} sor · ${escapeHtml(formatBytesHu(s.sizeBytes))}</span>
                </button>
              `,
                  )
                  .join('')
          }
        </div>
        <div class="snap-detail">${rightHtml}</div>
      </div>
    `;

    bodyEl.querySelector('#snap-create-now-btn')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const res = await api.createSnapshot();
        selectedName = res.snapshot?.name || selectedName;
        onToast?.('Új pillanatkép létrehozva.', 'success');
        await refresh(false);
      } catch (err) {
        onToast?.(err.message || 'Sikertelen pillanatkép-készítés.', 'error');
        e.target.disabled = isRO;
      }
    });
    bodyEl.querySelector('#snap-prune-btn')?.addEventListener('click', async () => {
      try {
        const keep = Math.max(1, Math.floor(summary.maxCount / 2));
        const res = await api.pruneSnapshots(keep);
        onToast?.(`${res.removed || 0} régi pillanatkép törölve.`, 'success');
        await refresh(true);
      } catch (err) {
        onToast?.(err.message || 'Sikertelen törlés.', 'error');
      }
    });
    bodyEl.querySelector('#snap-inc-limit-btn')?.addEventListener('click', async () => {
      try {
        const cfgRes = await api.getSystemConfig();
        const next = {
          ...(cfgRes.config || {}),
          maxDailySnapshots: (summary.maxCount || 30) + 20,
          maxDailySnapshotsMb: (summary.maxMb || 50) + 50,
        };
        await api.updateSystemConfig(next);
        onConfigUpdated?.(next);
        onToast?.('Pillanatkép limit megnövelve.', 'success');
        await refresh(false);
      } catch (err) {
        onToast?.(err.message || 'Nem sikerült növelni a limitet.', 'error');
      }
    });
    bodyEl.querySelectorAll('[data-snap-pick]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        selectedName = btn.dataset.snapPick;
        selectedSnap = await api.getSnapshot(selectedName);
        render();
      });
    });
    bodyEl.querySelectorAll('[data-ptab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        previewTab = btn.dataset.ptab;
        render();
      });
    });
    bodyEl.querySelector('#snap-dl-btn')?.addEventListener('click', () => api.downloadSnapshotJson(selectedName));
    bodyEl.querySelector('#snap-copy-btn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(selectedSnap, null, 2));
        onToast?.('Pillanatkép JSON kimásolva.', 'success');
      } catch {
        onToast?.('A másolás nem sikerült.', 'error');
      }
    });
    bodyEl.querySelector('#snap-restore-btn')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        await api.importJson('replace', selectedSnap);
        onToast?.('Adatbázis visszaállítva a kiválasztott pillanatképből!', 'success');
        await onRestored?.();
        closeModal();
      } catch (err) {
        onToast?.(err.message || 'Nem sikerült visszaállítani.', 'error');
        e.target.disabled = isRO;
      }
    });
    bodyEl.querySelector('#snap-del-btn')?.addEventListener('click', async () => {
      try {
        await api.deleteSnapshot(selectedName);
        selectedName = null;
        onToast?.('Pillanatkép törölve.', 'success');
        await refresh(true);
      } catch (err) {
        onToast?.(err.message || 'Nem sikerült törölni.', 'error');
      }
    });
  }

  refresh(true);
}

export function openEmptyTrashModal({ deletedCount, changesCount, onConfirm }) {
  const PHRASE = 'LOMTÁR VÉGLEGES TÖRLÉSE';
  let step = 1;

  const dialog = openModalShell({
    id: 'modal-empty-trash',
    title: 'Lomtár végleges ürítése',
    bodyHtml: '<div id="empty-trash-body"></div>',
    footerHtml: '<div id="empty-trash-footer" class="modal-footer-group"></div>',
  });
  const bodyEl = dialog.querySelector('#empty-trash-body');
  const footerEl = dialog.querySelector('#empty-trash-footer');

  function render() {
    if (step === 1) {
      bodyEl.innerHTML = `
        <div class="step-badge">1 / 3. lépés</div>
        <p style="margin:8px 0;">Biztosan ki szeretné üríteni a lomtárat?</p>
        <div class="delete-preview">
          <div><strong>Törölt sorok:</strong> ${deletedCount} db</div>
          <div><strong>Módosítási előzmények:</strong> ${changesCount} db</div>
        </div>
      `;
      footerEl.innerHTML = `
        <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
        <button id="et-next-1" type="button" class="btn btn-danger">Tovább (1/3)</button>
      `;
      dialog.querySelector('#et-next-1').addEventListener('click', () => { step = 2; render(); });
    } else if (step === 2) {
      bodyEl.innerHTML = `
        <div class="step-badge danger">2 / 3. lépés</div>
        <p style="margin:8px 0;"><strong>Teljesen biztos benne?</strong></p>
        <p class="form-error">Ez a művelet visszavonhatatlanul eltávolítja az összes lomtárban lévő elemet és mezőszintű módosítási előzményt. Nincs visszaállítási lehetőség!</p>
      `;
      footerEl.innerHTML = `
        <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
        <button id="et-next-2" type="button" class="btn btn-danger">Igen, teljesen biztos vagyok (2/3)</button>
      `;
      dialog.querySelector('#et-next-2').addEventListener('click', () => { step = 3; render(); });
    } else {
      bodyEl.innerHTML = `
        <div class="step-badge danger">3 / 3. lépés — Végleges megerősítés</div>
        <p style="margin:8px 0;">A végleges törléshez írja be pontosan az alábbi szöveget:</p>
        <div class="confirm-phrase-box"><code>${escapeHtml(PHRASE)}</code></div>
        <input id="et-phrase-input" type="text" placeholder="Írja be a megerősítő szöveget…" autocomplete="off" style="margin-top:8px;">
        <div id="et-err" class="form-error hidden" style="margin-top:8px;"></div>
      `;
      footerEl.innerHTML = `
        <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
        <button id="et-confirm-btn" type="button" class="btn btn-danger" disabled>LOMTÁR VÉGLEGES TÖRLÉSE — nincs visszaút!</button>
      `;
      const input = dialog.querySelector('#et-phrase-input');
      const confirmBtn = dialog.querySelector('#et-confirm-btn');
      const errBox = dialog.querySelector('#et-err');
      input.addEventListener('input', () => {
        confirmBtn.disabled = input.value.trim() !== PHRASE;
      });
      requestAnimationFrame(() => input.focus());
      confirmBtn.addEventListener('click', async () => {
        confirmBtn.disabled = true;
        errBox.classList.add('hidden');
        try {
          await onConfirm(3, input.value.trim());
          closeModal();
        } catch (err) {
          errBox.textContent = err.message || 'Nem sikerült üríteni a lomtárat.';
          errBox.classList.remove('hidden');
          confirmBtn.disabled = false;
        }
      });
    }
    footerEl.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', () => closeModal()));
  }

  render();
}

export function openPasteImportModal({ rawText, fields, onImport }) {
  const editableFields = (fields || []).filter((f) => f.type !== 'formula');
  const parsed = parseClipboardTable(rawText || '');
  let inferred = inferColumnMapping(parsed.rows, editableFields);
  let hasHeaderRow = inferred.hasHeaderRow;
  let mapping = [...inferred.mapping];

  const dialog = openModalShell({
    id: 'modal-paste-import',
    title: 'Intelligens beillesztés Excelből / vágólapról',
    wide: true,
    bodyHtml: '<div id="paste-import-body"></div>',
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button id="paste-submit-btn" type="button" class="btn btn-primary">Importálás</button>
    `,
  });
  const bodyEl = dialog.querySelector('#paste-import-body');
  const submitBtn = dialog.querySelector('#paste-submit-btn');

  function currentDataRows() {
    return hasHeaderRow ? parsed.rows.slice(1) : parsed.rows;
  }

  function render() {
    if (parsed.rows.length === 0) {
      bodyEl.innerHTML = `
        <p class="muted-text">Illessze be ide az Excelből vagy táblázatból másolt sorokat (Ctrl+V):</p>
        <textarea id="paste-manual-ta" rows="6" placeholder="Oszlop1\tOszlop2\nÉrték1\tÉrték2"></textarea>
      `;
      submitBtn.disabled = true;
      bodyEl.querySelector('#paste-manual-ta')?.addEventListener('input', (e) => {
        const next = parseClipboardTable(e.target.value);
        if (next.rows.length > 0) {
          parsed.rows = next.rows;
          parsed.colCount = next.colCount;
          inferred = inferColumnMapping(parsed.rows, editableFields);
          hasHeaderRow = inferred.hasHeaderRow;
          mapping = [...inferred.mapping];
          submitBtn.disabled = false;
          render();
        }
      });
      return;
    }

    const dataRows = currentDataRows();
    submitBtn.disabled = dataRows.length === 0;
    submitBtn.textContent = `${dataRows.length} sor hozzáadása`;

    const colSelects = [];
    for (let c = 0; c < parsed.colCount; c++) {
      const opts = [
        `<option value="">— Kihagyás —</option>`,
        ...editableFields.map(
          (f) => `<option value="${escapeHtml(f.id)}"${mapping[c] === f.id ? ' selected' : ''}>${escapeHtml(f.name)} (${escapeHtml(fieldTypeLabelHu(f.type))})</option>`,
        ),
      ].join('');
      colSelects.push(`<th><select data-map-col="${c}" class="paste-map-select">${opts}</select></th>`);
    }

    const previewRows = dataRows
      .slice(0, 8)
      .map(
        (r) =>
          `<tr>${Array.from({ length: parsed.colCount }, (_, c) => `<td>${escapeHtml(r[c] ?? '')}</td>`).join('')}</tr>`,
      )
      .join('');

    bodyEl.innerHTML = `
      <label class="checkbox-row" style="margin-bottom:8px;">
        <input id="paste-has-header" type="checkbox" ${hasHeaderRow ? 'checked' : ''}>
        <span>Az első sor fejléc (mezőnevek)</span>
      </label>
      <div class="table-wrap">
        <table class="data-table data-table-compact">
          <thead><tr>${colSelects.join('')}</tr></thead>
          <tbody>${previewRows}</tbody>
        </table>
      </div>
      ${dataRows.length > 8 ? `<p class="form-hint">Első 8 / ${dataRows.length} sor látható.</p>` : ''}
      <div id="paste-err" class="form-error hidden" style="margin-top:8px;"></div>
    `;

    bodyEl.querySelector('#paste-has-header')?.addEventListener('change', (e) => {
      hasHeaderRow = e.target.checked;
      render();
    });
    bodyEl.querySelectorAll('[data-map-col]').forEach((sel) => {
      sel.addEventListener('change', () => {
        mapping[Number(sel.dataset.mapCol)] = sel.value;
      });
    });
  }

  submitBtn.addEventListener('click', async () => {
    const dataRows = currentDataRows();
    const fieldById = new Map(editableFields.map((f) => [f.id, f]));
    const items = dataRows
      .map((row) => {
        const values = {};
        let hasAny = false;
        for (let c = 0; c < mapping.length; c++) {
          const fid = mapping[c];
          if (!fid) continue;
          const field = fieldById.get(fid);
          if (!field) continue;
          const coerced = coercePastedValue(field, row[c]);
          values[fid] = coerced;
          if (coerced !== null && coerced !== '' && coerced !== false) hasAny = true;
        }
        return hasAny ? values : null;
      })
      .filter(Boolean);

    if (items.length === 0) return;
    submitBtn.disabled = true;
    const errBox = bodyEl.querySelector('#paste-err');
    try {
      await onImport(items);
      closeModal();
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message || 'Sikertelen importálás.';
        errBox.classList.remove('hidden');
      }
      submitBtn.disabled = false;
    }
  });

  render();
}

export function openBulkEditModal({ count, fields, onSubmit }) {
  const editableFields = (fields || []).filter((f) => f.type !== 'formula');
  if (editableFields.length === 0) return;
  let activeField = editableFields[0];

  const dialog = openModalShell({
    id: 'modal-bulk-edit',
    title: `Csoportos módosítás (${count} sor)`,
    bodyHtml: `
      <form id="bulk-edit-form" novalidate class="stack-form">
        <div class="form-field">
          <label for="bulk-field-select">Módosítandó mező</label>
          <select id="bulk-field-select">
            ${editableFields.map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)} (${escapeHtml(fieldTypeLabelHu(f.type))})</option>`).join('')}
          </select>
        </div>
        <div id="bulk-value-wrap" class="form-field"></div>
        <div id="bulk-err" class="form-error hidden"></div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Mégse</button>
      <button type="submit" form="bulk-edit-form" class="btn btn-primary">Alkalmazás ${count} sorra</button>
    `,
  });

  const sel = dialog.querySelector('#bulk-field-select');
  const wrap = dialog.querySelector('#bulk-value-wrap');
  const errBox = dialog.querySelector('#bulk-err');

  function renderValueControl() {
    const f = activeField;
    if (f.type === 'boolean') {
      wrap.innerHTML = `<label class="checkbox-row"><input id="bulk-val-input" type="checkbox"><span>Igen (bejelölve) / Nem (üresen)</span></label>`;
    } else if (f.type === 'select') {
      const opts = (f.options || []).map((o) => `<option value="${escapeHtml(o)}"></option>`).join('');
      wrap.innerHTML = `<label for="bulk-val-input">Új érték</label><input id="bulk-val-input" type="text" list="bulk-val-list" autocomplete="off"><datalist id="bulk-val-list">${opts}</datalist>`;
    } else if (f.type === 'date') {
      wrap.innerHTML = `<label for="bulk-val-input">Új dátum</label><input id="bulk-val-input" type="date">`;
    } else if (f.type === 'number') {
      wrap.innerHTML = `<label for="bulk-val-input">Új szám</label><input id="bulk-val-input" type="text" inputmode="decimal" placeholder="pl. 10 vagy =10*2">`;
    } else {
      wrap.innerHTML = `<label for="bulk-val-input">Új érték</label><input id="bulk-val-input" type="text">`;
    }
  }

  sel.addEventListener('change', () => {
    activeField = editableFields.find((f) => f.id === sel.value) || editableFields[0];
    renderValueControl();
  });
  renderValueControl();

  dialog.querySelector('#bulk-edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    const inp = wrap.querySelector('#bulk-val-input');
    const val = activeField.type === 'boolean' ? inp.checked : inp.value.trim();
    try {
      await onSubmit({ [activeField.id]: val });
      closeModal();
    } catch (err) {
      errBox.textContent = err.message || 'Sikertelen csoportos módosítás.';
      errBox.classList.remove('hidden');
    }
  });
}

export function openDuplicateDecisionModal({
  matches,
  fields,
  onKeepOriginal,
  onMerge,
  onCreateAnyway,
  onIgnore,
}) {
  const top = matches[0];
  const isPartial = top.matchType === 'partial';
  const dialog = openModalShell({
    id: 'modal-duplicate-decision',
    title: isPartial ? 'Hasonló bejegyzés található' : 'Pontos duplikátum észlelve',
    wide: true,
    bodyHtml: `
      <p style="margin:0 0 10px;">
        ${
          matches.length === 1
            ? `Egy már létező sor <strong>${isPartial ? 'részben' : 'teljesen'}</strong> megegyezik az új bejegyzéssel.`
            : `${matches.length} hasonló sor található az adatbázisban.`
        }
      </p>
      <div class="dup-list">
        ${matches
          .slice(0, 3)
          .map(
            (m) => `
          <div class="dup-card">
            <div class="dup-card-head">
              <span class="status-pill ${m.matchType === 'exact' ? 'pill-warn' : 'pill-neutral'}">${m.matchType === 'exact' ? 'Pontos egyezés' : 'Részleges egyezés'}</span>
              <span class="form-hint">${Math.round(m.score * 100)}% egyezés</span>
            </div>
            <div class="dup-fields">
              ${m.matchedFields.map((f) => `<div><strong>${escapeHtml(f.name)}:</strong> ${escapeHtml(String(f.value))}</div>`).join('')}
              ${
                m.differingFields.length
                  ? `<div class="dup-diff"><strong>Eltérő mezők:</strong> ${m.differingFields.map((d) => `${escapeHtml(d.name)} („${escapeHtml(String(d.existingVal || 'üres'))}” → „${escapeHtml(String(d.newVal || 'üres'))}”)`).join(', ')}</div>`
                  : ''
              }
            </div>
          </div>
        `,
          )
          .join('')}
      </div>
    `,
    footerHtml: `
      <div class="modal-footer-group" style="flex-wrap:wrap;justify-content:flex-end;">
        <button id="dup-keep-btn" type="button" class="btn btn-secondary btn-sm">Eredeti megtartása</button>
        <button id="dup-ignore-btn" type="button" class="btn btn-secondary btn-sm">Figyelmen kívül hagyás</button>
        ${isPartial && onMerge ? '<button id="dup-merge-btn" type="button" class="btn btn-primary btn-sm">Összevonás</button>' : ''}
        <button id="dup-create-btn" type="button" class="btn btn-secondary btn-sm">Duplikátum létrehozása</button>
      </div>
    `,
  });

  dialog.querySelector('#dup-keep-btn')?.addEventListener('click', () => { closeModal(); onKeepOriginal?.(top); });
  dialog.querySelector('#dup-ignore-btn')?.addEventListener('click', async () => { closeModal(); await onIgnore?.(matches.map((m) => m.record.id)); });
  dialog.querySelector('#dup-merge-btn')?.addEventListener('click', async () => { closeModal(); await onMerge?.(top.record); });
  dialog.querySelector('#dup-create-btn')?.addEventListener('click', async () => { closeModal(); await onCreateAnyway?.(); });
}

export function openDevicesModal({ presence, parties, currentParty, currentDevice }) {
  const online = presence?.online || [];
  const editing = presence?.editing || [];
  openModalShell({
    id: 'modal-devices',
    title: 'Jelenlegi eszköz és online felhasználók',
    bodyHtml: `
      <div class="delete-preview" style="margin-bottom:12px;">
        <strong>Az Ön jelenlegi eszköze:</strong> ${escapeHtml(deviceGlyph(currentDevice?.category))} ${escapeHtml(currentDevice?.category || 'Egyéb')} (${escapeHtml(currentDevice?.detail || 'Böngésző')})
        <div class="form-hint">Felhasználó: ${escapeHtml(currentParty?.name || '')}${currentParty?.role === 'readonly' ? ' · Csak olvasható' : ''}</div>
      </div>
      <div class="activity-list">
        ${(parties || [])
          .map((p) => {
            const sess = online.filter((s) => s.partyId === p.id);
            const ed = editing.find((x) => x.partyId === p.id);
            return `
              <div class="activity-item">
                <div class="activity-item-main">
                  <span class="presence-dot${sess.length > 0 ? ' online' : ''}"></span>
                  <div>
                    <strong>${escapeHtml(p.name)}</strong>
                    <div class="form-hint">${sess.length > 0 ? sess.map((s) => `${deviceGlyph(s.deviceCategory)} ${s.deviceCategory} (${s.deviceDetail})`).join(', ') : p.lastDevice || 'Nincs adat'}</div>
                  </div>
                </div>
                <div class="activity-item-right">
                  ${sess.length > 0 ? '<span class="status-pill pill-ok">Online</span>' : `<span class="form-hint">${escapeHtml(formatDateTimeHu(p.lastSeenAt) || 'még nem lépett be')}</span>`}
                  ${ed ? `<div class="editing-pill-mini">Szerkeszti: ${escapeHtml(ed.targetLabel || '')}</div>` : ''}
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `,
    footerHtml: `<button type="button" class="btn btn-primary" data-modal-close>Bezárás</button>`,
  });
}

export function openPortConflictModal({ requestedPort, activePort, onSavePort }) {
  const dialog = openModalShell({
    id: 'modal-port-conflict',
    title: 'Portütközés észlelve',
    bodyHtml: `
      <p class="form-error" style="margin:0 0 10px;">
        A kért <strong>${escapeHtml(requestedPort)}</strong> port foglalt volt, ezért a WebDB automatikusan a(z) <strong>${escapeHtml(activePort)}</strong> porton indult el.
      </p>
      <p class="form-hint">Szeretné a(z) <strong>${escapeHtml(activePort)}</strong> portot alapértelmezettként menteni, vagy másik portra váltani?</p>
      <div class="form-field" style="margin-top:8px;">
        <label for="pc-port-input">Port száma</label>
        <input id="pc-port-input" type="number" min="1" max="65535" value="${escapeHtml(activePort)}">
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Csak most</button>
      <button id="pc-save-default" type="button" class="btn btn-primary">Beállítás alapértelmezettként</button>
    `,
  });
  dialog.querySelector('#pc-save-default').addEventListener('click', async () => {
    const p = Number(dialog.querySelector('#pc-port-input').value || activePort);
    await onSavePort?.({ port: p, saveAsDefault: true, switchNow: p !== activePort });
    closeModal();
  });
}

export function openAlreadyRunningModal({ port, onLaunchAnother }) {
  const dialog = openModalShell({
    id: 'modal-already-running',
    title: 'A WebDB már fut',
    bodyHtml: `
      <p style="margin:0 0 10px;">A WebDB már fut ezen a gépen a(z) <strong>${escapeHtml(port)}</strong> porton, ezért megnyitottuk a meglévő felületet.</p>
      <div class="info-banner">
        <strong>Figyelem:</strong> Második külön példány indítása megnövelt memória- és processzorhasználattal jár.
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-primary" data-modal-close>Maradok ezen az oldalon</button>
      <button id="ar-launch-btn" type="button" class="btn btn-secondary">Új példány indítása</button>
    `,
  });
  dialog.querySelector('#ar-launch-btn').addEventListener('click', async () => {
    await onLaunchAnother?.();
    closeModal();
  });
}
