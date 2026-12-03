// Local browser integration test. Uses the real CSV importer and workbench UI.
// Run against a separately built local preview; it never visits Feishu or a real shop.
// RECOMMENDATION_BASE_URL=http://127.0.0.1:8095/client/index.html#/ node tests/browser/recommendation-flow.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const base = new URL(process.env.RECOMMENDATION_BASE_URL || '');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Only an isolated localhost preview is allowed');
const { chromium } = require('playwright');
const artifacts = process.env.RECOMMENDATION_ARTIFACT_DIR || await fs.mkdtemp(path.join(os.tmpdir(), 'recommendation-e2e-'));
await fs.mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '/usr/bin/chromium', args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
// Fixture images/SDK telemetry must not reach any external service during this test.
await context.route('**/*', route => {
  const url = new URL(route.request().url());
  return ['data:', 'blob:'].includes(url.protocol) || url.origin === base.origin ? route.continue() : route.abort();
});
const page = await context.newPage();
const errors = [], results = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(12000);
const check = async (name, fn) => { try { await fn(); results.push({ name, passed: true }); console.log(`PASS ${name}`); } catch (error) { results.push({ name, passed: false, error: error.message }); console.error(`FAIL ${name}: ${error.message}`); } };
const csvCell = value => '"' + String(value).replaceAll('"', '""') + '"';
const productName = (prefix, i) => `${prefix}${String(i).padStart(2, '0')} 测试收纳品${prefix === 'A' && i === 1 ? ' <img src=x onerror="window.__recXss=1">' : ''}`;
const fixture = (prefix, count, options = {}) => [
  ['商品名称', '商品ID', '类目', '客单价', '近7天视频销量', '近7天视频销售额', '数据来源', '店铺', '是否旗舰店', '佣金率', '好评率', '近24小时销量', '前24小时销量', '统计截止时间', '商品链接'],
  ...Array.from({ length: count }, (_, index) => {
    const i = index + 1;
    return [productName(prefix, i), options.anonymous ? '' : `${prefix}-${i}`, '家居收纳', options.price || 10 + i, 1000 - i * 10, 100000 - i * 1000, '抖音电商罗盘', `${prefix}测试店`, i === 2 ? '是' : i === 3 ? '' : '否', '40%', '99%', 200, 50, '2026-12-02', options.url || ''];
  }),
].map(row => row.map(csvCell).join(',')).join('\n');
const cards = () => page.locator('.rec-product-grid .rec-product');
const pool = () => page.locator('.rec-pool-list .rec-pool-item');
const generate = () => page.getByRole('button', { name: '生成今日推荐', exact: true }).click();
let importNumber = 0;
async function importCsv(prefix, count, first = false, options = {}) {
  const filename = `${prefix}-${++importNumber}-fixture.csv`;
  if (first) await generate(); else await page.getByRole('button', { name: '数据与采集', exact: true }).click();
  await page.locator('#workbench-data-dialog').waitFor({ state: 'visible' });
  await page.locator('#data-source-csv').click();
  await page.locator('#file').setInputFiles({ name: filename, mimeType: 'text/csv', buffer: Buffer.from(fixture(prefix, count, options)) });
  await page.locator('.rec-source-bar').filter({ hasText: filename }).waitFor();
  if (await page.locator('#workbench-data-dialog').isVisible()) await page.getByRole('button', { name: '返回推荐', exact: true }).click();
  if (!first) await generate();
  await cards().first().waitFor();
}
try {
  await page.goto(base.href, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '今天，发现值得做的商品。', exact: true }).waitFor();
  await check('new browser starts without candidates or saved selections', async () => { assert.equal(await cards().count(), 0); assert.equal(await pool().count(), 0); });
  await page.getByRole('button', { name: /^报告记录/ }).click();
  await check('new browser has no fabricated report history', async () => assert.match(await page.locator('.rec-report-history').innerText(), /暂无已保存的报告/));
  await page.getByRole('button', { name: '关闭报告', exact: true }).click();
  await importCsv('A', 12, true);
  await check('empty workspace → real CSV import → automatic first recommendation', async () => assert.equal(await cards().count(), 6));
  const firstBatch = await cards().locator('h3').allTextContents();
  await check('CSV HTML is text, not executable markup', async () => { assert.equal(await page.locator('.rec-product h3 img').count(), 0); assert.equal(await page.evaluate(() => window.__recXss), undefined); });
  await page.getByRole('button', { name: '参考本批，加入小盘', exact: true }).click();
  await check('reference adds exactly one batch', async () => assert.equal(await pool().count(), 6));
  await page.getByRole('button', { name: '参考本批，加入小盘', exact: true }).click();
  await check('repeated reference does not duplicate products', async () => assert.equal(await pool().count(), 6));
  await page.screenshot({ path: path.join(artifacts, 'desktop-1440.png'), fullPage: true });

  // Save actual supplementary evidence after selection; it should reach a newly generated report.
  await page.locator('.rec-pool-product').first().click();
  await page.getByRole('button', { name: '核实同款与选品证据', exact: true }).click();
  await page.locator('#v03-sellingPoints').fill('E2E新增卖点证据：已核对规格与包装');
  await page.locator('#v03-save-evidence').click();
  await page.locator('#v03-close').click();
  await page.getByRole('button', { name: '关闭单品详情', exact: true }).click();
  await page.getByRole('button', { name: '生成详细选品报告', exact: true }).click();
  await page.locator('.rec-report-dialog').waitFor({ state: 'visible' });
  await check('new report contains evidence saved after product selection', async () => assert.match(await page.locator('.rec-report-content').innerText(), /E2E新增卖点证据/));
  await check('generated report preserves selected names and renders safe Markdown', async () => { const text = await page.locator('.rec-report-content').innerText(); assert.ok(text.includes(firstBatch[0])); assert.equal(await page.locator('.rec-report-content img').count(), 0); });
  await page.getByRole('button', { name: '保存报告', exact: true }).click();
  await check('report save is confirmed inside visible dialog', async () => assert.match(await page.locator('.rec-report-dialog').innerText(), /报告已保存/));
  await page.getByRole('button', { name: '关闭报告', exact: true }).click();

  await page.getByRole('button', { name: '不参考，换一批', exact: true }).click();
  const secondBatch = await cards().locator('h3').allTextContents();
  await check('next batch has no repeats and keeps pool unchanged', async () => { assert.equal(secondBatch.length, 6); assert.equal(secondBatch.filter(name => firstBatch.includes(name)).length, 0); assert.equal(await pool().count(), 6); });
  await page.getByRole('button', { name: '不参考，换一批', exact: true }).click();
  await check('exhausted candidates are not recycled into a new batch', async () => assert.equal(await cards().count(), 0));

  await generate();
  await page.getByLabel('最低客单价', { exact: true }).fill('18');
  await check('changed conditions cannot add stale recommendations', async () => assert.equal(await page.getByRole('button', { name: '参考本批，加入小盘', exact: true }).isDisabled(), true));
  await page.getByLabel('最低客单价', { exact: true }).fill('');
  await page.getByRole('button', { name: '更多条件', exact: true }).click();
  await page.getByLabel('排除品牌旗舰店商品', { exact: true }).check();
  await generate();
  await check('flagship filter excludes known flagship and retains unknown', async () => { const names = await cards().locator('h3').allTextContents(); assert.ok(!names.includes(productName('A', 2))); assert.ok(names.includes(productName('A', 3))); });
  await page.getByLabel('参考统计窗口', { exact: true }).selectOption('day');
  await generate();
  await check('switching to an absent window does not reuse seven-day GMV', async () => assert.match(await cards().first().locator('.rec-reason').innerText(), /缺少GMV/));
  await page.getByLabel('参考统计窗口', { exact: true }).selectOption('week');
  await generate();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(artifacts, 'mobile-390.png'), fullPage: true });
  await check('mobile content stays within viewport width', async () => { const sizes = await page.evaluate(() => ({ width: innerWidth, content: document.documentElement.scrollWidth, overflow: [...document.querySelectorAll('body *')].filter(el => { const r=el.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > innerWidth+1); }).map(el=>({tag:el.tagName,class:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right,text:el.textContent.slice(0,80)})).slice(0,15) })); assert.ok(sizes.content <= sizes.width + 2, JSON.stringify(sizes)); });
  await page.setViewportSize({ width: 1440, height: 1000 });

  while (await pool().count()) await pool().first().getByRole('button', { name: /^移出小盘 / }).click();
  await importCsv('B', 3);
  await page.getByRole('button', { name: '参考本批，加入小盘', exact: true }).click();
  await page.getByRole('button', { name: /^报告记录/ }).click();
  await page.locator('.rec-report-history button').first().click();
  await check('historical report follow-up stays bound to its original product snapshot', async () => {
    const body = await page.locator('.rec-report-content').innerText();
    const actions = await page.locator('.rec-report-followup').innerText();
    assert.ok(body.includes(firstBatch[0])); assert.ok(actions.includes(firstBatch[0]));
    assert.ok(!actions.includes(productName('B', 1)));
  });
  await page.locator('.rec-report-followup').getByRole('button', { name: '客户报价', exact: true }).first().click();
  await check('old report cannot quote a different currently loaded product', async () => { assert.equal(await page.locator('#v03-dialog').isVisible(), false); assert.match(await page.locator('.rec-report-dialog').innerText(), /当前数据中已无此商品/); });
  await page.getByRole('button', { name: '关闭报告', exact: true }).click();
  await page.getByRole('button', { name: '生成详细选品报告', exact: true }).click();
  await page.locator('.rec-report-followup').getByRole('button', { name: '客户报价', exact: true }).first().click();
  await check('current report quote opens the correct product and quote section', async () => { assert.match(await page.locator('#v03-title').innerText(), /^v0.3 · B01/); assert.equal(await page.locator('#v03-quote').isVisible(), true); });
  await page.locator('#v03-close').click();
  await page.getByRole('button', { name: '关闭报告', exact: true }).click();

  // No stable product ID: two imports are two unknown identities, even when
  // name/store/row number are identical. Save evidence through the real form.
  while (await pool().count()) await pool().first().getByRole('button', { name: /^移出小盘 / }).click();
  await importCsv('N', 1, false, { anonymous: true });
  await page.getByRole('button', { name: '参考本批，加入小盘', exact: true }).click();
  await page.locator('.rec-pool-product').first().click();
  await page.getByRole('button', { name: '核实同款与选品证据', exact: true }).click();
  await page.locator('#v03-sellingPoints').fill('仅属于第一次匿名导入的人工证据');
  await page.locator('#v03-save-evidence').click();
  await page.locator('#v03-close').click();
  await page.getByRole('button', { name: '关闭单品详情', exact: true }).click();
  await page.getByRole('button', { name: '生成详细选品报告', exact: true }).click();
  await page.getByRole('button', { name: '保存报告', exact: true }).click();
  await page.getByRole('button', { name: '关闭报告', exact: true }).click();
  await importCsv('N', 1, false, { anonymous: true });
  await page.getByRole('button', { name: '参考本批，加入小盘', exact: true }).click();
  await check('anonymous rows from separate imports do not merge in pool', async () => assert.equal(await pool().count(), 2));
  await cards().first().getByRole('button', { name: '查看单品', exact: true }).click();
  await page.getByRole('button', { name: '核实同款与选品证据', exact: true }).click();
  await check('anonymous second import never inherits first import evidence', async () => assert.equal(await page.locator('#v03-sellingPoints').inputValue(), ''));
  await page.locator('#v03-close').click();
  await page.getByRole('button', { name: '关闭单品详情', exact: true }).click();
  await page.getByRole('button', { name: /^报告记录/ }).click();
  await page.locator('.rec-report-history button').first().click();
  await page.locator('.rec-report-followup').getByRole('button', { name: '客户报价', exact: true }).first().click();
  await check('historical anonymous report cannot bind a later same-name import', async () => { assert.equal(await page.locator('#v03-dialog').isVisible(), false); assert.match(await page.locator('.rec-report-dialog').innerText(), /当前数据中已无此商品/); });
  if (await page.locator('#v03-dialog').isVisible()) await page.locator('#v03-close').click();
  await page.getByRole('button', { name: '关闭报告', exact: true }).click();

  await page.reload({ waitUntil: 'networkidle' });
  await check('refresh preserves saved pool without requiring an active dataset', async () => assert.equal(await pool().count(), 2));
  await page.getByRole('button', { name: /^报告记录/ }).click();
  await check('refresh preserves saved report history', async () => assert.equal(await page.locator('.rec-report-history button').count(), 2));
  await page.getByRole('button', { name: '关闭报告', exact: true }).click();
  await importCsv('R', 1, true, { price: '11-15' });
  await page.getByRole('button', { name: '更多条件', exact: true }).click();
  await check('default price range option is enabled', async () => assert.equal(await page.getByLabel('纳入完整落在价格范围内的区间价', { exact: true }).isChecked(), true));
  await page.getByLabel('最低客单价', { exact: true }).fill('10');
  await page.getByLabel('最高客单价', { exact: true }).fill('20');
  await generate();
  await check('observed price ranges inside selected bounds remain candidates', async () => { assert.equal(await cards().count(), 1); assert.match(await cards().first().innerText(), /11–15 元/); });
  await importCsv('U', 1, false, { anonymous: true, url: '暂无' });
  await cards().first().getByRole('button', { name: '查看单品', exact: true }).click();
  await page.getByRole('button', { name: '核实同款与选品证据', exact: true }).click();
  await page.locator('#v03-sellingPoints').fill('无效链接第一批的证据，不属于后续导入');
  await page.locator('#v03-save-evidence').click();
  await page.locator('#v03-close').click();
  await page.getByRole('button', { name: '关闭单品详情', exact: true }).click();
  await importCsv('U', 1, false, { anonymous: true, url: '暂无' });
  await cards().first().getByRole('button', { name: '查看单品', exact: true }).click();
  await page.getByRole('button', { name: '核实同款与选品证据', exact: true }).click();
  await check('invalid nonempty URL never becomes a cross-import product identity', async () => assert.equal(await page.locator('#v03-sellingPoints').inputValue(), ''));
  await page.locator('#v03-close').click();
  await page.getByRole('button', { name: '关闭单品详情', exact: true }).click();
  await check('no unhandled application runtime errors', async () => assert.deepEqual(errors, []));
} catch (error) {
  results.push({ name: 'flow execution', passed: false, error: error.stack });
  console.error(error);
  await page.screenshot({ path: path.join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
} finally {
  await fs.writeFile(path.join(artifacts, 'results.json'), JSON.stringify({ results, errors, artifacts }, null, 2));
  await browser.close();
  console.log(`Artifacts: ${artifacts}`);
}
if (results.some(result => !result.passed)) process.exitCode = 1;
