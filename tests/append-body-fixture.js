(function installAppendBodyTests() {
  'use strict';
  const names = ['manual ignored note', 'pending ignored note', 'delayed top append', 'delayed bottom append',
    'ignored attribution', 'original text lost', 'original image lost', 'existing additions', 'readonly body',
    'remount during append', 'superseded append', 'late pending paste', 'reverted native input', 'legacy iframe append', 'plain append'];
  const payload = { noteTitle: '测试荐语', note: '正常荐语', insertBody: true, bodyNote: '测试正文增补', position: 'top', titleMode: 'prefix' };
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOfoAAAAASUVORK5CYII=';
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const count = (text, part) => String(text).split(part).length - 1;
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(predicate, message) {
    const deadline = Date.now() + 5000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(message);
      await delay(25);
    }
  }
  async function run(name) {
    assert(names.includes(name), `Unknown append case: ${name}`);
    const frame = document.querySelector('#moli-extension-host iframe');
    const request = frame.contentWindow.Function('action', 'payload', `return new Promise((resolve,reject)=>{
      const requestId='append-case-'+Math.random();
      const timer=setTimeout(()=>reject(new Error('append request timed out')),12000);
      addEventListener('message',function listener(event){
        if(event.data?.source!=='moli-host'||event.data.requestId!==requestId)return;
        clearTimeout(timer);removeEventListener('message',listener);
        event.data.ok?resolve(event.data.result):reject(new Error(event.data.error));
      });
      parent.postMessage({source:'moli-panel',requestId,action,payload},'*');
    });`);
    let body = document.querySelector('#ueditor_0 .ProseMirror');
    const original = body.innerHTML;
    const log = { htmlPastes: 0, filePastes: 0, applied: 0, fetches: 0, removed: 0 };
    let pendingRecord;
    let lateApply;
    let allowPaste = false;
    const applyPayload = { ...payload, ...(name === 'delayed bottom append' ? { position: 'bottom' } : {}) };
    chrome.storage.local = {
      async get(key) { return { [key]: key === 'moliPendingNativeApply' ? pendingRecord : undefined }; },
      async set(values) { if (values.moliPendingNativeApply) pendingRecord = values.moliPendingNativeApply; },
      async remove(key) { if (key === 'moliPendingNativeApply') { pendingRecord = undefined; log.removed += 1; } }
    };
    chrome.runtime.sendMessage = async () => { log.fetches += 1; throw new Error('No upstream allowed'); };
    if (name === 'legacy iframe append') {
      body.remove();
      const editorFrame = document.createElement('iframe'); editorFrame.id = 'ueditor_append';
      editorFrame.srcdoc = '<body><div id="legacy-editor" contenteditable="true"><p>旧内容</p></div></body>';
      const loaded = new Promise(resolve => editorFrame.addEventListener('load', resolve, { once: true }));
      document.querySelector('#edui1_iframeholder').append(editorFrame); await loaded;
      body = editorFrame.contentDocument.querySelector('#legacy-editor');
    }
    if (name === 'original image lost') body.insertAdjacentHTML('beforeend', `<img src="${image}">`);
    if (name === 'readonly body') document.querySelector('#js_reprint_article_tips').style.display = 'block';
    if (name === 'existing additions') await request('APPLY_NATIVE_REPOST', applyPayload);
    const onPaste = event => {
      if (event.clipboardData?.files.length) { log.filePastes += 1; return; }
      log.htmlPastes += 1;
      const text = event.clipboardData.getData('text/plain');
      const html = event.clipboardData.getData('text/html');
      if (name === 'manual ignored note' || name === 'pending ignored note' || name === 'superseded append' || name === 'existing additions') event.preventDefault();
      if (name === 'ignored attribution' && text.includes('以下文章来源于')) event.preventDefault();
      if (name === 'original text lost') { event.preventDefault(); body.innerHTML = html; }
      if (name === 'original image lost') {
        event.preventDefault(); body.insertAdjacentHTML('afterbegin', html); body.querySelector('img').remove();
      }
      if (name === 'remount during append') {
        event.preventDefault(); const replacement = body.cloneNode(true); body.replaceWith(replacement); body = replacement;
      }
      if (['delayed top append', 'delayed bottom append', 'legacy iframe append', 'late pending paste'].includes(name) && !allowPaste) {
        event.preventDefault();
        const range = body.ownerDocument.getSelection().getRangeAt(0).cloneRange();
        const apply = () => { range.insertNode(range.createContextualFragment(html)); log.applied += 1; body.dispatchEvent(new Event('input', { bubbles: true })); };
        if (name === 'late pending paste') lateApply = apply;
        else setTimeout(apply, 250);
      }
    };
    body.addEventListener('paste', onPaste);
    if (name === 'reverted native input') body.addEventListener('input', () => { body.innerHTML = original; });
    let response;
    let error = '';
    if (name === 'pending ignored note' || name === 'late pending paste') {
      pendingRecord = { startedAt: Date.now(), payload: applyPayload };
      document.body.append(document.createComment('trigger pending append test'));
      await until(() => !pendingRecord && log.removed > 0, 'uncertain pending append did not stop');
      error = document.querySelector('.moli-host-notice').textContent;
      assert(error.includes('未能确认') && !error.includes('已自动增补完成'), 'uncertain pending append reported completion');
      const attempts = log.htmlPastes;
      // Verify no automatic replay after a debounce window or late native paste.
      if (name === 'late pending paste') { assert(lateApply, 'native paste was not held'); lateApply(); allowPaste = true; }
      await delay(500);
      assert(log.htmlPastes === attempts, 'uncertain pending append was retried automatically');
      if (name === 'late pending paste') {
        response = await request('APPLY_NATIVE_REPOST', applyPayload);
        assert(count(body.textContent, payload.bodyNote) === 1, 'manual reapply duplicated the late note');
      }
    } else if (name === 'superseded append') {
      const first = request('APPLY_NATIVE_REPOST', applyPayload);
      await until(() => log.htmlPastes > 0, 'old append did not start');
      await request('APPLY_NATIVE_REPOST', { ...applyPayload, noteTitle: '新的荐语', insertBody: false });
      response = await first;
      assert(response.message.includes('新操作替代') && log.htmlPastes === 1, 'superseded operation continued appending');
      assert(document.querySelector('.js_reprint_recommend_title').value === '新的荐语', 'old operation overwrote new settings');
    } else {
      try { response = await request('APPLY_NATIVE_REPOST', applyPayload); } catch (failure) { error = failure.message; }
    }
    const failureExpected = ['manual ignored note', 'pending ignored note', 'ignored attribution', 'original text lost', 'original image lost', 'remount during append', 'reverted native input'].includes(name);
    if (failureExpected) {
      assert(/未能确认|编辑器发生变化/.test(error), `missing append error: ${error}`);
      assert(!response && log.filePastes === 0, 'uncertain append continued into later work');
      if (['manual ignored note', 'pending ignored note', 'reverted native input'].includes(name)) assert(body.innerHTML === original && log.htmlPastes === 1, 'ignored append changed the original or was replayed');
      if (name === 'original text lost' || name === 'original image lost') assert(error.includes('原文完整'), 'original-content loss was not reported');
      if (name === 'ignored attribution') assert(count(body.textContent, payload.bodyNote) === 1 && !body.textContent.includes('以下文章来源于'), 'attribution failure corrupted the preceding note');
    } else if (name === 'readonly body') {
      assert(body.innerHTML === original && log.htmlPastes === 0 && response.warnings.some(value => value.includes('未授予正文修改')), 'readonly body was modified');
    } else if (name !== 'superseded append') {
      assert(response && count(body.textContent, payload.bodyNote) === 1 && count(body.textContent, '以下文章来源于') === 1 && body.textContent.includes('旧内容'), 'successful append was missing or duplicated');
      if (name === 'existing additions') assert(log.htmlPastes === 0, 'existing additions were pasted again');
      if (name === 'delayed bottom append') assert(body.textContent.endsWith(payload.bodyNote), 'bottom append changed position');
    }
    assert(log.fetches === 0 && !(window.saved || window.published || window.confirmedPublish), 'append touched an account operation');
    return { name, passed: true, response, error, log, body: body.textContent };
  }
  window.MoliAppendBodyTests = { names, run };
})();
