(function expose(root){
 const names=['literal source selection','replace all one input','live source changes','repost isolation','unsupported command retry','save conflict preserved','edit while replacement waits'];
 const assert=(value,message)=>{if(!value)throw Error(message)};
 async function run(name){
  assert(names.includes(name),'Unknown source-find fixture');await persistCurrent();
  if(!(await localStore.readWechatDraft()).state)assert((await localStore.claimWechatDraft('合成未知提交，不得修改')).ok,'Claim setup failed');
  const claim=JSON.stringify((await localStore.readWechatDraft()).state),source='# 合成原稿\n\n猫.* 🧭 猫.*\n\n后文猫.*';
  applyDocument({...documentSnapshot(),mode:'write',markdown:source});markSaving();assert((await persistCurrent()).ok,'Initial source save failed');
  const $=selector=>document.querySelector(selector),input=(node,value)=>{node.value=value;node.dispatchEvent(new Event('input',{bubbles:true}))};
  const editor=$('#markdownInput'),button=$('#sourceFindButton'),query=$('#sourceQuery'),replacement=$('#sourceReplacement'),all=$('#sourceReplaceAll'),next=$('#sourceFindNext'),replace=$('#sourceReplace');
  const beforeRead=await localStore.exportData();
  const nativeCommand=document.execCommand,saveDraft=localStore.saveDraft;let release,pendingReplacement;let inputs=0;const count=()=>inputs++;editor.addEventListener('input',count);
  try{
   button.click();input(query,'猫.*');input(replacement,'$& 猫.*');
   assert(all.textContent==='全部替换（3处）','Initial literal count wrong');
   if(name==='literal source selection'){next.click();assert(editor.value.slice(editor.selectionStart,editor.selectionEnd)==='猫.*','Wrong source selection');assert(editor.value===source&&state.markdown===source&&inputs===0,'Find modified source');next.click();assert(editor.selectionStart===source.indexOf('猫.*',source.indexOf('猫.*')+1),'Next skipped duplicate literal');const afterRead=await localStore.exportData();assert(JSON.stringify({records:afterRead.data.records,values:afterRead.data.values})===JSON.stringify({records:beforeRead.data.records,values:beforeRead.data.values}),'Read-only find changed local records')}
   if(name==='replace all one input'){all.click();assert(editor.value===source.split('猫.*').join('$& 猫.*'),'Replacement was treated as regex or reprocessed');assert(inputs===1,'Bulk edit emitted duplicate/missing input');assert(state.markdown===editor.value,'Model did not receive real edit');assert((await persistCurrent()).ok,'Bulk edit save failed');assert((await localStore.readDocument()).document.markdown===editor.value,'Saved source differs')}
   if(name==='live source changes'){next.click();input(editor,'# 新版\n\n没有旧词');assert(all.disabled&&all.textContent==='全部替换（0处）','Old count survived source change');replace.click();assert(editor.value==='# 新版\n\n没有旧词','Stale current selection replaced new source')}
   if(name==='repost isolation'){next.click();const before=editor.value;document.querySelector('#repostTab').click();assert($('#sourceFindPanel').hidden,'Repost retained source-find panel');all.click();assert(editor.value===before&&state.markdown===before,'Hidden source was replaced');assert(state.mode==='repost','Mode changed unexpectedly')}
   if(name==='unsupported command retry'){document.execCommand=()=>false;all.click();assert(editor.value===source&&inputs===0,'Unsupported edit lost source or emitted input');assert($('#sourceFindStatus').textContent.includes('原稿保留'),'Failure not explained');document.execCommand=nativeCommand;all.click();assert(inputs===1&&editor.value!==source,'Explicit retry did not edit exactly once')}
   if(name==='edit while replacement waits'){
    let entered=false;localStore.saveDraft=async(...args)=>{entered=true;await new Promise(resolve=>release=resolve);return saveDraft(...args)};
    const pending=pendingReplacement=replaceMarkdown('clear');const deadline=Date.now()+3000;while(!entered){assert(Date.now()<deadline,'Replacement gate timed out');await new Promise(resolve=>setTimeout(resolve,5))}
    all.click();const edited=editor.value;assert(edited===source.split('猫.*').join('$& 猫.*')&&inputs===1,'Bulk edit was blocked or emitted duplicate input');release();await pending;assert(editor.value===edited&&state.markdown===edited,'Pending older replacement overwrote the newer source edit');
   }
   if(name==='save conflict preserved'){const peer=MoliLocalStore.createShared(()=>window.localStorage),remote=await peer.readDocument();assert((await peer.saveDocument({...remote.document,markdown:'# 另一窗口的已保存稿'},{baseDocument:remote.document,baseRevision:remote.revision})).ok,'Peer write failed');all.click();const local=editor.value,result=await persistCurrent();assert(result.conflict&&saveConflict,'Bulk edit bypassed existing CAS');assert(editor.value===local&&state.markdown===local,'Conflict lost local replacement');assert((await peer.readDocument()).document.markdown==='# 另一窗口的已保存稿','Remote source overwritten')}
   assert(JSON.stringify((await localStore.readWechatDraft()).state)===claim,'Existing publish claim changed');
   return{name,passed:true,inputEvents:inputs,source:editor.value,unknownPublishClaimUnchanged:true,conflict:Boolean(saveConflict)};
  }finally{document.execCommand=nativeCommand;localStore.saveDraft=saveDraft;if(release)release();if(pendingReplacement)await pendingReplacement;editor.removeEventListener('input',count);clearTimeout(state.saveTimer)}
 }
 root.MoliSourceFindTests={names,run};
})(globalThis);
