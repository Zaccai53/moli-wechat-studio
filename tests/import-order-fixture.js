(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliImportOrderTests = factory();
})(globalThis, function buildImportOrderTests() {
  const web = ['file success', 'newer file wins', 'typing during file', 'clear during file', 'restore during file',
    'file read failure', 'typing during article', 'switch mode during article', 'new file during article',
    'article after file', 'changed article URL', 'revoked article permission'];
  const panel = ['markdown success', 'newer markdown wins', 'typing during markdown', 'markdown read failure',
    'clear pending image', 'newer image wins', 'image read failure', 'oversized image preserves previous', 'clear before settings load'];
  const encodings = ['UTF-16LE', 'UTF-16BE', 'invalid UTF-8', 'invalid UTF-16', 'UTF-8 BOM', 'empty file'];
  web.push(...encodings.map(name => 'file encoding: ' + name), 'file encoding: invalid file preserves repost');
  panel.push(...encodings.map(name => 'file encoding: ' + name));
  const $ = selector => document.querySelector(selector);
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const input = (selector, value) => {
    $(selector).value = value; $(selector).dispatchEvent(new Event('input', { bubbles: true }));
  };
  function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  }
  async function drain() {
    await Promise.resolve();
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  function choose(selector, name, pending, options = {}) {
    const file = new File(['synthetic'], name, { type: options.type || 'text/plain' });
    if (pending) {
      Object.defineProperty(file, 'text', { value: () => pending.promise });
      Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode(await pending.promise).buffer });
    }
    if (options.size) Object.defineProperty(file, 'size', { value: options.size });
    Object.defineProperty($(selector), 'files', { configurable: true, value: [file] });
    $(selector).dispatchEvent(new Event('change', { bubbles: true }));
  }
  const FILE_TEXT = '# 合成编码😀\r\n\r\n正文保留空白。 \n';
  async function until(predicate) {
    const end = Date.now() + 6000;
    while (!await predicate()) {
      assert(Date.now() < end, 'file import did not settle');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
  function fileBytes(kind) {
    if (kind === 'empty file') return new Uint8Array();
    if (kind === 'invalid UTF-8') return Uint8Array.of(0x23, 0x20, 0xff);
    if (kind === 'invalid UTF-16') return Uint8Array.of(0xff, 0xfe, 0, 0xd8);
    if (kind === 'UTF-8 BOM') return new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(FILE_TEXT)]);
    const little = kind === 'UTF-16LE', bytes = new Uint8Array(2 + FILE_TEXT.length * 2), view = new DataView(bytes.buffer);
    bytes.set(little ? [0xff, 0xfe] : [0xfe, 0xff]);
    for (let index = 0; index < FILE_TEXT.length; index++) view.setUint16(2 + index * 2, FILE_TEXT.charCodeAt(index), little);
    return bytes;
  }
  function chooseBytes(name, bytes) {
    const file = new File([bytes], name, { type: 'text/markdown' });
    Object.defineProperty($('#fileInput'), 'files', { configurable: true, value: [file] });
    $('#fileInput').dispatchEvent(new Event('change', { bubbles: true }));
  }
  async function runFileEncoding(surface, name) {
    const isWeb = surface === 'web', repost = name.endsWith('preserves repost');
    if (isWeb) await editorInitialized;
    else { window.moliReleaseSettings({ moliSettings: {} }); await drain(); }
    const selector = isWeb ? '#markdownInput' : '#markdown';
    input(selector, '# 保留当前正文');
    if (repost) { const finish = holdArticle(); finish(); await drain(); }
    if (isWeb) { clearTimeout(state.saveTimer); await persistCurrent(); }
    const before = isWeb ? MoliLocalStore.normalizeDocument(documentSnapshot()) : null;
    const savedBefore = isWeb ? await localStore.readDocument() : null;
    const timerBefore = isWeb ? state.saveTimer : null;
    const kind = repost ? 'invalid UTF-8' : name.slice('file encoding: '.length);
    const filename = 'encoding-' + kind.replaceAll(' ', '-') + '.md';
    chooseBytes(filename, fileBytes(kind));
    const status = () => isWeb ? $('#toastRegion').textContent : $('#status').textContent;
    await until(() => status().includes(filename) || status().includes('文件编码') || status().includes('读取文件失败'));
    const invalid = kind.startsWith('invalid');
    if (invalid) {
      assert(status().includes('文件编码'), 'invalid bytes were imported rather than reported');
      if (isWeb) {
        assert(JSON.stringify(MoliLocalStore.normalizeDocument(documentSnapshot())) === JSON.stringify(before), 'invalid file changed article data or mode');
        assert(state.saveTimer === timerBefore, 'invalid file started a new save');
        assert((await localStore.readDocument()).revision === savedBefore.revision, 'invalid file changed the saved revision');
      } else assert($(selector).value === '# 保留当前正文', 'invalid file replaced panel input');
    } else {
      const expected = kind === 'empty file' ? '' : FILE_TEXT;
      assert($(selector).value === expected.replace(/\r\n?/g, '\n'), 'decoded file text differs from the original');
      if (isWeb) await until(async () => (await localStore.readDocument()).document.markdown === expected);
    }
    return { name, surface, passed: true, markdown: $(selector).value, status: status(),
      mode: isWeb ? documentSnapshot().mode : null, persistedMarkdown: isWeb ? (await localStore.readDocument()).document.markdown : null,
      savedRevisionUnchanged: invalid && isWeb ? (await localStore.readDocument()).revision === savedBefore.revision : null };
  }
  function holdArticle() {
    const read = deferred();
    window.fetch = async url => {
      assert(url === '/api/wechat/import', 'unexpected network or account request');
      return { ok: true, json: () => read.promise };
    };
    $('#repostTab').click();
    $('#repostUrl').value = 'https://mp.weixin.qq.com/s/synthetic-a';
    $('#permissionCheck').checked = true;
    $('#importButton').click();
    return () => read.resolve({ title: '合成原文 A', author: '合成原文作者', digest: '合成摘要',
      sourceUrl: 'https://mp.weixin.qq.com/s/synthetic-a', content: '<p>合成原文正文</p>' });
  }
  async function runWeb(name) {
    assert(web.includes(name), `unknown web case ${name}`);
    if (name.startsWith('file encoding:')) return runFileEncoding('web', name);
    input('#markdownInput', '# 保留当前正文');
    const first = deferred();
    if (['typing during article', 'switch mode during article', 'new file during article',
      'changed article URL', 'revoked article permission'].includes(name)) {
      const finishArticle = holdArticle();
      if (name === 'typing during article') input('#authorInput', '刚输入的新署名');
      if (name === 'switch mode during article') $('#writeTab').click();
      if (name === 'changed article URL') input('#repostUrl', 'https://mp.weixin.qq.com/s/synthetic-b');
      if (name === 'revoked article permission') $('#permissionCheck').checked = false;
      if (name === 'new file during article') {
        $('#writeTab').click(); choose('#fileInput', 'newer.md', first);
        first.resolve('# 较新的文件'); await drain();
      }
      finishArticle(); await drain();
      assert(!$('#articleContent').textContent.includes('合成原文正文'), 'obsolete article overwrote the current document');
      assert(!documentSnapshot().importedHtml.includes('合成原文正文'), 'obsolete article changed saved document metadata');
      if (name === 'typing during article') assert($('#authorInput').value === '刚输入的新署名', 'new author was overwritten');
      if (name === 'new file during article') assert($('#markdownInput').value === '# 较新的文件', 'new file was lost');
    } else {
      choose('#fileInput', 'earlier.md', first);
      if (name === 'newer file wins') {
        const second = deferred(); choose('#fileInput', 'later.md', second);
        second.resolve('# 较新的文件'); await drain();
      }
      if (name === 'typing during file') input('#markdownInput', '# 刚输入的新正文');
      if (name === 'clear during file') $('#clearButton').click();
      if (name === 'restore during file') {
        const seeded = await localStore.saveDraft({ version: 1, mode: 'write', markdown: '# 恢复的本地草稿', theme: 'clear' }, '待恢复草稿');
        assert(seeded.ok, 'restore fixture could not save its snapshot');
        const seededDraft = (await localStore.readDrafts()).drafts.find(item => item.title === '待恢复草稿');
        assert(seededDraft, 'restore fixture snapshot missing');
        const selector = `[data-draft-id="${seededDraft.id}"]`;
        $('#draftListButton').click();
        for (let tries = 0; !$(selector); tries += 1) {
          assert(tries < 100, 'restore fixture did not load');
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        $(selector).click();
        for (let tries = 0; $('#draftsModal').open; tries += 1) {
          assert(tries < 100, 'restore fixture did not finish');
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      }
      if (name === 'article after file') { const finishArticle = holdArticle(); finishArticle(); await drain(); }
      if (name === 'file read failure') first.reject(new Error('synthetic file read failure'));
      else first.resolve('# 较早的文件');
      await drain();
      const expected = { 'file success': '# 较早的文件', 'newer file wins': '# 较新的文件',
        'typing during file': '# 刚输入的新正文', 'clear during file': '',
        'restore during file': '# 恢复的本地草稿', 'file read failure': '# 保留当前正文' };
      if (name in expected) assert($('#markdownInput').value === expected[name], `unexpected Markdown after ${name}`);
      if (name === 'article after file') assert($('#articleContent').textContent.includes('合成原文正文')
        && !$('#repostView').hidden, 'earlier file replaced the newer article');
      if (name === 'file read failure') assert($('#toastRegion').textContent.includes('失败'), 'read failure was not explained');
    }
    assert((window.moliImportErrors || window.moliTestErrors || []).length === 0, 'uncaught file/import error');
    return { name, passed: true, markdown: $('#markdownInput').value, author: $('#authorInput').value,
      article: $('#articleContent').textContent, status: $('#importStatus').textContent, toasts: $('#toastRegion').textContent };
  }
  async function runPanel(name) {
    assert(panel.includes(name), `unknown panel case ${name}`);
    if (name.startsWith('file encoding:')) return runFileEncoding('panel', name);
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4AWKSqNjyH4SZGKAAAAAA//9MquErAAAABklEQVQDADpoBItxNnafAAAAAElFTkSuQmCC';
    const oldImage = { name: 'previous.png', type: 'image/png', dataUrl: png };
    if (name === 'clear before settings load') {
      $('#clearTailImage').click();
      window.moliReleaseSettings({ moliSettings: { tailImage: oldImage } }); await drain();
      assert(collectSettings().tailImage === null, 'late settings restored a cleared image');
    } else {
      window.moliReleaseSettings({ moliSettings: { tailImage: oldImage } }); await drain();
      input('#markdown', '# 保留当前正文');
      if (name.includes('markdown')) {
        const first = deferred(); choose('#fileInput', 'earlier.md', first);
        if (name === 'newer markdown wins') {
          const second = deferred(); choose('#fileInput', 'later.md', second);
          second.resolve('# 较新的文件'); await drain();
        }
        if (name === 'typing during markdown') input('#markdown', '# 刚输入的新正文');
        if (name === 'markdown read failure') first.reject(new Error('synthetic file read failure'));
        else first.resolve('# 较早的文件');
        await drain();
        const expected = { 'markdown success': '# 较早的文件', 'newer markdown wins': '# 较新的文件',
          'typing during markdown': '# 刚输入的新正文', 'markdown read failure': '# 保留当前正文' };
        assert($('#markdown').value === expected[name], `unexpected panel Markdown after ${name}`);
        if (name === 'markdown read failure') assert($('#status').textContent.includes('失败'), 'read failure was not explained');
      } else {
        const readers = [];
        window.FileReader = class {
          readAsDataURL(file) { this.name = file.name; readers.push(this); }
        };
        choose('#tailImageInput', 'earlier.png', null, { type: 'image/png' });
        assert(readers.length === 1, 'image read did not start');
        if (name === 'clear pending image') $('#clearTailImage').click();
        if (name === 'newer image wins') {
          choose('#tailImageInput', 'later.png', null, { type: 'image/png' });
          readers[1].result = png; readers[1].onload(); await drain();
        }
        if (name === 'oversized image preserves previous') choose('#tailImageInput', 'too-large.png', null,
          { type: 'image/png', size: 11 * 1024 * 1024 });
        if (name === 'image read failure') readers[0].onerror();
        else { readers[0].result = png; readers[0].onload(); }
        await drain();
        const image = collectSettings().tailImage;
        const expected = { 'clear pending image': null, 'newer image wins': 'later.png',
          'image read failure': 'previous.png', 'oversized image preserves previous': 'previous.png' };
        assert((image?.name || null) === expected[name], `unexpected image after ${name}`);
        if (name === 'image read failure') assert($('#status').textContent.includes('失败'), 'image failure was not explained');
      }
    }
    assert((window.moliImportErrors || []).length === 0, 'uncaught panel read error');
    return { name, passed: true, markdown: $('#markdown').value, image: collectSettings().tailImage?.name || null,
      imageStatus: $('#tailImageStatus').textContent, status: $('#status').textContent };
  }
  return { web, panel, runWeb, runPanel };
});
