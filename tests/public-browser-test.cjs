const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { cases } = require('./local-storage-fixture.js');
const { names: publishNames } = require('./publish-flow-fixture.js');
const { web: importNames } = require('./import-order-fixture.js');

(async () => {
  const root = path.join(__dirname, '..');
  const html = (await fs.readFile(path.join(root, 'public/index.html'), 'utf8'))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  const styles = await fs.readFile(path.join(root, 'public/styles.css'));
  const server = http.createServer((req, res) => {
    if (req.url === '/styles.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); res.end(styles); }
    else { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><html><body></body></html>'); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({ headless: true,
      ...(process.env.MOLI_CHROME_PATH ? { executablePath: process.env.MOLI_CHROME_PATH } : {}) });
    async function load(page, values = {}, failures = {}) {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.setContent(html);
      await page.evaluate(({ values, failures }) => {
        window.moliTestValues = { ...values }; window.moliTestFailures = failures; window.moliTestErrors = [];
        Object.defineProperty(window, 'localStorage', { configurable: true, value: {
          getItem(key) {
            if (moliTestFailures.get) throw new DOMException('Synthetic blocked storage', 'SecurityError');
            return moliTestValues[key] ?? null;
          },
          setItem(key, value) {
            if (moliTestFailures.set || moliTestFailures.key === key) throw new DOMException('Synthetic quota', 'QuotaExceededError');
            moliTestValues[key] = String(value);
          },
          removeItem(key) { delete moliTestValues[key]; }
        } });
        addEventListener('error', event => { moliTestErrors.push(event.message); event.preventDefault(); });
        addEventListener('unhandledrejection', event => { moliTestErrors.push(String(event.reason)); event.preventDefault(); });
      }, { values, failures });
      for (const file of ['extension/lib/article-html.js', 'public/local-store.js', 'public/app.js', 'tests/local-storage-fixture.js', 'tests/publish-flow-fixture.js', 'tests/import-order-fixture.js']) {
        await page.addScriptTag({ path: path.join(root, file) });
      }
    }
    for (const config of cases) {
      const page = await browser.newPage();
      try {
        await load(page, config.values, config.failures);
        const result = await page.evaluate(name => MoliStorageBrowserTests.run(name), config.name);
        if (result.reloadValues) {
          await load(page, result.reloadValues);
          await page.evaluate(expected => MoliStorageBrowserTests.verifyReload(expected), result.expectedView);
        }
        console.log(`local storage: ${config.name}: passed`);
      } finally { await page.close(); }
    }
    for (const name of publishNames) {
      const page = await browser.newPage();
      try {
        await load(page);
        await page.evaluate(name => MoliPublishFlowTests.run(name), name);
        console.log(`publish flow: ${name}: passed`);
      } finally { await page.close(); }
    }
    for (const name of importNames) {
      const page = await browser.newPage();
      try {
        await load(page);
        await page.evaluate(name => MoliImportOrderTests.runWeb(name), name);
        console.log(`import order: ${name}: passed`);
      } finally { await page.close(); }
    }
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
