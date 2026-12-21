const huCollator = new Intl.Collator('hu', {
  numeric: true,
  sensitivity: 'base',
});

function isEmptyValue(val, type) {
  if (val === null || val === undefined) {
    return true;
  }
  if (type === 'boolean') {
    return false;
  }
  if (typeof val === 'string') {
    return val.trim() === '';
  }
  return false;
}

function compareValues(a, b, type) {
  if (type === 'number' || type === 'formula') {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isNaN(na) && Number.isNaN(nb)) return 0;
    if (Number.isNaN(na)) return 1;
    if (Number.isNaN(nb)) return -1;
    return na - nb;
  }

  if (type === 'boolean') {
    return Number(Boolean(a)) - Number(Boolean(b));
  }

  if (type === 'date' || type === 'timestamp') {
    const sa = String(a);
    const sb = String(b);
    if (sa < sb) return -1;
    if (sa > sb) return 1;
    return 0;
  }

  return huCollator.compare(String(a), String(b));
}

export function sortRecords(records, fields, sortConfig) {
  const list = [...records];
  const key = sortConfig?.key || '__createdAt';
  const dir = sortConfig?.dir === 'asc' ? 'asc' : 'desc';
  const multiplier = dir === 'asc' ? 1 : -1;

  const fieldMap = new Map(fields.map((f) => [f.id, f]));
  const activeField = fieldMap.get(key);

  list.sort((ra, rb) => {
    let valA;
    let valB;
    let type = 'timestamp';

    if (key === '__createdAt') {
      valA = ra.createdAt;
      valB = rb.createdAt;
    } else if (key === '__updatedAt') {
      valA = ra.updatedAt;
      valB = rb.updatedAt;
    } else if (activeField) {
      valA = ra.values?.[key];
      valB = rb.values?.[key];
      type = activeField.type;
    } else {
      valA = ra.createdAt;
      valB = rb.createdAt;
    }

    const emptyA = isEmptyValue(valA, type);
    const emptyB = isEmptyValue(valB, type);
    // Keep empty values at the bottom in both ascending and descending order.
    if (emptyA && emptyB) {
      return ra.id.localeCompare(rb.id);
    }
    if (emptyA) return 1;
    if (emptyB) return -1;

    const cmp = compareValues(valA, valB, type);
    if (cmp !== 0) {
      return cmp * multiplier;
    }

    const createdCmp = compareValues(ra.createdAt, rb.createdAt, 'timestamp');
    if (createdCmp !== 0) {
      return createdCmp;
    }
    return ra.id.localeCompare(rb.id);
  });

  return list;
}

export function sortBoardColumnRecords(records, fields, sortConfig, mode = 'manual') {
  if (mode !== 'manual') {
    return sortRecords(records, fields, sortConfig);
  }
  const list = [...records];
  list.sort((ra, rb) => {
    const oa = Number(ra.boardOrder || 0);
    const ob = Number(rb.boardOrder || 0);
    if (oa !== ob) {
      if (oa === 0) return 1;
      if (ob === 0) return -1;
      return oa - ob;
    }
    const createdCmp = compareValues(ra.createdAt || '', rb.createdAt || '', 'timestamp');
    if (createdCmp !== 0) return createdCmp;
    return String(ra.id || '').localeCompare(String(rb.id || ''));
  });
  return list;
}

export function sortTrashItems(items, sortKey = 'deleted_desc') {
  const list = [...(items || [])];
  list.sort((a, b) => {
    const timeA = a.deletedAt || a.changedAt || '';
    const timeB = b.deletedAt || b.changedAt || '';
    switch (sortKey) {
      case 'deleted_asc':
        return compareValues(timeA, timeB, 'timestamp');
      case 'created_desc':
        return compareValues(b.createdAt || timeB, a.createdAt || timeA, 'timestamp');
      case 'created_asc':
        return compareValues(a.createdAt || timeA, b.createdAt || timeB, 'timestamp');
      case 'actor_asc': {
        const aa = a.deletedBy || a.changedBy || a.createdBy || '';
        const ab = b.deletedBy || b.changedBy || b.createdBy || '';
        return huCollator.compare(aa, ab) || compareValues(timeB, timeA, 'timestamp');
      }
      default: // deleted_desc
        return compareValues(timeB, timeA, 'timestamp');
    }
  });
  return list;
}
