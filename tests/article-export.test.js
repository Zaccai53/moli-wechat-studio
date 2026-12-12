const test=require('node:test'),assert=require('node:assert/strict');
const {capture,captureDocument}=require('../public/article-export.js');
const escape=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
class Style {
 constructor(values={}){this.values={...values}}
 setProperty(name,value){this.values[name]=value}
 getPropertyValue(name){return this.values[name]||''}
}
class Element {
 constructor(tag,document,children=[]){this.tagName=tag.toUpperCase();this.ownerDocument=document;this.children=[];this.attrs={};this.style=new Style();this.computed={};this.pseudo={content:'none'};this.clientWidth=400;children.forEach(x=>this.appendChild(x))}
 appendChild(child){this.children.push(child);if(typeof child==='object')child.parentElement=this;return child}
 insertBefore(child,before){const index=this.children.indexOf(before);if(index<0)return this.appendChild(child);this.children.splice(index,0,child);child.parentElement=this}
 get firstChild(){return this.children[0]||null}
 get childNodes(){return this.children}
 replaceChildren(...children){this.children=[];children.forEach(x=>this.appendChild(x))}
 get classList(){return{contains:name=>(this.attrs.class||'').split(' ').includes(name)}}
 setAttribute(key,value){this.attrs[key]=String(value)}
 getAttribute(key){return this.attrs[key]??null}
 replaceWith(...nodes){const parent=this.parentElement,index=parent.children.indexOf(this);parent.children.splice(index,1,...nodes);nodes.forEach(node=>{if(typeof node==='object')node.parentElement=parent})}
 removeAttribute(key){delete this.attrs[key];if(key==='style')this.style=new Style()}
 get textContent(){return this.children.map(x=>typeof x==='string'?x:x.textContent).join('')}
 set textContent(value){this.children=[String(value)]}
 querySelectorAll(){return this.children.flatMap(x=>typeof x==='string'?[]:[x,...x.querySelectorAll('*')])}
 cloneNode(){const clone=new Element(this.tagName,this.ownerDocument,this.children.map(x=>typeof x==='string'?x:x.cloneNode(true)));clone.attrs={...this.attrs};clone.style=new Style(this.style.values);return clone}
 get outerHTML(){const style=Object.entries(this.style.values).map(([k,v])=>k+':'+v).join(';');return '<'+this.tagName.toLowerCase()+Object.entries({...this.attrs,...(style?{style}: {})}).map(([k,v])=>' '+k+'="'+escape(v)+'"').join('')+'>'+this.children.map(x=>typeof x==='string'?escape(x):x.outerHTML).join('')+'</'+this.tagName.toLowerCase()+'>'}
}
function fixture(){
 const document={createElement:tag=>new Element(tag,document),defaultView:{getComputedStyle:(node,pseudo)=>new Style(pseudo==='::marker'?node.marker||{}:pseudo?node.pseudo:node.computed)}};
 const root=new Element('section',document);root.setAttribute('id','articleContent');root.setAttribute('class','article-content');root.style.setProperty('width','400px');root.computed={'font-size':'16px','line-height':'31.2px',color:'rgb(60, 70, 80)'};
 const element=(tag,text,style={})=>{const n=new Element(tag,document,[text]);n.computed=style;root.appendChild(n);return n};return{root,element};
}
test('article export preserves resolved heading, paragraph, quote and inline emphasis styles without changing the source',()=>{
 const f=fixture();f.element('h2','标题',{'font-size':'20px',color:'rgb(1, 2, 3)','margin-top':'0px'});f.element('p','正文',{'margin-top':'18px','text-align':'justify'});f.element('blockquote','引用',{'background-color':'rgb(4, 5, 6)','padding-left':'18px'});f.element('strong','重点',{'background-image':'linear-gradient(red, blue)'});
 const original=f.root.outerHTML,result=capture(f.root);assert.equal(f.root.outerHTML,original);assert.equal(result.element.attrs.id,undefined);assert.equal(result.element.attrs.class,undefined);const [heading,p,quote,strong]=result.element.children;assert.equal(heading.style.getPropertyValue('font-size'),'20px');assert.equal(p.style.getPropertyValue('text-align'),'justify');assert.equal(quote.style.getPropertyValue('background-color'),'rgb(4, 5, 6)');assert.equal(strong.style.getPropertyValue('background-image'),'linear-gradient(red, blue)');
});
test('article export keeps image addresses and responsive image/table sizes without freezing the source frame width',()=>{
 const f=fixture(),img=f.element('img','',{'max-width':'100%'}),table=f.element('table','表',{'border-collapse':'collapse'});img.setAttribute('src','https://example.invalid/unchanged.png');img.setAttribute('width','800');const result=capture(f.root);assert.equal(result.element.style.getPropertyValue('width'),'');assert.equal(result.element.style.getPropertyValue('max-width'),'100%');const [image,exportedTable]=result.element.children;assert.equal(image.attrs.src,img.attrs.src);assert.equal(image.attrs.width,'800');assert.equal(image.style.getPropertyValue('height'),'auto');assert.equal(exportedTable.style.getPropertyValue('width'),'100%');assert.equal(table.textContent,'表');
});
test('article export materializes the visible editor note label as safe text',()=>{
 const f=fixture(),note=f.element('div','合成荐语',{'background-color':'rgb(1, 2, 3)'});note.setAttribute('class','insert-note');note.pseudo={content:JSON.stringify('编者按 <'),display:'block',position:'static',width:'279px',height:'13px',color:'rgb(7, 8, 9)','font-size':'9px'};const result=capture(f.root);assert.equal(result.element.children[0].textContent,'编者按 <合成荐语');assert(result.html.includes('编者按 &lt;'));assert.equal(note.textContent,'合成荐语');assert.equal(result.element.children[0].children[0].style.getPropertyValue('width'),'auto');assert.equal(result.element.children[0].children[0].style.getPropertyValue('height'),'auto');
});
test('article export keeps centered heading marks responsive and stretched bars anchored',()=>{
 const f=fixture(),center=f.element('h2','居中'),bar=f.element('h2','纵条');center.pseudo={content:'""',display:'block',position:'absolute',left:'200px',top:'auto',bottom:'0px',width:'24px',height:'1px',transform:'matrix(1, 0, 0, 1, -12, 0)'};bar.pseudo={content:'""',display:'block',position:'absolute',left:'0px',top:'8px',bottom:'8px',width:'4px',height:'40px'};const r=capture(f.root);assert.equal(r.element.children[0].children[0].style.getPropertyValue('left'),'50%');assert.equal(r.element.children[1].children[0].style.getPropertyValue('height'),'auto');assert.equal(r.element.children[0].children[0].attrs['aria-hidden'],'true');
});
test('article export does not add hidden or unsupported generated content',()=>{
 for(const pseudo of [{content:'none'},{content:'normal'},{content:'"hidden"',display:'none'},{content:'url(https://example.invalid/a)'},{content:'"hidden"',visibility:'hidden'}]){const f=fixture(),heading=f.element('h2','保留');heading.pseudo=pseudo;assert.equal(capture(f.root).element.children[0].children.length,1)}
});
test('article export preserves explicit image height and table width',()=>{
 const f=fixture(),img=f.element('img',''),table=f.element('table','');img.style.setProperty('height','25px');table.style.setProperty('width','80%');const r=capture(f.root);assert.equal(r.element.children[0].style.getPropertyValue('height'),'25px');assert.equal(r.element.children[1].style.getPropertyValue('width'),'80%');
});
test('article export captures an immutable HTML snapshot',()=>{const f=fixture(),p=f.element('p','原文');const r=capture(f.root);p.textContent='新输入';assert(r.html.includes('原文'));assert(!r.html.includes('新输入'));assert.equal(p.textContent,'新输入')});
test('preview scroll shells and their help and focus attributes never enter copied or draft HTML',()=>{
 const f=fixture(),table=f.element('table','完整表格',{'font-size':'11px','margin-top':'0px','border-collapse':'collapse'});table.setAttribute('width','80%');
 const expected=capture(f.root).html,shell=new Element('div',f.root.ownerDocument);shell.setAttribute('data-moli-table-preview','scroll');shell.setAttribute('tabindex','0');shell.setAttribute('role','region');shell.setAttribute('aria-label','表格左右滚动');shell.computed={'overflow-x':'auto'};
 f.root.replaceChildren(shell);shell.appendChild(table);const original=f.root.outerHTML,result=capture(f.root);
 assert.equal(result.html,expected);assert.equal(f.root.outerHTML,original);assert.equal(table.parentElement,shell);
});
test('article export fails before changing the source when style access is unavailable',()=>{const f=fixture();f.element('p','保留');const old=f.root.outerHTML;f.root.ownerDocument.defaultView=null;assert.throws(()=>capture(f.root),/样式/);assert.equal(f.root.outerHTML,old)});

