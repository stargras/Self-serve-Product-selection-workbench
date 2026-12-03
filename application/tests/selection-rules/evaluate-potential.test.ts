import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateProduct } from '../../client/src/pages/selection-workbench/rules/index.ts';
import { config, makeProduct, weekOnlyProduct } from './fixtures.ts';

const potential = (overrides: Parameters<typeof makeProduct>[0]) =>
  evaluateProduct(makeProduct(overrides), 'potential', config);

test('普通好评率低于 90 只作提示进观察、90 通过（v0.7 不再因好评淘汰）', () => {
  assert.equal(potential({ reviewRaw: '85%' }).verdict, 'watch');
  assert.equal(potential({ reviewRaw: '90%' }).verdict, 'trial');
  assert.equal(potential({ reviewRaw: '84.9%' }).verdict, 'watch');
});

test('家电好评率门槛不放宽，89% 只作线索进观察、不硬淘汰（v0.7）', () => {
  const result = potential({
    name: '滚筒洗衣机',
    categoryName: '家用电器',
    reviewRaw: '89%',
  });
  assert.equal(result.failedRule, null);
  assert.equal(result.verdict, 'watch');
  assert.ok(result.pendingChecks.some((text) => text.includes('90%')));
});

test('佣金 29.9 淘汰、30 通过、50 标高佣金且不覆盖通过', () => {
  // v0.7：佣金低于门槛只作线索，不硬淘汰。
  assert.equal(potential({ commissionRaw: '29.9%' }).verdict, 'watch');
  assert.equal(potential({ commissionRaw: '29.9%' }).failedRule, null);
  const pass = potential({ commissionRaw: '30%' });
  assert.equal(pass.verdict, 'trial');
  const strong = potential({ commissionRaw: '50%' });
  assert.equal(strong.verdict, 'trial');
  assert.equal(strong.highCommission, true);
});

test('昨日0今日3 只作噪声线索进观察；昨日0今日50 从零起量通过且无 Infinity', () => {
  const noise = potential({ yesterdayMid: 0, todayMid: 3 });
  assert.equal(noise.verdict, 'watch');
  assert.equal(noise.failedRule, null);
  assert.ok(noise.pendingChecks.some((text) => text.includes('噪声')));
  const fromZero = potential({ yesterdayMid: 0, todayMid: 50 });
  assert.equal(fromZero.verdict, 'trial');
  assert.equal(fromZero.fromZero, true);
  assert.equal(fromZero.initialScores.demand, 100);
  assert.equal(JSON.stringify(fromZero).includes('Infinity'), false);
});

test('昨日销量 1000 达潜力股分界：不硬淘汰，线索并建议切换跟款模式（v0.7）', () => {
  const result = potential({ yesterdayMid: 1000, todayMid: 3000 });
  assert.equal(result.failedRule, null);
  assert.equal(result.verdict, 'watch');
  assert.equal(result.suggestSwitch, 'hit');
});

test('缺佣金、缺今昨销量不整体拦截；仅对应规则标缺数据；周窗口不冒充今昨', () => {
  const noCommission = potential({ commissionRaw: null });
  assert.notEqual(noCommission.verdict, 'unavailable');
  assert.ok(noCommission.pendingChecks.some((c) => c.includes('佣金门槛规则：缺数据')));

  const weekOnly = evaluateProduct(weekOnlyProduct(), 'potential', config);
  assert.notEqual(weekOnly.verdict, 'unavailable');
  assert.ok(weekOnly.missingFields.includes('今日销量'));
  assert.ok(weekOnly.missingFields.includes('昨日销量'));
  assert.equal(weekOnly.verdict, 'watch');
  assert.ok(!weekOnly.evidence.some((e) => e.label === '今日/昨日销量'));
});

test('缺好评率、缺达人数进观察而非伪造通过', () => {
  const noReview = potential({ reviewRaw: null });
  assert.equal(noReview.verdict, 'watch');
  assert.ok(noReview.missingFields.includes('好评率'));
  const noInfluencer = potential({ influencer: null });
  assert.equal(noInfluencer.verdict, 'watch');
  assert.ok(noInfluencer.missingFields.includes('在售达人数'));
});

test('突增不足 2 倍、扎堆达人超 10 只作线索进观察（v0.7 不硬淘汰）', () => {
  const lowSurge = potential({ yesterdayMid: 100, todayMid: 150 });
  assert.equal(lowSurge.verdict, 'watch');
  assert.ok(lowSurge.pendingChecks.some((text) => text.includes('突增不足')));
  const crowded = potential({ influencer: 11 });
  assert.equal(crowded.verdict, 'watch');
  assert.ok(crowded.pendingChecks.some((text) => text.includes('扎堆')));
});

test('旗舰店：是→线索进观察不淘汰；未知→待核；否→不影响', () => {
  const flagship = potential({ isFlagship: true, flagshipSource: 'CSV' });
  assert.equal(flagship.verdict, 'watch');
  assert.ok(flagship.pendingChecks.some((text) => text.includes('旗舰店')));
  const unknown = potential({ isFlagship: null });
  assert.ok(unknown.pendingChecks.some((text) => text.includes('待核')));
  const notFlagship = potential({ isFlagship: false });
  assert.equal(notFlagship.verdict, 'trial');
});

test('排除词命中只作履约线索，不硬淘汰；仿品/客群空词表标缺口（v0.7）', () => {
  const excluded = potential({ name: '玻璃水杯套装', categoryName: '家居收纳' });
  assert.equal(excluded.failedRule, null);
  assert.equal(excluded.verdict, 'watch');
  assert.ok(excluded.pendingChecks.includes('履约风险线索：品名或类目含「玻璃」，报价时确认包装与货损'));
  const base = potential({});
  assert.ok(base.pendingChecks.some((text) => text.includes('缺口')));
});

test('仅缺今日：昨日分界照常执行，今日下限与突增待核，结论保守', () => {
  const r = potential({ todayMid: null, yesterdayMid: 1200 });
  assert.deepEqual(r.missingFields.filter((f) => f.includes('销量')), ['今日销量']);
  assert.equal(r.suggestSwitch, 'hit');
  assert.equal(r.verdict, 'watch');
  assert.ok(!r.evidence.some((e) => e.label === '今日销量'));
});

test('仅缺昨日：今日下限照常执行，分界与突增待核，不会判测款', () => {
  const low = potential({ todayMid: 3, yesterdayMid: null });
  assert.deepEqual(low.missingFields.filter((f) => f.includes('销量')), ['昨日销量']);
  assert.ok(low.pendingChecks.some((t) => t.includes('低于下限')));
  const ok = potential({ todayMid: 300, yesterdayMid: null });
  assert.equal(ok.verdict, 'watch');
});

test('仅有七天数据：今昨均缺，不以七天替代，不判测款', () => {
  const r = evaluateProduct(weekOnlyProduct(), 'potential', config);
  assert.deepEqual(r.missingFields.filter((f) => f.includes('销量')), ['今日销量', '昨日销量']);
  assert.notEqual(r.verdict, 'trial');
});

test('跟款：仅缺今日时昨日分界执行，回落待核且不判测款', () => {
  const r = evaluateProduct(makeProduct({ todayMid: null, yesterdayMid: 50 }), 'hit', config);
  assert.equal(r.suggestSwitch, 'potential');
  assert.ok(r.missingFields.includes('今日销量'));
  assert.notEqual(r.verdict, 'trial');
});
