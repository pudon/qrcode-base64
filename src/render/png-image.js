import deflateFixed from './deflate-fixed.js';

// PNG 输出：1bit 索引色 + PLTE 调色板，DEFLATE 用 fixed-Huffman，零依赖
// 像素值 0 = 前景（码点），1 = 背景，对应 PLTE 索引 0 / 1

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// 模块级 CRC-32 查表（多项式 0xEDB88320），只初始化一次
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

// 零拷贝 CRC-32：直接对 4 字节类型名 + 数据计算
function crc32Chunk(type, data) {
  let c = 0xffffffff;
  for (let i = 0; i < 4; i += 1) {
    c = CRC_TABLE[(c ^ type.charCodeAt(i)) & 0xff] ^ (c >>> 8);
  }
  if (data) {
    for (let i = 0; i < data.length; i += 1) {
      c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

// 批量取模 Adler-32（每 5552 字节取一次模，避免溢出同时减少 99.9% 取模运算）
function adler32(bytes) {
  let a = 1;
  let b = 0;
  let i = 0;
  const len = bytes.length;
  while (i < len) {
    const end = i + 5552 < len ? i + 5552 : len;
    while (i < end) {
      a += bytes[i];
      b += a;
      i += 1;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

// '#RRGGBB' | '#RGB' -> [r,g,b]，非法值回退 fallback
function parseColor(color, fallback) {
  if (typeof color === 'string') {
    const hex = color.replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      return [
        parseInt(hex.charAt(0) + hex.charAt(0), 16),
        parseInt(hex.charAt(1) + hex.charAt(1), 16),
        parseInt(hex.charAt(2) + hex.charAt(2), 16)
      ];
    }
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16)
      ];
    }
  }
  return fallback;
}

function writeUInt32BE(buf, offset, v) {
  buf[offset] = (v >>> 24) & 0xff;
  buf[offset + 1] = (v >>> 16) & 0xff;
  buf[offset + 2] = (v >>> 8) & 0xff;
  buf[offset + 3] = v & 0xff;
}

function writeChunk(buf, offset, type, data) {
  const len = data ? data.length : 0;
  writeUInt32BE(buf, offset, len);
  buf[offset + 4] = type.charCodeAt(0);
  buf[offset + 5] = type.charCodeAt(1);
  buf[offset + 6] = type.charCodeAt(2);
  buf[offset + 7] = type.charCodeAt(3);
  if (data) {
    buf.set(data, offset + 8);
  }
  writeUInt32BE(buf, offset + 8 + len, crc32Chunk(type, data));
  return offset + 12 + len;
}

// 直接从扁平 QR 模块矩阵按行打包 1bit 扫描行，并按 cellsize 整行复制
function buildQrScanlines(modules, moduleCount, cellsize) {
  const size = moduleCount * cellsize;
  const rowBytes = (size + 7) >>> 3;
  const rowStride = 1 + rowBytes;
  const raw = new Uint8Array(size * rowStride);

  for (let mr = 0; mr < moduleCount; mr += 1) {
    const modRowOff = mr * moduleCount;
    const baseOff = mr * cellsize * rowStride;
    const dataOff = baseOff + 1; // raw[baseOff] 保持 0（filter: None）

    // 仅填充浅色模块（索引 1）；深色模块（索引 0）利用零初始化跳过
    for (let mc = 0; mc < moduleCount; mc += 1) {
      if (modules[modRowOff + mc] === 0) {
        const start = mc * cellsize;
        const end = start + cellsize - 1;
        const startByte = start >>> 3;
        const endByte = end >>> 3;
        const startMask = 0xff >>> (start & 7);
        const endMask = (0xff << (7 - (end & 7))) & 0xff;

        if (startByte === endByte) {
          raw[dataOff + startByte] |= startMask & endMask;
        } else {
          raw[dataOff + startByte] |= startMask;
          for (let b = startByte + 1; b < endByte; b += 1) {
            raw[dataOff + b] = 0xff;
          }
          raw[dataOff + endByte] |= endMask;
        }
      }
    }

    // 同一个模块行垂直重复 cellsize 次
    const rowSlice = raw.subarray(baseOff, baseOff + rowStride);
    for (let dy = 1; dy < cellsize; dy += 1) {
      raw.set(rowSlice, baseOff + dy * rowStride);
    }
  }

  return raw;
}

// 直接生成完整的 PNG 字节流 Uint8Array
export default function encodeQrPng(modules, moduleCount, cellsize, colorDark, colorLight) {
  const size = moduleCount * cellsize;
  const dark = parseColor(colorDark, [0, 0, 0]);
  const light = parseColor(colorLight, [255, 255, 255]);
  const lightTransparent = typeof colorLight === 'string' && colorLight.toLowerCase() === 'transparent';

  const raw = buildQrScanlines(modules, moduleCount, cellsize);
  const deflated = deflateFixed(raw);
  const zlibData = new Uint8Array(2 + deflated.length + 4);
  zlibData[0] = 0x78;
  zlibData[1] = 0x01;
  zlibData.set(deflated, 2);
  writeUInt32BE(zlibData, 2 + deflated.length, adler32(raw));

  const ihdr = new Uint8Array(13);
  writeUInt32BE(ihdr, 0, size);
  writeUInt32BE(ihdr, 4, size);
  ihdr[8] = 1; // bitDepth
  ihdr[9] = 3; // colorType：索引色
  // ihdr[10..12] 保持 0（compression / filter / interlace）

  const plte = new Uint8Array([dark[0], dark[1], dark[2], light[0], light[1], light[2]]);
  const totalLen =
    8 + // PNG 签名
    (12 + 13) + // IHDR
    (12 + 6) + // PLTE
    (lightTransparent ? 12 + 2 : 0) + // tRNS
    (12 + zlibData.length) + // IDAT
    12; // IEND

  const out = new Uint8Array(totalLen);
  out.set(PNG_SIGNATURE, 0);
  let off = 8;
  off = writeChunk(out, off, 'IHDR', ihdr);
  off = writeChunk(out, off, 'PLTE', plte);
  if (lightTransparent) {
    off = writeChunk(out, off, 'tRNS', new Uint8Array([255, 0]));
  }
  off = writeChunk(out, off, 'IDAT', zlibData);
  writeChunk(out, off, 'IEND', null);

  return out;
}
