const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {parseFragment}=require('parse5');
const root=process.env.MOLI_BLOCK_ROOT || path.resolve(__dirname,'..');
const extension=require(path.join(root,'extension/lib/markdown.js')),syntax=require(path.join(root,'extension/lib/inline-markdown.js'));
const source=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
const context=vm.createContext({MoliInlineMarkdown:syntax});
vm.runInContext(source.slice(source.indexOf('function escapeHtml('),source.indexOf('function createInsertNote('))+'\nglobalThis.renderPublic=parseMarkdown;globalThis.titlePublic=getTitleFromMarkdown;',context);
const text=node=>node.nodeName==='#text'?node.value:(node.childNodes||[]).map(text).join('');
const all=(node,name)=>[...(node.tagName===name?[node]:[]),...(node.childNodes||[]).flatMap(child=>all(child,name))];
const attr=(node,name)=>node.attrs.find(item=>item.name===name)?.value;
const code=node=>text(all(all(node,'pre')[0],'code')[0]).replace(/\n$/,'');
const cases=[
 ['code info cannot create elements','```"><img/src=x>\nbody\n```',dom=>{assert.equal(all(dom,'img').length,0);assert.equal(code(dom),'body');}],
 ['blank lines inside code remain intact','```\n\n \n```',dom=>assert.equal(code(dom),'\n ')],
 ['simple code remains literal','```js\nconst x = "**literal**";\n```',dom=>{assert.equal(code(dom),'const x = "**literal**";');assert.equal(all(dom,'strong').length,0);}],
 ['long fence contains nested shorter fences','````markdown\n```js\nconst x = 1;\n```\n````',dom=>{assert.equal(all(dom,'pre').length,1);assert.equal(code(dom),'```js\nconst x = 1;\n```');}],
 ['shorter close does not end a code block','````\nfirst\n```\nlast\n````',dom=>assert.equal(code(dom),'first\n```\nlast')],
 ['tilde fences can contain backticks','~~~md\n```js\n# literal\n```\n~~~',dom=>assert.equal(code(dom),'```js\n# literal\n```')],
 ['closing fence cannot carry a language','```\nfirst\n```not-a-close\nlast\n```',dom=>assert.equal(code(dom),'first\n```not-a-close\nlast')],
 ['deeply indented closer stays in code','```\nfirst\n    ```\nlast\n```',dom=>assert.equal(code(dom),'first\n    ```\nlast')],
 ['unterminated code keeps remaining source','```text\nfirst\n# not a title',dom=>assert.equal(code(dom),'first\n# not a title')],
 ['code never creates HTML or image elements','~~~html\n<script>example()</script>\n![x](https://example.com/p.png) &amp;\n~~~',dom=>{assert.equal(code(dom),'<script>example()</script>\n![x](https://example.com/p.png) &amp;');assert.equal(all(dom,'script').length,0);assert.equal(all(dom,'img').length,0);}],
 ['indented code preserves literal Markdown','    # a code comment\n    **not bold**',dom=>{assert.equal(code(dom),'# a code comment\n**not bold**');assert.equal(all(dom,'strong').length,0);}],
 ['nested list retains continuation and code','- parent\n\n  continuation\n\n  ```js\n  const x=1;\n  ```\n\n  - child',dom=>{const items=all(dom,'li');assert.equal(items.length,2);assert.match(text(items[0]),/continuation/);assert.equal(code(items[0]),'const x=1;');assert.equal(all(items[0],'ul').length,1);}],
 ['quoted code remains inside quotation','> ```md\n> # quoted code\n> ```',dom=>{const quote=all(dom,'blockquote')[0];assert.ok(quote);assert.equal(code(quote),'# quoted code');}],
 ['ordered list preserves a non-one start','7. first\n8. second',dom=>{assert.equal(attr(all(dom,'ol')[0],'start'),'7');assert.equal(all(dom,'li').length,2);}],
 ['escaped table pipes preserve their cells','| name \\| value | value |\n| --- | ---: |\n| `a\\|b` | 2 |',dom=>{assert.equal(all(dom,'th').length,2);assert.equal(all(dom,'td').length,2);assert.equal(text(all(dom,'th')[0]),'name | value');assert.equal(text(all(dom,'code')[0]),'a|b');}],
 ['reference links resolve across document','[参考][doc]\n\n[doc]: https://example.com/docs',dom=>{assert.equal(attr(all(dom,'a')[0],'href'),'https://example.com/docs');assert.equal(text(all(dom,'a')[0]),'参考');}],
 ['only article heading is omitted from body','# 文档标题\n\n正文。\n\n# 附录标题必须保留\n\n附录正文。',dom=>{assert.equal(all(dom,'h1').length,1);assert.equal(text(all(dom,'h1')[0]),'附录标题必须保留');assert.doesNotMatch(text(dom),/文档标题/);}],
 ['paragraph and section after code are preserved','before\n```\ncode\n```\n## after\n\nlast',dom=>{assert.equal(code(dom),'code');assert.equal(text(all(dom,'h2')[0]),'after');assert.match(text(dom),/before/);assert.match(text(dom),/last/);}],
 ['basic quote list and table remain supported','> quote\n\n- one\n- two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',dom=>{assert.equal(all(dom,'blockquote').length,1);assert.equal(all(dom,'li').length,2);assert.equal(all(dom,'td').length,2);}],
];
for(const [target,render]of [['extension',md=>extension.render(md)],['public',md=>context.renderPublic(md)]])for(const [name,markdown,check]of cases)test(`blocks ${target}: ${name}`,()=>check(parseFragment(render(markdown))));
const titles=[
 ['heading inside code is not an article title','```sh\n# not the title\n```\n# 真实标题','真实标题'],
 ['code alone has no article title','~~~\n# not the title\n~~~',''],
 ['quoted heading is not metadata','> # 引用内标题\n\n正文',''],
 ['formatted title uses visible link text','# **标题** [链接](https://example.com) `api_v1`','标题 链接 api_v1'],
 ['escaped title markers remain literal','# \\*字面\\* 与 api_v1','*字面* 与 api_v1'],
 ['setext level-one heading is metadata','文章标题\n========\n\n正文','文章标题'],
 ['no heading preserves fallback','## 小节\n\n正文',''],
];
for(const [target,title]of [['extension',extension.title],['public',md=>{const value=context.titlePublic(md);return value==='未命名文章'?'':value;}]])for(const [name,markdown,expected]of titles)test(`blocks title ${target}: ${name}`,()=>assert.equal(title(markdown),expected));
for(const theme of ['clear','zen','pulse'])test(`blocks extension keeps ${theme} typography`,()=>{
 const dom=parseFragment(extension.render('# 主标题\n\n# 正文标题\n\n> 引用\n\n```js\nconst x=1;\n```',{theme,fontSize:18,rhythm:'airy'}));
 assert.match(attr(all(dom,'h1')[0],'style'),/font-family/);assert.match(attr(all(dom,'pre')[0],'style'),/background:#1c2a36/);assert.match(attr(all(dom,'blockquote')[0],'style'),/border-left:3px/);
});
