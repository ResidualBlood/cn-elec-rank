export interface QrMatrix {
  version: number;
  size: number;
  modules: boolean[][];
}

interface VersionEcSpec {
  version: number;
  totalDataCodewords: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  alignments: readonly number[];
}

const VERSION_SPECS_M: readonly VersionEcSpec[] = [
  { version: 1, totalDataCodewords: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, alignments: [] },
  { version: 2, totalDataCodewords: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, alignments: [6, 18] },
  { version: 3, totalDataCodewords: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, alignments: [6, 22] },
  { version: 4, totalDataCodewords: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, alignments: [6, 26] },
  { version: 5, totalDataCodewords: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, alignments: [6, 30] },
  { version: 6, totalDataCodewords: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, alignments: [6, 34] },
  { version: 7, totalDataCodewords: 124, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, alignments: [6, 22, 38] },
  { version: 8, totalDataCodewords: 154, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, alignments: [6, 24, 42] },
  { version: 9, totalDataCodewords: 182, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, alignments: [6, 26, 46] },
  { version: 10, totalDataCodewords: 216, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, alignments: [6, 28, 50] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) {
    return 0;
  }
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function computeRsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = buildRsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j += 1) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecCount - 1] = gfMul(gen[ecCount], factor);
  }
  return rem;
}

function encodeUtf8Bytes(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(out);
}

function selectVersionSpec(byteLength: number): VersionEcSpec {
  for (const spec of VERSION_SPECS_M) {
    const charCountBits = spec.version <= 9 ? 8 : 16;
    const neededBits = 4 + charCountBits + byteLength * 8;
    if (neededBits <= spec.totalDataCodewords * 8) {
      return spec;
    }
  }
  throw new Error(`QR payload too long (${byteLength} bytes)`);
}

function buildCodewords(bytes: Uint8Array, spec: VersionEcSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i], 8);
  }

  const capacityBits = spec.totalDataCodewords * 8;
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const dataCodewords = new Uint8Array(spec.totalDataCodewords);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b += 1) {
      v = (v << 1) | bits[i + b];
    }
    dataCodewords[byteIdx] = v;
    byteIdx += 1;
  }

  const padBytes = [0xec, 0x11];
  let padTurn = 0;
  while (byteIdx < spec.totalDataCodewords) {
    dataCodewords[byteIdx] = padBytes[padTurn & 1];
    byteIdx += 1;
    padTurn += 1;
  }

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i += 1) {
    const block = dataCodewords.subarray(offset, offset + spec.g1Data);
    dataBlocks.push(block);
    ecBlocks.push(computeRsRemainder(block, spec.ecPerBlock));
    offset += spec.g1Data;
  }
  for (let i = 0; i < spec.g2Blocks; i += 1) {
    const block = dataCodewords.subarray(offset, offset + spec.g2Data);
    dataBlocks.push(block);
    ecBlocks.push(computeRsRemainder(block, spec.ecPerBlock));
    offset += spec.g2Data;
  }

  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  const totalBlocks = spec.g1Blocks + spec.g2Blocks;
  const interleaved = new Uint8Array(spec.totalDataCodewords + totalBlocks * spec.ecPerBlock);
  let outIdx = 0;

  for (let i = 0; i < maxDataLen; i += 1) {
    for (let b = 0; b < dataBlocks.length; b += 1) {
      if (i < dataBlocks[b].length) {
        interleaved[outIdx] = dataBlocks[b][i];
        outIdx += 1;
      }
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (let b = 0; b < ecBlocks.length; b += 1) {
      interleaved[outIdx] = ecBlocks[b][i];
      outIdx += 1;
    }
  }

  return interleaved;
}

function computeFormatBits(maskIndex: number): number {
  const data = (0b00 << 3) | (maskIndex & 0b111);
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >>> bit) & 1) {
      rem ^= 0x537 << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let bit = 17; bit >= 12; bit -= 1) {
    if ((rem >>> bit) & 1) {
      rem ^= 0x1f25 << (bit - 12);
    }
  }
  return (version << 12) | rem;
}

function maskPredicate(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function evaluatePenalty(modules: boolean[][]): number {
  const n = modules.length;
  let penalty = 0;

  for (let r = 0; r < n; r += 1) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < n; c += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) {
          penalty += 3 + (runLen - 5);
        }
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) {
      penalty += 3 + (runLen - 5);
    }
  }

  for (let c = 0; c < n; c += 1) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < n; r += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) {
          penalty += 3 + (runLen - 5);
        }
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) {
      penalty += 3 + (runLen - 5);
    }
  }

  for (let r = 0; r < n - 1; r += 1) {
    for (let c = 0; c < n - 1; c += 1) {
      const v = modules[r][c];
      if (modules[r][c + 1] === v && modules[r + 1][c] === v && modules[r + 1][c + 1] === v) {
        penalty += 3;
      }
    }
  }

  let darkCount = 0;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (modules[r][c]) {
        darkCount += 1;
      }
    }
  }
  const ratioDiff = Math.abs((darkCount * 100) / (n * n) - 50);
  penalty += Math.floor(ratioDiff / 5) * 10;

  return penalty;
}

