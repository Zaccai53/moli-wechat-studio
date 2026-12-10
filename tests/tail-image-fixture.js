(function installTailImageTests() {
  'use strict';
  const names = ['ignored native paste', 'delayed native repeat', 'immediate native image', 'data URL fallback',
    'mixed paragraph stays', 'image wrapper moves', 'undecodable image', 'unsupported SVG', 'invalid base64',
    'spoofed MIME', 'ignored pending image', 'remounted editor', 'ambiguous new images', 'original text removed',
    'original image removed', 'move rejected', 'ignored public image', 'delayed public repeat', 'invalid public image',
    'late image stays unconfirmed', 'readonly skips image', 'disabled body skips image', 'supported formats', 'existing source changes', 'move microtask rejected'];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(predicate, message) {
    const deadline = Date.now() + 7000;
    while (!predicate()) { if (Date.now() > deadline) throw new Error(message); await delay(25); }
  }
  async function run(name) {
    assert(names.includes(name), `Unknown image case ${name}`);
    const images = MoliTailImageData;
    const image = { dataUrl: images.png, name: 'test.png', type: 'image/png' };
    const invalid = ['undecodable image', 'unsupported SVG', 'invalid base64', 'spoofed MIME', 'invalid public image'].includes(name);
    if (name === 'undecodable image' || name === 'invalid public image') image.dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    if (name === 'unsupported SVG' || name === 'readonly skips image' || name === 'disabled body skips image') image.dataUrl = 'data:image/svg+xml;base64,PHN2Zy8+';
    if (name === 'invalid base64') image.dataUrl = 'data:image/png;base64,abcd===';
    if (name === 'spoofed MIME') image.dataUrl = 'data:image/png;base64,PHN2Zy8+';
    const payload = { noteTitle: '荐语', note: '', insertBody: name !== 'disabled body skips image', bodyNote: '',
      titleMode: 'prefix', tailImage: image, permissionConfirmed: true, url: 'https://mp.weixin.qq.com/s/image-fixture' };
    const frame = document.querySelector('#moli-extension-host iframe');
    const request = frame.contentWindow.Function('action', 'payload', `return new Promise((resolve,reject)=>{
      const requestId='image-case-'+Math.random();
      const timer=setTimeout(()=>reject(new Error('image request timed out')),15000);
      addEventListener('message',function listener(event){
        if(event.data?.source!=='moli-host'||event.data.requestId!==requestId)return;
        clearTimeout(timer);removeEventListener('message',listener);
        event.data.ok?resolve(event.data.result):reject(new Error(event.data.error));
      });
      parent.postMessage({source:'moli-panel',requestId,action,payload},'*');
    });`);
    let body = document.querySelector('#ueditor_0 .ProseMirror');
    const log = { filePastes: 0, fetches: 0, removes: 0, errors: [] };
    const objectUrls = [];
    let record; let lateApply;
    const blobSource = file => { const url = URL.createObjectURL(file); objectUrls.push(url); return url; };
    const addImage = (file, atStart = false) => {
      const block = document.createElement('p'); block.dataset.newTail = 'true';
      const img = document.createElement('img'); img.src = blobSource(file); block.append(img);
      atStart ? body.prepend(block) : body.append(block);
    };
    addEventListener('error', event => { log.errors.push(event.message); event.preventDefault(); });
    addEventListener('unhandledrejection', event => { log.errors.push(String(event.reason)); event.preventDefault(); });
    document.querySelector('.js_reprint_biz_nickname').textContent = '';
    document.querySelector('.js_reprint_author').textContent = '';
    chrome.storage.local = {
      async get(key) { return { [key]: key === 'moliPendingNativeApply' ? record : undefined }; },
      async set(update) { if (update.moliPendingNativeApply) record = update.moliPendingNativeApply; },
      async remove(key) { if (key === 'moliPendingNativeApply') { record = undefined; log.removes += 1; } }
    };
    chrome.runtime.sendMessage = async message => {
      assert(message.type === 'MOLI_FETCH_ARTICLE', 'unexpected runtime/account operation'); log.fetches += 1;
      return { ok: true, finalUrl: payload.url, html: '<meta property="og:title" content="公开测试文章"><div id="js_content"><p>公开正文</p></div>' };
    };
    if (name === 'mixed paragraph stays') body.innerHTML = `<p>第一段</p><p>图前说明<img src="${images.png}">图后说明</p><p>末段</p>`;
    if (name === 'image wrapper moves') body.innerHTML = `<p><img src="${images.png}"></p><p>末段</p>`;
    if (name === 'existing source changes') body.innerHTML = `<p>旧内容</p><p><img src="${images.png}"></p>`;
    if (name === 'readonly skips image') document.querySelector('#js_reprint_article_tips').style.display = 'block';
    if (name === 'original image removed') {
      const old = document.createElement('img'); old.dataset.originalImage = 'true';
      old.src = blobSource(new Blob([Uint8Array.from(atob(images.png.split(',')[1]), char => char.charCodeAt(0))], { type: 'image/png' }));
      body.append(old);
    }
    const originalHtml = body.innerHTML;
    const originalTitle = document.querySelector('#title').value;
    body.addEventListener('paste', event => {
      if (!event.clipboardData.files.length) return;
      log.filePastes += 1;
      if (['data URL fallback', 'mixed paragraph stays', 'image wrapper moves', 'supported formats'].includes(name)) return;
      event.preventDefault(); const file = event.clipboardData.files[0];
      if (['ignored native paste', 'ignored pending image', 'ignored public image'].includes(name)) return;
      if (name === 'late image stays unconfirmed') { lateApply = () => addImage(file); return; }
      if (name === 'remounted editor') { const next = body.cloneNode(true); body.replaceWith(next); body = next; return; }
      if (name === 'ambiguous new images') { addImage(file); addImage(file); return; }
      if (name === 'original text removed') body.innerHTML = '';
      if (name === 'original image removed') body.querySelector('[data-original-image]').remove();
      if (name === 'delayed native repeat' || name === 'delayed public repeat') setTimeout(() => addImage(file), 250);
      else addImage(file, name === 'move rejected' || name === 'move microtask rejected');
    });
    if (name === 'move rejected') body.addEventListener('input', () => { body.querySelector('[data-new-tail]')?.remove(); });
    if (name === 'move microtask rejected') body.addEventListener('input', () => queueMicrotask(() => { body.querySelector('[data-new-tail]')?.remove(); }));
    const action = name.includes('public') ? 'IMPORT_REPOST' : 'APPLY_NATIVE_REPOST';
    let response; let error = '';
    if (name === 'ignored pending image') {
      record = { startedAt: Date.now(), payload }; document.body.append(document.createComment('pending image'));
      await until(() => !record && log.removes > 0, 'unconfirmed pending image did not stop');
      error = document.querySelector('.moli-host-notice').textContent;
      const attempts = log.filePastes; await delay(500);
      assert(log.filePastes === attempts, 'pending image replayed automatically');
    } else if (name === 'supported formats') {
      for (const [format, dataUrl] of Object.entries(images)) {
        body.innerHTML = '<p>旧内容</p>';
        response = await request(action, { ...payload, tailImage: { dataUrl, type: `image/${format}`, name: `fixture.${format}` } });
        assert(body.querySelectorAll('img').length === 1 && body.querySelector('img').naturalWidth > 0, `${format} failed to display`);
      }
    } else {
      try { response = await request(action, payload); } catch (failure) { error = failure.message; }
    }
    if (name === 'delayed native repeat' || name === 'delayed public repeat' || name === 'data URL fallback') {
      assert(response?.warnings.some(value => value.includes('确认公众号完成图片转存')), 'display was reported as completed upload');
      response = await request(action, payload);
      assert(log.filePastes === 1 && body.querySelectorAll('img').length === 1 && response.warnings.some(value => value.includes('相同尾图')), 'reapply duplicated the observed image');
    }
    if (name === 'existing source changes') {
      const node = body.querySelector('img');
      node.src = blobSource(new Blob([Uint8Array.from(atob(images.png.split(',')[1]), char => char.charCodeAt(0))], { type: 'image/png' }));
      await until(() => node.complete && node.naturalWidth > 0, 'changed preview source did not load');
      response = await request(action, payload);
      assert(log.filePastes === 0 && body.querySelectorAll('img').length === 1, 'source change lost the observed image identity');
    }
    if (name === 'late image stays unconfirmed') {
      assert(error.includes('未能确认') && lateApply, 'late paste was not treated as uncertain');
      lateApply(); await until(() => body.querySelector('img')?.naturalWidth > 0, 'late image did not appear'); await delay(500);
      assert(log.filePastes === 1 && !body.querySelector('img').dataset.moliImage, 'late image triggered replay or false identification');
    }
    const uncertain = ['ignored native paste', 'ignored pending image', 'ambiguous new images', 'original text removed',
      'original image removed', 'move rejected', 'move microtask rejected', 'ignored public image', 'late image stays unconfirmed'].includes(name);
    if (uncertain) {
      assert(error.includes('未能确认') && !response && log.filePastes === 1, `uncertain image reported success: ${error}`);
      assert(!body.dataset.moliImages, 'unconfirmed image was cached as successful');
      if (name === 'original text removed' || name === 'original image removed') assert(error.includes('原文完整'), 'original-content loss was not reported');
    } else if (invalid) {
      assert(error.includes('尾图') && !response && log.filePastes === 0 && log.fetches === 0, 'invalid file reached the editor or upstream');
      assert(body.innerHTML === originalHtml && document.querySelector('#title').value === originalTitle
        && document.querySelector('.js_reprint_recommend_title').value === '', 'invalid file partially changed the article');
    } else if (name === 'remounted editor') {
      assert(error.includes('编辑器发生变化') && !response && log.filePastes === 1, 'editor remount was ignored');
    } else if (name === 'readonly skips image' || name === 'disabled body skips image') {
      assert(response && log.filePastes === 0 && body.innerHTML === originalHtml, 'unused image blocked or changed the article');
    } else {
      assert(response && body.querySelectorAll('img').length === 1 && body.querySelector('img').naturalWidth > 0, `image was not confirmed: ${error}`);
    }
    if (name === 'mixed paragraph stays') {
      assert(body.textContent === '第一段图前说明图后说明末段', 'moving image moved unrelated paragraph text');
      assert(body.lastElementChild.tagName === 'IMG' && log.filePastes === 0, 'existing image was duplicated or left in the middle');
    }
    if (name === 'image wrapper moves') assert(body.lastElementChild.querySelector('img') && body.textContent === '末段', 'image wrapper did not move safely');
    assert(log.errors.length === 0 && !(window.saved || window.published || window.confirmedPublish), 'unexpected browser/account side effect');
    return { name, passed: true, response, error, log, imageCount: body.querySelectorAll('img').length, body: body.textContent };
  }
  window.MoliTailImageTests = { names, run };
})();
