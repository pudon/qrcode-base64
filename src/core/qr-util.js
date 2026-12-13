import { QRMode } from './constants.js';

// BCH 编码 / 掩码函数 / 评估函数等工具集
const PATTERN_POSITION_TABLE = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
  [6, 26, 50, 74],
  [6, 30, 54, 78],
  [6, 30, 56, 82],
  [6, 30, 58, 86],
  [6, 34, 62, 90],
  [6, 28, 50, 72, 94],
  [6, 26, 50, 74, 98],
  [6, 30, 54, 78, 102],
  [6, 28, 54, 80, 106],
  [6, 32, 58, 84, 110],
  [6, 30, 58, 86, 114],
  [6, 34, 62, 90, 118],
  [6, 26, 50, 74, 98, 122],
  [6, 30, 54, 78, 102, 126],
  [6, 26, 52, 78, 104, 130],
  [6, 30, 56, 82, 108, 134],
  [6, 34, 60, 86, 112, 138],
  [6, 30, 58, 86, 114, 142],
  [6, 34, 62, 90, 118, 146],
  [6, 30, 54, 78, 102, 126, 150],
  [6, 24, 50, 76, 102, 128, 154],
  [6, 28, 54, 80, 106, 132, 158],
  [6, 32, 58, 84, 110, 136, 162],
  [6, 26, 54, 82, 110, 138, 166],
  [6, 30, 58, 86, 114, 142, 170]
];

