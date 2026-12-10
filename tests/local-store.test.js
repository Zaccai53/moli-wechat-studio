const test = require('node:test');
const assert = require('node:assert/strict');
const { create, normalizeDocument } = require('../public/local-store.js');

function fixture(values = {}) {
  const saved = { ...values };
  const failures = {};
  const storage = {
    getItem(key) { if (failures.get) throw new Error('blocked'); return saved[key] ?? null; },
    setItem(key, value) {
      if (failures.set || failures.key === key) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      saved[key] = String(value);
    }
  };
  return { saved, failures, store: create(() => storage, { markdown: '# 示例', author: '作者' }) };
}
const document = overrides => normalizeDocument({ version: 1, mode: 'write', markdown: '# 本文', ...overrides });

test('legacy content remains readable, including an intentionally empty draft and author', () => {
  const { store, saved } = fixture({ 'moli-current': '', 'moli-author': '', 'moli-theme': 'unknown' });
  const result = store.readDocument();
  assert.equal(result.document.markdown, '');
  assert.equal(result.document.author, '');
  assert.equal(result.document.theme, 'clear');
  assert.equal(result.found, true);
  assert.equal(saved['moli-current'], '');
});

test('unavailable storage does not prevent loading a working editor document', () => {
  const { store, failures } = fixture(); failures.get = true;
  const result = store.readDocument();
  assert.equal(result.document.markdown, '# 示例');
  assert.match(result.issue, /无法读取/);
  assert.equal(store.saveDocument(document()).ok, false);
  assert.equal(store.saveDraft(document(), '本文').ok, false);
});

test('one current-document write retains repost content, note and all style settings', () => {
  const { store, saved } = fixture({ 'moli-current': '# 旧稿' });
  const desired = document({ mode: 'repost', importedHtml: '<p>转载原文</p>', importedMeta: { title: '转载标题', sourceUrl: 'https://mp.weixin.qq.com/s/fixture' },
    theme: 'pulse', rhythm: 'airy', fontSize: 18, contentWidth: 90, author: '新作者', digest: '摘要', insertContent: '编者按', position: 'bottom' });
  assert.equal(store.saveDocument(desired).ok, true);
  assert.deepEqual(store.readDocument().document, desired);
  assert.equal(saved['moli-current'], '# 旧稿');
});

test('quota failures retain the previous saved document and allow a later retry', () => {
  const { store, saved, failures } = fixture();
  store.saveDocument(document()); const previous = saved['moli-document'];
  failures.set = true;
  assert.equal(store.saveDocument(document({ markdown: '# 新稿' })).ok, false);
  assert.equal(saved['moli-document'], previous);
  failures.set = false;
  assert.equal(store.saveDocument(document({ markdown: '# 新稿' })).ok, true);
  assert.equal(store.readDocument().document.markdown, '# 新稿');
});

test('malformed current data is preserved before a replacement can be saved', () => {
  const { store, saved } = fixture({ 'moli-document': '{broken' });
  assert.match(store.readDocument().issue, /异常/);
  assert.equal(saved['moli-document'], '{broken');
  assert.equal(store.saveDocument(document()).ok, true);
  assert.equal(saved['moli-document-recovery'], '{broken');
  assert.equal(store.readDocument().document.markdown, '# 本文');
});

test('failure to preserve malformed current data prevents destructive replacement', () => {
  const { store, saved, failures } = fixture({ 'moli-document': '{broken' });
  failures.key = 'moli-document-recovery';
  assert.equal(store.saveDocument(document()).ok, false);
  assert.equal(saved['moli-document'], '{broken');
  assert.equal(saved['moli-document-recovery'], undefined);
});

test('a semantic restoration failure can preserve a structurally valid original', () => {
  const raw = JSON.stringify(document({ mode: 'repost', importedHtml: '<svg>unsupported</svg>' }));
  const { store, saved } = fixture({ 'moli-document': raw });
  assert.equal(store.saveDocument(document(), { preserveCurrent: true }).ok, true);
  assert.equal(saved['moli-document-recovery'], raw);
});

test('unknown future document versions are preserved rather than partially interpreted', () => {
  const raw = JSON.stringify({ version: 2, mode: 'write', markdown: '# future' });
  const { store, saved } = fixture({ 'moli-document': raw });
  assert.match(store.readDocument().issue, /异常/);
  store.saveDocument(document());
  assert.equal(saved['moli-document-recovery'], raw);
});

