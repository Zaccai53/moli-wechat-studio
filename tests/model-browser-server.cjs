const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const bootstrap=`
window.moliModelFixture={calls:[],actions:[],errors:[],hold:false,deny:false,fail:false,completed:0,native:null,settings:{moliSettings:{note:'原有默认荐语'},moliSettingsRevision:0}};
const state=window.moliModelFixture,copy=value=>JSON.parse(JSON.stringify(value)),listeners=[];
addEventListener('error',event=>state.errors.push(event.message));addEventListener('unhandledrejection',event=>state.errors.push(String(event.reason)));
const backend={get:async()=>copy(state.settings),set:async items=>{state.settings={...state.settings,...copy(items)};const changes=Object.fromEntries(Object.entries(items).map(([key,value])=>[key,{newValue:value}]));for(const listener of listeners)listener(changes,'local');}};
const writer=MoliSettingsStore.createSettingsStore(backend);
state.emitDefaults=patch=>{const settings={...state.settings.moliSettings,...patch};backend.set({moliSettings:settings,moliSettingsRevision:state.settings.moliSettingsRevision+1});};
const vault=MoliModelVault.createVault(indexedDB);state.vault=vault;
window.moliModelFixtureReady=(async()=>{
 if(!new URL(location.href).searchParams.has('keep'))await vault.clear();
 state.service=MoliModelApi.createService({vault,hasPermission:async()=>!state.deny,fetch:async(url,options)=>{
  if(new URL(url).origin!==location.origin)throw Error('External network blocked in fixture');
  const body=JSON.parse(options.body);state.calls.push({path:new URL(url).pathname,model:body.model||body.engine,body:options.body});
  if(state.hold)await new Promise(resolve=>state.release=resolve);
  try{if(state.fail)return new Response('fixture failure',{status:429});return await fetch(url,options);}finally{state.completed++;}
 }});
})();
window.chrome={storage:{local:backend,onChanged:{addListener:listener=>listeners.push(listener)}},permissions:{request:async()=>{if(state.holdPermission)await new Promise(resolve=>state.releasePermission=resolve);return !state.deny;}},runtime:{sendMessage:async message=>{
 if(message.type==='MOLI_SAVE_SETTINGS')return{ok:true,...await writer.save(message.patch)};
 if(message.type==='MOLI_FETCH_ARTICLE')return{ok:true,html:state.articleHtml||'<meta property="og:title" content="合成公开原文"><div id="js_content"><p>仅来自文章的合成正文</p><script>恶意脚本<\\/script><img src="https://must-not-load.example/a.png"></div>'};
 await window.moliModelFixtureReady;
 try{
 if(message.type==='MOLI_MODEL_GET'){const config=await state.service.get();if(state.holdConfigRead){state.holdConfigRead=false;await new Promise(resolve=>state.releaseConfigRead=resolve);}return{ok:true,config};}
 if(message.type==='MOLI_MODEL_SAVE')return{ok:true,config:await state.service.save(message.config,{expectedRevision:message.expectedRevision})};
 if(message.type==='MOLI_MODEL_CLEAR'){if(state.holdClear)await new Promise(resolve=>state.releaseClear=resolve);await state.service.clear({expectedRevision:message.expectedRevision});return{ok:true};}
 if(message.type==='MOLI_MODEL_TEST')return{ok:true,...await state.service.generate(null,{test:true,expectedRevision:message.expectedRevision})};
 if(message.type==='MOLI_MODEL_GENERATE')return{ok:true,...await state.service.generate(message.article,{expectedRevision:message.expectedRevision})};
 throw Error('unexpected fixture message');
 }catch(error){return{ok:false,error:MoliModelApi.errorMessage(error),errorCode:MoliModelApi.errorCode(error)};}
}}};
addEventListener('message',event=>{if(event.data?.source!=='moli-panel')return;const {requestId,action,payload}=event.data;state.actions.push({action,payload});let result={titleEditor:true,bodyEditor:true};let ok=true,error='';if(action==='GET_REPOST_ARTICLE'){if(state.native&&!state.nativeError)result=state.native;else{ok=false;error='请先选择转载原文或粘贴文章内容';}}postMessage({source:'moli-host',requestId,ok,error,result},'*');});
`;
function createServer(){return http.createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,'http://fixture');res.setHeader('Cache-Control','no-store');
 if(req.method==='POST'){
  let body='';for await(const chunk of req)body+=chunk;
  if(url.pathname==='/null-contract'){
   const input=JSON.parse(body);
   const valid=Object.hasOwn(input,'conversation')&&input.conversation===null&&!Object.hasOwn(input,'deprecated');
   res.statusCode=valid?200:400;res.setHeader('Content-Type','application/json');
   return res.end(JSON.stringify(valid?{data:[{text:'合成荐语：理解明确空值与协作实践。'}]}:{error:'required conversation:null missing or deprecated field present'}));
  }
  const encoding=url.searchParams.get('encoding');
  const note=encoding?(encoding==='surrogate'?'编码合成\ud800荐语':encoding==='replacement'?'编码合成�荐语':encoding==='bom'?'编码合成😀荐语':'编码合成#荐语')
   :body.includes('第二篇')?'第二篇合成荐语：认识另一种可能。':'合成荐语：一起探索协作的新可能。';
  let result={choices:[{message:{content:note},finish_reason:'stop'}]};
  if(url.pathname.endsWith('/responses'))result={status:'completed',output:[{type:'message',content:[{type:'output_text',text:note}]}]};
  if(url.pathname.endsWith('/messages'))result={content:[{type:'text',text:note}],stop_reason:'end_turn'};
  if(url.pathname.endsWith(':generateContent'))result={candidates:[{finishReason:'STOP',content:{parts:[{text:note}]}}]};
  if(url.pathname==='/write')result={data:[{text:note}]};
  const structure=url.searchParams.get('structure');
  if(structure==='bad-text'){
   result={choices:[{finish_reason:'stop',message:{content:[{type:'text',text:{value:'wrong'}},{type:'text',text:'尾部'}]}}]};
   if(url.pathname.endsWith('/responses'))result={status:'completed',output:[{type:'message',content:[{type:'output_text',text:42},{type:'output_text',text:'尾部'}]}]};
   if(url.pathname.endsWith('/messages'))result={stop_reason:'end_turn',content:[{type:'text',text:false},{type:'text',text:'尾部'}]};
   if(url.pathname.endsWith(':generateContent'))result={candidates:[{finishReason:'STOP',content:{parts:[{text:{value:'wrong'}},{text:'尾部'}]}}]};
  }
  if(structure==='bad-container'){
   result={choices:[{message:{content:[null,{type:'text',text:'尾部'}]}}]};
   if(url.pathname.endsWith('/responses'))result={status:'completed',output:{}};
   if(url.pathname.endsWith('/messages'))result={stop_reason:'end_turn',content:{}};
   if(url.pathname.endsWith(':generateContent'))result={candidates:[{finishReason:'STOP',content:{parts:'wrong'}}]};
  }
  if(structure==='valid-parts'){
   if(url.pathname.endsWith('/responses'))result={status:'completed',output_text:{unused:true},output:[{type:'reasoning',content:'unselected'},{type:'web_search_call',status:'completed'},{type:'message',content:[{type:'output_text',text:'结构合成荐语'}]}]};
   if(url.pathname.endsWith(':generateContent'))result={candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:{unused:true}},{inlineData:{mimeType:'synthetic'}},{text:'结构合成荐语'}]}}]};
  }
  if(structure==='root-string')result='根字符串合成荐语';
  let encoded=Buffer.from(JSON.stringify(result));
  if(encoding==='invalid'){const at=encoded.indexOf(35);if(at<0)throw Error('missing encoding fixture marker');encoded[at]=0xff;}
  if(encoding==='bom')encoded=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),encoded]);
  res.setHeader('Content-Type','application/json');return res.end(encoded);
 }
 if(url.pathname==='/host'){
  let html=fs.readFileSync(path.join(root,'tests/extension-fixture.html'),'utf8');
  const init=`<script>const fixtureValues={};window.chrome={runtime:{getURL:()=>'/panel?host=1',sendMessage:async()=>({ok:false,error:'No article upstream in host fixture'})},storage:{local:{get:async key=>({[key]:fixtureValues[key]}),set:async items=>Object.assign(fixtureValues,items),remove:async key=>delete fixtureValues[key]}}};</script><script src="/extension/lib/vendor/markdown-it.umd.min.js"></script><script src="/extension/lib/inline-markdown.js"></script><script src="/extension/lib/markdown.js"></script><script src="/extension/lib/article-html.js"></script><script src="/extension/content-script.js"></script>`;
  html=html.replace('</body>',init+'</body>');res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html);
 }
 if(url.pathname==='/model-bootstrap.js'){res.setHeader('Content-Type','text/javascript');return res.end(bootstrap);}
 if(url.pathname==='/panel'){
  let html=fs.readFileSync(path.join(root,'extension/panel.html'),'utf8');
  html=html.replace('  <script src="model-api.js"></script>','');
  html=html.replace('<head>','<head><base href="/extension/">');
  html=html.replace('</head>','<script src="/extension/settings-store.js"></script><script src="/extension/model-api.js"></script><script src="/extension/model-vault.js"></script><script src="/model-bootstrap.js"></script></head>');
  html=html.replace('</body>','<script src="/tests/model-panel-fixture.js"></script></body>');res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html);
 }
 const file=path.resolve(root,'.'+url.pathname);if(!file.startsWith(root+path.sep))throw Error('bad path');
 res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'text/javascript; charset=utf-8');res.end(fs.readFileSync(file));
 }catch(error){res.statusCode=500;res.end(error.message);}
});}
module.exports={createServer};
if(require.main===module)createServer().listen(61722,'127.0.0.1',()=>console.log('model synthetic fixture 61722'));
