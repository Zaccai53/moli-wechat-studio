const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http');
const {once}=require('node:events');
const source=fs.readFileSync(process.env.MOLI_PUBLISH_SOURCE||path.join(__dirname,'../public/app.js'),'utf8');
function frontend(reply){
 const nodes=new Map();const node=key=>{if(!nodes.has(key))nodes.set(key,{textContent:'',disabled:false,hidden:true,checked:false,value:'synthetic-cover',open:true,attributes:{},setAttribute(k,v){this.attributes[k]=String(v)},getAttribute(k){return this.attributes[k]},focus(){},close(){this.open=false}});return nodes.get(key)};
 let calls=0, saved=null, sequence=0;const urls=[],toasts=[];
 const localStore={
  async readWechatDraft(){return{ok:true,state:saved}},
  async claimWechatDraft(title){if(saved)return{ok:false,conflict:true,state:saved};saved={version:1,revision:'synthetic-'+(++sequence),title,phase:'unknown'};return{ok:true,state:saved}},
  async completeWechatDraft(revision,mediaId){if(saved?.revision!==revision)return{ok:false,conflict:true,state:saved};saved={...saved,phase:'created',mediaId};return{ok:true,state:saved}},
  async releaseWechatDraft(revision){if(saved?.revision!==revision)return{ok:false,conflict:true,state:saved};saved=null;return{ok:true,state:null}}
 };
 const exporter={capture:node=>({html:'<section data-exported="styled">'+node.innerHTML+'</section>'})};
 const context={MoliArticleExport:exporter,AbortController,DOMException,Error,JSON,console,localStore,$:node,toast(message){toasts.push(message)},state:{author:'synthetic-author',digest:'digest',mode:'write'},articleTitle:{textContent:'Synthetic article'},articleContent:{innerHTML:'<p>body</p>',innerText:'body'},MoliInlineMarkdown:{truncateText:s=>s},async fetch(url,options){urls.push(url);assert(['/api/wechat/draft','/api/wechat/publish'].includes(url));calls++;return reply(options,url)}};
 vm.createContext(context);vm.runInContext(source.slice(source.indexOf('let activePublishOperation = null;'),source.indexOf('function updateDraftActions()')),context);
 return{node,urls,toasts,exporter,store:localStore,record:()=>saved,calls:()=>calls,submit:()=>vm.runInContext('publishToWechat({preventDefault(){},submitter:$("#confirmPublishButton")})',context),cancel:()=>vm.runInContext('cancelPublishOperation()',context),pending:()=>vm.runInContext('pendingWechatDraft',context)};
}
async function started(f){for(let i=0;i<30&&f.calls()===0;i++)await Promise.resolve();assert.equal(f.calls(),1);}
for(const [name,reply]of[
 ['network failure',()=>{throw new TypeError('synthetic network failure')}],
 ['invalid JSON',()=>({ok:true,json:async()=>{throw new SyntaxError('synthetic bad reply')}})],
 ['missing draft ID',()=>({ok:true,json:async()=>({})})],
 ['server uncertain failure',()=>({ok:false,json:async()=>({error:'synthetic timeout',draftOutcome:'unknown'})})],
 ['legacy server failure',()=>({ok:false,json:async()=>({error:'synthetic failure'})})]
])test(`draft outcome: ${name} retains an unknown result and blocks another ordinary submit`,async()=>{
 const f=frontend(reply);await f.submit();assert(f.pending());assert.equal(f.pending().unknown,true);assert.equal(f.node('#confirmPublishButton').disabled,true);assert.match(f.node('#publishRecoveryDetail').textContent,/未确认|尚未确认/);await f.submit();assert.equal(f.calls(),1);
});
test('draft outcome: proven not-created backend failure remains retryable',async()=>{
 const f=frontend(()=>({ok:false,json:async()=>({error:'synthetic credential failure',draftOutcome:'not_created'})}));await f.submit();assert.equal(f.pending(),null);assert.equal(f.node('#confirmPublishButton').disabled,false);await f.submit();assert.equal(f.calls(),2);
});
test('draft outcome: cancelling an in-flight request retains uncertainty immediately',async()=>{
 let reject;const f=frontend(options=>new Promise((_resolve,r)=>{reject=r;options.signal.addEventListener('abort',()=>r(new DOMException('aborted','AbortError')))}));const pending=f.submit();await started(f);f.cancel();assert(f.pending()?.unknown);await pending;assert(f.pending()?.unknown);assert(f.node('#confirmPublishButton').disabled);
});
test('draft outcome: late receipt after cancellation upgrades unknown state to known ID',async()=>{
 let release;const f=frontend(()=>new Promise(resolve=>{release=resolve}));const pending=f.submit();await started(f);f.cancel();release({ok:true,json:async()=>({media_id:'synthetic-known'})});await pending;assert.equal(f.pending()?.mediaId,'synthetic-known');assert(!f.pending()?.unknown);
});
test('draft outcome: late proof of no write can clear only this operation hold',async()=>{
 let release;const f=frontend(()=>new Promise(resolve=>{release=resolve}));const pending=f.submit();await started(f);f.cancel();release({ok:false,json:async()=>({error:'synthetic preflight error',draftOutcome:'not_created'})});await pending;assert.equal(f.pending(),null);assert.equal(f.node('#confirmPublishButton').disabled,false);
});
test('draft outcome: a normal confirmed draft still closes without an uncertain hold',async()=>{
 const f=frontend(()=>({ok:true,json:async()=>({media_id:'synthetic-known'})}));await f.submit();assert.equal(f.node('#publishModal').open,false);assert.equal(f.pending(),null);
});
function post(port,payload,pathname='/api/wechat/draft'){return new Promise((resolve,reject)=>{const body=JSON.stringify(payload);const req=http.request({host:'127.0.0.1',port,path:pathname,method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},res=>{let text='';res.setEncoding('utf8');res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));});req.on('error',reject);req.end(body);});}
for(const mode of ['token failure','write transport failure','write invalid JSON','write explicit error','success','local validation'])test(`draft outcome HTTP: ${mode} reports whether a write was attempted`,async t=>{
 const {mockServer}=require('./helpers/mock-server.cjs');const fixture=mockServer({respond:async url=>{
  if(url.pathname.endsWith('/token')){if(mode==='token failure')throw Error('synthetic token network failure');return undefined;}
  if(mode==='write transport failure')throw TypeError('synthetic append then disconnect');
  if(mode==='write invalid JSON')return{ok:true,json:async()=>{throw SyntaxError('synthetic bad JSON')},arrayBuffer:async()=>Buffer.from('{')};
  if(mode==='write explicit error')return{ok:false,json:async()=>({errcode:123,errmsg:'synthetic remote error'}),arrayBuffer:async()=>Buffer.from(JSON.stringify({errcode:123,errmsg:'synthetic remote error'}))};
 }});fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');t.after(()=>new Promise(r=>{fixture.server.closeAllConnections();fixture.server.close(r)}));
 const result=await post(fixture.server.address().port,{title:mode==='local validation'?'':'synthetic-title',content:'<p>body</p>',thumbMediaId:'synthetic-cover'});
 const writes=fixture.calls.filter(call=>call.path.endsWith('/draft/add')).length;
 if(mode==='success'){assert.equal(result.status,200);assert.equal(result.body.media_id,'synthetic-draft');}
 else{assert.equal(result.body.draftOutcome,writes?'unknown':'not_created');assert.notEqual(result.status,200);}
});

