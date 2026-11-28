import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcCommissionNet, calcPurchaseMargin, reviewProfit, type ProfitInput } from '../../client/src/pages/selection-workbench/profit.ts';

const full: ProfitInput = {
  price: 100,
  commissionRate: 0.3,
  sampleCost: 5,
  shippingCost: 3,
  afterSalesCost: 2,
  purchasePrice: 40,
};

test('佣金收入原式：售价×佣金率−样品−运费−售后，毛佣金不等于净利润', () => {
  const r = calcCommissionNet(full);
  assert.equal(r.grossCommission, 30);
  assert.equal(r.net, 20);
  assert.match(r.note, /净利润/);
});

test('任一成本缺失：净收入待核为 null，毛佣金仍可算，缺项不按 0', () => {
  const r = calcCommissionNet({ ...full, afterSalesCost: null });
  assert.equal(r.grossCommission, 30, '毛佣金不受成本缺失影响');
  assert.equal(r.net, null, '售后成本缺失时净收入必须待核，不能按 0 扣减');
  assert.ok(r.pending.some((p) => p.field === 'afterSalesCost'));
});

test('售价或佣金率缺失：毛佣金与净收入都待核', () => {
  const r = calcCommissionNet({ ...full, commissionRate: null });
  assert.equal(r.grossCommission, null);
  assert.equal(r.net, null);
  assert.ok(r.pending.some((p) => p.field === 'commissionRate'));
});

test('拿货毛利：售价−拿货价；拿货价未知待核，禁止按 0', () => {
  const known = calcPurchaseMargin(full);
  assert.equal(known.margin, 60);
  const unknown = calcPurchaseMargin({ ...full, purchasePrice: null });
  assert.equal(unknown.margin, null);
  assert.match(unknown.note, /不按 0/);
});

test('综合复核：成本不齐时不可声称确定价格/利润优势', () => {
  const ok = reviewProfit(full);
  assert.equal(ok.canClaimAdvantage, true);
  const incomplete = reviewProfit({ ...full, purchasePrice: null, sampleCost: null });
  assert.equal(incomplete.canClaimAdvantage, false);
  assert.equal(incomplete.commissionNet.net, null);
  assert.equal(incomplete.purchaseMargin.margin, null);
});
