const test = require('node:test'), assert = require('node:assert/strict');
const { parseFragment } = require('parse5');
const Html = require('../extension/lib/article-html.js');
const { extractWechatArticle } = require('../server.js');
const clean = html => Html.sanitizeContent(parseFragment(html), { baseUrl: 'https://mp.weixin.qq.com/s/synthetic', requireContent: true });
const source = '<p>报名信息</p><dl><dt>报名时间</dt><dd>12月20日前</dd><dt>活动地点</dt><dd>鼓楼校区</dd></dl><p>欢迎参加。</p>';
for (const [name, html] of [
  ['term-description relationships', source],
  ['multiple terms for a description', '<dl><dt>墨流</dt><dt>Moli</dt><dd>公众号排版工作台</dd></dl>'],
  ['multiple descriptions for a term', '<dl><dt>地点</dt><dd>鼓楼校区</dd><dd>仙林校区</dd></dl>'],
  ['div grouped definitions', '<dl><div><dt>日期</dt><dd>周六</dd></div><div><dt>地点</dt><dd>鼓楼</dd></div></dl>'],
  ['nested definitions', '<dl><dt>报名</dt><dd><p>信息如下</p><dl><dt>截止</dt><dd>周五</dd></dl></dd></dl>'],
  ['existing typography', '<dl style="padding:12px;color:#345678"><dt style="font-weight:700">重点</dt><dd style="margin-left:24px"><strong>保留</strong><em>释义</em></dd></dl>'],
  ['ordinary lists and tables', '<ul><li>项目</li></ul><ol start="3"><li>编号</li></ol><table><tbody><tr><td>内容</td></tr></tbody></table>'],
]) test(`definition sanitizer preserves ${name} and is stable`, () => { assert.equal(clean(html), html); assert.equal(clean(clean(html)), html); });
test('article extraction shares the exact definition structure and metadata', () => {
  const result = extractWechatArticle('<meta property="og:title" content="报名须知"><div id="js_content">' + source + '</div>', 'https://mp.weixin.qq.com/s/synthetic');
  assert.equal(result.title, '报名须知'); assert.equal(result.content, source);
});
test('omitted definition end tags are normalized by HTML parsing rather than flattened', () => {
  assert.equal(clean('<dl><dt>术语<dd>释义<dt>第二项<dd>第二释义</dl>'), '<dl><dt>术语</dt><dd>释义</dd><dt>第二项</dt><dd>第二释义</dd></dl>');
});
test('definition elements retain safe styles without acquiring active attributes or resource CSS', () => {
  assert.equal(clean('<dl id="js_submit" class="editor" onclick="bad()" style="position:fixed;padding:12px"><dt contenteditable="true" onmouseover="bad()">术语<script>bad()</script></dt><dd data-editor="1" style="background-image:url(https://unsafe.test);margin-left:24px"><a href="javascript:bad()">释义</a><iframe src="https://unsafe.test">隐藏</iframe></dd></dl>'), '<dl style="padding:12px"><dt>术语</dt><dd style="margin-left:24px"><a>释义</a></dd></dl>');
});
test('links and lazy images inside descriptions retain existing safe resolution', () => {
  assert.equal(clean('<dl><dt>地点</dt><dd><a href="/s/map">地图</a><img data-src="/image.png" alt="示意图"></dd></dl>'), '<dl><dt>地点</dt><dd><a href="https://mp.weixin.qq.com/s/map" target="_blank" rel="noopener noreferrer">地图</a><img src="https://mp.weixin.qq.com/image.png" alt="示意图" style="max-width:100%;height:auto"></dd></dl>');
});
test('empty or only active definitions do not pass the existing content requirement', () => {
  assert.throws(() => clean('<dl><dt></dt><dd><script>bad()</script></dd></dl>'), /没有可导入/);
});
