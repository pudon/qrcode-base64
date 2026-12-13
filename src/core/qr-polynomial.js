import QRMath from './qr-math.js';

const { EXP_TABLE, LOG_TABLE } = QRMath;
const GENERATOR_LOG_CACHE = Object.create(null);

// 获取长度为 ecCount 的 RS 生成多项式系数对数表（跳过首项 1），按 ecCount 缓存
function getGeneratorLogPoly(ecCount) {
  let logGen = GENERATOR_LOG_CACHE[ecCount];
  if (logGen) {
    return logGen;
  }

  const poly = new Uint8Array(ecCount + 1);
  poly[0] = 1;

  for (let i = 0; i < ecCount; i += 1) {
    for (let j = i + 1; j > 0; j -= 1) {
      const prev = poly[j - 1];
      if (prev !== 0) {
        poly[j] ^= EXP_TABLE[LOG_TABLE[prev] + i];
      }
    }
  }

  logGen = new Uint8Array(ecCount);
  for (let j = 0; j < ecCount; j += 1) {
    // 255 表示系数为 0（合法对数值为 0..254）
    logGen[j] = poly[j + 1] === 0 ? 255 : LOG_TABLE[poly[j + 1]];
  }

  GENERATOR_LOG_CACHE[ecCount] = logGen;
  return logGen;
}

// 原地计算 Reed-Solomon 纠错码（长度 ecCount），零递归与中间对象分配
export function computeRSRemainder(data, offset, dataCount, ecCount) {
  const logGen = getGeneratorLogPoly(ecCount);
  const rem = new Uint8Array(ecCount);

  for (let i = 0; i < dataCount; i += 1) {
    const factor = data[offset + i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j += 1) {
      rem[j] = rem[j + 1];
    }
    rem[ecCount - 1] = 0;

    if (factor !== 0) {
      const logFactor = LOG_TABLE[factor];
      for (let j = 0; j < ecCount; j += 1) {
        const lg = logGen[j];
        if (lg !== 255) {
          rem[j] ^= EXP_TABLE[lg + logFactor];
        }
      }
    }
  }

  return rem;
}
