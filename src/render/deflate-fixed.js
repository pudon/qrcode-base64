// 零依赖 DEFLATE（RFC 1951）：fixed-Huffman 块（BTYPE=01）+ LZ77 哈希链
// 输入 Uint8Array / 字节数组，输出压缩流 Uint8Array（不含 zlib 头与 Adler-32 尾）

const WINDOW_SIZE = 32768;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const HASH_BITS = 13;
const HASH_SIZE = 1 << HASH_BITS;
const HASH_MASK = HASH_SIZE - 1;
const MAX_CHAIN = 32; // 哈希链搜索深度上限，平衡速度与压缩率
const SKIP_INSERT_LEN = 32; // 长匹配跳过中间位置建表，大幅加速重复扫描行压缩

function reverseBits(code, bits) {
  let rev = 0;
  for (let i = 0; i < bits; i += 1) {
    rev = (rev << 1) | ((code >>> i) & 1);
  }
  return rev;
}

// 预计算 fixed Huffman 反转码表（字面量 0-255、EOB 256、长度符号 257-285）
const LIT_LEN_CODE = new Uint16Array(286);
const LIT_LEN_BITS = new Uint8Array(286);
for (let s = 0; s < 286; s += 1) {
  let code;
  let bits;
  if (s < 144) {
    code = 0x30 + s;
    bits = 8;
  } else if (s < 256) {
    code = 0x190 + (s - 144);
    bits = 9;
  } else if (s < 280) {
    code = s - 256;
    bits = 7;
  } else {
    code = 0xc0 + (s - 280);
    bits = 8;
  }
  LIT_LEN_CODE[s] = reverseBits(code, bits);
  LIT_LEN_BITS[s] = bits;
}

// 预计算 5bit 反转距离码表（0-29）
const DIST_REV5 = new Uint8Array(30);
for (let c = 0; c < 30; c += 1) {
  DIST_REV5[c] = reverseBits(c, 5);
}

// 预计算长度（3-258）-> 符号、extra bits 与 extra value
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83,
  99, 115, 131, 163, 195, 227, 258
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
  5, 5, 0
];
const LEN_SYM = new Uint16Array(259);
const LEN_EXTRA_BITS = new Uint8Array(259);
const LEN_EXTRA_VAL = new Uint8Array(259);
for (let len = 3; len <= 258; len += 1) {
  for (let s = LENGTH_BASE.length - 1; s >= 0; s -= 1) {
    if (len >= LENGTH_BASE[s]) {
      LEN_SYM[len] = 257 + s;
      LEN_EXTRA_BITS[len] = LENGTH_EXTRA[s];
      LEN_EXTRA_VAL[len] = len - LENGTH_BASE[s];
      break;
    }
  }
}

// 距离（1-32768）-> 距离码 0-29 及 extra bits；前 512 距离查表 O(1)
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769,
  1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13
];
const DIST_CODE_LOW = new Uint8Array(513);
for (let d = 1; d <= 512; d += 1) {
  for (let c = DIST_BASE.length - 1; c >= 0; c -= 1) {
    if (d >= DIST_BASE[c]) {
      DIST_CODE_LOW[d] = c;
      break;
    }
  }
}

