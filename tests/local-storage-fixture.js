(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliStorageBrowserTests = factory();
})(globalThis, function buildStorageBrowserTests() {
  const doc = overrides => ({ version: 1, mode: 'write', markdown: '# 初始存档\n\n原有正文', ...overrides });
  const current = overrides => ({ 'moli-document': JSON.stringify(doc(overrides)) });
  const badDrafts = JSON.stringify([null, { id: 1, title: '<img src=x onerror="window.executed=true">旧稿', markdown: '# 旧草稿\n\n保留旧内容', theme: 'zen' }]);
  const cases = [
    { name: 'blocked reads', failures: { get: true } },
    { name: 'malformed draft list', values: { 'moli-drafts': '{broken' } },
    { name: 'malformed current and export', values: { 'moli-document': '{broken' } },
    { name: 'quota retry', values: current(), failures: { set: true } },
    { name: 'snapshot write failure', values: { ...current(), 'moli-drafts': '[]' }, failures: { key: 'moli-drafts' } },
    { name: 'autosave fails but snapshot succeeds', values: current(), failures: { key: 'moli-document' } },
    { name: 'empty document', values: { 'moli-current': '# 旧内容' } },
    { name: 'repost snapshot and reload' },
    { name: 'partial legacy drafts', values: { 'moli-drafts': badDrafts } },
    { name: 'recovery conflict', values: { 'moli-drafts': '{new damage', 'moli-drafts-recovery': '{older damage' } },
    { name: 'unsupported restored article', values: current({ mode: 'repost', importedHtml: '<svg><text>不支持组件</text></svg>' }) },
    { name: 'legacy empty content', values: { 'moli-current': '', 'moli-author': '', 'moli-theme': 'unknown' } }
  ];
  const $ = selector => document.querySelector(selector);
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const input = (selector, value) => { $(selector).value = value; $(selector).dispatchEvent(new Event('input', { bubbles: true })); };
  const stored = async key => (await MoliStorageHarness.records())[key];
  const save = async () => {
    const original = saveLocalDraft;
    let done;
    saveLocalDraft = () => { done = original(); return done; };
    try { document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })); }
    finally { saveLocalDraft = original; }
    assert(done, 'save shortcut did not invoke snapshot saving');
    await done;
  };
  const until = async (predicate, message) => {
    const deadline = Date.now() + 4000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(message);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  function view() {
    return { title: $('#articleTitle').textContent, body: $('#articleContent').textContent,
      markdown: $('#markdownInput').value, author: $('#authorInput').value, digest: $('#digestInput').value,
      note: $('#insertContent').value, position: $('input[name="position"]:checked').value,
      mode: $('#repostView').hidden ? 'write' : 'repost', theme: $('#articlePreview').className,
      fontSize: $('#fontSizeInput').value, width: $('#contentWidthInput').value,
      rhythm: $('#rhythmControl .active').dataset.rhythm };
  }
  function sameView(expected) {
    const actual = view();
    for (const key of Object.keys(expected)) assert(actual[key] === expected[key], `view mismatch: ${key}: ${actual[key]} != ${expected[key]}`);
  }
  async function run(name) {
    const config = cases.find(item => item.name === name);
    assert(config, `unknown storage test ${name}`);
    const original = { ...moliTestValues };
    window.moliTestNetwork = [];
    window.fetch = async url => {
      moliTestNetwork.push(String(url));
      assert(url === '/api/wechat/import', 'unexpected account/network operation');
      return { ok: true, json: async () => ({ title: '当前转载文章', author: '转载作者', digest: '转载摘要',
        sourceUrl: 'https://mp.weixin.qq.com/s/local-fixture',
        content: '<section><p>当前原文第一段</p><div><p>当前原文第二段</p></div></section>' }) };
    };
    let reload = false;
    if (name === 'blocked reads') {
      assert($('#markdownInput').value.length > 0 && $('#saveState').textContent.includes('无法读取'), 'blocked storage prevented initialization');
      input('#markdownInput', '# 仍可编辑\n\n本页保留');
      await until(() => $('#saveState').textContent.includes('未保存'), 'blocked write did not report an error');
      assert($('#articleTitle').textContent === '仍可编辑', 'blocked storage stopped editing');
    } else if (name === 'malformed draft list') {
      $('#draftListButton').click();
      await until(() => $('#draftList').textContent.includes('数据异常'), 'corrupt list did not finish reading');
      assert($('#draftsModal').open && $('#draftList').textContent.includes('数据异常'), 'corrupt list did not open safely');
      assert(moliTestValues['moli-drafts'] === '{broken', 'reading changed corrupt data');
      $('#draftsModal').close(); await save();
      assert(await stored('drafts-recovery') === '{broken', 'corrupt draft bytes were not preserved');
      assert(JSON.parse(await stored('drafts')).length === 1, 'new snapshot was not saved');
      reload = true;
    } else if (name === 'malformed current and export') {
      assert($('#saveState').textContent.includes('数据异常'), 'corrupt current data was hidden');
      input('#markdownInput', '# 恢复后的新内容');
      await until(() => $('#saveState').textContent === '所有更改已保存', 'new content was not saved');
      assert(await stored('document-recovery') === '{broken', 'current raw bytes were lost');
      const create = URL.createObjectURL; const click = HTMLAnchorElement.prototype.click;
      let blob; let filename;
      URL.createObjectURL = value => { blob = value; return 'blob:local-test'; };
      HTMLAnchorElement.prototype.click = function () { filename = this.download; };
      try {
        $('#exportLocalButton').click();
        await until(() => Boolean(blob), 'backup did not finish reading');
        const backup = JSON.parse(await blob.text());
        assert(filename.endsWith('.json') && backup.records['document-recovery'] === '{broken'
          && backup.values['moli-document'] === '{broken' && backup.currentPage.markdown === '# 恢复后的新内容', 'export omitted raw recovery or page data');
      } finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
      reload = true;
    } else if (name === 'quota retry') {
      input('#markdownInput', '# 新编辑内容\n\n不能丢失的正文');
      await until(() => $('.document-state').classList.contains('error'), 'quota error was not shown');
      assert(moliTestValues['moli-document'] === original['moli-document'], 'failed save replaced the old document');
      assert((await stored('document')).raw === original['moli-document'], 'failed save changed canonical document bytes');
      assert($('#markdownInput').value.includes('不能丢失') && !$('#saveState').textContent.includes('正在保存'), 'failed save lost the input or stayed busy');
      moliTestFailures.set = false; await save();
      assert($('#saveState').textContent === '所有更改已保存', 'retry did not clear the error');
      reload = true;
    } else if (name === 'snapshot write failure') {
      input('#markdownInput', '# 当前新内容'); await save();
      assert(await stored('drafts') === '[]', 'failed snapshot changed the list');
      assert([...document.querySelectorAll('.toast.error')].some(node => node.textContent.includes('空间不足')), 'failed snapshot was not reported');
      assert(![...document.querySelectorAll('.toast')].some(node => node.textContent === '已保存到本地草稿'), 'snapshot failure reported success');
      reload = true;
    } else if (name === 'autosave fails but snapshot succeeds') {
      input('#markdownInput', '# 快照中的新内容'); await save();
      assert((await stored('document')).raw === original['moli-document'], 'failed autosave replaced the current document');
      assert(JSON.parse(await stored('drafts'))[0].document.markdown === '# 快照中的新内容', 'independent snapshot was lost');
      assert($('.document-state').classList.contains('error') && $('#toastRegion').textContent.includes('快照已保存；自动保存失败'), 'partial persistence was misreported');
    } else if (name === 'empty document') {
      $('#clearButton').click(); await save();
      assert($('#markdownInput').value === '' && JSON.parse((await stored('document')).raw).markdown === '', 'intentional empty content was replaced');
      reload = true;
    } else if (name === 'repost snapshot and reload') {
      $('#repostTab').click(); $('#repostUrl').value = 'https://mp.weixin.qq.com/s/local-fixture';
      $('#permissionCheck').checked = true; $('#importButton').click();
      await until(() => $('#importStatus').textContent.includes('已读取'), 'mock article did not import');
      input('#insertContent', '编者按测试'); $('input[name="position"][value="bottom"]').click();
      $('.theme-card[data-theme="pulse"]').click(); $('#rhythmControl [data-rhythm="airy"]').click();
      input('#fontSizeInput', '18'); input('#contentWidthInput', '90'); input('#authorInput', '新署名'); input('#digestInput', '新摘要');
      const expected = view(); await save();
      $('#writeTab').click(); $('#clearButton').click();
      $('#draftListButton').click();
      await until(() => Boolean($('[data-draft-id]')), 'snapshot list did not load');
      $('[data-draft-id]').click();
      await until(() => !$('#draftsModal').open && $('#saveState').textContent === '所有更改已保存', 'snapshot restore did not finish');
      sameView(expected);
      assert($('#articleContent').textContent.includes('当前原文第二段') && $('#articleContent').textContent.endsWith('编者按测试'), 'repost snapshot lost content or note placement');
      reload = true;
    } else if (name === 'partial legacy drafts') {
      $('#draftListButton').click();
      await until(() => Boolean($('[data-draft-id]')), 'legacy draft did not load');
      assert($('#draftList').textContent.includes('部分') && !$('#draftList img') && !window.executed, 'legacy list was unsafe or failed to show valid records');
      $('[data-draft-id]').click();
      await until(() => $('#articleTitle').textContent === '旧草稿' && $('#saveState').textContent === '所有更改已保存', 'valid legacy draft did not restore');
      await save();
      assert(await stored('drafts-recovery') === badDrafts, 'partial raw list was not preserved');
      reload = true;
    } else if (name === 'recovery conflict') {
      await save();
      assert(await stored('drafts') === '{new damage' && await stored('drafts-recovery') === '{older damage', 'existing recovery copy was overwritten');
      assert($('#toastRegion').textContent.includes('未覆盖原数据'), 'recovery conflict was not reported');
    } else if (name === 'unsupported restored article') {
      assert($('#saveState').textContent.includes('暂时无法恢复') && !$('#articleContent svg'), 'unsupported stored HTML was rendered or hidden');
      input('#markdownInput', '# 可继续编辑'); await save();
      assert(await stored('document-recovery') === original['moli-document'], 'unsupported original was not preserved');
      reload = true;
    } else if (name === 'legacy empty content') {
      assert($('#markdownInput').value === '' && $('#authorInput').value === '' && $('#articlePreview').classList.contains('theme-clear'), 'legacy empty/invalid fields were not normalized');
    }
    assert(moliTestErrors.length === 0, `uncaught errors: ${moliTestErrors.join('; ')}`);
    assert(moliTestNetwork.every(url => url === '/api/wechat/import'), 'an account API was called');
    return { name, passed: true, status: $('#saveState').textContent,
      ...(reload ? { reloadValues: { ...moliTestValues }, expectedView: view() } : {}) };
  }
  function verifyReload(expected) {
    sameView(expected);
    assert(moliTestErrors.length === 0, 'reload produced an uncaught error');
    return { passed: true, view: view() };
  }
  return { cases, run, verifyReload };
});
