const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { parseFragment } = require('parse5');
const source = fs.readFileSync(path.join(__dirname, '../extension/content-script.js'), 'utf8');
const identity = source.slice(source.indexOf('  function importContentIdentity('), source.indexOf('  function matchingImage('));
const importing = source.slice(source.indexOf('  function captureImportRead('), source.indexOf('  function nativeRepostNotReady('));
const actions = source.slice(source.indexOf('  async function handleAction('), source.indexOf("  window.addEventListener('message', async event"));
const gate = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const until = async predicate => { for (let n = 0; n < 100; n++) { if (predicate()) return; await new Promise(resolve => setImmediate(resolve)); } throw Error('Gate not entered'); };
const text = node => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join('');
function eventDocument() {
  const listeners = { input: new Set(), change: new Set() };
  return { addEventListener(type, fn, capture) { assert.equal(capture, true); listeners[type].add(fn); },
    removeEventListener(type, fn, capture) { assert.equal(capture, true); listeners[type].delete(fn); },
    fire(target, type = 'input') { for (const fn of listeners[type]) fn({ target }); },
    get count() { return listeners.input.size + listeners.change.size; } };
}
function fixture({ iframe = false } = {}) {
  const document = eventDocument(), bodyDocument = iframe ? eventDocument() : document;
  const makeBody = html => {
    const body = { ownerDocument: bodyDocument, isConnected: true, dataset: {}, baseURI: 'https://editor.example/article',
      contains(node) { const visit = root => root === node || (root.childNodes || []).some(visit); return visit(this); } };
    let markup;
    Object.defineProperties(body, {
      innerHTML: { get: () => markup, set(value) { markup = value; body.childNodes = parseFragment(value).childNodes; } },
      textContent: { get: () => text(body) },
    });
    body.innerHTML = html; return body;
  };
  let body = makeBody('<p style="color:red">完整原稿 🧭</p><img src="/tail.png">');
  const fields = Object.fromEntries(['titleEditor', 'hiddenTitle', 'author', 'digest', 'sourceUrl'].map(name => [name, { value: '旧-' + name }]));
  const selectors = Object.fromEntries(Object.keys(fields).map(name => [name, [name]]));
  const requests = [], writes = [], gates = new Map();
  const context = vm.createContext({ URL, Set, document, SELECTORS: selectors,
    findBodyEditor: () => body, findFirst: names => fields[names[0]] || null,
    MoliArticleHtml: { parseInertHtml: html => Object.assign(parseFragment(html), { baseURI: 'https://source.example/' }) },
    matchingImage: () => null, tailImageBlock: () => null, imageFingerprint: () => '',
    normalizedText: value => String(value || '').replace(/\s/g, ''),
    editableMatchesText: (element, value) => element.textContent.replace(/\s/g, '') === value.replace(/\s/g, ''),
    validatedTailImageFile: async () => null,
    chrome: { runtime: { async sendMessage(message) { requests.push(message.url); if (gates.has(message.url)) return gates.get(message.url).promise; return { ok: true, html: message.url }; } } },
    parseWechatArticle: html => ({ title: '新标题-' + html, sourceUrl: html, content: '<p>新正文-' + html + '</p>', author: '新作者', digest: '新摘要', isOriginal: true }),
    attributionBlock: () => '', editorNote: () => '', imageWarnings: () => [], transformedTitle: title => title,
    plainTextFromHtml: html => text(parseFragment(html)), contentFingerprint: () => 'forced-equal-hash',
    currentTitle: () => fields.hiddenTitle.value,
    async replaceEditableVerified(element, html, value, message, verify, ensureCurrent) { ensureCurrent(); writes.push('body'); element.innerHTML = html; bodyDocument.fire(element); assert(verify(element)); },
    async pasteImageIntoEditable() { return {}; },
    async setTitle(title) { writes.push('title'); fields.hiddenTitle.value = title; document.fire(fields.hiddenTitle); },
    async setArticleMetadata(article) { writes.push('metadata'); fields.author.value = article.author; fields.digest.value = article.digest; fields.sourceUrl.value = article.sourceUrl; },
    async clearPendingNativeApply() {}, async clearPendingPublicFallback() {},
    editorStatus: () => ({ bodyEditor: true }), nativeRepostState: () => ({ ready: true }),
    async applyMarkdown(payload) { if (payload.fail) throw Error('new Markdown failed'); body.innerHTML = '<p>较新的Markdown正文</p>'; fields.hiddenTitle.value = '较新标题'; bodyDocument.fire(body); return { ok: true }; },
    async searchNativeRepost() { throw Error('new native search failed'); },
    async applyNativeRepost() { throw Error('new native apply failed'); },
    drawer: { classList: { remove() {} } }, clickNative: async () => ({}),
  });
  vm.runInContext(identity + importing + actions, context);
  const run = url => context.handleAction('IMPORT_REPOST', { url, permissionConfirmed: true });
  return { context, document, bodyDocument, fields, requests, writes, gates, run,
    get body() { return body; },
    replaceBody() { const old = body; old.isConnected = false; body = makeBody(old.innerHTML); },
    hold(url = 'first') { const g = gate(); gates.set(url, g); return g; },
    assertReleased() { assert.equal(document.count, 0); assert.equal(bodyDocument.count, 0); },
    async waiting(url = 'first') { await until(() => requests.includes(url)); },
    async expectStopped(pending, g) { g.resolve({ ok: true, html: 'first' }); await assert.rejects(pending, /读取期间文章或写入操作已改变/); assert.deepEqual(writes, []); this.assertReleased(); },
  };
}

