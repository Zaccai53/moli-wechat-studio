(function expose(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.MoliModelPanelTests=factory();})(globalThis,function(){
 const names=['generic connection and current-article note','all standard protocols','custom JSON protocol','manual edit during generation','changed article drops old response','cancel drops old response','automatic search receives generated note','automatic apply reads native article','manual note skips automatic generation','API failure preserves note and search','permission denial preserves old connection','missing and long article stop before API','public article text is extracted inertly','generated note survives remote defaults','cancelled automatic action stops before editor mutation','connection: stale generate','connection: stale save','connection: stale clear','connection: stale test','connection: load current profile','connection: changed during request','connection: stale candidate','connection: stale automatic action','connection: typing during save','connection: typing during load','connection: typing during clear','connection: single flight','connection: stale empty snapshot',
 'native source: changed text stops apply','native source: changed title stops apply','native source: unreadable article stops apply','native source: changed article after provider failure stops apply','native source: unreadable article after provider failure stops apply','native source: unchanged article retains provider fallback','native source: manual changed article preserves input','native source: new action uses the new article',
 'custom JSON: explicit null contract','custom JSON: extra null removes only selected field','custom JSON: automatic action with explicit null'];
 names.push('public source: block boundaries','public source: inline and pre whitespace','public source: inert resources','public source: pasted and native unchanged');
 const encodingCases=[
  ...['chat','responses','messages','gemini','custom'].map(protocol=>[`encoding: invalid UTF-8 ${protocol}`,protocol,'invalid','generate']),
  ['encoding: unpaired Unicode','chat','surrogate','generate'],
  ['encoding: invalid connection test','chat','invalid','test'],
  ['encoding: automatic action keeps existing note','chat','invalid','auto'],
  ['encoding: continued input has no corrupt candidate','chat','invalid','candidate'],
  ['encoding: valid BOM and emoji','custom','bom','generate'],
  ['encoding: valid replacement character','messages','replacement','generate'],
 ];
 names.push(...encodingCases.map(item=>item[0]));
 const structureCases=[
  ...['chat','responses','messages','gemini'].map(protocol=>[`structure: selected text ${protocol}`,protocol,'bad-text','generate']),
  ...['chat','responses','messages','gemini'].map(protocol=>[`structure: malformed container ${protocol}`,protocol,'bad-container','generate']),
  ['structure: automatic action keeps existing note','chat','bad-text','auto'],
  ['structure: invalid connection test','chat','bad-text','test'],
  ['structure: continued input has no invalid candidate','chat','bad-text','candidate'],
  ['structure: valid responses metadata','responses','valid-parts','generate'],
  ['structure: valid gemini non-text parts','gemini','valid-parts','generate'],
  ['structure: custom root string','custom','root-string','generate'],
 ];
 names.push(...structureCases.map(item=>item[0]));
 const $=selector=>document.querySelector(selector),assert=(value,message)=>{if(!value)throw Error(message);};
 const input=(selector,value)=>{$(selector).value=value;$(selector).dispatchEvent(new Event('input',{bubbles:true}));};
 async function until(predicate){const end=Date.now()+6000;while(!predicate()){if(Date.now()>end)throw Error('model UI did not settle');await new Promise(resolve=>setTimeout(resolve,10));}}
 async function connect(protocol='chat',extra={}){
  $('#modelSettings').open=true;input('#modelEndpoint',location.origin+'/v1');input('#modelName','arbitrary-vendor:model-v42');input('#modelKey','fixture-synthetic-key');
  $('#modelProtocol').value=protocol;$('#modelProtocol').dispatchEvent(new Event('change',{bubbles:true}));
  for(const [selector,value]of Object.entries(extra))input(selector,value);
  $('#saveModel').click();await new Promise(resolve=>requestAnimationFrame(resolve));await until(()=>!$('#saveModel').disabled);assert($('#modelConnectionBadge').textContent.includes('已保存'),'connection was not saved');
 }
 async function generate(){ $('#generateNote').click();await new Promise(resolve=>requestAnimationFrame(resolve));await until(()=>!$('#generateNote').disabled); }
 async function connectionCase(name,state){
  const settle=async id=>{await new Promise(resolve=>requestAnimationFrame(resolve));await until(()=>!$('#'+id).disabled);};
  const newer=async()=>{const saved=await state.service.get();return state.service.save({...saved,model:'model-B',endpoint:location.origin+'/new/v1',apiKey:'synthetic-new-key'},{expectedRevision:saved.revision});};
  if(name==='connection: stale empty snapshot'){
   const current=await state.service.get();await state.service.clear({expectedRevision:current.revision});$('#loadModel').click();await settle('loadModel');
   await state.service.save({...current,model:'model-B',apiKey:'synthetic-new-key'},{expectedRevision:null});input('#modelEndpoint',location.origin+'/draft/v1');input('#modelKey','synthetic-draft-key');input('#modelName','retained-draft');$('#saveModel').click();await settle('saveModel');
   assert((await state.service.get()).model==='model-B'&&$('#modelName').value==='retained-draft','empty snapshot replaced current profile or erased input');assert($('#modelConnectionBadge').textContent.includes('重新载入'),'stale empty snapshot appeared unconfigured');
  }else if(name.startsWith('connection: stale ') && !name.endsWith('candidate') && !name.endsWith('automatic action')){
   await newer();if(name.endsWith('save'))input('#modelName','尚未保存的草稿');
   const id={generate:'generateNote',save:'saveModel',clear:'clearModel',test:'testModel'}[name.split(' ').at(-1)];
   $('#'+id).click();await settle(id);
   assert(state.calls.length===0,'stale panel sent a paid request');assert((await state.service.get()).model==='model-B','stale panel replaced or deleted the new profile');
   assert($('#modelConnectionBadge').textContent.includes('重新载入'),'stale connection was not identified');
   if(name.endsWith('save'))assert($('#modelName').value==='尚未保存的草稿','stale save erased draft');
  }else if(name==='connection: load current profile'){
   await newer();$('#loadModel').click();await settle('loadModel');assert($('#modelName').value==='model-B','load did not replace draft');assert($('#modelKey').value==='','load echoed key');
   await generate();assert(state.calls.length===1&&state.calls[0].model==='model-B'&&state.calls[0].path.includes('/new/v1/'),'loaded connection did not match actual request');
   assert($('#modelSavedConnection').textContent.includes('model-B'),'saved profile identity missing');
  }else if(name==='connection: changed during request'){
   state.hold=true;$('#generateNote').click();await until(()=>state.release);await newer();state.release();await settle('generateNote');
   assert($('#note').value==='原有默认荐语','old connection response was applied');assert(state.calls.length===1,'old request retargeted or retried');assert($('#modelConnectionBadge').textContent.includes('重新载入'),'changed connection hidden');
  }else if(name==='connection: stale candidate'){
   state.hold=true;$('#generateNote').click();await until(()=>state.release);input('#note','我保留的手写荐语');state.release();await until(()=>!$('#noteCandidate').hidden);
   await newer();$('#acceptCandidate').click();await until(()=>$('#noteCandidate').hidden);assert($('#note').value==='我保留的手写荐语','candidate from an old connection was applied');assert(state.calls.length===1,'candidate adoption made a paid request');
  }else if(name==='connection: stale automatic action'){
   await newer();$('#searchNativeButton').click();await settle('searchNativeButton');assert(state.calls.length===0,'stale automatic action called a model');assert(!state.actions.some(x=>x.action==='SEARCH_NATIVE_REPOST'),'stale automatic action continued into editor');
  }else if(name==='connection: typing during save'){
   input('#modelName','submitted-model');state.holdPermission=true;$('#saveModel').click();await until(()=>state.releasePermission);
   input('#modelName','continued-draft');input('#modelKey','new-unsaved-key');state.releasePermission();await settle('saveModel');
   assert((await state.service.get()).model==='submitted-model','save did not use click-time snapshot');assert($('#modelName').value==='continued-draft'&&$('#modelKey').value==='new-unsaved-key','continued typing was erased');assert($('#modelSavedConnection').textContent.includes('submitted-model'),'actual saved identity not shown');
   assert((await state.vault.get()).apiKey!=='new-unsaved-key','new unsubmitted key was silently saved');
  }else if(name==='connection: typing during load'){
   await newer();state.holdConfigRead=true;$('#loadModel').click();await until(()=>state.releaseConfigRead);
   input('#modelName','continued-draft');input('#modelKey','new-unsaved-key');state.releaseConfigRead();await settle('loadModel');
   assert($('#modelName').value==='continued-draft'&&$('#modelKey').value==='new-unsaved-key','load erased continued typing');assert($('#modelSavedConnection').textContent.includes('model-B'),'loaded snapshot identity not shown');
  }else if(name==='connection: typing during clear'){
   state.holdClear=true;$('#clearModel').click();await until(()=>state.releaseClear);input('#modelName','new-draft');input('#modelKey','new-unsaved-key');state.releaseClear();await settle('clearModel');
   assert(await state.service.get()===null,'clear did not delete saved profile');assert($('#modelName').value==='new-draft'&&$('#modelKey').value==='new-unsaved-key','clear erased continued typing');
  }else if(name==='connection: single flight'){
   let saves=0;const save=state.service.save;state.service.save=(...args)=>{saves++;return save(...args);};
   state.holdPermission=true;input('#modelName','single-save');$('#saveModel').click();await until(()=>state.releasePermission);
   $('#saveModel').click();$('#clearModel').dispatchEvent(new MouseEvent('click'));await new Promise(resolve=>requestAnimationFrame(resolve));state.releasePermission();await settle('saveModel');
   assert(saves===1,'double click submitted twice');assert((await state.service.get()).model==='single-save','another connection action raced with save');
  }
 }
 async function run(name){
  assert(names.includes(name),'unknown model case');await window.moliModelFixtureReady;
  const state=window.moliModelFixture;await until(()=>$('#editorBadge').textContent==='编辑器已连接');activateTab('repost');
  await connect();input('#modelArticle','第一篇合成文章：社群通过共创和复盘改进协作。');
  if(name==='generic connection and current-article note'){
   await generate();assert($('#note').value==='合成荐语：一起探索协作的新可能。','recommendation not filled');
   assert($('#modelKey').value==='','key was echoed');assert(!(await state.service.get()).apiKey,'public config leaked key');
   await persistSettings();assert(state.settings.moliSettings.note==='原有默认荐语','generated note overwrote defaults');
  }else if(name==='all standard protocols'){
   for(const protocol of ['chat','responses','messages','gemini']){await connect(protocol);await generate();assert($('#note').value.includes('合成荐语'),protocol+' response not parsed');}
   assert(state.calls.length===4,'unexpected protocol request count');
  }else if(name==='custom JSON protocol'){
   await connect('custom',{'#modelEndpoint':location.origin+'/write','#modelTemplate':'{"engine":"{{model}}","input":"{{prompt}}"}','#modelResponsePath':'/data/0/text','#modelHeaders':'{"X-Model-Key":"{{apiKey}}"}'});await generate();assert($('#note').value.includes('合成荐语'),'custom mapping failed');
  }else if(name==='manual edit during generation'){
   state.hold=true;$('#generateNote').click();await until(()=>state.release);input('#note','我刚写的新荐语');state.release();await until(()=>!$('#generateNote').disabled);
   assert($('#note').value==='我刚写的新荐语','manual input overwritten');assert(!$('#noteCandidate').hidden,'candidate missing');$('#acceptCandidate').click();await until(()=>$('#note').value.includes('合成荐语'));
  }else if(name==='changed article drops old response'){
   state.hold=true;$('#generateNote').click();await until(()=>state.release);const release=state.release;input('#modelArticle','第二篇合成原文，内容已经更换。');state.hold=false;await generate();assert($('#note').value.includes('第二篇'),'new article did not generate');release();await until(()=>state.completed===2);assert($('#note').value.includes('第二篇'),'late old article replaced new result');
  }else if(name==='cancel drops old response'){
   input('#note','保留手写荐语');state.hold=true;$('#generateNote').click();await until(()=>state.release);$('#cancelGenerate').click();state.release();await until(()=>state.completed===1);assert($('#note').value==='保留手写荐语','cancelled result replaced input');
  }else if(name==='automatic search receives generated note'){
   $('#searchNativeButton').click();$('#searchNativeButton').click();await until(()=>state.actions.some(x=>x.action==='SEARCH_NATIVE_REPOST'));
   assert(state.calls.length===1,'automatic action called model twice');const action=state.actions.find(x=>x.action==='SEARCH_NATIVE_REPOST');assert(action.payload.note.includes('合成荐语'),'search did not use generated note');
  }else if(name==='automatic apply reads native article'){
   input('#modelArticle','');state.native={title:'已选中的原文',text:'第一篇已加载的原文，包含真实合成正文。'};$('#applyNativeButton').click();await until(()=>state.actions.some(x=>x.action==='APPLY_NATIVE_REPOST'));assert(state.actions.find(x=>x.action==='APPLY_NATIVE_REPOST').payload.note.includes('合成荐语'),'native article was not used');
  }else if(name==='manual note skips automatic generation'){
   input('#note','本次保留手动荐语');$('#searchNativeButton').click();await until(()=>state.actions.some(x=>x.action==='SEARCH_NATIVE_REPOST'));assert(state.calls.length===0,'manual note triggered paid model call');assert($('#note').value==='本次保留手动荐语','manual note overwritten');
  }else if(name==='API failure preserves note and search'){
   state.fail=true;$('#searchNativeButton').click();await until(()=>state.actions.some(x=>x.action==='SEARCH_NATIVE_REPOST'));assert($('#note').value==='原有默认荐语','failure erased existing note');assert($('#modelStatus').textContent.includes('429'),'failure hidden');assert(state.calls.length===1,'failure retried automatically');
  }else if(name==='permission denial preserves old connection'){
   state.deny=true;input('#modelEndpoint','https://other-synthetic.example/v1');input('#modelKey','replacement-fixture-key');$('#saveModel').click();await new Promise(resolve=>requestAnimationFrame(resolve));await until(()=>!$('#saveModel').disabled);assert((await state.service.get()).endpoint===location.origin+'/v1','denied connection replaced old config');assert(state.calls.length===0,'denied config called endpoint');
  }else if(name==='missing and long article stop before API'){
   input('#modelArticle','');await generate();assert(state.calls.length===0,'missing article called model');input('#modelArticle','文'.repeat(60001));await generate();assert(state.calls.length===0,'long article called model');assert($('#modelStatus').textContent.includes('6 万'),'long article explanation missing');
  }else if(name==='public article text is extracted inertly'){
   input('#modelArticle','');input('#repostUrl','https://mp.weixin.qq.com/s/synthetic-article');await generate();assert(state.calls.length===1 && state.calls[0].body.includes('仅来自文章的合成正文'),'article body not extracted');assert(!state.calls[0].body.includes('恶意脚本'),'scripts included in article');
  }else if(name==='cancelled automatic action stops before editor mutation'){
   state.hold=true;$('#searchNativeButton').click();await until(()=>state.release);$('#cancelGenerate').click();state.release();await until(()=>!$('#searchNativeButton').disabled);assert(!state.actions.some(x=>x.action==='SEARCH_NATIVE_REPOST'),'cancelled automatic action continued to editor');
  }else if(name==='generated note survives remote defaults'){
   await generate();const text=$('#note').value;state.emitDefaults({note:'另一面板默认值',customTitle:'远端新标题'});assert($('#note').value===text,'remote default replaced current article recommendation');assert($('#customTitle').value==='远端新标题','untouched default stopped updating');
  }
  if(name.startsWith('public source:')) {
   const sourceText=call=>{const prompt=JSON.parse(call.body).messages.find(message=>message.role==='user').content;return JSON.parse(prompt.slice(prompt.indexOf('\n{')+1)).article;};
   input('#modelArticle','');input('#repostUrl','https://mp.weixin.qq.com/s/synthetic-blocks');
   if(name.endsWith('block boundaries')) {
    state.articleHtml='<meta property="og:title" content="报名条件"><div id="js_content"><h2>条件</h2><p>报名人数1</p><p>2人候补</p><ul><li>09:00签到</li><li>10:00开始</li></ul><p>甲<br>乙</p><table><tr><td>人数</td><td>1</td></tr><tr><td>候补</td><td>2</td></tr></table></div>';
    await generate();assert(sourceText(state.calls[0])==='条件\n报名人数1\n2人候补\n09:00签到\n10:00开始\n甲\n乙\n人数\t1\n候补\t2','model prompt lost block/cell boundaries');
   }else if(name.endsWith('inline and pre whitespace')) {
    state.articleHtml='<div id="js_content"><p>单行数字1<span>2</span>保留</p><pre>  A\t1\n\n\nB  </pre><p>后  文</p><script>排除脚本</script><style>排除样式</style><noscript>排除未激活内容</noscript></div>';
    await generate();assert(sourceText(state.calls[0])==='单行数字12保留\n  A\t1\n\n\nB  \n后  文','model prompt changed inline/pre text or retained excluded text');
   }else if(name.endsWith('inert resources')) {
    state.articleHtml='<div id="js_content"><p>原文<img src="'+location.origin+'/must-not-load-model16.png"><iframe src="'+location.origin+'/must-not-load-model16.html"></iframe></p><script>window.model16Executed=true</script></div>';
    await generate();assert(sourceText(state.calls[0])==='原文','resource metadata fabricated text');assert(!window.model16Executed,'source script executed');assert(!performance.getEntriesByType('resource').some(entry=>entry.name.includes('must-not-load-model16')),'inert source loaded resources');
   }else {
    input('#repostUrl','');input('#modelArticle','原有粘贴1\n2人候补\t完整');await generate();assert(sourceText(state.calls[0])==='原有粘贴1\n2人候补\t完整','pasted text changed');
    input('#modelArticle','');state.native={title:'原生标题',text:'原生正文1\n2人候补\t完整'};await generate();assert(sourceText(state.calls[1])===state.native.text,'native source changed');
   }
   assert(state.calls.length===(name.endsWith('unchanged')?2:1),'source text made unexpected model requests');
  }
  if(name.startsWith('native source:')) {
   input('#modelArticle','');state.native={title:'原文 A',text:'原文 A 的具体合成内容'};state.hold=true;
   const manual=name.includes('manual'),button=manual?'generateNote':'applyNativeButton';
   $('#'+button).click();await until(()=>state.release);
   if(name.includes('changed title'))state.native.title='原文 B';
   else if(name.includes('unreadable'))state.nativeError=true;
   else if(!name.includes('unchanged'))state.native={title:'原文 B',text:'原文 B 的不同合成内容'};
   if(name.includes('provider'))state.fail=true;
   state.release();await until(()=>!$('#'+button).disabled);
   const applied=state.actions.filter(x=>x.action==='APPLY_NATIVE_REPOST');
   if(name.includes('unchanged')) {
    assert(applied.length===1&&applied[0].payload.note==='原有默认荐语','unchanged provider failure lost the existing fallback');
    assert($('#modelStatus').textContent.includes('429'),'provider error hidden');
   }else {
    assert(applied.length===0,'changed or unconfirmed source continued into the editor');
    assert($('#note').value==='原有默认荐语'&&$('#noteCandidate').hidden,'stale source replaced input or offered a candidate');
    assert($('#modelStatus').textContent.includes(name.includes('unreadable')?'无法确认':'原文已改变'),'source problem hidden');
   }
   assert(state.calls.length===1,'source check retried the paid model request');
   if(name.includes('new action')) {
    state.hold=false;$('#applyNativeButton').click();await until(()=>state.actions.some(x=>x.action==='APPLY_NATIVE_REPOST'));
    assert(state.calls.length===2&&state.calls[1].body.includes('原文 B'),'new action did not use the new source');
   }
  }
  if(name.startsWith('connection:'))await connectionCase(name,state);
  if(name.startsWith('custom JSON:')) {
   const overrides=name.includes('extra null');
   await connect('custom',{
    '#modelEndpoint':location.origin+'/null-contract','#modelAuth':'none',
    '#modelTemplate':JSON.stringify({engine:'{{model}}',prompt:'{{prompt}}',conversation:null,...(overrides?{deprecated:true,limit:null}:{}),enabled:false,count:0,prefix:'',options:{seed:null}}),
    '#modelExtra':overrides?'{"deprecated":null,"limit":64}':'{}','#modelResponsePath':'/data/0/text',
   });
   if(name.includes('automatic')) {
    $('#searchNativeButton').click();await until(()=>state.actions.some(x=>x.action==='SEARCH_NATIVE_REPOST'));
    assert(state.actions.find(x=>x.action==='SEARCH_NATIVE_REPOST').payload.note.includes('明确空值'),'automatic action did not use the custom response');
   }else await generate();
   assert($('#note').value.includes('明确空值'),'required null contract did not produce a recommendation');
   assert(state.calls.length===1,'custom request was retried');
   const body=JSON.parse(state.calls[0].body);
   assert(Object.hasOwn(body,'conversation')&&body.conversation===null,'explicit template null was omitted');
   assert(body.enabled===false&&body.count===0&&body.prefix===''&&body.options.seed===null,'JSON values changed');
   assert(!Object.hasOwn(body,'deprecated'),'extra null did not remove the field');
   if(overrides)assert(body.limit===64,'extra non-null override was not sent');
   assert(state.settings.moliSettings.note==='原有默认荐语','custom generation changed cross-article defaults');
  }
  const encodingCase=encodingCases.find(item=>item[0]===name);
  if(encodingCase){
   const [,protocol,mode,action]=encodingCase;
   await connect(protocol,{'#modelEndpoint':location.origin+(protocol==='custom'?'/write':'/v1')+'?encoding='+mode,'#modelResponsePath':'/data/0/text'});
   if(action==='test'){$('#testModel').click();await new Promise(resolve=>requestAnimationFrame(resolve));await until(()=>!$('#testModel').disabled);}
   else if(action==='auto'){$('#searchNativeButton').click();await until(()=>state.actions.some(x=>x.action==='SEARCH_NATIVE_REPOST'));}
   else if(action==='candidate'){
    state.hold=true;$('#generateNote').click();await until(()=>state.release);input('#note','本次继续编辑的荐语');state.release();await until(()=>!$('#generateNote').disabled);
   }else await generate();
   assert(state.calls.length===1,'encoding check retried the model');
   if(mode==='invalid'||mode==='surrogate'){
    assert($('#modelStatus').textContent.includes(mode==='invalid'?'UTF-8':'Unicode'),'invalid encoding was reported as successful');
    assert($('#note').value===(action==='candidate'?'本次继续编辑的荐语':'原有默认荐语'),'invalid encoding replaced current input');
    assert($('#noteCandidate').hidden,'invalid encoding was offered as a candidate');
    if(action==='auto')assert(state.actions.find(x=>x.action==='SEARCH_NATIVE_REPOST').payload.note==='原有默认荐语','automatic fallback used corrupt text');
   }else assert($('#note').value===(mode==='bom'?'编码合成😀荐语':'编码合成�荐语'),'valid Unicode was changed or rejected');
  }
  const structureCase=structureCases.find(item=>item[0]===name);
  if(structureCase){
   const [,protocol,mode,action]=structureCase;
   await connect(protocol,{'#modelEndpoint':location.origin+(protocol==='custom'?'/write':'/v1')+'?structure='+mode,'#modelResponsePath':protocol==='custom'?'':'/data/0/text'});
   if(action==='test'){$('#testModel').click();await new Promise(resolve=>requestAnimationFrame(resolve));await until(()=>!$('#testModel').disabled);}
   else if(action==='auto'){$('#searchNativeButton').click();await until(()=>state.actions.some(x=>x.action==='SEARCH_NATIVE_REPOST'));}
   else if(action==='candidate'){state.hold=true;$('#generateNote').click();await until(()=>state.release);input('#note','本次继续编辑的荐语');state.release();await until(()=>!$('#generateNote').disabled);}
   else await generate();
   assert(state.calls.length===1,'structure check retried the model');
   if(mode.startsWith('bad-')){
    assert($('#modelStatus').textContent.includes('响应结构')&&!$('#modelStatus').textContent.includes('无法连接'),'bad structure was accepted or misreported as a network failure');
    assert($('#note').value===(action==='candidate'?'本次继续编辑的荐语':'原有默认荐语'),'bad structure replaced current input');
    assert($('#noteCandidate').hidden,'bad text was offered as a candidate');
    if(action==='auto')assert(state.actions.find(x=>x.action==='SEARCH_NATIVE_REPOST').payload.note==='原有默认荐语','automatic fallback used bad text');
   }else assert($('#note').value===(mode==='root-string'?'根字符串合成荐语':'结构合成荐语'),'valid selected text was rejected or changed');
  }
  assert(state.errors.length===0,'uncaught model error: '+state.errors.join(';'));
  return {name,passed:true,note:$('#note').value,status:$('#modelStatus').textContent,modelRequests:state.calls.map(x=>({path:x.path,model:x.model})),actions:state.actions.map(x=>({action:x.action,note:x.payload?.note})),defaultNote:state.settings.moliSettings.note};
 }
 return {names,run};
});
