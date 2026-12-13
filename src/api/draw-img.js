import { QRErrorCorrectLevel } from '../core/constants.js';
import qr8BitByte from '../core/qr-8bit-byte.js';
import QRRSBlock from '../core/qr-rs-block.js';
import QRUtil from '../core/qr-util.js';
import qrcode from '../core/qrcode.js';
import renderQrPng from '../render/create-img-tag.js';

// 对外主 API，返回 data:image/png;base64,... 字符串。两种调用形式等价：
//   drawImg(text, options) —— 首参为字符串
//   drawImg(options)       —— 首参为对象，内容取 options.text
// 首参是字符串时以它为准，options.text 被忽略。
const drawImg = function (text, options) {
  if (text != null && typeof text === 'object') {
    options = text;
    text = options.text;
  } else {
    options = options || {};
  }
  // 空内容与非字符串分别拦截，避免产出空码或误报超长
  if (text == null || text === '') {
    throw new Error('Missing text to encode');
  }
  if (typeof text !== 'string') {
    throw new TypeError('Text to encode must be a string');
  }

  let typeNumber = parseInt(options.typeNumber, 10);
  if (!(typeNumber >= 1) || typeNumber > 40) {
    typeNumber = 4;
  }
  const errorCorrectLevel = options.errorCorrectLevel || 'M';
  const ecLevel = QRErrorCorrectLevel[errorCorrectLevel];
  if (ecLevel === undefined) {
    throw new Error('Invalid errorCorrectLevel: ' + errorCorrectLevel);
  }

  // 取整并兜底 500：负数或 NaN 会产出非法尺寸
  let size = parseInt(options.size, 10);
  if (!(size > 0)) {
    size = 500;
  }

  // 预编码一次 UTF-8 字节，直接选出能容纳数据的最小 typeNumber，避免逐级抛错重试
  const byteData = qr8BitByte(text);
  const mode = byteData.getMode();
  const dataBits = byteData.getLength() * 8;
  while (typeNumber <= 40) {
    const capacity = QRRSBlock.getTotalDataCount(typeNumber, ecLevel) * 8;
    if (capacity >= 4 + QRUtil.getLengthInBits(mode, typeNumber) + dataBits) {
      break;
    }
    typeNumber += 1;
  }
  if (typeNumber > 40) {
    throw new Error('Text too long to encode');
  }

  const qr = qrcode(typeNumber, ecLevel);
  qr.addData(byteData);
  qr.make();

  // cellsize 必须取整：带小数时定位图形的 1:1:3:1:1 被舍入扭曲，解码器反推
  // 网格会逐模块漂移而扫不出。故 size 只是目标值，实际边长 = moduleCount * cellsize；
  // 下限 2 避免密集内容产出无法识别的图。
  const moduleCount = qr.getModuleCount();
  let cellsize = Math.round(size / moduleCount);
  if (cellsize < 2) {
    cellsize = 2;
  }

  return renderQrPng(qr.getModules(), moduleCount, cellsize, {
    dark: options.colorDark,
    light: options.colorLight
  });
};

export default drawImg;
