const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { mockServer } = require('./helpers/mock-server.cjs');

const source = fs.readFileSync(process.env.MOLI_TEST_SERVER_SOURCE || path.join(__dirname, '../server.js'), 'utf8')
  + '\nmodule.exports.testCall = callWechat; module.exports.testToken = getAccessToken;'
  + '\nmodule.exports.testExpire = () => { tokenCache.expiresAt = 0; };';
const response = (result, ok = true) => ({ ok, status: ok ? 200 : 503, async json() { return result; }, async arrayBuffer() { return Buffer.from(JSON.stringify(result)); } });
const credential = value => response({ access_token: value, expires_in: 7200 });
const tokens = f => f.calls.filter(c => c.path.endsWith('/token')).length;
const writes = f => f.calls.filter(c => !c.path.endsWith('/token')).length;

for (const code of [40001, 40014, 42001]) {
  for (const api of ['draft/add', 'freepublish/submit']) {
    test(`${api} rejects token ${code}: no replay, next explicit call gets fresh credentials`, async () => {
      let acquired = 0;
      const used = [];
      const f = mockServer({ source, respond(url) {
        if (url.pathname.endsWith('/token')) return credential(`synthetic-${++acquired}`);
        const token = url.searchParams.get('access_token'); used.push(token);
        return response(token === 'synthetic-1' ? { errcode: code, errmsg: 'synthetic rejection' } : { media_id: 'new-draft', publish_id: 'new-publish' });
      } });
      await assert.rejects(f.testCall(api, {}), error => error.writeOutcome === 'unknown');
      assert.equal(tokens(f), 1); assert.equal(writes(f), 1);
      const result = await f.testCall(api, {});
      assert.equal(result.media_id, 'new-draft');
      assert.equal(tokens(f), 2); assert.equal(writes(f), 2);
      assert.deepEqual(used, ['synthetic-1', 'synthetic-2']);
    });
  }
}

for (const outcome of ['quota', 'permission', 'http', 'network', 'text-code']) {
  test(`${outcome} failure preserves cached credentials and does not replay`, async () => {
    const f = mockServer({ source, respond(url) {
      if (url.pathname.endsWith('/token')) return credential('synthetic-good');
      if (outcome === 'network') throw new Error('synthetic disconnect');
      return response({ errcode: { quota: 45009, permission: 48001, http: 0, 'text-code': '42001' }[outcome], errmsg: 'synthetic failure' }, outcome !== 'http');
    } });
    for (let i = 0; i < 2; i++) await assert.rejects(f.testCall('draft/add', {}), error => error.writeOutcome === 'unknown');
    assert.equal(tokens(f), 1); assert.equal(writes(f), 2);
  });
}

test('a late rejection of an older token does not evict a newer cached token', async () => {
  let acquired = 0, release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const entered = new Promise(resolve => { started = resolve; });
  const f = mockServer({ source, async respond(url) {
    if (url.pathname.endsWith('/token')) return credential(`synthetic-${++acquired}`);
    if (url.searchParams.get('access_token') === 'synthetic-1') {
      started(); await gate; return response({ errcode: 42001, errmsg: 'late old response' });
    }
    return response({ publish_id: 'new-publish' });
  } });
  const pending = f.testCall('freepublish/submit', {});
  const rejected = assert.rejects(pending, error => error.writeOutcome === 'unknown');
  await entered; f.testExpire(); assert.equal(await f.testToken(), 'synthetic-2');
  release(); await rejected;
  assert.equal(await f.testToken(), 'synthetic-2');
  await f.testCall('freepublish/submit', {});
  assert.equal(tokens(f), 2); assert.equal(writes(f), 2);
});

test('next concurrent credential consumers still share one refresh after rejection', async () => {
  let acquired = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = mockServer({ source, async respond(url) {
    if (url.pathname.endsWith('/token')) {
      acquired++; if (acquired === 2) await gate;
      return credential(`synthetic-${acquired}`);
    }
    return response({ errcode: 40014, errmsg: 'synthetic rejection' });
  } });
  await assert.rejects(f.testCall('draft/add', {}));
  const next = [f.testToken(), f.testToken(), f.testToken()];
  release(); assert.deepEqual(await Promise.all(next), Array(3).fill('synthetic-2'));
  assert.equal(tokens(f), 2); assert.equal(writes(f), 1);
});

test('real local HTTP failure retains the uncertain draft outcome and refreshes only on a later request', async t => {
  let acquired = 0;
  const f = mockServer({ source, respond(url) {
    if (url.pathname.endsWith('/token')) return credential(`synthetic-${++acquired}`);
    return response(url.searchParams.get('access_token') === 'synthetic-1'
      ? { errcode: 42001, errmsg: 'synthetic expired credential' } : { media_id: 'synthetic-new-draft' });
  } });
  f.startServer(0); await once(f.server, 'listening');
  t.after(() => new Promise(resolve => { f.server.closeAllConnections(); f.server.close(resolve); }));
  const send = () => fetch(`http://127.0.0.1:${f.server.address().port}/api/wechat/draft`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'synthetic', content: '<p>synthetic</p>', thumbMediaId: 'synthetic-cover' })
  });
  const first = await send(), failure = await first.json();
  assert.equal(first.status, 500); assert.equal(failure.draftOutcome, 'unknown');
  assert.equal(tokens(f), 1); assert.equal(writes(f), 1);
  const second = await send(); assert.equal(second.status, 200);
  assert.equal((await second.json()).media_id, 'synthetic-new-draft');
  assert.equal(tokens(f), 2); assert.equal(writes(f), 2);
});
