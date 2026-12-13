import { QRErrorCorrectLevel } from './constants.js';
import QRUtil from './qr-util.js';
import { computeRSRemainder } from './qr-polynomial.js';
import QRRSBlock from './qr-rs-block.js';
import qrBitBuffer from './qr-bit-buffer.js';
import qr8BitByte from './qr-8bit-byte.js';

const PAD0 = 0xec;
const PAD1 = 0x11;
const EMPTY = 2;

const qrcode = function (typeNumber, errorCorrectLevel) {
  const _typeNumber = typeNumber;
  const _errorCorrectLevel =
    typeof errorCorrectLevel === 'number'
      ? errorCorrectLevel
      : QRErrorCorrectLevel[errorCorrectLevel];
  const _moduleCount = _typeNumber * 4 + 17;
  const _dataList = [];
  let _modules = null;

  const setupPositionProbePattern = (modules, row, col) => {
    for (let r = -1; r <= 7; r += 1) {
      const rr = row + r;
      if (rr < 0 || rr >= _moduleCount) continue;
      const rowOff = rr * _moduleCount;
      for (let c = -1; c <= 7; c += 1) {
        const cc = col + c;
        if (cc < 0 || cc >= _moduleCount) continue;
        const dark =
          (0 <= r && r <= 6 && (c === 0 || c === 6)) ||
          (0 <= c && c <= 6 && (r === 0 || r === 6)) ||
          (2 <= r && r <= 4 && 2 <= c && c <= 4);
        modules[rowOff + cc] = dark ? 1 : 0;
      }
    }
  };

  const setupTimingPattern = (modules) => {
    for (let r = 8; r < _moduleCount - 8; r += 1) {
      const idx = r * _moduleCount + 6;
      if (modules[idx] === EMPTY) {
        modules[idx] = (r & 1) === 0 ? 1 : 0;
      }
    }
    const row6 = 6 * _moduleCount;
    for (let c = 8; c < _moduleCount - 8; c += 1) {
      if (modules[row6 + c] === EMPTY) {
        modules[row6 + c] = (c & 1) === 0 ? 1 : 0;
      }
    }
  };

  const setupPositionAdjustPattern = (modules) => {
    const pos = QRUtil.getPatternPosition(_typeNumber);
    for (let i = 0; i < pos.length; i += 1) {
      for (let j = 0; j < pos.length; j += 1) {
        const row = pos[i];
        const col = pos[j];
        if (modules[row * _moduleCount + col] !== EMPTY) {
          continue;
        }
        for (let r = -2; r <= 2; r += 1) {
          const rowOff = (row + r) * _moduleCount + col;
          for (let c = -2; c <= 2; c += 1) {
            modules[rowOff + c] =
              r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0) ? 1 : 0;
          }
        }
      }
    }
  };

  const setupTypeNumber = (modules, test) => {
    const bits = QRUtil.getBCHTypeNumber(_typeNumber);
    const base = _moduleCount - 11;
    for (let i = 0; i < 18; i += 1) {
      const mod = !test && ((bits >>> i) & 1) === 1 ? 1 : 0;
      const a = Math.floor(i / 3);
      const b = (i % 3) + base;
      modules[a * _moduleCount + b] = mod;
      modules[b * _moduleCount + a] = mod;
    }
  };

  const setupTypeInfo = (modules, test, maskPattern) => {
    const bits = QRUtil.getBCHTypeInfo((_errorCorrectLevel << 3) | maskPattern);
    const row8 = 8 * _moduleCount;

    for (let i = 0; i < 15; i += 1) {
      const mod = !test && ((bits >>> i) & 1) === 1 ? 1 : 0;

      // vertical
      if (i < 6) {
        modules[i * _moduleCount + 8] = mod;
      } else if (i < 8) {
        modules[(i + 1) * _moduleCount + 8] = mod;
      } else {
        modules[(_moduleCount - 15 + i) * _moduleCount + 8] = mod;
      }

      // horizontal
      if (i < 8) {
        modules[row8 + _moduleCount - i - 1] = mod;
      } else if (i < 9) {
        modules[row8 + 15 - i] = mod;
      } else {
        modules[row8 + 15 - i - 1] = mod;
      }
    }

    // fixed module
    modules[(_moduleCount - 8) * _moduleCount + 8] = test ? 0 : 1;
  };

  const createBytes = (buffer, rsBlocks) => {
    const rawBuf = buffer.getBuffer();
    const blockCount = rsBlocks.length;
    const dcOffsets = new Int32Array(blockCount);
    const dcCounts = new Int32Array(blockCount);
    const ecdata = new Array(blockCount);

    let offset = 0;
    let maxDcCount = 0;
    let maxEcCount = 0;
    let totalCodeCount = 0;

    for (let r = 0; r < blockCount; r += 1) {
      const dcCount = rsBlocks[r].dataCount;
      const ecCount = rsBlocks[r].totalCount - dcCount;
      dcOffsets[r] = offset;
      dcCounts[r] = dcCount;
      if (dcCount > maxDcCount) maxDcCount = dcCount;
      if (ecCount > maxEcCount) maxEcCount = ecCount;
      totalCodeCount += rsBlocks[r].totalCount;

      ecdata[r] = computeRSRemainder(rawBuf, offset, dcCount, ecCount);
      offset += dcCount;
    }

    const data = new Uint8Array(totalCodeCount);
    let index = 0;

    for (let i = 0; i < maxDcCount; i += 1) {
      for (let r = 0; r < blockCount; r += 1) {
        if (i < dcCounts[r]) {
          data[index] = rawBuf[dcOffsets[r] + i];
          index += 1;
        }
      }
    }

    for (let i = 0; i < maxEcCount; i += 1) {
      for (let r = 0; r < blockCount; r += 1) {
        if (i < ecdata[r].length) {
          data[index] = ecdata[r][i];
          index += 1;
        }
      }
    }

    return data;
  };

  const createData = () => {
    const rsBlocks = QRRSBlock.getRSBlocks(_typeNumber, _errorCorrectLevel);
    let totalDataCount = 0;
    for (let i = 0; i < rsBlocks.length; i += 1) {
      totalDataCount += rsBlocks[i].dataCount;
    }
    const totalBits = totalDataCount * 8;
    const buffer = qrBitBuffer(totalDataCount);

    for (let i = 0; i < _dataList.length; i += 1) {
      const data = _dataList[i];
      buffer.put(data.getMode(), 4);
      buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), _typeNumber));
      data.write(buffer);
    }

    if (buffer.getLengthInBits() > totalBits) {
      throw new Error('code length overflow. (' + buffer.getLengthInBits() + '>' + totalBits + ')');
    }

    // terminator
    if (buffer.getLengthInBits() + 4 <= totalBits) {
      buffer.put(0, 4);
    }

    // align to byte boundary
    while ((buffer.getLengthInBits() & 7) !== 0) {
      buffer.putBit(false);
    }

    // pad codewords
    const rawBuf = buffer.getBuffer();
    let bytePos = buffer.getLengthInBits() >>> 3;
    let padToggle = 0;
    while (bytePos < totalDataCount) {
      rawBuf[bytePos] = padToggle ? PAD1 : PAD0;
      padToggle ^= 1;
      bytePos += 1;
    }

    return createBytes(buffer, rsBlocks);
  };

  const mapDataUnmasked = (modules, isData, data) => {
    let inc = -1;
    let row = _moduleCount - 1;
    let bitIndex = 7;
    let byteIndex = 0;

    for (let col = _moduleCount - 1; col > 0; col -= 2) {
      if (col === 6) col -= 1;

      while (true) {
        const rowOff = row * _moduleCount;
        for (let c = 0; c < 2; c += 1) {
          const idx = rowOff + col - c;
          if (modules[idx] === EMPTY) {
            isData[idx] = 1;
            modules[idx] = byteIndex < data.length ? (data[byteIndex] >>> bitIndex) & 1 : 0;
            bitIndex -= 1;
            if (bitIndex === -1) {
              byteIndex += 1;
              bitIndex = 7;
            }
          }
        }

        row += inc;
        if (row < 0 || _moduleCount <= row) {
          row -= inc;
          inc = -inc;
          break;
        }
      }
    }
  };

  const applyMask = (dst, src, isData, maskPattern) => {
    dst.set(src);
    for (let row = 0; row < _moduleCount; row += 1) {
      const rowOff = row * _moduleCount;
      const rHalf = row >>> 1;
      for (let col = 0; col < _moduleCount; col += 1) {
        const idx = rowOff + col;
        if (!isData[idx]) continue;
        let flip;
        switch (maskPattern) {
          case 0:
            flip = ((row + col) & 1) === 0;
            break;
          case 1:
            flip = (row & 1) === 0;
            break;
          case 2:
            flip = col % 3 === 0;
            break;
          case 3:
            flip = (row + col) % 3 === 0;
            break;
          case 4:
            flip = ((rHalf + Math.floor(col / 3)) & 1) === 0;
            break;
          case 5: {
            const p = row * col;
            flip = (p & 1) + (p % 3) === 0;
            break;
          }
          case 6: {
            const p = row * col;
            flip = (((p & 1) + (p % 3)) & 1) === 0;
            break;
          }
          case 7:
            flip = ((((row * col) % 3) + ((row + col) & 1)) & 1) === 0;
            break;
          default:
            throw new Error('bad maskPattern:' + maskPattern);
        }
        if (flip) {
          dst[idx] ^= 1;
        }
      }
    }
  };

  return {
    addData(data) {
      _dataList.push(typeof data === 'string' ? qr8BitByte(data) : data);
    },
    isDark(row, col) {
      if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
        throw new Error(row + ',' + col);
      }
      return _modules[row * _moduleCount + col] === 1;
    },
    getModuleCount() {
      return _moduleCount;
    },
    getModules() {
      return _modules;
    },
    make() {
      const size = _moduleCount * _moduleCount;
      const unmasked = new Uint8Array(size);
      unmasked.fill(EMPTY);

      setupPositionProbePattern(unmasked, 0, 0);
      setupPositionProbePattern(unmasked, _moduleCount - 7, 0);
      setupPositionProbePattern(unmasked, 0, _moduleCount - 7);
      setupPositionAdjustPattern(unmasked);
      setupTimingPattern(unmasked);
      setupTypeInfo(unmasked, true, 0);
      if (_typeNumber >= 7) {
        setupTypeNumber(unmasked, true);
      }

      const data = createData();
      const isData = new Uint8Array(size);
      mapDataUnmasked(unmasked, isData, data);

      const work = new Uint8Array(size);
      let minLostPoint = Infinity;
      let bestPattern = 0;
      for (let pattern = 0; pattern < 8; pattern += 1) {
        applyMask(work, unmasked, isData, pattern);
        const lostPoint = QRUtil.getLostPoint(work, _moduleCount);
        if (lostPoint < minLostPoint) {
          minLostPoint = lostPoint;
          bestPattern = pattern;
        }
      }

      applyMask(work, unmasked, isData, bestPattern);
      setupTypeInfo(work, false, bestPattern);
      if (_typeNumber >= 7) {
        setupTypeNumber(work, false);
      }
      _modules = work;
    }
  };
};

export default qrcode;
