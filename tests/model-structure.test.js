const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const api = require('../extension/model-api.js');

const article = { title: '合成原文', text: '共同设计和复盘改善协作。' };
function message(protocol, content) {
  if (protocol === 'chat') return { choices: [{ finish_reason: 'stop', message: { content } }] };
  if (protocol === 'responses') return { status: 'completed', output: [{ type: 'message', status: 'completed', content }] };
  if (protocol === 'messages') return { stop_reason: 'end_turn', content };
  return { candidates: [{ finishReason: 'STOP', content: { parts: content } }] };
}
function selected(protocol, value) {
  const type = protocol === 'responses' ? 'output_text' : 'text';
  const data = message(protocol, protocol === 'gemini' ? [{ text: value }, { text: '有效尾部' }] : [{ type, text: value }, { type, text: '有效尾部' }]);
  if (protocol === 'responses') data.output_text = '不能掩盖异常片段的聚合值';
  return data;
}
function service(protocol, data, overrides = {}) {
  const stored = { ...api.validate({ protocol, endpoint: 'http://127.0.0.1:61970/v1', model: 'arbitrary-user-model', auth: 'none', template: '{"prompt":"{{prompt}}"}', responsePath: '/data/text', ...overrides.config }), revision: 'fixture-revision' };
  let requests = 0;
  const instance = api.createService({ vault: { get: async () => structuredClone(stored) }, hasPermission: async () => true,
    fetch: async (...args) => { requests++; return overrides.fetch ? overrides.fetch(...args) : new Response(JSON.stringify(data)); } });
  return { generate: () => instance.generate(article, { expectedRevision: stored.revision }), requests: () => requests };
}
async function malformed(protocol, data) {
  const s = service(protocol, data);
  await assert.rejects(s.generate(), error => /响应结构|文本类型/.test(api.errorMessage(error)) && !api.errorMessage(error).includes('无法连接'));
  assert.equal(s.requests(), 1);
}

for (const protocol of ['chat', 'responses', 'messages', 'gemini']) {
  for (const [name, value] of [['object', { value: '不可强制转为文字' }], ['number', 42], ['null', null]]) {
    test(`${protocol}: a selected ${name} text value cannot be coerced or silently omitted`, () => malformed(protocol, selected(protocol, value)));
  }
}
test('chat: selected false cannot become literal recommendation text', () => malformed('chat', selected('chat', false)));
test('messages: a selected array cannot become joined recommendation text', () => malformed('messages', selected('messages', ['wrong'])));
test('responses: a text block missing its text cannot be hidden by a fallback', () => {
  const data = message('responses', [{ type: 'output_text' }, { type: 'output_text', text: '有效尾部' }]); data.output_text = '聚合备用文字';
  return malformed('responses', data);
});

for (const [name, protocol, data] of [
  ['non-object root', 'chat', null],
  ['non-array choices', 'chat', { choices: { 0: { message: { content: '合成荐语' } } } }],
  ['null content block', 'chat', message('chat', [null, { type: 'text', text: '有效尾部' }])],
  ['non-object message', 'chat', { choices: [{ message: 'wrong' }] }],
  ['non-array output', 'responses', { status: 'completed', output: {} }],
  ['non-array message content', 'responses', message('responses', { type: 'output_text', text: '合成荐语' })],
  ['non-array content', 'messages', message('messages', 'wrong')],
  ['null content block', 'messages', message('messages', [null, { type: 'text', text: '有效尾部' }])],
  ['non-array candidates', 'gemini', { candidates: { 0: { content: { parts: [{ text: '合成荐语' }] } } } }],
  ['non-array parts', 'gemini', message('gemini', { text: '合成荐语' })],
  ['non-object content', 'gemini', { candidates: [{ finishReason: 'STOP', content: 'wrong' }] }],
]) test(`${protocol}: ${name} reports a response format problem`, () => malformed(protocol, data));

test('chat retains its ordinary string response', async () => {
  for (const text of ['普通合成荐语', '原文标记：[object Object]、42、false']) {
    assert.equal((await service('chat', message('chat', text)).generate()).text, text);
  }
});
test('chat retains empty text blocks and ignores unselected non-text metadata', async () => {
  const data = message('chat', [{ type: 'text', text: '' }, { type: 'image_url', image_url: { url: 'synthetic' }, text: { unused: true } }, { type: 'text', text: '合成荐语' }]);
  assert.equal((await service('chat', data).generate()).text, '合成荐语');
});
test('responses ignore reasoning and server tool metadata while retaining message text', async () => {
  const data = { status: 'completed', output_text: { unused: true }, output: [
    { type: 'reasoning', content: 'unselected metadata' }, { type: 'web_search_call', status: 'completed' },
    { type: 'message', content: [{ type: 'output_text', text: '第一段' }] }, { type: 'message', content: [{ type: 'output_text', text: '第二段' }] },
  ] };
  assert.equal((await service('responses', data).generate()).text, '第一段第二段');
});
test('responses retain the direct output_text convenience field with absent or null output', async () => {
  for (const output of [undefined, null]) assert.equal((await service('responses', { output, output_text: '直接合成荐语' }).generate()).text, '直接合成荐语');
});
test('responses retain a valid convenience fallback after explicitly empty text', async () => {
  const data = message('responses', [{ type: 'output_text', text: '' }]); data.output_text = '备用合成荐语';
  assert.equal((await service('responses', data).generate()).text, '备用合成荐语');
});
test('messages retain valid text and unselected thinking or server-tool blocks', async () => {
  const data = message('messages', [{ type: 'thinking', thinking: 'not displayed', text: 42 }, { type: 'server_tool_use', id: 'synthetic', name: 'web_search' }, { type: 'text', text: '合成荐语' }]);
  assert.equal((await service('messages', data).generate()).text, '合成荐语');
});
test('gemini retains final text while ignoring thoughts and other modalities', async () => {
  const data = message('gemini', [{ thought: true, text: { unused: true } }, { inlineData: { mimeType: 'synthetic' } }, { functionResponse: { name: 'synthetic' } }, { text: '合成荐语' }]);
  assert.equal((await service('gemini', data).generate()).text, '合成荐语');
});
test('custom JSON retains a root string and an array JSON Pointer', async () => {
  assert.equal((await service('custom', '直接合成荐语', { config: { responsePath: '' } }).generate()).text, '直接合成荐语');
  assert.equal((await service('custom', [{ text: '数组合成荐语' }], { config: { responsePath: '/0/text' } }).generate()).text, '数组合成荐语');
});
test('chat only validates its selected first choice', async () => {
  const data = message('chat', '首个合成荐语'); data.choices.push(null);
  assert.equal((await service('chat', data).generate()).text, '首个合成荐语');
});
test('gemini only validates its selected first candidate', async () => {
  const data = message('gemini', [{ text: '首个合成荐语' }]); data.candidates.push(42);
  assert.equal((await service('gemini', data).generate()).text, '首个合成荐语');
});
test('custom JSON keeps rejecting a non-string selected value without coercion', async () => {
  await assert.rejects(service('custom', { data: { text: { value: 'wrong' } } }).generate(), /没有荐语/);
});
test('a real HTTP object text field cannot become a successful generation', async t => {
  let requests = 0;
  const server = http.createServer(async (req, res) => {
    for await (const chunk of req) { /* Drain the synthetic request. */ }
    requests++; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(selected('chat', { value: 'wrong' })));
  });
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const s = service('chat', null, { fetch: async (_url, options) => fetch(`http://127.0.0.1:${server.address().port}/generate`, options) });
  await assert.rejects(s.generate(), /响应结构|文本类型/); assert.equal(requests, 1);
});
