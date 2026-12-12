(function expose(root){
 'use strict';
 const names=['formatted snapshot','selection boundaries','composition and mode','native failure'];
 const assert=(value,message)=>{if(!value)throw Error(message)};
 const current=()=>MoliLocalStore.normalizeDocument(documentSnapshot());
 function select(value){const start=markdownInput.value.indexOf(value);assert(start>=0,'Missing fixture selection');markdownInput.focus();markdownInput.setSelectionRange(start,start+value.length)}
 function click(kind){document.querySelector(`[data-source-format="${kind}"]`).click()}
 async function run(name){
  if(!names.includes(name))throw Error('Unknown selection format fixture');
  const initial=current(),originalCommand=document.execCommand;
  try{
   applyDocument({...initial,mode:'write',markdown:'# 选区夹具\n\n前文 中文 🧭 后文。\n\n末段保持。'});
   if(name==='formatted snapshot'){
    select('中文 🧭');let inputs=0;const record=()=>inputs++;markdownInput.addEventListener('input',record);
    try{click('bold')}finally{markdownInput.removeEventListener('input',record)}
    assert(inputs===1,'App did not receive one input');assert(articleContent.querySelector('strong')?.textContent==='中文 🧭','Bold preview failed');assert(state.markdown===markdownInput.value,'State is stale');assert(markdownInput.value.slice(markdownInput.selectionStart,markdownInput.selectionEnd)==='中文 🧭','Selection changed');assert(document.activeElement===markdownInput,'Editor focus lost');
    assert(markdownInput.value.endsWith('后文。\n\n末段保持。'),'Surrounding source changed');assert(current().author===initial.author,'Author changed');
   }else if(name==='selection boundaries'){
    for(const [source,start,end,kind]of [['空选区',1,1,'bold'],['a*b',0,3,'italic'],['`code`',0,6,'bold'],['段一\n段二',0,5,'code']]){applyDocument({...current(),markdown:source});markdownInput.focus();markdownInput.setSelectionRange(start,end);click(kind);assert(markdownInput.value===source,'Rejected range changed source');assert(!document.querySelector('#selectionFormatStatus').textContent.startsWith('已插入'),'Rejected range reported success')}
    applyDocument({...current(),markdown:'前 a``b`c 后'});select('a``b`c');click('code');assert(articleContent.querySelector('code')?.textContent==='a``b`c','Code delimiter did not preserve literal text');
   }else if(name==='composition and mode'){
    select('中文');const before=markdownInput.value;markdownInput.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));click('bold');assert(markdownInput.value===before,'Composition was edited');markdownInput.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));document.querySelector('#repostTab').click();assert(document.querySelector('#selectionFormat').hidden,'Hidden source toolbar remained available');click('code');assert(markdownInput.value===before,'Repost changed hidden source');document.querySelector('#writeTab').click();assert(!document.querySelector('#selectionFormat').hidden,'Write toolbar did not return');
   }else{
    select('中文');const before=markdownInput.value;document.execCommand=()=>false;click('bold');assert(markdownInput.value===before,'Unsupported edit rewrote source');assert(document.querySelector('#selectionFormatStatus').textContent.includes('浏览器未完成'),'Missing unsupported notice');
   }
   return{name,passed:true};
  }finally{document.execCommand=originalCommand;applyDocument(initial)}
 }
 root.MoliSelectionFormatTests={names,run};
})(globalThis);
