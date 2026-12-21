export function normalizeIdentifier(name) {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[\s_-]+/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

const TOK = {
  EOF: 0,
  NUMBER: 1,
  IDENT: 2,
  PLUS: 3,
  MINUS: 4,
  STAR: 5,
  SLASH: 6,
  PERCENT: 7,
  CARET: 8,
  LPAREN: 9,
  RPAREN: 10,
  COMMA: 11,
  EQ: 12,
  NEQ: 13,
  LT: 14,
  LTE: 15,
  GT: 16,
  GTE: 17,
};

function tokenize(input) {
  const tokens = [];
  const s = String(input ?? '');
  let i = 0;
  const n = s.length;

  while (i < n) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '[') {
      let end = i + 1;
      while (end < n && s[end] !== ']') end++;
      if (end >= n) return { error: 'Lezáratlan szögletes zárójel a képletben.' };
      const name = s.slice(i + 1, end).trim();
      if (!name) return { error: 'Üres mezőhivatkozás a képletben.' };
      tokens.push({ kind: TOK.IDENT, text: name });
      i = end + 1;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && i + 1 < n && /\d/.test(s[i + 1]))) {
      const start = i;
      let hasDot = false;
      while (i < n && (/\d/.test(s[i]) || s[i] === '.' || s[i] === ',')) {
        if (s[i] === ',') {
          if (i + 1 < n && /\d/.test(s[i + 1]) && !hasDot) {
            hasDot = true;
            i++;
            continue;
          }
          break;
        }
        if (s[i] === '.') {
          if (hasDot) break;
          hasDot = true;
        }
        i++;
      }
      const raw = s.slice(start, i).replace(',', '.');
      const num = Number(raw);
      if (!Number.isFinite(num)) return { error: `Érvénytelen szám a képletben: ${raw}` };
      tokens.push({ kind: TOK.NUMBER, text: raw, num });
      continue;
    }
    if (/[\p{L}_]/u.test(ch)) {
      const start = i;
      while (i < n && /[\p{L}\p{N}_]/u.test(s[i])) i++;
      tokens.push({ kind: TOK.IDENT, text: s.slice(start, i) });
      continue;
    }
    switch (ch) {
      case '+': tokens.push({ kind: TOK.PLUS, text: '+' }); i++; break;
      case '-': tokens.push({ kind: TOK.MINUS, text: '-' }); i++; break;
      case '*': tokens.push({ kind: TOK.STAR, text: '*' }); i++; break;
      case '/': tokens.push({ kind: TOK.SLASH, text: '/' }); i++; break;
      case '%': tokens.push({ kind: TOK.PERCENT, text: '%' }); i++; break;
      case '^': tokens.push({ kind: TOK.CARET, text: '^' }); i++; break;
      case '(': tokens.push({ kind: TOK.LPAREN, text: '(' }); i++; break;
      case ')': tokens.push({ kind: TOK.RPAREN, text: ')' }); i++; break;
      case ',':
      case ';':
        tokens.push({ kind: TOK.COMMA, text: ch }); i++; break;
      case '=':
        if (s[i + 1] === '=') { tokens.push({ kind: TOK.EQ, text: '==' }); i += 2; }
        else { tokens.push({ kind: TOK.EQ, text: '=' }); i++; }
        break;
      case '!':
        if (s[i + 1] === '=') { tokens.push({ kind: TOK.NEQ, text: '!=' }); i += 2; }
        else return { error: "Váratlan '!' karakter a képletben." };
        break;
      case '<':
        if (s[i + 1] === '=') { tokens.push({ kind: TOK.LTE, text: '<=' }); i += 2; }
        else if (s[i + 1] === '>') { tokens.push({ kind: TOK.NEQ, text: '<>' }); i += 2; }
        else { tokens.push({ kind: TOK.LT, text: '<' }); i++; }
        break;
      case '>':
        if (s[i + 1] === '=') { tokens.push({ kind: TOK.GTE, text: '>=' }); i += 2; }
        else { tokens.push({ kind: TOK.GT, text: '>' }); i++; }
        break;
      default:
        return { error: `Ismeretlen karakter a képletben: „${ch}”` };
    }
  }

  tokens.push({ kind: TOK.EOF, text: '' });
  return { tokens };
}

