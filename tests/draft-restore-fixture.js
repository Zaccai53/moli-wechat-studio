(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliDraftRestoreTests = factory();
})(globalThis, function buildDraftRestoreTests() {
  const names = ['unsaved body', 'unsaved repost', 'backup failure and retry', 'backup throws', 'new input while preserving', 'close while preserving', 'duplicate restore', 'same document'];
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const until = async (predicate, message) => {
    const deadline = Date.now() + 4000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(message);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  };
  async function run(name) {
    assert(names.includes(name), 'Unknown draft restore test');
    await persistCurrent();
    const original = localStore.saveDraft;
    const target = { ...MoliLocalStore.normalizeDocument(documentSnapshot()), markdown: '# 合成恢复目标', mode: 'write' };
    assert((await original(target, '合成恢复目标')).ok, 'Could not seed target');
    const page = name === 'same document' ? target : { ...target, markdown: '# 尚未自动保存的本页正文', author: '本页作者', digest: '本页摘要', theme: 'zen' };
    if (name === 'unsaved repost') Object.assign(page, { mode: 'repost', importedHtml: '<p>尚未保存的转载原文</p>', importedMeta: {title:'转载标题',author:'原作者',digest:'原摘要',sourceUrl:'https://mp.weixin.qq.com/s/synthetic'}, insertContent:'尚未保存的荐语',position:'bottom' });
    applyDocument(page); markSaving(); clearTimeout(state.saveTimer);
    const expected = MoliLocalStore.normalizeDocument(documentSnapshot());
    await showDrafts();
    const targetId = (await localStore.readDrafts()).drafts.find(d => d.title === '合成恢复目标').id;
    const button = [...document.querySelectorAll('#draftList [data-draft-id]')].find(b => b.dataset.draftId === targetId);
    let calls = 0, release, entered = false;
    localStore.saveDraft = async (...args) => {
      calls += 1;
      if (name === 'backup failure and retry') return {ok:false,error:'合成存储已满'};
      if (name === 'backup throws') throw new Error('synthetic unexpected failure');
      if (['new input while preserving','close while preserving'].includes(name)) {
        entered = true; await new Promise(resolve => { release = resolve; });
      }
      return original(...args);
    };
    try {
      button.click();
      if (name === 'duplicate restore') button.dispatchEvent(new MouseEvent('click', {bubbles:true}));
      if (['new input while preserving','close while preserving'].includes(name)) {
        await until(() => entered, 'Backup gate was not entered');
        assert(restoringDraft && document.querySelector('#saveLocalDraftButton').disabled, 'Restore was not busy');
        if (name === 'new input while preserving') {
          document.querySelector('#markdownInput').value = '# 保留期间的新输入';
          document.querySelector('#markdownInput').dispatchEvent(new Event('input',{bubbles:true}));
          clearTimeout(state.saveTimer);
        } else document.querySelector('#draftsModal').close();
        release();
      }
      await until(() => !restoringDraft, 'Restore did not settle');
      const blocked = ['backup failure and retry','backup throws','new input while preserving','close while preserving'].includes(name);
      if (blocked) {
        assert(documentSnapshot().markdown === (name === 'new input while preserving' ? '# 保留期间的新输入' : expected.markdown), 'Blocked restore replaced the page');
        assert(!document.querySelector('#saveLocalDraftButton').disabled, 'Restore did not unlock');
      } else assert(documentSnapshot().markdown === target.markdown, 'Target was not restored');
      let history = (await localStore.readDrafts()).drafts;
      if (!['backup failure and retry','backup throws','same document'].includes(name)) {
        assert(history.some(d => d.title === '恢复前的本页版本' && JSON.stringify(d.document) === JSON.stringify(expected)), 'Exact unsaved page snapshot was not retained');
      }
      assert(calls === (name === 'same document' ? 0 : 1), 'Duplicate or unnecessary backup');
      if (name === 'backup failure and retry') {
        assert(document.querySelector('#draftsModal').open, 'Failure closed the modal');
        assert(!history.some(d => d.title === '恢复前的本页版本'), 'Failed write added a receipt');
        localStore.saveDraft = original;
        button.click(); await until(() => !restoringDraft, 'Retry did not settle');
        assert(documentSnapshot().markdown === target.markdown, 'Retry did not restore');
        history = (await localStore.readDrafts()).drafts;
        assert(history.some(d => d.title === '恢复前的本页版本' && JSON.stringify(d.document) === JSON.stringify(expected)), 'Retry omitted page snapshot');
      }
      return {name,passed:true,backupCalls:calls,historyCount:history.length,current:documentSnapshot().markdown};
    } finally {
      localStore.saveDraft = original;
      if (release) release();
      clearTimeout(state.saveTimer);
    }
  }
  return {names,run};
});
