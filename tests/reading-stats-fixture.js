(function expose(root){
 const names=['unicode and empty','rendered boundaries','whole article stable','unavailable segmenter','statistics read only','repost hidden footer boundary'];
 const assert=(value,message)=>{if(!value)throw Error(message)};
 async function run(name){
  assert(names.includes(name),'Unknown reading-statistics case');await persistCurrent();
  const descriptor=Object.getOwnPropertyDescriptor(Intl,'Segmenter');
  const setSource=async markdown=>{applyDocument({...documentSnapshot(),mode:'write',markdown});markSaving();assert((await persistCurrent()).ok,'Source save failed')};
  const label=()=>document.querySelector('#wordCount').textContent;
  try{
   await setSource('# 合成标题不计入正文\n\n🧭🧭');
   if(name==='unicode and empty'){
    assert(label()==='2 字 · 约 1 分钟阅读','Astral text counted as UTF16');await setSource('# 标题\n\ncafé cafe\u0301');assert(label()==='8 字 · 约 1 分钟阅读','Canonical accent mismatch');await setSource('# 标题\n\n'+('👨‍👩‍👧‍👦'.repeat(100)));assert(label()==='100 字 · 约 1 分钟阅读','Family emoji reading time inflated');await setSource('# 只有标题');assert(label()==='0 字 · 约 0 分钟阅读','Empty body reading time nonzero');
   }
   if(name==='rendered boundaries'){await setSource('# 标题\n\n🇨\n\n🇳');assert(label()==='2 字 · 约 1 分钟阅读','Paragraph boundaries joined a flag');await setSource('# 标题\n\n| 🇨 | 🇳 |\n|---|---|\n| e | ́ |');assert(label()==='4 字 · 约 1 分钟阅读','Table cells joined grapheme sequences')}
   if(name==='whole article stable'){
    await setSource('# 标题\n\n'+Array.from({length:20},()=>('正文🧭'.repeat(50))).join('\n\n'));const before=label();document.querySelector('.preview-stage').scrollTop=100000;document.querySelector('.theme-card[data-theme="zen"]').click();assert(label()===before&&before==='3000 字 · 约 7 分钟阅读','Scroll/theme changed whole-article count');
   }
   if(name==='unavailable segmenter'){
    Object.defineProperty(Intl,'Segmenter',{value:undefined,configurable:true,writable:true});render();assert(label()==='字数统计暂不可用','Missing capability silently approximated');markdownInput.value='# 保留编辑\n\n新正文🧭';markdownInput.dispatchEvent(new Event('input',{bubbles:true}));assert(state.markdown===markdownInput.value&&articleContent.textContent.includes('新正文'),'Missing statistics broke editing');assert((await persistCurrent()).ok,'Missing statistics broke saving');Object.defineProperty(Intl,'Segmenter',descriptor);render();assert(label()==='4 字 · 约 1 分钟阅读','Statistics did not recover after capability restored');
   }
   if(name==='statistics read only'){
    if(!(await localStore.readWechatDraft()).state)assert((await localStore.claimWechatDraft('合成已有未知提交')).ok,'Claim setup failed');
    const before={model:JSON.stringify(documentSnapshot()),body:articleContent.innerHTML,copy:MoliArticleExport.capture(articleContent).html,stored:await localStore.exportData(),claim:JSON.stringify((await localStore.readWechatDraft()).state)};for(let i=0;i<3;i++){const stats=MoliReadingStats.measure(articleContent);assert(stats.characters===2,'Read-only count incorrect');render()}
    const after=await localStore.exportData();assert(JSON.stringify(documentSnapshot())===before.model&&articleContent.innerHTML===before.body&&MoliArticleExport.capture(articleContent).html===before.copy,'Statistics changed content or clipboard/publish capture');assert(JSON.stringify({records:after.data.records,values:after.data.values})===JSON.stringify({records:before.stored.data.records,values:before.stored.data.values}),'Statistics wrote storage');assert(JSON.stringify((await localStore.readWechatDraft()).state)===before.claim,'Statistics changed existing submit state');
   }
   if(name==='repost hidden footer boundary'){
    applyDocument({...documentSnapshot(),mode:'repost',importedHtml:'<p>可见四字</p><section style="display:none">'+('隐'.repeat(4500))+'</section>',importedMeta:{title:'合成转载边界',sourceUrl:'https://mp.weixin.qq.com/s/synthetic'}});assert(document.querySelector('#writeView').hidden&&!document.querySelector('#wordCount').getClientRects().length,'Repost footer was assumed visible');assert(MoliReadingStats.measure(articleContent).characters===4,'Rendered text boundary incorrect');
   }
   return{name,passed:true,label:label(),footerHasLayout:!!document.querySelector('#wordCount').getClientRects().length,statisticOnly:name==='statistics read only'};
  }finally{if(descriptor)Object.defineProperty(Intl,'Segmenter',descriptor);clearTimeout(state.saveTimer)}
 }
 root.MoliReadingStatsTests={names,run};
})(globalThis);
