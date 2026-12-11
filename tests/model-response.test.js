const test = require('node:test');
const assert = require('node:assert/strict');
const api = require(process.env.MOLI_MODEL_API || '../extension/model-api.js');
const cases = require('./model-response-cases.js');

for (const scenario of cases) test(scenario.name, async () => {
  const stored = { ...api.validate({
    protocol: scenario.protocol, endpoint: 'https://arbitrary-provider.example/v1',
    model: 'arbitrary-vendor:model', auth: 'bearer', apiKey: 'synthetic-secret',
    template: '{"prompt":"{{prompt}}"}', responsePath: '/text'
  }), revision: 'fixture-revision' };
  let calls = 0;
  const service = api.createService({
    vault: { get: async () => structuredClone(stored), set: async () => assert.fail('response must not change the connection') },
    hasPermission: async () => true,
    fetch: async (_url, request) => {
      calls++;
      assert.equal(request.headers.get('Authorization'), 'Bearer synthetic-secret');
      return new Response(JSON.stringify(scenario.data), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  const result = service.generate({ title: '合成原文', text: '用于验证响应完成状态的合成内容。' }, { expectedRevision: stored.revision });
  if (scenario.rejected) {
    await assert.rejects(result, error => {
      const message = api.errorMessage(error);
      assert.match(message, /截断|完整荐语|拒绝|未完成/);
      assert.ok(!message.includes('synthetic-sensitive-upstream-detail'));
      assert.ok(!message.includes('synthetic-secret'));
      return true;
    });
  } else assert.deepEqual(await result, { text: scenario.text, revision: stored.revision });
  assert.equal(calls, 1, 'there must be no automatic retry, continuation, or fallback');
});
