const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const markdown=require('../extension/lib/markdown.js');
const inline=require('../extension/lib/inline-markdown.js');
const contentSource=fs.readFileSync(path.join(__dirname,'../extension/content-script.js'),'utf8');
const metadataSource=contentSource.slice(contentSource.indexOf('  async function setTitle('),contentSource.indexOf('  function plainTextFromHtml('));
function fixture(rich=false){
 const fields={title:{value:''},author:{value:''},digest:{value:''},source:{value:''}};
 if(rich)fields.rich={textContent:''};
 const set=(element,value)=>{if(!element)return false;element.value=value;return true;};
 const context=vm.createContext({MoliMarkdown:markdown,SELECTORS:{titleEditor:['rich'],hiddenTitle:['title'],author:['author'],digest:['digest'],sourceUrl:['source']},
  findFirst:selectors=>fields[selectors[0]],setNativeValue:set,
  async setNativeValueVerified(element,value){assert(set(element,value));},
  async replaceEditableVerified(element,html,value){element.innerHTML=html;element.textContent=value;}});
 vm.runInContext(metadataSource,context);return{context,fields};
}
function valid(text){assert.equal(Buffer.from(text,'utf8').toString('utf8'),text,'valid input was split into an unpaired UTF-16 surrogate');}
for(const [field,limit] of [['title',64],['author',8],['digest',120]]){
 for(const [label,input,expected] of [
  ['split astral character','a'.repeat(limit-1)+'😀suffix','a'.repeat(limit-1)],
  ['fitting astral character','a'.repeat(limit-2)+'😀','a'.repeat(limit-2)+'😀'],
  ['BMP limit','字'.repeat(limit+3),'字'.repeat(limit)],
  ['literal replacement character','a'.repeat(limit-1)+'�','a'.repeat(limit-1)+'�'],
 ])test(`Unicode bounds: ${field} ${label}`,async()=>{
  const {context,fields}=fixture();await context.setArticleMetadata({[field]:input});
  assert.equal(fields[field].value,expected);assert(fields[field].value.length<=limit);valid(fields[field].value);
 });
}
for(const [label,input,expected] of [
 ['heading boundary','a'.repeat(63)+'😀suffix','a'.repeat(63)],
 ['all astral characters','😀'.repeat(32),'😀'.repeat(32)],
 ['ordinary heading','正常的中文标题','正常的中文标题'],
])test(`Unicode bounds: Markdown-derived ${label}`,()=>{const value=markdown.title('# '+input);assert.equal(value,expected);valid(value);});
test('Unicode bounds: custom repost title preserves its last complete character',()=>{
 const {context}=fixture();const value=context.transformedTitle('old',{titleMode:'custom',customTitle:'字'.repeat(63)+'𠮷suffix'});
 assert.equal(value,'字'.repeat(63));valid(value);
});
test('Unicode bounds: repost prefix is included in the original length budget',()=>{
 const {context}=fixture(),prefix='活动推荐 | ',body='a'.repeat(63-prefix.length);
 const value=context.transformedTitle(body+'😀suffix',{titleMode:'prefix'});
 assert.equal(value,prefix+body);valid(value);
});
test('Unicode bounds: rich title editor receives the same valid bounded text',async()=>{
 const {context,fields}=fixture(true);await context.setTitle('a'.repeat(63)+'😀suffix');
 assert.equal(fields.rich.textContent,'a'.repeat(63));valid(fields.rich.textContent);
});
const publicSource=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const publishSource=publicSource.slice(publicSource.indexOf('async function publishToWechat('),publicSource.indexOf('function updateDraftActions('));
for(const [label,body,expected] of [
 ['split character','a'.repeat(99)+'😀suffix','a'.repeat(99)],
 ['fitting character','a'.repeat(98)+'😀','a'.repeat(98)+'😀'],
])test(`Unicode bounds: automatic HTTP digest ${label}`,async()=>{
 const button={disabled:false},modal={open:true,close(){this.open=false;}},requests=[];
 const nodes={'#confirmPublishButton':button,'#publishModal':modal,'#publishNow':{checked:false},'#thumbMediaId':{value:'synthetic-cover'},'#openComment':{checked:false}};
 const context=vm.createContext({$:selector=>nodes[selector],MoliArticleExport:{capture:node=>({html:node.innerHTML})},MoliInlineMarkdown:inline,state:{author:'作者',digest:'',mode:'write'},
  articleTitle:{textContent:'合成标题'},articleContent:{innerText:body,innerHTML:'<p>synthetic article</p>'},activePublishOperation:null,pendingWechatDraft:null,updatePublishRecovery(){},rememberDraftState(){},applyDraftRecord(){},publishStateBusy:false,publishStateError:'',publishStateRead:0,localStore:{async claimWechatDraft(){return{ok:true,state:{revision:'fixture'}}},async completeWechatDraft(){return{ok:true}},async releaseWechatDraft(){return{ok:true,state:null}}},
  AbortController,DOMException,toast(){},cancelPublishOperation(){},async fetch(url,options){requests.push({url,body:JSON.parse(options.body)});return{ok:true,async json(){return{media_id:'synthetic-draft'};}};}});
 vm.runInContext(publishSource,context);
 await context.publishToWechat({preventDefault(){},submitter:button});assert.equal(requests.length,1);
 assert.equal(requests[0].body.digest,expected);valid(requests[0].body.digest);
});
const modelApi=require('../extension/model-api.js');
for(const [protocol,label,input,expected] of [
 ['chat','split title','a'.repeat(499)+'😀suffix','a'.repeat(499)],
 ['chat','fitting title','a'.repeat(498)+'😀','a'.repeat(498)+'😀'],
 ['custom','custom title variable','a'.repeat(499)+'😀suffix','a'.repeat(499)],
])test(`Unicode bounds: model context ${label}`,()=>{
 const config=modelApi.validate({protocol,auth:'none',endpoint:'https://models.example/v1',model:'synthetic',template:'{"title":"{{title}}","prompt":"{{prompt}}"}'});
 const body=JSON.parse(modelApi.buildRequest(config,{title:input,text:'合成原文'}).options.body);
 const title=protocol==='custom'?body.title:body.messages[1].content.split('\n')[0].replace(/^文章标题：/,'');
 assert.equal(title,expected);valid(title);
});
