const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const Backup = require('../public/backup-document.js');
const Store = require('../public/local-store.js');
const TextFile = require('../extension/lib/text-file.js');
const { localIdb } = require('./helpers/local-idb.cjs');
const doc = changes => Store.normalizeDocument({ version: 1, mode: 'write', markdown: '# 备份文章\n\n中文😀', author: '作者', ...changes });
const backup = changes => ({ format: 'moli-local-backup', version: 2, currentPage: doc(), ...changes });
const read = value => Backup.read(JSON.stringify(value));

test('the exported page snapshot includes unsaved input and takes priority over stored history', () => {
  const value = backup({ records: { document: { raw: JSON.stringify(doc({ markdown: '# 较早保存' })) }, 'wechat-draft-state': { phase: 'unknown' } }, values: { 'moli-document': JSON.stringify(doc({ markdown: '# 更早保存' })) } });
  assert.deepEqual(read(value), doc());
  assert.equal(Object.hasOwn(read(value), 'wechat-draft-state'), false);
});
for (const [name, value] of [
  ['database article', { format: 'moli-local-backup', version: 2, records: { document: { raw: JSON.stringify(doc()) } } }],
  ['version one document', { format: 'moli-local-backup', version: 1, values: { 'moli-document': JSON.stringify(doc()) } }],
  ['version one individual keys', { format: 'moli-local-backup', version: 1, values: { 'moli-current': '# 备份文章\n\n中文😀', 'moli-author': '作者', 'moli-theme': 'clear' } }],
]) test(`recover ${name} without a page snapshot`, () => assert.deepEqual(read(value), doc()));

test('an intentional blank page is recoverable', () => assert.equal(read(backup({ currentPage: doc({ markdown: '' }) })).markdown, ''));
test('repost structure and typography survive document selection', () => {
  const article = doc({ mode: 'repost', importedHtml: '<table><tbody><tr><th rowspan="0">组</th><td>甲</td></tr><tr><td>乙</td></tr></tbody></table>', importedMeta: { title: '转载', sourceUrl: 'https://mp.weixin.qq.com/s/synthetic' }, insertContent: '说明', position: 'bottom', theme: 'zen', fontSize: 19 });
  assert.deepEqual(read(backup({ currentPage: article })), article);
});
for (const [name, value] of [
  ['wrong format', backup({ format: 'other' })], ['future version', backup({ version: 3 })],
  ['invalid preferred page', backup({ currentPage: null, records: { document: { raw: JSON.stringify(doc()) } } })],
  ['invalid document mode', backup({ currentPage: { ...doc(), mode: 'unknown' } })],
  ['invalid database record', { format: 'moli-local-backup', version: 2, records: { document: { raw: '{' } }, values: { 'moli-document': JSON.stringify(doc()) } }],
  ['missing article', { format: 'moli-local-backup', version: 2, records: { drafts: '[]' } }],
  ['nontext legacy content', { format: 'moli-local-backup', version: 1, values: { 'moli-current': false } }],
  ['nonobject root', []],
]) test(`invalid backup refuses ${name}`, () => assert.throws(() => read(value)));
test('malformed JSON refuses import', () => assert.throws(() => Backup.read('{'), /JSON/));

