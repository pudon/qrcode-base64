// 校验 drawImg 输出是合法且确定的 PNG：签名 / chunk 结构 / CRC32 / 可解压 / 尺寸自洽 / 两次调用一致
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import zlib from 'node:zlib';
import qr8BitByte from '../src/core/qr-8bit-byte.js';
import QRRSBlock from '../src/core/qr-rs-block.js';
import { QRErrorCorrectLevel } from '../src/core/constants.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const require = createRequire(import.meta.url);
const modern = require(path.join(root, 'dist', 'qrcode-base64.cjs'));

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// crc32，与产物交叉校验
const CRC_TABLE = (() => {
  const t = new Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function validatePng(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) {
    return { ok: false, reason: '前缀不是 data:image/png;base64,' };
  }
  const bytes = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  for (let i = 0; i < 8; i += 1) {
    if (bytes[i] !== PNG_SIG[i]) return { ok: false, reason: 'PNG 签名错误' };
  }
  let off = 8;
  let idat = null;
  let ihdr = null;
  const seen = [];
  while (off < bytes.length) {
    const len = bytes.readUInt32BE(off);
    const type = bytes.toString('ascii', off + 4, off + 8);
    const data = bytes.slice(off + 8, off + 8 + len);
    const crc = bytes.readUInt32BE(off + 8 + len);
    if (crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])) !== crc) {
      return { ok: false, reason: `chunk ${type} CRC32 错误` };
    }
    seen.push(type);
    if (type === 'IHDR') ihdr = data;
    if (type === 'IDAT') idat = data;
    off += 12 + len;
    if (type === 'IEND') break;
  }
  if (seen[0] !== 'IHDR' || seen[seen.length - 1] !== 'IEND' || !idat || !ihdr) {
    return { ok: false, reason: 'chunk 结构不完整（需 IHDR...IDAT...IEND）' };
  }
  let raw;
  try {
    raw = zlib.inflateSync(idat);
  } catch (e) {
    return { ok: false, reason: 'IDAT 解压失败: ' + e.message };
  }
  // 以 IHDR 声明的尺寸为准（size 只是目标值），校验扫描行字节数与之自洽
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  if (width !== height) {
    return { ok: false, reason: `IHDR 非正方形 ${width}×${height}` };
  }
  const expected = height * (1 + Math.ceil(width / 8));
  if (raw.length !== expected) {
    return { ok: false, reason: `解压字节数 ${raw.length} != 期望 ${expected}` };
  }
  return { ok: true, width };
}

function readPngChunks(dataUrl) {
  const bytes = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  const chunks = [];
  let off = 8;
  while (off < bytes.length) {
    const len = bytes.readUInt32BE(off);
    const type = bytes.toString('ascii', off + 4, off + 8);
    chunks.push({ type, data: bytes.slice(off + 8, off + 8 + len) });
    off += 12 + len;
    if (type === 'IEND') break;
  }
  return chunks;
}

// [text, options, 请求的 size]
const cases = [
  ['github.com/pudon', { typeNumber: 4, errorCorrectLevel: 'M', size: 500 }, 500],
  [
    'https://example.com?query=hello&lang=zh-CN',
    { typeNumber: 4, errorCorrectLevel: 'M', size: 300 },
    300
  ],
  ['中文内容测试：你好世界！', { typeNumber: 4, errorCorrectLevel: 'H', size: 500 }, 500],
  ['emoji ☃ and symbols ★☆', { typeNumber: 4, errorCorrectLevel: 'L', size: 200 }, 200],
  ['hi \u{1F600}!', { size: 300 }, 300],
  ['\u0080\u0800\u{10000}\u{1F600}', { size: 300 }, 300],
  // 长文本触发 typeNumber 自动升级
  ['L'.repeat(500), { typeNumber: 4, errorCorrectLevel: 'M', size: 500 }, 500],
  [
    '混合 mixed 内容 1234567890abcdefghijklmnopqrstuvwxyz'.repeat(3),
    { errorCorrectLevel: 'Q', size: 600 },
    600
  ],
  ['default options', null, 500],
  // 密集内容 + 小 size：cellsize 抬到下限 2，实际边长大于请求值
  ['文'.repeat(240), { size: 170 }, 170]
];

