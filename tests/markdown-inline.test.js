const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseFragment } = require('parse5');
const root = process.env.MOLI_MARKDOWN_ROOT || path.resolve(__dirname, '..');
const extension = require(path.join(root, 'extension/lib/markdown.js'));
const publicSource = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const start = publicSource.indexOf('function escapeHtml('), end = publicSource.indexOf('function sanitizeImportedHtml(');
assert(start >= 0 && end > start);
const context = vm.createContext({ MoliInlineMarkdown: require('../extension/lib/inline-markdown.js') });
vm.runInContext(publicSource.slice(start, end) + '\nglobalThis.renderPublic = parseMarkdown;', context);
const text = node => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join('');
const all = (node, name) => [...(node.tagName === name ? [node] : []), ...(node.childNodes || []).flatMap(child => all(child, name))];
const attr = (node, name) => node?.attrs.find(item => item.name === name)?.value;
const codeText = node => all(node, 'code')[0];

const cases = [
  ['code keeps formatting, links and images literal', '`**not bold** [x](https://example.com) ![alt](https://example.com/p.png)`', dom => {
    assert.equal(text(codeText(dom)), '**not bold** [x](https://example.com) ![alt](https://example.com/p.png)');
    assert.deepEqual(codeText(dom).childNodes.filter(n => n.tagName), []);
  }],
  ['code preserves raw HTML as text', '`<b title="x">&amp;</b>`', dom => {
    assert.equal(text(codeText(dom)), '<b title="x">&amp;</b>'); assert.equal(all(dom, 'b').length, 0);
  }],
  ['long backtick delimiters retain embedded ticks', 'Use ``a`b`` literally', dom => assert.equal(text(codeText(dom)), 'a`b')],
  ['multiline code normalizes its line ending', 'Use ` a\nb ` literally', dom => assert.equal(text(codeText(dom)), 'a b')],
  ['emphasis can wrap literal code', '**before `*literal*` after**', dom => {
    assert.equal(all(dom, 'strong').length, 1); assert.equal(text(codeText(dom)), '*literal*'); assert.equal(all(codeText(dom), 'em').length, 0);
  }],
  ['underscores do not rewrite a link destination', '[文档](https://example.com/__docs__/index.html)', dom => {
    assert.equal(attr(all(dom, 'a')[0], 'href'), 'https://example.com/__docs__/index.html'); assert.equal(text(all(dom, 'a')[0]), '文档');
  }],
  ['asterisks do not rewrite a link destination', '[asset](https://example.com/**bundle**.js)', dom => assert.equal(attr(all(dom, 'a')[0], 'href'), 'https://example.com/**bundle**.js')],
  ['backticks inside destinations remain URL characters', '[asset](https://example.com/`asset`.js)', dom => assert.equal(new URL(attr(all(dom, 'a')[0], 'href')).href, new URL('https://example.com/`asset`.js').href)],
  ['image destination and plain alternative text stay intact', '![**preview**](https://example.com/__images__/p.png)', dom => {
    assert.equal(attr(all(dom, 'img')[0], 'src'), 'https://example.com/__images__/p.png'); assert.equal(attr(all(dom, 'img')[0], 'alt'), 'preview');
  }],
  ['quotes and ampersands remain inside their own attributes', '![a "quote"](https://example.com/p.png?a=1&b=2)', dom => {
    const image = all(dom, 'img')[0]; assert.equal(attr(image, 'src'), 'https://example.com/p.png?a=1&b=2'); assert.equal(attr(image, 'alt'), 'a "quote"');
    assert(!image.attrs.some(a => /^on/i.test(a.name)));
  }],
  ['link label formatting does not touch its destination', '[**文档**](https://example.com/__docs__)', dom => {
    const link = all(dom, 'a')[0]; assert.equal(attr(link, 'href'), 'https://example.com/__docs__'); assert.equal(text(all(link, 'strong')[0]), '文档');
  }],
  ['title attributes keep literal Markdown punctuation', '[文档](https://example.com "**literal title**")', dom => assert.equal(attr(all(dom, 'a')[0], 'title'), '**literal title**')],
  ['escaped punctuation remains literal text', '\\*literal\\*', dom => { assert.equal(all(dom, 'em').length, 0); assert.equal(text(dom), '*literal*'); }],
  ['raw scripts remain text', '<script>alert(1)</script>', dom => { assert.equal(all(dom, 'script').length, 0); assert(text(dom).includes('<script>')); }],
  ['relative destinations do not introduce remote attributes', '[local](/local) ![alt](/p.png)', dom => { assert.equal(all(dom, 'a').length, 0); assert.equal(all(dom, 'img').length, 0); assert(text(dom).includes('local')); }],
  ['normal text line breaks remain breaks', 'first\nsecond', dom => { assert.equal(all(dom, 'br').length, 1); assert(!text(dom).includes('<br>')); }],
  ['entities inside code remain literal entity spelling', '`&lt; &amp;`', dom => assert.equal(text(codeText(dom)), '&lt; &amp;')],
  ['code in a link label remains literal', '[use `**literal**`](https://example.com/__docs__)', dom => {
    const link = all(dom, 'a')[0]; assert.equal(attr(link, 'href'), 'https://example.com/__docs__'); assert.equal(text(codeText(link)), '**literal**');
  }],
  ['balanced parentheses remain part of a destination', '[topic](https://example.com/a_(b))', dom => assert.equal(attr(all(dom, 'a')[0], 'href'), 'https://example.com/a_(b)')],
  ['unsafe destinations remain nonexecutable', '[bad](javascript:alert(1)) ![bad](javascript:alert(1))', dom => {
    assert(!all(dom, 'a').some(n => /^javascript:/i.test(attr(n, 'href') || ''))); assert.equal(all(dom, 'img').length, 0);
  }],
];

for (const [mode, render] of [['extension', source => extension.render(source)], ['public', context.renderPublic]]) {
  for (const [name, source, verify] of cases) test(`inline ${mode}: ${name}`, () => verify(parseFragment(render(source))));
}

test('extension inline styles retain the selected theme', () => {
  const dom = parseFragment(extension.render('**bold** *em* `code` [x](https://example.com)'));
  assert.match(attr(all(dom, 'strong')[0], 'style'), /#1d2d3a/);
  assert.match(attr(all(dom, 'a')[0], 'style'), /#2f9aa5/);
  assert.match(attr(all(dom, 'code')[0], 'style'), /monospace/);
});
