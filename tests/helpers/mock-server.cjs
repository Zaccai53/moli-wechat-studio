const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

// Load the actual server with a synthetic environment and a fake upstream.
// No real environment credentials or external HTTP requests are used.
function mockServer({ host = '127.0.0.1', onUpstream = () => {}, respond = () => undefined, source } = {}) {
  const filename = path.resolve(__dirname, '../../server.js');
  const localRequire = createRequire(filename);
  const calls = [];
  const context = {
    require: localRequire, module: { exports: {} }, __filename: filename, __dirname: path.dirname(filename),
    process: { env: { HOST: host, PORT: '0', WECHAT_APP_ID: 'synthetic-app', WECHAT_APP_SECRET: 'synthetic-secret' } },
    console: { log() {}, error() {} }, URL, Buffer, TextDecoder, AbortController, setTimeout, clearTimeout,
    async fetch(input, options = {}) {
      const url = new URL(String(input));
      calls.push({ path: url.pathname, method: options.method || 'GET' });
      onUpstream(calls);
      const custom = await respond(url, options, calls);
      if (custom !== undefined) return custom;
      if (url.hostname === 'api.weixin.qq.com') {
        const result = url.pathname.endsWith('/token')
          ? { access_token: 'synthetic-token', expires_in: 7200 }
          : url.pathname.endsWith('/draft/add') ? { media_id: 'synthetic-draft' } : { publish_id: 'synthetic-publish' };
        return { ok: true, status: 200, async json() { return result; }, async arrayBuffer() { return Buffer.from(JSON.stringify(result)); } };
      }
      if (url.hostname === 'mp.weixin.qq.com') {
        return { ok: true, status: 200, url: url.href, body: new Response('<div id="js_content">合成文章</div>').body, async text() { return '<div id="js_content">合成文章</div>'; }, async arrayBuffer() { return Buffer.from('<div id="js_content">合成文章</div>'); } };
      }
      throw new Error('Unexpected upstream URL in synthetic test');
    },
  };
  vm.runInNewContext(source === undefined ? fs.readFileSync(filename, 'utf8') : source, context, { filename });
  return { ...context.module.exports, calls };
}

module.exports = { mockServer };
