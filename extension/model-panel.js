(function initModelPanel() {
  'use strict';
  const $=selector=>document.querySelector(selector);
  let config=null, generation=0, cancellations=0, noteRevision=0, formRevision=0, active=null, candidate=null, noteUserEdited=false, lastAutoSource=null;
  let connectionBusy=false, connectionStale=false, connectionLoaded=false, connectionEpoch=0, keyRevision=0;
  const status=(message,error=false)=>{const node=$('#modelStatus');node.textContent=message;node.dataset.error=String(error);};
  const fields={endpoint:'modelEndpoint',model:'modelName',protocol:'modelProtocol',auth:'modelAuth',headers:'modelHeaders',extra:'modelExtra',template:'modelTemplate',responsePath:'modelResponsePath'};
  async function message(type,payload={}) {
    if (!globalThis.chrome?.runtime?.sendMessage) throw Error('请在 Chrome 扩展的墨流面板中配置模型');
    const response=await chrome.runtime.sendMessage({type,...payload});
    if (!response?.ok) throw Object.assign(Error(response?.error || '模型操作失败'),{code:response?.errorCode});
    return response;
  }
  function readForm() {
    return {...Object.fromEntries(Object.entries(fields).map(([key,id])=>[key,$(`#${id}`).value])),apiKey:$('#modelKey').value,auto:$('#modelAuto').checked};
  }
  const version=()=>config?.revision ?? null;
  function showConnection() {
    let address='';
    try{const url=MoliModelApi.endpoint(config);address=url.origin+url.pathname;}catch{}
    $('#modelConnectionBadge').textContent=config?(connectionStale?'需重新载入 · ':'已保存 · ')+(config.model || '自定义接口'):(connectionStale?'需重新载入':'未配置');
    $('#modelSavedConnection').textContent=config?`本面板载入：${config.model || '自定义接口'} · ${address}${connectionStale?'（已过期）':''}`:(connectionStale?'已保存连接发生变化，请载入后确认。':'本面板尚未载入模型连接。');
  }
  function connectionButtons() {
    for(const id of ['saveModel','loadModel','clearModel','testModel'])$('#'+id).disabled=connectionBusy || !connectionLoaded;
    $('#generateNote').disabled=connectionBusy || !connectionLoaded || Boolean(active);
  }
  function connectionError(error) {
    if(['connection_changed','connection_unconfirmed'].includes(error.code)) {
      connectionStale=true;candidate=null;$('#noteCandidate').hidden=true;lastAutoSource=null;
      stop(error.message);showConnection();status(error.message,true);return true;
    }
    status(error.message || '模型连接操作失败',true);return false;
  }
  async function confirmConnection(expectedRevision) {
    const current=(await message('MOLI_MODEL_GET')).config;
    if((current?.revision ?? null)!==expectedRevision)throw Object.assign(Error('模型连接已改变，当前输入已保留；请载入已保存连接后再操作。'),{code:'connection_changed'});
  }
  async function connectionAction(kind,job) {
    await ready;
    if(connectionBusy)return;
    if(connectionStale && kind!=='load'){status('连接已过期，请先载入已保存连接；当前输入尚未提交。',true);return;}
    connectionBusy=true;connectionEpoch+=1;
    if(kind!=='test') {stop('正在更新模型连接，旧的生成等待已取消。');candidate=null;$('#noteCandidate').hidden=true;lastAutoSource=null;}
    connectionButtons();
    try{await job();}catch(error){connectionError(error);}finally{connectionBusy=false;connectionButtons();}
  }
  function fillForm(value) {
    const defaults={endpoint:'',model:'',protocol:'chat',auth:'bearer',headers:'{}',extra:'{}',template:'{"model":"{{model}}","prompt":"{{prompt}}"}',responsePath:'/text'};
    for(const [key,id] of Object.entries(fields)) $(`#${id}`).value=value?.[key] ?? defaults[key];
    $('#modelAuto').checked=value?.auto ?? true;
    $('#modelKey').value='';
    $('#modelKey').placeholder=value?.hasKey?'已保存；留空保留原密钥':'首次填写，保存后不回显';
    $('#customModelFields').hidden=$('#modelProtocol').value!=='custom';
    showConnection();
  }
  function stop(messageText='已取消等待，当前荐语保留；已发出的请求可能仍计费。') {
    generation+=1;cancellations+=1;active=null;$('#generateNote').disabled=connectionBusy || !connectionLoaded;$('#cancelGenerate').hidden=true;status(messageText);
  }
  $('#modelSettings').addEventListener('input',()=>{formRevision+=1;});
  $('#modelKey').addEventListener('input',()=>{keyRevision+=1;});
  $('#modelProtocol').addEventListener('change',()=>{
    $('#customModelFields').hidden=$('#modelProtocol').value!=='custom';
    $('#modelAuth').value={messages:'x-api-key',gemini:'x-goog-api-key'}[$('#modelProtocol').value] || 'bearer';
  });
  $('#saveModel').addEventListener('click',()=>connectionAction('save',async()=>{
    const input=MoliModelApi.validate(readForm()),submitted=formRevision,keySubmitted=keyRevision,expectedRevision=version();
    const url=MoliModelApi.endpoint(input),origin=`${url.protocol}//${url.hostname}/*`;
    if (!globalThis.chrome?.permissions?.request || !await chrome.permissions.request({origins:[origin]})) throw Error('接口访问未获授权，原连接保留');
    const saved=await message('MOLI_MODEL_SAVE',{config:input,expectedRevision});
    config=saved.config;connectionStale=false;
    if(formRevision===submitted)fillForm(config);
    else {if(keyRevision===keySubmitted)$('#modelKey').value='';showConnection();}
    status(formRevision===submitted?'连接已保存。可测试已保存连接，或生成荐语。':'提交的连接已保存；等待期间的后续输入仍在，尚未保存。');
  }));
  $('#loadModel').addEventListener('click',()=>connectionAction('load',async()=>{
    const submitted=formRevision;
    config=(await message('MOLI_MODEL_GET')).config;connectionStale=false;
    if(formRevision===submitted)fillForm(config);else showConnection();
    status(formRevision===submitted?'已载入最新保存的连接。':'已载入保存的连接信息；读取期间的新输入已保留，尚未保存。');
  }));
  $('#testModel').addEventListener('click',()=>connectionAction('test',async()=>{
    status('正在测试本面板已载入的连接…');
    await message('MOLI_MODEL_TEST',{expectedRevision:version()});
    await confirmConnection(version());status('连接成功，模型已返回文字。');
  }));
  $('#clearModel').addEventListener('click',()=>connectionAction('clear',async()=>{
    const submitted=formRevision;
    await message('MOLI_MODEL_CLEAR',{expectedRevision:version()});config=null;connectionStale=false;
    if(formRevision===submitted)fillForm(null);else showConnection();
    status(formRevision===submitted?'已删除模型连接和密钥。':'已删除保存的连接；等待期间的新输入保留为未保存草稿。');
  }));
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
  async function confirmNativeSource(article) {
    let current;
    try { current=await request('GET_REPOST_ARTICLE'); }
    catch { throw Object.assign(Error('无法确认当前转载原文，本次等待已停止；当前荐语保留，请确认原文后重新操作。'),{code:'article_unconfirmed'}); }
    if(current?.text!==article.text || current?.title!==article.title) {
      throw Object.assign(Error('转载原文已改变，本次等待已停止；当前荐语保留，请确认原文后重新操作。'),{code:'article_changed'});
    }
  }
  async function generate({automatic=false}={}) {
    await ready;
    if(connectionBusy || connectionStale){status('请等待连接操作完成，或载入已保存连接后再生成。',true);return false;}
    if(!config){$('#modelSettings').open=true;status('请先保存模型接口、模型名称和密钥。',true);return false;}
    if(automatic && noteUserEdited){status('当前荐语已手动修改，自动生成已跳过；可点击生成按钮重新生成。');return false;}
    const url=$('#repostUrl').value,pasted=$('#modelArticle').value;
    if(active?.url===url && active?.pasted===pasted)return active.promise;
    const id=++generation,revision=noteRevision,connectionRevision=version();
    $('#generateNote').disabled=true;$('#cancelGenerate').hidden=false;candidate=null;$('#noteCandidate').hidden=true;
    const promise=(async()=>{
      try{
        status('正在读取原文…');const article=await source();
        if(id!==generation)return false;
        await confirmConnection(connectionRevision);
        if(id!==generation)return false;
        const sourceKey=JSON.stringify({title:article.title,text:article.text});
        if(automatic && sourceKey===lastAutoSource)return true;
        status('正在根据文章生成荐语…');let result,requestError;
        try { result=await message('MOLI_MODEL_GENERATE',{article:{title:article.title,text:article.text},expectedRevision:connectionRevision}); }
        catch(error) {
          if(['connection_changed','connection_unconfirmed'].includes(error.code))throw error;
          requestError=error;
        }
        if(id!==generation || url!==$('#repostUrl').value || pasted!==$('#modelArticle').value)return false;
        // A provider failure may use the current note only while the native
        // article is still the one that started this action.
        if(article.kind==='native')await confirmNativeSource(article);
        if(requestError)throw requestError;
        await confirmConnection(connectionRevision);
        if(id!==generation)return false;
        if(result.revision!==connectionRevision)throw Object.assign(Error('模型连接版本无法确认，请载入已保存连接后重试。'),{code:'connection_unconfirmed'});
        if(typeof result.text!=='string' || !result.text.trim() || result.text.length>120)throw Error('模型没有返回有效的 120 字以内荐语');
        if(revision!==noteRevision){candidate={text:result.text,url,pasted,article,connectionRevision};$('#candidateText').textContent=result.text;$('#noteCandidate').hidden=false;status('生成完成，已保留你修改的荐语。');return false;}
        useText(result.text);lastAutoSource=sourceKey;return true;
      }catch(error){
        if(id===generation) {
          if(['article_changed','article_unconfirmed'].includes(error.code)){stop(error.message);status(error.message,true);}
          else connectionError(error);
        }
        return false;
      }
      finally{if(id===generation){active=null;$('#generateNote').disabled=connectionBusy || !connectionLoaded;$('#cancelGenerate').hidden=true;}}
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
    try{await confirmConnection(saved.connectionRevision);if(candidate===saved)useText(saved.text);}
    catch(error){connectionError(error);}
  });
  const initialFormRevision=formRevision,initialEpoch=connectionEpoch;
  const ready=message('MOLI_MODEL_GET').then(result=>{
    if(initialEpoch!==connectionEpoch)return;
    config=result.config;
    if(formRevision===initialFormRevision)fillForm(config);else showConnection();
  }).catch(()=>{status('模型连接尚未读取，可载入重试；原有转载操作可继续。');})
    .finally(()=>{connectionLoaded=true;connectionButtons();});
  connectionButtons();
  window.MoliModelPanel={
    generate,
    async beforeRepostAction(){
      await ready;
      if(connectionBusy || connectionStale){status('模型连接尚未就绪，请完成连接操作后重试。',true);return {proceed:false};}
      try{await confirmConnection(version());}
      catch(error){if(!config && error.code!=='connection_changed')return {proceed:true};connectionError(error);return {proceed:false};}
      if(!config?.auto || noteUserEdited)return {proceed:true};
      const before=cancellations;
      const generated=await generate({automatic:true});
      return {proceed:before===cancellations,warning:!generated};
    }
  };
})();
