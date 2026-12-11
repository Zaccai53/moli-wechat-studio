const test = require('node:test');
const assert = require('node:assert/strict');
const { createShared, mergeDocuments, normalizeDocument } = require('../public/local-store.js');
const { localIdb } = require('./helpers/local-idb.cjs');
const doc = changes => normalizeDocument({ version: 1, mode: 'write', markdown: '# 原文', author: '作者', ...changes });
function fixture(legacy = {}, records = {}) {
  const idb = localIdb(records), raw = { ...legacy }, failures = {};
  const storage = { getItem(key) { if (failures.get) throw new Error('Legacy read denied'); return raw[key] ?? null; },
    setItem() { throw new Error('New store must not write the old backend'); } };
  const make = () => createShared(() => storage, { markdown: '# 示例', author: '默认作者' }, { indexedDB: idb.indexedDB });
  return { ...idb, raw, failures, make, store: make() };
}
const loadedOptions = saved => ({ baseDocument: saved.document, baseRevision: saved.revision });
async function update(store, loaded, changes, options = {}) {
  return store.saveDocument({ ...loaded.document, ...changes }, { ...loadedOptions(loaded), ...options });
}

test('different article and layout changes merge without carrying an old article back', () => {
  const base = doc(), a = doc({ markdown: '# 新正文', author: '新作者' }), b = doc({ fontSize: 19 });
  const result = mergeDocuments(base, b, a);
  assert.equal(result.ok, true); assert.equal(result.document.markdown, '# 新正文');
  assert.equal(result.document.author, '新作者'); assert.equal(result.document.fontSize, 19);
});
for (const field of ['mode', 'markdown', 'importedHtml', 'importedMeta', 'author', 'digest', 'insertContent', 'position']) {
  test(`body and ${field} remain one conflict group`, () => {
    const changes = { mode: 'repost', markdown: '# 本页', importedHtml: '<p>本页</p>', importedMeta: { title: '本页' },
      author: '本页作者', digest: '本页摘要', insertContent: '本页荐语', position: 'bottom' };
    const result = mergeDocuments(doc(), doc({ [field]: changes[field] }), doc({ markdown: '# 其他页' }));
    assert.equal(result.ok, false); assert.deepEqual(result.conflicts, ['mode']);
  });
}
test('same new body is not a conflict; independent style fields retain both changes', () => {
  const result = mergeDocuments(doc(), doc({ markdown: '# 相同', theme: 'zen' }), doc({ markdown: '# 相同', fontSize: 18 }));
  assert.equal(result.ok, true); assert.equal(result.document.fontSize, 18); assert.equal(result.document.theme, 'zen');
});
test('different values of the same style field conflict', () => {
  assert.equal(mergeDocuments(doc(), doc({ fontSize: 18 }), doc({ fontSize: 19 })).ok, false);
});
test('an explicit clear at the original empty value still conflicts with a newly saved body', () => {
  const base = doc({ markdown: '' });
  const result = mergeDocuments(base, base, doc({ markdown: '# 另一页' }), { changedGroups: ['mode'] });
  assert.equal(result.ok, false); assert.equal(result.document.markdown, '');
});
test('a layout field explicitly returned to its old value is not treated as untouched', () => {
  const result = mergeDocuments(doc(), doc(), doc({ fontSize: 19 }), { changedGroups: ['fontSize'] });
  assert.equal(result.ok, false); assert.equal(result.document.fontSize, 16);
});
test('post-click input returned to its original value survives a remote body merge', () => {
  const snapshot = doc(), current = doc(), saved = doc({ markdown: '# 其他页面的新正文' });
  const result = mergeDocuments(snapshot, current, saved, { changedGroups: ['mode'] });
  assert.equal(result.ok, false); assert.equal(result.document.markdown, snapshot.markdown);
});
test('reviewed clear at an unchanged local value archives the other article before saving empty', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc({ markdown: '' })) });
  const base = await f.store.readDocument(), latest = await update(f.store, base, { markdown: '# 另一页' });
  const conflict = await update(f.store, base, { markdown: '' }, { changedGroups: ['mode'] });
  assert.equal(conflict.conflict, true);
  const saved = await update(f.store, base, { markdown: '' }, { changedGroups: ['mode'], overrideRevision: latest.revision });
  assert.equal(saved.ok, true); assert.equal(saved.document.markdown, '');
  assert.equal((await f.store.readDrafts()).drafts[0].document.markdown, '# 另一页');
});
test('legacy migration preserves empty values, raw bytes and unknown document metadata', async () => {
  const original = JSON.stringify({ ...doc({ markdown: '', author: '' }), future: { keep: true } }, null, 2);
  const f = fixture({ 'moli-document': original }); const saved = await f.store.readDocument();
  assert.equal(saved.document.markdown, ''); assert.equal(saved.document.author, '');
  assert.equal(f.values.document.raw, original); assert.equal(f.values['document-legacy']['moli-document'], original);
  assert.equal((await update(f.store, saved, { fontSize: 18 })).ok, true);
  assert.deepEqual(JSON.parse(f.values.document.raw).future, { keep: true }); assert.equal(f.raw['moli-document'], original);
});
test('old individual keys migrate including intentional empty article and author', async () => {
  const f = fixture({ 'moli-current': '', 'moli-author': '', 'moli-theme': 'unknown' });
  const loaded = await f.store.readDocument(); assert.equal(loaded.found, true);
  assert.equal(loaded.document.markdown, ''); assert.equal(loaded.document.author, ''); assert.equal(loaded.document.theme, 'clear');
});
test('two pages saving disjoint fields retain both changes and return the merged document', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()) }), b = f.make();
  const [a0, b0] = await Promise.all([f.store.readDocument(), b.readDocument()]);
  const [a, savedB] = await Promise.all([update(f.store, a0, { markdown: '# A' }), update(b, b0, { fontSize: 19 })]);
  assert.equal(a.ok, true); assert.equal(savedB.ok, true);
  const final = await b.readDocument(); assert.equal(final.document.markdown, '# A'); assert.equal(final.document.fontSize, 19);
});
test('two conflicting saves leave the first committed article unchanged', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()) }), b = f.make();
  const [a0, b0] = await Promise.all([f.store.readDocument(), b.readDocument()]);
  const [a, savedB] = await Promise.all([update(f.store, a0, { markdown: '# A' }), update(b, b0, { markdown: '# B' })]);
  assert.equal(a.ok, true); assert.equal(savedB.conflict, true); assert.equal(savedB.document.markdown, '# A');
  assert.equal((await b.readDocument()).document.markdown, '# A');
});
test('reviewed overwrite is conditional and atomically archives the replaced version', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()) }), b = f.make();
  const a0 = await f.store.readDocument(), b0 = await b.readDocument();
  const a = await update(f.store, a0, { markdown: '# A', fontSize: 18 });
  const conflict = await update(b, b0, { markdown: '# B' });
  const saved = await update(b, b0, { markdown: '# B' }, { overrideRevision: conflict.revision });
  assert.equal(saved.ok, true); assert.equal(saved.document.markdown, '# B'); assert.equal(saved.document.fontSize, 18);
  const drafts = await b.readDrafts(); assert.equal(drafts.drafts.length, 1); assert.equal(drafts.drafts[0].document.markdown, '# A');
  assert.equal(JSON.parse(f.values.drafts)[0].originalRaw, JSON.stringify(a.document));
});
test('another change after the warning requires a new decision and performs no overwrite', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()) }), b = f.make();
  const a0 = await f.store.readDocument(), b0 = await b.readDocument();
  const a = await update(f.store, a0, { markdown: '# A' });
  const conflict = await update(b, b0, { markdown: '# B' });
  await update(f.store, a, { markdown: '# A 再修改' });
  const before = structuredClone(f.values);
  const result = await update(b, b0, { markdown: '# B' }, { overrideRevision: conflict.revision });
  assert.equal(result.conflict, true); assert.equal(result.document.markdown, '# A 再修改'); assert.deepEqual(f.values, before);
});
test('failed archive rolls back the current article and draft history together', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()) });
  const base = await f.store.readDocument(); await f.store.readDrafts();
  const latest = await update(f.store, base, { markdown: '# 新版' });
  const before = structuredClone(f.values); f.controls.failPutKey = 'drafts';
  const result = await update(f.store, base, { markdown: '# 替换' }, { overrideRevision: latest.revision });
  assert.equal(result.ok, false); assert.match(result.error, /空间不足/); assert.deepEqual(f.values, before);
});
test('transaction commit failure leaves prior document bytes unchanged and can retry', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()) }), base = await f.store.readDocument();
  const before = structuredClone(f.values); f.controls.failCommit = true;
  const failed = await update(f.store, base, { markdown: '# 本页输入' });
  assert.equal(failed.ok, false); assert.deepEqual(f.values, before);
  f.controls.failCommit = false; assert.equal((await update(f.store, base, { markdown: '# 本页输入' })).ok, true);
});
test('simultaneous first migrations and draft writes retain both snapshots', async () => {
  const f = fixture(), b = f.make();
  const [a, resultB] = await Promise.all([f.store.saveDraft(doc({ markdown: '# A' }), 'A'), b.saveDraft(doc({ markdown: '# B' }), 'B')]);
  assert.equal(a.ok, true); assert.equal(resultB.ok, true);
  const drafts = await b.readDrafts(); assert.deepEqual(new Set(drafts.drafts.map(d => d.title)), new Set(['A', 'B']));
  assert.notEqual(drafts.drafts[0].id, drafts.drafts[1].id);
});
test('a transaction already aborted during put returns failure without an uncaught second abort', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()) }), base = await f.store.readDocument();
  const before = structuredClone(f.values); f.controls.abortOnPutKey = 'document';
  const result = await update(f.store, base, { markdown: '# 保留输入' });
  assert.equal(result.ok, false); assert.deepEqual(f.values, before);
});
test('draft history is capped at 20 and preserves valid future metadata', async () => {
  const old = Array.from({ length: 20 }, (_, i) => ({ id: `old-${i}`, title: `旧${i}`, document: doc(), future: i }));
  const f = fixture({ 'moli-drafts': JSON.stringify(old) });
  await f.store.saveDraft(doc(), '新增');
  const raw = JSON.parse(f.values.drafts); assert.equal(raw.length, 20); assert.equal(raw[1].future, 0); assert.equal(raw[19].future, 18);
});
test('malformed current bytes are preserved before a successful repair', async () => {
  const f = fixture({ 'moli-document': '{broken' }), base = await f.store.readDocument();
  assert.match(base.issue, /数据异常/); assert.equal((await update(f.store, base, { markdown: '# 修复' })).ok, true);
  assert.equal(f.values['document-recovery'], '{broken'); assert.equal(f.raw['moli-document'], '{broken');
});
test('different existing document recovery prevents replacement', async () => {
  const f = fixture({ 'moli-document': '{new', 'moli-document-recovery': '{older' });
  const base = await f.store.readDocument(), before = structuredClone(f.values);
  assert.equal((await update(f.store, base, { markdown: '# 修复' })).ok, false); assert.deepEqual(f.values, before);
});
test('a partial legacy history preserves exact raw bytes before keeping valid snapshots', async () => {
  const raw = JSON.stringify([null, { id: 'legacy', markdown: '# 旧草稿', title: '旧' }]);
  const f = fixture({ 'moli-drafts': raw }); assert.match((await f.store.readDrafts()).issue, /部分/);
  assert.equal((await f.store.saveDraft(doc(), '新')).ok, true); assert.equal(f.values['drafts-recovery'], raw);
  assert.deepEqual((await f.store.readDrafts()).drafts.map(d => d.title), ['新', '旧']);
});
test('history recovery conflict blocks both forced article replacement and archive', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()), 'moli-drafts': '{new', 'moli-drafts-recovery': '{old' });
  const base = await f.store.readDocument(); await f.store.readDrafts(); const before = structuredClone(f.values);
  const result = await update(f.store, base, { markdown: '# 替换' }, { overrideRevision: base.revision });
  assert.equal(result.ok, false); assert.match(result.error, /未覆盖原数据/); assert.deepEqual(f.values, before);
});
test('snapshot writes remain independent when current document writes fail', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()) }); const base = await f.store.readDocument();
  f.controls.failPutKey = 'document'; assert.equal((await update(f.store, base, { markdown: '# 输入' })).ok, false);
  assert.equal((await f.store.saveDraft(doc({ markdown: '# 输入' }), '独立快照')).ok, true);
  assert.equal((await f.store.readDrafts()).drafts[0].document.markdown, '# 输入');
});
test('failed initial legacy reads stop migration and retry detects unseen article changes', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc({ markdown: '# 未读取的原稿' })) });
  f.failures.get = true; const base = await f.store.readDocument(); assert.match(base.issue, /无法读取/);
  assert.equal((await update(f.store, base, { markdown: '# 本页输入' })).ok, false); assert.deepEqual(f.values, {});
  f.failures.get = false; const result = await update(f.store, base, { markdown: '# 本页输入' });
  assert.equal(result.conflict, true); assert.equal(result.document.markdown, '# 未读取的原稿');
});
test('database open failures retry without writing legacy storage', async () => {
  const f = fixture(); f.controls.failOpen = true;
  const base = await f.store.readDocument(); assert.match(base.issue, /无法读取/);
  assert.equal((await update(f.store, base, { markdown: '# 输入' })).ok, false);
  f.controls.failOpen = false; assert.equal((await update(f.store, base, { markdown: '# 输入' })).ok, true); assert.deepEqual(f.raw, {});
});
test('canonical reads do not resurrect stale legacy after another page removed the article', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc({ markdown: '# 旧记录' })) }); const base = await f.store.readDocument();
  delete f.values.document; const removed = await f.store.readDocument();
  assert.equal(removed.document.markdown, ''); assert.match(removed.issue, /移除/);
  const result = await update(f.store, base, { fontSize: 18 }); assert.equal(result.conflict, true); assert.equal(f.values.document, undefined);
});
test('canonical reads tolerate unavailable legacy storage; full export reports incomplete access', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc()) }); const base = await f.store.readDocument();
  f.failures.get = true; assert.equal((await f.store.readDocument()).document.markdown, '# 原文');
  assert.equal((await update(f.store, base, { fontSize: 18 })).ok, true); assert.equal((await f.store.exportData()).ok, false);
});
test('full restore requires the loaded revision and archives the previous article', async () => {
  const f = fixture({ 'moli-document': JSON.stringify(doc({ fontSize: 19 })) }); const base = await f.store.readDocument();
  const result = await f.store.saveDocument(doc({ markdown: '# 草稿', fontSize: 16 }), { ...loadedOptions(base), replaceAll: true });
  assert.equal(result.ok, true); assert.equal(result.document.fontSize, 16);
  assert.equal((await f.store.readDrafts()).drafts[0].document.fontSize, 19);
  const conflict = await f.store.saveDocument(doc(), { ...loadedOptions(base), replaceAll: true }); assert.equal(conflict.conflict, true);
});
test('export includes unchanged legacy bytes, canonical records and raw recovery', async () => {
  const f = fixture({ 'moli-document': '{broken', 'moli-drafts': '[]' }); const base = await f.store.readDocument();
  await update(f.store, base, { markdown: '# 已修复' }); const exported = await f.store.exportData();
  assert.equal(exported.ok, true); assert.equal(exported.data.version, 2);
  assert.equal(exported.data.values['moli-document'], '{broken'); assert.equal(exported.data.records['document-recovery'], '{broken');
  assert.equal(JSON.parse(exported.data.records.document.raw).markdown, '# 已修复');
});
test('unrecognized canonical record and metadata stop saves instead of falling back to legacy', async () => {
  for (const record of [{ 'document-meta': { version: 2 } }, { 'document-meta': { version: 1, everSaved: true }, document: { future: true } }]) {
    const f = fixture({ 'moli-document': JSON.stringify(doc()) }, record); const before = structuredClone(f.values);
    const base = await f.store.readDocument(); assert.match(base.issue, /无法读取/);
    assert.equal((await update(f.store, base, { markdown: '# 不覆盖' })).ok, false); assert.deepEqual(f.values, before);
  }
});
test('backup remains read-only and exports unrecognized metadata without repairing it', async () => {
  const initial = { 'document-meta': { version: 99, future: true }, document: { opaque: 'retain exact structure' } };
  const f = fixture({ 'moli-drafts': '{unparsed legacy' }, initial); f.controls.failCommit = true;
  const exported = await f.store.exportData();
  assert.equal(exported.ok, true); assert.deepEqual(exported.data.records, initial);
  assert.equal(exported.data.values['moli-drafts'], '{unparsed legacy'); assert.deepEqual(f.values, initial); assert.deepEqual(f.writes, []);
});
