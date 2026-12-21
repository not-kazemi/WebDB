const FIELD_TYPE_LABELS = {
  text: 'Szöveg',
  textarea: 'Hosszú szöveg',
  number: 'Szám',
  date: 'Dátum',
  select: 'Legördülő lista',
  boolean: 'Jelölőnégyzet',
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
  return dateTimeFormatterHu.format(date);
}
