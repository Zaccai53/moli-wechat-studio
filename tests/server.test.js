const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const { fetchAllowedImport, startServer } = require('../server.js');

test('local server binds to loopback by default', async t => {
  t.mock.method(console, 'log', () => {});
  const running = startServer(0);
  t.after(() => new Promise((resolve, reject) => {
    running.close(error => error ? reject(error) : resolve());
  }));
  await once(running, 'listening');
  assert.equal(running.address().address, '127.0.0.1');
});

test('server-side import does not follow a redirect outside WeChat', async t => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    return {
      status: 302,
      url: 'https://mp.weixin.qq.com/s/example',
      headers: new Headers({ location: 'http://127.0.0.1/private' })
    };
  };

  await assert.rejects(
    fetchAllowedImport('https://mp.weixin.qq.com/s/example'),
    /未授权域名/
  );
  assert.equal(calls, 1);
});

test('server-side import bounds every upstream request', async t => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let requestOptions;
  global.fetch = async (_url, options) => {
    requestOptions = options;
    return {
      status: 200,
      ok: true,
      url: 'https://mp.weixin.qq.com/s/example',
      headers: new Headers(),
      arrayBuffer: async () => Buffer.from('<div id="js_content">article</div>')
    };
  };

  await fetchAllowedImport('https://mp.weixin.qq.com/s/example');
  assert.ok(requestOptions.signal instanceof AbortSignal);
  assert.equal(requestOptions.redirect, 'manual');
});

test('local HTTP import returns a complete cleaned article and serves the shared browser module', async t => {
  t.mock.method(console, 'log', () => {});
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    status: 200, ok: true, url: 'https://mp.weixin.qq.com/s/synthetic',
    arrayBuffer: async () => Buffer.from('<meta property="og:title" content="合成文章"><div id="js_content">'
      + '<div><p>第一段</p></div><p style="position:fixed;color:#123456">第二段</p>'
      + '<svg><script>alert(1)</script></svg></div>')
  });
  t.after(() => { global.fetch = originalFetch; });
  const running = startServer(0);
  t.after(() => new Promise((resolve, reject) => running.close(error => error ? reject(error) : resolve())));
  await once(running, 'listening');
  function request(pathname, payload) {
    return new Promise((resolve, reject) => {
      const body = payload ? JSON.stringify(payload) : '';
      const req = http.request({
        hostname: '127.0.0.1', port: running.address().port, path: pathname,
        method: payload ? 'POST' : 'GET',
        headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}
      }, response => {
        let output = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { output += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, body: output }));
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  const imported = await request('/api/wechat/import', { url: 'https://mp.weixin.qq.com/s/synthetic' });
  assert.equal(imported.status, 200);
  const result = JSON.parse(imported.body);
  assert.equal(result.title, '合成文章');
  assert.equal(result.content, '<div><p>第一段</p></div><p style="color:#123456">第二段</p>');
  const shared = await request('/shared/article-html.js');
  assert.equal(shared.status, 200);
  assert.match(shared.body, /initMoliArticleHtml/);
  const inline = await request('/shared/inline-markdown.js');
  assert.equal(inline.status, 200);
  assert.match(inline.body, /initMoliInline/);
  const parser = await request('/shared/markdown-it.js');
  assert.equal(parser.status, 200);
  assert.match(parser.body, /markdownit/);
  const sourceMap = await request('/shared/markdown-it.umd.min.js.map');
  assert.equal(sourceMap.status, 200);
  assert.equal(JSON.parse(sourceMap.body).version, 3);
  assert.equal((await request('/shared/provenance.json')).status, 404);
});
