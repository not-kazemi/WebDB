// Pure ES6 zero-dependency QR Code generator (Byte mode, Error Correction Level M, Versions 1..10).

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Level M specifications for Versions 1..10.
const VERSION_SPECS = [
  null,
  { v: 1, cap: 14, data: 16, ec: 10, g1b: 1, g1d: 16, g2b: 0, g2d: 0, align: [] },
  { v: 2, cap: 26, data: 28, ec: 16, g1b: 1, g1d: 28, g2b: 0, g2d: 0, align: [6, 18] },
  { v: 3, cap: 42, data: 44, ec: 26, g1b: 1, g1d: 44, g2b: 0, g2d: 0, align: [6, 22] },
  { v: 4, cap: 62, data: 64, ec: 18, g1b: 2, g1d: 32, g2b: 0, g2d: 0, align: [6, 26] },
  { v: 5, cap: 84, data: 86, ec: 24, g1b: 2, g1d: 43, g2b: 0, g2d: 0, align: [6, 30] },
  { v: 6, cap: 106, data: 108, ec: 16, g1b: 4, g1d: 27, g2b: 0, g2d: 0, align: [6, 34] },
  { v: 7, cap: 122, data: 124, ec: 18, g1b: 4, g1d: 31, g2b: 0, g2d: 0, align: [6, 22, 38] },
  { v: 8, cap: 152, data: 154, ec: 22, g1b: 2, g1d: 38, g2b: 2, g2d: 39, align: [6, 24, 42] },
  { v: 9, cap: 180, data: 182, ec: 22, g1b: 3, g1d: 36, g2b: 2, g2d: 37, align: [6, 26, 46] },
  { v: 10, cap: 213, data: 216, ec: 26, g1b: 4, g1d: 43, g2b: 1, g2d: 44, align: [6, 28, 50] },
];

function bchFormatBits(mask) {
  // Error correction level M = 00
  const data = (0b00 << 3) | (mask & 7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if (rem & (1 << i)) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if (rem & (1 << i)) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function pushBits(bits, val, len) {
  for (let i = len - 1; i >= 0; i--) {
    bits.push((val >> i) & 1);
  }
}

function encodeCodewords(bytes, spec) {
  const bits = [];
  // Byte mode indicator (0100)
  pushBits(bits, 0b0100, 4);
  const lenBits = spec.v <= 9 ? 8 : 16;
  pushBits(bits, bytes.length, lenBits);
  for (const b of bytes) pushBits(bits, b, 8);

  const maxBits = spec.data * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(bits, 0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let cw = 0;
    for (let j = 0; j < 8; j++) cw = (cw << 1) | bits[i + j];
    codewords.push(cw);
  }
  let padToggle = true;
  while (codewords.length < spec.data) {
    codewords.push(padToggle ? 0xec : 0x11);
    padToggle = !padToggle;
  }

  // Split into RS blocks & interleave.
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < spec.g1b; i++) {
    const blk = Uint8Array.from(codewords.slice(offset, offset + spec.g1d));
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, spec.ec));
    offset += spec.g1d;
  }
  for (let i = 0; i < spec.g2b; i++) {
    const blk = Uint8Array.from(codewords.slice(offset, offset + spec.g2d));
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, spec.ec));
    offset += spec.g2d;
  }

  const finalBytes = [];
  const maxDataLen = Math.max(spec.g1d, spec.g2d);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalBytes.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const blk of ecBlocks) {
      finalBytes.push(blk[i]);
    }
  }
  return finalBytes;
}

function buildBaseMatrix(spec) {
  const size = spec.v * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

  const set = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = Boolean(val);
      reserved[r][c] = true;
    }
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inside &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        set(r, c, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const align = spec.align;
  for (const r of align) {
    for (const c of align) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          set(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Dark module
  set(size - 8, 8, true);

  // Reserve format info strips
  for (let i = 0; i < 9; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }

  // Version info for v >= 7
  if (spec.v >= 7) {
    const bits = bchVersionBits(spec.v);
    for (let i = 0; i < 18; i++) {
      const bit = Boolean((bits >> i) & 1);
      const a = Math.floor(i / 3);
      const b = i % 3;
      set(a, size - 11 + b, bit);
      set(size - 11 + b, a, bit);
    }
  }

  return { size, modules, reserved };
}

function applyFormatInfo(modules, size, mask) {
  const bits = bchFormatBits(mask);
  const bitAt = (i) => Boolean((bits >> i) & 1);

  for (let i = 0; i <= 5; i++) modules[8][i] = bitAt(i);
  modules[8][7] = bitAt(6);
  modules[8][8] = bitAt(7);
  modules[7][8] = bitAt(8);
  for (let i = 9; i < 15; i++) modules[14 - i][8] = bitAt(i);

  for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = bitAt(i);
  for (let i = 8; i < 15; i++) modules[size - 15 + i][8] = bitAt(i);
  modules[size - 8][8] = true;
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function placeDataAndMask(base, codewords, mask) {
  const size = base.size;
  const modules = base.modules.map((row) => row.slice());
  const dataBits = [];
  for (const b of codewords) pushBits(dataBits, b, 8);

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (base.reserved[r][c]) continue;
        let bit = bitIdx < dataBits.length ? Boolean(dataBits[bitIdx++]) : false;
        if (maskBit(mask, r, c)) bit = !bit;
        modules[r][c] = bit;
      }
    }
    upward = !upward;
  }
  applyFormatInfo(modules, size, mask);
  return modules;
}

function computePenalty(modules) {
  const n = modules.length;
  let score = 0;
  // Rule 1: runs of 5+
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (modules[r][c] === modules[r][c - 1]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (modules[r][c] === modules[r - 1][c]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }
  // Rule 4: dark ratio
  let dark = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (modules[r][c]) dark++;
  }
  const pct = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function encodeQRMatrix(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  let spec = null;
  for (let v = 1; v < VERSION_SPECS.length; v++) {
    if (bytes.length <= VERSION_SPECS[v].cap) {
      spec = VERSION_SPECS[v];
      break;
    }
  }
  if (!spec) {
    throw new Error('A QR-kódhoz túl hosszú a szöveg (max 213 bájt).');
  }
  const codewords = encodeCodewords(bytes, spec);
  const base = buildBaseMatrix(spec);

  let bestModules = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = placeDataAndMask(base, codewords, mask);
    const score = computePenalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestModules = candidate;
    }
  }
  return { version: spec.v, size: base.size, modules: bestModules };
}

export function renderQRSvg(text, { size = 180, margin = 4 } = {}) {
  const { size: modCount, modules } = encodeQRMatrix(text);
  const viewSize = modCount + margin * 2;
  const rects = [];
  for (let r = 0; r < modCount; r++) {
    for (let c = 0; c < modCount; c++) {
      if (modules[r][c]) {
        rects.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges" role="img" aria-label="QR-kód"><rect width="${viewSize}" height="${viewSize}" fill="#ffffff"/><path d="${rects.join('')}" fill="#111827"/></svg>`;
}
