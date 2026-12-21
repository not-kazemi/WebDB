import { escapeHtml, formatDateHu, formatNumberHu } from './format.js';

export function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

const KEY_ALIASES = {
  status: ['status', 'allapot', 'statusz'],
  created: ['letrehozta', 'created', 'author', 'keszitette', 'felhasznalo'],
  updated: ['modositotta', 'updated', 'editor'],
};

function tokenizeQuery(raw) {
  const tokens = [];
  const s = String(raw ?? '').trim();
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;

    let neg = false;
    if (s[i] === '-' && i + 1 < s.length && !/\s/.test(s[i + 1])) {
      neg = true;
      i++;
    }

    let token = '';
    while (i < s.length && !/\s/.test(s[i])) {
      if (s[i] === '"') {
        i++;
        while (i < s.length && s[i] !== '"') {
          token += s[i++];
        }
        if (i < s.length && s[i] === '"') i++;
      } else {
        token += s[i++];
      }
    }
    if (token) tokens.push({ raw: token, neg });
  }
  return tokens;
}

export function parseSearchQuery(query) {
  const raw = String(query ?? '').trim();
  if (!raw) {
    return { raw: '', terms: [], fieldFilters: [], hasAny: false };
  }
  const toks = tokenizeQuery(raw);
  const terms = [];
  const fieldFilters = [];

  for (const t of toks) {
    const colonIdx = t.raw.indexOf(':');
    if (colonIdx > 0 && colonIdx < t.raw.length - 1) {
      const key = normalizeText(t.raw.slice(0, colonIdx));
      let val = t.raw.slice(colonIdx + 1).trim();
      let op = 'contains';
      for (const candidate of ['>=', '<=', '!=', '>', '<', '=']) {
        if (val.startsWith(candidate)) {
          op = candidate;
          val = val.slice(candidate.length).trim();
          break;
        }
      }
      fieldFilters.push({ key, op, value: val, normValue: normalizeText(val), neg: t.neg });
    } else {
      terms.push({ text: t.raw, norm: normalizeText(t.raw), neg: t.neg });
    }
  }
  return { raw, terms, fieldFilters, hasAny: terms.length > 0 || fieldFilters.length > 0 };
}

function matchesCreatorFilter(record, creatorFilter, currentParty) {
  if (!creatorFilter || creatorFilter === 'all' || !currentParty) return true;
  const partyId = currentParty.id || '';
  const partyName = normalizeText(currentParty.name || '');
  const isMine =
    (record.createdById && partyId && record.createdById === partyId) ||
    (!record.createdById && partyName && normalizeText(record.createdBy || '') === partyName);
  if (creatorFilter === 'mine') return isMine;
  if (creatorFilter === 'others') return !isMine;
  return true;
}

function fieldValueSearchText(field, rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === '') return '';
  if (field.type === 'boolean') return rawVal ? 'igen' : 'nem';
  if (field.type === 'number' || field.type === 'formula') {
    return `${rawVal} ${formatNumberHu(rawVal)} ${field.prefix || ''} ${field.suffix || ''}`;
  }
  if (field.type === 'date') {
    return `${rawVal} ${formatDateHu(rawVal)}`;
  }
  return `${rawVal} ${field.prefix || ''} ${field.suffix || ''}`;
}

function resolveFieldForKey(key, fields) {
  if (KEY_ALIASES.created.includes(key)) return { special: 'createdBy' };
  if (KEY_ALIASES.updated.includes(key)) return { special: 'updatedBy' };
  if (KEY_ALIASES.status.includes(key)) {
    const f = fields.find((x) => x.type === 'select' && /allapot|status/.test(normalizeText(x.name)))
      || fields.find((x) => x.type === 'select');
    if (f) return { field: f };
  }
  const exact = fields.find((f) => normalizeText(f.name) === key);
  if (exact) return { field: exact };
  const partial = fields.find((f) => normalizeText(f.name).includes(key));
  if (partial) return { field: partial };
  return null;
}

