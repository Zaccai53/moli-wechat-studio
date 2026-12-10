const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { names } = require('./settings-sync-fixture.js');
const root = path.resolve(__dirname, '..');
const bootstrap = `window.chrome={storage:{local:{get:keys=>parent.moliSettingsHarness.get(keys,frameElement.id),set:items=>parent.moliSettingsHarness.set(items)},onChanged:{addListener:fn=>parent.moliSettingsHarness.addListener(fn)}},runtime:{sendMessage:message=>parent.moliSettingsHarness.message(message)}};addEventListener('error',e=>parent.moliSettingsHarness.state.errors.push(e.message));addEventListener('unhandledrejection',e=>parent.moliSettingsHarness.state.errors.push(String(e.reason)));`;
const server = http.createServer((req,res) => {
  const url = new URL(req.url,'http://fixture');
  res.setHeader('Content-Type','text/javascript; charset=utf-8');
  if (url.pathname === '/harness') {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.end(`<div id="panels"></div><script src="/after/settings-store.js"></script><script src="/fixture.js"></script><script>MoliSettingsSyncTests.run('after',${JSON.stringify(url.searchParams.get('case'))}).then(r=>window.testResult=r)</script>`);
  }
  if (url.pathname === '/bootstrap.js') return res.end(bootstrap);
  const file = url.pathname === '/fixture.js' ? path.join(__dirname,'settings-sync-fixture.js')
    : path.join(root,'extension',path.basename(url.pathname));
  try {
    let data = fs.readFileSync(file);
    if (file.endsWith('.html')) {
      res.setHeader('Content-Type','text/html; charset=utf-8');
      data = data.toString().replace('</head>','<script src="/bootstrap.js"></script></head>');
    } else if (file.endsWith('.css')) res.setHeader('Content-Type','text/css');
    res.end(data);
  } catch { res.statusCode=404;res.end(); }
});
let browser;
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  const page=await browser.newPage();
  for (const name of names) {
    await page.goto(`http://127.0.0.1:${server.address().port}/harness?case=${encodeURIComponent(name)}`);
    await page.waitForFunction(()=>window.testResult);
    const result=await page.evaluate(()=>window.testResult);
    assert.equal(result.passed,true,`${name}: ${result.error}`);
    console.log(`settings sync: ${name}: passed`);
  }
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();server.close();});