test('unchanged delayed read imports normally then releases its scoped input/change listeners', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); assert.equal(x.document.count, 2);
  g.resolve({ ok: true, html: 'first' }); await pending; assert.deepEqual(x.writes, ['body', 'title', 'metadata']);
  assert.equal(x.body.textContent, '新正文-first'); x.assertReleased();
});
for (const [name, html] of [
  ['typing', '<p>读取期间新的原稿 🧭</p>'], ['format without input', '<p style="color:blue">完整原稿 🧭</p><img src="/tail.png">'],
  ['same words new image', '<p style="color:red">完整原稿 🧭</p><img src="/new.png">'],
  ['same words link', '<p style="color:red"><a href="/new">完整原稿 🧭</a></p><img src="/tail.png">'],
  ['whitespace', '<p style="color:red">完整 原稿 🧭</p><img src="/tail.png">'],
  ['editor wrapper normalization', '<div><p style="color:red">完整原稿 🧭</p><img src="/tail.png"></div>'],
]) test(`read cancels before any body/metadata/tail write for ${name}`, async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); x.body.innerHTML = html;
  const snapshot = x.body.innerHTML; await x.expectStopped(pending, g); assert.equal(x.body.innerHTML, snapshot);
});
for (const name of ['titleEditor', 'hiddenTitle', 'author', 'digest', 'sourceUrl']) test(`read preserves newer ${name} even if changed without an input event`, async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); x.fields[name].value = '新值';
  await x.expectStopped(pending, g); assert.equal(x.fields[name].value, '新值'); assert.match(x.body.innerHTML, /tail\.png/);
});
test('editing away and back to the identical body still stops the old read', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); x.bodyDocument.fire(x.body);
  await x.expectStopped(pending, g);
});
test('a change event on article metadata stops the read even when the final value is identical', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); x.document.fire(x.fields.author, 'change');
  await x.expectStopped(pending, g);
});
test('replacement of the editor with byte-identical HTML stops the read', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); x.replaceBody(); await x.expectStopped(pending, g);
});
test('replacement of a metadata input with the same value stops the read', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); x.fields.author = { value: x.fields.author.value }; await x.expectStopped(pending, g);
});
test('same-origin iframe input is observed and both document listeners are released', async () => {
  const x = fixture({ iframe: true }), g = x.hold(), pending = x.run('first'); await x.waiting();
  assert.equal(x.document.count, 2); assert.equal(x.bodyDocument.count, 2); x.bodyDocument.fire(x.body.childNodes[0]); await x.expectStopped(pending, g);
});
test('unrelated panel input, STATUS and GET_REPOST_ARTICLE do not cancel a current read', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); x.document.fire({ value: 'panel only' });
  await x.context.handleAction('STATUS', {}); await x.context.handleAction('GET_REPOST_ARTICLE', {});
  g.resolve({ ok: true, html: 'first' }); await pending; assert.equal(x.writes[0], 'body'); x.assertReleased();
});
for (const action of ['APPLY_MARKDOWN', 'SEARCH_NATIVE_REPOST', 'APPLY_NATIVE_REPOST']) test(`a newer failed ${action} intent still cancels an old read`, async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting();
  await assert.rejects(x.context.handleAction(action, { fail: true })); await x.expectStopped(pending, g);
});
test('a newer successful Markdown write is preserved when the old read finishes', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); await x.context.handleAction('APPLY_MARKDOWN', {});
  const before = x.body.innerHTML; g.resolve({ ok: true, html: 'first' }); await assert.rejects(pending, /读取期间/);
  assert.equal(x.body.innerHTML, before); assert.equal(x.fields.hiddenTitle.value, '较新标题'); assert.deepEqual(x.writes, []); x.assertReleased();
});
test('a queued newer import failure does not allow the older delayed read to overwrite the page', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting();
  const second = x.run('second'); x.gates.set('second', { promise: Promise.resolve({ ok: false, error: 'new read failed' }) });
  g.resolve({ ok: true, html: 'first' }); await assert.rejects(pending, /读取期间/); await assert.rejects(second, /new read failed/);
  assert.deepEqual(x.writes, []); assert.deepEqual(x.requests, ['first', 'second']); x.assertReleased();
});
test('queued imports stay serial and only the latest current snapshot is written', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); const second = x.run('second');
  assert.deepEqual(x.requests, ['first']); g.resolve({ ok: true, html: 'first' }); await assert.rejects(pending, /读取期间/); await second;
  assert.deepEqual(x.requests, ['first', 'second']); assert.equal(x.body.textContent, '新正文-second'); assert.deepEqual(x.writes, ['body', 'title', 'metadata']); x.assertReleased();
});
test('editing while a newer import waits in the serial queue cancels that snapshot too', async () => {
  const x = fixture(), g = x.hold(), pending = x.run('first'); await x.waiting(); const second = x.run('second');
  x.bodyDocument.fire(x.body); g.resolve({ ok: true, html: 'first' }); await assert.rejects(pending, /读取期间/); await assert.rejects(second, /读取期间/);
  assert.deepEqual(x.requests, ['first']); assert.deepEqual(x.writes, []); x.assertReleased();
});
for (const stage of ['tail decoding', 'upstream rejection']) test(`${stage} failure releases all read listeners without changing the editor`, async () => {
  const x = fixture(); if (stage === 'tail decoding') x.context.validatedTailImageFile = async () => { throw Error('decode failed'); };
  else x.context.chrome.runtime.sendMessage = async () => { throw Error('upstream failed'); };
  await assert.rejects(x.run('first'), /failed/); assert.deepEqual(x.writes, []); x.assertReleased();
});
test('ordinary successful imports can run sequentially after prior cleanup', async () => {
  const x = fixture(); await x.run('first'); await x.run('second'); assert.equal(x.body.textContent, '新正文-second'); x.assertReleased();
});
test('replacement fallback checks a newer write intent before retrying a stale paste', async () => {
  const code = source.slice(source.indexOf('  async function replaceEditableVerified('), source.indexOf('  function markdownCodeVerifier('));
  const g = gate(), writes = []; let current = true;
  const c = vm.createContext({ pasteIntoEditable: () => writes.push('initial'), waitForEditableText: async () => { await g.promise; return false; } });
  vm.runInContext(code, c); const pending = c.replaceEditableVerified({}, 'old', 'old', 'failed', () => true, () => { if (!current) throw Error('newer intent'); });
  current = false; g.resolve(); await assert.rejects(pending, /newer intent/); assert.deepEqual(writes, ['initial']);
});

