const test = require('node:test'), assert = require('node:assert/strict');
const { parseFragment, serialize } = require('parse5');
const Html = require('../extension/lib/article-html.js');
const text = html => Html.articleText(parseFragment(html));
for (const [name, html, expected] of [
  ['paragraph digits', '<p>报名人数1</p><p>2人候补</p>', '报名人数1\n2人候补'],
  ['inline adjacent digits', '<p>人数1<span>2</span>3人</p>', '人数123人'],
  ['inline emphasis and spaces', '保留 <strong>甲</strong> <em>乙</em>　尾', '保留 甲 乙　尾'],
  ['explicit line breaks', '<p>第一行<br>第二行<br><br>第四行</p>', '第一行\n第二行\n\n第四行'],
  ['list item boundaries', '<ul><li>09:00签到</li><li>10:00开始</li></ul>', '09:00签到\n10:00开始'],
  ['nested lists', '<ol><li>甲<ul><li>子项</li></ul>尾</li><li>乙</li></ol>', '甲\n子项\n尾\n乙'],
  ['heading and blocks', '<h2>报名</h2><section><div>人数</div><p>条件</p></section>', '报名\n人数\n条件'],
  ['definition terms', '<dl><dt>时间</dt><dd>周五</dd><dt>地点</dt><dd>鼓楼</dd></dl>', '时间\n周五\n地点\n鼓楼'],
  ['table cells and rows', '<table><tr><th>人数</th><th>时间</th></tr><tr><td>1</td><td>2点</td></tr></table>', '人数\t时间\n1\t2点'],
  ['empty table cells', '<table><tr><td>甲</td><td></td><td>丙</td></tr></table>', '甲\t\t丙'],
  ['table text inside cells', '<table><tr><td>A<strong>1</strong></td><td>B<br>2</td></tr></table>', 'A1\tB\n2'],
  ['original whitespace', '  甲\t<span> 乙 </span>\n尾  ', '  甲\t 乙 \n尾  '],
  ['preformatted whitespace', '<p>前</p><pre>  A\t1\n\n\nB  </pre><p>后</p>', '前\n  A\t1\n\n\nB  \n后'],
  ['raw PRE alone', '<pre>  A\n B  </pre>', '  A\n B  '],
  ['script style and inactive noscript exclusion', '<p>前<script>危险1</script><style>危险2</style><noscript>停用脚本替代内容</noscript>后</p>', '前后'],
  ['ordinary text mentions inactive tags', '<p>&lt;noscript&gt;是示例，不删普通文字</p>', '<noscript>是示例，不删普通文字'],
  ['no CSS visibility inference', '<p hidden>甲</p><span style="display:none">乙</span><p>丙</p>', '甲\n乙\n丙'],
  ['image metadata not fabricated', '<p>前<img src="https://unrequested.example/a" alt="图示">后</p>', '前后'],
  ['unicode and entities', '<p>𠮷😀&amp;A&nbsp;B</p><p>👨‍👩‍👧‍👦</p>', '𠮷😀&A B\n👨‍👩‍👧‍👦'],
  ['horizontal rule', '前<hr>后', '前\n后'],
  ['empty source', '', ''],
]) test(`model article text preserves ${name}`, () => assert.equal(text(html), expected));
test('model text does not mutate source DOM or existing sanitized HTML bytes', () => {
  const html = '<p style="color:#123456">前<br>后</p><table><tr><td>1</td><td>2</td></tr></table><script>排除</script><img src="https://unrequested.example/a">';
  const fragment = parseFragment(html), before = serialize(fragment), cleaned = Html.sanitizeContent(fragment);
  assert.match(Html.articleText(fragment), /1\t2/); assert.equal(serialize(fragment), before); assert.equal(Html.sanitizeContent(fragment), cleaned);
});
test('model text supports both browser-shaped and parse5 text nodes', () => {
  const tree = { childNodes: [{ tagName: 'P', childNodes: [{ nodeType: 3, nodeValue: '1' }] }, { tagName: 'P', childNodes: [{ nodeType: 3, nodeValue: '2' }] }] };
  assert.equal(Html.articleText(tree), '1\n2');
});
test('model text handles deep source nesting without recursive stack overflow', () => {
  let node = { nodeName: '#text', value: '原文' }; for (let index = 0; index < 15000; index++) node = { tagName: 'span', childNodes: [node] };
  assert.equal(Html.articleText({ childNodes: [node] }), '原文');
});
