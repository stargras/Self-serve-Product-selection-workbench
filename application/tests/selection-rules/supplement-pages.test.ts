import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  serviceSupportsStartPage,
  validatePageRange,
  type HealthResponse,
} from '../../client/src/pages/selection-workbench/collector/collector-types.ts';
import {
  evaluateCompareEntry,
  fieldCoverage,
  mergeSupplement,
  type PriceCompareEntry,
  type SupplementEntry,
} from '../../client/src/pages/selection-workbench/supplement.ts';

test('罗盘页码范围 1–20 校验：合法、越界、起始大于结束', () => {
  assert.equal(validatePageRange(1, 1).ok, true);
  assert.equal(validatePageRange(3, 20).ok, true);
  assert.equal(validatePageRange(1, 20).ok, true);
  assert.equal(validatePageRange(1, 21).ok, false);
  assert.equal(validatePageRange(0, 5).ok, false);
  assert.equal(validatePageRange(5, 3).ok, false);
});

test('运行时能力协商：旧服务无 capabilities 拦截起始页>1，新服务按能力放行', () => {
  // 旧服务：health 不含 capabilities。
  assert.equal(serviceSupportsStartPage(null, 3), false);
  const legacyHealth: HealthResponse = { version: 1, platform: 'mac', accounts: [] };
  assert.equal(serviceSupportsStartPage(legacyHealth, 1), false);
  assert.equal(serviceSupportsStartPage(legacyHealth, 3), false);
  // 新服务：声明支持 1–20。
  const upgraded: HealthResponse = {
    version: 1,
    platform: 'mac',
    capabilities: { pageRange: { supported: true, minPage: 1, maxPage: 20 } },
    accounts: [],
  };
  assert.equal(serviceSupportsStartPage(upgraded, 1), true);
  assert.equal(serviceSupportsStartPage(upgraded, 3), true);
  assert.equal(serviceSupportsStartPage(upgraded, 20), true);
  // 能力声明不支持时仍拦截。
  const disabled: HealthResponse = {
    version: 1,
    platform: 'mac',
    capabilities: { pageRange: { supported: false, minPage: 1, maxPage: 20 } },
    accounts: [],
  };
  assert.equal(serviceSupportsStartPage(disabled, 3), false);
});

test('同产品 ID 补数不丢、冲突可见、缺值不覆盖、匹配不到计数', () => {
  const rows: Record<string, unknown>[] = [
    { productId: 'A', url: 'u1', name: '甲', commissionRaw: '' },
    { productId: 'B', url: 'u2', name: '乙', commissionRaw: '30%' },
  ];
  const entries: SupplementEntry[] = [
    { productId: 'A', commissionRaw: '40%', source: '百应补录' },
    { productId: 'B', commissionRaw: '55%', source: '百应补录' },
    { productId: 'A', positiveRateRaw: '', source: '空值补录' },
    { productId: 'Z', commissionRaw: '35%', source: '无匹配' },
  ];
  const result = mergeSupplement(rows, entries);
  assert.equal(result.rows[0].commissionRaw, '40%');
  assert.equal(result.rows[0].commissionRawSource, '百应补录');
  assert.equal(result.mergedCount, 1);
  assert.equal(result.unmatched, 1);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].field, 'commissionRaw');
  assert.equal(result.rows[1].commissionRaw, '30%'); // 冲突保留原值。
  assert.equal(result.rows[0].positiveRateRaw, undefined); // 空值不覆盖。
});

test('同名不同规格、无共同 ID/链接不会被补数合并', () => {
  const rows2: Record<string, unknown>[] = [
    { productId: 'X1', url: 'spec-a', name: '同款' },
    { productId: 'X2', url: 'spec-b', name: '同款' },
  ];
  const result = mergeSupplement(rows2, [
    { productId: 'X1', commissionRaw: '40%', source: 's' },
  ]);
  assert.equal(result.rows.length, 2);
  assert.equal((result.rows[1] as Record<string, unknown>).commissionRaw, undefined);
});

test('三平台比价缺规格/日期/价格只标待核，不自动算价格优势', () => {
  const full: PriceCompareEntry = {
    productId: 'A',
    platform: '1688',
    price: 12,
    url: 'https://x/1',
    spec: '同款同规格',
    collectedAt: '2026-11-24',
    note: '',
  };
  assert.equal(evaluateCompareEntry(full).status, 'comparable');
  const noSpec = evaluateCompareEntry({ ...full, spec: '' });
  assert.equal(noSpec.status, 'pending');
  assert.ok(noSpec.pendingReasons.includes('缺规格，无法确认是否同款'));
  const noPrice = evaluateCompareEntry({ ...full, price: null });
  assert.equal(noPrice.status, 'pending');
  const noDate = evaluateCompareEntry({ ...full, collectedAt: '' });
  assert.equal(noDate.status, 'pending');
});

test('字段覆盖率统计必需字段缺口', () => {
  const rows = [
    { commissionRaw: '30%', positiveRateRaw: '' },
    { commissionRaw: '', positiveRateRaw: '90%' },
    { commissionRaw: '40%', positiveRateRaw: '92%' },
  ];
  const coverage = fieldCoverage(rows, [
    { key: 'commissionRaw', label: '佣金比例' },
    { key: 'positiveRateRaw', label: '好评率' },
  ]);
  assert.equal(coverage[0].filled, 2);
  assert.equal(coverage[0].rate, 2 / 3);
  assert.equal(coverage[1].filled, 2);
});