function getDistCode(distance) {
  if (distance <= 512) {
    return DIST_CODE_LOW[distance];
  }
  let lo = 18;
  let hi = 29;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (DIST_BASE[mid] <= distance) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

// 复用模块级哈希表缓冲（同步单线程调用）；超大尺寸临时分配以免常驻内存
const MAX_CACHED_PREV = 65536;
const head = new Int32Array(HASH_SIZE);
let cachedPrev = new Int32Array(0);

export default function deflateFixed(data) {
  const len = data.length;
  head.fill(-1);
  let prev;
  if (len <= MAX_CACHED_PREV) {
    if (cachedPrev.length < len) {
      cachedPrev = new Int32Array(len);
    }
    prev = cachedPrev;
  } else {
    prev = new Int32Array(len);
  }

  // 最坏情况下 fixed Huffman 每字节最多 9bit，预留 1.25x + 16 字节避免扩容
  const out = new Uint8Array(len + (len >>> 2) + 16);
  let outPos = 0;
  // 块头：BFINAL=1，BTYPE=01（fixed Huffman）
  let bitBuffer = 3;
  let bitCount = 3;

  let pos = 0;
  while (pos < len) {
    let bestLen = 0;
    let bestDist = 0;

    if (pos + MIN_MATCH <= len) {
      const h = ((data[pos] << 10) ^ (data[pos + 1] << 5) ^ data[pos + 2]) & HASH_MASK;
      let cand = head[h];
      let chain = MAX_CHAIN;
      const maxPossible = len - pos < MAX_MATCH ? len - pos : MAX_MATCH;

      while (cand >= 0 && chain > 0) {
        chain -= 1;
        const dist = pos - cand;
        if (dist > WINDOW_SIZE) {
          break;
        }
        if (bestLen === 0 || data[cand + bestLen] === data[pos + bestLen]) {
          let l = 0;
          while (l < maxPossible && data[cand + l] === data[pos + l]) {
            l += 1;
          }
          if (l > bestLen) {
            bestLen = l;
            bestDist = dist;
            if (l >= maxPossible) {
              break;
            }
          }
        }
        cand = prev[cand];
      }
    }

    if (bestLen >= MIN_MATCH) {
      // 长度码 + extra bits
      const sym = LEN_SYM[bestLen];
      bitBuffer |= LIT_LEN_CODE[sym] << bitCount;
      bitCount += LIT_LEN_BITS[sym];
      const lextra = LEN_EXTRA_BITS[bestLen];
      if (lextra > 0) {
        bitBuffer |= LEN_EXTRA_VAL[bestLen] << bitCount;
        bitCount += lextra;
      }
      while (bitCount >= 8) {
        out[outPos] = bitBuffer & 0xff;
        outPos += 1;
        bitBuffer >>>= 8;
        bitCount -= 8;
      }

      // 距离码 + extra bits
      const dc = getDistCode(bestDist);
      bitBuffer |= DIST_REV5[dc] << bitCount;
      bitCount += 5;
      const dextra = DIST_EXTRA[dc];
      if (dextra > 0) {
        bitBuffer |= (bestDist - DIST_BASE[dc]) << bitCount;
        bitCount += dextra;
      }
      while (bitCount >= 8) {
        out[outPos] = bitBuffer & 0xff;
        outPos += 1;
        bitBuffer >>>= 8;
        bitCount -= 8;
      }

      // 短匹配登记覆盖位置，长匹配只登记起点以大幅降低哈希更新开销
      if (bestLen < SKIP_INSERT_LEN) {
        const end = pos + bestLen;
        const limit = len - MIN_MATCH;
        for (let p = pos; p < end && p <= limit; p += 1) {
          const hh = ((data[p] << 10) ^ (data[p + 1] << 5) ^ data[p + 2]) & HASH_MASK;
          prev[p] = head[hh];
          head[hh] = p;
        }
      } else if (pos + MIN_MATCH <= len) {
        const hh = ((data[pos] << 10) ^ (data[pos + 1] << 5) ^ data[pos + 2]) & HASH_MASK;
        prev[pos] = head[hh];
        head[hh] = pos;
      }
      pos += bestLen;
    } else {
      // 字面量
      const lit = data[pos];
      bitBuffer |= LIT_LEN_CODE[lit] << bitCount;
      bitCount += LIT_LEN_BITS[lit];
      while (bitCount >= 8) {
        out[outPos] = bitBuffer & 0xff;
        outPos += 1;
        bitBuffer >>>= 8;
        bitCount -= 8;
      }
      if (pos + MIN_MATCH <= len) {
        const h2 = ((data[pos] << 10) ^ (data[pos + 1] << 5) ^ data[pos + 2]) & HASH_MASK;
        prev[pos] = head[h2];
        head[h2] = pos;
      }
      pos += 1;
    }
  }

  // 块结束符号 256
  bitBuffer |= LIT_LEN_CODE[256] << bitCount;
  bitCount += LIT_LEN_BITS[256];
  while (bitCount >= 8) {
    out[outPos] = bitBuffer & 0xff;
    outPos += 1;
    bitBuffer >>>= 8;
    bitCount -= 8;
  }
  if (bitCount > 0) {
    out[outPos] = bitBuffer & 0xff;
    outPos += 1;
  }

  return out.subarray(0, outPos);
}