test('draft durable flow: claim failure prevents the remote write',async()=>{const f=frontend(()=>{throw Error('must not fetch')});f.store.claimWechatDraft=async()=>({ok:false,error:'synthetic storage failure'});await f.submit();assert.equal(f.calls(),0);assert.equal(f.node('#confirmPublishButton').disabled,true);});
test('draft durable flow: the unknown claim is committed before fetch',async()=>{let f;f=frontend(()=>{assert.equal(f.record().phase,'unknown');throw TypeError('synthetic disconnect')});await f.submit();assert.equal(f.calls(),1);assert.equal(f.record().phase,'unknown');});
test('draft durable flow: cancellation during a pending claim releases it without fetching',async()=>{const f=frontend(()=>{throw Error('must not fetch')});let release;const claim=f.store.claimWechatDraft;f.store.claimWechatDraft=async title=>{await new Promise(resolve=>release=resolve);return claim(title)};const pending=f.submit();f.cancel();release();await pending;assert.equal(f.calls(),0);assert.equal(f.record(),null);});

test('draft durable flow: receipt storage failure stops before publishing',async()=>{const f=frontend(()=>({ok:true,json:async()=>({media_id:'known'})}));f.node('#publishNow').checked=true;f.store.completeWechatDraft=async()=>({ok:false,error:'synthetic receipt save failure'});await f.submit();assert.deepEqual(f.urls,['/api/wechat/draft']);assert.equal(f.pending().mediaId,'known');assert.equal(f.record().phase,'unknown');assert(f.node('#confirmPublishButton').disabled);});
test('draft durable flow: terminal record cleanup failure preserves the known receipt',async()=>{const f=frontend(()=>({ok:true,json:async()=>({media_id:'known'})}));f.store.releaseWechatDraft=async()=>({ok:false,error:'synthetic cleanup failure'});await f.submit();assert.equal(f.pending().mediaId,'known');assert.equal(f.record().phase,'created');await f.submit();assert.equal(f.calls(),1);});

