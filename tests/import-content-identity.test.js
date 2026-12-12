const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { parseFragment } = require('parse5');
const source = fs.readFileSync(process.env.MOLI_IDENTITY_SOURCE || path.join(__dirname, '../extension/content-script.js'), 'utf8');
const start = source.indexOf('  function importContentIdentity(');
const functions = start >= 0 ? source.slice(start, source.indexOf('  function matchingImage(')) : '';
const fragment = html => Object.assign(parseFragment(html), { baseURI: 'https://source.example/articles/one' });
const context = vm.createContext({ URL, MoliArticleHtml: { parseInertHtml: fragment }, matchingImage: () => null });
vm.runInContext(functions, context);
const identity = html => { assert.equal(typeof context.importContentIdentity, 'function'); return context.importContentIdentity(fragment(html)); };
for (const [name, before, after] of [
  ['same words different image', '<p>正文</p><img src="/a.png">', '<p>正文</p><img src="/b.png">'],
  ['same link label different target', '<a href="/a">点击</a>', '<a href="/b">点击</a>'],
  ['missing image', '<p>正文</p><img src="/a.png">', '<p>正文</p>'],
  ['extra image', '<img src="/a.png">', '<img src="/a.png"><img src="/b.png">'],
  ['image order', '<img src="/a.png"><img src="/b.png">', '<img src="/b.png"><img src="/a.png">'],
  ['image text placement', '图前<img src="/a.png">图后', '<img src="/a.png">图前图后'],
  ['image alt', '<img src="/a.png" alt="甲">', '<img src="/a.png" alt="乙">'],
  ['link removed', '<a href="/a">正文</a>', '正文'],
  ['link association', '<a href="/a">甲</a>乙', '甲<a href="/a">乙</a>'],
  ['image link association', '<a href="/a"><img src="/a.png"></a>', '<a href="/a"></a><img src="/a.png">'],
  ['heading level', '<h2>标题</h2>', '<p>标题</p>'],
  ['table structure', '<table><tr><td>甲</td><td>乙</td></tr></table>', '<p>甲乙</p>'],
  ['table colspan', '<table><tr><td colspan="2">甲</td></tr></table>', '<table><tr><td>甲</td></tr></table>'],
  ['table rowspan', '<table><tr><td rowspan="2">甲</td></tr></table>', '<table><tr><td>甲</td></tr></table>'],
  ['ordered list start', '<ol start="3"><li>甲</li></ol>', '<ol><li>甲</li></ol>'],
  ['ordered list type', '<ol type="I"><li>甲</li></ol>', '<ol><li>甲</li></ol>'],
  ['ordered list direction', '<ol reversed><li>甲</li></ol>', '<ol><li>甲</li></ol>'],
  ['list item value', '<ol><li value="7">甲</li></ol>', '<ol><li>甲</li></ol>'],
  ['code structure', '<pre><code>code()</code></pre>', '<p>code()</p>'],
  ['ZWJ text remains meaningful', '<p>👨‍👩‍👧‍👦</p>', '<p>👨👩👧👦</p>'],
]) test(`import identity distinguishes ${name}`, () => assert.notEqual(identity(before), identity(after)));
for (const [name, before, after] of [
  ['editor wrappers and markers', '<p>甲<a href="/a">乙</a><img src="/a.png"></p>', '<section class="editor"><div data-editor="1">甲</div><p><a href="/a" target="_blank" rel="noopener"><span>乙</span></a><img src="/a.png" class="upload" data-editor="yes"></p></section>'],
  ['relative and normalized absolute URLs', '<a href="../next">链接</a><img src="/a/../b.png">', '<a href="https://SOURCE.example:443/next">链接</a><img src="https://source.example/b.png">'],
  ['entities and text wrappers', '<p>A &amp; B</p>', '<div>A <span>&amp;</span> B</div>'],
  ['implicit reversed list start', '<ol reversed><li>甲</li><li>乙</li></ol>', '<ol reversed start="2"><li>甲</li><li>乙</li></ol>'],
  ['default list and cell attributes', '<ol><li>甲</li></ol><table><tr><td>乙</td></tr></table>', '<ol start="1" type="1"><li>甲</li></ol><table><tbody><tr><td colspan="1" rowspan="1">乙</td></tr></tbody></table>'],
]) test(`import identity accepts ${name}`, () => assert.equal(identity(before), identity(after)));
test('import identity excludes only the known tail image and retains article images', () => {
  const root = fragment('<p>正文</p><img src="/article.png"><p><img src="/tail.png"></p>');
  const tail = root.childNodes.at(-1).childNodes[0];
  assert.equal(context.importContentIdentity(root, { omit: tail }), identity('<p>正文</p><img src="/article.png">'));
  assert.notEqual(context.importContentIdentity(root, { omit: tail }), identity('<p>正文</p>'));
});
function flow({ before, desired, failure = false }) {
  const body = fragment(before); body.dataset = { moliImport: 'forced-identical-hash' };
  const changes = [], article = { title: '新标题', sourceUrl: 'https://mp.weixin.qq.com/s/new', content: desired };
  const text = root => (root.nodeName === '#text' ? root.value : (root.childNodes || []).map(text).join(''));
  const c = vm.createContext({ URL, captureImportRead: () => ({ editor: body, check() {}, release() {} }), MoliArticleHtml: { parseInertHtml: fragment }, chrome: { runtime: { async sendMessage() { return { ok: true }; } } },
    validatedTailImageFile: async () => null, parseWechatArticle: () => article, attributionBlock: () => '', editorNote: () => '',
    imageWarnings: () => [], transformedTitle: t => t, currentTitle: () => '原标题', setTitle: async () => changes.push('title'),
    setArticleMetadata: async () => changes.push('metadata'), findBodyEditor: () => body, contentFingerprint: () => 'forced-identical-hash',
    tailImageBlock: () => null, matchingImage: () => null, plainTextFromHtml: html => text(fragment(html)),
    normalizedText: value => String(value || '').replace(/\s/g, ''), pasteImageIntoEditable: async () => ({}),
    async replaceEditableVerified(element, html, _text, _message, verify) {
      changes.push('body'); if (failure) throw Error('synthetic body failure');
      element.childNodes = fragment(html).childNodes; assert(verify(element));
    } });
  Object.defineProperty(body, 'textContent', { get: () => text(body) });
  vm.runInContext(functions + source.slice(source.indexOf('  function editableMatchesText('), source.indexOf('  async function appendEditableVerified('))
    + source.slice(source.indexOf('  async function importRepost('), source.indexOf('  function nativeRepostNotReady(')), c);
  return { c, body, changes, run: () => c.importRepost({ permissionConfirmed: true, url: article.sourceUrl }) };
}
for (const [name, before, desired] of [
  ['image', '<p>正文</p><img src="/old.png">', '<p>正文</p><img src="/new.png">'],
  ['link', '<a href="/old">正文</a>', '<a href="/new">正文</a>'],
]) test(`import flow replaces changed ${name} despite equal text and forced equal hash, then writes metadata`, async () => {
  const f = flow({ before, desired }); await f.run(); assert.deepEqual(f.changes, ['body', 'title', 'metadata']);
});
test('import flow skips an actually equivalent body and still updates metadata', async () => {
  const f = flow({ before: '<div>正文</div><img src="/a.png">', desired: '<p>正文</p><img src="/a.png">' });
  const result = await f.run(); assert.deepEqual(f.changes, ['title', 'metadata']); assert.match(result.warnings.join(''), /跳过重复写入/);
});
test('import flow leaves title and source unchanged when body replacement fails', async () => {
  const f = flow({ before: '<p>正文</p><img src="/old.png">', desired: '<p>正文</p><img src="/new.png">', failure: true });
  await assert.rejects(f.run(), /synthetic body failure/); assert.deepEqual(f.changes, ['body']);
});

test('verified replacement waits for resources even when its text already matches', async () => {
  const body = fragment('<p>正文</p><img src="/old.png">');
  const text = root => root.nodeName === '#text' ? root.value : (root.childNodes || []).map(text).join('');
  Object.defineProperty(body, 'textContent', { get: () => text(body) });
  const c = vm.createContext({ URL, Date, setTimeout, matchingImage: () => null,
    MoliArticleHtml: { parseInertHtml: fragment }, normalizedText: value => String(value || '').replace(/\s/g, '') });
  vm.runInContext(functions + source.slice(source.indexOf('  function editableMatchesText('), source.indexOf('  async function appendEditableVerified('))
    + source.slice(source.indexOf('  async function waitForEditableText('), source.indexOf('  async function replaceEditableVerified(')), c);
  const verify = c.importContentVerifier('<p>正文</p><img src="/new.png">');
  assert.equal(await c.waitForEditableText(body, '正文', 0, verify), false);
  setTimeout(() => { body.childNodes = fragment('<p>正文</p><img src="/new.png">').childNodes; }, 20);
  assert.equal(await c.waitForEditableText(body, '正文', 200, verify), true);
});
