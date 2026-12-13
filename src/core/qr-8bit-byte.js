import { QRMode } from './constants.js';

// 8bit 字节模式数据（含 UTF-8 转换）
var qr8BitByte = function (data) {
  var _mode = QRMode.MODE_8BIT_BYTE;
  var _data = data;
  var _parsedData = [];

  var _this = {};

  // Added to support UTF-8 Characters
  var hasNonAscii = false;
  for (var i = 0, l = _data.length; i < l; i++) {
    var code = _data.charCodeAt(i);

    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < l) {
        var next = _data.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
          i += 1;
        } else {
          code = 0xfffd;
        }
      } else {
        code = 0xfffd;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = 0xfffd;
    }

    if (code >= 0x10000) {
      hasNonAscii = true;
      _parsedData.push(
        0xf0 | ((code & 0x1c0000) >>> 18),
        0x80 | ((code & 0x3f000) >>> 12),
        0x80 | ((code & 0xfc0) >>> 6),
        0x80 | (code & 0x3f)
      );
    } else if (code >= 0x800) {
      hasNonAscii = true;
      _parsedData.push(
        0xe0 | ((code & 0xf000) >>> 12),
        0x80 | ((code & 0xfc0) >>> 6),
        0x80 | (code & 0x3f)
      );
    } else if (code >= 0x80) {
      hasNonAscii = true;
      _parsedData.push(
        0xc0 | ((code & 0x7c0) >>> 6),
        0x80 | (code & 0x3f)
      );
    } else {
      _parsedData.push(code);
    }
  }

  if (hasNonAscii) {
    _parsedData.unshift(0xef, 0xbb, 0xbf);
  }

  var _bytes = _parsedData;

  _this.getMode = function () {
    return _mode;
  };

  _this.getLength = function (buffer) {
    return _bytes.length;
  };

  _this.write = function (buffer) {
    for (var i = 0; i < _bytes.length; i += 1) {
      buffer.put(_bytes[i], 8);
    }
  };

  return _this;
};

export default qr8BitByte;
