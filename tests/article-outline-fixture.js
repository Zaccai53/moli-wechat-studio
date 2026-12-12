(function expose(root){
 const names=['document headings','render invalidation','renamed target','hidden repost headings','empty document','read-only navigation'];
 const assert=(value,message)=>{if(!value)throw Error(message)};
 async function run(name){
  assert(names.includes(name),'Unknown outline fixture');await persistCurrent();
  const page=MoliLocalStore.normalizeDocument({...documentSnapshot(),mode:'write',markdown:'# 文档标题\n\n## 重名标题\n\n第一段。\n\n## 重名标题\n\n第二段。\n\n### 深一层 🧭\n\n```md\n## 代码中的假标题\n```'});
  if(name==='empty document')page.markdown='# 只有文章标题\n\n没有正文标题。';
  if(name==='hidden repost headings')Object.assign(page,{mode:'repost',importedHtml:'<h2 style="display:none">隐藏</h2><section style="display:none"><h3>祖先隐藏</h3></section><h4 style="display:none">不可见</h4><h6>可见的六级标题 🧭</h6>',importedMeta:{title:'合成转载',sourceUrl:'https://mp.weixin.qq.com/s/synthetic'}});
  applyDocument(page);markSaving();clearTimeout(state.saveTimer);
  const before={source:MoliLocalStore.normalizeDocument(documentSnapshot()),body:articleContent.innerHTML,stored:await localStore.exportData()};
  assert(before.stored.ok,'Storage baseline failed');
  document.querySelector('#outlineButton').click();
  const dialog=document.querySelector('#outlineModal'),list=document.querySelector('#outlineList'),rows=()=>[...list.querySelectorAll('[data-outline-index]')],labels=()=>rows().map(b=>b.querySelector('.outline-label').textContent);
  try{
   assert(dialog.open,'Outline did not open');
   if(name==='document headings'){
    assert(JSON.stringify(labels())===JSON.stringify(['重名标题','重名标题','深一层 🧭']),'Wrong document outline');
    const nodes=[...articleContent.querySelectorAll('h2')];let selected=null;nodes.forEach((n,i)=>{n.scrollIntoView=()=>{selected=i}});rows()[1].click();assert(selected===1&&!dialog.open,'Duplicate heading jumped to wrong node');
   }
   if(name==='render invalidation'){
    const old=rows()[0];applyDocument({...page,markdown:'# 新文\n\n## 重新渲染的新标题'});assert(!dialog.open,'Old outline stayed open');assert(document.querySelector('#outlineButton').getAttribute('aria-expanded')==='false','Closed outline retained expanded state');old.click();assert(!dialog.open,'Detached old button reopened/jumped');document.querySelector('#outlineButton').click();assert(JSON.stringify(labels())===JSON.stringify(['重新渲染的新标题']),'Reopen retained old labels');
   }
   if(name==='renamed target'){
    articleContent.querySelector('h2').textContent='列表打开后更新的标题';rows()[0].click();assert(dialog.open,'Stale row jumped immediately');assert(labels()[0]==='列表打开后更新的标题','Stale list not refreshed');assert(document.activeElement===document.querySelector('#outlineTop'),'Stale selection did not offer a stable focus');
   }
   if(name==='hidden repost headings')assert(JSON.stringify(labels())===JSON.stringify(['可见的六级标题 🧭']),'Hidden/repost headings incorrect');
   if(name==='empty document'){assert(rows().length===0&&!document.querySelector('#outlineEmpty').hidden,'Empty outline misleading');document.querySelector('#outlineTop').click();assert(!dialog.open&&document.activeElement===articlePreview,'Top action did not return to preview')}
   if(name==='read-only navigation'){rows()[0].click();document.querySelector('#outlineButton').click();document.querySelector('#outlineTop').click();assert(JSON.stringify(MoliLocalStore.normalizeDocument(documentSnapshot()))===JSON.stringify(before.source),'Navigation changed source');assert(articleContent.innerHTML===before.body,'Navigation added body attributes or elements');const stored=await localStore.exportData();assert(stored.ok&&JSON.stringify({records:stored.data.records,values:stored.data.values})===JSON.stringify({records:before.stored.data.records,values:before.stored.data.values}),'Navigation changed local records')}
   return{name,passed:true,labels:labels(),navigationSideEffectsChecked:name==='read-only navigation'};
  }finally{if(dialog.open)dialog.close();render();clearTimeout(state.saveTimer)}
 }
 root.MoliArticleOutlineTests={names,run};
})(globalThis);
