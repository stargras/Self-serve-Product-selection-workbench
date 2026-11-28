import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateProduct } from '../../client/src/pages/selection-workbench/rules/index.ts';
import { config, makeProduct, weekOnlyProduct } from './fixtures.ts';

const potential = (overrides: Parameters<typeof makeProduct>[0]) =>
  evaluateProduct(makeProduct(overrides), 'potential', config);

test('普通好评率 85 进观察、90 通过', () => {
  assert.equal(potential({ reviewRaw: '85%' }).verdict, 'watch');
  assert.equal(potential({ reviewRaw: '90%' }).verdict, 'trial');
  assert.equal(potential({ reviewRaw: '84.9%' }).verdict, 'reject');
});

test('家电好评率不放宽，89% 淘汰', () => {
  const result = potential({
    name: '滚筒洗衣机',
    categoryName: '家用电器',
    reviewRaw: '89%',
  });
  assert.equal(result.verdict, 'reject');
  assert.equal(result.failedRule?.code, 'applianceReview');
});

test('佣金 29.9 淘汰、30 通过、50 标高佣金且不覆盖通过', () => {
  assert.equal(potential({ commissionRaw: '29.9%' }).verdict, 'reject');
  assert.equal(potential({ commissionRaw: '29.9%' }).failedRule?.code, 'commission');
  const pass = potential({ commissionRaw: '30%' });
  assert.equal(pass.verdict, 'trial');
  const strong = potential({ commissionRaw: '50%' });
  assert.equal(strong.verdict, 'trial');
  assert.equal(strong.highCommission, true);
});

test('昨日0今日3 噪声淘汰；昨日0今日50 从零起量通过且无 Infinity', () => {
  const noise = potential({ yesterdayMid: 0, todayMid: 3 });
  assert.equal(noise.verdict, 'reject');
  assert.equal(noise.failedRule?.code, 'todayMin');
  const fromZero = potential({ yesterdayMid: 0, todayMid: 50 });
  assert.equal(fromZero.verdict, 'trial');
  assert.equal(fromZero.fromZero, true);
  assert.equal(fromZero.initialScores.demand, 100);
  assert.equal(JSON.stringify(fromZero).includes('Infinity'), false);
});

test('昨日销量 1000 不达潜力股进入门槛：淘汰且首因为进入条件，另给切换建议而非观察', () => {
  const result = potential({ yesterdayMid: 1000, todayMid: 3000 });
  assert.equal(result.verdict, 'reject');
  assert.equal(result.failedRule?.code, 'modeEntry');
  assert.equal(result.failedRule?.order, 4);
  assert.equal(result.suggestSwitch, 'hit');
});

test('缺佣金、缺今昨销量判数据不可用；周窗口不冒充今昨', () => {
  const noCommission = potential({ commissionRaw: null });
  assert.equal(noCommission.verdict, 'unavailable');
  assert.ok(noCommission.missingFields.includes('佣金比例'));

  const weekOnly = evaluateProduct(weekOnlyProduct(), 'potential', config);
  assert.equal(weekOnly.verdict, 'unavailable');
  assert.ok(weekOnly.missingFields.includes('今日/昨日销量'));
  assert.ok(weekOnly.caliberNote.includes('近7天'));
  assert.equal(weekOnly.initialScores.profit, null);
});

test('缺好评率、缺达人数进观察而非伪造通过', () => {
  const noReview = potential({ reviewRaw: null });
  assert.equal(noReview.verdict, 'watch');
  assert.ok(noReview.missingFields.includes('好评率'));
  const noInfluencer = potential({ influencer: null });
  assert.equal(noInfluencer.verdict, 'watch');
  assert.ok(noInfluencer.missingFields.includes('在售达人数'));
});

test('突增不足 2 倍淘汰、扎堆达人超 10 淘汰', () => {
  const lowSurge = potential({ yesterdayMid: 100, todayMid: 150 });
  assert.equal(lowSurge.verdict, 'reject');
  assert.equal(lowSurge.failedRule?.code, 'surge');
  const crowded = potential({ influencer: 11 });
  assert.equal(crowded.verdict, 'reject');
  assert.equal(crowded.failedRule?.code, 'influencer');
});

test('排除词命中即淘汰，仿品/客群空词表标缺口不淘汰', () => {
  const excluded = potential({ name: '玻璃水杯套装', categoryName: '家居收纳' });
  assert.equal(excluded.verdict, 'reject');
  assert.equal(excluded.failedRule?.code, 'exclude');
  const base = potential({});
  assert.ok(base.pendingChecks.some((text) => text.includes('缺口')));
});
