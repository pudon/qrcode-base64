const qrBitBuffer = function (capacityBytes) {
  const _buffer = capacityBytes ? new Uint8Array(capacityBytes) : [];
  let _length = 0;

  return {
    getBuffer() {
      return _buffer;
    },
    getLengthInBits() {
      return _length;
    },
    put(num, length) {
      for (let i = length - 1; i >= 0; i -= 1) {
        if ((num >>> i) & 1) {
          _buffer[_length >>> 3] |= 0x80 >>> (_length & 7);
        }
        _length += 1;
      }
    },
    putBit(bit) {
      if (bit) {
        _buffer[_length >>> 3] |= 0x80 >>> (_length & 7);
      }
      _length += 1;
    }
  };
};

export default qrBitBuffer;
