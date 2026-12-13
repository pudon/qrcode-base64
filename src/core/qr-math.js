// 伽罗瓦域运算表（GF(256)）
// EXP_TABLE 长度 512，避免 gexp(a + b) 取模与循环分支
const EXP_TABLE = new Uint8Array(512);
const LOG_TABLE = new Uint8Array(256);

for (let i = 0; i < 8; i += 1) {
  EXP_TABLE[i] = 1 << i;
}
for (let i = 8; i < 256; i += 1) {
  EXP_TABLE[i] = EXP_TABLE[i - 4] ^ EXP_TABLE[i - 5] ^ EXP_TABLE[i - 6] ^ EXP_TABLE[i - 8];
}
for (let i = 0; i < 255; i += 1) {
  LOG_TABLE[EXP_TABLE[i]] = i;
  EXP_TABLE[i + 255] = EXP_TABLE[i];
}
EXP_TABLE[510] = EXP_TABLE[0];
EXP_TABLE[511] = EXP_TABLE[1];

const QRMath = {
  EXP_TABLE,
  LOG_TABLE,
  glog(n) {
    if (n < 1) {
      throw new Error('glog(' + n + ')');
    }
    return LOG_TABLE[n];
  },
  gexp(n) {
    if (n < 0 || n >= 510) {
      n = ((n % 255) + 255) % 255;
    }
    return EXP_TABLE[n];
  }
};

export default QRMath;
