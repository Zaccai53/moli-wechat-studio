(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliTextFile = factory();
})(globalThis, function buildTextFileReader() {
  'use strict';
  class TextFileError extends Error {}
  async function readTextFile(file) {
    let bytes;
    try {
      const data = new DataView(await file.arrayBuffer());
      bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } catch {
      throw new TextFileError('读取文件失败');
    }
    if ((bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0)
      || (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff)) {
      throw new TextFileError('暂不支持 UTF-32，请另存为 UTF-8 或带 BOM 的 UTF-16');
    }
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch { throw new TextFileError('文件编码无效，请另存为 UTF-8 或带 BOM 的 UTF-16'); }
  }
  const fileErrorMessage = error => error instanceof TextFileError ? error.message : '读取文件失败';

  return Object.freeze({ readTextFile, fileErrorMessage });
});
