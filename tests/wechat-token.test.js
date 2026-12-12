const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { mockServer } = require('./helpers/mock-server.cjs');
const source = fs.readFileSync(process.env.MOLI_TEST_SERVER_SOURCE || path.join(__dirname, '../server.js'), 'utf8')
  + '\nmodule.exports.testToken = getAccessToken; module.exports.testExpire = () => { tokenCache.expiresAt = 0; };';
const response = (result, ok = true) => ({ok, status:ok ? 200 : 503, async json() { return result; }, async arrayBuffer() { return Buffer.from(JSON.stringify(result)); }});
const valid = {access_token:'synthetic-token',expires_in:7200};
const tokenCalls = f => f.calls.filter(c => c.path.endsWith('/token')).length;
function fixture(respond) { return mockServer({source,respond}); }

test('concurrent token consumers share one in-flight upstream read and cache the result', async () => {
  let release;
  const gate = new Promise(resolve => {release=resolve;});
  const f=fixture(async()=>{await gate;return response(valid);});
  const pending=Array.from({length:6},()=>f.testToken());
  const initialCalls=tokenCalls(f); release();
  assert.deepEqual(await Promise.all(pending),Array(6).fill('synthetic-token'));
  assert.equal(initialCalls,1);
  assert.equal(await f.testToken(),'synthetic-token');assert.equal(tokenCalls(f),1);
  f.testExpire();
  assert.deepEqual(await Promise.all([f.testToken(),f.testToken()]),Array(2).fill('synthetic-token'));
  assert.equal(tokenCalls(f),2);
});

test('a shared token failure reaches every waiter and a later attempt can recover', async () => {
  let release, failed=true;
  const gate=new Promise(resolve=>{release=resolve;});
  const f=fixture(async()=>{await gate;if(failed)throw Error('synthetic network failure');return response(valid);});
  const pending=[f.testToken(),f.testToken(),f.testToken()];
  release(); const results=await Promise.allSettled(pending);
  assert(results.every(r=>r.status==='rejected'&&r.reason.message==='synthetic network failure'));
  assert.equal(tokenCalls(f),1);failed=false;
  assert.equal(await f.testToken(),'synthetic-token');assert.equal(tokenCalls(f),2);
});

for(const [label,body] of [
  ['missing token',{expires_in:7200}],['empty token',{...valid,access_token:''}],
  ['whitespace token',{...valid,access_token:'   '}],['numeric token',{...valid,access_token:12}],
  ['missing lifetime',{access_token:'synthetic-token'}],['zero lifetime',{...valid,expires_in:0}],
  ['negative lifetime',{...valid,expires_in:-1}],['text lifetime',{...valid,expires_in:'7200'}],
  ['fractional lifetime',{...valid,expires_in:1.5}],['excessive lifetime',{...valid,expires_in:Number.MAX_SAFE_INTEGER}],
  ['array body',[]],['null body',null],
])test(`invalid token response (${label}) is refused and never cached`,async()=>{
  let bad=true;
  const f=fixture(()=>response(bad?body:valid));
  await assert.rejects(f.testToken(),/凭据响应/);
  bad=false;assert.equal(await f.testToken(),'synthetic-token');assert.equal(tokenCalls(f),2);
});

test('an upstream HTTP or API error never becomes cached credentials',async()=>{
  for(const reply of [response(valid,false),response({errcode:40013,errmsg:'synthetic upstream rejection'})]){
    const f=fixture(()=>reply);
    await assert.rejects(f.testToken());await assert.rejects(f.testToken());
    assert.equal(tokenCalls(f),2);
  }
});

test('short valid token lifetimes retain a bounded cache window',async()=>{
  const f=fixture(()=>response({...valid,expires_in:60}));
  assert.equal(await f.testToken(),'synthetic-token');assert.equal(await f.testToken(),'synthetic-token');
  assert.equal(tokenCalls(f),1);
});

function post(port) {
  return new Promise((resolve,reject)=>{
    const body=JSON.stringify({title:'Synthetic article',content:'<p>synthetic body</p>',thumbMediaId:'synthetic-cover'});
    const req=http.request({hostname:'127.0.0.1',port,path:'/api/wechat/draft',method:'POST',agent:false,
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},res=>{
        let text='';res.setEncoding('utf8');res.on('data',s=>{text+=s});res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));res.on('error',reject);
      });
    req.setTimeout(2000,()=>req.destroy(Error('Synthetic HTTP timeout')));req.on('error',reject);req.end(body);
  });
}
test('HTTP draft creation stops before an invalid credential reaches a write and later retries normally',async t=>{
  let bad=true;
  const f=fixture(url=>url.pathname.endsWith('/token')?response(bad?{expires_in:7200}:valid):undefined);
  f.startServer(0);await once(f.server,'listening');
  t.after(()=>new Promise(resolve=>{f.server.closeAllConnections();f.server.close(resolve);}));
  const first=await post(f.server.address().port);assert.equal(first.status,502);assert.match(first.body.error,/凭据响应/);
  assert.deepEqual(f.calls.map(c=>c.path),['/cgi-bin/token']);
  bad=false;
  const results=await Promise.all([post(f.server.address().port),post(f.server.address().port),post(f.server.address().port)]);
  assert(results.every(r=>r.status===200&&r.body.media_id==='synthetic-draft'));
  assert.equal(tokenCalls(f),2);
  assert.equal(f.calls.filter(c=>c.path.endsWith('/draft/add')).length,3);
});
