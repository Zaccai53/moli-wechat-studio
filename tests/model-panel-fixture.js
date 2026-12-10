(function expose(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.MoliModelPanelTests=factory();})(globalThis,function(){
 const names=['generic connection and current-article note','all standard protocols','custom JSON protocol','manual edit during generation','changed article drops old response','cancel drops old response','automatic search receives generated note','automatic apply reads native article','manual note skips automatic generation','API failure preserves note and search','permission denial preserves old connection','missing and long article stop before API','public article text is extracted inertly','generated note survives remote defaults','cancelled automatic action stops before editor mutation'];
 const $=selector=>document.querySelector(selector),assert=(value,message)=>{if(!value)throw Error(message);};
 const input=(selector,value)=>{$(selector).value=value;$(selector).dispatchEvent(new Event('input',{bubbles:true}));};
 async function until(predicate){const end=Date.now()+6000;while(!predicate()){if(Date.now()>end)throw Error('model UI did not settle');await new Promise(resolve=>setTimeout(resolve,10));}}
 async function connect(protocol='chat',extra={}){
  $('#modelSettings').open=true;input('#modelEndpoint',location.origin+'/v1');input('#modelName','arbitrary-vendor:model-v42');input('#modelKey','fixture-synthetic-key');
  $('#modelProtocol').value=protocol;$('#modelProtocol').dispatchEvent(new Event('change',{bubbles:true}));
  for(const [selector,value]of Object.entries(extra))input(selector,value);
  $('#saveModel').click();await until(()=>!$('#saveModel').disabled);assert($('#modelConnectionBadge').textContent.includes('已保存'),'connection was not saved');
 }
 async function generate(){ $('#generateNote').click();await new Promise(resolve=>requestAnimationFrame(resolve));await until(()=>!$('#generateNote').disabled); }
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
   state.deny=true;input('#modelEndpoint','https://other-synthetic.example/v1');input('#modelKey','replacement-fixture-key');$('#saveModel').click();await until(()=>!$('#saveModel').disabled);assert((await state.service.get()).endpoint===location.origin+'/v1','denied connection replaced old config');assert(state.calls.length===0,'denied config called endpoint');
  }else if(name==='missing and long article stop before API'){
   input('#modelArticle','');await generate();assert(state.calls.length===0,'missing article called model');input('#modelArticle','文'.repeat(60001));await generate();assert(state.calls.length===0,'long article called model');assert($('#modelStatus').textContent.includes('6 万'),'long article explanation missing');
  }else if(name==='public article text is extracted inertly'){
   input('#modelArticle','');input('#repostUrl','https://mp.weixin.qq.com/s/synthetic-article');await generate();assert(state.calls.length===1 && state.calls[0].body.includes('仅来自文章的合成正文'),'article body not extracted');assert(!state.calls[0].body.includes('恶意脚本'),'scripts included in article');
  }else if(name==='cancelled automatic action stops before editor mutation'){
   state.hold=true;$('#searchNativeButton').click();await until(()=>state.release);$('#cancelGenerate').click();state.release();await until(()=>!$('#searchNativeButton').disabled);assert(!state.actions.some(x=>x.action==='SEARCH_NATIVE_REPOST'),'cancelled automatic action continued to editor');
  }else if(name==='generated note survives remote defaults'){
   await generate();const text=$('#note').value;state.emitDefaults({note:'另一面板默认值',customTitle:'远端新标题'});assert($('#note').value===text,'remote default replaced current article recommendation');assert($('#customTitle').value==='远端新标题','untouched default stopped updating');
  }
  assert(state.errors.length===0,'uncaught model error: '+state.errors.join(';'));
  return {name,passed:true,note:$('#note').value,status:$('#modelStatus').textContent,modelRequests:state.calls.map(x=>({path:x.path,model:x.model})),actions:state.actions.map(x=>({action:x.action,note:x.payload?.note})),defaultNote:state.settings.moliSettings.note};
 }
 return {names,run};
});
