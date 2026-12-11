(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliPublishFlowTests = factory();
})(globalThis, function buildPublishFlowTests() {
  const names = ['close valid form', 'cancel valid form', 'close incomplete form', 'cancel event',
    'draft only', 'explicit publish', 'cancel pending draft', 'cancel pending publish', 'duplicate submit',
    'late checkbox change', 'missing draft id', 'write after repost', 'frozen article', 'missing submitter', 'draft error', 'revoked publish choice', 'publish error', 'publish network failure', 'publish JSON failure',
    'repeat after publish error', 'reopen after publish error', 'new draft after publish error', 'changed article after publish error', 'cancel known draft reopened'];
  const $ = selector => document.querySelector(selector);
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const input = (selector, value) => { $(selector).value = value; $(selector).dispatchEvent(new Event('input', { bubbles: true })); };
  async function until(predicate, message) {
    const deadline = Date.now() + 4000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(message);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  async function run(name) {
    assert(names.includes(name), `unknown publish test: ${name}`);
    input('#markdownInput', '# 合成待提交文章\n\n合成正文');
    const requests = [];
    let releaseDraft; let releasePublish;
    const heldDraft = ['cancel pending draft', 'duplicate submit', 'late checkbox change', 'frozen article', 'revoked publish choice'].includes(name);
    const heldPublish = ['cancel pending publish', 'cancel known draft reopened'].includes(name);
    const publishFailure = ['publish error', 'publish network failure', 'publish JSON failure', 'repeat after publish error', 'reopen after publish error', 'new draft after publish error', 'changed article after publish error'].includes(name);
    window.fetch = async (url, options = {}) => {
      const record = { url, payload: options.body ? JSON.parse(options.body) : null, signal: options.signal };
      requests.push(record);
      if (url === '/api/health') return { ok: true, json: async () => ({ wechatConfigured: true }) };
      if (url === '/api/wechat/import') return { ok: true, json: async () => ({ title: '原转载标题', sourceUrl: 'https://mp.weixin.qq.com/s/previous', content: '<p>合成转载原文</p>' }) };
      if (url === '/api/wechat/draft') {
        // Intentionally ignore abort to verify that late results are rejected.
        if (heldDraft) await new Promise(resolve => { releaseDraft = resolve; });
        return { ok: name !== 'draft error', json: async () => name === 'draft error' ? { error: '合成草稿失败' }
          : name === 'missing draft id' ? {} : { media_id: 'synthetic-draft' } };
      }
      if (url === '/api/wechat/publish') {
        if (heldPublish) await new Promise(resolve => { releasePublish = resolve; });
        if (publishFailure) {
          if (name === 'publish network failure') throw new TypeError('Synthetic publish network failure');
          if (name === 'publish JSON failure') return { ok: true, json: async () => { throw new SyntaxError('Synthetic malformed publish reply'); } };
          return { ok: false, json: async () => ({ error: '合成发布失败' }) };
        }
        return { ok: true, json: async () => ({ publish_id: 'synthetic-publish' }) };
      }
      throw new Error('Fixture disallows unknown requests');
    };
    if (name === 'write after repost') {
      $('#repostTab').click(); $('#repostUrl').value = 'https://mp.weixin.qq.com/s/previous';
      $('#permissionCheck').checked = true; $('#importButton').click();
      await until(() => $('#importStatus').textContent.includes('已读取'), 'mock import failed');
      $('#writeTab').click(); input('#markdownInput', '# 全新创作\n\n与原文无关的内容');
    }
    $('#publishButton').click();
    await until(() => $('#confirmPublishButton').getAttribute('aria-busy') === 'false', 'saved draft state was not read');
    if (name !== 'close incomplete form') $('#thumbMediaId').value = 'synthetic-cover';
    $('#publishNow').checked = !['draft only', 'late checkbox change', 'write after repost', 'frozen article'].includes(name);
    const draftCalls = () => requests.filter(record => record.url === '/api/wechat/draft');
    const publishCalls = () => requests.filter(record => record.url === '/api/wechat/publish');
    if (name === 'close valid form' || name === 'close incomplete form') $('#publishModal .modal-close').click();
    else if (name === 'cancel valid form') $('#publishModal [data-close-modal]:not(.modal-close)').click();
    else if (name === 'cancel event') {
      const event = new Event('cancel', { cancelable: true });
      if ($('#publishModal').dispatchEvent(event)) $('#publishModal').close();
    } else if (name === 'missing submitter') $('#publishForm').requestSubmit();
    else {
      $('#confirmPublishButton').click();
      if (heldDraft) {
        await until(() => !!releaseDraft, 'draft request was not held');
        if (name === 'cancel pending draft') $('#publishModal [data-close-modal]').click();
        if (name === 'duplicate submit') $('#publishForm').requestSubmit($('#confirmPublishButton'));
        if (name === 'late checkbox change') $('#publishNow').checked = true;
        if (name === 'revoked publish choice') $('#publishNow').checked = false;
        if (name === 'frozen article') { input('#markdownInput', '# 后来修改'); input('#authorInput', '后来的署名'); }
        releaseDraft();
      }
      if (heldPublish) {
        await until(() => !!releasePublish, 'publish request was not held');
        $('#publishModal [data-close-modal]').click(); releasePublish();
      }
      await until(() => !$('#confirmPublishButton').disabled || $('#confirmPublishButton').getAttribute('aria-busy') === 'false', 'operation did not settle');
    }
    const closeOnly = ['close valid form', 'cancel valid form', 'close incomplete form', 'cancel event', 'missing submitter'].includes(name);
    if (closeOnly) {
      assert(draftCalls().length === 0 && publishCalls().length === 0, 'closing or unknown submitter submitted an article');
      if (name !== 'missing submitter') assert(!$('#publishModal').open, 'close action was blocked by validation');
    } else {
      assert(draftCalls().length === 1, 'duplicate draft creation');
      const shouldPublish = publishFailure || ['explicit publish', 'duplicate submit', 'cancel pending publish', 'cancel known draft reopened'].includes(name);
      assert(publishCalls().length === (shouldPublish ? 1 : 0), 'unexpected follow-up publishing');
    }
    if (name.startsWith('cancel pending') || name === 'cancel known draft reopened') {
      assert(requests.filter(record => record.signal).every(record => record.signal.aborted), 'cancellation did not abort request signals');
      assert(!$('#publishModal').open && $('#toastRegion').textContent.includes('已发出的请求请到公众号核对'), 'cancellation scope was not explained');
      assert(!$('#toastRegion').textContent.includes('已提交发布') && !$('#toastRegion').textContent.includes('已保存到公众号草稿箱'), 'late response reported success after cancellation');
    }
    if (name === 'missing draft id') assert($('#toastRegion').textContent.includes('未收到草稿标识') && $('#publishModal').open, 'incomplete response was reported as saved');
    if (name === 'draft error') assert($('#toastRegion').textContent.includes('合成草稿失败') && $('#publishModal').open, 'native failure was hidden');
    if (name === 'write after repost') assert(draftCalls()[0].payload.sourceUrl === '', 'new writing retained the old repost source');
    if (name === 'frozen article') assert(draftCalls()[0].payload.title === '合成待提交文章' && !draftCalls()[0].payload.content.includes('后来修改'), 'submitted article changed during the request');
    if (publishFailure || name === 'cancel known draft reopened') {
      assert($('#publishRecovery')?.hidden === false, 'known draft receipt was not retained');
      assert($('#publishRecoveryDetail').textContent.includes('合成待提交文章') && $('#publishRecoveryId').textContent === 'synthetic-draft', 'receipt lost its original title or ID');
      assert($('#confirmPublishButton').disabled, 'normal submit remained available after a known draft');
      if (name === 'changed article after publish error') {
        input('#markdownInput', '# 后来的文章');
        assert($('#publishRecoveryDetail').textContent.includes('合成待提交文章'), 'receipt was relabelled as the new article');
      }
      if (name === 'repeat after publish error') {
        $('#publishForm').requestSubmit($('#confirmPublishButton'));
        await Promise.resolve();
        assert(draftCalls().length === 1 && publishCalls().length === 1, 'retry silently created or published again');
      }
      if (name === 'reopen after publish error' || name === 'cancel known draft reopened') {
        if ($('#publishModal').open) $('#publishModal [data-close-modal]').click();
        $('#publishButton').click();
        assert(!$('#publishRecovery').hidden && $('#confirmPublishButton').disabled, 'reopening discarded the known draft');
        assert(draftCalls().length === 1 && publishCalls().length === 1, 'reopening repeated a remote write');
      }
      if (name === 'new draft after publish error') {
        $('#newWechatDraft').click();
        await until(() => $('#confirmPublishButton').getAttribute('aria-busy') === 'false', 'reviewed draft state was not released');
        assert($('#publishRecovery').hidden && !$('#confirmPublishButton').disabled, 'explicit new-draft choice did not restore the form');
        assert(draftCalls().length === 1, 'new-draft choice submitted before confirmation');
        $('#publishNow').checked = false; $('#confirmPublishButton').click();
        await until(() => !$('#confirmPublishButton').disabled, 'new draft did not settle');
        assert(draftCalls().length === 2 && publishCalls().length === 1 && !$('#publishModal').open, 'explicit new draft did not create exactly one separate draft');
      }
    }
    assert(moliTestErrors.length === 0, `uncaught errors: ${moliTestErrors.join('; ')}`);
    return { name, passed: true, requests: requests.map(({ url, payload, signal }) => ({ url, payload, aborted: signal?.aborted || false })),
      modalOpen: $('#publishModal').open, toasts: $('#toastRegion').textContent };
  }
  return { names, run };
});
