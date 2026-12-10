const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('./model-browser-server.cjs');
const {names}=require('./model-panel-fixture.js');
const server=createServer();let browser;
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const page=await browser.newPage();
 for(const name of names){
  await page.goto(`http://127.0.0.1:${server.address().port}/panel`);
  const result=await page.evaluate(name=>MoliModelPanelTests.run(name),name);
  assert.equal(result.passed,true,name);console.log(`model panel: ${name}: passed`);
 }
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();server.close();});
