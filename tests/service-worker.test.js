const test = require('node:test');
const assert = require('node:assert/strict');

function loadWorker(fetchImplementation) {
  const workerPath = require.resolve('../extension/service-worker.js');
  delete require.cache[workerPath];
  let listener;
  global.chrome = {
    runtime: {
      onMessage: {
        addListener(value) { listener = value; }
      }
    }
  };
  global.fetch = fetchImplementation;
  require(workerPath);
  return listener;
}

function send(listener, url) {
  return new Promise(resolve => {
    const keepsChannelOpen = listener(
      { type: 'MOLI_FETCH_ARTICLE', url },
      {},
      resolve
    );
    assert.equal(keepsChannelOpen, true);
  });
}

test.afterEach(() => {
  delete global.chrome;
  delete global.fetch;
});

test('rejects a fetch that leaves the permitted WeChat host', async () => {
  const listener = loadWorker(async () => ({
    ok: true,
    status: 200,
    url: 'https://attacker.example/redirected',
    text: async () => '<div id="js_content">untrusted</div>'
  }));

  const result = await send(listener, 'https://mp.weixin.qq.com/s/example');
  assert.equal(result.ok, false);
  assert.match(result.error, /跳转|域名|安全/);
});

test('does not follow a redirect outside WeChat', async () => {
  let calls = 0;
  let requestOptions;
  const listener = loadWorker(async (_url, options) => {
    calls += 1;
    requestOptions = options;
    return {
      ok: false,
      status: 302,
      url: 'https://mp.weixin.qq.com/s/example',
      headers: new Headers({ location: 'http://127.0.0.1/private' })
    };
  });

  const result = await send(listener, 'https://mp.weixin.qq.com/s/example');
  assert.equal(result.ok, false);
  assert.match(result.error, /未授权域名/);
  assert.equal(calls, 1);
  assert.equal(requestOptions.redirect, 'manual');
});

test('bounds article fetches with an abort signal', async () => {
  let requestOptions;
  const listener = loadWorker(async (_url, options) => {
    requestOptions = options;
    return {
      ok: true,
      status: 200,
      url: 'https://mp.weixin.qq.com/s/example',
      text: async () => '<div id="js_content">article</div>'
    };
  });

  const result = await send(listener, 'https://mp.weixin.qq.com/s/example');
  assert.equal(result.ok, true);
  assert.ok(requestOptions.signal instanceof AbortSignal);
});
