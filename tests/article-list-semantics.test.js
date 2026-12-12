const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFragment } = require('parse5');
const Html = require('../extension/lib/article-html.js');
const { extractWechatArticle } = require('../server.js');
const clean = html => Html.sanitizeContent(parseFragment(html), { baseUrl: 'https://mp.weixin.qq.com/s/synthetic' });
const elements = (node, tag) => [
  ...(node.tagName === tag ? [node] : []),
  ...(node.childNodes || []).flatMap(child => elements(child, tag))
];
const attrs = node => Object.fromEntries(node.attrs.map(a => [a.name, a.value]));

for (const type of ['a', 'A', 'i', 'I']) test(`ordered list retains ${type} numbering`, () => {
  const list = elements(parseFragment(clean(`<ol type="${type}" start="3"><li>第三项</li></ol>`)), 'ol')[0];
  assert.equal(attrs(list).type, type); assert.equal(attrs(list).start, '3');
});

for (const reversed of ['reversed', 'reversed=""', 'reversed="false"']) test(`HTML boolean ${reversed} retains descending numbering`, () => {
  const list = elements(parseFragment(clean(`<ol ${reversed}><li>先</li><li>后</li></ol>`)), 'ol')[0];
  assert.equal(attrs(list).reversed, '');
});

for (const [input, expected] of [['-2', '-2'], ['0', '0'], ['0007', '7']]) test(`list item value ${input} retains its ordinal`, () => {
  const items = elements(parseFragment(clean(`<ol start="3"><li>前</li><li value="${input}">编号</li><li>接续</li></ol>`)), 'li');
  assert.equal(attrs(items[1]).value, expected); assert.equal(attrs(items[0]).value, undefined);
});

test('nested lists retain independent ordered semantics without adding them to other elements', () => {
  const result = clean('<ol type="A" reversed start="8"><li value="7">外层<ol type="i" start="2"><li value="4">内层</li></ol></li></ol><p type="I" value="7" reversed>段落</p>');
  const tree = parseFragment(result), lists = elements(tree, 'ol'), items = elements(tree, 'li');
  assert.deepEqual(attrs(lists[0]), { start: '8', type: 'A', reversed: '' });
  assert.deepEqual(attrs(lists[1]), { start: '2', type: 'i' });
  assert.equal(attrs(items[0]).value, '7'); assert.equal(attrs(items[1]).value, '4');
  assert.deepEqual(attrs(elements(tree, 'p')[0]), {});
});

test('unrecognized types and invalid or oversized item values are dropped with unsafe attributes', () => {
  for (const invalid of ['1.5', '10001', '-10001', 'NaN', '2px', 'javascript:alert(1)']) {
    const tree = parseFragment(clean(`<ol type="circle" onclick="alert(1)"><li value="${invalid}" onmouseover="alert(1)">内容</li></ol>`));
    assert.deepEqual(attrs(elements(tree, 'ol')[0]), {});
    assert.deepEqual(attrs(elements(tree, 'li')[0]), {});
  }
});

test('server article extraction preserves the same list attributes as browser sanitization', () => {
  const html = '<ol type="I" reversed start="3"><li>首项</li><li value="7">跳号</li><li>接续</li></ol>';
  const content = extractWechatArticle(`<div id="js_content">${html}</div>`, 'https://mp.weixin.qq.com/s/synthetic').content;
  assert.equal(content, '<ol start="3" type="I" reversed=""><li>首项</li><li value="7">跳号</li><li>接续</li></ol>');
});

test('ordinary ordered and unordered lists keep their existing serialization', () => {
  const html = '<ol start="3"><li>第三项</li></ol><ul><li>项目</li></ul>';
  assert.equal(clean(html), html);
});

test('repeated sanitization does not change list attributes or inline style precedence', () => {
  const once = clean('<ol type="I" reversed start="3" style="list-style-type:lower-alpha"><li value="7">内容</li></ol>');
  assert.equal(clean(once), once);
  assert.match(once, /list-style-type:lower-alpha/);
});