function evalFieldFilter(record, fields, ff) {
  const target = resolveFieldForKey(ff.key, fields);
  if (!target) {
    // Unknown key: fall back to matching full text "key:val".
    const needle = normalizeText(`${ff.key}:${ff.value}`);
    const hit = fields.some((f) => normalizeText(fieldValueSearchText(f, record.values?.[f.id])).includes(needle));
    return ff.neg ? !hit : hit;
  }

  let rawVal = '';
  let fieldObj = null;
  if (target.special === 'createdBy') rawVal = record.createdBy || '';
  else if (target.special === 'updatedBy') rawVal = record.updatedBy || '';
  else {
    fieldObj = target.field;
    rawVal = record.values?.[fieldObj.id];
  }

  let matched = false;
  if (ff.op === 'contains') {
    const txt = fieldObj ? fieldValueSearchText(fieldObj, rawVal) : String(rawVal ?? '');
    matched = normalizeText(txt).includes(ff.normValue);
  } else if (fieldObj && (fieldObj.type === 'number' || fieldObj.type === 'formula')) {
    const nVal = rawVal === null || rawVal === undefined || rawVal === '' ? NaN : Number(rawVal);
    const nTar = Number(ff.value.replace(/\s+/g, '').replace(',', '.'));
    if (Number.isFinite(nVal) && Number.isFinite(nTar)) {
      if (ff.op === '=') matched = Math.abs(nVal - nTar) < 1e-9;
      else if (ff.op === '!=') matched = Math.abs(nVal - nTar) >= 1e-9;
      else if (ff.op === '>') matched = nVal > nTar;
      else if (ff.op === '>=') matched = nVal >= nTar;
      else if (ff.op === '<') matched = nVal < nTar;
      else if (ff.op === '<=') matched = nVal <= nTar;
    }
  } else {
    const normCur = normalizeText(fieldObj ? fieldValueSearchText(fieldObj, rawVal) : rawVal);
    if (ff.op === '=') matched = normalizeText(String(rawVal ?? '')) === ff.normValue;
    else if (ff.op === '!=') matched = normalizeText(String(rawVal ?? '')) !== ff.normValue;
    else if (ff.op === '>') matched = normCur > ff.normValue;
    else if (ff.op === '>=') matched = normCur >= ff.normValue;
    else if (ff.op === '<') matched = normCur < ff.normValue;
    else if (ff.op === '<=') matched = normCur <= ff.normValue;
  }

  return ff.neg ? !matched : matched;
}

export function recordMatchesQuery(record, fields, parsed, creatorFilter = 'all', currentParty = null) {
  if (!matchesCreatorFilter(record, creatorFilter, currentParty)) return false;
  if (!parsed || !parsed.hasAny) return true;

  for (const ff of parsed.fieldFilters) {
    if (!evalFieldFilter(record, fields, ff)) return false;
  }

  if (parsed.terms.length > 0) {
    const blobParts = fields.map((f) => fieldValueSearchText(f, record.values?.[f.id]));
    if (record.createdBy) blobParts.push(record.createdBy);
    if (record.updatedBy) blobParts.push(record.updatedBy);
    const haystack = normalizeText(blobParts.join(' '));
    for (const t of parsed.terms) {
      const hit = haystack.includes(t.norm);
      if (t.neg ? hit : !hit) return false;
    }
  }
  return true;
}