test('legacy drafts with missing optional fields and duplicate ids remain recoverable', () => {
  const { store } = fixture({ 'moli-drafts': JSON.stringify([
    { id: 1, markdown: '# 第一篇' }, { id: 1, markdown: '# 第二篇', author: 12, theme: 'invalid' }
  ]) });
  const { drafts, issue } = store.readDrafts();
  assert.equal(drafts.length, 2); assert.equal(issue, '');
  assert.notEqual(drafts[0].id, drafts[1].id);
  assert.equal(drafts[1].document.markdown, '# 第二篇');
  assert.equal(drafts[1].document.theme, 'clear');
});

test('malformed or non-array draft data is copied exactly before saving a new snapshot', () => {
  for (const raw of ['{broken', 'null', '{}']) {
    const { store, saved } = fixture({ 'moli-drafts': raw });
    assert.equal(store.readDrafts().drafts.length, 0);
    assert.equal(saved['moli-drafts'], raw);
    assert.equal(store.saveDraft(document(), '新稿').ok, true);
    assert.equal(saved['moli-drafts-recovery'], raw);
    assert.equal(store.readDrafts().drafts[0].document.markdown, '# 本文');
  }
});

test('partially damaged draft arrays preserve valid articles and the complete raw original', () => {
  const raw = JSON.stringify([null, { id: 1, markdown: '# 保留旧稿' }]);
  const { store, saved } = fixture({ 'moli-drafts': raw });
  assert.match(store.readDrafts().issue, /部分/);
  assert.equal(store.saveDraft(document(), '新稿').ok, true);
  assert.equal(saved['moli-drafts-recovery'], raw);
  assert.deepEqual(store.readDrafts().drafts.map(item => item.document.markdown), ['# 本文', '# 保留旧稿']);
});

test('an existing different recovery copy is never overwritten', () => {
  const { store, saved } = fixture({ 'moli-drafts': '{new damage', 'moli-drafts-recovery': '{old damage' });
  const result = store.saveDraft(document(), '新稿');
  assert.equal(result.ok, false); assert.match(result.error, /未覆盖原数据/);
  assert.equal(saved['moli-drafts'], '{new damage');
  assert.equal(saved['moli-drafts-recovery'], '{old damage');
});

test('failed snapshot writes keep the existing list and never claim success', () => {
  const raw = JSON.stringify([{ id: 1, markdown: '# 已存草稿' }]);
  const { store, saved, failures } = fixture({ 'moli-drafts': raw }); failures.key = 'moli-drafts';
  assert.equal(store.saveDraft(document(), '新稿').ok, false);
  assert.equal(saved['moli-drafts'], raw);
});

test('repost snapshots retain the displayed article rather than the hidden Markdown', () => {
  const { store } = fixture();
  const desired = document({ mode: 'repost', markdown: '# 隐藏旧稿', importedHtml: '<p>当前转载正文</p>', importedMeta: { title: '转载标题' }, insertContent: '编者按' });
  store.saveDraft(desired, '转载标题');
  assert.deepEqual(store.readDrafts().drafts[0].document, desired);
});

test('snapshot history remains bounded at twenty independent records', () => {
  const { store } = fixture();
  for (let index = 0; index < 25; index += 1) store.saveDraft(document({ markdown: `# ${index}` }), String(index));
  const { drafts } = store.readDrafts();
  assert.equal(drafts.length, 20);
  assert.equal(new Set(drafts.map(item => item.id)).size, 20);
  assert.equal(drafts[0].title, '24'); assert.equal(drafts[19].title, '5');
});

test('backup export includes raw damaged values and excludes unrelated storage', () => {
  const { store } = fixture({ 'moli-current': '', 'moli-drafts': '{broken', 'moli-drafts-recovery': '{original', unrelated: 'private-other-app' });
  const result = store.exportData();
  assert.equal(result.ok, true);
  assert.equal(result.data.values['moli-drafts'], '{broken');
  assert.equal(result.data.values['moli-current'], '');
  assert.equal(result.data.values['moli-drafts-recovery'], '{original');
  assert.equal(result.data.values.unrelated, undefined);
});
