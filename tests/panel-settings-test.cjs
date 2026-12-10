/* Panel integration check. Run with: npm run test:e2e */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const apiScript = ['../extension/settings-store.js', 'settings-api-fixture.js'].map(file => fs.readFileSync(path.join(__dirname, file), 'utf8')).join('\n');
const { chromium } = require('playwright');
const { panel: importNames } = require('./import-order-fixture.js');
const { names: settingsNames } = require('./settings-load-fixture.js');

let browser;

(async () => {
  browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  });
  const page = await browser.newPage();
  await page.addInitScript({ content: apiScript + '\nMoliSettingsApiFixture.install({ persistent: true });' });
  await page.goto(`file://${path.join(__dirname, '../extension/panel.html')}`);
  await page.locator('nav button[data-tab="repost"]').click();
  await page.locator('input[name="titleMode"][value="custom"]').check();
  await page.locator('#customTitle').fill('我的默认标题');
  await page.locator('#noteTitle').fill('固定荐语');
  await page.locator('#note').fill('每次默认使用这段荐语');
  await page.locator('#insertBody').uncheck();
  await page.locator('input[name="nativePosition"][value="bottom"]').check();
  await page.locator('#tailImageInput').setInputFiles({
    name: 'default-tail.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgo=', 'base64')
  });
  await page.waitForTimeout(350);
  await page.reload();
  await page.locator('nav button[data-tab="repost"]').click();
  await page.waitForFunction(() => document.querySelector('input[name="titleMode"][value="custom"]')?.checked === true);
  assert.equal(await page.locator('#customTitle').inputValue(), '我的默认标题');
  assert.equal(await page.locator('#noteTitle').inputValue(), '固定荐语');
  assert.equal(await page.locator('#note').inputValue(), '每次默认使用这段荐语');
  assert.equal(await page.locator('#insertBody').isChecked(), false);
  assert.equal(await page.locator('input[name="nativePosition"][value="bottom"]').isChecked(), true);
  await page.locator('#tailImageStatus').waitFor({ state: 'visible' });
  assert.match(await page.locator('#tailImageStatus').textContent(), /default-tail\.png/);

  await page.evaluate(() => showStatus('悬停测试'));
  await page.locator('#status').hover();
  await page.waitForTimeout(4400);
  assert.equal(await page.locator('#status').isVisible(), true);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('#status').isVisible(), true);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#status').isVisible(), false);
  await page.close();
  const scenarios = [
    ...importNames.map(name => ({ fixture: 'MoliImportOrderTests', method: 'runPanel', name })),
    ...settingsNames.map(name => ({ fixture: 'MoliSettingsLoadTests', method: 'run', name }))
  ];
  for (const scenario of scenarios) {
    const current = await browser.newPage();
    try {
      await current.addInitScript({ content: apiScript + '\nMoliSettingsApiFixture.install({ deferInitialRead: true });' });
      await current.goto(`file://${path.join(__dirname, '../extension/panel.html')}`);
      await current.addScriptTag({ path: path.join(__dirname, 'import-order-fixture.js') });
      await current.addScriptTag({ path: path.join(__dirname, 'settings-load-fixture.js') });
      await current.evaluate(({ fixture, method, name }) => window[fixture][method](name), scenario);
      console.log(`panel: ${scenario.name}: passed`);
    } finally { await current.close(); }
  }
  await browser.close();
  console.log('panel settings integration: passed');
})().catch(error => {
  console.error(error);
  if (browser) browser.close().finally(() => process.exit(1));
  else process.exit(1);
});
