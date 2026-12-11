const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const api = require('../extension/model-api.js');

const article = { title: '合成标题', text: '共同设计和复盘帮助社区改善协作。' };
const config = overrides => api.validate({
  protocol: 'custom', endpoint: 'https://arbitrary.example/generate', model: 'user-selected-model', auth: 'none',
  template: '{"prompt":"{{prompt}}"}', responsePath: '/data/text', ...overrides,
});
const sent = input => JSON.parse(api.buildRequest(config(input), article).options.body);

test('a custom API receives explicitly required top-level JSON nulls', () => {
  const body = sent({ template: '{"prompt":"{{prompt}}","conversation":null,"context":null}' });
  assert.ok(Object.hasOwn(body, 'conversation'));
  assert.equal(body.conversation, null);
  assert.ok(Object.hasOwn(body, 'context'));
  assert.equal(body.context, null);
});

test('custom templates keep an explicit null distinct from an omitted field', () => {
  const explicit = sent({ template: '{"prompt":"{{prompt}}","previous":null}' });
  const omitted = sent({ template: '{"prompt":"{{prompt}}"}' });
  assert.notDeepEqual(explicit, omitted);
  assert.equal(Object.hasOwn(explicit, 'previous'), true);
  assert.equal(Object.hasOwn(omitted, 'previous'), false);
});

test('an extra null removes only its named field while another template null survives', () => {
  const body = sent({
    template: '{"prompt":"{{prompt}}","conversation":null,"deprecated":true,"limit":null}',
    extra: '{"deprecated":null,"limit":64}',
  });
  assert.equal(Object.hasOwn(body, 'deprecated'), false);
  assert.equal(Object.hasOwn(body, 'conversation'), true);
  assert.equal(body.conversation, null);
  assert.equal(body.limit, 64);
});

test('false, zero, empty strings and nested nulls retain their JSON types', () => {
  const body = sent({ template: '{"prompt":"{{article}}","enabled":false,"count":0,"prefix":"","items":[null,0,false],"options":{"seed":null}}' });
  assert.deepEqual(body, { prompt: article.text, enabled: false, count: 0, prefix: '', items: [null, 0, false], options: { seed: null } });
});

test('special own property names remain data without changing object prototypes', () => {
  const body = sent({
    template: '{"prompt":"{{article}}","__proto__":null,"constructor":null,"prototype":null}',
    extra: '{"__proto__":null}',
  });
  assert.equal(Object.hasOwn(body, '__proto__'), false);
  assert.equal(Object.hasOwn(body, 'constructor'), true);
  assert.equal(body.constructor, null);
  assert.equal(Object.hasOwn(body, 'prototype'), true);
  assert.equal(body.prototype, null);
  assert.equal(Object.getPrototypeOf(body), Object.prototype);
  assert.equal(Object.prototype.polluted, undefined);
});

test('standard protocols still remove incompatible defaults through extra nulls', () => {
  for (const [protocol, removed, retained] of [
    ['chat', 'max_tokens', 'messages'], ['responses', 'max_output_tokens', 'input'],
    ['messages', 'max_tokens', 'messages'], ['gemini', 'generationConfig', 'contents'],
  ]) {
    const body = sent({ protocol, extra: JSON.stringify({ [removed]: null, userFlag: false }) });
    assert.equal(Object.hasOwn(body, removed), false, protocol);
    assert.ok(Object.hasOwn(body, retained), protocol);
    assert.equal(body.userFlag, false, protocol);
  }
});

test('placeholder substitution and request construction do not mutate saved JSON', () => {
  const c = config({ template: '{"prompt":"{{prompt}}","options":{"seed":null},"model":"{{model}}"}', extra: '{"label":"{{title}}"}' });
  const original = JSON.stringify(c);
  const body = JSON.parse(api.buildRequest(c, { title: '带"引号"的标题', text: '原文\n下一行' }).options.body);
  assert.equal(body.model, 'user-selected-model');
  assert.equal(body.label, '带"引号"的标题');
  assert.equal(body.options.seed, null);
  assert.ok(body.prompt.includes('原文'));
  assert.equal(JSON.stringify(c), original);
});

test('a saved and reloaded custom connection sends required nulls over real HTTP', async t => {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push(body);
    const valid = Object.hasOwn(body, 'conversation') && body.conversation === null
      && !Object.hasOwn(body, 'deprecated') && body.prompt.includes(article.text);
    res.writeHead(valid ? 200 : 400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(valid ? { data: { text: '合成荐语：从协作实践中理解共同设计与复盘。' } } : { error: 'required null omitted' }));
  });
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let saved = null;
  const vault = {
    async get() { return saved && structuredClone(saved); },
    async set(value) { saved = structuredClone(value); },
    async clear() { saved = null; },
  };
  const create = () => api.createService({ vault, fetch, hasPermission: async () => true });
  const service = create();
  await service.save(config({
    endpoint: `http://127.0.0.1:${server.address().port}/generate`,
    template: '{"prompt":"{{prompt}}","conversation":null,"deprecated":true}',
    extra: '{"deprecated":null}',
  }), { expectedRevision: null });
  const reloaded = create();
  const connection = await reloaded.get();
  const result = await reloaded.generate(article, { expectedRevision: connection.revision });
  assert.equal(result.text, '合成荐语：从协作实践中理解共同设计与复盘。');
  assert.equal(requests.length, 1);
  assert.equal(JSON.parse(connection.template).conversation, null);
});
