const test=require('node:test'),assert=require('node:assert/strict');
const {fetchAllowedImport}=require('../server.js');
const LIMIT=10*1024*1024,URL='https://mp.weixin.qq.com/s/size-fixture';
function response(body,headers){const r=new Response(body,{headers});Object.defineProperty(r,'url',{value:URL});return r;}
function replace(t,implementation){const old=global.fetch;global.fetch=implementation;t.after(()=>{global.fetch=old});}
const oversized=error=>error.status===502&&/10 MiB/.test(error.message);

test('import size accepts exactly ten MiB of actual body bytes',async t=>{
 replace(t,async()=>response('a'.repeat(LIMIT)));
 assert.equal((await fetchAllowedImport(URL)).html.length,LIMIT);
});
test('import size rejects one byte beyond ten MiB without trusting a missing length',async t=>{
 replace(t,async()=>response('a'.repeat(LIMIT+1)));
 await assert.rejects(fetchAllowedImport(URL),oversized);
});
test('import size cancels unread chunks and releases the reader when the budget is exceeded',async t=>{
 let pulls=0,cancelled=0;
 const body=new ReadableStream({pull(controller){pulls++;if(pulls<=12)controller.enqueue(new Uint8Array(1024*1024));else controller.close();},cancel(){cancelled++;}});
 replace(t,async()=>response(body));
 await assert.rejects(fetchAllowedImport(URL),oversized);
 assert.equal(cancelled,1);assert.equal(body.locked,false);assert(pulls<13);
});
test('import size counts bytes even when an advertised length is smaller',async t=>{
 replace(t,async()=>response('a'.repeat(LIMIT+1),{'content-length':'1'}));
 await assert.rejects(fetchAllowedImport(URL),oversized);
});
test('import size preserves a split UTF-8 character at the exact byte boundary',async t=>{
 const bytes=Buffer.concat([Buffer.alloc(LIMIT-4,0x61),Buffer.from('😀')]);
 const body=new ReadableStream({start(controller){controller.enqueue(bytes.subarray(0,LIMIT-2));controller.enqueue(bytes.subarray(LIMIT-2));controller.close();}});
 replace(t,async()=>response(body));const result=await fetchAllowedImport(URL);
 assert(result.html.endsWith('😀'));assert.equal(Buffer.byteLength(result.html),LIMIT);
});
test('import size preserves the size error if reader cancellation fails',async t=>{
 let cancelled=0,released=false,signal;
 replace(t,async(_url,options)=>{signal=options.signal;return{status:200,ok:true,url:URL,body:{getReader(){return{async read(){return{done:false,value:new Uint8Array(LIMIT+1)}},async cancel(){cancelled++;throw Error('synthetic cancel failure')},releaseLock(){released=true}}}},async arrayBuffer(){return new Uint8Array(LIMIT+1).buffer}};});
 await assert.rejects(fetchAllowedImport(URL),oversized);assert.equal(cancelled,1);assert(released);assert(signal.aborted);
});
test('import size keeps a bodyless response compatible',async t=>{
 replace(t,async()=>response(null));assert.equal((await fetchAllowedImport(URL)).html,'');
});
test('import size keeps the existing deadline active during body reading',async t=>{
 const original=setTimeout;global.setTimeout=(fn,delay,...args)=>original(fn,delay===15000?20:delay,...args);t.after(()=>{global.setTimeout=original});
 let body;
 replace(t,async(_url,options)=>{body=new ReadableStream({start(controller){options.signal.addEventListener('abort',()=>controller.error(Object.assign(Error('synthetic abort'),{name:'AbortError'})),{once:true});}});return response(body);});
 await assert.rejects(fetchAllowedImport(URL),error=>error.status===504);assert.equal(body.locked,false);
});
