const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFragment } = require('parse5');
const ArticleHtml = require('../extension/lib/article-html.js');
const { extractWechatArticle } = require('../server.js');

const sourceUrl = 'https://mp.weixin.qq.com/s/example';
const sanitize = html => ArticleHtml.sanitizeContent(parseFragment(html), { baseUrl: sourceUrl });
const find = (node, tag) => {
  if (node.tagName === tag) return node;
  for (const child of node.childNodes || []) {
    const result = find(child, tag);
    if (result) return result;
  }
  return null;
};

test('extracts the complete nested article without including the footer', () => {
  const result = extractWechatArticle('<div id="js_content"><div><p>第一段</p></div><p>第二段</p></div><p>页面页脚</p>', sourceUrl);
  assert.equal(result.content, '<div><p>第一段</p></div><p>第二段</p>');
});

test('reads metadata structurally and decodes numeric and named entities', () => {
  const result = extractWechatArticle('<meta content="A &quot;B&quot; &#x4e2d;" property="og:title">'
    + '<meta name="og:description" content="摘要 &amp; 内容"><a id="js_name">作者&#20057;</a>'
    + '<div id="js_content"><p>正文 &lt;保留&gt;</p></div>', sourceUrl);
  assert.equal(result.title, 'A "B" 中');
  assert.equal(result.author, '作者乙');
  assert.equal(result.digest, '摘要 & 内容');
  assert.equal(result.content, '<p>正文 &lt;保留&gt;</p>');
});

test('preserves article typography, tables and lazy image sources', () => {
  const result = sanitize('<section style="color:#345678;font-size:16px;padding:10px 20px">'
    + '<h2>小标题</h2><table><tr><td colspan="2">表格内容</td></tr></table>'
    + '<img data-src="https://mmbiz.qpic.cn/test?a=1&amp;b=2" width="640" alt="图示"></section>');
  const tree = parseFragment(result);
  assert.equal(find(tree, 'td').attrs.find(attribute => attribute.name === 'colspan').value, '2');
  assert.equal(find(tree, 'img').attrs.find(attribute => attribute.name === 'src').value, 'https://mmbiz.qpic.cn/test?a=1&b=2');
  assert.match(result, /color:#345678/);
  assert.match(result, /font-size:16px/);
  assert.match(result, /max-width:100%;height:auto/);
});

test('removes active elements and foreign namespaces with their contents', () => {
  const result = sanitize('<p>保留</p><script>alert(1)</script><iframe src="https://example.test"></iframe>'
    + '<embed src="https://example.test"><object data="https://example.test">对象</object>'
    + '<svg><a href="javascript:alert(1)">SVG 内容</a></svg><math><mi>数学组件</mi></math>'
    + '<form><input autofocus>表单内容</form><template><img src="https://example.test"></template><p>结尾</p>');
  assert.equal(result, '<p>保留</p><p>结尾</p>');
});

test('removes event handlers, page ids and editor attributes', () => {
  const result = sanitize('<p id="js_submit" class="native-button" contenteditable="true" onclick=alert(1)>正文</p>'
    + '<img src="https://mmbiz.qpic.cn/a" onerror=alert(1) srcset="https://example.test/a 2x">');
  const paragraph = find(parseFragment(result), 'p');
  assert.equal(paragraph.attrs.length, 0);
  assert(!/onerror|srcset/.test(result));
});

for (const url of ['javascript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,test', 'data:image/svg+xml,test', 'file:///etc/passwd', 'blob:https://example.test/test']) {
  test(`rejects an unsafe URL: ${url.replace(/\n/g, '\\n')}`, () => {
    const result = sanitize(`<a href="${url}">链接文字</a><img src="${url}" alt="替代文字">`);
    assert.equal(result, '<a>链接文字</a>替代文字');
  });
}

test('resolves relative links against the source URL and escapes attributes', () => {
  const result = sanitize('<a href="/s/next?a=1&amp;b=2">下一篇</a><img data-original="/image.png" alt="&quot;&gt;&lt;script&gt;">');
  const tree = parseFragment(result);
  assert.equal(find(tree, 'a').attrs.find(attribute => attribute.name === 'href').value, 'https://mp.weixin.qq.com/s/next?a=1&b=2');
  assert.equal(find(tree, 'img').attrs.find(attribute => attribute.name === 'alt').value, '"><script>');
  assert.equal(find(tree, 'script'), null);
});

test('keeps simple colors and spacing while removing overlays and resource CSS', () => {
  const result = sanitize('<p style="color:rgb(10, 20, 30);background:#fff;padding:12px;position:fixed;'
    + 'inset:0;z-index:999999;background-image:url(https://example.test/track);'
    + 'width:expression(alert(1));font-family:u\\72l(test);border-image:var(--image)">正文</p>');
  assert.match(result, /color:rgb\(10, 20, 30\)/);
  assert.match(result, /background-color:#fff/);
  assert.match(result, /padding:12px/);
  assert(!/position|inset|z-index|url|expression|border-image|font-family/.test(result));
});

test('repeated cleaning is stable for images, links and tables', () => {
  const once = sanitize('<table><tr><td><img src="https://mmbiz.qpic.cn/a" style="width:70%;height:300px"></td></tr></table>'
    + '<a href="https://example.test/?a=1&amp;b=2">链接</a>');
  assert.equal(sanitize(once), once);
});

test('unwraps harmless unknown containers without losing article text', () => {
  assert.equal(sanitize('<custom-box><p>正文<strong>重点</strong></p></custom-box>'), '<p>正文<strong>重点</strong></p>');
});

test('fails clearly instead of truncating an excessively deep document', () => {
  assert.throws(() => sanitize('<div>'.repeat(130) + '正文' + '</div>'.repeat(130)), /结构过于复杂/);
});

test('rejects pages without an article body', () => {
  assert.throws(() => extractWechatArticle('<p>需要验证</p>', sourceUrl), /未识别到公众号正文/);
});

test('rejects component-only imports before an editor can be replaced with empty content', () => {
  assert.throws(() => extractWechatArticle('<div id="js_content"><svg><text>组件</text></svg></div>', sourceUrl),
    error => error.status === 422 && /没有可导入的文字或图片/.test(error.message));
});

test('an image-only article remains importable', () => {
  const result = extractWechatArticle('<div id="js_content"><img data-src="https://mmbiz.qpic.cn/image"></div>', sourceUrl);
  assert.match(result.content, /<img src="https:\/\/mmbiz.qpic.cn\/image"/);
});

test('blank and zero-width paragraphs are not considered article content', () => {
  assert.throws(() => ArticleHtml.sanitizeContent(parseFragment('<p>&nbsp; \u200B</p>'), { requireContent: true }), /没有可导入/);
});
