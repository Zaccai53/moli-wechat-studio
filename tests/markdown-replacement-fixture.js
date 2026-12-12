(function expose(root){
 const names=['clear unsaved','sample unsaved','backup failure and retry','backup throws','new input while preserving','duplicate replacement','new input while checking','other page before','other page after','wait in-flight','same empty','same sample'];
 const assert=(value,message)=>{if(!value)throw Error(message)};
 const until=async predicate=>{const deadline=Date.now()+4000;while(!predicate()){if(Date.now()>deadline)throw Error('Replacement fixture timed out');await new Promise(resolve=>setTimeout(resolve,5))}};
 async function run(name){
  assert(names.includes(name),'Unknown replacement case');await persistCurrent();await localStore.readDrafts();
  const claim=await localStore.readWechatDraft();assert(claim.ok,'Claim read failed');if(!claim.state)assert((await localStore.claimWechatDraft('合成未核对提交，不得清除')).ok,'Claim setup failed');
  const expectedClaim=JSON.stringify((await localStore.readWechatDraft()).state);
  const original={backup:localStore.saveDraft,read:localStore.readDocument,save:localStore.saveDocument,put:IDBObjectStore.prototype.put};
  const page=MoliLocalStore.normalizeDocument({...documentSnapshot(),mode:'write',markdown:name==='same empty'?'':name==='same sample'?SAMPLE:'# 点击前尚未保存的完整原稿 🧭',author:'原稿作者',digest:'原稿摘要',theme:'zen',fontSize:19,contentWidth:84});
  applyDocument(page);markSaving();clearTimeout(state.saveTimer);const expected=MoliLocalStore.normalizeDocument(documentSnapshot()),history=(await localStore.readDrafts()).drafts;
  const kind=name==='sample unsaved'||name==='same sample'?'sample':'clear',button=document.querySelector(kind==='sample'?'#sampleButton':'#clearButton');let entered=false,release,calls=0,savePromise;
  const backupGate=['new input while preserving','duplicate replacement'].includes(name);
  const readGate=name==='new input while checking';
  localStore.saveDraft=async(...args)=>{calls++;if(name==='backup throws')throw Error('synthetic storage failure');if(backupGate){entered=true;await new Promise(resolve=>release=resolve)}return original.backup(...args)};
  const other=MoliLocalStore.createShared(()=>window.localStorage);
  const remote=async text=>{const saved=await other.readDocument();assert((await other.saveDocument({...saved.document,markdown:text},{baseDocument:saved.document,baseRevision:saved.revision})).ok,'Remote write failed')};
  if(name==='backup failure and retry')IDBObjectStore.prototype.put=function(value,key){if(key==='drafts')throw new DOMException('synthetic full disk','QuotaExceededError');return original.put.call(this,value,key)};
  if(readGate)localStore.readDocument=async(...args)=>{entered=true;await new Promise(resolve=>release=resolve);return original.read(...args)};
  if(name==='other page before')await remote('# 另一页已保存的新版');
  if(name==='other page after')localStore.readDocument=async(...args)=>{const seen=await original.read(...args);await remote('# 核对之后另一页保存的新版');return seen};
  if(name==='wait in-flight'){
   localStore.saveDocument=async(...args)=>{entered=true;await new Promise(resolve=>release=resolve);return original.save(...args)};
   savePromise=persistCurrent();await until(()=>entered);entered=false;
  }
  try{
   button.click();
   if(backupGate||readGate){
    await until(()=>entered);assert(markdownReplacement,'Replacement not busy');assert(document.querySelector('#clearButton').disabled&&document.querySelector('#sampleButton').disabled,'Replacement controls not busy');
    if(name==='duplicate replacement'){await replaceMarkdown('sample');button.dispatchEvent(new MouseEvent('click',{bubbles:true}))}
    else {markdownInput.value='# 等待期间保留的新输入';markdownInput.dispatchEvent(new Event('input',{bubbles:true}));clearTimeout(state.saveTimer)}
    release();
   }
   if(name==='wait in-flight'){assert(calls===0,'Snapshot did not wait for existing save');release();await savePromise;localStore.saveDocument=original.save}
   await until(()=>!markdownReplacement);clearTimeout(state.saveTimer);
   const blocked=['backup failure and retry','backup throws','new input while preserving','new input while checking','other page before'].includes(name);
   const expectedInput=['new input while preserving','new input while checking'].includes(name)?'# 等待期间保留的新输入':blocked?expected.markdown:kind==='sample'?SAMPLE:'';
   assert(markdownInput.value===expectedInput,'Wrong current input: '+name);
   let drafts=(await localStore.readDrafts()).drafts;
   if(!['backup failure and retry','backup throws','same empty','same sample'].includes(name))assert(drafts.some(d=>JSON.stringify(d.document)===JSON.stringify(expected)&&d.title.includes('前的本页版本')),'Clicked page snapshot was lost');
   if(['backup failure and retry','backup throws','same empty','same sample'].includes(name))assert(drafts.length===history.length,'Unexpected snapshot');
   if(name==='backup failure and retry'){
    IDBObjectStore.prototype.put=original.put;button.click();await until(()=>!markdownReplacement);clearTimeout(state.saveTimer);assert(markdownInput.value==='','Explicit retry did not clear');drafts=(await localStore.readDrafts()).drafts;assert(drafts.some(d=>JSON.stringify(d.document)===JSON.stringify(expected)),'Retry omitted snapshot');
   }
   localStore.readDocument=original.read;
   if(name==='other page before'){assert(saveConflict&&saveConflict.document.markdown==='# 另一页已保存的新版','Missing pre-replacement conflict');assert((await original.read()).document.markdown==='# 另一页已保存的新版','Remote document overwritten')}
   else if(name==='other page after'){const saved=await persistCurrent();assert(saved.conflict,'Late remote write was overwritten');assert((await original.read()).document.markdown==='# 核对之后另一页保存的新版','Late remote document lost')}
   else assert((await persistCurrent()).ok,'Final ordinary autosave failed');
   assert(JSON.stringify((await localStore.readWechatDraft()).state)===expectedClaim,'Unknown WeChat draft changed');assert(!document.querySelector('#clearButton').disabled&&!document.querySelector('#sampleButton').disabled,'Controls stayed busy');
   if(name==='duplicate replacement')assert(calls===1,'Duplicate snapshot');if(name==='same empty'||name==='same sample')assert(calls===0,'Unnecessary snapshot');
   return{name,passed:true,snapshotCalls:calls,drafts:drafts.length,input:markdownInput.value,unknownClaimPreserved:true,conflict:Boolean(saveConflict)};
  }finally{localStore.saveDraft=original.backup;localStore.readDocument=original.read;localStore.saveDocument=original.save;IDBObjectStore.prototype.put=original.put;if(release)release();clearTimeout(state.saveTimer)}
 }
 root.MoliMarkdownReplacementTests={names,run};
})(globalThis);
