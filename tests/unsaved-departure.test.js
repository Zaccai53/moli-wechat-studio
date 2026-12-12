const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Store = require('../public/local-store.js');
const { localIdb } = require('./helpers/local-idb.cjs');
const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const lifecycle = source.slice(source.indexOf('let departureGuardActive = false;'), source.indexOf('function applyDocument('));
const loadSaved = source.slice(source.indexOf('async function loadSavedDocument()'), source.indexOf('async function resolveSaveConflict('));
const gate = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };
const until = async predicate => { for (let n = 0; n < 100; n++) { if (predicate()) return; await new Promise(resolve => setImmediate(resolve)); } throw Error('Gate not entered'); };

function fixture() {
  const base = Store.normalizeDocument({ version: 1, mode: 'write', markdown: '# 已保存', author: '作者', digest: '摘要' });
  const claim = { version: 1, revision: 'existing-publish-claim', phase: 'unknown', title: '旧提交' };
  const idb = localIdb({ document: { revision: 'base-r', raw: JSON.stringify(base) }, 'document-meta': { version: 1, everSaved: true }, 'wechat-draft-state': claim });
  const store = Store.createShared(() => ({ getItem: () => null }), {}, { indexedDB: idb.indexedDB });
  const listeners = new Set(), calls = [], timers = [], nodes = new Map();
  const node = selector => { if (!nodes.has(selector)) nodes.set(selector, { textContent: '', hidden: false, classList: { toggle() {} } }); return nodes.get(selector); };
  const counts = { mode: 0, theme: 0, rhythm: 0, fontSize: 0, contentWidth: 0 };
  const context = vm.createContext({
    editorReady: true, saveInFlight: null, saveConflict: null, state: { ...base, saveTimer: null }, baseDocument: base,
    baseRevision: 'base-r', editCounts: counts, acknowledgedEdits: { ...counts }, contentRevision: 0,
    preserveCurrentOnSave: false, replaceCurrentAll: false, lastSaveError: '', MoliLocalStore: Store, localStore: store,
    window: { addEventListener(type, fn) { assert.equal(type, 'beforeunload'); listeners.add(fn); calls.push('add'); }, removeEventListener(type, fn) { assert.equal(type, 'beforeunload'); listeners.delete(fn); calls.push('remove'); } },
    getTitleFromMarkdown: value => value.split('\n')[0], $: node, documentSnapshot: () => ({ ...context.state }),
    changedEditGroups: (since = context.acknowledgedEdits) => Object.keys(counts).filter(key => counts[key] !== since[key]),
    setTimeout(fn, ms) { assert.equal(ms, 450); const timer = { fn, active: true }; timers.push(timer); return timer; },
    clearTimeout(timer) { if (timer) timer.active = false; }, toast() {}, articleTitle: { textContent: '本页标题' },
    applyDocument(document) { Object.assign(context.state, document); },
  });
  vm.runInContext(lifecycle + loadSaved, context);
  return {
    ...idb, store, context, base, listeners, calls, timers,
    edit(changes, groups = ['mode']) { Object.assign(context.state, changes); context.markSaving(groups); },
    fire() { const event = { prevented: false, returnValue: '', preventDefault() { this.prevented = true; } }; for (const listener of listeners) listener(event); return event; },
    assertClaim() { assert.deepEqual(idb.values['wechat-draft-state'], claim); },
    async flush() { const timer = timers.filter(timer => timer.active).at(-1); assert(timer); timer.active = false; return timer.fn(); },
  };
}

test('clean initialization and a stale timer do not install a departure listener', () => {
  const x = fixture(); x.context.state.saveTimer = { active: false }; x.context.updateDepartureGuard();
  assert.equal(x.listeners.size, 0); assert.equal(x.fire().prevented, false); x.assertClaim();
});

test('startup stays unguarded until the editor is ready, then detects a protected recovery difference', () => {
  const x = fixture(); x.context.editorReady = false; x.edit({ markdown: '# 恢复显示稿' });
  assert.equal(x.listeners.size, 0); x.context.editorReady = true; x.context.updateDepartureGuard();
  assert.equal(x.fire().prevented, true); x.assertClaim();
});

for (const [name, changes, group] of [
  ['source', { markdown: '# 新稿 🧭' }, 'mode'], ['author', { author: '新作者' }, 'mode'],
  ['digest', { digest: '新摘要' }, 'mode'], ['note', { insertContent: '新荐语' }, 'mode'],
  ['position', { position: 'bottom' }, 'mode'], ['mode', { mode: 'repost' }, 'mode'],
  ['theme', { theme: 'zen' }, 'theme'], ['rhythm', { rhythm: 'airy' }, 'rhythm'],
  ['font size', { fontSize: 18 }, 'fontSize'], ['content width', { contentWidth: 88 }, 'contentWidth'],
]) test(`${name} remains guarded during debounce and becomes clean only after committed acknowledgement`, async () => {
  const x = fixture(); x.edit(changes, [group]); assert.equal(x.fire().prevented, true); assert.equal(x.fire().returnValue, true);
  assert.equal(JSON.parse(x.values.document.raw).markdown, x.base.markdown);
  assert.equal((await x.flush()).ok, true); assert.equal(x.listeners.size, 0); assert.equal(x.fire().prevented, false);
  assert.equal(x.context.hasUnsavedChanges(), false); assert.deepEqual(JSON.parse(x.values.document.raw), Store.normalizeDocument({ ...x.base, ...changes })); assert.deepEqual(x.calls, ['add', 'remove']); x.assertClaim();
});

