const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const body=source.slice(source.indexOf('function exportHtml()'),source.indexOf('async function importWechatArticle()'));
function fixture({ready=true,mode='write'}={}){
 const messages=[],downloads=[],urls=[],revoked=[],timers=[],attached=[],metadata={synthetic:'metadata'},content={synthetic:'content'},title={textContent:'点击时标题'},state={mode,contentWidth:84};
 let fail=false,clickFails=false;
 const exporter={captureDocument(options){assert.equal(options.metadata,metadata);assert.equal(options.content,content);assert.equal(options.title,'点击时标题');assert.equal(options.contentWidth,84);if(fail)throw Error('合成样式失败');return{bytes:new TextEncoder().encode('<!doctype html><title>点击时标题</title>'),filename:'墨流-点击时标题.html'}}};
 const document={body:{appendChild(link){attached.push(link)}},createElement(tag){assert.equal(tag,'a');return{click(){if(clickFails)throw Error('合成下载失败');downloads.push({url:this.href,name:this.download})},remove(){attached.splice(attached.indexOf(this),1)}}}};
 const context=vm.createContext({editorReady:ready,state,articleTitle:title,articleContent:content,MoliArticleExport:exporter,$:selector=>{assert.equal(selector,'#articleMeta');return metadata},Blob,document,URL:{createObjectURL(blob){urls.push(blob);return'blob:synthetic'},revokeObjectURL(url){revoked.push(url)}},setTimeout(fn,delay){assert.equal(delay,1000);timers.push(fn)},toast:(message,type)=>messages.push({message,type})});
 vm.runInContext(body+'\nglobalThis.run=exportHtml;',context);
 return{run:context.run,messages,downloads,urls,revoked,timers,attached,state,fail(value){fail=value},failClick(value){clickFails=value}};
}
for(const mode of ['write','repost'])test(`HTML download works in ${mode} mode without persistence, clipboard or API access`,async()=>{
 const x=fixture({mode});x.run();assert.equal(x.downloads.length,1);assert.equal(x.downloads[0].name,'墨流-点击时标题.html');assert.equal(x.urls[0].type,'text/html;charset=utf-8');assert.match(await x.urls[0].text(),/点击时标题/);assert.equal(x.attached.length,0);assert.match(x.messages[0].message,/外链图片仍需联网/);assert.equal(x.messages[0].type,undefined);x.timers[0]();assert.deepEqual(x.revoked,['blob:synthetic']);assert.equal(x.state.mode,mode);
});
test('HTML download waits for startup instead of downloading the sample before saved data is loaded',()=>{const x=fixture({ready:false});x.run();assert.equal(x.downloads.length,0);assert.equal(x.urls.length,0);assert.equal(x.messages.length,0)});
test('HTML capture failure does not create an object URL and explicit retry remains available',()=>{const x=fixture();x.fail(true);x.run();assert.equal(x.urls.length,0);assert.equal(x.downloads.length,0);assert.equal(x.messages[0].type,'error');x.fail(false);x.run();assert.equal(x.downloads.length,1);assert.equal(x.attached.length,0)});
test('HTML download dispatch failure removes the temporary link and releases its URL before retry',()=>{const x=fixture();x.failClick(true);x.run();assert.equal(x.downloads.length,0);assert.equal(x.messages[0].type,'error');assert.equal(x.attached.length,0);x.timers[0]();assert.deepEqual(x.revoked,['blob:synthetic']);x.failClick(false);x.run();assert.equal(x.downloads.length,1)});
