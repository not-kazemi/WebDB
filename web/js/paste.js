import { escapeHtml, formatFieldDisplay } from './format.js';
import { normalizeIdentifier } from './formula.js';

function parseDelimited(text, delim) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const s = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  // Drop trailing completely empty lines.
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c.trim() === '')) {
    rows.pop();
  }
  return rows;
}

export function parseClipboardTable(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return { rows: [], colCount: 0, delimiter: '\t' };

  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  let delimiter = '\t';
  if (!firstLine.includes('\t')) {
    const semiCount = (firstLine.match(/;/g) || []).length;
    const commaCount = (firstLine.match(/,/g) || []).length;
    if (semiCount > 0 && semiCount >= commaCount) delimiter = ';';
    else if (commaCount > 0) delimiter = ',';
    else delimiter = '\t';
  }

  const rows = parseDelimited(text, delimiter);
  const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  return { rows, colCount, delimiter };
}

export function inferColumnMapping(rows, fields) {
  const editableFields = (fields || []).filter((f) => f.type !== 'formula');
  if (!Array.isArray(rows) || rows.length === 0) {
    return { hasHeaderRow: false, mapping: [], dataRows: [] };
  }
  const firstRow = rows[0];
  const byNorm = new Map();
  for (const f of editableFields) {
    byNorm.set(normalizeIdentifier(f.name), f);
  }

  let matchCount = 0;
  const headerMapping = firstRow.map((cell) => {
    const norm = normalizeIdentifier(cell);
    const found = norm ? byNorm.get(norm) : null;
    if (found) {
      matchCount++;
      return found.id;
    }
    return '';
  });

  if (matchCount >= 1 && (matchCount >= 2 || rows.length > 1)) {
    return {
      hasHeaderRow: true,
      mapping: headerMapping,
      dataRows: rows.slice(1),
    };
  }

  // Fallback positional mapping onto editable fields.
  const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const mapping = [];
  for (let i = 0; i < colCount; i++) {
    mapping.push(editableFields[i]?.id || '');
  }
  return {
    hasHeaderRow: false,
    mapping,
    dataRows: rows,
  };
}

export function coercePastedValue(field, rawCell) {
  const raw = String(rawCell ?? '').trim();
  if (!field) return raw;
  if (field.type === 'boolean') {
    const lower = raw.toLowerCase();
    return lower === 'igen' || lower === 'true' || lower === '1' || lower === 'yes' || lower === '✓' || lower === 'x';
  }
  if (field.type === 'number') {
    if (!raw) return null;
    if (raw.startsWith('=')) return raw;
    let cleaned = raw
      .replace(/\s+/g, '')
      .replace(/≈|ft|huf|eur|usd|db|csomag|doboz|kg|g|m²|mm|cm|m|%|#|sz\./gi, '');
    // Handle Hungarian format like "1.250,50" -> "1250.50"
    if (cleaned.includes(',') && cleaned.includes('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(',', '.');
    }
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }
  if (field.type === 'date') {
    if (!raw) return '';
    let m = /^(\d{4})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})\.?$/.exec(raw);
    if (m) {
      return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    }
    m = /^(\d{1,2})[./-]\s*(\d{1,2})[./-]\s*(\d{4})\.?$/.exec(raw);
    if (m) {
      return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    }
    return raw;
  }
  return raw;
}

export function formatRecordsForClipboard(records, fields) {
  const list = Array.isArray(records) ? records : records ? [records] : [];
  const activeFields = Array.isArray(fields) ? fields : [];

  const plainText = list
    .map((rec) =>
      activeFields
        .map((f) => `${f.name}: ${formatFieldDisplay(f, rec.values?.[f.id]) || '—'}`)
        .join('\n'),
    )
    .join('\n\n---\n\n');

  const tsvHeader = activeFields.map((f) => f.name.replace(/[\t\r\n]+/g, ' ')).join('\t');
  const tsvRows = list.map((rec) =>
    activeFields
      .map((f) => {
        const val = formatFieldDisplay(f, rec.values?.[f.id]);
        return String(val ?? '').replace(/[\t\r\n]+/g, ' ');
      })
      .join('\t'),
  );
  const tsv = [tsvHeader, ...tsvRows].join('\n');

  const ths = activeFields
    .map(
      (f) =>
        `<th style="border:1px solid #cbd5e1;background:#e8f3f7;color:#0e3a4a;padding:6px 10px;text-align:left;font-weight:bold;">${escapeHtml(f.name)}</th>`,
    )
    .join('');
  const trs = list
    .map((rec) => {
      const tds = activeFields
        .map((f) => {
          const disp = formatFieldDisplay(f, rec.values?.[f.id]);
          const align = f.type === 'number' || f.type === 'formula' ? 'right' : 'left';
          return `<td style="border:1px solid #cbd5e1;padding:5px 10px;text-align:${align};">${escapeHtml(disp)}</td>`;
        })
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');
  const htmlTable = `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:11pt;"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;

  return { plainText, htmlTable, tsv };
}

export async function copyRecordsToClipboard(records, fields) {
  const formatted = formatRecordsForClipboard(records, fields);
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
      try {
        const item = new ClipboardItem({
          'text/html': new Blob([formatted.htmlTable], { type: 'text/html' }),
          'text/plain': new Blob([formatted.plainText], { type: 'text/plain' }),
        });
        await navigator.clipboard.write([item]);
        return formatted;
      } catch {
        // Fallback to plain text
      }
    }
    if (navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(formatted.plainText);
      return formatted;
    }
  }
  throw new Error('A böngésző nem engedélyezi a vágólapra írást.');
}