function installExistingTail(x) {
  const tail = { remove() { x.body.innerHTML = x.body.innerHTML.replace('<img src="/tail.png">', ''); } };
  x.context.matchingImage = element => element.innerHTML.includes('/tail.png') ? tail : null;
  x.context.tailImageBlock = () => tail;
  x.body.append = () => { x.writes.push('tail restore'); x.body.innerHTML += '<img src="/tail.png">'; };
}
test('an old import waiting after its first paste must not restore its tail into newer Markdown', async () => {
  const x = fixture(), g = gate(); let entered = false; installExistingTail(x);
  x.context.replaceEditableVerified = async (element, html, text, message, verify, ensureCurrent) => { element.innerHTML = html; entered = true; await g.promise; ensureCurrent(); };
  const pending = x.run('first'); await until(() => entered); await x.context.handleAction('APPLY_MARKDOWN', {});
  const before = x.body.innerHTML; g.resolve(); await assert.rejects(pending, /读取期间/);
  assert.equal(x.body.innerHTML, before); assert.equal(x.fields.hiddenTitle.value, '较新标题'); assert.deepEqual(x.writes, []); x.assertReleased();
});
test('a genuine failed write still restores its existing tail when the old operation owns the editor', async () => {
  const x = fixture(); installExistingTail(x);
  x.context.replaceEditableVerified = async element => { element.innerHTML = '<p>failed partial write</p>'; throw Error('synthetic write failure'); };
  await assert.rejects(x.run('first'), /synthetic write failure/);
  assert.match(x.body.innerHTML, /tail\.png/); assert.deepEqual(x.writes, ['tail restore']); assert.equal(x.fields.hiddenTitle.value, '旧-hiddenTitle'); x.assertReleased();
});
