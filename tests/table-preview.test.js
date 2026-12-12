const test = require('node:test'), assert = require('node:assert/strict');
const { create } = require('../public/table-preview.js');
class Element {
  constructor(tag, doc) { this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.attributes=new Map();this.clientWidth=340;this.intrinsicWidth=0; }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name,value) { this.attributes.set(name,String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  appendChild(node) { if(node.parentElement)node.parentElement.children.splice(node.parentElement.children.indexOf(node),1);this.children.push(node);node.parentElement=this;return node; }
  insertBefore(node,before) { this.children.splice(this.children.indexOf(before),0,node);node.parentElement=this; }
  querySelectorAll(tag) { return this.children.flatMap(node=>[...(node.tagName===tag.toUpperCase()?[node]:[]),...node.querySelectorAll(tag)]); }
  closest(tag) { return this.tagName===tag.toUpperCase()?this:this.parentElement?.closest(tag) ?? null; }
  get scrollWidth() { return Math.max(this.clientWidth,...this.children.map(x=>x.intrinsicWidth)); }
}
function fixture({observer=true}={}) {
  const listeners=new Map(),frames=new Map();let frameId=0,observerInstance,resolveFonts;
  const view={addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name)},requestAnimationFrame:fn=>{frames.set(++frameId,fn);return frameId},cancelAnimationFrame:id=>frames.delete(id)};
  if(observer)view.ResizeObserver=class {constructor(fn){this.fn=fn;this.nodes=new Set();observerInstance=this}disconnect(){this.nodes.clear()}observe(node){this.nodes.add(node)}};
  const doc={defaultView:view,createElement:tag=>new Element(tag,doc),fonts:{ready:new Promise(resolve=>{resolveFonts=resolve})}};
  const content=doc.createElement('section'),preview=create(content);
  const add=(width=640,parent=content)=>{const table=doc.createElement('table');table.intrinsicWidth=width;table.setAttribute('width','80%');const cell=doc.createElement('td');cell.setAttribute('rowspan','0');table.appendChild(cell);parent.appendChild(table);return table};
  const flush=()=>{const queued=[...frames.values()];frames.clear();queued.forEach(fn=>fn())};
  return {doc,content,preview,add,listeners,frames,flush,resolveFonts,get observer(){return observerInstance}};
}
test('wide preview keeps the original table and cell attributes while making only its shell keyboard reachable',()=>{const f=fixture(),table=f.add(),cell=table.children[0],attrs=[...table.attributes];f.preview.refresh();const region=f.content.children[0];assert.equal(region.getAttribute('tabindex'),'0');assert.equal(region.getAttribute('role'),'region');assert.match(region.getAttribute('aria-label'),/左右滚动/);assert.equal(region.children[0],table);assert.equal(table.children[0],cell);assert.deepEqual([...table.attributes],attrs);assert.equal(cell.getAttribute('rowspan'),'0')});
test('a fitting table adds no extra Tab stop or scroll-region announcement',()=>{const f=fixture(),table=f.add(250);f.preview.refresh();for(const name of ['tabindex','role','aria-label','title'])assert.equal(table.parentElement.getAttribute(name),null)});
test('a nested table shares its outer table scrolling surface without replacing semantic nodes',()=>{const f=fixture(),outer=f.add(),inner=f.add(900,outer.children[0]);f.preview.refresh();assert.equal(f.content.children.length,1);assert.equal(outer.parentElement.getAttribute('tabindex'),'0');assert.equal(inner.parentElement,outer.children[0]);assert.equal(f.observer.nodes.size,2)});
test('separate tables and tables inside quotations receive independent fitting or scrolling behavior',()=>{const f=fixture(),a=f.add(640),quote=f.doc.createElement('blockquote');f.content.appendChild(quote);const b=f.add(280,quote);f.preview.refresh();assert.equal(a.parentElement.getAttribute('tabindex'),'0');assert.equal(b.parentElement.getAttribute('tabindex'),null);assert.equal(b.parentElement.parentElement,quote);assert.equal(f.observer.nodes.size,4)});
test('refreshing the same preview does not nest duplicate shells',()=>{const f=fixture(),table=f.add();f.preview.refresh();const shell=table.parentElement;f.preview.refresh();assert.equal(table.parentElement,shell);assert.equal(shell.parentElement,f.content);assert.equal(f.content.children.length,1)});
test('a new render disconnects the old nodes and measures only the new tables',()=>{const f=fixture(),old=f.add();f.preview.refresh();f.content.children=[];const fresh=f.add(200);f.preview.refresh();assert(!f.observer.nodes.has(old));assert(f.observer.nodes.has(fresh));assert.equal(fresh.parentElement.getAttribute('tabindex'),null)});
test('window resize coalesces measurements and updates Tab eligibility in both directions without ResizeObserver',()=>{const f=fixture({observer:false}),table=f.add();f.preview.refresh();const shell=table.parentElement;shell.clientWidth=800;f.listeners.get('resize')();f.listeners.get('resize')();assert.equal(f.frames.size,1);f.flush();assert.equal(shell.getAttribute('tabindex'),null);shell.clientWidth=300;f.listeners.get('resize')();f.flush();assert.equal(shell.getAttribute('tabindex'),'0')});
test('intrinsic-width observer and font readiness update reachability without editing the table',async()=>{const f=fixture(),table=f.add(200);f.preview.refresh();table.intrinsicWidth=700;f.observer.fn();f.flush();assert.equal(table.parentElement.getAttribute('tabindex'),'0');table.intrinsicWidth=200;f.resolveFonts();await Promise.resolve();f.flush();assert.equal(table.parentElement.getAttribute('tabindex'),null)});
test('disposal cancels pending measurements and releases the resize listener and observed nodes',async()=>{const f=fixture();f.add();f.preview.refresh();f.listeners.get('resize')();f.preview.dispose();assert.equal(f.frames.size,0);assert.equal(f.listeners.size,0);assert.equal(f.observer.nodes.size,0);f.resolveFonts();await Promise.resolve();assert.equal(f.frames.size,0);f.preview.refresh();assert.equal(f.observer.nodes.size,0)});
test('subpixel rounding does not create a keyboard stop for a one-pixel discrepancy',()=>{const f=fixture(),table=f.add(341);f.preview.refresh();assert.equal(table.parentElement.getAttribute('tabindex'),null);table.intrinsicWidth=342;f.observer.fn();f.flush();assert.equal(table.parentElement.getAttribute('tabindex'),'0')});