const appSource = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const handler = appSource.slice(appSource.indexOf('async function importBackupArticle()'), appSource.indexOf('async function exportLocalData()'));
function fixture({ readFile, sanitize } = {}) {
  const current = doc({ markdown: '# 当前内容必须保留' });
  const idb = localIdb({ document: { version: 1, revision: 'current', raw: JSON.stringify(current) }, 'document-meta': { version: 1, everSaved: true }, 'wechat-draft-state': { sentinel: 'current-publishing-receipt' } });
  const store = Store.createShared(() => ({ getItem() { return null; } }), {}, { indexedDB: idb.indexedDB });
  const nodes = new Map(), messages = [], refreshes = [];
  const node = id => { if (!nodes.has(id)) nodes.set(id, { disabled: false, value: 'selected.json', textContent: '导入备份文章', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } }); return nodes.get(id); };
  node('#backupFileInput').files = [{ arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(backup())).buffer }];
  node('#draftsModal').open = true;
  const context = vm.createContext({ editorReady: true, backupImportInFlight: false, $: node,
    MoliBackupDocument: Backup, MoliTextFile: { readTextFile: readFile || TextFile.readTextFile },
    sanitizeImportedHtml: sanitize || (html => html), getTitleFromMarkdown: text => text.split('\n')[0].replace(/^# /, ''), localStore: store,
    toast: (text, type) => messages.push({ text, type }), showDrafts: async () => refreshes.push(true) });
  vm.runInContext(handler + '\nglobalThis.importFile = importBackupArticle;', context);
  return { ...idb, store, node, context, messages, refreshes, importFile: context.importFile };
}

test('import appends a local draft without changing current article or publishing receipts', async () => {
  const f = fixture(), before = structuredClone(f.values);
  await f.importFile();
  assert.deepEqual(f.values.document, before.document);
  assert.deepEqual(f.values['wechat-draft-state'], before['wechat-draft-state']);
  assert.equal(JSON.parse(f.values.drafts)[0].title, '备份：备份文章');
  assert.deepEqual(JSON.parse(f.values.drafts)[0].document, doc());
  assert.equal(f.refreshes.length, 1); assert.match(f.messages.at(-1).text, /未替换/);
});
test('pending import preserves a later saved edit and does not reopen a closed dialog', async () => {
  let finish;
  const f = fixture({ readFile: () => new Promise(resolve => { finish = resolve; }) });
  const pending = f.importFile();
  f.node('#draftsModal').open = false;
  const loaded = await f.store.readDocument();
  assert.equal((await f.store.saveDocument({ ...loaded.document, markdown: '# 用户继续输入' }, { baseDocument: loaded.document, baseRevision: loaded.revision })).ok, true);
  await f.importFile();
  assert.equal(f.node('#importBackupButton').disabled, true);
  finish(JSON.stringify(backup())); await pending;
  assert.equal(JSON.parse(f.values.drafts).length, 1);
  assert.equal((await f.store.readDocument()).document.markdown, '# 用户继续输入');
  assert.equal(f.refreshes.length, 0); assert.equal(f.node('#draftsModal').open, false);
  assert.equal(f.node('#importBackupButton').disabled, false);
});
for (const failure of ['failPutKey', 'failCommit']) test(`storage ${failure} does not report success or alter prior articles`, async () => {
  const f = fixture(); await f.store.readDrafts();
  const before = structuredClone(f.values);
  f.controls[failure] = failure === 'failPutKey' ? 'drafts' : true;
  await f.importFile(); assert.deepEqual(f.values, before);
  assert.equal(f.messages.at(-1).type, 'error'); assert.equal(f.refreshes.length, 0);
  assert.equal(f.node('#backupFileInput').value, '');
  f.controls[failure] = false; await f.importFile(); assert.equal(JSON.parse(f.values.drafts).length, 1);
});
test('invalid encoded bytes stop before creating any saved record', async () => {
  const f = fixture(); f.node('#backupFileInput').files = [{ arrayBuffer: async () => Uint8Array.from([0xc3, 0x28]).buffer }];
  const before = structuredClone(f.values); await f.importFile();
  assert.deepEqual(f.values, before); assert.match(f.messages.at(-1).text, /编码/);
});
test('repost HTML is sanitized before a draft can be saved', async () => {
  const f = fixture({ readFile: async () => JSON.stringify(backup({ currentPage: doc({ mode: 'repost', importedHtml: '<p>内容</p><script>bad()</script>', importedMeta: { title: '转载' } }) })), sanitize: html => html.replace(/<script>.*?<\/script>/, '') });
  await f.importFile(); assert.equal(JSON.parse(f.values.drafts)[0].document.importedHtml, '<p>内容</p>');
});
