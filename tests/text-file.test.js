const test = require('node:test');
const assert = require('node:assert/strict');
const { File } = require('node:buffer');
const markdown = require('../extension/lib/text-file.js');
// The fallback is the actual pre-fix import implementation in both clients.
const read = markdown.readTextFile || (file => file.text());
const message = markdown.fileErrorMessage || (() => '读取文件失败');
const text = '# 合成标题😀\r\n\r\n  文件正文与格式。\t\n';
function utf16(value, endian, bom = true) {
  const bytes = Buffer.from(value, 'utf16le');
  if (endian === 'be') bytes.swap16();
  return Buffer.concat([bom ? Buffer.from(endian === 'be' ? [0xfe, 0xff] : [0xff, 0xfe]) : Buffer.alloc(0), bytes]);
}
const file = bytes => new File([bytes], 'synthetic.md', { type: 'text/markdown' });

test('UTF-8 text preserves whitespace, line endings, Chinese and emoji', async () => {
  assert.equal(await read(file(Buffer.from(text))), text);
});
test('an initial UTF-8 BOM is removed exactly once', async () => {
  assert.equal(await read(file(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('\ufeff' + text)]))), '\ufeff' + text);
});
for (const endian of ['le', 'be']) test(`a UTF-16${endian.toUpperCase()} BOM selects the correct decoder`, async () => {
  assert.equal(await read(file(utf16(text, endian))), text);
});
test('UTF-16 decoding preserves a second BOM character that belongs to the content', async () => {
  for (const endian of ['le', 'be']) assert.equal(await read(file(utf16('\ufeff' + text, endian))), '\ufeff' + text);
});
test('a properly encoded replacement character remains ordinary content', async () => {
  assert.equal(await read(file(Buffer.from('# 原文含�字符'))), '# 原文含�字符');
});
test('empty UTF-8 and BOM-only files retain empty document import semantics', async () => {
  for (const bytes of [Buffer.alloc(0), Buffer.from([0xef, 0xbb, 0xbf]), utf16('', 'le'), utf16('', 'be')]) {
    assert.equal(await read(file(bytes)), '');
  }
});
test('malformed UTF-8 is rejected instead of replaced and imported', async () => {
  for (const bad of [[0xff], [0xe4, 0xb8], [0xc0, 0xaf], [0xd6, 0xd0, 0xce, 0xc4]]) {
    const bytes = Buffer.concat([Buffer.from('# 原文'), Buffer.from(bad)]);
    await assert.rejects(read(file(bytes)), error => message(error).includes('编码'));
  }
});
for (const endian of ['le', 'be']) test(`malformed UTF-16${endian.toUpperCase()} is rejected`, async () => {
  for (const bad of [Buffer.concat([utf16('# 正文', endian), Buffer.from([0x41])]), utf16('\ud800', endian), utf16('\udc00', endian)]) {
    await assert.rejects(read(file(bad)), error => message(error).includes('编码'));
  }
});
test('UTF-32 BOMs are rejected rather than misidentified as UTF-16', async () => {
  for (const bytes of [[0xff, 0xfe, 0, 0, 0x41, 0, 0, 0], [0, 0, 0xfe, 0xff, 0, 0, 0, 0x41]]) {
    await assert.rejects(read(file(Uint8Array.from(bytes))), error => message(error).includes('UTF-32'));
  }
});
test('read errors keep a generic message without leaking arbitrary error details', async () => {
  const fail = async () => { throw Error('synthetic private file details'); };
  await assert.rejects(read({ text: fail, arrayBuffer: fail }), error => message(error) === '读取文件失败' && !message(error).includes('private'));
});
