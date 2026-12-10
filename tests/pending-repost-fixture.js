(function installPendingRepostTests() {
  'use strict';
  const KEY = 'moliPendingNativeApply';
  const TTL = 15 * 60 * 1000;
  const names = [
    'delayed recommendation field', 'delayed body editor', 'disabled recommendation field',
    'readonly article title', 'explicit readonly article', 'manual apply while loading',
    'expired request', 'future request', 'expiry while waiting', 'new manual settings',
    'cancel stale read by import', 'recommendation remount', 'body remount stops',
    'invalid custom title', 'quota fallback', 'omitted image restored',
    'cancel stale read by markdown', 'new article search', 'delayed iframe editor'
  ];
  const payload = {
    url: 'https://mp.weixin.qq.com/s/pending-fixture', noteTitle: '测试荐语', note: '待办荐语内容',
    insertBody: true, bodyNote: '待办正文增补', position: 'top', titleMode: 'prefix', permissionConfirmed: true
  };
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const notice = () => document.querySelector('.moli-host-notice').textContent;
  const body = () => document.querySelector('#ueditor_0 .ProseMirror')
    || document.querySelector('#ueditor_pending')?.contentDocument?.querySelector('#pending-body');
  const count = (text, part) => String(text).split(part).length - 1;
  const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
  function until(predicate, message, timeout = 4000) {
    const deadline = Date.now() + timeout;
    return new Promise((resolve, reject) => {
      const check = () => {
        try {
          if (predicate()) return resolve();
          if (Date.now() >= deadline) return reject(new Error(message));
          setTimeout(check, 25);
        } catch (error) { reject(error); }
      };
      check();
    });
  }

  async function run(name) {
    assert(names.includes(name), `Unknown pending test: ${name}`);
    const originalBody = body().textContent;
    const originalTitle = document.querySelector('#title').value;
    const values = {};
    const log = { nativeGets: 0, removes: 0, sets: 0, fetches: 0, quotaErrors: 0, heldRead: false, remounts: 0 };
    const options = { holdRead: name.startsWith('cancel stale read by '), failImageStore: name === 'quota fallback' };
    let releaseRead;
    const iframe = document.querySelector('#moli-extension-host iframe');
    const request = iframe.contentWindow.Function('action', 'payload', `return new Promise((resolve,reject)=>{
      const requestId='pending-case-'+Math.random();
      const timer=setTimeout(()=>reject(new Error('pending fixture request timed out')),12000);
      addEventListener('message',function listener(event){
        if(event.data?.source!=='moli-host'||event.data.requestId!==requestId)return;
        clearTimeout(timer);removeEventListener('message',listener);
        event.data.ok?resolve(event.data.result):reject(new Error(event.data.error));
      });
      parent.postMessage({source:'moli-panel',requestId,action,payload},'*');
    });`);
    chrome.storage.local = {
      async get(key) {
        const snapshot = clone(values[key]);
        if (key === KEY) {
          log.nativeGets += 1;
          if (options.holdRead) {
            options.holdRead = false; log.heldRead = true;
            await new Promise(resolve => { releaseRead = resolve; });
          }
        }
        return { [key]: snapshot };
      },
      async set(update) {
        if (update[KEY]) {
          log.sets += 1;
          if (options.failImageStore && update[KEY].payload.tailImage) {
            log.quotaErrors += 1;
            throw new Error('Synthetic image quota');
          }
        }
        Object.assign(values, clone(update));
      },
      async remove(key) { if (key === KEY) log.removes += 1; delete values[key]; }
    };
    chrome.runtime.sendMessage = async message => {
      log.fetches += 1;
      return { ok: true, finalUrl: message.url, html: '<meta property="og:title" content="新文章">'
        + '<span id="js_name">新来源</span><div id="js_content"><p>新文章原文</p></div>' };
    };
    const restorations = [];
    const remove = selector => {
      const node = document.querySelector(selector);
      const parent = node.parentNode; const next = node.nextSibling;
      node.remove(); restorations.push(() => parent.insertBefore(node, next?.isConnected ? next : null));
    };
    const restore = () => { while (restorations.length) restorations.shift()(); };
    const nativePayload = clone(payload);
    if (name === 'invalid custom title') Object.assign(nativePayload, { titleMode: 'custom', customTitle: '' });
    if (name === 'quota fallback') nativePayload.tailImage = {
      name: 'test.png', type: 'image/png',
      dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOfoAAAAASUVORK5CYII='
    };
    const manual = name === 'manual apply while loading' || name === 'quota fallback';
    if (!manual) values[KEY] = {
      startedAt: Date.now() - (name === 'expired request' ? TTL + 1000 : name === 'future request' ? -60000 : name === 'expiry while waiting' ? TTL - 1000 : 0),
      payload: nativePayload,
      ...(name === 'omitted image restored' ? { tailImageOmitted: true } : {})
    };
    if (['delayed recommendation field', 'manual apply while loading', 'expiry while waiting', 'new manual settings', 'quota fallback', 'new article search'].includes(name)) remove('.js_reprint_recommend_title');
    if (['delayed body editor', 'explicit readonly article', 'delayed iframe editor'].includes(name)) remove('#ueditor_0 .ProseMirror');
    if (name === 'delayed iframe editor') {
      const frame = document.createElement('iframe');
      frame.id = 'ueditor_pending';
      frame.srcdoc = '<body><div id="pending-body" contenteditable="false"><p>旧内容</p></div></body>';
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      document.querySelector('#edui1_iframeholder').append(frame);
      await loaded;
    }
    if (name === 'disabled recommendation field') document.querySelector('.js_reprint_recommend_title').disabled = true;
    if (name === 'readonly article title') document.querySelector('#title').readOnly = true;
    if (name === 'explicit readonly article') document.querySelector('#js_reprint_article_tips').style.display = 'block';
    if (name === 'recommendation remount') document.querySelector('.js_reprint_recommend_title').addEventListener('input', event => {
      const replacement = event.target.cloneNode(true); replacement.value = ''; log.remounts += 1;
      event.target.replaceWith(replacement);
    }, { once: true });
    if (name === 'body remount stops') body().addEventListener('input', event => {
      log.remounts += 1; event.currentTarget.replaceWith(event.currentTarget.cloneNode(true));
    }, { once: true });
    document.body.append(document.createComment(`trigger pending case ${name}`));

    if (manual) {
      const result = await request('APPLY_NATIVE_REPOST', nativePayload);
      assert(result.pendingEditor, 'manual loading request should wait without reopening article selection');
      assert((window.repostOpened || 0) === 0, 'article selection reopened for mounted source');
    }
    if (name.startsWith('cancel stale read by ')) {
      await until(() => log.heldRead, 'initial storage read was not held');
      if (name === 'cancel stale read by import') {
        await request('IMPORT_REPOST', { url: payload.url, permissionConfirmed: true, titleMode: 'custom', customTitle: '新文章标题' });
      } else {
        await request('APPLY_MARKDOWN', { markdown: '# 新文章标题\n\n新文章原文' });
      }
      releaseRead();
      // A debounce interval is required to verify the absence of a stale write.
      await delay(500);
      assert(!values[KEY] && body().textContent.includes('新文章原文') && !body().textContent.includes(payload.bodyNote), 'cancelled read resurrected old intent');
      assert(document.querySelector('#title').value === '新文章标题', 'old intent replaced the new article title');
    } else if (name === 'new article search') {
      await until(() => notice().includes('就绪') && values[KEY], 'old request was not waiting');
      await request('SEARCH_NATIVE_REPOST', { url: 'https://mp.weixin.qq.com/s/new-selection' });
      document.querySelector('.share_article_dialog').style.display = 'none';
      restore(); await delay(500);
      assert(!values[KEY] && body().textContent === originalBody, 'new search retained old article settings');
      assert(document.querySelector('.js_reprint_recommend_title').value === '', 'old recommendation changed the new selection');
    } else if (['expired request', 'future request', 'invalid custom title'].includes(name)) {
      await until(() => !values[KEY] && log.removes > 0, 'invalid request was not cleared');
      assert(body().textContent === originalBody && document.querySelector('#title').value === originalTitle, 'invalid request changed the article');
      assert(document.querySelector('.js_reprint_recommend_title').value === '', 'invalid settings partially changed recommendations');
    } else if (name === 'explicit readonly article') {
      await until(() => !values[KEY] && document.querySelector('.js_reprint_recommend_title').value === payload.noteTitle, 'readonly recommendation was not completed');
      restore();
      assert(body().textContent === originalBody && document.querySelector('#title').value === originalTitle, 'readonly article was changed');
      assert(notice().includes('未授予正文修改权限'), 'readonly capability was not explained');
    } else if (name === 'body remount stops') {
      await until(() => !values[KEY] && log.remounts > 0, 'interrupted body request was not stopped');
      const text = body().textContent;
      await delay(500);
      assert(notice().includes('编辑器发生变化'), `interruption was not reported: ${notice()}`);
      assert(body().textContent === text && text.includes(originalBody), 'interrupted body was retried or original text was lost');
    } else {
      const waiting = ['delayed recommendation field', 'delayed body editor', 'disabled recommendation field', 'readonly article title', 'manual apply while loading', 'expiry while waiting', 'new manual settings', 'quota fallback', 'delayed iframe editor'].includes(name);
      if (waiting) {
        await until(() => notice().includes('就绪') && values[KEY], 'waiting request was lost or no readiness status appeared');
        const status = await request('STATUS', {});
        assert(status.nativeRepostEditorReady === false && status.nativeRepostReadOnly === false, 'loading was confused with read-only permission');
        assert(document.querySelector('.js_reprint_recommend_content').textContent === '', 'recommendation was written before all editors were ready');
        if (name === 'delayed recommendation field') {
          const reads = log.nativeGets;
          document.querySelector('.moli-host-notice').textContent += ' '; // Own status changes must not create retry loops.
          await delay(500);
          assert(log.nativeGets === reads, 'extension feedback caused a pending-read loop');
        }
        if (name === 'expiry while waiting') {
          await until(() => !values[KEY], 'waiting intent did not expire');
          restore(); await delay(500);
          assert(body().textContent === originalBody && document.querySelector('.js_reprint_recommend_title').value === '', 'expired intent resumed after mount');
        } else {
          if (name === 'new manual settings') {
            Object.assign(nativePayload, { noteTitle: '新荐语', note: '新的荐语内容', bodyNote: '新正文增补' });
            assert((await request('APPLY_NATIVE_REPOST', nativePayload)).pendingEditor, 'new settings were not retained');
          }
          if (name === 'disabled recommendation field') document.querySelector('.js_reprint_recommend_title').disabled = false;
          if (name === 'readonly article title') document.querySelector('#title').readOnly = false;
          if (name === 'delayed iframe editor') body().contentEditable = 'true';
          else restore();
        }
      }
      if (name !== 'expiry while waiting') {
        await until(() => !values[KEY] && body()?.textContent.includes(nativePayload.bodyNote), 'ready intent did not complete');
        assert(document.querySelector('.js_reprint_recommend_title').value === nativePayload.noteTitle, 'recommendation title was not preserved');
        assert(count(body().textContent, nativePayload.bodyNote) === 1 && count(document.querySelector('#title').value, '活动推荐 |') === 1, 'continuation duplicated content');
        if (name === 'new manual settings') assert(!body().textContent.includes(payload.bodyNote), 'old settings were applied');
        if (name === 'recommendation remount') assert(log.remounts === 1, 'recommendation remount was not exercised');
        if (name === 'quota fallback') assert(log.quotaErrors === 1 && body().querySelectorAll('img').length === 1, 'image fallback lost the in-page image');
        if (name === 'omitted image restored') assert(notice().includes('重新选择'), 'omitted navigation image was not reported');
      }
    }
    assert((window.saved || 0) === 0 && (window.published || 0) === 0 && (window.confirmedPublish || 0) === 0, 'pending continuation clicked save/publish');
    assert(log.fetches === (name === 'cancel stale read by import' ? 1 : 0), 'unexpected public import was attempted');
    return { name, passed: true, log, notice: notice() };
  }
  window.MoliPendingRepostTests = { names, run };
})();
