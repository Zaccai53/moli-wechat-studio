const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchAllowedImport, extractWechatArticle } = require('../server.js');
const ARTICLE = 'https://mp.weixin.qq.com/s/encoding-fixture';
function response(bytes) {
  const result = new Response(bytes);
  Object.defineProperty(result, 'url', { value: ARTICLE });
  return result;
}
function upstream(t, bytes) {
  const previous = global.fetch;
  let signal;
  global.fetch = async (_url, options) => { signal = options.signal; return response(bytes); };
  t.after(() => { global.fetch = previous; });
  return () => signal;
}
for (const [name, bytes] of [
  ['lone continuation', [0x80]], ['truncated sequence', [0xe2, 0x82]],
  ['overlong sequence', [0xc0, 0xaf]], ['encoded surrogate', [0xed, 0xa0, 0x80]],
  ['outside Unicode', [0xf4, 0x90, 0x80, 0x80]],
]) {
  test(`rejects corrupt imported HTML: ${name}`, async t => {
    const signal = upstream(t, Buffer.concat([Buffer.from('<div id="js_content"><p>before '), Buffer.from(bytes), Buffer.from(' after</p></div>')]));
    await assert.rejects(fetchAllowedImport(ARTICLE), error => error.status === 502 && /编码无效/.test(error.message));
    assert.equal(signal().aborted, true);
  });
}
test('rejects corrupt metadata even when article body is valid', async t => {
  upstream(t, Buffer.concat([Buffer.from('<meta property="og:title" content="title '), Buffer.from([0xff]), Buffer.from('"><div id="js_content">valid</div>')]));
  await assert.rejects(fetchAllowedImport(ARTICLE), /编码无效/);
});
for (const [name, html] of [
  ['Unicode', '<meta property="og:title" content="标题😀"><div id="js_content"><p>中文𠮷&amp;保留</p></div>'],
  ['UTF-8 BOM', '\ufeff<div id="js_content"><p>BOM正文</p></div>'],
  ['literal replacement character', '<div id="js_content"><p>原文合法�字符</p></div>'],
]) {
  test(`preserves valid ${name}`, async t => {
    upstream(t, Buffer.from(html, 'utf8'));
    const result = await fetchAllowedImport(ARTICLE);
    const article = extractWechatArticle(result.html, result.finalUrl.href);
    assert.equal(result.html, html.replace(/^\ufeff/, ''));
    if (name === 'Unicode') { assert.equal(article.title, '标题😀'); assert.equal(article.content, '<p>中文𠮷&amp;保留</p>'); }
    else assert.match(article.content, name === 'UTF-8 BOM' ? /BOM正文/ : /原文合法�字符/);
  });
}