test('repeated edits install a single listener and editing back to the base still awaits acknowledgement', async () => {
  const x = fixture(); x.edit({ markdown: '# 临时' }); x.edit({ markdown: x.base.markdown });
  assert.deepEqual(x.calls, ['add']); assert.equal(x.fire().prevented, true); await x.flush();
  assert.deepEqual(x.calls, ['add', 'remove']); x.assertClaim();
});

test('an active write is guarded even when the visible document has returned to the last saved content', async () => {
  const x = fixture(), g = gate(); const original = x.store.saveDocument; let entered = false;
  x.store.saveDocument = async (...args) => { entered = true; await g.promise; return original(...args); };
  x.edit({ markdown: '# 正在写入' }); const saving = x.context.persistCurrent(); await until(() => entered);
  x.edit({ markdown: x.base.markdown }); assert.equal(x.fire().prevented, true); g.release(); await saving;
  assert.equal(JSON.parse(x.values.document.raw).markdown, '# 正在写入'); assert.equal(x.context.state.markdown, x.base.markdown);
  assert.equal(x.fire().prevented, true); await x.flush(); assert.equal(x.listeners.size, 0);
  assert.equal(JSON.parse(x.values.document.raw).markdown, x.base.markdown); x.assertClaim();
});

test('new input during a write stays guarded through the first acknowledgement and a second commit', async () => {
  const x = fixture(), g = gate(); const original = x.store.saveDocument; let entered = false;
  x.store.saveDocument = async (...args) => { entered = true; await g.promise; return original(...args); };
  x.edit({ markdown: '# 第一版' }); const saving = x.context.persistCurrent(); await until(() => entered);
  x.edit({ markdown: '# 最后输入 𠮷' }); g.release(); await saving;
  assert.equal(x.fire().prevented, true); assert.equal(x.context.state.markdown, '# 最后输入 𠮷');
  assert.equal(JSON.parse(x.values.document.raw).markdown, '# 第一版'); await x.flush();
  assert.equal(x.listeners.size, 0); assert.equal(JSON.parse(x.values.document.raw).markdown, '# 最后输入 𠮷'); x.assertClaim();
});

for (const failure of ['failPutKey', 'failCommit']) test(`a ${failure} storage failure retains the guard and an explicit retry can clear it`, async () => {
  const x = fixture(); x.controls[failure] = failure === 'failPutKey' ? 'document' : true;
  x.edit({ markdown: '# 写入失败仍保留' }); assert.equal((await x.flush()).ok, false);
  assert.equal(x.fire().prevented, true); assert.equal(JSON.parse(x.values.document.raw).markdown, x.base.markdown);
  x.controls[failure] = false; assert.equal((await x.context.persistCurrent()).ok, true);
  assert.equal(x.listeners.size, 0); assert.equal(JSON.parse(x.values.document.raw).markdown, '# 写入失败仍保留'); x.assertClaim();
});

test('a thrown storage operation does not remove the guard', async () => {
  const x = fixture(); x.store.saveDocument = async () => { throw Error('synthetic rejection'); };
  x.edit({ markdown: '# 异常稿' }); await assert.rejects(x.context.persistCurrent(), /synthetic rejection/);
  assert.equal(x.context.saveInFlight, null); assert.equal(x.fire().prevented, true); x.assertClaim();
});

test('a genuine cross-page body conflict remains guarded without overwriting the other document', async () => {
  const x = fixture(); x.edit({ markdown: '# 本页稿' });
  const remote = { ...x.base, markdown: '# 另一页稿' };
  const saved = await x.store.saveDocument(remote, { baseDocument: x.base, baseRevision: 'base-r', changedGroups: ['mode'] }); assert.equal(saved.ok, true);
  const result = await x.flush(); assert.equal(result.conflict, true); assert.equal(x.fire().prevented, true);
  assert.equal(JSON.parse(x.values.document.raw).markdown, remote.markdown); assert.equal(x.context.state.markdown, '# 本页稿'); x.assertClaim();
});

test('explicitly loading the saved document backs up the page then removes the conflict guard', async () => {
  const x = fixture(); x.edit({ markdown: '# 本页未保存稿' }); x.context.showSaveConflict({ found: true, document: x.base, error: '合成冲突' });
  await x.context.loadSavedDocument(); assert.equal(x.context.state.markdown, x.base.markdown);
  assert.equal(x.listeners.size, 0); assert.equal((await x.store.readDrafts()).drafts[0].document.markdown, '# 本页未保存稿'); x.assertClaim();
});

test('an uncounted page difference is guarded, while harmless saveTimer metadata is excluded', () => {
  const x = fixture(); x.context.state.author = '尚未确认的作者'; x.context.updateDepartureGuard(); assert.equal(x.fire().prevented, true);
  x.context.state.author = x.base.author; x.context.updateDepartureGuard(); assert.equal(x.listeners.size, 0);
  x.context.state.saveTimer = 123; x.context.updateDepartureGuard(); assert.equal(x.listeners.size, 0); x.assertClaim();
});
