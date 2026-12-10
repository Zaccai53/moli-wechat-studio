(function installNativeActionTests() {
  'use strict';

  const names = [
    'disabled save', 'hidden publish', 'aria disabled wrapper', 'transparent wrapper',
    'pointer disabled', 'disabled fieldset', 'inert wrapper', 'css disabled wrapper', 'zero size control',
    'covered control', 'extension overlay',
    'hidden first control', 'confirmed save',
    'stale save feedback', 'editor text is not feedback', 'secondary editor text is not feedback', 'save failure',
    'publish dialog', 'existing publish dialog', 'final confirmation label', 'unknown publish label', 'semantic publish dialog',
    'publish failure', 'unconfirmed publish',
    'concurrent actions', 'missing control'
  ];

  async function run(selected = names) {
    const iframe = document.querySelector('#moli-extension-host iframe');
    const request = iframe.contentWindow.Function('action', `return new Promise((resolve,reject)=>{
      const requestId='native-case-'+Math.random();
      const timer=setTimeout(()=>reject(new Error('native test timed out')),12000);
      addEventListener('message',function listener(event){
        if(event.data?.source!=='moli-host'||event.data.requestId!==requestId)return;
        clearTimeout(timer);removeEventListener('message',listener);
        event.data.ok?resolve(event.data.result):reject(new Error(event.data.error));
      });
      parent.postMessage({source:'moli-panel',requestId,action,payload:{}},'*');
    });`);
    const saved = { saved: window.saved, published: window.published, confirmedPublish: window.confirmedPublish };
    const editor = document.querySelector('#ueditor_0 .ProseMirror');
    const body = editor.innerHTML;
    const originals = new Map();
    for (const id of ['js_submit', 'js_send']) {
      const element = document.getElementById(id);
      const marker = document.createComment(`native test ${id}`);
      element.before(marker);
      originals.set(id, { marker, clone: element.cloneNode(true) });
    }
    const feedbackState = ['fixture-save-feedback', 'fixture-publish-dialog'].map(id => {
      const node = document.getElementById(id);
      return { node, hidden: node?.hidden, html: node?.innerHTML };
    });
    const assert = (value, message) => { if (!value) throw new Error(message); };
    const feedback = (text, dialog = false) => {
      const node = document.createElement('div');
      node.dataset.moliNativeTest = 'true';
      node.setAttribute('role', dialog ? 'dialog' : 'status');
      node.textContent = text;
      document.body.append(node);
      return node;
    };
    const saveConfirmed = () => { window.saved += 1; feedback('保存成功'); };
    const publishDialog = () => {
      window.published += 1;
      const node = feedback('确认发表', true);
      const confirm = document.createElement('button');
      confirm.textContent = '确认';
      confirm.onclick = () => { window.confirmedPublish += 1; };
      node.append(confirm);
    };
    const reject = async (action, pattern) => {
      let message = '';
      try { await request(action); } catch (error) { message = error.message; }
      assert(pattern.test(message), `${action} should reject, got: ${message || 'success'}`);
    };
    function reset() {
      document.querySelectorAll('[data-moli-native-test]').forEach(node => node.remove());
      for (const item of feedbackState) if (item.node) item.node.hidden = true;
      for (const [id, item] of originals) {
        document.getElementById(id)?.remove();
        const wrapper = document.createElement('span');
        wrapper.id = id;
        wrapper.innerHTML = `<button type="button">${id === 'js_submit' ? '保存为草稿' : '发表'}</button>`;
        item.marker.after(wrapper);
      }
      editor.innerHTML = body;
      window.saved = 0; window.published = 0; window.confirmedPublish = 0;
      document.querySelector('#js_submit button').onclick = saveConfirmed;
      document.querySelector('#js_send button').onclick = publishDialog;
    }
    const results = [];
    try {
      for (const name of selected) {
        reset();
        const save = document.querySelector('#js_submit button');
        const publish = document.querySelector('#js_send button');
        if (name === 'disabled save') {
          save.disabled = true;
          await reject('SAVE_DRAFT', /不可用/);
          assert(window.saved === 0 && !(await request('STATUS')).saveButton, 'disabled save was clicked or available');
        } else if (name === 'hidden publish') {
          publish.hidden = true;
          await reject('OPEN_PUBLISH', /不可见/);
          assert(window.published === 0, 'hidden publish was clicked');
        } else if (name === 'aria disabled wrapper') {
          document.querySelector('#js_submit').setAttribute('aria-disabled', 'true');
          await reject('SAVE_DRAFT', /不可用/);
          assert(window.saved === 0, 'disabled wrapper was used as fallback');
        } else if (name === 'transparent wrapper') {
          document.querySelector('#js_submit').style.opacity = '0';
          await reject('SAVE_DRAFT', /不可见/);
        } else if (name === 'pointer disabled') {
          save.style.pointerEvents = 'none';
          await reject('SAVE_DRAFT', /不可用/);
        } else if (name === 'disabled fieldset') {
          const fieldset = document.createElement('fieldset');
          fieldset.disabled = true;
          save.replaceWith(fieldset); fieldset.append(save);
          await reject('SAVE_DRAFT', /不可用/);
          assert(window.saved === 0, 'fieldset-disabled control was clicked');
        } else if (name === 'inert wrapper') {
          document.querySelector('#js_submit').inert = true;
          await reject('SAVE_DRAFT', /不可用/);
          assert(window.saved === 0, 'inert control was clicked');
        } else if (name === 'css disabled wrapper') {
          document.querySelector('#js_submit').className = 'is-disabled';
          await reject('SAVE_DRAFT', /不可用/);
        } else if (name === 'zero size control') {
          save.style.cssText = 'width:0;height:0;min-width:0;padding:0;border:0;font-size:0;overflow:hidden';
          await reject('SAVE_DRAFT', /不可见/);
        } else if (name === 'covered control' || name === 'extension overlay') {
          const overlay = document.createElement('div');
          overlay.dataset.moliNativeTest = 'true';
          overlay.style.cssText = 'position:fixed;inset:0;background:white;z-index:2147483647';
          (name === 'extension overlay' ? document.querySelector('#moli-extension-host') : document.body).append(overlay);
          if (name === 'covered control') {
            await reject('SAVE_DRAFT', /遮挡/);
            assert(window.saved === 0, 'covered native control was clicked');
          } else {
            assert((await request('SAVE_DRAFT')).confirmed && window.saved === 1, 'extension drawer blocked its own command');
          }
        } else if (name === 'hidden first control') {
          const old = save.cloneNode(true);
          old.hidden = true; old.onclick = () => { throw new Error('hidden old control was clicked'); };
          save.before(old);
          assert((await request('SAVE_DRAFT')).confirmed && window.saved === 1, 'visible control was not selected');
        } else if (name === 'confirmed save') {
          save.onclick = () => { window.saved += 1; setTimeout(() => feedback('保存成功'), 30); };
          assert((await request('SAVE_DRAFT')).confirmed && window.saved === 1, 'new save feedback was missed');
        } else if (name === 'stale save feedback') {
          feedback('保存成功'); save.onclick = () => { window.saved += 1; };
          assert((await request('SAVE_DRAFT')).confirmed === false && window.saved === 1, 'stale feedback confirmed a new save');
        } else if (name === 'editor text is not feedback') {
          editor.innerHTML = '<p role="status">保存成功</p>';
          save.onclick = () => { window.saved += 1; const node = editor.querySelector('p'); node.textContent = '保存成功，新的文章文字'; };
          assert((await request('SAVE_DRAFT')).confirmed === false, 'article content was treated as platform feedback');
        } else if (name === 'secondary editor text is not feedback') {
          const second = document.createElement('div');
          second.dataset.moliNativeTest = 'true'; second.contentEditable = 'true';
          second.innerHTML = '<p role="status">文章文字</p>'; document.body.append(second);
          save.onclick = () => { second.querySelector('p').textContent = '保存成功'; };
          assert((await request('SAVE_DRAFT')).confirmed === false, 'secondary article content was treated as feedback');
        } else if (name === 'save failure') {
          save.onclick = () => { window.saved += 1; feedback('保存失败，请重试'); };
          await reject('SAVE_DRAFT', /保存失败/);
        } else if (name === 'publish dialog') {
          assert((await request('OPEN_PUBLISH')).confirmed && window.published === 1 && window.confirmedPublish === 0, 'publish confirmation was not left to the user');
        } else if (name === 'existing publish dialog') {
          feedback('确认发表', true);
          const result = await request('OPEN_PUBLISH');
          assert(result.alreadyOpen && window.published === 0, 'existing dialog caused a duplicate click');
        } else if (name === 'final confirmation label' || name === 'unknown publish label') {
          publish.textContent = name === 'final confirmation label' ? '确认发表' : '继续';
          publish.onclick = () => { window.confirmedPublish += 1; };
          await reject('OPEN_PUBLISH', /无法确认此控件|最终发表确认/);
          assert(window.confirmedPublish === 0, 'final or unknown publish control was clicked');
        } else if (name === 'semantic publish dialog') {
          const dialog = document.createElement('dialog');
          dialog.dataset.moliNativeTest = 'true'; dialog.open = true;
          dialog.textContent = '确认发表';
          document.querySelector('#js_send').replaceWith(dialog);
          const wrapper = document.createElement('span'); wrapper.id = 'js_send';
          wrapper.append(publish); dialog.append(wrapper);
          publish.onclick = () => { window.confirmedPublish += 1; };
          assert((await request('OPEN_PUBLISH')).alreadyOpen && window.confirmedPublish === 0, 'semantic dialog final action was clicked');
        } else if (name === 'publish failure') {
          publish.onclick = () => feedback('发表失败，权限不足');
          await reject('OPEN_PUBLISH', /发表失败/);
        } else if (name === 'unconfirmed publish') {
          publish.onclick = () => { window.published += 1; };
          assert((await request('OPEN_PUBLISH')).confirmed === false && window.published === 1, 'missing dialog reported as confirmed');
        } else if (name === 'concurrent actions') {
          save.onclick = () => { window.saved += 1; setTimeout(() => feedback('保存成功'), 100); };
          const first = request('SAVE_DRAFT');
          await reject('OPEN_PUBLISH', /仍在处理中/);
          assert((await first).confirmed && window.published === 0, 'concurrent action was clicked');
        } else if (name === 'missing control') {
          document.querySelector('#js_submit').remove();
          await reject('SAVE_DRAFT', /未找到/);
        } else {
          throw new Error(`Unknown native action test: ${name}`);
        }
        results.push({ name, passed: true });
      }
      return results;
    } finally {
      document.querySelectorAll('[data-moli-native-test]').forEach(node => node.remove());
      for (const [id, item] of originals) {
        document.getElementById(id)?.remove();
        item.marker.replaceWith(item.clone);
      }
      for (const item of feedbackState) if (item.node) { item.node.hidden = item.hidden; item.node.innerHTML = item.html; }
      editor.innerHTML = body;
      Object.assign(window, saved);
    }
  }

  window.MoliNativeActionTests = { names, run };
})();
