const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { cases } = require('./local-storage-fixture.js');
const { names: restoreNames } = require('./draft-restore-fixture.js');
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
    async function load(page, values = {}, failures = {}, keepDatabase = false) {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      if (!keepDatabase) await page.evaluate(() => new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase('moli-local-v1');
        request.onsuccess = resolve; request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Synthetic database cleanup blocked'));
      }));
      await page.setContent(html);
      await page.addScriptTag({ path: path.join(root, 'tests/local-storage-harness.js') });
      await page.evaluate(({ values, failures }) => MoliStorageHarness.install(values, failures), { values, failures });
      for (const file of ['extension/lib/vendor/markdown-it.umd.min.js', 'extension/lib/inline-markdown.js', 'extension/lib/article-html.js', 'extension/lib/text-file.js', 'public/local-store.js', 'public/backup-document.js', 'public/article-export.js', 'public/article-outline.js', 'public/source-find.js', 'public/reading-stats.js', 'public/table-preview.js', 'public/image-inspection.js', 'public/selection-format.js', 'public/backup-drafts.js', 'public/app.js', 'tests/local-storage-fixture.js', 'tests/publish-flow-fixture.js', 'tests/import-order-fixture.js', 'tests/clipboard-fixture.js', 'tests/draft-restore-fixture.js', 'tests/markdown-replacement-fixture.js', 'tests/article-outline-fixture.js', 'tests/source-find-fixture.js', 'tests/reading-stats-fixture.js', 'tests/table-preview-fixture.js', 'tests/image-inspection-fixture.js', 'tests/selection-format-fixture.js', 'tests/backup-drafts-fixture.js']) {
        await page.addScriptTag({ path: path.join(root, file) });
      }
      await page.waitForFunction(() => !document.querySelector('.app-shell').inert);
      await page.evaluate(async () => { await localStore.readDrafts(); moliTestStorageArmed = true; });
    }
    for (const config of cases) {
      const page = await browser.newPage();
      try {
        await load(page, config.values, config.failures);
        const result = await page.evaluate(name => MoliStorageBrowserTests.run(name), config.name);
        if (result.reloadValues) {
          await load(page, result.reloadValues, {}, true);
          await page.evaluate(expected => MoliStorageBrowserTests.verifyReload(expected), result.expectedView);
        }
        console.log(`local storage: ${config.name}: passed`);
      } finally { await page.close(); }
    }
    for (const name of ['preview cancellation','history roundtrip','failed retry','pending read cancellation']) {
      const page=await browser.newPage();
      try { await load(page); await page.evaluate(name=>MoliBackupDraftTests.run(name),name); console.log(`Backup draft picker: ${name}: passed`); }
      finally { await page.close(); }
    }
    for (const name of ['formatted snapshot','selection boundaries','composition and mode','native failure']) {
      const page=await browser.newPage();
      try { await load(page); await page.evaluate(name=>MoliSelectionFormatTests.run(name),name); console.log(`Selection formatting: ${name}: passed`); }
      finally { await page.close(); }
    }
    for (const name of ['states and completion','stale selection','read-only inspection','keyboard and empty']) {
      const page=await browser.newPage();
      try { await load(page); await page.evaluate(name=>MoliImageInspectionTests.run(name),name); console.log(`Image inspection: ${name}: passed`); }
      finally { await page.close(); }
    }
    for (const name of ['wide and fitting','nested structure','readonly preview','clean output']) {
      const page=await browser.newPage();
      try { await load(page); await page.evaluate(name=>MoliTablePreviewTests.run(name),name); console.log(`Table preview: ${name}: passed`); }
      finally { await page.close(); }
    }
    for (const name of restoreNames) {
      const page = await browser.newPage();
      try {
        await load(page);
        await page.evaluate(name => MoliDraftRestoreTests.run(name), name);
        console.log(`draft restore: ${name}: passed`);
      } finally { await page.close(); }
    }
    const replacementNames = ['clear unsaved','sample unsaved','backup failure and retry','backup throws','new input while preserving','duplicate replacement','new input while checking','other page before','other page after','wait in-flight','same empty','same sample'];
    for (const name of replacementNames) {
      const page = await browser.newPage();
      try {
        await load(page);
        await page.evaluate(name => MoliMarkdownReplacementTests.run(name), name);
        console.log(`Markdown replacement: ${name}: passed`);
      } finally { await page.close(); }
    }
    for (const name of ['document headings','render invalidation','renamed target','hidden repost headings','empty document','read-only navigation']) {
      const page = await browser.newPage();
      try {
        await load(page);
        await page.evaluate(name => MoliArticleOutlineTests.run(name), name);
        console.log(`Article outline: ${name}: passed`);
      } finally { await page.close(); }
    }
    for (const name of ['literal source selection','replace all one input','live source changes','repost isolation','unsupported command retry','save conflict preserved','edit while replacement waits']) {
      const page = await browser.newPage();
      try {
        await load(page);
        await page.evaluate(name => MoliSourceFindTests.run(name), name);
        console.log(`Source find: ${name}: passed`);
      } finally { await page.close(); }
    }
    for (const name of ['unicode and empty','rendered boundaries','whole article stable','unavailable segmenter','statistics read only','repost hidden footer boundary']) {
      const page = await browser.newPage();
      try {
        await load(page);
        await page.evaluate(name => MoliReadingStatsTests.run(name), name);
        console.log(`Reading statistics: ${name}: passed`);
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
    for (const mode of ['legacy-false', 'legacy-throw', 'legacy-true', 'modern-reject', 'modern-true']) {
      const page = await browser.newPage();
      try {
        await load(page);
        await page.evaluate(mode => { MoliClipboardFixture.install(mode); MoliClipboardFixture.selectOriginal(); }, mode);
        await page.click('#copyButton');
        await page.waitForFunction(() => document.querySelector('#toastRegion .toast'));
        const result = await page.evaluate(() => MoliClipboardFixture.read());
        const failed = ['legacy-false', 'legacy-throw', 'modern-reject'].includes(mode);
        if (result.disabled || result.messages.length !== 1 || result.messages[0].error !== failed) throw new Error('Incorrect clipboard result: ' + mode);
        if (mode.startsWith('legacy') && result.selection !== result.expectedSelection) throw new Error('Copy changed prior selection: ' + mode);
        if (failed && result.copied !== 'sentinel') throw new Error('Failed copy changed synthetic clipboard');
        console.log(`clipboard: ${mode}: passed`);
      } finally { await page.close(); }
    }
    const copyPage = await browser.newPage();
    try {
      await load(copyPage);
      await copyPage.evaluate(() => MoliClipboardFixture.install('modern-pending'));
      await copyPage.focus('#copyButton'); await copyPage.press('#copyButton', 'Enter');
      const busy = await copyPage.evaluate(() => MoliClipboardFixture.read());
      if (!busy.disabled || busy.busy !== 'true' || busy.messages.length) throw new Error('Copy was not pending');
      await copyPage.evaluate(() => { copyRichText(); MoliClipboardFixture.settle(); });
      await copyPage.waitForFunction(() => !document.getElementById('copyButton').disabled);
      const result = await copyPage.evaluate(() => MoliClipboardFixture.read());
      if (result.calls !== 1 || result.focus !== 'copyButton' || result.messages.length !== 1) throw new Error('Duplicate copy or lost keyboard focus');
      console.log('clipboard: pending write and keyboard focus: passed');
    } finally { await copyPage.close(); }
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