const G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | 1;
const G18 =
  (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | 1;
const G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

const getBCHDigit = (data) => {
  let digit = 0;
  while (data !== 0) {
    digit += 1;
    data >>>= 1;
  }
  return digit;
};

const G15_DIGIT = getBCHDigit(G15);
const G18_DIGIT = getBCHDigit(G18);

const MASK_FUNCTIONS = [
  (i, j) => ((i + j) & 1) === 0,
  (i) => (i & 1) === 0,
  (_i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (((i >>> 1) + Math.floor(j / 3)) & 1) === 0,
  (i, j) => ((i * j) & 1) + ((i * j) % 3) === 0,
  (i, j) => ((((i * j) & 1) + ((i * j) % 3)) & 1) === 0,
  (i, j) => ((((i * j) % 3) + ((i + j) & 1)) & 1) === 0
];

const QRUtil = {
  getBCHTypeInfo(data) {
    let d = data << 10;
    while (getBCHDigit(d) - G15_DIGIT >= 0) {
      d ^= G15 << (getBCHDigit(d) - G15_DIGIT);
    }
    return ((data << 10) | d) ^ G15_MASK;
  },

  getBCHTypeNumber(data) {
    let d = data << 12;
    while (getBCHDigit(d) - G18_DIGIT >= 0) {
      d ^= G18 << (getBCHDigit(d) - G18_DIGIT);
    }
    return (data << 12) | d;
  },

  getPatternPosition(typeNumber) {
    return PATTERN_POSITION_TABLE[typeNumber - 1];
  },

  getMaskFunction(maskPattern) {
    const fn = MASK_FUNCTIONS[maskPattern];
    if (!fn) {
      throw new Error('bad maskPattern:' + maskPattern);
    }
    return fn;
  },

  getLengthInBits(mode, type) {
    if (1 <= type && type < 10) {
      if (mode === QRMode.MODE_8BIT_BYTE) return 8;
      if (mode === QRMode.MODE_NUMBER) return 10;
      if (mode === QRMode.MODE_ALPHA_NUM) return 9;
      if (mode === QRMode.MODE_KANJI) return 8;
      throw new Error('mode:' + mode);
    }
    if (type < 27) {
      if (mode === QRMode.MODE_8BIT_BYTE) return 16;
      if (mode === QRMode.MODE_NUMBER) return 12;
      if (mode === QRMode.MODE_ALPHA_NUM) return 11;
      if (mode === QRMode.MODE_KANJI) return 10;
      throw new Error('mode:' + mode);
    }
    if (type < 41) {
      if (mode === QRMode.MODE_8BIT_BYTE) return 16;
      if (mode === QRMode.MODE_NUMBER) return 14;
      if (mode === QRMode.MODE_ALPHA_NUM) return 13;
      if (mode === QRMode.MODE_KANJI) return 12;
      throw new Error('mode:' + mode);
    }
    throw new Error('type:' + type);
  },

  // 直接在扁平 Uint8Array（0=浅, 1=深）上计算掩码惩罚分
  getLostPoint(modules, moduleCount) {
    let lostPoint = 0;
    let darkCount = 0;
    const last = moduleCount - 1;

    // LEVEL1 + LEVEL4：内部单元展开 8 邻域求和，消除双层循环与边界分支
    for (let row = 0; row < moduleCount; row += 1) {
      const rowOff = row * moduleCount;
      const isInnerRow = row > 0 && row < last;
      const prevOff = rowOff - moduleCount;
      const nextOff = rowOff + moduleCount;

      for (let col = 0; col < moduleCount; col += 1) {
        const dark = modules[rowOff + col];
        darkCount += dark;

        let sameCount;
        if (isInnerRow && col > 0 && col < last) {
          const darkNeighbors =
            modules[prevOff + col - 1] +
            modules[prevOff + col] +
            modules[prevOff + col + 1] +
            modules[rowOff + col - 1] +
            modules[rowOff + col + 1] +
            modules[nextOff + col - 1] +
            modules[nextOff + col] +
            modules[nextOff + col + 1];
          sameCount = dark ? darkNeighbors : 8 - darkNeighbors;
        } else {
          const rStart = row > 0 ? -1 : 0;
          const rEnd = row < last ? 1 : 0;
          const cStart = col > 0 ? -1 : 0;
          const cEnd = col < last ? 1 : 0;
          sameCount = -1;
          for (let r = rStart; r <= rEnd; r += 1) {
            const nOff = (row + r) * moduleCount + col;
            for (let c = cStart; c <= cEnd; c += 1) {
              if (modules[nOff + c] === dark) {
                sameCount += 1;
              }
            }
          }
        }

        if (sameCount > 5) {
          lostPoint += sameCount - 2;
        }
      }
    }

    // LEVEL2：2x2 同色块
    for (let row = 0; row < last; row += 1) {
      const rowOff = row * moduleCount;
      const nextOff = rowOff + moduleCount;
      for (let col = 0; col < last; col += 1) {
        const v = modules[rowOff + col];
        if (
          v === modules[rowOff + col + 1] &&
          v === modules[nextOff + col] &&
          v === modules[nextOff + col + 1]
        ) {
          lostPoint += 3;
        }
      }
    }

    // LEVEL3：1011101 模式（横、纵）
    const limit = moduleCount - 6;
    for (let row = 0; row < moduleCount; row += 1) {
      const rowOff = row * moduleCount;
      for (let col = 0; col < limit; col += 1) {
        const idx = rowOff + col;
        if (
          modules[idx] &&
          !modules[idx + 1] &&
          modules[idx + 2] &&
          modules[idx + 3] &&
          modules[idx + 4] &&
          !modules[idx + 5] &&
          modules[idx + 6]
        ) {
          lostPoint += 40;
        }
      }
    }

    const s1 = moduleCount;
    const s2 = moduleCount * 2;
    const s3 = moduleCount * 3;
    const s4 = moduleCount * 4;
    const s5 = moduleCount * 5;
    const s6 = moduleCount * 6;
    for (let col = 0; col < moduleCount; col += 1) {
      for (let row = 0; row < limit; row += 1) {
        const idx = row * moduleCount + col;
        if (
          modules[idx] &&
          !modules[idx + s1] &&
          modules[idx + s2] &&
          modules[idx + s3] &&
          modules[idx + s4] &&
          !modules[idx + s5] &&
          modules[idx + s6]
        ) {
          lostPoint += 40;
        }
      }
    }

    // LEVEL4：深浅比例偏离
    const ratio = Math.abs((100 * darkCount) / (moduleCount * moduleCount) - 50) / 5;
    lostPoint += ratio * 10;

    return lostPoint;
  }
};

export default QRUtil;
