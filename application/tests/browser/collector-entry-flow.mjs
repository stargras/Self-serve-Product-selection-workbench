// Real UI/importer/adapter regression against an isolated local standalone build.
// All collection responses are synthetic Playwright fixtures; no network access
// to a local collector, real shop, Feishu account, or external service is allowed.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  FIXTURE_ENDPOINT, FIXTURE_TOKEN, fixtureHealth, fixtureCategories,
  categoriesResponse, targetCategory, fixtureCsv, fixtureCollection,
} from './fixtures/collector-ui-fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = new URL(process.env.RECOMMENDATION_BASE_URL || '');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Only an isolated local preview is allowed');
assert.notEqual(base.port, '8766', 'The preview must never be a real collector');
const artifacts = process.env.RECOMMENDATION_ARTIFACT_DIR || await fs.mkdtemp(path.join(os.tmpdir(), 'collector-entry-e2e-'));
await fs.mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '/usr/bin/chromium',
  args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
const events = [], requests = [], blockedRequests = [], errors = [], results = [];
let nextResult = fixtureCollection({ sparse: true });
let jobNumber = 0;
const jobs = new Map();
const event = (name, detail = {}) => events.push({ at: new Date().toISOString(), name, ...detail });
await context.route('**/*', async route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin === base.origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue();
  if (url.origin !== FIXTURE_ENDPOINT) {
    blockedRequests.push({ origin: url.origin, pathname: url.pathname, method: request.method() });
    return route.abort();
  }
  // Every request to this reserved .invalid origin is fulfilled here. No real
  // server exists, and no credential or account identity leaves this process.
  const headers = {
    'access-control-allow-origin': base.origin,
    'access-control-allow-headers': 'authorization,content-type,x-workbench-client',
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
  };
  const respond = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });
  if (request.method() === 'OPTIONS') return respond({});
  assert.equal(request.headers().authorization, `Bearer ${FIXTURE_TOKEN}`);
  const record = { path: url.pathname, method: request.method(), synthetic: true };
  if (url.pathname === '/api/jobs' && request.method() === 'POST') record.body = request.postDataJSON();
  requests.push(record);
  if (url.pathname === '/api/health') return respond(fixtureHealth);
  if (url.pathname === '/api/categories') return respond(categoriesResponse);
  if (url.pathname === '/api/jobs' && request.method() === 'POST') {
    const id = `synthetic-job-${++jobNumber}`;
    jobs.set(id, structuredClone(nextResult));
    return respond({ id });
  }
  const match = url.pathname.match(/^\/api\/jobs\/([^/]+)(\/result)?$/);
  if (match && jobs.has(match[1])) {
    if (request.method() === 'DELETE') return respond({ state: 'cancelled' });
    if (match[2]) return respond(jobs.get(match[1]));
    return respond({ id: match[1], state: 'completed', collected: jobs.get(match[1]).products.length, progress: { products: jobs.get(match[1]).products.length, requests: 1, page: 1, window: 'week' } });
  }
  return respond({ error: { message: 'Unknown synthetic test endpoint' } }, 404);
});
const page = await context.newPage();
page.setDefaultTimeout(12000);
page.on('pageerror', error => errors.push(error.message));
const dialog = page.locator('#workbench-data-dialog');
const cards = () => page.locator('.rec-product-grid .rec-product');
const pool = () => page.locator('.rec-pool-list .rec-pool-item');
const homeCategory = () => page.locator('.rec-filter select[aria-label="商品类目"]');
const check = async (name, fn) => {
  try { await fn(); results.push({ name, passed: true }); console.log(`PASS ${name}`); }
  catch (error) { results.push({ name, passed: false, error: error.message }); console.error(`FAIL ${name}: ${error.message}`); }
};
async function click(locator, name) { await locator.click(); event(name); }
async function openData() {
  await click(page.getByRole('button', { name: '数据与采集', exact: true }), 'open data from toolbar');
  await dialog.waitFor({ state: 'visible' });
}
async function assertNoLegacyPanels() {
  for (const selector of ['#demo', '#snapshot-load', '#enterprise-load', '#csv-paste', '#csv-paste-preview', '#data-reconcile', '#coverage-summary', '#collector-quick-potential', '#collector-quick-full', '#collector-page-start', '#collector-page-end', '#collector-connection-settings', '#collector-json', '#collector-csv', '#collector-enrich', '#wizard-top', '#wb-step-2', '#wb-step-3']) {
    assert.equal(await page.locator(selector).isVisible(), false, `${selector} must not be visible`);
  }
  assert.doesNotMatch(await dialog.innerText(), /虚构演示|粘贴 CSV|覆盖率|潜力股快捷|完整榜单|榜单起始页|榜单结束页/);
}
async function waitForImported(prefix) {
  await page.locator('.rec-source-bar').filter({ hasText: prefix }).waitFor();
  await page.waitForFunction(() => !document.getElementById('workbench-data-dialog')?.open);
}
async function importCsv(prefix, options = {}) {
  await openData();
  await click(page.locator('#data-source-csv'), 'select CSV tab');
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    click(page.locator('#upload'), 'open native CSV file chooser'),
  ]);
  await chooser.setFiles({ name: `${prefix}.csv`, mimeType: 'text/csv', buffer: Buffer.from(fixtureCsv({ prefix, ...options })) });
  event('upload synthetic CSV', { filename: `${prefix}.csv`, sparse: options.sparse === true });
  await waitForImported(prefix);
}
async function screenshot(name) { await page.screenshot({ path: path.join(artifacts, name), fullPage: true }); }
async function assertSelectedTabReadable(locator) {
  await locator.hover();
  await page.waitForTimeout(180); // Allow the existing 150 ms background transition.
  const colors = await locator.evaluate(node => {
    const style = getComputedStyle(node);
    return { color: style.color, background: style.backgroundColor };
  });
  const luminance = value => {
    const components = value.match(/[\d.]+/g).slice(0, 3).map(Number).map(channel => {
      const s = channel / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return components[0] * 0.2126 + components[1] * 0.7152 + components[2] * 0.0722;
  };
  const [light, dark] = [luminance(colors.color), luminance(colors.background)].sort((a, b) => b - a);
  assert.ok((light + 0.05) / (dark + 0.05) >= 4.5, `Selected tab hover contrast: ${JSON.stringify(colors)}`);
}

try {
  await page.goto(base.href, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '今天，发现值得做的商品。', exact: true }).waitFor();
  await check('fresh homepage has no invented category choices or products', async () => {
    assert.equal(await cards().count(), 0);
    assert.equal(await homeCategory().isDisabled(), true);
    assert.equal(await homeCategory().locator('option').count(), 1);
    assert.match(await homeCategory().innerText(), /载入数据后选择类目/);
  });

  // Deliberately never click Generate first. This catches the previous stale
  // pendingGeneration path that left the market blank after a toolbar import.
  await openData();
  await check('toolbar opens online collection directly with exactly two tabs', async () => {
    assert.deepEqual(await dialog.getByRole('tab').allTextContents(), ['在线采集', '导入 CSV']);
    assert.equal(await page.locator('#data-source-collect').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#collector-form').isVisible(), true);
    assert.equal(await page.locator('#collector-pair').isVisible(), true);
    assert.equal(await page.locator('#collector-category-group').isVisible(), true);
    assert.equal(await page.locator('#collector-start').isVisible(), true);
    assert.equal(await page.locator('#collector-start').isDisabled(), true);
    const bounds = await dialog.boundingBox();
    assert.ok(Math.abs(bounds.x + bounds.width / 2 - 720) <= 3, `Dialog horizontal center: ${JSON.stringify(bounds)}`);
    assert.ok(Math.abs(bounds.y + bounds.height / 2 - 500) <= 3, `Dialog vertical center: ${JSON.stringify(bounds)}`);
    await assertSelectedTabReadable(page.locator('#data-source-collect'));
  });
  await check('online entry contains no demo, paste, coverage, wizard, or pagination controls', assertNoLegacyPanels);
  await screenshot('online-disconnected-desktop.png');
  await click(page.locator('#data-source-csv'), 'select CSV tab before any import');
  await check('CSV tab offers one upload button and no legacy shortcuts', async () => {
    assert.equal(await page.locator('#upload').isVisible(), true);
    assert.equal(await page.locator('#collector-form').isVisible(), false);
    assert.equal(await page.locator('#data-pane-csv').getByRole('button').count(), 1);
    await assertSelectedTabReadable(page.locator('#data-source-csv'));
    await assertNoLegacyPanels();
  });
  await screenshot('csv-desktop.png');
  await click(page.locator('#data-source-collect'), 'return to online collection');

  // Connection configuration is deliberately not part of the public UI. Seed
  // only the hidden endpoint/token inputs for this synthetic network fixture;
  // the visible Refresh action still drives the real health/category adapter.
  await page.evaluate(({ endpoint, token }) => {
    for (const [id, value] of [['collector-endpoint', endpoint], ['collector-token', token]]) {
      const input = document.getElementById(id);
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, { endpoint: FIXTURE_ENDPOINT, token: FIXTURE_TOKEN });
  event('seed hidden connection settings with reserved-origin synthetic fixture');
  await click(page.locator('#collector-connect'), 'connect intercepted synthetic service');
  await page.waitForFunction(() => document.getElementById('collector-connection')?.textContent?.includes('已连接'));
  await check('synthetic service supplies shop and all top-level category groups', async () => {
    assert.match(await page.locator('#collector-account').innerText(), /模拟测试店铺/);
    const values = await page.locator('#collector-category-group option').evaluateAll(options => options.map(option => option.value));
    assert.ok(values.includes('fixture-toys'));
    assert.ok(values.includes('fixture-home'));
    assert.equal(await page.locator('#collector-category').inputValue(), '');
  });
  await page.locator('#collector-category-group').selectOption('fixture-toys');
  event('select synthetic first group containing over 250 categories');
  await check('category group is not truncated at 250 entries', async () => {
    assert.ok(await page.locator('#collector-category option').count() > 250);
    await page.locator('#collector-category').selectOption('fixture-toys/260');
    assert.equal(await page.locator('#collector-category').inputValue(), 'fixture-toys/260');
  });
  await page.locator('#collector-category-group').selectOption('fixture-home');
  await page.locator('#collector-category').selectOption(targetCategory.key);
  event('select non-toy category beyond original 250-item cutoff', { key: targetCategory.key });
  await check('switching category group clears stale toy choice and allows kitchen leaf', async () => {
    assert.equal(await page.locator('#collector-category').inputValue(), targetCategory.key);
    assert.match(await page.locator('#collector-category option:checked').innerText(), /模拟餐饮厨具/);
  });
  await click(page.locator('#collector-start'), 'collect synthetic sparse products through real adapter');
  await waitForImported('采集模拟');
  await cards().first().waitFor();
  await check('toolbar collection automatically closes dialog and fills recommendation market', async () => {
    assert.equal(await cards().count(), 3);
    assert.equal(await dialog.isVisible(), false);
    assert.match(await page.locator('.rec-notice').innerText(), /载入.*推荐已生成/);
    assert.match(await page.locator('.rec-source-bar').innerText(), new RegExp(targetCategory.label));
  });
  await check('homepage uses actual result category while preserving full collection scope', async () => {
    assert.deepEqual(await homeCategory().locator('option').evaluateAll(options => options.map(option => option.value)), ['', targetCategory.name]);
    assert.ok((await cards().locator('.rec-product-category').allTextContents()).every(text => text.includes(targetCategory.name)));
    assert.equal(requests.find(request => request.method === 'POST' && request.path === '/api/jobs').body.categoryKeys[0], targetCategory.key);
  });
  await check('missing prices and daily metrics stay visible as pending when no price filter is set', async () => {
    assert.equal(await page.getByLabel('最低客单价', { exact: true }).inputValue(), '');
    assert.equal(await page.getByLabel('最高客单价', { exact: true }).inputValue(), '');
    assert.match(await cards().first().innerText(), /待核|缺少/);
    assert.match(await cards().first().locator('.rec-reason').innerText(), /缺少GMV.*待核/);
  });
  await check('collection uses the fixed requested range without exposed page controls', async () => {
    const request = requests.find(request => request.method === 'POST' && request.path === '/api/jobs').body;
    assert.equal(request.maxPages, 20);
    assert.equal(Object.hasOwn(request, 'startPage'), false);
  });
  await screenshot('collected-sparse-recommendations-desktop.png');
  await click(page.getByRole('button', { name: '参考本批，加入小盘', exact: true }), 'preserve selected products in pool');
  await homeCategory().selectOption(targetCategory.name);
  await click(page.getByRole('button', { name: '生成今日推荐', exact: true }), 'apply previous category before replacement import');

  await importCsv('CSV另类目模拟', { count: 2, category: '模拟服饰配件' });
  await cards().first().waitFor();
  await check('CSV toolbar upload auto-generates and clears an obsolete category filter', async () => {
    assert.equal(await cards().count(), 2);
    assert.ok((await cards().locator('h3').allTextContents()).every(name => name.startsWith('CSV另类目模拟')));
    assert.equal(await homeCategory().inputValue(), '');
    assert.deepEqual(await homeCategory().locator('option').evaluateAll(options => options.map(option => option.value)), ['', '模拟服饰配件']);
    assert.match(await page.locator('.rec-notice').innerText(), /新数据不含“模拟餐饮厨具”，已切换为本批全部类目/);
  });
  await check('new data preserves the selected product pool and does not reuse collection provenance', async () => {
    assert.equal(await pool().count(), 3);
    assert.doesNotMatch(await page.locator('.rec-source-bar').innerText(), /采集范围：/);
  });

  await page.getByLabel('最低客单价', { exact: true }).fill('30');
  await page.getByLabel('最高客单价', { exact: true }).fill('50');
  await importCsv('CSV缺价模拟', { count: 2, category: '模拟服饰配件', sparse: true });
  await check('explicit price conditions never silently loosen after a missing-price import', async () => {
    assert.equal(await cards().count(), 0);
    assert.equal(await page.getByLabel('最低客单价', { exact: true }).inputValue(), '30');
    assert.equal(await page.getByLabel('最高客单价', { exact: true }).inputValue(), '50');
    assert.match(await page.locator('#recommendation-market .rec-empty').innerText(), /本批已载入 2 条商品.*2 款缺少所选价格/s);
    assert.equal(await page.getByRole('button', { name: '清除价格条件并重新生成', exact: true }).isVisible(), true);
  });
  await screenshot('missing-price-explanation-desktop.png');
  await click(page.getByRole('button', { name: '清除价格条件并重新生成', exact: true }), 'explicitly clear price conditions');
  await cards().first().waitFor();
  await check('explicit clear-price action restores pending products', async () => {
    assert.equal(await cards().count(), 2);
    assert.equal(await page.getByLabel('最低客单价', { exact: true }).inputValue(), '');
    assert.equal(await page.getByLabel('最高客单价', { exact: true }).inputValue(), '');
  });

  nextResult = fixtureCollection({ prefix: '空采集模拟', empty: true });
  await openData();
  await click(page.locator('#data-source-collect'), 'open collector for empty-result regression');
  await page.locator('#collector-category-group').selectOption('fixture-home');
  await page.locator('#collector-category').selectOption(targetCategory.key);
  await click(page.locator('#collector-start'), 'collect an intercepted empty result');
  await page.waitForFunction(() => document.getElementById('collector-progress')?.textContent?.includes('没有可用商品'));
  await check('empty collection remains actionable and preserves the existing recommendations', async () => {
    assert.equal(await dialog.isVisible(), true);
    assert.equal(await cards().count(), 2);
    assert.ok((await cards().locator('h3').allTextContents()).every(name => name.startsWith('CSV缺价模拟')));
    assert.match(await page.locator('#collector-progress').innerText(), /保留.*原数据|原数据.*保留/);
    assert.equal(await page.locator('#collector-start').isDisabled(), false);
  });
  await click(dialog.getByRole('button', { name: '返回推荐', exact: true }), 'close failed collection and return to existing results');

  await page.setViewportSize({ width: 390, height: 844 });
  await openData();
  await check('mobile collection dialog has no horizontal overflow and keeps controls reachable', async () => {
    await assertNoLegacyPanels();
    await page.locator('#collector-start').scrollIntoViewIfNeeded();
    const bounds = await dialog.boundingBox();
    assert.ok(bounds && bounds.x >= -1 && bounds.x + bounds.width <= 391, JSON.stringify(bounds));
    const overflow = await dialog.evaluate(node => ({ client: node.clientWidth, scroll: node.scrollWidth }));
    assert.ok(overflow.scroll <= overflow.client + 2, JSON.stringify(overflow));
    assert.equal(await page.locator('#collector-start').isVisible(), true);
  });
  await screenshot('online-mobile.png');
  await click(page.locator('#data-source-csv'), 'switch to CSV on mobile');
  await check('mobile CSV tab keeps its single upload control accessible', async () => {
    await assertNoLegacyPanels();
    assert.equal(await page.locator('#upload').isVisible(), true);
    assert.equal(await page.locator('#data-pane-csv').getByRole('button').count(), 1);
    assert.doesNotMatch(await dialog.innerText(), /没有可用商品|工作台原数据已保留/);
    await assertSelectedTabReadable(page.locator('#data-source-csv'));
  });
  await screenshot('csv-mobile.png');
  await check('no unhandled application runtime errors', async () => assert.deepEqual(errors, []));
  await check('all collector traffic was fulfilled by synthetic reserved-origin fixtures', async () => {
    assert.equal(jobNumber, 2);
    assert.ok(requests.length > 0);
    assert.equal(blockedRequests.some(request => request.origin.includes(':8766')), false);
    assert.equal(blockedRequests.some(request => request.origin.includes('accounts.feishu.cn')), false);
  });
} catch (error) {
  results.push({ name: 'flow execution', passed: false, error: error.stack });
  console.error(error);
  await screenshot('failure.png').catch(() => {});
} finally {
  const summary = {
    localPreviewOnly: true,
    collectionData: 'synthetic Playwright fixtures; no real collector/account/authentication',
    base: base.href,
    categoryFixtureCount: fixtureCategories.length,
    results, errors, events, requests, blockedRequests,
    passed: results.filter(result => result.passed).length,
    failed: results.filter(result => !result.passed).length,
    artifacts,
  };
  await fs.writeFile(path.join(artifacts, 'results.json'), JSON.stringify(summary, null, 2));
  await browser.close();
  console.log(`Artifacts: ${artifacts}`);
}
if (results.some(result => !result.passed)) process.exitCode = 1;
