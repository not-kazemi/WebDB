const FIELD_TYPE_LABELS = {
  text: 'Szöveg',
  textarea: 'Hosszú szöveg',
  number: 'Szám',
  date: 'Dátum',
  select: 'Legördülő lista',
  boolean: 'Jelölőnégyzet',
  formula: 'Képlet (számított)',
};

const numberFormatterHu = new Intl.NumberFormat('hu-HU', {
  maximumFractionDigits: 6,
});

const dateTimeFormatterHu = new Intl.DateTimeFormat('hu-HU', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function fieldTypeLabelHu(type) {
  return FIELD_TYPE_LABELS[type] || 'Szöveg';
}

export function fieldTypeOptions() {
  return Object.entries(FIELD_TYPE_LABELS).map(([value, label]) => ({ value, label }));
}

export function formatNumberHu(val) {
  if (val === null || val === undefined || val === '') {
    return '';
  }
  const num = Number(val);
  if (!Number.isFinite(num)) {
    return String(val);
  }
  return numberFormatterHu.format(num);
}

export function formatDateHu(isoDate) {
  if (!isoDate) {
    return '';
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate).trim());
  if (!match) {
    return String(isoDate);
  }
  return `${match[1]}. ${match[2]}. ${match[3]}.`;
}

export function formatDateTimeHu(isoTs) {
  if (!isoTs) {
    return '';
  }
  const date = new Date(isoTs);
  if (Number.isNaN(date.getTime())) {
    return String(isoTs);
  }
  if (date.getUTCFullYear() < 1970) {
    return '';
  }
  return dateTimeFormatterHu.format(date);
}

export function formatFieldDisplay(field, value) {
  if (field?.type === 'boolean') {
    return value ? 'Igen' : 'Nem';
  }
  if (value === null || value === undefined || value === '') {
    return '';
  }
  let body = '';
  if (field?.type === 'number' || field?.type === 'formula') {
    body = formatNumberHu(value);
  } else if (field?.type === 'date') {
    body = formatDateHu(value);
  } else {
    body = String(value);
  }
  if (!body) return '';
  const prefix = String(field?.prefix || '').trim();
  const suffix = String(field?.suffix || '').trim();
  if (prefix) body = `${prefix} ${body}`;
  if (suffix) body = `${body} ${suffix}`;
  return body;
}

