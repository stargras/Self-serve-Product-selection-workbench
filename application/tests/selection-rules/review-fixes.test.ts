import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { evaluateProduct } from '../../client/src/pages/selection-workbench/rules/index.ts';
import { parseFlagship } from '../../client/src/pages/selection-workbench/rule-mapper.ts';
import { buildMetricRange, makeSalesMetric } from '../../client/src/pages/selection-workbench/rules/index.ts';
import { config, makeProduct } from './fixtures.ts';

const range = (lo: number, hi: number) =>
  makeSalesMetric(buildMetricRange(lo, hi, `${lo}-${hi}`)!, 'rolling24h', true, `${lo}-${hi}`, '罗盘CSV')!;

test('缺佣金：missingFields 含「佣金率」，不是 trial', () => {
  for (const mode of ['potential', 'hit'] as const) {
    const r = evaluateProduct(makeProduct({ commissionRaw: null, yesterdayMid: 1000, todayMid: 1000 }), mode, config);
    assert.ok(r.missingFields.includes('佣金率'));
    assert.notEqual(r.verdict, 'trial');
  }
});

test('累计风险：高仿词 + 玻璃排除词 + 缺佣金同时记录', () => {
  const cfg = structuredClone(config);
  cfg.shared.counterfeitWords = ['高仿'];
  const r = evaluateProduct(makeProduct({ name: '高仿玻璃水杯', commissionRaw: null }), 'potential', cfg);
  const text = r.pendingChecks.join('\n');
  assert.ok(text.includes('履约风险线索'));
  assert.ok(text.includes('高仿'));
  assert.ok(r.missingFields.includes('佣金率'));
});

test('跟款区间销量：今日 100–2000、昨日 1200–1800 不凭中值判回落，标待核', () => {
  const r = evaluateProduct(makeProduct({ today: range(100, 2000), yesterday: range(1200, 1800) }), 'hit', config);
  assert.ok(!r.pendingChecks.some((t) => t.includes('疑似见顶')));
  assert.ok(r.missingFields.includes('回落趋势确认'));
});

test('跟款区间销量：上界仍低于昨日下界×回落线时才确认回落', () => {
  const r = evaluateProduct(makeProduct({ today: range(100, 500), yesterday: range(1200, 1800) }), 'hit', config);
  assert.ok(r.pendingChecks.some((t) => t.includes('确认回落')));
  assert.ok(!r.missingFields.includes('回落趋势确认'));
});

test('潜力股区间销量重叠：突增倍数待核，不用中值', () => {
  const r = evaluateProduct(makeProduct({ today: range(100, 2000), yesterday: range(50, 300) }), 'potential', config);
  assert.ok(r.missingFields.includes('突增趋势确认'));
});

test('真实字段解析 → 规则判断 → 旗舰店筛选', () => {
  const source = readFileSync(new URL('../../client/src/pages/selection-workbench/interface.ts', import.meta.url), 'utf8');
  const body = source
    .slice(source.indexOf('function applyRuleTiering('), source.indexOf('async function runFilters('))
    .replace('items:any[]', 'items');
  const context = vm.createContext({
    state: { excludeFlagship: true, ruleMode: 'potential', ruleConfig: config },
    $: () => ({ hidden: false }),
    orderedItems: (x: unknown) => x,
    cluesFor: () => ({ signals: [] }),
    parseFlagship,
    mapRowsToRuleProducts: (rows: any[]) =>
      rows.map((r) => makeProduct({ name: r.name, commissionRaw: r.commissionRaw ?? null, isFlagship: parseFlagship(r.flagshipRaw) })),
    evaluateProduct,
    logger: { info() {} },
    v03: { get: () => ({ evidence: { banConfirmed: false, banBasis: '' } }) },
  });
  vm.runInContext(body, context);
  const out = context.applyRuleTiering([
    { row: { name: 'A', flagshipRaw: '是', commissionRaw: '40%' } },
    { row: { name: 'B', flagshipRaw: '否', commissionRaw: '40%' } },
    { row: { name: 'C', flagshipRaw: '', commissionRaw: null } },
  ]);
  assert.deepEqual(out.map((i: any) => i.row.name), ['B', 'C']);
  assert.equal(context.state.flagshipExcluded, 1);
  assert.equal(out[1].flagship, null);
  assert.ok(out[1].v03Rule.missingFields.includes('佣金率'));
});

test('旗舰店开关接入条件摘要、清空与 AI 任务签名', () => {
  const source = readFileSync(new URL('../../client/src/pages/selection-workbench/interface.ts', import.meta.url), 'utf8');
  assert.match(source, /state\.excludeFlagship&&'排除 · 品牌旗舰店'/);
  assert.match(source, /state\.excludeFlagship=false;\$\('excludeFlagship'\)\.checked=false/);
  assert.match(source, /function filterSignature\(\)\{return JSON\.stringify\(\{draft:state\.draft,excludeFlagship/);
  assert.ok(!/filterSignature:JSON\.stringify\(state\.draft\)/.test(source));
  assert.match(source, /state\.excludeFlagship=\$\('excludeFlagship'\)\.checked;state\.workJob=null/);
});
