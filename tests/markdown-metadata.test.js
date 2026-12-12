const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../extension/content-script.js'), 'utf8');
const code = source.slice(source.indexOf('  async function applyMarkdown('), source.indexOf('  function getMeta('));
class Field extends EventTarget {
  constructor(value, editable = false) { super(); if (editable) this.innerHTML = value; else this.value = value; this.listeners = 0; }
  addEventListener(...args) { this.listeners++; super.addEventListener(...args); }
  removeEventListener(...args) { this.listeners--; super.removeEventListener(...args); }
  change(value, type = 'input') { if ('value' in this) this.value = value; else this.innerHTML = value; this.dispatchEvent(new Event(type)); }
}
function fixture({ empty = false, editable = false, titleReject = false, bodyMissing = false } = {}) {
  const fields = { title: new Field(empty ? '' : editable ? '<b>原标题</b>' : '原标题', editable), author: new Field('原作者'), digest: new Field('原摘要') };
  const originals = Object.values(fields), writes = [], body = {}, gate = {};
  let resume;
  const pending = new Promise(resolve => { resume = resolve; });
  const ctx = vm.createContext({
    MoliMarkdown: { render: () => '<p>新正文</p>', title: () => '新标题', truncateText: (s, n) => s.slice(0, n) },
    SELECTORS: { titleEditor: 'editable', hiddenTitle: 'title', author: 'author', digest: 'digest' }, editorWriteIntent: 1,
    findFirst: name => name === 'editable' ? editable ? fields.title : null : fields[name],
    findBodyEditor: () => bodyMissing ? null : body, plainTextFromHtml: html => html.replace(/<[^>]*>/g, ''),
    markdownCodeVerifier: () => () => true, imageWarnings: () => [], setTimeout, Date,
    async setTitle(value) { writes.push('title'); if (titleReject) throw Error('title rejected'); fields.title.change(editable ? '<span>' + value + '</span>' : value); },
    setNativeValue(node, value) { writes.push(node === fields.title ? 'restore-title' : node === fields.author ? 'author' : 'digest'); if (!node) return false; node.change(value); gate.restore?.(node); return true; },
    pasteIntoEditable(node, html) { writes.push('restore-title'); node.change(html); gate.restore?.(node); },
    async replaceEditableVerified(node, html, text, message, verify, current) { writes.push('body'); gate.entered = true; await pending; current(); if (gate.failure) throw Error('body rejected'); }
  });
  vm.runInContext(code, ctx);
  const run = payload => ctx.applyMarkdown({ markdown: '# 新标题\n\n新正文', author: '新作者', digest: '新摘要', ...payload });
  const released = () => assert(originals.every(f => f.listeners === 0), 'all listeners removed');
  return { fields, writes, gate, ctx, run, resume, released };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
for (const editable of [false, true]) for (const empty of [false, true]) test(`body rejection restores ${editable ? 'editable HTML' : 'hidden value'} ${empty ? 'empty' : 'original'} title once`, async () => {
  const x = fixture({ editable, empty }); const original = editable ? x.fields.title.innerHTML : x.fields.title.value;
  x.gate.failure = true; const p = x.run(); await tick(); x.resume(); await assert.rejects(p, /body rejected/);
  assert.equal(editable ? x.fields.title.innerHTML : x.fields.title.value, original); assert.equal(x.fields.author.value, '原作者'); assert.equal(x.fields.digest.value, '原摘要');
  assert.deepEqual(x.writes, ['title', 'body', 'restore-title']); x.released();
});
test('title rejection keeps body and author/digest untouched', async () => { const x = fixture({ titleReject: true }); await assert.rejects(x.run(), /title rejected/); assert.deepEqual(x.writes, ['title']); x.released(); });
test('missing body changes no metadata', async () => { const x = fixture({ bodyMissing: true }); await assert.rejects(x.run(), /未找到公众号正文/); assert.deepEqual(x.writes, []); x.released(); });
for (const type of ['input', 'change']) test(`new title ${type} during body failure is retained even after reverting to written value`, async () => {
  const x = fixture(); x.gate.failure = true; const p = x.run(); await tick(); x.fields.title.change('用户标题', type); x.fields.title.change('新标题', type); x.resume(); await assert.rejects(p, /标题已有新变化/); assert.equal(x.fields.title.value, '新标题'); assert(!x.writes.includes('restore-title')); x.released();
});
test('title changed without input during body failure is not overwritten', async () => { const x = fixture(); x.gate.failure = true; const p = x.run(); await tick(); x.fields.title.value = '程序新标题'; x.resume(); await assert.rejects(p, /标题已有新变化/); assert.equal(x.fields.title.value, '程序新标题'); x.released(); });
test('replaced title node is never restored', async () => { const x = fixture(); x.gate.failure = true; const p = x.run(); await tick(); x.fields.title = new Field('新标题'); x.resume(); await assert.rejects(p, /标题已有新变化/); assert(!x.writes.includes('restore-title')); x.released(); });
test('new write intent cancels old result and never restores its title or writes remaining metadata', async () => { const x = fixture(); const p = x.run(); await tick(); x.ctx.editorWriteIntent++; x.resume(); await assert.rejects(p, /标题已有新变化/); assert.deepEqual(x.writes, ['title', 'body']); x.released(); });
for (const editable of [false, true]) test(`restoration failure ${editable ? 'editable' : 'hidden'} attempts once then preserves user input during verification`, async () => {
  const x = fixture({ editable }); x.gate.failure = true; x.gate.restore = node => { node.change('恢复被拒'); setTimeout(() => node.change('恢复等待中的用户标题'), 10); };
  const p = x.run(); await tick(); x.resume(); await assert.rejects(p, /原标题恢复未能确认/); assert.equal(editable ? x.fields.title.innerHTML : x.fields.title.value, '恢复等待中的用户标题'); assert.equal(x.writes.filter(s => s === 'restore-title').length, 1); x.released();
});
test('synchronous restore failure is explicit and removes listeners', async () => { const x = fixture(); x.gate.failure = true; x.gate.restore = () => { throw Error('blocked restore'); }; const p = x.run(); await tick(); x.resume(); await assert.rejects(p, /原标题恢复未能确认/); assert.equal(x.writes.filter(s => s === 'restore-title').length, 1); x.released(); });
test('success applies remaining metadata only after body confirmation', async () => { const x = fixture(); const p = x.run(); await tick(); assert.equal(x.fields.author.value, '原作者'); assert.equal(x.fields.digest.value, '原摘要'); x.resume(); const r = await p; assert.deepEqual(x.writes, ['title', 'body', 'author', 'digest']); assert.equal(r.warnings.length, 0); x.released(); });
for (const name of ['author', 'digest']) for (const kind of ['input reverted', 'value only', 'replacement']) test(`success keeps newer ${name}: ${kind}`, async () => {
  const x = fixture(); const p = x.run(); await tick(); const old = x.fields[name].value;
  if (kind === 'input reverted') { x.fields[name].change('用户新值'); x.fields[name].change(old); }
  else if (kind === 'value only') x.fields[name].value = '用户新值';
  else x.fields[name] = new Field(old);
  x.resume(); const r = await p; assert(!x.writes.includes(name)); assert.equal(r.warnings.length, 1); assert.equal(x.fields[name].value, kind === 'value only' ? '用户新值' : old); x.released();
});
test('empty optional metadata keeps existing fields on success', async () => { const x = fixture(); const p = x.run({author:'',digest:''}); await tick(); x.resume(); await p; assert.equal(x.fields.author.value, '原作者'); assert.equal(x.fields.digest.value, '原摘要'); x.released(); });
