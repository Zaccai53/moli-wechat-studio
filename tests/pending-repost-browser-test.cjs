/* Each continuation scenario needs a fresh content-script controller. */
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.MOLI_CHROME_PATH ? { executablePath: process.env.MOLI_CHROME_PATH } : {})
  });
  try {
    const fixture = pathToFileURL(path.join(__dirname, 'extension-fixture.html'));
    fixture.search = '?share=1';
    let names;
    let index = 0;
    do {
      const page = await browser.newPage();
      try {
        await page.goto(fixture.href);
        await page.evaluate(() => {
          const values = {};
          window.chrome = {
            runtime: { getURL: () => 'about:blank', sendMessage: async () => ({ ok: false, error: 'No upstream' }) },
            storage: { local: {
              async get(key) { return { [key]: values[key] }; },
              async set(update) { Object.assign(values, update); },
              async remove(key) { delete values[key]; }
            } }
          };
        });
        for (const file of ['lib/markdown.js', 'lib/article-html.js', 'content-script.js']) {
          await page.addScriptTag({ path: path.join(__dirname, '../extension', file) });
        }
        await page.waitForFunction(() => document.querySelector('#moli-extension-host iframe')?.contentDocument?.readyState === 'complete');
        await page.addScriptTag({ path: path.join(__dirname, 'pending-repost-fixture.js') });
        names ||= await page.evaluate(() => MoliPendingRepostTests.names);
        const result = await page.evaluate(name => MoliPendingRepostTests.run(name), names[index]);
        console.log(`pending continuation: ${result.name}: passed`);
        index += 1;
      } finally {
        await page.close();
      }
    } while (index < names.length);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