export function trashItemMatchesQuery(item, parsed, actorFilter = '') {
  const actorNorm = normalizeText(actorFilter);
  if (actorNorm) {
    const actor = normalizeText(item.deletedBy || item.changedBy || item.updatedBy || item.createdBy || '');
    if (!actor.includes(actorNorm)) return false;
  }
  if (!parsed || !parsed.hasAny) return true;

  const chunks = [];
  if (item.recordLabel) chunks.push(item.recordLabel);
  if (item.deletedBy) chunks.push(item.deletedBy);
  if (item.changedBy) chunks.push(item.changedBy);
  if (item.createdBy) chunks.push(item.createdBy);
  if (item.values && typeof item.values === 'object') {
    for (const v of Object.values(item.values)) {
      if (v !== null && v !== undefined) chunks.push(String(v));
    }
  }
  if (Array.isArray(item.changes)) {
    for (const c of item.changes) {
      chunks.push(c.fieldName || '', String(c.oldValue ?? ''), String(c.newValue ?? ''));
    }
  }
  const haystack = normalizeText(chunks.join(' '));
  for (const t of parsed.terms) {
    const hit = haystack.includes(t.norm);
    if (t.neg ? hit : !hit) return false;
  }
  for (const ff of parsed.fieldFilters) {
    const hit = haystack.includes(ff.normValue);
    if (ff.neg ? hit : !hit) return false;
  }
  return true;
}

export function highlightHtml(text, terms = []) {
  const raw = String(text ?? '');
  if (!raw || !Array.isArray(terms) || terms.length === 0) {
    return escapeHtml(raw);
  }
  const active = terms
    .filter((t) => t && !t.neg && t.norm && t.norm.length > 0)
    .map((t) => t.norm);
  if (active.length === 0) return escapeHtml(raw);

  // Map each normalized character back to its original UTF-16 code unit range.
  const normChars = [];
  const origStarts = [];
  const origEnds = [];
  let offset = 0;
  for (const ch of raw) {
    const len = ch.length;
    const stripped = normalizeText(ch);
    for (const sc of stripped) {
      normChars.push(sc);
      origStarts.push(offset);
      origEnds.push(offset + len);
    }
    offset += len;
  }
  const normStr = normChars.join('');
  const ranges = [];
  for (const needle of active) {
    let idx = 0;
    while (idx < normStr.length) {
      const found = normStr.indexOf(needle, idx);
      if (found < 0) break;
      ranges.push([origStarts[found], origEnds[found + needle.length - 1]]);
      idx = found + needle.length;
    }
  }
  if (ranges.length === 0) return escapeHtml(raw);

  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    if (ranges[i][0] <= prev[1]) {
      prev[1] = Math.max(prev[1], ranges[i][1]);
    } else {
      merged.push(ranges[i]);
    }
  }

  let out = '';
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) out += escapeHtml(raw.slice(cursor, start));
    out += `<mark class="search-hit">${escapeHtml(raw.slice(start, end))}</mark>`;
    cursor = end;
  }
  if (cursor < raw.length) out += escapeHtml(raw.slice(cursor));
  return out;
}

export function countCrossViewMatches({
  records = [],
  trashItems = [],
  trashChanges = [],
  fields = [],
  parsed,
  creatorFilter = 'all',
  currentParty = null,
  view = 'records',
  boardField = null,
  isCollapsed = null,
}) {
  const result = { trashMatches: 0, activeMatches: 0, collapsedMatches: [] };
  if (!parsed || !parsed.hasAny) return result;

  result.activeMatches = records.filter((r) => recordMatchesQuery(r, fields, parsed, creatorFilter, currentParty)).length;
  result.trashMatches =
    trashItems.filter((it) => trashItemMatchesQuery(it, parsed, '')).length +
    trashChanges.filter((ch) => trashItemMatchesQuery(ch, parsed, '')).length;

  if (view === 'board' && boardField && typeof isCollapsed === 'function') {
    const options = Array.isArray(boardField.options) ? boardField.options : [];
    const optSet = new Set(options);
    const counts = new Map();
    for (const r of records) {
      if (!recordMatchesQuery(r, fields, parsed, creatorFilter, currentParty)) continue;
      const val = String(r.values?.[boardField.id] ?? '').trim();
      const key = val && optSet.has(val) ? val : '';
      if (isCollapsed(boardField.id, key)) {
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    for (const [colKey, count] of counts.entries()) {
      result.collapsedMatches.push({
        colKey,
        label: colKey || 'Besorolatlan',
        count,
      });
    }
  }
  return result;
}
