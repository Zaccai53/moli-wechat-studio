'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { panel, deferred, flush } = require('./helpers/model-panel.cjs');
const success = { ok: true, text: '基于原文 A 生成的合成荐语', revision: 'synthetic-revision' };
const failed = { ok: false, error: '模型请求受限（HTTP 429）' };
const begun = async fixture => { while (!fixture.state.calls.length) await flush(); };
const decision = value => JSON.parse(JSON.stringify(value));

for (const field of ['title', 'text']) test(`native source: changed ${field} stops the waiting automatic action`, async () => {
  const gate = deferred(), f = panel({ generate: () => gate.promise });
  const pending = f.api.beforeRepostAction(); await begun(f);
  f.state.native[field] = '原文 B'; gate.resolve(success);
  assert.equal((await pending).proceed, false);
  assert.equal(f.node('#note').value, '当前保留的荐语');
  assert.equal(f.node('#noteCandidate').hidden, true);
  assert.match(f.node('#modelStatus').textContent, /原文.*改变/);
  assert.equal(f.state.calls.length, 1);
});

for (const response of [success, failed]) test(`native source: an unavailable verification blocks ${response.ok ? 'successful' : 'failed'} generation fallback`, async () => {
  const gate = deferred(), f = panel({ generate: () => gate.promise });
  const pending = f.api.beforeRepostAction(); await begun(f);
  f.state.nativeError = true; gate.resolve(response);
  assert.equal((await pending).proceed, false);
  assert.equal(f.node('#note').value, '当前保留的荐语');
  assert.match(f.node('#modelStatus').textContent, /无法确认.*原文/);
  assert.equal(f.state.calls.length, 1);
});

test('native source: provider failure cannot continue after the article changed', async () => {
  const gate = deferred(), f = panel({ generate: () => gate.promise });
  const pending = f.api.beforeRepostAction(); await begun(f);
  f.state.native.text = '原文 B'; gate.resolve(failed);
  assert.equal((await pending).proceed, false);
  assert.equal(f.node('#note').value, '当前保留的荐语');
});

test('native source: unchanged article keeps the existing provider-failure fallback', async () => {
  const f = panel({ generate: async () => failed });
  assert.deepEqual(decision(await f.api.beforeRepostAction()), { proceed: true, warning: true });
  assert.equal(f.node('#note').value, '当前保留的荐语');
  assert.match(f.node('#modelStatus').textContent, /429/);
  assert.equal(f.state.calls.length, 1);
});

test('native source: unchanged article receives generated text and continues once', async () => {
  const f = panel();
  assert.deepEqual(decision(await f.api.beforeRepostAction()), { proceed: true, warning: false });
  assert.equal(f.node('#note').value, '基于当前原文生成的荐语');
  assert.equal(f.state.calls.length, 1);
});

test('native source: manual generation discards a changed article without replacing input', async () => {
  const gate = deferred(), f = panel({ generate: () => gate.promise });
  const pending = f.api.generate(); await begun(f);
  f.state.native.text = '原文 B'; gate.resolve(success);
  assert.equal(await pending, false);
  assert.equal(f.node('#note').value, '当前保留的荐语');
  assert.match(f.node('#modelStatus').textContent, /原文.*改变/);
});

test('native source: initial missing article preserves the existing no-request action', async () => {
  const f = panel(); f.state.nativeError = true;
  assert.deepEqual(decision(await f.api.beforeRepostAction()), { proceed: true, warning: true });
  assert.equal(f.state.calls.length, 0);
});

test('native source: a subsequent user action can generate for the newly selected article', async () => {
  const gate = deferred(); let count = 0;
  const f = panel({ generate: () => ++count === 1 ? gate.promise : Promise.resolve(success) });
  const first = f.api.beforeRepostAction(); await begun(f);
  f.state.native.text = '原文 B'; gate.resolve(success);
  assert.equal((await first).proceed, false);
  assert.equal((await f.api.beforeRepostAction()).proceed, true);
  assert.equal(f.state.calls.length, 2);
  assert.equal(f.state.calls[1].article.text, '原文 B');
});

for (const reject of [false, true]) test(`native source: a late ${reject ? 'failed' : 'changed'} verification cannot cancel a new generation`, async () => {
  const verification = deferred(); let hold = true;
  const f = panel({ read: state => {
    if (state.reads === 2 && hold) { hold = false; return verification.promise; }
    return { ...state.native };
  } });
  const first = f.api.beforeRepostAction(); while (f.state.reads < 2) await flush();
  f.input('#modelArticle', '新粘贴的原文 B');
  const second = f.api.generate();
  if (reject) verification.reject(Error('Owned obsolete source error'));
  else verification.resolve({ title: '另一篇', text: '另一篇正文' });
  assert.equal(await second, true);
  assert.equal((await first).proceed, false);
  assert.equal(f.node('#note').value, '基于当前原文生成的荐语');
  assert.match(f.node('#modelStatus').textContent, /荐语已填入/);
});

test('native source: pasted text does not require a selected native article', async () => {
  const f = panel(); f.state.nativeError = true; f.input('#modelArticle', '粘贴原文');
  assert.deepEqual(decision(await f.api.beforeRepostAction()), { proceed: true, warning: false });
  assert.equal(f.state.reads, 0);
});

test('native source: public-URL provider failure retains the existing fallback', async () => {
  const f = panel({ generate: async () => failed }); f.input('#repostUrl', 'https://mp.weixin.qq.com/s/synthetic');
  assert.deepEqual(decision(await f.api.beforeRepostAction()), { proceed: true, warning: true });
  assert.equal(f.state.reads, 0); assert.equal(f.state.calls.length, 1);
});

test('native source: connection change still blocks the action without another source read', async () => {
  const f = panel({ generate: async () => ({ ok: false, error: '模型连接已改变', errorCode: 'connection_changed' }) });
  assert.equal((await f.api.beforeRepostAction()).proceed, false);
  assert.equal(f.state.reads, 1); assert.equal(f.state.calls.length, 1);
});

test('native source: manual input during an unchanged request remains an optional candidate', async () => {
  const gate = deferred(), f = panel({ generate: () => gate.promise });
  const pending = f.api.generate(); await begun(f);
  f.input('#note', '我继续输入的荐语'); gate.resolve(success);
  assert.equal(await pending, false); assert.equal(f.node('#note').value, '我继续输入的荐语');
  assert.equal(f.node('#noteCandidate').hidden, false);
});
