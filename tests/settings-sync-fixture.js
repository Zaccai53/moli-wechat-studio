(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliSettingsSyncTests = factory();
})(globalThis, function buildSettingsSyncTests() {
  const names = ['different fields merge', 'old local value stays out of another patch',
    'remote defaults preserve working input', 'newer event beats an initial read',
    'new input during a slow save', 'failed save does not erase another panel',
    'clear false and image removal', 'fresh background reads persisted settings',
    'oversized image stays local', 'stale events cannot replace newer defaults'];
  const clone = value => JSON.parse(JSON.stringify(value));
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const initial = () => ({ titleMode: 'prefix', customTitle: '原默认标题', noteTitle: '编者荐语',
    note: '原默认荐语', insertBody: true, bodyNote: '', nativePosition: 'top', tailImage: null });
  const summarize = value => ({ ...value, tailImage: value.tailImage
    ? { ...value.tailImage, dataUrl: '<' + value.tailImage.dataUrl.length + ' chars>' } : null });
  async function until(predicate) {
    const end = Date.now() + 4000;
    while (!predicate()) {
      if (Date.now() > end) throw new Error('synthetic panel state did not settle');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
  function install() {
    const state = { db: { moliSettings: initial(), moliSettingsRevision: 0 }, writes: [], errors: [], notify: true, listeners: [] };
    const api = {
      state,
      async get(keys, frame) {
        const selected = Array.isArray(keys) ? keys : [keys];
        const result = Object.fromEntries(selected.filter(key => Object.hasOwn(state.db, key)).map(key => [key, clone(state.db[key])]));
        if (state.holdInitialRead && frame === state.holdInitialRead) {
          state.holdInitialRead = null;
          return new Promise(resolve => { state.releaseRead = () => resolve(result); });
        }
        return result;
      },
      async set(items) {
        if (state.failNextWrite) { state.failNextWrite = false; throw new Error('synthetic write failure'); }
        if (state.holdNextWrite) {
          state.holdNextWrite = false;
          await new Promise(resolve => { state.releaseWrite = resolve; });
        }
        const changes = {};
        for (const [key, value] of Object.entries(items)) {
          changes[key] = { oldValue: state.db[key], newValue: clone(value) };state.db[key] = clone(value);
        }
        if (items.moliSettings) state.writes.push(clone(items.moliSettings));
        if (state.notify) for (const listener of state.listeners) listener(changes, 'local');
      },
      addListener(listener) { state.listeners.push(listener); },
      async message(message) {
        assert(message.type === 'MOLI_SAVE_SETTINGS', 'unexpected runtime request');
        try {
          api.writer ||= MoliSettingsStore.createSettingsStore(api);
          return { ok: true, ...await api.writer.save(message.patch) };
        } catch (error) { return { ok: false, error: error.message }; }
      }
    };
    window.moliSettingsHarness = api;
    addEventListener('message', event => {
      if (event.data?.source !== 'moli-panel') return;
      event.source.postMessage({ source: 'moli-host', requestId: event.data.requestId, ok: true,
        result: { titleEditor: true, bodyEditor: true } }, '*');
    });
    return api;
  }
  async function run(variant, name) {
    assert(names.includes(name), 'unknown settings sync case');
    const api = install(), state = api.state;
    if (name === 'newer event beats an initial read') state.holdInitialRead = 'a';
    if (name === 'clear false and image removal') state.db.moliSettings.tailImage = { name: 'saved.png', type: 'image/png', dataUrl: 'data:image/png;base64,c3ludGhldGlj' };
    document.querySelector('#panels').innerHTML = ['a','b'].map(id =>
      '<iframe id="' + id + '" title="测试面板 ' + id + '" src="/' + variant + '/panel.html"></iframe>').join('');
    const a = document.querySelector('#a').contentWindow, b = document.querySelector('#b').contentWindow;
    const input = (w, id, value) => { const node=w.document.getElementById(id);node.value=value;node.dispatchEvent(new w.Event('input',{bubbles:true})); };
    const flush = async w => { w.clearTimeout(w.eval('persistTimer'));await w.persistSettings(); };
    try {
      await until(() => [a,b].every(w => typeof w.collectSettings === 'function') && b.collectSettings().note === initial().note);
      a.activateTab('repost');b.activateTab('repost');
      if (name === 'newer event beats an initial read') {
        input(a,'note','读取期间甲的新荐语');
        input(b,'customTitle','乙先保存的新默认标题');await flush(b);
        state.releaseRead();
        await until(() => a.eval('settingsLoadState') === 'ready');
        await flush(a);
        assert(a.collectSettings().customTitle === '乙先保存的新默认标题','an old initial read replaced a newer storage event');
        assert(state.db.moliSettings.note === '读取期间甲的新荐语' && state.db.moliSettings.customTitle === '乙先保存的新默认标题','initial restore lost a newer field');
      } else {
        await until(() => a.collectSettings().note === initial().note);
        if (name === 'different fields merge' || name === 'old local value stays out of another patch') {
          // Writes must merge even when cross-panel notifications arrive late.
          state.notify = false;
          input(a,'note','面板甲的新荐语');await flush(a);
          if (name === 'different fields merge') {
            input(b,'customTitle','面板乙的新标题');await flush(b);
            assert(state.db.moliSettings.note==='面板甲的新荐语','later title save replaced the other panel note');
            assert(state.db.moliSettings.customTitle==='面板乙的新标题','the newer title was not stored');
          } else {
            input(b,'note','面板乙最后保存的荐语');await flush(b);
            input(a,'bodyNote','面板甲的新正文');await flush(a);
            assert(a.collectSettings().note==='面板甲的新荐语','another panel replaced the local working input');
            assert(state.db.moliSettings.note==='面板乙最后保存的荐语','an unrelated field resent an older local note');
            assert(state.db.moliSettings.bodyNote==='面板甲的新正文','the body note was not stored');
          }
        } else if (name === 'remote defaults preserve working input') {
          input(a,'note','甲正在编辑的荐语');
          input(b,'note','乙保存的荐语');input(b,'customTitle','乙保存的标题');await flush(b);
          assert(a.collectSettings().note==='甲正在编辑的荐语','remote defaults replaced a local edit');
          assert(a.collectSettings().customTitle==='乙保存的标题','an untouched field did not receive newer defaults');
          await flush(a);assert(state.db.moliSettings.note==='甲正在编辑的荐语' && state.db.moliSettings.customTitle==='乙保存的标题','pending local save lost the other field');
        } else if (name === 'new input during a slow save') {
          state.holdNextWrite = true;
          input(a,'note','第一份输入');const first=flush(a);
          await until(() => state.releaseWrite);
          input(a,'note','保存期间的后续输入');const second=flush(a);
          state.releaseWrite();await Promise.all([first,second]);
          await until(() => state.db.moliSettings.note==='保存期间的后续输入');
          assert(a.collectSettings().note==='保存期间的后续输入','a save acknowledgement reset newer input');
        } else if (name === 'failed save does not erase another panel') {
          state.failNextWrite = true;
          input(a,'note','暂存失败的输入');await flush(a);
          assert(a.document.querySelector('#status').textContent.includes('保存失败'),'failed save was hidden');
          input(b,'customTitle','乙仍可保存');await flush(b);
          input(a,'note','甲重试的新输入');await flush(a);
          assert(state.db.moliSettings.note==='甲重试的新输入' && state.db.moliSettings.customTitle==='乙仍可保存','retry replaced another panel defaults');
        } else if (name === 'clear false and image removal') {
          input(a,'note','');a.document.querySelector('#insertBody').checked=false;
          a.document.querySelector('#insertBody').dispatchEvent(new a.Event('change',{bubbles:true}));
          a.document.querySelector('#clearTailImage').click();
          input(b,'customTitle','乙独立保存标题');await flush(b);await flush(a);
          assert(state.db.moliSettings.note==='' && state.db.moliSettings.insertBody===false && state.db.moliSettings.tailImage===null,'an explicit empty value, false or image removal was lost');
          assert(state.db.moliSettings.customTitle==='乙独立保存标题','clearing fields replaced an unrelated title');
        } else if (name === 'fresh background reads persisted settings') {
          state.notify = false;
          input(a,'note','后台休眠前已保存');await flush(a);api.writer=undefined;
          input(b,'customTitle','后台重建后的标题');await flush(b);
          assert(state.db.moliSettings.note==='后台休眠前已保存' && state.db.moliSettings.customTitle==='后台重建后的标题','a new worker instance used stale defaults');
        } else if (name === 'oversized image stays local') {
          const dataUrl='data:image/png;base64,'+'A'.repeat(5_500_000);
          a.FileReader=class { readAsDataURL() { this.result=dataUrl;this.onload(); } };
          const node=a.document.querySelector('#tailImageInput');
          Object.defineProperty(node,'files',{configurable:true,value:[new a.File(['x'],'large.png',{type:'image/png'})]});
          node.dispatchEvent(new a.Event('change',{bubbles:true}));
          await until(() => a.collectSettings().tailImage?.name==='large.png');await flush(a);
          input(b,'customTitle','乙的新默认标题');await flush(b);
          assert(a.collectSettings().tailImage?.dataUrl===dataUrl,'a save acknowledgement discarded the active local image');
          assert(state.db.moliSettings.tailImage===null && state.db.moliSettings.customTitle==='乙的新默认标题','oversized image persistence damaged other defaults');
        } else if (name === 'stale events cannot replace newer defaults') {
          input(b,'customTitle','第一个默认标题');await flush(b);
          const old=clone(state.db);
          input(b,'customTitle','最终默认标题');await flush(b);
          for (const listener of state.listeners) listener({moliSettings:{newValue:old.moliSettings},moliSettingsRevision:{newValue:old.moliSettingsRevision}},'local');
          assert(a.collectSettings().customTitle==='最终默认标题','a stale storage event replaced newer defaults');
        }
      }
      assert(state.errors.length===0,state.errors.join('; '));
      return { name, passed:true, settings:summarize(state.db.moliSettings), writes:state.writes.map(summarize),
        panels:{a:summarize(a.collectSettings()),b:summarize(b.collectSettings())} };
    } catch (error) {
      return { name, passed:false, error:error.message, settings:summarize(state.db.moliSettings), writes:state.writes.map(summarize) };
    }
  }
  return { names, run };
});
