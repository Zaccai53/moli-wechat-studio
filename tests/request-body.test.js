const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { PassThrough } = require('node:stream');
const { readBody, startServer } = require('../server.js');
const LIMIT = 10 * 1024 * 1024;

async function localServer(t) {
  // Keep fixture startup logs out of older node:test binary IPC streams.
  t.mock.method(console, 'log', () => {});
  const running = startServer(0, '127.0.0.1');
  await once(running, 'listening');
  t.after(() => new Promise(resolve => {
    running.closeAllConnections();
    running.close(resolve);
  }));
  let upstream = 0;
  const original = global.fetch;
  global.fetch = async () => {
    upstream += 1;
    return { status: 200, ok: true, url: 'https://mp.weixin.qq.com/s/fixture',
      arrayBuffer: async () => Buffer.from('<div id="js_content">合成正文</div>') };
  };
  t.after(() => { global.fetch = original; });
  return { port: running.address().port, upstream: () => upstream };
}

function post(port, { headers = {}, chunks = [], finish = true } = {}) {
  return new Promise((resolve, reject) => {
    let receivedResponse = false;
    let closed;
    const req = http.request({
      hostname: '127.0.0.1', port, path: '/api/wechat/import', method: 'POST',
      agent: false, headers: { Connection: 'keep-alive', 'Content-Type': 'application/json', ...headers }
    }, response => {
      receivedResponse = true;
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body, closed }));
    });
    req.once('socket', socket => { closed = new Promise(resolveClose => socket.once('close', resolveClose)); });
    req.setTimeout(2000, () => req.destroy(new Error('HTTP fixture timed out')));
    req.on('error', error => { if (!receivedResponse) reject(error); });
    req.flushHeaders();
    for (const chunk of chunks) req.write(chunk);
    if (finish) req.end();
  });
}

function stream(headers = {}) {
  const req = new PassThrough();
  req.headers = headers;
  return req;
}

test('rejects an oversized declared body before upload and closes the connection', async t => {
  const local = await localServer(t);
  const result = await post(local.port, { headers: { 'Content-Length': LIMIT + 1 }, finish: false });
  assert.equal(result.status, 413);
  assert.equal(result.headers.connection, 'close');
  await result.closed;
  assert.equal(local.upstream(), 0);
});

test('limits chunked uploads by bytes and closes without waiting for the final chunk', async t => {
  const local = await localServer(t);
  const result = await post(local.port, {
    headers: { 'Transfer-Encoding': 'chunked' },
    chunks: [Buffer.alloc(LIMIT, 0x20), Buffer.from('x')], finish: false
  });
  assert.equal(result.status, 413);
  assert.equal(result.headers.connection, 'close');
  await result.closed;
  assert.equal(local.upstream(), 0);
});

test('rejects multibyte JSON above the byte limit even with fewer than 10M characters', async t => {
  const local = await localServer(t);
  const text = JSON.stringify({ url: 'https://mp.weixin.qq.com/s/fixture', padding: '中'.repeat(3500000) });
  assert.ok(text.length < LIMIT && Buffer.byteLength(text) > LIMIT);
  const result = await post(local.port, { headers: { 'Transfer-Encoding': 'chunked' }, chunks: [text] });
  assert.equal(result.status, 413);
  assert.equal(local.upstream(), 0);
});

test('accepts valid JSON exactly at the byte limit', async t => {
  const local = await localServer(t);
  const prefix = '{"url":"https://mp.weixin.qq.com/s/fixture","padding":"';
  const text = prefix + 'x'.repeat(LIMIT - Buffer.byteLength(prefix) - 2) + '"}';
  assert.equal(Buffer.byteLength(text), LIMIT);
  const result = await post(local.port, { headers: { 'Content-Length': LIMIT }, chunks: [text] });
  assert.equal(result.status, 200);
  assert.equal(JSON.parse(result.body).content, '合成正文');
  assert.equal(local.upstream(), 1);
});

test('malformed JSON returns a client error without an upstream call', async t => {
  const local = await localServer(t);
  const result = await post(local.port, { chunks: ['{'] });
  assert.equal(result.status, 400);
  assert.match(JSON.parse(result.body).error, /JSON/);
  assert.equal(local.upstream(), 0);
});

test('decodes a UTF-8 character split across incoming chunks', async () => {
  const req = stream();
  const result = readBody(req);
  const value = Buffer.from('{"title":"中😀文"}');
  for (const byte of value) req.write(Buffer.from([byte]));
  req.end();
  assert.deepEqual(await result, { title: '中😀文' });
  assert.equal(req.listenerCount('data'), 0);
});

test('invalid UTF-8 and non-object JSON are rejected with status 400', async () => {
  for (const value of [Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]), 'null', '[]', '1']) {
    const req = stream();
    const result = readBody(req);
    req.end(value);
    await assert.rejects(result, error => error.status === 400);
  }
});

test('the receipt deadline stops collecting a stalled body and returns 408', async () => {
  const req = stream();
  const result = readBody(req, { timeoutMs: 30 });
  req.write('{');
  await assert.rejects(result, error => error.status === 408 && error.closeConnection === true);
  assert.equal(req.isPaused(), true);
  assert.equal(req.listenerCount('data'), 0);
  req.destroy();
});

test('aborted or failed uploads release buffered data and settle once', async () => {
  for (const event of ['aborted', 'error']) {
    const req = stream();
    const result = readBody(req);
    req.write('{');
    req.emit(event, new Error('synthetic stream failure'));
    await assert.rejects(result, error => error.status === 400 && error.closeConnection === true);
    assert.equal(req.listenerCount('data'), 0);
    // Node can report an error after the abort signal; it must stay handled.
    if (event === 'aborted') req.emit('error', new Error('late synthetic abort error'));
    req.destroy();
  }
});
