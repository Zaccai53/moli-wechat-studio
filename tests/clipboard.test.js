const run=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const test=(name,fn)=>run(name,{timeout:3000},fn);
const source=fs.readFileSync(process.env.MOLI_COPY_SOURCE||path.join(__dirname,'../public/app.js'),'utf8');
const body=source.slice(source.indexOf('async function copyRichText()'),source.indexOf('async function importWechatArticle()'));
function fixture({modern=false,result=true,throws=false,selectionMissing=false}={}){
 const button={disabled:false,textContent:'复制到公众号',attrs:{},setAttribute(k,v){this.attrs[k]=String(v);},removeAttribute(k){delete this.attrs[k];}};
 const original={text:'原来选择的内容',commonAncestorContainer:{isConnected:true},cloneRange(){return {...this};}},ranges=[original],messages=[],writes=[],commands=[];
 const selection={get rangeCount(){return ranges.length;},getRangeAt(i){return ranges[i];},removeAllRanges(){ranges.length=0;},addRange(range){ranges.push(range);}};
 let writer=async items=>{writes.push(items);};
 const document={createElement:()=>({style:{},innerHTML:'',get outerHTML(){return '<div>'+this.innerHTML+'</div>';}}),createRange:()=>({text:'复制的文章',selectNodeContents(){}}),execCommand(command){commands.push(command);if(throws)throw Error('Synthetic denied copy');return result;}};
 class ClipboardItem{constructor(value){this.value=value;}}
 const context=vm.createContext({$,document,navigator:modern?{clipboard:{write:(...args)=>writer(...args)}}:{},window:{ClipboardItem:modern?ClipboardItem:undefined,getSelection:()=>selectionMissing?null:selection},ClipboardItem,Blob,articleContent:{innerHTML:'<p>文章正文</p>',innerText:'文章正文'},getComputedStyle:()=>({fontSize:'16px',lineHeight:'1.8',color:'#000',fontFamily:'sans-serif'}),toast:(message,type='')=>messages.push({message,type})});
 function $(selector){assert.equal(selector,'#copyButton');return button;}
 vm.runInContext(body+'\nglobalThis.copy=copyRichText;',context);
 return{copy:context.copy,button,messages,writes,commands,ranges,original,setWriter(value){writer=value;}};
}
test('legacy copy returning false never reports success',async()=>{const x=fixture({result:false});await x.copy();assert.equal(x.messages.length,1);assert.equal(x.messages[0].type,'error');assert.equal(x.button.disabled,false);});
test('legacy copy success restores the previous selection',async()=>{const x=fixture();await x.copy();assert.equal(x.messages[0].type,'');assert.equal(x.ranges.length,1);assert.equal(x.ranges[0].text,x.original.text);});
test('legacy copy returning false restores the previous selection',async()=>{const x=fixture({result:false});await x.copy();assert.equal(x.ranges.length,1);assert.equal(x.ranges[0].text,x.original.text);});
test('legacy copy throwing restores selection and unlocks its button',async()=>{const x=fixture({throws:true});await x.copy();assert.equal(x.messages[0].type,'error');assert.equal(x.ranges.length,1);assert.equal(x.ranges[0].text,x.original.text);assert.equal(x.button.disabled,false);assert.equal(x.button.textContent,'复制到公众号');});
test('missing legacy selection reports failure without a copy command',async()=>{const x=fixture({selectionMissing:true});await x.copy();assert.equal(x.messages[0].type,'error');assert.equal(x.commands.length,0);assert.equal(x.button.disabled,false);});
test('modern copy sends both rich text and plain text after acknowledgement',async()=>{const x=fixture({modern:true});await x.copy();assert.equal(x.writes.length,1);const value=x.writes[0][0].value;assert.equal(await value['text/html'].text(),'<div><p>文章正文</p></div>');assert.equal(await value['text/plain'].text(),'文章正文');assert.equal(x.messages[0].type,'');assert.equal(x.commands.length,0);});
test('modern rejection reports failure without bypassing it with legacy copy',async()=>{const x=fixture({modern:true});x.setWriter(async()=>{throw Error('Synthetic denied write');});await x.copy();assert.equal(x.messages[0].type,'error');assert.equal(x.commands.length,0);assert.equal(x.ranges[0].text,x.original.text);assert.equal(x.button.disabled,false);});
test('pending copy blocks a second write and waits to report success',async()=>{const x=fixture({modern:true}),resolvers=[];let calls=0;x.setWriter(()=>{calls++;return new Promise(r=>resolvers.push(r));});const first=x.copy();const wasBusy=x.button.disabled&&x.button.attrs['aria-busy']==='true';const second=x.copy();for(const resolve of resolvers)resolve();await Promise.all([first,second]);assert.ok(wasBusy);assert.equal(calls,1);assert.equal(x.messages.length,1);assert.equal(x.button.disabled,false);assert.equal(x.button.textContent,'复制到公众号');});
