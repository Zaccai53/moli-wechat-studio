const test=require('node:test');
const assert=require('node:assert/strict');
const api=require('../extension/model-api.js');
const base={protocol:'chat',endpoint:'https://proxy.example/v1',model:'any/vendor:model-v9',auth:'bearer',apiKey:'synthetic-key',auto:true};
const config=overrides=>api.validate({...base,...overrides});
function service(overrides={}){
 let stored={...config(overrides.config),revision:'fixture-revision'},calls=[];
 const instance=api.createService({
  vault:{async get(){return stored&&structuredClone(stored);},async set(value){stored=structuredClone(value);},async clear(){stored=null;}},
  hasPermission:async()=>true,
  fetch:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify({choices:[{message:{content:'从具体的问题出发，看见协作中的新可能。这篇文章以清楚的案例呈现实践过程，值得关心这一议题的读者一读。'},finish_reason:'stop'}]}));},
  ...overrides
 });
 return {...instance,calls,stored:()=>stored};
}
const article={title:'合成文章',text:'社群通过共同设计和复盘改进活动，介绍协作过程和具体案例。'};
for(const [protocol,endpoint,field,result] of [
 ['chat','https://proxy.example/v1/chat/completions','messages',{choices:[{message:{content:'合成荐语'},finish_reason:'stop'}]}],
 ['responses','https://proxy.example/v1/responses','input',{status:'completed',output:[{type:'reasoning',content:[{type:'output_text',text:'不应出现'}]},{type:'message',content:[{type:'output_text',text:'合成荐语'}]}]}],
 ['messages','https://proxy.example/v1/messages','messages',{content:[{type:'thinking',thinking:'不应出现'},{type:'text',text:'合成荐语'}]}],
 ['gemini','https://proxy.example/v1/models/any%2Fvendor%3Amodel-v9:generateContent','contents',{candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'不应出现'},{text:'合成荐语'}]}}]}]
])test(`arbitrary providers use ${protocol} protocol with original model and text`,()=>{
 const c=config({protocol});const request=api.buildRequest(c,article);const body=JSON.parse(request.options.body);
 assert.equal(request.url,endpoint);assert.ok(body[field]);assert.equal(request.options.headers.get('Authorization'),'Bearer synthetic-key');
 assert.equal(request.options.credentials,'omit');assert.equal(request.options.redirect,'error');
 assert.ok(JSON.stringify(body).includes(article.text));assert.equal(api.extract(c,result),'合成荐语');
});
test('full deployment URL preserves Azure-style API version and avoids guessed suffix',()=>{
 const c=config({endpoint:'https://custom.example/openai/deployments/writer/chat/completions?api-version=2026-01-01'});
 assert.equal(api.buildRequest(c,article).url,c.endpoint);
});
test('custom request templates preserve quotes and accept JSON Pointer array/escaped keys',()=>{
 const c=config({protocol:'custom',endpoint:'https://custom.example/write',auth:'none',headers:'{"X-Access":"{{apiKey}}"}',template:'{"engine":"{{model}}","request":{"text":"{{prompt}}"}}',responsePath:'/results/0/a~1b~0c'});
 const request=api.buildRequest(c,{title:'"标题"',text:'换行\n"原文"\\结尾'});
 assert.equal(JSON.parse(request.options.body).engine,c.model);assert.ok(JSON.parse(request.options.body).request.text.includes('原文'));
 assert.equal(request.options.headers.get('X-Access'),'synthetic-key');
 assert.equal(api.extract(c,{results:[{'a/b~c':'合成荐语'}]}),'合成荐语');
});
test('custom header overrides are case insensitive and parameters can remove incompatible defaults',()=>{
 const request=api.buildRequest(config({headers:'{"authorization":"Token {{apiKey}}"}',extra:'{"max_tokens":null,"max_completion_tokens":1024}'}),article);
 assert.equal(request.options.headers.get('Authorization'),'Token synthetic-key');const body=JSON.parse(request.options.body);
 assert.equal(body.max_tokens,undefined);assert.equal(body.max_completion_tokens,1024);
});
for(const endpoint of ['http://127.0.0.1:11434/v1','http://localhost:1234/v1','http://[::1]:8888/v1','https://custom.example/v9'])test(`local or custom secure API accepted: ${endpoint}`,()=>assert.ok(api.endpoint(config({endpoint,auth:'none'}))));
for(const endpoint of ['http://remote.example/v1','https://user:pass@host.example/v1','https://host.example/v1?api_key=secret','javascript:alert(1)'])test(`unsafe endpoint rejected without a request: ${endpoint}`,()=>assert.throws(()=>config({endpoint})));
test('public config never echoes the API key and blank save only retains it for same origin/auth',async()=>{
 const s=service();assert.equal((await s.get()).apiKey,undefined);assert.equal((await s.get()).hasKey,true);
 const result=await s.save({...await s.get(),apiKey:'',model:'new-model'},{expectedRevision:(await s.get()).revision});assert.equal(result.apiKey,undefined);assert.equal(s.stored().apiKey,'synthetic-key');
 await assert.rejects(s.save({...await s.get(),endpoint:'https://other.example/v1',apiKey:''},{expectedRevision:(await s.get()).revision}),/重新填写/);
 assert.equal(s.stored().endpoint,base.endpoint);assert.equal(s.calls.length,0);
});
test('custom header keys also require re-entry on origin changes',async()=>{
 const s=service({config:{auth:'none',headers:'{"X-Secret":"{{apiKey}}"}'}});
 await assert.rejects(s.save({...await s.get(),endpoint:'https://other.example/v1',apiKey:''},{expectedRevision:(await s.get()).revision}),/重新填写/);
});
test('failed config save does not poison later queue and clear removes credentials',async()=>{
 const s=service();await assert.rejects(s.save({...base,protocol:'unknown'},{expectedRevision:'fixture-revision'}));await s.save({...base,model:'next'},{expectedRevision:'fixture-revision'});assert.equal((await s.get()).model,'next');await s.clear({expectedRevision:(await s.get()).revision});assert.equal(await s.get(),null);await assert.rejects(s.generate(article,{expectedRevision:null}),/先配置/);
});
test('paid API is called only once with explicit permission and a timeout signal',async()=>{
 const s=service();const result=await s.generate(article,{expectedRevision:'fixture-revision'});assert.ok(result.text);assert.equal(s.calls.length,1);assert.ok(s.calls[0].options.signal instanceof AbortSignal);
 const denied=service({hasPermission:async()=>false});await assert.rejects(denied.generate(article,{expectedRevision:'fixture-revision'}),/尚未授权/);assert.equal(denied.calls.length,0);
});
for(const code of [401,403,429,500])test(`HTTP ${code} does not echo upstream secrets or retry`,async()=>{
 let count=0;const s=service({fetch:async()=>{count++;return new Response('synthetic-key secret',{status:code});}});
 await assert.rejects(s.generate(article,{expectedRevision:'fixture-revision'}),error=>error.message.includes(String(code))&&!error.message.includes('synthetic-key'));assert.equal(count,1);
});
test('network errors containing credentials are sanitized',async()=>{
 const s=service({fetch:async()=>{throw Error('synthetic-key secret endpoint');}});
 await assert.rejects(s.generate(article,{expectedRevision:'fixture-revision'}),error=>!error.message.includes('synthetic-key')&&/请求失败/.test(error.message));
});
test('timeout aborts request and returns a safe retry message',async()=>{
 const s=service({timeoutMs:5,fetch:async(_url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)))});
 await assert.rejects(s.generate(article,{expectedRevision:'fixture-revision'}),/超时/);
});
test('bounded response rejects oversized and invalid JSON',async()=>{
 await assert.rejects(service({fetch:async()=>new Response('x'.repeat(524289))}).generate(article,{expectedRevision:'fixture-revision'}),/响应过大/);
 await assert.rejects(service({fetch:async()=>new Response('<html>bad gateway</html>')}).generate(article,{expectedRevision:'fixture-revision'}),/不是 JSON/);
});
test('empty, oversized and incomplete recommendations are rejected intact',()=>{
 assert.throws(()=>api.extract(config(),{choices:[{message:{content:''}}]}),/没有荐语/);
 assert.throws(()=>api.extract(config(),{choices:[{message:{content:'荐'.repeat(121)}}]}),/超过 120/);
 assert.throws(()=>api.extract(config(),{choices:[{message:{content:'半段'},finish_reason:'length'}]}),/完整/);
 assert.throws(()=>api.extract(config({protocol:'responses'}),{status:'incomplete',output:[]}),/未完成/);
});
test('empty/oversized article is rejected before network and streaming is not silently parsed',async()=>{
 const s=service();await assert.rejects(s.generate({text:''},{expectedRevision:'fixture-revision'}),/未读到/);await assert.rejects(s.generate({text:'文'.repeat(60001)},{expectedRevision:'fixture-revision'}),/6 万/);assert.equal(s.calls.length,0);
 assert.throws(()=>api.buildRequest(config({extra:'{"stream":true}'}),article),/非流式/);
});
