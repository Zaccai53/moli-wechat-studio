const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { fetchAllowedImport, startServer } = require('../server.js');

test('local server binds to loopback by default', async t => {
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
      text: async () => '<div id="js_content">article</div>'
    };
  };

  await fetchAllowedImport('https://mp.weixin.qq.com/s/example');
  assert.ok(requestOptions.signal instanceof AbortSignal);
  assert.equal(requestOptions.redirect, 'manual');
});
