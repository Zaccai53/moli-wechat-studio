(function expose(root){
 'use strict';
 const names=['preview cancellation','history roundtrip','failed retry','pending read cancellation'];
 const assert=(value,message)=>{if(!value)throw Error(message)};
 const wait=async predicate=>{for(let i=0;i<200;i++){if(await predicate())return;await new Promise(r=>setTimeout(r,10))}throw Error('Backup picker fixture timed out')};
 const documentValue=changes=>MoliLocalStore.normalizeDocument({version:1,mode:'write',markdown:'# 备份当前',author:'作者',...changes});
 const history=documentValue({mode:'repost',markdown:'# 隐藏原稿',importedHtml:'<p>历史转载</p><img src="https://example.invalid/tail.png" alt="尾图">',importedMeta:{title:'原文标题',author:'原作者',digest:'原摘要',sourceUrl:'https://mp.weixin.qq.com/s/fixture'},author:'署名',digest:'摘要',insertContent:'完整编者按',position:'bottom',theme:'zen',fontSize:19});
 const backup=()=>({format:'moli-local-backup',version:2,currentPage:documentValue(),records:{drafts:JSON.stringify([{id:'history',title:'待找回历史',savedAt:'2026-12-12T11:00:00Z',document:history}])}});
 async function open(){const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(backup())],'synthetic-history.json',{type:'application/json'}));const input=document.querySelector('#backupHistoryFileInput');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));await wait(()=>document.querySelector('#backupDraftStatus').textContent.startsWith('找到'))}
 function choose(){const select=document.querySelector('#backupDraftSelect');select.value='history-0';select.dispatchEvent(new Event('change',{bubbles:true}))}
 async function run(name){
  if(!names.includes(name))throw Error('Unknown backup draft fixture');const initial=MoliLocalStore.normalizeDocument(documentSnapshot()),originalSave=localStore.saveDraft,originalFileApi=window.MoliTextFile;
  try{
   await localStore.readDrafts();const beforePage=JSON.stringify(MoliLocalStore.normalizeDocument(documentSnapshot())),beforeClaim=JSON.stringify((await localStore.readWechatDraft()).state),before=JSON.stringify((await localStore.exportData()).data.records);
   if(name==='pending read cancellation'){
    let finish;window.MoliTextFile={...originalFileApi,readTextFile:()=>new Promise(resolve=>finish=resolve)};const transfer=new DataTransfer();transfer.items.add(new File(['ignored'],'waiting.json'));const input=document.querySelector('#backupHistoryFileInput');input.files=transfer.files;input.dispatchEvent(new Event('change'));await wait(()=>document.querySelector('#backupDraftModal').open);document.querySelector('#backupDraftModal').close();await wait(()=>!backupImportInFlight);applyDocument({...initial,markdown:'# 等待读取后新稿'});finish(JSON.stringify(backup()));await new Promise(r=>setTimeout(r,30));assert(!document.querySelector('#backupDraftModal').open,'Canceled read reopened');assert(markdownInput.value==='# 等待读取后新稿','Canceled read overwrote page');assert(JSON.stringify((await localStore.exportData()).data.records)===before,'Canceled read wrote records');
   }else{
    await open();assert(document.querySelector('#backupDraftSelect').value==='','Auto selected a record');choose();assert(document.querySelector('#backupDraftSource').value===history.importedHtml,'Preview source truncated');assert(!document.querySelector('#backupDraftModal img'),'Preview rendered backup images');
    if(name==='preview cancellation'){document.querySelector('#backupDraftModal').close();await wait(()=>!backupImportInFlight);assert(JSON.stringify((await localStore.exportData()).data.records)===before,'Preview or cancel wrote records')}
    else{
     const previous=(await localStore.readDrafts()).drafts.length;
     if(name==='failed retry'){let once=true;localStore.saveDraft=async(...args)=>{if(once){once=false;return{ok:false,error:'合成保存失败'}}return originalSave(...args)};document.querySelector('#confirmBackupDraft').click();await wait(()=>document.querySelector('#backupDraftStatus').textContent.includes('合成保存失败'));assert((await localStore.readDrafts()).drafts.length===previous,'Failed save appended');assert(!document.querySelector('#confirmBackupDraft').disabled,'Retry disabled')}
     document.querySelector('#confirmBackupDraft').click();document.querySelector('#confirmBackupDraft').click();await wait(()=>!backupImportInFlight);const drafts=(await localStore.readDrafts()).drafts;assert(drafts.length===Math.min(20,previous+1),'Duplicate confirm appended twice');assert(JSON.stringify(drafts[0].document)===JSON.stringify({...history,importedHtml:sanitizeImportedHtml(history.importedHtml,history.importedMeta.sourceUrl)}),'Full history document changed');
    }
    assert(JSON.stringify(MoliLocalStore.normalizeDocument(documentSnapshot()))===beforePage,'Picker replaced page');assert(JSON.stringify((await localStore.readWechatDraft()).state)===beforeClaim,'Picker changed publishing state');
   }
   return{name,passed:true};
  }finally{localStore.saveDraft=originalSave;window.MoliTextFile=originalFileApi;if(document.querySelector('#backupDraftModal').open)document.querySelector('#backupDraftModal').close();applyDocument(initial)}
 }
 root.MoliBackupDraftTests={names,run};
})(globalThis);
