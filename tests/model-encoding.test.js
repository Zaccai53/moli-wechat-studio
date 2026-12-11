const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const api = require('../extension/model-api.js');

const article = { title: '合成原文', text: '共同设计和复盘帮助社区改善协作。' };
const protocols = ['chat', 'responses', 'messages', 'gemini', 'custom'];
function responseData(protocol, text) {
  if (protocol === 'chat') return { choices: [{ finish_reason: 'stop', message: { content: text } }] };
  if (protocol === 'responses') return { status: 'completed', output: [{ type: 'message', status: 'completed', content: [{ type: 'output_text', text }] }] };
  if (protocol === 'messages') return { stop_reason: 'end_turn', content: [{ type: 'text', text }] };
  if (protocol === 'gemini') return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] };
  return { data: { text } };
}
function bytesWith(protocol, bytes) {
  const encoded = Buffer.from(JSON.stringify(responseData(protocol, '合成#荐语')));
  const at = encoded.indexOf(35);
  return Buffer.concat([encoded.subarray(0, at), Buffer.from(bytes), encoded.subarray(at + 1)]);
}
function service(protocol, fetcher) {
  const stored = { ...api.validate({ protocol, endpoint: 'http://127.0.0.1:61960/v1', model: 'arbitrary-user-model', auth: 'none', template: '{"prompt":"{{prompt}}"}', responsePath: '/data/text' }), revision: 'fixture-revision' };
  let requests = 0;
  const instance = api.createService({ vault: { get: async () => structuredClone(stored) }, hasPermission: async () => true,
    fetch: async (...args) => { requests++; return fetcher(...args); } });
  return { generate: () => instance.generate(article, { expectedRevision: stored.revision }), requests: () => requests };
}

for (const protocol of protocols) {
  test(`${protocol}: invalid UTF-8 inside a complete JSON recommendation is rejected`, async () => {
    const s = service(protocol, async () => new Response(bytesWith(protocol, [0xff])));
    await assert.rejects(s.generate(), /UTF-8/);
    assert.equal(s.requests(), 1);
  });
  test(`${protocol}: an escaped unpaired surrogate is not accepted as a recommendation`, async () => {
    const s = service(protocol, async () => new Response(JSON.stringify(responseData(protocol, '合成\ud800荐语'))));
    await assert.rejects(s.generate(), /Unicode/);
    assert.equal(s.requests(), 1);
  });
  test(`${protocol}: valid Chinese and emoji survive one-byte chunks and an initial BOM`, async () => {
    const text = '合成荐语：共同设计让协作更清楚😀';
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(responseData(protocol, text)))]);
    const s = service(protocol, async () => new Response(new ReadableStream({
      start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); },
    })));
    assert.equal((await s.generate()).text, text);
    assert.equal(s.requests(), 1);
  });
}
for (const [name, bytes] of [
  ['isolated continuation', [0x80]], ['unfinished multibyte sequence', [0xe4, 0xb8]],
  ['overlong sequence', [0xc0, 0xaf]], ['UTF-8 encoded surrogate', [0xed, 0xa0, 0x80]],
  ['out-of-range code point', [0xf4, 0x90, 0x80, 0x80]],
]) test(`custom JSON rejects ${name} without retrying`, async () => {
  const s = service('custom', async () => new Response(bytesWith('custom', bytes)));
  await assert.rejects(s.generate(), /UTF-8/); assert.equal(s.requests(), 1);
});
for (const [name, text] of [['low surrogate', '合成\udc00荐语'], ['separated pair', '\ud83d正文\ude00'], ['terminal high surrogate', '合成荐语\ud800']]) {
  test(`recommendations reject an escaped ${name}`, async () => {
    const s = service('chat', async () => new Response(JSON.stringify(responseData('chat', text))));
    await assert.rejects(s.generate(), /Unicode/);
  });
}
test('a valid literal or escaped replacement character is preserved rather than filtered', async () => {
  for (const escaped of [false, true]) {
    let body = JSON.stringify(responseData('custom', '原文就包含�符号'));
    if (escaped) body = body.replace('�', '\\ufffd');
    assert.equal((await service('custom', async () => new Response(body)).generate()).text, '原文就包含�符号');
  }
});
test('an escaped surrogate pair produces a valid emoji', async () => {
  const body = JSON.stringify(responseData('chat', '合成😀荐语')).replace('😀', '\\ud83d\\ude00');
  assert.equal((await service('chat', async () => new Response(body)).generate()).text, '合成😀荐语');
});
test('an unused metadata string does not block a valid final recommendation', async () => {
  const data = { ...responseData('chat', '有效合成荐语'), metadata: '\ud800' };
  assert.equal((await service('chat', async () => new Response(JSON.stringify(data))).generate()).text, '有效合成荐语');
});
test('real HTTP response bytes are rejected before a generation result is returned', async t => {
  let requests = 0;
  const server = http.createServer(async (req, res) => {
    for await (const chunk of req) { /* Drain the synthetic request. */ }
    requests++; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(bytesWith('chat', [0xff]));
  });
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
  const s = service('chat', async (_url, options) => fetch(url, options));
  await assert.rejects(s.generate(), /UTF-8/);
  assert.equal(requests, 1);
});