test('article export preserves marker styling and native list numbering without recoloring the item text',()=>{
 const f=fixture(),list=f.element('ol','');list.setAttribute('start','3');list.children=[];const li=new Element('li',f.root.ownerDocument,['第三条']);li.computed={display:'list-item','list-style-type':'decimal',color:'rgb(1, 2, 3)','font-weight':'400'};li.marker={color:'rgb(4, 5, 6)','font-weight':'700'};list.appendChild(li);const r=capture(f.root),exported=r.element.children[0];assert.equal(exported.attrs.start,'3');assert.equal(exported.children[0].style.getPropertyValue('color'),'rgb(4, 5, 6)');assert.equal(exported.children[0].children[0].style.getPropertyValue('color'),'rgb(1, 2, 3)');assert.equal(exported.textContent,'第三条');assert.equal(list.children[0].children[0],'第三条');
});

function documentFixture(title='合成文章 🧭') {
 const body=fixture(),metadata=fixture();
 metadata.element('h1',title,{'font-size':'25px',color:'rgb(34, 43, 53)'});
 metadata.element('p','2026年12月12日 作者 <合成>',{'font-size':'10px'});
 metadata.root.computed['padding-left']='25px';
 body.element('p','完整正文 𠮷 e\u0301',{'line-height':'31.2px'});
 return {body,metadata,title,capture(options={}){return captureDocument({metadata:metadata.root,content:body.root,title,...options})}};
}
test('HTML document is independently parseable with UTF-8 title, author, body and resolved formatting',()=>{
 const x=documentFixture(),originals=[x.metadata.root.outerHTML,x.body.root.outerHTML],result=x.capture({contentWidth:88});
 const html=new TextDecoder('utf-8',{fatal:true}).decode(result.bytes),parsed=require('parse5').parse(html);
 const nodes=[];(function walk(node){nodes.push(node);for(const child of node.childNodes||[])walk(child)})(parsed);
 const text=tag=>{const node=nodes.find(n=>n.tagName===tag);return (node?.childNodes||[]).map(n=>n.value||'').join('')};
 assert.equal(text('title'),x.title);assert.equal(text('h1'),x.title);
 assert(html.includes('作者 &lt;合成&gt;'));assert(html.includes('完整正文 𠮷 e\u0301'));
 assert(html.includes('width:88%'));assert(html.includes('padding-left:25px'));assert(html.includes('line-height:31.2px'));
 assert.deepEqual([x.metadata.root.outerHTML,x.body.root.outerHTML],originals);
 assert.equal(result.filename,'墨流-合成文章 🧭.html');
});
test('HTML document escapes document-title markup instead of introducing head elements',()=>{
 const x=documentFixture('</title><script>unsafe</script> & "字"');
 const html=new TextDecoder().decode(x.capture().bytes),parsed=require('parse5').parse(html),all=[];
 (function walk(node){all.push(node);for(const child of node.childNodes||[])walk(child)})(parsed);
 assert.equal(all.filter(n=>n.tagName==='script').length,0);assert.equal(all.filter(n=>n.tagName==='title').length,1);
 const title=all.find(n=>n.tagName==='title');assert.equal(title.childNodes[0].value,x.title);
 assert.match(html,/default-src 'none'; img-src https: http:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'/);
 assert.equal(all.filter(n=>n.tagName==='link').length,0);
});
test('HTML document keeps external images and links, native table spans, list numbering and note decoration',()=>{
 const x=documentFixture(),image=x.body.element('img',''),link=x.body.element('a','原文'),cell=x.body.element('td','跨行'),list=x.body.element('ol','编号'),note=x.body.element('div','声明');
 image.setAttribute('src','https://example.invalid/synthetic.png');link.setAttribute('href','https://example.invalid/article');cell.setAttribute('rowspan','0');list.setAttribute('start','7');list.setAttribute('reversed','');
 note.setAttribute('class','insert-note');note.pseudo={content:JSON.stringify('编者按'),display:'block'};
 const html=new TextDecoder().decode(x.capture().bytes);
 for(const value of ['src="https://example.invalid/synthetic.png"','href="https://example.invalid/article"','rowspan="0"','start="7"','reversed=""','编者按','声明'])assert(html.includes(value),value);
});
test('HTML document retains the captured snapshot after later editor changes',()=>{
 const x=documentFixture(),snapshot=x.capture();x.body.root.children[0].textContent='后续修改';x.metadata.root.children[0].textContent='后续标题';
 const html=new TextDecoder().decode(snapshot.bytes);assert(html.includes('完整正文'));assert(!html.includes('后续修改'));assert(html.includes('合成文章'));assert(!html.includes('后续标题'));
});
test('HTML document downloads keep the same table bytes after a workbench scroll shell is added',()=>{
 const x=documentFixture(),table=x.body.element('table','末列截止信息',{'font-size':'11px','border-collapse':'collapse'});table.setAttribute('width','90%');
 const before=x.capture(),shell=new Element('div',x.body.root.ownerDocument);shell.setAttribute('data-moli-table-preview','scroll');shell.setAttribute('tabindex','0');shell.setAttribute('title','左右滚动');
 x.body.root.replaceChildren(x.body.root.children[0],shell);shell.appendChild(table);assert.deepEqual(x.capture().bytes,before.bytes);
});
test('HTML document filenames are portable and fit composed and decomposed Unicode byte budgets',()=>{
 for(const title of ['<>:"/\\|?*\u0001\u007f ...','é'.repeat(500),'🧭𠮷'.repeat(250),' ...']){
  const result=documentFixture(title).capture(),label=result.filename.slice(3,-5);
  assert(result.filename.startsWith('墨流-'));assert(result.filename.endsWith('.html'));assert(!/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/.test(result.filename));
  assert(Buffer.byteLength(label)<=180);assert(Buffer.byteLength(label.normalize('NFD'))<=180);assert(!/[. ]$/.test(label));assert(!/[\ud800-\udbff]$/.test(label));
 }
 assert.equal(documentFixture(' ...').capture().filename,'墨流-未命名文章.html');
});
test('HTML document refuses unencodable Unicode and NUL instead of silently changing source text',()=>{
 for(const invalid of ['\ud800','\udc00','\u0000']){
  const x=documentFixture();x.body.root.children[0].textContent='保留'+invalid;const before=x.body.root.outerHTML;assert.throws(()=>x.capture(),/Unicode/);assert.equal(x.body.root.outerHTML,before);
  assert.throws(()=>documentFixture('标题'+invalid).capture(),/Unicode/);
 }
});
test('HTML document refuses unavailable styles or invalid widths before creating a file',()=>{
 const x=documentFixture();for(const contentWidth of [NaN,Infinity,'88',0,101])assert.throws(()=>x.capture({contentWidth}),/宽度/);
 x.metadata.root.ownerDocument.defaultView=null;assert.throws(()=>x.capture(),/样式/);
});
