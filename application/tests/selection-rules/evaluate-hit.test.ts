import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateProduct } from '../../client/src/pages/selection-workbench/rules/index.ts';
import { config, makeProduct } from './fixtures.ts';

const hit = (overrides: Parameters<typeof makeProduct>[0]) =>
  evaluateProduct(
    makeProduct({ yesterdayMid: 1000, todayMid: 1000, influencer: 5, ...overrides }),
    'hit',
    config,
  );

test('跟款基线测款，今/昨 0.8 通过、低于 0.8 回落只作线索进观察（v0.7）', () => {
  assert.equal(hit({}).verdict, 'trial');
  assert.equal(hit({ todayMid: 800 }).verdict, 'trial');
  const pullback = hit({ todayMid: 700 });
  assert.equal(pullback.verdict, 'watch');
  assert.equal(pullback.failedRule, null);
  assert.ok(pullback.pendingChecks.some((text) => text.includes('回落')));
});

test('跟款达人 10/11/30/31 分档；31 只作线索进观察（v0.7）', () => {
  assert.equal(hit({ influencer: 10 }).verdict, 'trial');
  assert.equal(hit({ influencer: 11 }).verdict, 'watch');
  assert.equal(hit({ influencer: 30 }).verdict, 'watch');
  const over = hit({ influencer: 31 });
  assert.equal(over.verdict, 'watch');
  assert.equal(over.failedRule, null);
});

test('昨日低于跟款分界：不硬淘汰，只作线索并建议切回潜力股（v0.7）', () => {
  const result = hit({ yesterdayMid: 500, todayMid: 600 });
  assert.equal(result.failedRule, null);
  assert.equal(result.verdict, 'watch');
  assert.equal(result.suggestSwitch, 'potential');
  assert.ok(result.pendingChecks.some((text) => text.includes('潜力股')));
});

test('跟款模式下昨日未达门槛的家电商品：不淘汰，线索与切换建议并存（v0.7）', () => {
  const result = hit({ name: '滚筒洗衣机', categoryName: '家用电器', reviewRaw: '89%', yesterdayMid: 100, todayMid: 120 });
  assert.equal(result.failedRule, null);
  assert.equal(result.verdict, 'watch');
  assert.equal(result.suggestSwitch, 'potential');
});

test('跟款缺 3–7 日序列时需求分为 null，不宣称持续增长', () => {
  const noSeries = hit({});
  assert.equal(noSeries.fiveDim.scores.demand, null);
  assert.ok(noSeries.fiveDim.missingDimensions.includes('demand'));
  const withSeries = hit({ series3to7: [10, 14, 20] });
  assert.notEqual(withSeries.fiveDim.scores.demand, null);
});

test('跟款沿用共享门槛：佣金不足只作线索；家电好评不足只作线索（v0.7，均不硬淘汰）', () => {
  const lowCommission = hit({ commissionRaw: '29.9%' });
  assert.equal(lowCommission.failedRule, null);
  assert.equal(lowCommission.verdict, 'watch');
  const appliance = hit({ name: '滚筒洗衣机', categoryName: '家用电器', reviewRaw: '89%' });
  assert.equal(appliance.failedRule, null);
  assert.equal(appliance.verdict, 'watch');
});

test('缺拿货价时跟款利润分为 null，不编造', () => {
  const result = hit({});
  assert.equal(result.fiveDim.scores.profit, null);
});
