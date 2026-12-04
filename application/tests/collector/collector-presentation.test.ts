import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import { initCollector } from '../../client/src/pages/selection-workbench/collector/collector-adapter.ts';
import { clearCollectorSession } from '../../client/src/pages/selection-workbench/collector/collector-session.ts';
import { automaticCollectionRange, categoryChoices, categoryGroups, collectionScopeNote, fillMissingCollectionCategory } from '../../client/src/pages/selection-workbench/collector/collector-presentation.ts';

// Preserve the platform's real hierarchy shape; the long toy branch is synthetic.
const categories = [
  { key: '2', name: '玩具乐器', label: '玩具乐器 / 全部', industryId: '2', categoryId: '0', path: ['玩具乐器'] },
  ...Array.from({ length: 300 }, (_, i) => ({ key: `2/${1000 + i}`, name: `测试玩具${i}`, label: `玩具乐器 / 测试玩具${i}`, industryId: '2', categoryId: `${1000 + i},0`, path: [`测试玩具${i}`] })),
  { key: '7', name: '智能家居', label: '智能家居 / 全部', industryId: '7', categoryId: '0', path: ['智能家居'] },
  { key: '7/1000009092', name: '餐饮厨具', label: '智能家居 / 餐饮厨具', industryId: '7', categoryId: '1000009092,0', path: ['餐饮厨具'] },
  { key: '7/1000004471', name: '家具', label: '智能家居 / 家具', industryId: '7', categoryId: '1000004471,0', path: ['家具'] },
  { key: '7/1000004471/42', name: '电脑桌/书桌', label: '智能家居 / 家具 / 电脑桌/书桌', industryId: '7', categoryId: '1000004471,42,0', path: ['家具', '电脑桌/书桌'] },
];

test('all real root groups remain available after a long first branch; no initial category is chosen', () => {
  assert.deepEqual(categoryGroups(categories).map(group => [group.key, group.label]), [['2', '玩具乐器'], ['7', '智能家居']]);
  assert.deepEqual(categoryChoices(categories, '', ''), { choices: [], selected: '' });
  assert.equal(categoryChoices(categories, '2', '').choices.length, 301);
  const home = categoryChoices(categories, '7', '');
  assert.equal(home.selected, '');
  assert.ok(home.choices.some(item => item.key === '7/1000009092'));
});

test('category paths preserve IDs and names containing slash; searching does not retain an unrelated choice', () => {
  const search = categoryChoices(categories, '', '电脑桌/书桌', '2/1000');
  assert.equal(search.selected, '');
  assert.deepEqual(search.choices.map(item => [item.key, item.label]), [['7/1000004471/42', '智能家居 › 家具 › 电脑桌/书桌']]);
  assert.equal(categoryChoices(categories, '7', '', '7/1000004471').selected, '7/1000004471');
  assert.equal(categoryChoices(categories, '2', '', '7/1000004471').selected, '');
});

test('automatic collection uses the compatible first-result contract with the existing bounded limit', () => {
  assert.deepEqual(automaticCollectionRange(), { maxPages: 20 });
  assert.equal('startPage' in automaticCollectionRange(), false);
});

test('coverage text never treats completion or bounded=false alone as a complete ranking', () => {
  assert.match(collectionScopeNote({ complete: true, bounded: false }), /尚未确认/);
  assert.match(collectionScopeNote({ complete: true, bounded: true, reports: [{ stopReason: 'range_end' }] }), /范围上限/);
  assert.match(collectionScopeNote({ complete: true, bounded: true, reports: [{ stopReason: 'duplicate_or_empty' }] }), /重复或为空/);
  assert.match(collectionScopeNote({ complete: true, reports: [{ stopReason: 'rank_exhausted', startPage: 1, fullRankCovered: true }] }), /可返回榜单已采集完毕/);
  assert.match(collectionScopeNote({ complete: false, reports: [{ fullRankCovered: true }] }), /未完整完成/);
  assert.match(collectionScopeNote({ complete: true, bounded: true, reports: [{ fullRankCovered: true }] }), /范围上限/);
});

test('only missing CSV categories receive the selected real path; existing leaf categories remain unchanged', () => {
  const source = '商品名称,商品ID,商品类目\nA,1,\nB,2,餐饮厨具';
  const out = fillMissingCollectionCategory(source, '智能家居 / 餐饮厨具');
  assert.deepEqual(Engine.parseCSV(out, 'fixture').rows.map(row => row.category), ['智能家居 / 餐饮厨具', '餐饮厨具']);
  assert.equal(fillMissingCollectionCategory(out, '其他路径'), out);
  assert.equal(Engine.parseCSV(fillMissingCollectionCategory('商品名称,商品ID\nC,3', '真实目录 / 细类'), 'fixture').rows[0].category, '真实目录 / 细类');
  assert.equal(fillMissingCollectionCategory('商品名称,商品 类目\nD,既有类目', '其他路径'), '商品名称,商品 类目\nD,既有类目');
});

function makeFakeElement() {
  const handlers = new Map<string, (event: any) => void>();
  return {
    value: '', textContent: '', checked: false, disabled: false, hidden: false, dataset: {}, children: [] as any[],
    addEventListener(type: string, handler: (event: any) => void) { handlers.set(type, handler); },
    removeEventListener(type: string) { handlers.delete(type); },
    dispatch(type: string) { handlers.get(type)?.({ preventDefault() {} }); },
    replaceChildren(...nodes: any[]) {
      this.children = nodes;
      this.value = nodes[0]?.value ?? '';
    },
    setAttribute() {}, removeAttribute() {}, focus() {}, click() {}, checkValidity() { return true; },
  };
}

