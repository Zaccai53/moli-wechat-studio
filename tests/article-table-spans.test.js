const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseFragment } = require('parse5');
const root = process.env.MOLI_TABLE_ROOT || path.resolve(__dirname, '..');
const Html = require(path.join(root, 'extension/lib/article-html.js'));
const { extractWechatArticle } = require(path.join(root, 'server.js'));
const clean = html => Html.sanitizeContent(parseFragment(html));
const elements = (node, tag) => [
  ...(node.tagName === tag ? [node] : []),
  ...(node.childNodes || []).flatMap(child => elements(child, tag))
];
const attributes = node => Object.fromEntries(node.attrs.map(a => [a.name, a.value]));

for (const tag of ['td', 'th']) test(`${tag} can span the remaining rows in its row group`, () => {
  const html = `<table><tbody><tr><${tag} rowspan="0">合并</${tag}><td>第一行</td></tr><tr><td>第二行</td></tr></tbody></table>`;
  const cell = elements(parseFragment(clean(html)), tag)[0];
  assert.equal(attributes(cell).rowspan, '0');
});

for (const tag of ['col', 'colgroup']) test(`${tag} keeps the number of columns in its span`, () => {
  const columns = tag === 'col' ? '<colgroup><col span="2" style="width:80px"></colgroup>' : '<colgroup span="2" style="width:80px"></colgroup>';
  const result = clean(`<table>${columns}<tbody><tr><td>甲</td><td>乙</td><td>丙</td></tr></tbody></table>`);
  assert.equal(attributes(elements(parseFragment(result), tag)[0]).span, '2');
  assert.match(result, /width:80px/);
});

test('positive row and cell spans keep their existing bounds and serialization', () => {
  const html = '<table><tbody><tr><th colspan="3" rowspan="2">表头</th><td colspan="100" rowspan="100">内容</td></tr></tbody></table>';
  assert.equal(clean(html), html);
});

test('zero is special only for rowspan, and malformed or excessive spans stay rejected', () => {
  for (const invalid of ['-1', '1.5', '101', 'NaN', '2px', 'javascript:alert(1)']) {
    const tree = parseFragment(clean(`<table><colgroup span="${invalid}" onclick="alert(1)"><col span="${invalid}"></colgroup><tbody><tr><td rowspan="${invalid}" colspan="${invalid}" onmouseover="alert(1)">内容</td></tr></tbody></table>`));
    for (const tag of ['colgroup', 'col', 'td']) for (const node of elements(tree, tag)) assert.deepEqual(attributes(node), {});
  }
  const tree = parseFragment(clean('<table><colgroup span="0"><col span="0"></colgroup><tbody><tr><td colspan="0" rowspan="0">内容</td></tr></tbody></table>'));
  assert.deepEqual(attributes(elements(tree, 'td')[0]), { rowspan: '0' });
  assert.deepEqual(attributes(elements(tree, 'col')[0]), {});
  assert.deepEqual(attributes(elements(tree, 'colgroup')[0]), {});
});

test('span does not become an attribute on unrelated elements', () => {
  assert.equal(clean('<p span="2" rowspan="0" colspan="2">段落</p><span span="2">文字</span>'), '<p>段落</p><span>文字</span>');
});

test('server extraction and repeated cleaning retain table structure', () => {
  const html = '<table><colgroup><col span="2"></colgroup><tbody><tr><th rowspan="0">组</th><td>甲</td></tr><tr><td>乙</td></tr></tbody><tbody><tr><td>下一组</td><td>丙</td></tr></tbody></table>';
  const result = extractWechatArticle(`<div id="js_content">${html}</div>`, 'https://mp.weixin.qq.com/s/synthetic-table').content;
  assert.equal(result, html);
  assert.equal(clean(result), result);
});