export function suggestFieldIndicators(fieldName, fieldType) {
  const name = String(fieldName || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

  const suggestions = [];
  const push = (prefix, suffix, label) => {
    if (!suggestions.some((s) => s.prefix === prefix && s.suffix === suffix)) {
      suggestions.push({ prefix, suffix, label });
    }
  };

  if (/ar|osszeg|koltseg|dij|penz|bevetel|kiadas|fizet|netto|brutto|value|price|cost/.test(name)) {
    push('', 'Ft', 'Ft (forint)');
    push('', 'EUR', 'EUR (euró)');
    push('$', '', '$ (dollár)');
    push('≈', 'Ft', '≈ Ft (becsült)');
  }
  if (/mennyiseg|darab|keszlet|raktar|tetelek|qty|count/.test(name)) {
    push('', 'db', 'db (darab)');
    push('', 'csomag', 'csomag');
    push('', 'doboz', 'doboz');
    push('', 'raklap', 'raklap');
  }
  if (/suly|tomeg|weight/.test(name)) {
    push('', 'kg', 'kg');
    push('', 'g', 'g');
    push('', 't', 't');
  }
  if (/hossz|meret|tavolsag|magassag|szelesseg|terulet/.test(name)) {
    push('', 'cm', 'cm');
    push('', 'm', 'm');
    push('', 'mm', 'mm');
    push('', 'm²', 'm²');
  }
  if (/afa|kedvezmeny|szazalek|arany|kamat/.test(name)) {
    push('', '%', '% (százalék)');
  }
  if (/ido|ora|perc|nap|idotartam/.test(name)) {
    push('', 'óra', 'óra');
    push('', 'perc', 'perc');
    push('', 'nap', 'nap');
  }
  if (/kod|cikkszam|rendeles|azonosito|szam|id|ref|invoice|sku/.test(name)) {
    push('#', '', '# (sorszám)');
    push('sz.', '', 'sz.');
  }

  if (fieldType === 'number' || fieldType === 'formula') {
    push('', 'Ft', 'Ft');
    push('', 'db', 'db');
    push('', '%', '%');
    push('', 'kg', 'kg');
  } else if (fieldType === 'text') {
    push('#', '', '# előtag');
    push('ID:', '', 'ID: előtag');
  }

  return suggestions.slice(0, 6);
}

function parseISODateLocalMidnight(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str ?? '').trim());
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function evaluateFieldHighlight(field, value, nowDate = new Date()) {
  if (!field) return null;
  const rules = Array.isArray(field.highlightRules) ? field.highlightRules : [];
  const today = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  const isEmpty = value === null || value === undefined || String(value).trim() === '';
  const numVal = isEmpty ? NaN : Number(String(value).replace(/\s+/g, '').replace(',', '.'));
  const strVal = isEmpty ? '' : String(value).trim();

  if (rules.length > 0) {
    for (const r of rules) {
      const cond = String(r.condition || '').toLowerCase();
      const targetStr = String(r.value ?? '').trim();
      const targetNum = targetStr === '' ? NaN : Number(targetStr.replace(/\s+/g, '').replace(',', '.'));
      let matched = false;

      if (cond === 'empty') matched = isEmpty;
      else if (cond === 'not_empty') matched = !isEmpty;
      else if (cond === 'eq') {
        matched = Number.isFinite(numVal) && Number.isFinite(targetNum)
          ? Math.abs(numVal - targetNum) < 1e-9
          : strVal.toLowerCase() === targetStr.toLowerCase();
      } else if (cond === 'neq') {
        matched = Number.isFinite(numVal) && Number.isFinite(targetNum)
          ? Math.abs(numVal - targetNum) >= 1e-9
          : strVal.toLowerCase() !== targetStr.toLowerCase();
      } else if (cond === 'contains') {
        matched = strVal.toLowerCase().includes(targetStr.toLowerCase());
      } else if (cond === 'lt') matched = Number.isFinite(numVal) && Number.isFinite(targetNum) && numVal < targetNum;
      else if (cond === 'lte') matched = Number.isFinite(numVal) && Number.isFinite(targetNum) && numVal <= targetNum;
      else if (cond === 'gt') matched = Number.isFinite(numVal) && Number.isFinite(targetNum) && numVal > targetNum;
      else if (cond === 'gte') matched = Number.isFinite(numVal) && Number.isFinite(targetNum) && numVal >= targetNum;
      else if (cond === 'overdue' && field.type === 'date' && !isEmpty) {
        const d = parseISODateLocalMidnight(strVal);
        matched = Boolean(d && d < today);
      } else if (cond === 'due_soon' && field.type === 'date' && !isEmpty) {
        const d = parseISODateLocalMidnight(strVal);
        const daysAhead = Number.isFinite(targetNum) && targetNum > 0 ? targetNum : 3;
        if (d) {
          const diffDays = Math.round((d.getTime() - today.getTime()) / 86400000);
          matched = diffDays >= 0 && diffDays <= daysAhead;
        }
      }

      if (matched) {
        return {
          color: r.color || 'amber',
          label: r.label || '',
        };
      }
    }
    return null;
  }

  // Smart automatic defaults when no custom rule is defined.
  if (field.type === 'date' && !isEmpty) {
    const d = parseISODateLocalMidnight(strVal);
    if (d) {
      const diffDays = Math.round((d.getTime() - today.getTime()) / 86400000);
      if (diffDays < 0) return { color: 'red', label: 'Lejárt' };
      if (diffDays <= 3) return { color: 'amber', label: diffDays === 0 ? 'Ma esedékes' : 'Közelgő határidő' };
    }
  }
  if ((field.type === 'number' || field.type === 'formula') && Number.isFinite(numVal)) {
    const normName = String(field.name || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '');
    if (/keszlet|mennyiseg|darab|raktar/.test(normName)) {
      if (numVal <= 0) return { color: 'red', label: 'Elfogyott' };
      if (numVal <= 5) return { color: 'amber', label: 'Alacsony készlet' };
    }
  }
  return null;
}

export function formatBytesHu(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace('.', ',')} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2).replace('.', ',')} GB`;
}

export function formatDurationShortHu(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds || 0)));
  if (s < 60) return `${s} mp`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} perc`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h < 24) return remM ? `${h} óra ${remM} perc` : `${h} óra`;
  const d = Math.floor(h / 24);
  return `${d} nap ${h % 24} óra`;
}

export function formatUtcAndLocalHu(isoUtc) {
  if (!isoUtc) return '';
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return String(isoUtc);
  const local = dateTimeFormatterHu.format(d);
  const pad = (x) => String(x).padStart(2, '0');
  const utc = `${d.getUTCFullYear()}. ${pad(d.getUTCMonth() + 1)}. ${pad(d.getUTCDate())}. ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
  return `${local} (${utc})`;
}
