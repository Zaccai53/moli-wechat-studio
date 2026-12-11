const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const filename = path.resolve(__dirname, '../extension/service-worker.js');
const LIMIT = 10 * 1024 * 1024;
const url = 'https://mp.weixin.qq.com/s/synthetic';
const valid = '<div id="js_content">合成原文😀</div>';
function load(fetch, timeout = 1000) {
  let listener;
  const context = { require: createRequire(filename), chrome: { runtime: { onMessage: { addListener(value) { listener = value; } } } },
    URL, Headers, TextDecoder, Uint8Array, AbortController, clearTimeout,
    setTimeout: (callback, ms) => setTimeout(callback, ms === 15000 ? timeout : ms), fetch };
  vm.runInNewContext(fs.readFileSync(process.env.MOLI_WORKER_SOURCE || filename, 'utf8'), context, { filename });
  return () => new Promise(resolve => assert.equal(listener({ type: 'MOLI_FETCH_ARTICLE', url }, {}, resolve), true));
}
function streamed(chunks, { end = true, cancelError = false, signal } = {}) {
  let cancelled = 0;
  const body = new ReadableStream({ start(controller) {
    chunks.forEach(value => controller.enqueue(new Uint8Array(Buffer.from(value))));
    if (end) controller.close();
    else signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')), { once: true });
  }, cancel() { cancelled++; if (cancelError) throw Error('synthetic cancel failure'); } });
  return { response: { status: 200, ok: true, url, body, text: () => new Response(body).text() }, body, cancelled: () => cancelled };
}
for (const [name, bytes] of [['invalid byte', Buffer.from([0xff])], ['truncated multibyte', Buffer.from([0xe4, 0xb8])], ['surrogate encoding', Buffer.from([0xed, 0xa0, 0x80])]]) {
  test(`worker rejects ${name} instead of returning replacement text`, async () => {
    const fixture = streamed(['<div id="js_content">', bytes, '</div>']);
    const result = await load(async () => fixture.response)();
    assert.equal(result.ok, false); assert.match(result.error, /编码|UTF/); assert.equal(result.html, undefined);
    assert.equal(fixture.body.locked, false);
  });
}
test('worker preserves a multibyte character split over chunks', async () => {
  const bytes = Buffer.from(valid), fixture = streamed(Array.from(bytes, byte => Buffer.from([byte])));
  const result = await load(async () => fixture.response)();
  assert.equal(result.ok, true); assert.equal(result.html, valid); assert.equal(fixture.body.locked, false);
});
test('worker accepts an article exactly at the byte budget', async () => {
  const html = valid + ' '.repeat(LIMIT - Buffer.byteLength(valid)), fixture = streamed([html]);
  const result = await load(async () => fixture.response)();
  assert.equal(result.ok, true); assert.equal(result.html, html); assert.equal(fixture.body.locked, false);
});
for (const cancelError of [false, true]) test(`worker stops an unfinished oversized response, cancel error=${cancelError}`, async () => {
  let fixture;
  const result = await load(async (_url, options) => { fixture = streamed([valid, Buffer.alloc(LIMIT)], { end: false, cancelError, signal: options.signal }); return fixture.response; }, 50)();
  assert.equal(result.ok, false); assert.match(result.error, /10 MiB/); assert.equal(result.html, undefined);
  assert.equal(fixture.cancelled(), 1); assert.equal(fixture.body.locked, false);
});
test('worker counts UTF-8 bytes rather than JavaScript characters', async () => {
  const fixture = streamed([valid, '中'.repeat(Math.ceil(LIMIT / 3))]);
  const result = await load(async () => fixture.response)();
  assert.equal(result.ok, false); assert.match(result.error, /10 MiB/);
});
test('worker cancels a redirect response before fetching its next hop', async () => {
  const redirect = streamed(['waiting'], { end: false }); let calls = 0;
  const result = await load(async () => {
    if (++calls === 1) return { ...redirect.response, status: 302, ok: false, headers: new Headers({ location: '/s/next' }) };
    assert.equal(redirect.cancelled(), 1);
    return streamed([valid]).response;
  })();
  assert.equal(result.ok, true); assert.equal(calls, 2);
});
test('worker aborts unread bodies after URL validation rejects the response', async () => {
  let signal;
  const result = await load(async (_url, options) => { signal = options.signal; return { ...streamed([valid], { end: false }).response, url: 'https://outside.example/s/no' }; })();
  assert.equal(result.ok, false); assert.equal(signal.aborted, true);
});
test('worker timeout releases a pending reader and returns no article', async () => {
  let fixture;
  const result = await load(async (_url, options) => { fixture = streamed([valid], { end: false, signal: options.signal }); return fixture.response; }, 20)();
  assert.equal(result.ok, false); assert.match(result.error, /超时/); assert.equal(result.html, undefined); assert.equal(fixture.body.locked, false);
});

for (const [name, html] of [['UTF-8 BOM', '\ufeff' + valid], ['literal replacement character', valid.replace('合成原文', '原文\ufffd')], ['ASCII', '<div id="js_content">article</div>']]) {
  test(`worker preserves valid ${name}`, async () => {
    const fixture = streamed([html]);
    const result = await load(async () => fixture.response)();
    assert.equal(result.ok, true); assert.equal(result.html, html.replace(/^\ufeff/, ''));
  });
}
