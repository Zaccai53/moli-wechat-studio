const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');
const { mockServer } = require('./helpers/mock-server.cjs');

async function local(t, host = '127.0.0.1') {
  const fixture = mockServer({ host });
  fixture.startServer(0, host);
  await once(fixture.server, 'listening');
  t.after(() => new Promise(resolve => {
    fixture.server.closeAllConnections();
    fixture.server.close(resolve);
  }));
  return { ...fixture, port: fixture.server.address().port };
}

function post(fixture, { origin, host, connect = '127.0.0.1', type = 'application/json', headers = {}, body = '{"mediaId":"synthetic"}', pathname = '/api/wechat/publish' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: connect, port: fixture.port, path: pathname, method: 'POST', agent: false,
      headers: { 'Content-Length': Buffer.byteLength(body),
        ...(type === null ? {} : { 'Content-Type': type }),
        ...(origin === undefined ? {} : { Origin: origin }),
        ...(host === undefined ? {} : { Host: host }), ...headers },
    }, response => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: text }));
      response.on('error', reject);
    });
    req.setTimeout(2000, () => req.destroy(new Error('Synthetic request timed out')));
    req.on('error', reject);
    req.end(body);
  });
}

test('a foreign-origin text/plain form cannot trigger publishing', async t => {
  const fixture = await local(t);
  const result = await post(fixture, { origin: 'http://other-local-app.example', type: 'text/plain',
    body: '{"mediaId":"synthetic","padding":"="}\r\n' });
  assert.equal(result.status, 403);
  assert.equal(fixture.calls.length, 0);
});

test('a foreign-origin JSON request is rejected before any upstream call', async t => {
  const fixture = await local(t);
  assert.equal((await post(fixture, { origin: 'https://foreign.example' })).status, 403);
  assert.equal(fixture.calls.length, 0);
});

test('an opaque origin cannot trigger a state-changing API', async t => {
  const fixture = await local(t);
  assert.equal((await post(fixture, { origin: 'null' })).status, 403);
  assert.equal(fixture.calls.length, 0);
});

test('an untrusted Host cannot make its matching foreign origin appear local', async t => {
  const fixture = await local(t);
  const authority = `foreign.example:${fixture.port}`;
  assert.equal((await post(fixture, { host: authority, origin: `http://${authority}` })).status, 403);
  assert.equal(fixture.calls.length, 0);
});

test('cross-site fetch metadata is rejected even when Origin is absent', async t => {
  const fixture = await local(t);
  assert.equal((await post(fixture, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal(fixture.calls.length, 0);
});

for (const type of [null, 'text/plain', 'application/x-www-form-urlencoded']) {
  test(`the JSON API refuses ${type || 'missing content type'}`, async t => {
    const fixture = await local(t);
    assert.equal((await post(fixture, { type })).status, 415);
    assert.equal(fixture.calls.length, 0);
  });
}

for (const name of ['127.0.0.1', 'localhost']) {
  test(`same-origin JSON remains usable through ${name}`, async t => {
    const fixture = await local(t);
    const authority = `${name}:${fixture.port}`;
    const result = await post(fixture, { host: authority, origin: `http://${authority}`, type: 'Application/JSON; charset=utf-8',
      headers: { 'Sec-Fetch-Site': 'same-origin' } });
    assert.equal(result.status, 200);
    assert.deepEqual(fixture.calls.map(call => call.path), ['/cgi-bin/token', '/cgi-bin/freepublish/submit']);
  });
}

test('a local JSON client without browser origin headers remains usable', async t => {
  const fixture = await local(t);
  assert.equal((await post(fixture)).status, 200);
  assert.equal(fixture.calls.length, 2);
});

test('a foreign Referer is rejected when Origin is absent', async t => {
  const fixture = await local(t);
  assert.equal((await post(fixture, { headers: { Referer: 'https://foreign.example/editor' } })).status, 403);
  assert.equal(fixture.calls.length, 0);
});

test('a same-origin Referer remains usable when Origin is absent', async t => {
  const fixture = await local(t);
  assert.equal((await post(fixture, { headers: { Referer: `http://127.0.0.1:${fixture.port}/` } })).status, 200);
  assert.equal(fixture.calls.length, 2);
});

test('a foreign request is rejected without waiting for its declared body', async t => {
  const fixture = await local(t);
  const result = await post(fixture, { origin: 'https://foreign.example', headers: { 'Content-Length': 10000 }, body: '' });
  assert.equal(result.status, 403);
  assert.equal(result.headers.connection, 'close');
  assert.equal(fixture.calls.length, 0);
});

test('explicit wildcard binding still accepts same-origin requests to the local interface', async t => {
  const fixture = await local(t, '0.0.0.0');
  assert.equal((await post(fixture, { origin: `http://127.0.0.1:${fixture.port}` })).status, 200);
});

test('explicit wildcard binding accepts the actual local LAN interface', async t => {
  const address = Object.values(os.networkInterfaces()).flat().find(item => item.family === 'IPv4' && !item.internal)?.address;
  if (!address) return t.skip('No local IPv4 LAN interface is available');
  const fixture = await local(t, '0.0.0.0');
  assert.equal((await post(fixture, { connect: address, origin: `http://${address}:${fixture.port}` })).status, 200);
});

test('a malformed Host returns a client error and leaves the server healthy', () => {
  // The old handler rejects outside its try/catch and terminates Node. Keep
  // that reproduction in a disposable child rather than the test runner.
  const helper = path.resolve(__dirname, 'helpers/mock-server.cjs');
  const child = spawnSync(process.execPath, ['-e', `
    const http=require('node:http');
    const f=require(${JSON.stringify(helper)}).mockServer();
    const get=(port,headers)=>new Promise((resolve,reject)=>{
      const req=http.get({hostname:'127.0.0.1',port,path:'/api/health',headers,agent:false},res=>{
        res.resume();res.on('end',()=>resolve(res.statusCode));
      });req.on('error',reject);
    });
    f.server.listen(0,'127.0.0.1',async()=>{
      try{
        const port=f.server.address().port;
        const malformed=await get(port,{Host:'['});
        const healthy=await get(port,{});
        console.log(JSON.stringify({malformed,healthy}));
      }catch(error){console.error(error);process.exitCode=1;}
      finally{f.server.closeAllConnections();f.server.close();}
    });
    setTimeout(()=>process.exit(92),3000).unref();
  `], { encoding: 'utf8', env: {}, timeout: 5000 });
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  assert.deepEqual(JSON.parse(child.stdout), { malformed: 400, healthy: 200 });
});
