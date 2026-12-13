import encodeQrPng from './png-image.js';
import encodeBase64 from '../io/base64-encode-output-stream.js';

// 生成 data:image/png;base64,... 数据（colors: { dark, light } 可选）
const createImgTag = function (modules, moduleCount, cellsize, colors) {
  const pngBytes = encodeQrPng(
    modules,
    moduleCount,
    cellsize,
    colors && colors.dark,
    colors && colors.light
  );
  return 'data:image/png;base64,' + encodeBase64(pngBytes);
};

export default createImgTag;
