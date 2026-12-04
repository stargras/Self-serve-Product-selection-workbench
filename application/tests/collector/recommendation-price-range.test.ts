import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import { completeCollectorCsv } from '../../client/src/pages/selection-workbench/collector/collector-csv.ts';
import {
  defaultConditions,
  filterCandidates,
  metricValue,
  nextBatch,
  productKey,
  recommendationPriceRange,
  type Candidate,
  type Conditions,
} from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import { getRankProductDisplay } from '../../client/src/pages/selection-workbench/rank-product.ts';

const csv = (headers: string[], ...values: unknown[][]) => [headers, ...values].map(row => row.map(v => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(',')).join('\n');

const conditions = (overrides: Partial<Conditions> = {}): Conditions => ({ ...defaultConditions(), min: '', max: '', window: 'realtime', ...overrides });

function product(id: string, band: unknown, extra: Record<string, unknown> = {}): Candidate {
  return { row: { name: id, sourceKey: '抖音电商罗盘', productId: id, price: null, ...extra, compassWindows: { realtime: { rankProduct: { priceBand: band } } } } };
}

// 真机同型链路：采集补全 → CSV 解析 → 推荐筛选。客单价列为空，价格带只在今日实时窗口。
function realtimeBandItems(count = 200, band = '8.3–29.9') {
  const ids = Array.from({ length: count }, (_, i) => String(1000 + i));
  const result = {
    csv: csv(['商品名称', '商品ID', '客单价'], ...ids.map((id, i) => [`实时商品${i + 1}`, id, ''])),
    products: ids.map((id, i) => ({
      name: `实时商品${i + 1}`, productId: id,
      windows: { realtime: { rank: i + 1, gmv: { lo: 100, hi: 200 }, rankProduct: { priceBand: band, shopName: `店铺${i + 1}` } } },
    })),
  } as Parameters<typeof completeCollectorCsv>[0];
  return Engine.parseCSV(completeCollectorCsv(result), 'realtime-200.csv').rows.map(row => ({ row }));
}

test('真机同型：今日实时200款价格带8.3–29.9在0–1000下全部匹配且无缺价', () => {
  const items = realtimeBandItems();
  assert.equal(items.length, 200);
  assert.equal(items[0].row.price, null, '客单价列真为空，不用0或价格带冒充');
  const before = structuredClone(items);
  const filtered = filterCandidates(items, conditions({ min: '0', max: '1000' }));
  assert.equal(filtered.items.length, 200);
  assert.equal(filtered.diagnostics.missingPrice, 0);
  assert.equal(filtered.diagnostics.uncertainPrice, 0);
  assert.equal(filtered.diagnostics.priceOutOfRange, 0);
  assert.deepEqual(recommendationPriceRange(items[0].row, 'realtime'), { lo: 8.3, hi: 29.9 });
  assert.equal(getRankProductDisplay(items[0].row, 'realtime').priceBandText, '¥8.3–¥29.9');
  assert.equal(metricValue(items[0].row, 'price', 'realtime', 'exact', true), null, '价格带不写入客单价指标');
  assert.equal(filterCandidates(items, conditions({ min: '0', max: '1000', includeBand: false })).items.length, 200, '区间门槛已取消');
  assert.deepEqual(items, before, '筛选不改写原始商品');
});

test('闭区间端点相等符合；单值价格与0–0有效', () => {
  assert.deepEqual(recommendationPriceRange(product('a', '8.3–29.9').row, 'realtime'), { lo: 8.3, hi: 29.9 });
  assert.deepEqual(recommendationPriceRange(product('a', '15').row, 'realtime'), { lo: 15, hi: 15 });
  assert.deepEqual(recommendationPriceRange(product('a', 0).row, 'realtime'), { lo: 0, hi: 0 });
  const ids = (items: Candidate[]) => items.map(item => item.row.productId);
  assert.deepEqual(ids(filterCandidates([product('edge', '8.3–29.9')], conditions({ min: '8.3', max: '29.9' })).items), ['edge']);
  assert.deepEqual(ids(filterCandidates([product('zero', 0)], conditions({ min: '0', max: '0' })).items), ['zero']);
  assert.deepEqual(ids(filterCandidates([product('zero-max', '0')], conditions({ min: '0', max: '' })).items), ['zero-max']);
});

test('跨界明确未完整落入；只在区间内有交集不等于匹配', () => {
  const run = (band: unknown, overrides: Partial<Conditions> = {}) => filterCandidates([product('p', band)], conditions({ min: '8.3', max: '29.9', ...overrides }));
  const low = run('5–15');
  assert.equal(low.items.length, 0);
  assert.equal(low.diagnostics.uncertainPrice, 1, '跨下界是未完整落入，不是待确认');
  const high = run('20–40');
  assert.equal(high.diagnostics.uncertainPrice, 1);
  assert.equal(high.diagnostics.priceOutOfRange, 0);
  const above = run('30–40');
  assert.equal(above.diagnostics.priceOutOfRange, 1);
  assert.equal(above.diagnostics.uncertainPrice, 0);
  const below = run('1–2');
  assert.equal(below.diagnostics.priceOutOfRange, 1);
  const overlap = run('29–40', { min: '0', max: '30' });
  assert.equal(overlap.items.length, 0, '仅有交集不算完整落入');
  assert.equal(overlap.diagnostics.uncertainPrice, 1);
});

test('单边只比较实际填写的一端，另一端不限', () => {
  const run = (band: unknown, overrides: Partial<Conditions>) => filterCandidates([product('p', band)], conditions(overrides));
  assert.equal(run('15', { min: '9', max: '' }).items.length, 1);
  assert.equal(run('5', { min: '9', max: '' }).diagnostics.priceOutOfRange, 1);
  assert.equal(run('8.3–29.9', { min: '9', max: '' }).diagnostics.uncertainPrice, 1);
  assert.equal(run('8.3–9', { min: '', max: '10' }).items.length, 1);
  assert.equal(run('8.3–12', { min: '', max: '10' }).diagnostics.uncertainPrice, 1);
  assert.equal(run('30', { min: '', max: '10' }).diagnostics.priceOutOfRange, 1);
});

test('缺价与不可解析价格不冒充0，也不借用精确价、旧区间或其他窗口', () => {
  const bare = { name: 'bare', sourceKey: 's', productId: 'bare' };
  assert.equal(recommendationPriceRange(bare, 'realtime'), null);
  const missing = filterCandidates([{ row: bare }], conditions({ min: '0', max: '1000' }));
  assert.equal(missing.items.length, 0);
  assert.equal(missing.diagnostics.missingPrice, 1, '缺价不是0，不进入价格范围');
  const unparsed = { name: 'u', sourceKey: 's', productId: 'u', price: 15, priceBand: { lo: 10, hi: 20 }, compassPriceBand: { lo: 10, hi: 20 }, compassWindows: { realtime: { rankProduct: { priceBand: '面议' } } } };
  assert.equal(recommendationPriceRange(unparsed, 'realtime'), null, '展示存在但不可解析时不回退其他字段');
  const otherWindow = { name: 'o', sourceKey: 's', productId: 'o', price: null, compassWindows: { week: { rankProduct: { priceBand: '10-20' } } } };
  assert.equal(recommendationPriceRange(otherWindow, 'realtime'), null, '不借其他窗口冒充当前窗口');
  assert.deepEqual(recommendationPriceRange(otherWindow, 'week'), { lo: 10, hi: 20 });
});

test('当前窗口价格带优先于精确客单价；旧精确、旧区间与旧详情保持兼容', () => {
  const conflict = { name: 'c', sourceKey: 's', productId: 'c', price: 15, compassWindows: { realtime: { rankProduct: { priceBand: '30–40' } } } };
  assert.deepEqual(recommendationPriceRange(conflict, 'realtime'), { lo: 30, hi: 40 });
  const conflictFilter = filterCandidates([{ row: conflict }], conditions({ min: '10', max: '20' }));
  assert.equal(conflictFilter.items.length, 0);
  assert.equal(conflictFilter.diagnostics.priceOutOfRange, 1);
  assert.deepEqual(recommendationPriceRange({ name: 'e', sourceKey: 's', productId: 'e', price: 15 }, 'realtime'), { lo: 15, hi: 15 });
  assert.deepEqual(recommendationPriceRange({ name: 'b', sourceKey: 's', productId: 'b', price: null, priceBand: { lo: 10, hi: 20 } }, 'realtime'), { lo: 10, hi: 20 });
  assert.deepEqual(recommendationPriceRange({ name: 's', sourceKey: 's', productId: 's', price: null, priceBand: '12-18' }, 'realtime'), { lo: 12, hi: 18 });
  assert.deepEqual(recommendationPriceRange({ name: 'd', sourceKey: 's', productId: 'd', price: null, compassDetails: { basic: { status: 'ready', data: { priceBand: '8.3-29.9' } } } }, 'realtime'), { lo: 8.3, hi: 29.9 });
});

test('推荐范围不改变指标统计，换批六款末批两款且大盘用同一筛选结果', () => {
  const items = realtimeBandItems();
  const filtered = filterCandidates(items, conditions({ min: '0', max: '1000' }));
  assert.equal(filtered.items.length, 200);
  const seen: string[] = [], sizes: number[] = [];
  let batch = nextBatch(filtered.items, seen, 6);
  while (batch.length) {
    sizes.push(batch.length);
    const keys = batch.map(item => productKey(item.row));
    assert.equal(new Set(keys).size, keys.length, '同一批内不重复');
    assert.equal(keys.some(key => seen.includes(key)), false, '不重复已看批次');
    seen.push(...keys);
    batch = nextBatch(filtered.items, seen, 6);
  }
  assert.equal(sizes.length, 34);
  assert.deepEqual(sizes.slice(0, -1), Array(33).fill(6));
  assert.equal(sizes.at(-1), 2);
  assert.equal(new Set(seen).size, 200);
  assert.equal(metricValue(items[0].row, 'gmv', 'realtime')?.lo, 100);
  assert.equal(metricValue(items[0].row, 'price', 'realtime', 'exact', true), null);
  assert.equal(getRankProductDisplay(items[0].row, 'realtime').gmvText, '100–200 元');
});
