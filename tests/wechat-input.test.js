const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {once}=require('node:events');
const {mockServer}=require('./helpers/mock-server.cjs');
const source=process.env.MOLI_INPUT_SOURCE?require('node:fs').readFileSync(process.env.MOLI_INPUT_SOURCE,'utf8'):undefined;
const article=()=>({title:'合成文章',content:'<p>合成正文</p>',thumbMediaId:'synthetic-cover'});
async function local(t){
 const outbound=[];const f=mockServer({source,respond(url,options){if(url.pathname.endsWith('/draft/add')||url.pathname.endsWith('/freepublish/submit'))outbound.push({path:url.pathname,body:JSON.parse(options.body)});}});
 f.startServer(0);await once(f.server,'listening');
 t.after(()=>new Promise(resolve=>{f.server.closeAllConnections();f.server.close(resolve);}));
 return{...f,outbound,post(pathname,body){return new Promise((resolve,reject)=>{
  const text=JSON.stringify(body),req=http.request({hostname:'127.0.0.1',port:f.server.address().port,path:pathname,method:'POST',agent:false,
   headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(text)}},res=>{
    let raw='';res.setEncoding('utf8');res.on('data',s=>{raw+=s});res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(raw)}));});
  req.setTimeout(2000,()=>req.destroy(Error('Synthetic HTTP timeout')));req.on('error',reject);req.end(text);
 });}};
}
async function refused(f,path,body){const result=await f.post(path,body);assert.equal(result.status,400);assert.equal(typeof result.body.error,'string');assert.deepEqual(f.calls,[]);assert.deepEqual(f.outbound,[]);}
for(const field of ['title','content','thumbMediaId'])for(const [label,value]of [['boolean',true],['object',{}],['array',[]],['number',123],['blank','   ']])test(`WeChat input: required ${field} refuses ${label} before upstream`,async t=>{
 const f=await local(t);await refused(f,'/api/wechat/draft',{...article(),[field]:value});
});
for(const field of ['author','digest','sourceUrl'])for(const [label,value]of [['number',0],['boolean',false],['object',{}],['array',[]]])test(`WeChat input: optional ${field} refuses ${label} before upstream`,async t=>{
 const f=await local(t);await refused(f,'/api/wechat/draft',{...article(),[field]:value});
});
for(const field of ['openComment','fansOnlyComment'])for(const [label,value]of [['text false','false'],['text true','true'],['two',2],['negative',-1],['object',{}],['array',[]]])test(`WeChat input: ${field} refuses ${label} rather than coercing truthiness`,async t=>{
 const f=await local(t);await refused(f,'/api/wechat/draft',{...article(),[field]:value});
});
for(const [label,value]of [['boolean',true],['object',{}],['array',[]],['number',123],['blank','   ']])test(`WeChat input: publish refuses ${label} mediaId before upstream`,async t=>{
 const f=await local(t);await refused(f,'/api/wechat/publish',{mediaId:value});
});
for(const field of ['title','content','thumbMediaId','author','digest','sourceUrl'])for(const [label,value]of [['high','x\ud800'],['low','x\udc00']])test(`WeChat input: ${field} refuses an unpaired ${label} surrogate in parsed JSON`,async t=>{
 const f=await local(t);await refused(f,'/api/wechat/draft',{...article(),[field]:value});
});
for(const value of ['x\ud800','x\udc00'])test(`WeChat input: publish refuses an unpaired mediaId ${JSON.stringify(value)}`,async t=>{
 const f=await local(t);await refused(f,'/api/wechat/publish',{mediaId:value});
});
for(const [label,extra,expected]of [
 ['omitted optional fields',{},['','','',0,0]],
 ['nullable optional fields',{author:null,digest:null,sourceUrl:null,openComment:null,fansOnlyComment:null},['','','',0,0]],
 ['explicit false flags',{author:'0',openComment:false,fansOnlyComment:false},['0','','',0,0]],
 ['legacy numeric flags',{openComment:0,fansOnlyComment:1},['','','',0,1]],
 ['valid Unicode and true flags',{author:'作者😀',digest:'保留𠮷与�',sourceUrl:'https://example.com/合成',openComment:true,fansOnlyComment:true},['作者😀','保留𠮷与�','https://example.com/合成',1,1]],
])test(`WeChat input: ${label} retain their intended payload`,async t=>{
 const f=await local(t),body={...article(),...extra},result=await f.post('/api/wechat/draft',body);
 assert.equal(result.status,200);assert.equal(f.outbound.length,1);const sent=f.outbound[0].body.articles[0];
 assert.equal(sent.title,body.title);assert.equal(sent.content,body.content);assert.equal(sent.thumb_media_id,body.thumbMediaId);
 assert.deepEqual([sent.author,sent.digest,sent.content_source_url,sent.need_open_comment,sent.only_fans_can_comment],expected);
});
test('WeChat input: a valid textual mediaId is sent unchanged exactly once',async t=>{
 const f=await local(t),result=await f.post('/api/wechat/publish',{mediaId:'synthetic-draft'});
 assert.equal(result.status,200);assert.deepEqual(f.outbound,[{path:'/cgi-bin/freepublish/submit',body:{media_id:'synthetic-draft'}}]);
});
