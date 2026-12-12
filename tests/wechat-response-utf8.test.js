const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { mockServer } = require('./helpers/mock-server.cjs');
const source = process.env.MOLI_UTF8_SERVER_SOURCE ? fs.readFileSync(process.env.MOLI_UTF8_SERVER_SOURCE, 'utf8') : undefined;
const article = { title: '合成', content: '<p>正文</p>', thumbMediaId: 'synthetic-cover' };
const bytes = (prefix, invalid, suffix) => Buffer.concat([Buffer.from(prefix), Buffer.from(invalid), Buffer.from(suffix)]);
function reply(body) { return new Response(body, { headers: { 'Content-Type': 'application/json; charset=iso-8859-1' } }); }
async function fixture(t, respond, override = source) {
  const f = mockServer({ source: override, respond });
  f.startServer(0); await once(f.server, 'listening');
  t.after(() => new Promise(resolve => { f.server.closeAllConnections(); f.server.close(resolve); }));
  return { ...f, post(publish = false) {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify(publish ? { mediaId: 'synthetic-existing' } : article);
      const req = http.request({ host: '127.0.0.1', port: f.server.address().port,
        path: '/api/wechat/' + (publish ? 'publish' : 'draft'), method: 'POST', agent: false,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => {
        let text = ''; res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; });
        res.on('error', reject); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
      });
      req.setTimeout(2000, () => req.destroy(Error('Synthetic HTTP timeout')));
      req.on('error', reject); req.end(body);
    });
  } };
}
for (const [name, invalid] of [
  ['invalid lead', [255]], ['truncated scalar', [0xF0, 0x9F]], ['encoded surrogate', [0xED, 0xA0, 0x80]],
  ['overlong sequence', [0xC0, 0xAF]], ['isolated continuation', [0x80]]
]) test(`WeChat JSON refuses ${name} in a draft receipt after exactly one write`, async t => {
  const f = await fixture(t, url => url.pathname.endsWith('/draft/add') ? reply(bytes('{"media_id":"synthetic-', invalid, '"}')) : undefined);
  const result = await f.post();
  assert.equal(result.status, 502); assert.equal(result.body.draftOutcome, 'unknown');
  assert.match(result.body.error, /UTF-8 JSON/);
  assert.equal(f.calls.filter(x => x.method === 'POST').length, 1);
});
test('WeChat JSON refuses a corrupt credential before writing, never caches it, then permits a valid explicit retry', async t => {
  let bad = true;
  const f = await fixture(t, url => url.pathname.endsWith('/token') ? reply(bad
    ? bytes('{"access_token":"synthetic-', [255], '","expires_in":7200}')
    : JSON.stringify({ access_token: '合法𠮷😀�', expires_in: 7200 })) : undefined);
  for (let i = 0; i < 2; i++) {
    const result = await f.post(); assert.equal(result.status, 502); assert.equal(result.body.draftOutcome, 'not_created');
  }
  assert.equal(f.calls.length, 2); assert(f.calls.every(x => x.method === 'GET'));
  bad = false; assert.equal((await f.post()).status, 200);
  assert.equal(f.calls.filter(x => x.path.endsWith('/token')).length, 3);
  assert.equal(f.calls.filter(x => x.method === 'POST').length, 1);
});
test('WeChat JSON refuses a corrupt publish receipt without retrying the write or claiming success', async t => {
  const f = await fixture(t, url => url.pathname.endsWith('/freepublish/submit')
    ? reply(bytes('{"publish_id":"synthetic-', [255], '"}')) : undefined);
  const result = await f.post(true); assert.equal(result.status, 502);
  assert.match(result.body.error, /UTF-8 JSON/);
  assert.equal(f.calls.filter(x => x.method === 'POST').length, 1);
});
for (const publish of [false, true]) test(`WeChat JSON preserves valid Unicode, literal UFFFD, BOM and misleading charset for ${publish ? 'publish' : 'draft'}`, async t => {
  const key = publish ? 'publish_id' : 'media_id', value = '合成𠮷😀�';
  const f = await fixture(t, url => url.pathname.endsWith(publish ? '/freepublish/submit' : '/draft/add')
    ? reply(Buffer.concat([Buffer.from([239, 187, 191]), Buffer.from(JSON.stringify({ [key]: value }))])) : undefined);
  const result = await f.post(publish); assert.equal(result.status, 200); assert.equal(result.body[key], value);
});
test('WeChat JSON joins split UTF-8 scalars before validating them', async t => {
  const raw = Buffer.from('{"media_id":"𠮷😀�"}');
  const f = await fixture(t, url => url.pathname.endsWith('/draft/add') ? reply(new ReadableStream({
    start(controller) { for (const byte of raw) controller.enqueue(Uint8Array.of(byte)); controller.close(); }
  })) : undefined);
  assert.equal((await f.post()).body.media_id, '𠮷😀�');
});
test('WeChat JSON rejects malformed JSON after the write without leaking its raw body', async t => {
  const f = await fixture(t, url => url.pathname.endsWith('/draft/add') ? reply('{"media_id":"synthetic-sensitive",') : undefined);
  const result = await f.post(); assert.equal(result.status, 502); assert.equal(result.body.draftOutcome, 'unknown');
  assert(!JSON.stringify(result.body).includes('synthetic-sensitive'));
});
test('WeChat JSON keeps body consumption inside the existing deadline and aborts the response', async t => {
  const original = source || fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  let aborted = false;
  const f = await fixture(t, (url, options) => url.pathname.endsWith('/draft/add') ? reply(new ReadableStream({
    start(controller) { options.signal.addEventListener('abort', () => {
      aborted = true; controller.error(new DOMException('Aborted', 'AbortError'));
    }, { once: true }); }
  })) : undefined, original.replace('const UPSTREAM_TIMEOUT_MS = 15000;', 'const UPSTREAM_TIMEOUT_MS = 30;'));
  const result = await f.post(); assert.equal(result.status, 504); assert.equal(result.body.draftOutcome, 'unknown');
  assert.equal(aborted, true); assert.equal(f.calls.filter(x => x.method === 'POST').length, 1);
});