function makeHarness() {
  const sources = ['CollectorPanel.tsx', 'SelectionWorkbench.tsx'].map(file => readFileSync(new URL(`../../client/src/pages/selection-workbench/${file}`, import.meta.url), 'utf8'));
  const elements = new Map<string, any>();
  for (const source of sources) for (const match of source.matchAll(/\bid="([^"]+)"/g)) {
    elements.set(match[1], makeFakeElement());
  }
  const windows = [{ value: 'week', checked: true, removeAttribute() {}, setAttribute() {}, focus() {} }];
  let adapter: any;
  const requests: Array<{ url: string; body?: any }> = [];
  const savedKeys = ['window', 'document', 'Option', 'fetch', 'location', 'WorkbenchData'];
  const saved = new Map(savedKeys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperties(globalThis, {
    window: { configurable: true, writable: true, value: globalThis },
    location: { configurable: true, writable: true, value: { origin: 'https://fixture.example', href: 'https://fixture.example/app/app_1/workbench' } },
    WorkbenchData: { configurable: true, writable: true, value: { register(value: any) { adapter = value; return () => { adapter = null; }; } } },
    document: { configurable: true, writable: true, value: {
      getElementById: (id: string) => elements.get(id) ?? null,
      querySelectorAll: () => windows,
    } },
    Option: { configurable: true, writable: true, value: class { text: string; value: string; constructor(text: string, value: string) { this.text = text; this.value = value; } } },
    fetch: { configurable: true, writable: true, value: async (url: string, init?: RequestInit) => {
      requests.push({ url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      let body: any;
      if (url.endsWith('/api/status')) body = { service: 'selection-compass-collector', version: 1 };
      else if (url.endsWith('/api/health')) body = { version: 1, platform: 'mac', accounts: [{ id: 'fixture', name: '测试店', ready: true }] };
      else if (url.endsWith('/api/categories')) body = { version: 1, categories };
      else if (url.endsWith('/api/jobs')) body = { id: 'job' };
      else if (url.endsWith('/api/jobs/job')) body = { state: 'completed', progress: { products: 1, category: '餐饮厨具', window: 'week', page: 20, requests: 20 } };
      else if (url.endsWith('/api/jobs/job/result')) body = { version: 1, name: '模拟采集', csv: '商品名称,商品ID\n测试品,1', products: [{ productId: '1' }], metadata: { complete: true, bounded: true, date: '2026-12-03', finishedAt: '2026-12-03T10:00:00Z', reports: [{ stopReason: 'range_end' }] } };
      else if (url.includes('/api/shop-browser/')) return new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 });
      else throw new Error('Unexpected local fixture request');
      return new Response(JSON.stringify(body), { status: 200 });
    } },
  });
  elements.get('collector-platform').value = 'mac';
  elements.get('collector-endpoint').value = 'http://127.0.0.1:8766';
  elements.get('collector-token').value = 'synthetic-local-test-token';
  elements.get('collector-detail-limit').value = '20';
  clearCollectorSession();
  const destroy = initCollector();
  return {
    elements, requests, get adapter() { return adapter; },
    async connect() {
      elements.get('collector-connect').dispatch('click');
      for (let i = 0; i < 60 && !adapter; i++) await new Promise(resolve => setImmediate(resolve));
      assert.ok(adapter, `The real adapter must register after fixture health/categories（连接文案：${elements.get('collector-connection')?.textContent || '空'}）`);
    },
    close() {
      destroy();
      clearCollectorSession();
      for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as any)[key]; }
    },
  };
}

test('real collector initializes against the current JSX without removed controls and requires an explicit category', async () => {
  const h = makeHarness();
  try {
    await h.connect();
    assert.equal(h.elements.has('collector-page-start'), false);
    assert.equal(h.elements.has('collector-quick-full'), false);
    assert.equal(h.elements.get('collector-category').value, '');
    assert.deepEqual(h.elements.get('collector-category-group').children.map((option: any) => option.value), ['', '2', '7']);
    await assert.rejects(h.adapter.load({}), /商品类目/);
    assert.equal(h.requests.some(request => request.url.endsWith('/api/jobs')), false);
  } finally { h.close(); }
});

test('real collector submits selected platform ID, automatic range, and returns truthful scope with missing categories filled', async () => {
  const h = makeHarness();
  try {
    await h.connect();
    h.elements.get('collector-category-group').value = '7';
    h.elements.get('collector-category-group').dispatch('change');
    assert.equal(h.elements.get('collector-category').value, '');
    h.elements.get('collector-category').value = '7/1000009092';
    const result = await h.adapter.load({});
    const post = h.requests.find(request => request.url.endsWith('/api/jobs'))!.body;
    assert.deepEqual(post.categoryKeys, ['7/1000009092']);
    assert.equal(post.maxPages, 20);
    assert.equal('startPage' in post, false);
    assert.equal(result.collection.categoryLabel, '智能家居 / 餐饮厨具');
    assert.deepEqual(result.collection.windows, ['week']);
    assert.match(result.collection.scopeNote, /范围上限/);
    assert.equal(Engine.parseCSV(result.csv, result.name).rows[0].category, '智能家居 / 餐饮厨具');
    assert.doesNotMatch(h.elements.get('collector-progress').textContent, /第\s*\d+\s*页|次请求/);
  } finally { h.close(); }
});
