(function expose(root){
 'use strict';
 const names=['wide and fitting','nested structure','readonly preview','clean output'];
 const assert=(value,message)=>{if(!value)throw Error(message)};
 const source='# 表格核验\n\n| 项目 | 校验值 | 末列 |\n| --- | --- | --- |\n| 甲 | '+('0123456789abcdef'.repeat(4))+' | 截止2027-01-07 |';
 async function run(name){
  if(!names.includes(name))throw Error('Unknown table preview fixture');
  const initial=documentSnapshot();
  try{
   if(name==='nested structure'){
    applyDocument({...initial,mode:'repost',importedMeta:{title:'嵌套表格',sourceUrl:'https://mp.weixin.qq.com/s/synthetic'},importedHtml:'<table><caption>外层</caption><tbody><tr><td rowspan="0"><table><caption>内层</caption><tbody><tr><td colspan="2">'+('A'.repeat(100))+'</td></tr></tbody></table></td><td>末列</td></tr></tbody></table>'});
    const before=JSON.stringify(documentSnapshot()),tables=[...articleContent.querySelectorAll('table')];
    tablePreview.refresh();assert(articleContent.querySelectorAll('[data-moli-table-preview]').length===1,'Nested scroll surfaces');assert(articleContent.querySelectorAll('table').length===2,'Table count changed');assert(tables.every((node,index)=>node===articleContent.querySelectorAll('table')[index]),'Table nodes replaced');assert(articleContent.querySelector('td[rowspan="0"]')&&articleContent.querySelector('td[colspan="2"]'),'Cell span lost');assert(before===JSON.stringify(documentSnapshot()),'Nested source changed');
   }else{
    applyDocument({...initial,mode:'write',markdown:source});
    if(name==='wide and fitting'){
     let shell=articleContent.querySelector('[data-moli-table-preview]');assert(shell.scrollWidth>shell.clientWidth&&shell.tabIndex===0,'Wide table not reachable');
     applyDocument({...documentSnapshot(),markdown:'# 窄表\n\n| A | B |\n| --- | --- |\n| 1 | 2 |'});shell=articleContent.querySelector('[data-moli-table-preview]');assert(shell.scrollWidth<=shell.clientWidth+1&&!shell.hasAttribute('tabindex'),'Fitting table gained focus');
    }
    if(name==='readonly preview'){
     const before={document:JSON.stringify(documentSnapshot()),store:JSON.stringify(((value)=>({values:value.data?.values,records:value.data?.records,ok:value.ok}))(await localStore.exportData())),draft:JSON.stringify(await localStore.readWechatDraft()),text:articleContent.innerText,stats:MoliReadingStats.measure(articleContent)};
     const shell=articleContent.querySelector('[data-moli-table-preview]');shell.scrollLeft=shell.scrollWidth;tablePreview.refresh();
     assert(before.document===JSON.stringify(documentSnapshot()),'Document changed');assert(before.store===JSON.stringify(((value)=>({values:value.data?.values,records:value.data?.records,ok:value.ok}))(await localStore.exportData())),'Store changed');assert(before.draft===JSON.stringify(await localStore.readWechatDraft()),'Draft state changed');assert(before.text===articleContent.innerText,'Reading text changed');assert(JSON.stringify(before.stats)===JSON.stringify(MoliReadingStats.measure(articleContent)),'Reading count changed');
    }
    if(name==='clean output'){
     const before=JSON.stringify(documentSnapshot()),withShell=MoliArticleExport.capture(articleContent).html,text=articleContent.innerText;
     for(const shell of [...articleContent.querySelectorAll('[data-moli-table-preview]')])shell.replaceWith(...shell.childNodes);
     const withoutShell=MoliArticleExport.capture(articleContent).html;
     tablePreview.refresh();assert(withShell===withoutShell,'Scroll shell changed captured table structure or styles');assert(!/data-moli-table-preview|tabindex|可左右滚动|左右滚动查看完整/.test(withShell),'Preview UI leaked to output');assert(text===articleContent.innerText,'Plain copy text changed');assert(before===JSON.stringify(documentSnapshot()),'Export changed model');
    }
   }
   return{name,passed:true};
  }finally{applyDocument(initial)}
 }
 root.MoliTablePreviewTests={names,run};
})(globalThis);
