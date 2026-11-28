import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMetricRange,
  dedupeProducts,
  detectAppliance,
  parsePercent,
  resolveSalesCaliber,
  salesRatio,
  createDefaultConfig,
} from '../../client/src/pages/selection-workbench/rules/index.ts';

const config = createDefaultConfig();

test('parsePercent 辨识百分数、小数比例与缺值，缺值不当 0', () => {
  assert.equal(parsePercent('30%', 'src')?.value, 30);
  assert.equal(parsePercent('30%', 'src')?.unit, 'percent');
  assert.equal(parsePercent('0.3', 'src')?.value, 30);
  assert.equal(parsePercent('0.3', 'src')?.unit, 'decimal');
  assert.equal(parsePercent('90', 'src')?.value, 90);
  assert.equal(parsePercent('90', 'src')?.unit, 'percent');
  assert.equal(parsePercent('0.9', 'src')?.value, 90);
  assert.equal(parsePercent('', 'src'), null);
  assert.equal(parsePercent('缺', 'src'), null);
  assert.equal(parsePercent('120%', 'src'), null);
});

test('buildMetricRange 区间中值试算并保留上下界', () => {
  const single = buildMetricRange(50, 50, '50')!;
  assert.equal(single.mid, 50);
  assert.equal(single.estimated, false);
  const range = buildMetricRange(100, 200, '100~200')!;
  assert.equal(range.mid, 150);
  assert.equal(range.lo, 100);
  assert.equal(range.hi, 200);
  assert.equal(range.estimated, true);
});

test('resolveSalesCaliber 显式 24h 优先且可比，日历今昨标未校齐，周窗口不冒充今昨', () => {
  const r24 = buildMetricRange(200, 200, '200')!;
  const rolling = resolveSalesCaliber({
    rolling24h: r24,
    rollingPrev24h: buildMetricRange(100, 100, '100'),
    calendarToday: null,
    calendarYesterday: null,
    weekVideo: null,
    source: 's',
  });
  assert.equal(rolling.caliber, 'rolling24h');
  assert.equal(rolling.today?.timeAligned, true);

  const calendar = resolveSalesCaliber({
    rolling24h: null,
    rollingPrev24h: null,
    calendarToday: r24,
    calendarYesterday: buildMetricRange(100, 100, '100'),
    weekVideo: null,
    source: 's',
  });
  assert.equal(calendar.caliber, 'calendar');
  assert.equal(calendar.today?.timeAligned, false);

  const week = resolveSalesCaliber({
    rolling24h: null,
    rollingPrev24h: null,
    calendarToday: null,
    calendarYesterday: null,
    weekVideo: buildMetricRange(1000, 2500, '1000~2500'),
    source: 's',
  });
  assert.equal(week.caliber, 'week7d');
  assert.equal(week.today, null);
  assert.equal(week.yesterday, null);
});

test('salesRatio 昨日为 0 不输出 Infinity，标记从零起量', () => {
  assert.equal(salesRatio(100, 50).ratio, 2);
  const fromZero = salesRatio(50, 0);
  assert.equal(fromZero.ratio, null);
  assert.equal(fromZero.fromZero, true);
  const bothZero = salesRatio(0, 0);
  assert.equal(bothZero.ratio, null);
  assert.equal(bothZero.fromZero, false);
});

test('detectAppliance 家电类目命中，但洗衣机专用洗衣袋不误判', () => {
  const real = detectAppliance(
    '滚筒洗衣机',
    '家用电器',
    config.shared.applianceCategories,
    config.shared.applianceWords,
  );
  assert.equal(real.isAppliance, true);
  const accessory = detectAppliance(
    '洗衣机专用洗衣袋',
    '家居收纳',
    config.shared.applianceCategories,
    config.shared.applianceWords,
  );
  assert.equal(accessory.isAppliance, false);
  assert.equal(accessory.byKeyword, true);
});

test('dedupeProducts 产品 ID 优先、链接次之，品名相似不合并，报告重复数', () => {
  const rows = [
    { productId: 'A', productUrl: 'u1', name: '同款' },
    { productId: 'A', productUrl: 'u2', name: '同款不同链接' },
    { productId: '', productUrl: 'u3', name: '仅链接1' },
    { productId: '', productUrl: 'u3', name: '仅链接2' },
    { productId: 'B', productUrl: 'u4', name: '相似品名规格一' },
    { productId: 'C', productUrl: 'u5', name: '相似品名规格二' },
  ];
  const result = dedupeProducts(rows);
  assert.equal(result.rows.length, 4);
  assert.equal(result.duplicateCount, 2);
  assert.equal(result.rows[0].productId, 'A');
  const reasons = result.groups.map((group) => group.reason).sort();
  assert.deepEqual(reasons, ['productId', 'url']);
});
