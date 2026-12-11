const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchAllowedImport } = require('../server.js');

const ARTICLE = 'https://mp.weixin.qq.com/s/fixture';
function replaceFetch(t, implementation) {
  const previous = global.fetch;
  global.fetch = implementation;
  t.after(() => { global.fetch = previous; });
}
function redirect(location, onCancel) {
  return { status: 302, headers: new Headers(location ? { location } : {}), body: { cancel: onCancel } };
}
function success(extra = {}) {
  return { status: 200, ok: true, url: ARTICLE, body: new Response('fixture HTML').body, ...extra };
}

test('a redirect body is cancelled before requesting the next hop', async t => {
  const actions = [];
  let signal;
  replaceFetch(t, async (_url, options) => {
    signal = options.signal;
    if (!actions.length) {
      actions.push('first');
      return redirect('/s/next', async () => { actions.push('cancel'); });
    }
    assert.equal(actions.at(-1), 'cancel');
    actions.push('second');
    return success();
  });
  const result = await fetchAllowedImport(ARTICLE);
  assert.equal(result.html, 'fixture HTML');
  assert.deepEqual(actions, ['first', 'cancel', 'second']);
  assert.equal(signal.aborted, true);
});

test('a rejected off-host redirect releases its body and aborts the request signal', async t => {
  let cancelled = 0;
  let signal;
  replaceFetch(t, async (_url, options) => {
    signal = options.signal;
    return redirect('https://example.invalid/private', async () => { cancelled++; });
  });
  await assert.rejects(fetchAllowedImport(ARTICLE), error => error.status === 502 && /未授权域名/.test(error.message));
  assert.equal(cancelled, 1);
  assert.equal(signal.aborted, true);
});

test('a redirect without a location releases its body before reporting failure', async t => {
  let cancelled = 0;
  replaceFetch(t, async () => redirect('', async () => { cancelled++; }));
  await assert.rejects(fetchAllowedImport(ARTICLE), /无法安全验证/);
  assert.equal(cancelled, 1);
});

test('redirect-limit failure releases all six returned bodies', async t => {
  let requests = 0;
  let cancelled = 0;
  replaceFetch(t, async () => { requests++; return redirect('/s/again', async () => { cancelled++; }); });
  await assert.rejects(fetchAllowedImport(ARTICLE), /跳转次数过多/);
  assert.equal(requests, 6);
  assert.equal(cancelled, 6);
});

test('invalid final URL aborts an unread body without consuming the body', async t => {
  let signal;
  let bodyCalls = 0;
  replaceFetch(t, async (_url, options) => {
    signal = options.signal;
    return success({ url: 'https://example.invalid/private', body: { getReader() { bodyCalls++; throw new Error('unexpected body read'); } } });
  });
  await assert.rejects(fetchAllowedImport(ARTICLE), /未授权域名/);
  assert.equal(bodyCalls, 0);
  assert.equal(signal.aborted, true);
});

test('body-consumption failures retain their cause and abort remaining work', async t => {
  const failure = new Error('synthetic body failure');
  let signal;
  replaceFetch(t, async (_url, options) => {
    signal = options.signal;
    return success({ body: new ReadableStream({ start(controller) { controller.error(failure); } }) });
  });
  await assert.rejects(fetchAllowedImport(ARTICLE), error => error === failure);
  assert.equal(signal.aborted, true);
});

test('a bodyless redirect remains compatible', async t => {
  let requests = 0;
  replaceFetch(t, async () => requests++ ? success() : { status: 302, headers: new Headers({ location: '/s/next' }), body: null });
  assert.equal((await fetchAllowedImport(ARTICLE)).html, 'fixture HTML');
  assert.equal(requests, 2);
});

test('cancellation failure still aborts the shared request signal', async t => {
  const failure = new Error('synthetic cancel failure');
  let signal;
  replaceFetch(t, async (_url, options) => {
    signal = options.signal;
    return redirect('/s/next', async () => { throw failure; });
  });
  await assert.rejects(fetchAllowedImport(ARTICLE), error => error === failure);
  assert.equal(signal.aborted, true);
});

test('a direct successful response preserves result metadata and content', async t => {
  const response = success();
  replaceFetch(t, async () => response);
  const result = await fetchAllowedImport(ARTICLE);
  assert.equal(result.response, response);
  assert.equal(result.finalUrl.href, ARTICLE);
  assert.equal(result.html, 'fixture HTML');
});
