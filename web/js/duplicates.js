import { normalizeText } from './search.js';

function isPopulated(field, val) {
  if (val === null || val === undefined) return false;
  if (field.type === 'boolean' || field.type === 'formula') return false;
  return String(val).trim() !== '';
}

function valuesMatch(field, a, b) {
  if (field.type === 'number') {
    const na = Number(String(a).replace(/\s+/g, '').replace(',', '.'));
    const nb = Number(String(b).replace(/\s+/g, '').replace(',', '.'));
    if (Number.isFinite(na) && Number.isFinite(nb)) {
      return Math.abs(na - nb) < 1e-9;
    }
  }
  return normalizeText(String(a).trim()) === normalizeText(String(b).trim());
}

export function findDuplicateMatches({
  candidateValues,
  fields,
  records,
  excludeRecordId = null,
  ignoredIds = [],
}) {
  const comparableFields = (fields || []).filter(
    (f) => f.type !== 'formula' && f.type !== 'boolean' && isPopulated(f, candidateValues?.[f.id]),
  );
  if (comparableFields.length === 0) return [];

  const ignoredSet = new Set(ignoredIds || []);
  const matches = [];

  for (const rec of records || []) {
    if (excludeRecordId && rec.id === excludeRecordId) continue;
    if (ignoredSet.has(rec.id)) continue;
    if (excludeRecordId && Array.isArray(rec.ignoredDuplicates) && rec.ignoredDuplicates.includes(excludeRecordId)) {
      continue;
    }

    const matchedFields = [];
    const differingFields = [];
    for (const f of comparableFields) {
      const existingVal = rec.values?.[f.id];
      const newVal = candidateValues?.[f.id];
      if (!isPopulated(f, existingVal)) {
        differingFields.push({ id: f.id, name: f.name, existingVal: '', newVal });
        continue;
      }
      if (valuesMatch(f, existingVal, newVal)) {
        matchedFields.push({ id: f.id, name: f.name, value: newVal });
      } else {
        differingFields.push({ id: f.id, name: f.name, existingVal, newVal });
      }
    }

    if (matchedFields.length === 0) continue;

    // Require strong signal: either all comparable fields match (exact), or a text field matches,
    // or at least 2 populated fields match (partial).
    const hasTextMatch = matchedFields.some((m) => {
      const f = comparableFields.find((x) => x.id === m.id);
      return f && (f.type === 'text' || f.type === 'textarea') && String(m.value).trim().length >= 2;
    });
    const allMatch = matchedFields.length === comparableFields.length;
    if (!allMatch && !hasTextMatch && matchedFields.length < 2) {
      continue;
    }

    // Check if existing record has extra populated fields not in candidate.
    let extraDiff = false;
    if (allMatch) {
      for (const f of fields || []) {
        if (f.type === 'formula' || f.type === 'boolean') continue;
        if (!isPopulated(f, candidateValues?.[f.id]) && isPopulated(f, rec.values?.[f.id])) {
          differingFields.push({ id: f.id, name: f.name, existingVal: rec.values[f.id], newVal: '' });
          extraDiff = true;
        }
      }
    }

    const score = matchedFields.length / comparableFields.length;
    matches.push({
      record: rec,
      matchType: allMatch && !extraDiff ? 'exact' : 'partial',
      score,
      matchedFields,
      differingFields,
    });
  }

  matches.sort((a, b) => {
    if (a.matchType !== b.matchType) return a.matchType === 'exact' ? -1 : 1;
    return b.score - a.score;
  });
  return matches;
}

export function buildMergedValues(existingRecord, candidateValues, fields) {
  const merged = { ...(existingRecord?.values || {}) };
  const updatedFields = [];

  for (const f of fields || []) {
    if (f.type === 'formula') continue;
    const cand = candidateValues?.[f.id];
    const oldVal = merged[f.id];

    if (f.type === 'boolean') {
      if (Boolean(cand) && !Boolean(oldVal)) {
        merged[f.id] = true;
        updatedFields.push({ id: f.id, name: f.name, oldVal: false, newVal: true });
      }
      continue;
    }
    const hasCand = cand !== null && cand !== undefined && String(cand).trim() !== '';
    if (!hasCand) continue;
    if (oldVal === null || oldVal === undefined || String(oldVal).trim() === '') {
      merged[f.id] = cand;
      updatedFields.push({ id: f.id, name: f.name, oldVal: '', newVal: cand });
    } else if (!valuesMatch(f, oldVal, cand)) {
      merged[f.id] = cand;
      updatedFields.push({ id: f.id, name: f.name, oldVal, newVal: cand });
    }
  }
  return { values: merged, updatedFields };
}