function createParser(tokens, vars, validate, knownSet) {
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => {
    const t = tokens[pos];
    if (pos < tokens.length - 1) pos++;
    return t;
  };

  function parseComparison() {
    let left = parseAddSub();
    while (true) {
      const k = peek().kind;
      if (k === TOK.EQ || k === TOK.NEQ || k === TOK.LT || k === TOK.LTE || k === TOK.GT || k === TOK.GTE) {
        next();
        const right = parseAddSub();
        if (!validate) {
          if (k === TOK.EQ) left = Math.abs(left - right) < 1e-12 ? 1 : 0;
          else if (k === TOK.NEQ) left = Math.abs(left - right) >= 1e-12 ? 1 : 0;
          else if (k === TOK.LT) left = left < right ? 1 : 0;
          else if (k === TOK.LTE) left = left <= right ? 1 : 0;
          else if (k === TOK.GT) left = left > right ? 1 : 0;
          else if (k === TOK.GTE) left = left >= right ? 1 : 0;
        }
      } else {
        return left;
      }
    }
  }

  function parseAddSub() {
    let left = parseMulDiv();
    while (true) {
      const k = peek().kind;
      if (k === TOK.PLUS) {
        next();
        const right = parseMulDiv();
        if (!validate) left += right;
      } else if (k === TOK.MINUS) {
        next();
        const right = parseMulDiv();
        if (!validate) left -= right;
      } else {
        return left;
      }
    }
  }

  function parseMulDiv() {
    let left = parsePower();
    while (true) {
      const k = peek().kind;
      if (k === TOK.STAR) {
        next();
        const right = parsePower();
        if (!validate) left *= right;
      } else if (k === TOK.SLASH) {
        next();
        const right = parsePower();
        if (!validate) {
          if (right === 0) throw new Error('Nullával való osztás');
          left /= right;
        }
      } else if (k === TOK.PERCENT) {
        next();
        const right = parsePower();
        if (!validate) {
          if (right === 0) throw new Error('Nullával való osztás');
          left %= right;
        }
      } else {
        return left;
      }
    }
  }

  function parsePower() {
    const base = parseUnary();
    if (peek().kind === TOK.CARET) {
      next();
      const exp = parsePower();
      if (!validate) {
        const res = Math.pow(base, exp);
        if (!Number.isFinite(res)) throw new Error('Érvénytelen hatványozás');
        return res;
      }
    }
    return base;
  }

  function parseUnary() {
    const k = peek().kind;
    if (k === TOK.PLUS) {
      next();
      return parseUnary();
    }
    if (k === TOK.MINUS) {
      next();
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parseFunc(rawName) {
    next(); // '('
    const fn = normalizeIdentifier(rawName).toUpperCase();
    const args = [];
    if (peek().kind !== TOK.RPAREN) {
      while (true) {
        args.push(parseComparison());
        if (peek().kind === TOK.COMMA) {
          next();
          continue;
        }
        break;
      }
    }
    if (next().kind !== TOK.RPAREN) {
      throw new Error(`Hiányzó záró zárójel a(z) ${rawName}() függvény után.`);
    }

    if (validate) {
      if (['SUM', 'AVG', 'MIN', 'MAX', 'COALESCE'].includes(fn)) {
        if (args.length < 1) throw new Error(`A(z) ${fn}() függvényhez legalább 1 argumentum kell.`);
      } else if (fn === 'ROUND') {
        if (args.length < 1 || args.length > 2) throw new Error('A ROUND() függvény 1 vagy 2 argumentumot vár.');
      } else if (['FLOOR', 'CEIL', 'ABS'].includes(fn)) {
        if (args.length !== 1) throw new Error(`A(z) ${fn}() függvény pontosan 1 argumentumot vár.`);
      } else if (fn === 'IF') {
        if (args.length !== 3) throw new Error('Az IF() függvény 3 argumentumot vár: IF(feltétel, igaz, hamis).');
      } else {
        throw new Error(`Ismeretlen függvény: ${rawName}`);
      }
      return 0;
    }

    switch (fn) {
      case 'SUM': return args.reduce((a, b) => a + b, 0);
      case 'AVG': return args.length ? args.reduce((a, b) => a + b, 0) / args.length : 0;
      case 'MIN': return Math.min(...args);
      case 'MAX': return Math.max(...args);
      case 'ROUND': {
        const d = args.length === 2 ? Math.round(args[1]) : 0;
        const p = Math.pow(10, d);
        return Math.round(args[0] * p) / p;
      }
      case 'FLOOR': return Math.floor(args[0]);
      case 'CEIL': return Math.ceil(args[0]);
      case 'ABS': return Math.abs(args[0]);
      case 'IF': return args[0] !== 0 ? args[1] : args[2];
      case 'COALESCE': return args.find((a) => a !== 0) ?? 0;
      default: throw new Error(`Ismeretlen függvény: ${rawName}`);
    }
  }

  function parsePrimary() {
    const t = next();
    if (t.kind === TOK.NUMBER) return t.num;
    if (t.kind === TOK.LPAREN) {
      const v = parseComparison();
      if (next().kind !== TOK.RPAREN) {
        throw new Error('Hiányzó záró zárójel a képletben.');
      }
      return v;
    }
    if (t.kind === TOK.IDENT) {
      if (peek().kind === TOK.LPAREN) return parseFunc(t.text);
      const norm = normalizeIdentifier(t.text);
      if (validate) {
        if (knownSet && !knownSet.has(norm)) {
          throw new Error(`Ismeretlen mező a képletben: „${t.text}”`);
        }
        return 0;
      }
      return Object.prototype.hasOwnProperty.call(vars, norm) ? vars[norm] : 0;
    }
    throw new Error('Hiányzó vagy érvénytelen kifejezés a képletben.');
  }

  return { parseComparison, peek };
}

function extractRefsFromTokens(tokens) {
  const refs = [];
  const seen = new Set();
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i].kind === TOK.IDENT && tokens[i + 1].kind !== TOK.LPAREN) {
      const norm = normalizeIdentifier(tokens[i].text);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        refs.push(norm);
      }
    }
  }
  return refs;
}

