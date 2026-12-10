const test=require('node:test');
const assert=require('node:assert/strict');
const api=require(process.env.MOLI_MODEL_API || '../extension/model-api.js');
const article={title:'合成文章',text:'只有用于验证的合成正文。'};
const config=name=>({...api.validate({protocol:'chat',endpoint:`https://synthetic.example/${name}/v1`,model:name,auth:'bearer',apiKey:`synthetic-${name}`,auto:true}),revision:'initial'});
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
function fixture(options={}){
 let stored=options.empty?null:config('A'),serial=0;const calls=[],writes=[];
 const controls={failWrite:false,holdFetch:null,holdPermission:null};
 if(options.legacy)delete stored.revision;
 const service=api.createService({
  revisionFactory:()=>`revision-${++serial}`,
  vault:{async get(){return structuredClone(stored);},async set(value){if(controls.failWrite)throw Error('vault write failure');stored=structuredClone(value);writes.push(structuredClone(value));},async clear(){stored=null;}},
  hasPermission:async()=>{if(controls.holdPermission)await controls.holdPermission.promise;return true;},
  fetch:async(url,request)=>{calls.push({url,model:JSON.parse(request.body).model});if(controls.holdFetch)await controls.holdFetch.promise;if(controls.networkError)throw controls.networkError;return new Response(JSON.stringify({choices:[{message:{content:'来自已选模型的合成荐语'}}]}));}
 });
 return {service,controls,calls,writes,stored:()=>structuredClone(stored)};
}
const changed=error=>error.code==='connection_changed';
async function replace(f,name='B'){const current=await f.service.get();return f.service.save(config(name),{expectedRevision:current?.revision??null});}
for(const action of ['generate','test','save','clear'])test(`stale connection cannot ${action} after another panel saves`,async()=>{
 const f=fixture(),old=await f.service.get(),latest=await replace(f);
 let operation;
 if(action==='generate')operation=f.service.generate(article,{expectedRevision:old.revision});
 if(action==='test')operation=f.service.generate(null,{test:true,expectedRevision:old.revision});
 if(action==='save')operation=f.service.save({...old,apiKey:''},{expectedRevision:old.revision});
 if(action==='clear')operation=f.service.clear({expectedRevision:old.revision});
 await assert.rejects(operation,changed);assert.equal(f.stored().model,'B');assert.equal(f.stored().apiKey,'synthetic-B');assert.equal(f.stored().revision,latest.revision);assert.equal(f.calls.length,0);
});
for(const action of ['generate','save','clear'])test(`unversioned old panel cannot ${action} a saved connection`,async()=>{
 const f=fixture();const operation=action==='generate'?f.service.generate(article):action==='save'?f.service.save(config('B')):f.service.clear();
 await assert.rejects(operation,changed);assert.equal(f.stored().model,'A');assert.equal(f.calls.length,0);
});
test('new connection requires an explicit empty snapshot, then returns an opaque revision',async()=>{
 const f=fixture({empty:true});await assert.rejects(f.service.save(config('A')),changed);
 const result=await f.service.save(config('A'),{expectedRevision:null});assert.equal(typeof result.revision,'string');assert.notEqual(result.revision,'initial');assert.equal(result.apiKey,undefined);
 assert.equal((await f.service.get()).revision,result.revision);
});
test('legacy connection receives one stable committed revision without exposing its secret',async()=>{
 const f=fixture({legacy:true});const values=await Promise.all([f.service.get(),f.service.get()]);
 assert.equal(f.writes.length,1);assert.equal(values[0].revision,values[1].revision);assert.equal(typeof values[0].revision,'string');assert.equal(values[0].apiKey,undefined);assert.equal(f.stored().apiKey,'synthetic-A');
});
test('failed legacy migration preserves credentials and can be retried',async()=>{
 const f=fixture({legacy:true});f.controls.failWrite=true;await assert.rejects(f.service.get());assert.equal(f.stored().revision,undefined);assert.equal(f.stored().apiKey,'synthetic-A');
 f.controls.failWrite=false;assert.equal(typeof(await f.service.get()).revision,'string');
});
test('failed connection update does not advance the saved revision or poison later requests',async()=>{
 const f=fixture(),old=await f.service.get();f.controls.failWrite=true;await assert.rejects(f.service.save(config('B'),{expectedRevision:old.revision}));
 assert.equal(f.stored().revision,old.revision);f.controls.failWrite=false;assert.ok((await f.service.generate(article,{expectedRevision:old.revision})).text);assert.equal(f.calls[0].model,'A');
});
for(const mutation of ['replace','clear'])test(`response from an old connection is discarded after ${mutation}`,async()=>{
 const f=fixture(),old=await f.service.get();f.controls.holdFetch=deferred();
 const pending=f.service.generate(article,{expectedRevision:old.revision});
 while(!f.calls.length)await new Promise(resolve=>setImmediate(resolve));
 if(mutation==='replace')await replace(f);else await f.service.clear({expectedRevision:old.revision});
 f.controls.holdFetch.resolve();await assert.rejects(pending,changed);assert.equal(f.calls.length,1);
});
test('connection change during permission lookup prevents sending the article',async()=>{
 const f=fixture(),old=await f.service.get();f.controls.holdPermission=deferred();
 const pending=f.service.generate(article,{expectedRevision:old.revision});await new Promise(resolve=>setImmediate(resolve));
 await replace(f);f.controls.holdPermission.resolve();await assert.rejects(pending,changed);assert.equal(f.calls.length,0);
});
test('delete and recreate does not revive an old revision even with the same model',async()=>{
 const f=fixture(),old=await f.service.get();await f.service.clear({expectedRevision:old.revision});const current=await f.service.save(config('A'),{expectedRevision:null});
 assert.notEqual(current.revision,old.revision);await assert.rejects(f.service.generate(article,{expectedRevision:old.revision}),changed);assert.equal(f.calls.length,0);
});
test('unchanged connection generates once using exactly the displayed snapshot',async()=>{
 const f=fixture(),current=await f.service.get();const result=await f.service.generate(article,{expectedRevision:current.revision});
 assert.equal(result.revision,current.revision);assert.equal(f.calls.length,1);assert.equal(f.calls[0].model,current.model);
});

test('coded network failure cannot hide a connection change from the waiting action',async()=>{
 const f=fixture(),old=await f.service.get();f.controls.holdFetch=deferred();f.controls.networkError=Object.assign(Error('synthetic network failure'),{code:'ECONNRESET'});
 const pending=f.service.generate(article,{expectedRevision:old.revision});while(!f.calls.length)await new Promise(resolve=>setImmediate(resolve));
 await replace(f);f.controls.holdFetch.resolve();await assert.rejects(pending,changed);assert.equal(f.calls.length,1);
});