let failed = 0;
for (const [text, options, requestedSize] of cases) {
  const label = JSON.stringify(text.slice(0, 24)) + (text.length > 24 ? '…' : '');
  let out;
  try {
    out = modern.drawImg(text, options);
  } catch (e) {
    failed += 1;
    console.log(`FAIL  ${label}  调用抛错: ${e.message}`);
    continue;
  }

  const v = validatePng(out);
  if (!v.ok) {
    failed += 1;
    console.log(`FAIL  ${label}  ${v.reason}`);
    continue;
  }

  // 确定性：同一输入两次调用必须完全一致
  const again = modern.drawImg(text, options);
  if (again !== out) {
    failed += 1;
    console.log(`FAIL  ${label}  两次调用输出不一致`);
    continue;
  }

  const note = v.width === requestedSize ? '' : ` ← 请求 ${requestedSize}px`;
  console.log(`PASS  ${label}  (${out.length} chars, PNG ${v.width}px${note})`);
}

const transparent = modern.drawImg('transparent background', {
  size: 120,
  colorLight: 'transparent'
});
const transparentChunks = readPngChunks(transparent);
const transparency = transparentChunks.find((chunk) => chunk.type === 'tRNS')?.data;
if (!transparency || transparency[0] !== 255 || transparency[1] !== 0) {
  failed += 1;
  console.log('FAIL  transparent background  tRNS 值错误');
} else {
  console.log('PASS  transparent background  colorLight=transparent 写入 tRNS=[255,0]');
}

const opaqueChunks = readPngChunks(modern.drawImg('opaque background', { colorLight: '#123456' }));
const opaquePalette = opaqueChunks.find((chunk) => chunk.type === 'PLTE')?.data;
if (
  opaqueChunks.some((chunk) => chunk.type === 'tRNS') ||
  !opaquePalette ||
  opaquePalette[3] !== 0x12 ||
  opaquePalette[4] !== 0x34 ||
  opaquePalette[5] !== 0x56
) {
  failed += 1;
  console.log('FAIL  colorLight background  普通背景色调色板或透明度错误');
} else {
  console.log('PASS  colorLight background  保留 RGB 调色板且保持不透明');
}

const utf8Cases = [
  ['ASCII', 'hello 123', false, 'hello 123'],
  ['BMP (cafe)', 'caf\u00e9', true, 'caf\u00e9'],
  ['Emoji (U+1F600)', '\u{1F600}', true, '\u{1F600}'],
  ['Mixed (hi U+1F600)', 'hi \u{1F600}!', true, 'hi \u{1F600}!'],
  ['Boundary U+0080', '\u0080', true, '\u0080'],
  ['Boundary U+07FF', '\u07ff', true, '\u07ff'],
  ['Boundary U+0800', '\u0800', true, '\u0800'],
  ['Boundary U+FFFF', '\uffff', true, '\uffff'],
  ['Boundary U+10000', '\u{10000}', true, '\u{10000}'],
  ['Boundary U+10FFFF', '\u{10FFFF}', true, '\u{10FFFF}'],
  ['Lone high surrogate', '\ud83d', true, '\ufffd'],
  ['Lone high + ASCII', '\ud83dA', true, '\ufffdA'],
  ['Lone low surrogate', '\ude00', true, '\ufffd']
];

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
for (const [label, input, expectBom, expectedText] of utf8Cases) {
  const byteData = qr8BitByte(input);
  const actual = [];
  byteData.write({
    put(num, len) {
      if (len !== 8) throw new Error(`unexpected bit length: ${len}`);
      actual.push(num);
    }
  });
  const actualBuf = Buffer.from(actual);
  const expectedBuf = expectBom
    ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(expectedText, 'utf8')])
    : Buffer.from(expectedText, 'utf8');
  let decoded;
  try {
    decoded = utf8Decoder.decode(actualBuf).replace(/^\uFEFF/, '');
  } catch (e) {
    failed += 1;
    console.log(`FAIL  UTF-8 ${label}  非法 UTF-8 字节序列: ${actualBuf.toString('hex')} (${e.message})`);
    continue;
  }
  if (!actualBuf.equals(expectedBuf) || byteData.getLength() !== expectedBuf.length || decoded !== expectedText) {
    failed += 1;
    console.log(
      `FAIL  UTF-8 ${label}  got ${actualBuf.toString('hex')}, expected ${expectedBuf.toString('hex')}`
    );
  } else {
    console.log(`PASS  UTF-8 ${label}  (${actualBuf.toString('hex')})`);
  }
}