function buildMaskedGrid(
  spec: VersionEcSpec,
  codewords: Uint8Array,
  maskIndex: number,
): boolean[][] {
  const size = spec.version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFunction = (r: number, c: number, dark: boolean): void => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = dark;
      reserved[r][c] = true;
    }
  };

  const placeFinder = (topR: number, leftC: number): void => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = topR + dr;
        const c = leftC + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) {
          continue;
        }
        const inBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const inBounds = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        setFunction(r, c, inBounds && (inBorder || inCore));
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    if (!reserved[6][i]) {
      setFunction(6, i, i % 2 === 0);
    }
    if (!reserved[i][6]) {
      setFunction(i, 6, i % 2 === 0);
    }
  }

  if (spec.alignments.length > 0) {
    const lastAlign = spec.alignments[spec.alignments.length - 1];
    for (const ar of spec.alignments) {
      for (const ac of spec.alignments) {
        const onFinderCorner =
          (ar === 6 && ac === 6) ||
          (ar === 6 && ac === lastAlign) ||
          (ar === lastAlign && ac === 6);
        if (onFinderCorner) {
          continue;
        }
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunction(ar + dr, ac + dc, dist !== 1);
          }
        }
      }
    }
  }

  setFunction(size - 8, 8, true);

  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }

  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunction(a, b, dark);
      setFunction(b, a, dark);
    }
  }

  const totalBits = codewords.length * 8;
  let bitIdx = 0;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) {
      rightCol = 5;
    }
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const col = rightCol - dx;
        if (reserved[row][col]) {
          continue;
        }
        let dark = false;
        if (bitIdx < totalBits) {
          const byteVal = codewords[bitIdx >>> 3];
          dark = ((byteVal >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx += 1;
        }
        if (maskPredicate(maskIndex, row, col)) {
          dark = !dark;
        }
        modules[row][col] = dark;
      }
    }
    upward = !upward;
  }

  const fmt = computeFormatBits(maskIndex);
  const bit = (idx: number): boolean => ((fmt >>> idx) & 1) === 1;

  for (let i = 0; i <= 5; i += 1) {
    modules[8][i] = bit(14 - i);
  }
  modules[8][7] = bit(8);
  modules[8][8] = bit(7);
  modules[7][8] = bit(6);
  for (let i = 0; i <= 5; i += 1) {
    modules[5 - i][8] = bit(5 - i);
  }

  for (let i = 0; i < 7; i += 1) {
    modules[size - 1 - i][8] = bit(14 - i);
  }
  modules[size - 8][8] = true;
  for (let i = 0; i < 8; i += 1) {
    modules[8][size - 8 + i] = bit(7 - i);
  }

  return modules;
}

export function generateQrMatrix(text: string): QrMatrix {
  const bytes = encodeUtf8Bytes(text);
  const spec = selectVersionSpec(bytes.length);
  const codewords = buildCodewords(bytes, spec);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules: boolean[][] | null = null;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = buildMaskedGrid(spec, codewords, mask);
    const score = evaluatePenalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  void bestMask;
  const modules = bestModules ?? buildMaskedGrid(spec, codewords, 0);
  return {
    version: spec.version,
    size: modules.length,
    modules,
  };
}

export function drawQrOnCanvas(
  ctx: CanvasRenderingContext2D,
  matrix: QrMatrix,
  x: number,
  y: number,
  boxSize: number,
  fgColor = '#1C1B18',
  bgColor = '#FFFFFF',
  quietModules = 2,
): void {
  const totalModules = matrix.size + quietModules * 2;
  const modulePx = Math.max(1, Math.floor(boxSize / totalModules));
  const drawnSize = totalModules * modulePx;
  const originX = Math.round(x + (boxSize - drawnSize) * 0.5);
  const originY = Math.round(y + (boxSize - drawnSize) * 0.5);

  ctx.save();
  ctx.fillStyle = bgColor;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(boxSize), Math.round(boxSize));

  ctx.fillStyle = fgColor;
  for (let r = 0; r < matrix.size; r += 1) {
    for (let c = 0; c < matrix.size; c += 1) {
      if (!matrix.modules[r][c]) {
        continue;
      }
      const rx = originX + (c + quietModules) * modulePx;
      const ry = originY + (r + quietModules) * modulePx;
      ctx.fillRect(rx, ry, modulePx, modulePx);
    }
  }
  ctx.restore();
}