const publishReceiptCases=[
 ['null reply',null,false],['array reply',[],false],['boolean reply',true,false],['numeric reply',42,false],['text reply','accepted',false],
 ['missing ID',{},false],['success without ID',{errcode:0,errmsg:'ok'},false],
 ...[null,'','   ',true,{},[],1.5,-1,Number.MAX_SAFE_INTEGER+1,' 123 '].map((publish_id,i)=>['invalid ID '+i,{publish_id},false]),
 ...[2247503051,0,'2247503051','0','synthetic-publish'].map((publish_id,i)=>['valid ID '+i,{publish_id},true]),
];
for(const [name,receipt,valid]of publishReceiptCases)test(`publish receipt frontend: ${name}`,async()=>{
 const f=frontend((_options,url)=>({ok:true,json:async()=>url==='/api/wechat/draft'?{media_id:'synthetic-known'}:receipt}));
 f.node('#publishNow').checked=true;await f.submit();assert.deepEqual(f.urls,['/api/wechat/draft','/api/wechat/publish']);
 if(valid){assert.equal(f.record(),null);assert.equal(f.pending(),null);assert.equal(f.node('#publishModal').open,false);assert(f.toasts.some(x=>x.includes('已提交发布')&&x.includes(String(receipt.publish_id))));}
 else{
  assert.equal(f.record()?.phase,'created');assert.equal(f.record()?.mediaId,'synthetic-known');assert.equal(f.pending()?.mediaId,'synthetic-known');assert.equal(f.node('#publishModal').open,true);
  assert(!f.toasts.some(x=>x.includes('已提交发布')));assert(f.toasts.some(x=>x.includes('后续操作未确认')));
  f.node('#publishModal').open=true;await f.submit();assert.equal(f.calls(),2,'held receipt must not repeat either write');
 }
});
for(const [name,receipt,valid]of publishReceiptCases)test(`publish receipt HTTP: ${name}`,async t=>{
 const {mockServer}=require('./helpers/mock-server.cjs');const serverSource=process.env.MOLI_PUBLISH_SERVER_SOURCE?fs.readFileSync(process.env.MOLI_PUBLISH_SERVER_SOURCE,'utf8'):undefined;
 const f=mockServer({source:serverSource,respond:async url=>url.pathname.endsWith('/freepublish/submit')?{ok:true,status:200,json:async()=>receipt,arrayBuffer:async()=>Buffer.from(JSON.stringify(receipt))}:undefined});
 f.startServer(0);await once(f.server,'listening');t.after(()=>new Promise(r=>{f.server.closeAllConnections();f.server.close(r)}));
 const result=await post(f.server.address().port,{mediaId:'synthetic-known'},'/api/wechat/publish');
 assert.equal(f.calls.filter(x=>x.path.endsWith('/freepublish/submit')).length,1);
 if(valid){assert.equal(result.status,200);assert.equal(result.body.publish_id,receipt.publish_id);}
 else{assert.notEqual(result.status,200);assert.equal(typeof result.body.error,'string');}
});

test('article export: draft request uses the styled snapshot',async()=>{
 let sent;const f=frontend(options=>{sent=JSON.parse(options.body);return{ok:true,json:async()=>({media_id:'known'})}});await f.submit();assert.match(sent.content,/data-exported="styled"/);assert(sent.content.includes('<p>body</p>'));
});
test('article export: rendering failure stops before claiming or calling the server',async()=>{
 const f=frontend(()=>{throw Error('must not fetch')});f.exporter.capture=()=>{throw Error('Synthetic style failure')};await f.submit();assert.equal(f.calls(),0);assert.equal(f.record(),null);assert.equal(f.node('#confirmPublishButton').disabled,false);
});
