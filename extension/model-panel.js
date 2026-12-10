(function initModelPanel() {
  'use strict';
  const $=selector=>document.querySelector(selector);
  let config=null, generation=0, cancellations=0, noteRevision=0, formRevision=0, active=null, candidate=null, noteUserEdited=false, lastAutoSource=null;
  const status=(message,error=false)=>{const node=$('#modelStatus');node.textContent=message;node.dataset.error=String(error);};
  const fields={endpoint:'modelEndpoint',model:'modelName',protocol:'modelProtocol',auth:'modelAuth',headers:'modelHeaders',extra:'modelExtra',template:'modelTemplate',responsePath:'modelResponsePath'};
  async function message(type,payload={}) {
    if (!globalThis.chrome?.runtime?.sendMessage) throw Error('请在 Chrome 扩展的墨流面板中配置模型');
    const response=await chrome.runtime.sendMessage({type,...payload});
    if (!response?.ok) throw Error(response?.error || '模型操作失败');
    return response;
  }
  function readForm() {
    return {...Object.fromEntries(Object.entries(fields).map(([key,id])=>[key,$(`#${id}`).value])),apiKey:$('#modelKey').value,auto:$('#modelAuto').checked};
  }
  function fillForm(value) {
    const defaults={endpoint:'',model:'',protocol:'chat',auth:'bearer',headers:'{}',extra:'{}',template:'{"model":"{{model}}","prompt":"{{prompt}}"}',responsePath:'/text'};
    for(const [key,id] of Object.entries(fields)) $(`#${id}`).value=value?.[key] ?? defaults[key];
    $('#modelAuto').checked=value?.auto ?? true;
    $('#modelKey').value='';
    $('#modelKey').placeholder=value?.hasKey?'已保存；留空保留原密钥':'首次填写，保存后不回显';
    $('#customModelFields').hidden=$('#modelProtocol').value!=='custom';
    $('#modelConnectionBadge').textContent=value?'已保存 · '+(value.model || '自定义接口'):'未配置';
  }
  function stop(messageText='已取消等待，当前荐语保留；已发出的请求可能仍计费。') {
    generation+=1;cancellations+=1;active=null;$('#generateNote').disabled=false;$('#cancelGenerate').hidden=true;status(messageText);
  }
  $('#modelSettings').addEventListener('input',()=>{formRevision+=1;});
  $('#modelProtocol').addEventListener('change',()=>{
    $('#customModelFields').hidden=$('#modelProtocol').value!=='custom';
    $('#modelAuth').value={messages:'x-api-key',gemini:'x-goog-api-key'}[$('#modelProtocol').value] || 'bearer';
  });
  $('#saveModel').addEventListener('click',async()=>{
    const button=$('#saveModel');button.disabled=true;
    try {
      const input=MoliModelApi.validate(readForm());
      const url=MoliModelApi.endpoint(input),origin=`${url.protocol}//${url.hostname}/*`;
      if (!globalThis.chrome?.permissions?.request || !await chrome.permissions.request({origins:[origin]})) throw Error('接口访问未获授权，原连接保留');
      const saved=await message('MOLI_MODEL_SAVE',{config:input});
      config=saved.config;lastAutoSource=null;formRevision+=1;stop('连接已保存。可点击“测试已保存连接”，或直接生成荐语。');fillForm(config);
    } catch(error){status(error.message || '保存连接失败',true);} finally{button.disabled=false;}
  });
  $('#testModel').addEventListener('click',async()=>{
    const button=$('#testModel');button.disabled=true;status('正在测试已保存连接…');
    try{await message('MOLI_MODEL_TEST');status('连接成功，模型已返回文字。');}
    catch(error){status(error.message || '连接测试失败',true);}finally{button.disabled=false;}
  });
  $('#clearModel').addEventListener('click',async()=>{
    try{await message('MOLI_MODEL_CLEAR');config=null;formRevision+=1;stop('已删除模型连接和密钥。');fillForm(null);}
    catch(error){status(error.message || '删除连接失败',true);}
  });
  $('#note').addEventListener('input',()=>{noteRevision+=1;noteUserEdited=true;candidate=null;$('#noteCandidate').hidden=true;});
  $('#repostUrl').addEventListener('input',()=>{if(active)stop('文章链接已改变，旧请求不会替换当前荐语。');candidate=null;$('#noteCandidate').hidden=true;});
  $('#modelArticle').addEventListener('input',()=>{if(active)stop('文章内容已改变，旧请求不会替换当前荐语。');candidate=null;$('#noteCandidate').hidden=true;});
  function useText(text) {
    $('#note').value=text;noteRevision+=1;noteUserEdited=false;
    // Generated text belongs to this article, never the cross-article default.
    editedSettings.add('note');pendingSettings.delete('note');
    candidate=null;$('#noteCandidate').hidden=true;
    status('荐语已填入，可继续修改；生成结果不会自动保存为默认荐语。');
  }
  async function source() {
    const pasted=$('#modelArticle').value.trim();
    if(pasted)return {title:$('#customTitle').value,text:pasted,kind:'pasted'};
    const url=$('#repostUrl').value.trim();
    if(url){
      const result=await message('MOLI_FETCH_ARTICLE',{url});
      const doc=MoliArticleHtml.parseInertHtml(result.html),body=doc.querySelector('#js_content');
      if(!body?.textContent?.trim())throw Error('未读到文章文字；可在“文章内容”中粘贴正文');
      body.querySelectorAll('script,style,noscript').forEach(node=>node.remove());
      return {title:doc.querySelector('meta[property="og:title"]')?.content || doc.querySelector('#activity-name,h1')?.textContent || '',text:body.textContent.trim(),kind:'url'};
    }
    const result=await request('GET_REPOST_ARTICLE');
    if(!result.text?.trim())throw Error('请先选择转载原文、填写原文链接，或粘贴文章内容');
    return {...result,kind:'native'};
  }
  async function generate({automatic=false}={}) {
    await ready;
    if(!config){$('#modelSettings').open=true;status('请先保存模型接口、模型名称和密钥。',true);return false;}
    if(automatic && noteUserEdited){status('当前荐语已手动修改，自动生成已跳过；可点击生成按钮重新生成。');return false;}
    const url=$('#repostUrl').value,pasted=$('#modelArticle').value;
    if(active?.url===url && active?.pasted===pasted)return active.promise;
    const id=++generation,revision=noteRevision;
    $('#generateNote').disabled=true;$('#cancelGenerate').hidden=false;candidate=null;$('#noteCandidate').hidden=true;
    const promise=(async()=>{
      try{
        status('正在读取原文…');const article=await source();
        if(id!==generation)return false;
        const sourceKey=JSON.stringify({title:article.title,text:article.text});
        if(automatic && sourceKey===lastAutoSource)return true;
        status('正在根据文章生成荐语…');const result=await message('MOLI_MODEL_GENERATE',{article:{title:article.title,text:article.text}});
        if(id!==generation || url!==$('#repostUrl').value || pasted!==$('#modelArticle').value)return false;
        if(article.kind==='native'){
          const current=await request('GET_REPOST_ARTICLE');
          if(current.text!==article.text || current.title!==article.title){status('转载原文已改变，旧结果未应用。',true);return false;}
        }
        if(typeof result.text!=='string' || !result.text.trim() || result.text.length>120)throw Error('模型没有返回有效的 120 字以内荐语');
        if(revision!==noteRevision){candidate={text:result.text,url,pasted,article};$('#candidateText').textContent=result.text;$('#noteCandidate').hidden=false;status('生成完成，已保留你修改的荐语。');return false;}
        useText(result.text);lastAutoSource=sourceKey;return true;
      }catch(error){if(id===generation)status(error.message || '生成失败，当前荐语已保留',true);return false;}
      finally{if(id===generation){active=null;$('#generateNote').disabled=false;$('#cancelGenerate').hidden=true;}}
    })();active={id,url,pasted,promise};return promise;
  }
  $('#generateNote').addEventListener('click',()=>generate());
  $('#cancelGenerate').addEventListener('click',()=>stop());
  $('#acceptCandidate').addEventListener('click',async()=>{
    const saved=candidate;if(!saved || saved.url!==$('#repostUrl').value || saved.pasted!==$('#modelArticle').value)return;
    if(saved.article.kind==='native'){
      try{const current=await request('GET_REPOST_ARTICLE');if(current.text!==saved.article.text || current.title!==saved.article.title){status('原文已改变，请重新生成。',true);return;}}
      catch{status('无法确认原文，请重新生成。',true);return;}
    }
    if(candidate===saved)useText(saved.text);
  });
  const initialFormRevision=formRevision;
  const ready=message('MOLI_MODEL_GET').then(result=>{
    config=result.config;
    if(formRevision===initialFormRevision)fillForm(config);
  }).catch(()=>{status('模型连接尚未读取，可在设置中配置；原有转载操作可继续。');});
  window.MoliModelPanel={
    generate,
    async beforeRepostAction(){
      await ready;
      if(!config?.auto || noteUserEdited)return {proceed:true};
      const before=cancellations;
      const generated=await generate({automatic:true});
      return {proceed:before===cancellations,warning:!generated};
    }
  };
})();
