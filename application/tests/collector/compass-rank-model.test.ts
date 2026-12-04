import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  availableCompassRankWindows,
  buildCompassRankRows,
  compassRankCategories,
  defaultCompassRankWindow,
  summarizeCompassRank,
  type CompassRankSourceRow,
} from '../../client/src/pages/selection-workbench/compass-rank-model.ts';

const rows: CompassRankSourceRow[] = [
  { name: '乙商品', category: '工具', productId: '90071992547409931234', compassWindows: { realtime: { rank: 2 }, day: { rank: 3 } } },
  { name: '甲商品', category: '家居', compassWindows: { realtime: { rank: 1 } } },
  { name: '同榜商品', category: '工具', compassWindows: { realtime: { rank: 2 } } },
  { name: '缺排名商品', compassWindows: { realtime: { rankChange: 4 } } },
  { name: '未知商品', compassRankRaw: { rank: 1, gmv: '25,000–50,000元' }, compassRankBindingIssue: '未提供窗口' },
];

test('按真实排名稳定排序，缺排名末尾，不修改原批次顺序或补造名次', () => {
  const result = buildCompassRankRows(rows, 'realtime');
  assert.deepEqual(result.map((entry) => entry.name), ['甲商品', '乙商品', '同榜商品', '缺排名商品']);
  assert.equal(result[3].display.rank, null);
  assert.equal(rows[0].name, '乙商品');
  assert.equal(result[1].display.productId, '90071992547409931234');
});

test('真实窗口不借值，默认只认已提供窗口，窗口切换不改变输入', () => {
  assert.deepEqual(availableCompassRankWindows(rows), ['realtime', 'day']);
  assert.equal(defaultCompassRankWindow(rows), 'realtime');
  assert.equal(buildCompassRankRows(rows, 'week').length, 0);
  assert.equal(buildCompassRankRows(rows, 'day')[0].display.rank, 3);
});

test('商品名搜索与真实类目精确过滤，清除恢复全部有效窗口行', () => {
  assert.deepEqual(compassRankCategories(rows), ['工具', '家居']);
  assert.equal(buildCompassRankRows(rows, 'realtime', '乙')[0].name, '乙商品');
  assert.equal(buildCompassRankRows(rows, 'realtime', '', '工具').length, 2);
  assert.equal(buildCompassRankRows(rows, 'realtime', '', '工').length, 0);
  assert.equal(buildCompassRankRows(rows, 'realtime').length, 4);
});

test('未绑定原文单独可读且不混入四窗口排名，不凭原排名排序未知窗口', () => {
  const result = buildCompassRankRows(rows, 'unbound');
  assert.equal(result.length, 1);
  assert.equal(result[0].display.period.label, '窗口未提供');
  assert.match(result[0].display.gmvText, /25,000–50,000/);
  assert.equal(result[0].bindingIssue, '未提供窗口');
});

test('批次更新根据新窗口计算，空批次不造数据', () => {
  assert.equal(defaultCompassRankWindow([{ compassWindows: { month: { rank: 1 } } }]), 'month');
  assert.equal(defaultCompassRankWindow([]), 'unbound');
  assert.deepEqual(buildCompassRankRows([], 'unbound'), []);
});

test('统计日期不一致不以首条代表全部，缺日期明确标注', () => {
  const batch: CompassRankSourceRow[] = [
    { name: '甲', compassWindows: { day: { rank: 1, window: { label: '昨日', begin: '2026-12-03', end: '2026-12-03' } } } },
    { name: '乙', compassWindows: { day: { rank: 2, window: { label: '昨日', begin: '2026-12-02', end: '2026-12-02' } } } },
  ];
  assert.match(summarizeCompassRank(buildCompassRankRows(batch, 'day')).periodText, /不一致/);
  assert.match(summarizeCompassRank(buildCompassRankRows(rows, 'realtime')).periodText, /未提供/);
});
