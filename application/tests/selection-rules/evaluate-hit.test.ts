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

test('跟款基线测款，今/昨 0.8 通过、低于 0.8 回落淘汰', () => {
  assert.equal(hit({}).verdict, 'trial');
  assert.equal(hit({ todayMid: 800 }).verdict, 'trial');
  const pullback = hit({ todayMid: 700 });
  assert.equal(pullback.verdict, 'reject');
  assert.equal(pullback.failedRule?.code, 'pullback');
});

test('跟款达人 10/11/30/31 分档', () => {
  assert.equal(hit({ influencer: 10 }).verdict, 'trial');
  assert.equal(hit({ influencer: 11 }).verdict, 'watch');
  assert.equal(hit({ influencer: 30 }).verdict, 'watch');
  const over = hit({ influencer: 31 });
  assert.equal(over.verdict, 'reject');
  assert.equal(over.failedRule?.code, 'influencer');
});

test('昨日低于跟款分界：淘汰且首因为进入条件，独立建议切回潜力股（不进观察候选）', () => {
  const result = hit({ yesterdayMid: 500, todayMid: 600 });
  assert.equal(result.verdict, 'reject');
  assert.equal(result.failedRule?.code, 'modeEntry');
  assert.equal(result.suggestSwitch, 'potential');
});

test('跟款模式下昨日未达门槛的家电商品，首因仍是模式进入条件而非家电好评', () => {
  const result = hit({ name: '滚筒洗衣机', categoryName: '家用电器', reviewRaw: '89%', yesterdayMid: 100, todayMid: 120 });
  assert.equal(result.verdict, 'reject');
  assert.equal(result.failedRule?.code, 'modeEntry');
  assert.equal(result.suggestSwitch, 'potential');
});

test('跟款缺 3–7 日序列时需求分为 null，不宣称持续增长', () => {
  const noSeries = hit({});
  assert.equal(noSeries.fiveDim.scores.demand, null);
  assert.ok(noSeries.fiveDim.missingDimensions.includes('demand'));
  const withSeries = hit({ series3to7: [10, 14, 20] });
  assert.notEqual(withSeries.fiveDim.scores.demand, null);
});

test('跟款沿用共享门槛：佣金不足淘汰、家电好评不足淘汰', () => {
  assert.equal(hit({ commissionRaw: '29.9%' }).failedRule?.code, 'commission');
  const appliance = hit({ name: '滚筒洗衣机', categoryName: '家用电器', reviewRaw: '89%' });
  assert.equal(appliance.failedRule?.code, 'applianceReview');
});

test('缺拿货价时跟款利润分为 null，不编造', () => {
  const result = hit({});
  assert.equal(result.fiveDim.scores.profit, null);
});
