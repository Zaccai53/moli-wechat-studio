(function expose(root){
 'use strict';
 const names=['states and completion','stale selection','read-only inspection','keyboard and empty'];
 const assert=(value,message)=>{if(!value)throw Error(message)};
 function image(state,alt='夹具图片'){
  const node=document.createElement('img'),value={complete:state!=='pending',width:state==='loaded'?1:0,height:state==='loaded'?1:0};
  node.src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2Z0YAAAAASUVORK5CYII=';node.alt=alt;
  for(const [key,get]of Object.entries({complete:()=>value.complete,naturalWidth:()=>value.width,naturalHeight:()=>value.height}))Object.defineProperty(node,key,{get,configurable:true});
  articleContent.append(node);return{node,value};
 }
 const rows=()=>[...document.querySelectorAll('#imageInspectionList [data-image-index]')];
 const stored=async()=>{const r=await localStore.exportData();return JSON.stringify({ok:r.ok,values:r.data?.values,records:r.data?.records})};
 async function run(name){
  if(!names.includes(name))throw Error('Unknown image inspection fixture');
  const initial=documentSnapshot();
  try{
   applyDocument({...initial,mode:'write',markdown:'# 图片夹具\n\n原文保留。'});
   if(name==='keyboard and empty'){
    document.querySelector('#imageInspectionButton').click();assert(document.querySelector('#imageInspectionModal').open&&rows().length===0&&!document.querySelector('#imageInspectionEmpty').hidden,'Missing empty state');document.querySelector('#imageInspectionModal').close();image('loaded');image('failed');imageInspection.refresh();document.querySelector('#imageInspectionButton').click();const first=rows()[0],last=rows()[1];first.focus();first.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));assert(document.activeElement===last,'End did not select last row');last.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true}));assert(document.activeElement===first,'Home did not select first row');
   }else{
    const a=image('loaded','相同描述'),b=image('failed','相同描述'),c=image('pending');imageInspection.refresh();document.querySelector('#imageInspectionButton').click();
    if(name==='states and completion'){
     assert(document.querySelector('#imageInspectionCount').textContent==='3 张图片 · 已加载 1 · 未能加载 1 · 加载中 1','Wrong initial states');const row=rows()[2];row.focus();c.value.complete=true;c.value.width=280;c.value.height=100;c.node.dispatchEvent(new Event('load'));assert(rows()[2]===row&&document.activeElement===row,'Load replaced focused row');assert(row.textContent.includes('已加载 · 280 × 100'),'Completion did not update row');
    }
    if(name==='stale selection'){
     const old=[...rows()];b.node.alt='变化后的描述';old[1].click();assert(!document.querySelector('#imageInspectionModal').open,'Changed image selection stayed valid');assert(document.querySelector('#imageInspectionStatus').textContent.includes('重新打开'),'Missing invalidation status');document.querySelector('#imageInspectionButton').click();applyDocument({...documentSnapshot(),markdown:'# 新稿\n\n没有旧图片。'});a.value.complete=true;a.value.width=0;a.node.dispatchEvent(new Event('error'));assert(document.querySelector('#imageInspectionCount').textContent.startsWith('0 张图片'),'Old listener updated new counts');assert(rows().length===0&&!document.querySelector('#imageInspectionModal').open,'Old list survived render');
    }
    if(name==='read-only inspection'){
     const before={body:articleContent.innerHTML,copy:MoliArticleExport.capture(articleContent).html,document:JSON.stringify(documentSnapshot()),stored:await stored(),claim:JSON.stringify((await localStore.readWechatDraft()).state)};
     rows()[1].click();imageInspection.refresh();const after={body:articleContent.innerHTML,copy:MoliArticleExport.capture(articleContent).html,document:JSON.stringify(documentSnapshot()),stored:await stored(),claim:JSON.stringify((await localStore.readWechatDraft()).state)};
     assert(JSON.stringify(before)===JSON.stringify(after),'Inspection changed body, output, model or storage');
    }
   }
   return{name,passed:true};
  }finally{if(document.querySelector('#imageInspectionModal').open)document.querySelector('#imageInspectionModal').close();applyDocument(initial)}
 }
 root.MoliImageInspectionTests={names,run};
})(globalThis);