// 1. 全量校验 1–40 版本 RS 块总码字在 L/M/Q/H 下一致（覆盖 Version 15-H 修复）
const ecLevels = [
  QRErrorCorrectLevel.L,
  QRErrorCorrectLevel.M,
  QRErrorCorrectLevel.Q,
  QRErrorCorrectLevel.H
];
let rsTableOk = true;
for (let v = 1; v <= 40; v += 1) {
  const totals = ecLevels.map((lv) =>
    QRRSBlock.getRSBlocks(v, lv).reduce((sum, b) => sum + b.totalCount, 0)
  );
  if (new Set(totals).size !== 1) {
    failed += 1;
    rsTableOk = false;
    console.log(`FAIL  RS_BLOCK_TABLE v${v} 总码字不一致: ${totals.join(',')}`);
  }
}
if (rsTableOk) {
  console.log('PASS  RS_BLOCK_TABLE  1–40 版本 L/M/Q/H 总码字全部一致（含 v15-H）');
}

// 2. typeNumber 边界输入（小数 / 字符串 / 字母 / 越界）
for (const [label, text, opts] of [
  ['typeNumber=3.5', 'hello', { typeNumber: 3.5, size: 200 }],
  ['typeNumber="4" 自动升级', 'A'.repeat(100), { typeNumber: '4', size: 300 }],
  ['typeNumber="abc"', 'hello', { typeNumber: 'abc', size: 200 }],
  ['typeNumber=-2', 'hello', { typeNumber: -2, size: 200 }],
  ['typeNumber=99', 'hello', { typeNumber: 99, size: 200 }],
  ['large size (>65536B 临时缓冲)', 'hello', { size: 1000 }]
]) {
  try {
    const out = modern.drawImg(text, opts);
    const v = validatePng(out);
    if (!v.ok) {
      failed += 1;
      console.log(`FAIL  ${label}  ${v.reason}`);
    } else {
      console.log(`PASS  ${label}  (PNG ${v.width}px)`);
    }
  } catch (e) {
    failed += 1;
    console.log(`FAIL  ${label}  意外抛错: ${e.message}`);
  }
}

// 3. text 空值与非字符串错误区分
for (const [label, args, ExpectedErr, expectedMsg] of [
  ['empty string', [''], Error, 'Missing text to encode'],
  ['null text', [null], Error, 'Missing text to encode'],
  ['empty options', [{}], Error, 'Missing text to encode'],
  ['number text', [123456], TypeError, 'Text to encode must be a string'],
  ['options.text number', [{ text: 123456 }], TypeError, 'Text to encode must be a string'],
  ['boolean text', [true], TypeError, 'Text to encode must be a string']
]) {
  let caught = null;
  try {
    modern.drawImg(...args);
  } catch (e) {
    caught = e;
  }
  if (!caught || !(caught instanceof ExpectedErr) || caught.message !== expectedMsg) {
    failed += 1;
    console.log(
      `FAIL  invalid input ${label}  got ${caught ? `${caught.name}: ${caught.message}` : 'no error'}`
    );
  } else {
    console.log(`PASS  invalid input ${label}  (${caught.name}: ${caught.message})`);
  }
}

if (failed > 0) {
  console.error(`\n${failed} 个用例失败`);
  process.exit(1);
}
console.log('\n全部用例通过：drawImg 输出均为合法 PNG 且结果确定一致');