export function evaluateFormula(expr, vars = {}) {
  const cleaned = String(expr ?? '').trim().replace(/^=/, '').trim();
  if (!cleaned) return { value: null, error: 'A képlet nem lehet üres.' };
  const tok = tokenize(cleaned);
  if (tok.error) return { value: null, error: tok.error };

  const normVars = {};
  for (const [k, v] of Object.entries(vars || {})) {
    const num = Number(v);
    if (Number.isFinite(num)) normVars[normalizeIdentifier(k)] = num;
  }

  try {
    const p = createParser(tok.tokens, normVars, false, null);
    const val = p.parseComparison();
    if (p.peek().kind !== TOK.EOF) {
      return { value: null, error: `Váratlan elem a képlet végén: „${p.peek().text}”` };
    }
    if (!Number.isFinite(val)) {
      return { value: null, error: 'A számítás eredménye nem véges szám.' };
    }
    return { value: Math.round(val * 1e6) / 1e6, error: null };
  } catch (err) {
    return { value: null, error: err?.message || 'Képlethiba.' };
  }
}

export function evaluateInlineExpression(raw, vars = {}) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed.startsWith('=')) return { isFormula: false };
  const res = evaluateFormula(trimmed.slice(1), vars);
  return { isFormula: true, value: res.value, error: res.error };
}

export function validateFormula(expr, fields = []) {
  const cleaned = String(expr ?? '').trim().replace(/^=/, '').trim();
  if (!cleaned) return 'A képlet nem lehet üres.';
  const tok = tokenize(cleaned);
  if (tok.error) return tok.error;

  const knownSet = Array.isArray(fields)
    ? new Set(
        fields
          .filter((f) => {
            const t = typeof f === 'string' ? 'number' : f.type;
            return t === 'number' || t === 'formula' || t === 'boolean';
          })
          .map((f) => normalizeIdentifier(typeof f === 'string' ? f : f.name)),
      )
    : null;

  try {
    const p = createParser(tok.tokens, {}, true, knownSet);
    p.parseComparison();
    if (p.peek().kind !== TOK.EOF) {
      return `Váratlan elem a képlet végén: „${p.peek().text}”`;
    }
    return null;
  } catch (err) {
    return err?.message || 'Érvénytelen képlet.';
  }
}

function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (!s || s.startsWith('=')) return null;
  const n = Number(s.replace(/\s+/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export function computeRecordFormulas(fields, values = {}) {
  const result = {};
  const formulaFields = (fields || []).filter((f) => f.type === 'formula' && f.formula);
  if (formulaFields.length === 0) return result;

  const vars = {};
  for (const f of fields) {
    if (f.type === 'formula') continue;
    const n = toNum(values[f.id]);
    if (n !== null) vars[normalizeIdentifier(f.name)] = n;
  }

  const byNorm = new Map();
  for (const f of formulaFields) {
    byNorm.set(normalizeIdentifier(f.name), f);
  }
  const resolved = new Set();

  for (let pass = 0; pass < formulaFields.length; pass++) {
    let progressed = false;
    for (const f of formulaFields) {
      if (resolved.has(f.id)) continue;
      const cleaned = String(f.formula).trim().replace(/^=/, '').trim();
      const tok = tokenize(cleaned);
      if (tok.error) {
        result[f.id] = null;
        resolved.add(f.id);
        continue;
      }
      const refs = extractRefsFromTokens(tok.tokens);
      const wait = refs.some((r) => byNorm.has(r) && !resolved.has(byNorm.get(r).id));
      if (wait) continue;

      const ev = evaluateFormula(f.formula, vars);
      result[f.id] = ev.error ? null : ev.value;
      if (result[f.id] !== null) {
        vars[normalizeIdentifier(f.name)] = result[f.id];
      }
      resolved.add(f.id);
      progressed = true;
    }
    if (!progressed) break;
  }

  for (const f of formulaFields) {
    if (!resolved.has(f.id)) result[f.id] = null;
  }
  return result;
}
