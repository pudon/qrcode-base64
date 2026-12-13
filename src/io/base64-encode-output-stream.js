const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// 直接将 Uint8Array / 字节数组编码为 Base64 字符串（3 字节 -> 4 字符）
const encodeBase64 = function (bytes) {
  const len = bytes.length;
  const fullLen = len - (len % 3);
  let out = '';

  for (let i = 0; i < fullLen; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      BASE64_CHARS[(n >>> 18) & 0x3f] +
      BASE64_CHARS[(n >>> 12) & 0x3f] +
      BASE64_CHARS[(n >>> 6) & 0x3f] +
      BASE64_CHARS[n & 0x3f];
  }

  const rem = len - fullLen;
  if (rem === 1) {
    const n = bytes[fullLen];
    out += BASE64_CHARS[n >>> 2] + BASE64_CHARS[(n & 3) << 4] + '==';
  } else if (rem === 2) {
    const n = (bytes[fullLen] << 8) | bytes[fullLen + 1];
    out +=
      BASE64_CHARS[n >>> 10] +
      BASE64_CHARS[(n >>> 4) & 0x3f] +
      BASE64_CHARS[(n & 0x0f) << 2] +
      '=';
  }

  return out;
};

export default encodeBase64;
