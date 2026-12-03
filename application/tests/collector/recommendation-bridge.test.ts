import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { bindRecommendationBridge, publishRecommendationSnapshot, recommendationBridge } from '../../client/src/pages/selection-workbench/recommendation-bridge.ts';

const empty = () => ({ data: null, items: [], categories: [], sourceReady: false, dataImportRevision: 0 });
const actions = () => ({ openData() {}, openHistory() {}, openEvidence: () => true, openReview: () => true, openDecision: () => true });

test('bridge snapshot stays referentially stable until a publication; unsubscribe removes notifications', () => {
  const detach = bindRecommendationBridge(actions());
  let calls = 0;
  const unsubscribe = recommendationBridge.subscribe(() => { calls += 1; });
  const before = recommendationBridge.getSnapshot();
  assert.equal(recommendationBridge.getSnapshot(), before);
  publishRecommendationSnapshot({ ...empty(), sourceReady: true });
  const after = recommendationBridge.getSnapshot();
  assert.notEqual(after, before);
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.sourceReady, true);
  assert.equal(calls, 1);
  unsubscribe();
  publishRecommendationSnapshot(empty());
  assert.equal(calls, 1);
  detach();
});

test('bridge routes actions to the current owner and ignores stale engine cleanup', () => {
  const oldDetach = bindRecommendationBridge(actions());
  const calls: any[] = [];
  const detach = bindRecommendationBridge({ ...actions(), openEvidence: (item, section) => { calls.push([item, section]); return false; } });
  oldDetach();
  const item = { row: { name: 'fixture' } };
  assert.equal(recommendationBridge.openEvidence(item, 'quote'), false);
  assert.deepEqual(calls, [[item, 'quote']]);
  detach();
  assert.equal(recommendationBridge.openDecision(item), false);
  assert.equal(recommendationBridge.getSnapshot().data, null);
});

const source = readFileSync(new URL('../../client/src/pages/selection-workbench/interface.ts', import.meta.url), 'utf8');
const helperStart = source.indexOf('function recommendationIdentity(');
const helperEnd = source.indexOf('\nrestoreDecisions();', helperStart);
const helperCode = stripTypeScriptTypes(source.slice(helperStart, helperEnd), { mode: 'strip' });
const rulesStart = source.indexOf('function applyRuleTiering(');
const rulesEnd = source.indexOf('async function runFilters(', rulesStart);
const ruleCode = stripTypeScriptTypes(source.slice(rulesStart, rulesEnd), { mode: 'strip' });

function harness() {
  const a = { productId: 'A', name: '待核商品', sourceKey: '罗盘', sourceRow: 1, flagshipRaw: true };
  const banned = { productId: 'B', name: '已确认禁入', sourceKey: '罗盘', sourceRow: 2 };
  const state = { data: { name: 'fixture', rows: [a, banned] }, excludeFlagship: true, picked: new Map(), reviews: new Map(), decisions: new Map(), ruleConfig: {}, ruleMode: 'basic' };
  const opened: any[] = [];
  const published: any[] = [];
  const context: any = vm.createContext({
    state, recommendationReady: true, recommendationDataRevision: 1, dataImportRevision: 1, recommendationItems: [], sourceReady: false,
    structuredClone, $: () => ({ hidden: false }), categories: () => ['家居'], orderedItems: (items: any[]) => items,
    parseFlagship: (value: any) => value === true ? true : null,
    cluesFor: () => ({ signals: ['待补证据'], risks: [], review: '待核' }),
    mapRowsToRuleProducts: (rows: any[]) => rows, evaluateProduct: () => ({ missingFields: ['今日销量'], verdict: 'watch' }),
    logger: { info() {} },
    v03: { get: (item: any) => ({ evidence: { customer: '', banConfirmed: item.row.productId === 'B', banBasis: item.row.productId === 'B' ? '正式依据' : '' }, quote: null }), summary: () => '待客户报价', open: (...args: any[]) => opened.push(args) },
    decisionInfo: (item: any) => ({ key: item.row.productId }), chartID: (item: any) => String(item.row.sourceRow), blank: () => ({}), renderWizard() {},
    V03_STATES: ['待复核', '可上线'],
    openDecision: (info: any, choice: any) => { assert.equal(state.picked.size, 1); opened.push([info, choice]); },
    openReview: (row: any) => opened.push(['review', row]),
    publishRecommendationSnapshot: (value: any) => published.push(value),
  });
  vm.runInContext(ruleCode + '\n' + helperCode, context);
  return { context, state, opened, published };
}

test('recommendation data includes all eligible rows without legacy filters, retains flagship, excludes confirmed bans', () => {
  const h = harness();
  h.context.publishRecommendations();
  const snapshot = h.published.at(-1);
  assert.equal(snapshot.items.length, 1);
  assert.equal(snapshot.items[0].row.productId, 'A');
  assert.equal(snapshot.items[0].flagship, true);
  assert.deepEqual(snapshot.items[0].v03Rule.missingFields, ['今日销量']);
  assert.equal(snapshot.items[0].quoteSummary, '待客户报价');
  assert.equal(snapshot.items[0].customerEvidence.banConfirmed, false);
  assert.equal(snapshot.dataImportRevision, 1);
});

test('evidence publication changes snapshot revision without claiming a new source import', () => {
  const detach = bindRecommendationBridge(actions());
  const dataset = { rows: [{ name: '真实导入商品' }] };
  publishRecommendationSnapshot({ ...empty(), data: dataset, dataImportRevision: 2 });
  const before = recommendationBridge.getSnapshot();
  publishRecommendationSnapshot({ ...empty(), data: dataset, dataImportRevision: 2, items: [{ customerEvidence: { reason: '补充证据' } }] });
  const after = recommendationBridge.getSnapshot();
  assert.equal(after.dataImportRevision, before.dataImportRevision);
  assert.equal(after.revision, before.revision + 1);
  detach();
});

test('current product decision joins picked before existing form; changed data or absent data refuses stale actions', () => {
  const h = harness();
  h.context.publishRecommendations();
  const item = h.published.at(-1).items[0];
  assert.equal(h.context.openRecommendationDecision(item, '可上线'), true);
  assert.equal(h.state.picked.get('1').row.productId, 'A');
  assert.equal(h.opened.length, 1);
  h.context.recommendationDataRevision = 2;
  h.context.publishRecommendations();
  assert.equal(h.context.openRecommendationEvidence(item), false);
  assert.equal(h.context.openRecommendationReview(item), false);
  h.state.data = null as any;
  assert.equal(h.context.openRecommendationDecision(item), false);
  assert.equal(h.opened.length, 1);
});

test('source registration and record changes produce fresh snapshots without changing the data batch', () => {
  const h = harness();
  h.context.publishRecommendations();
  const item = h.published.at(-1).items[0];
  h.state.reviews.set(1, { status: '复核中', text: '来源待核', checks: ['pending'] });
  h.context.sourceReady = true;
  h.context.publishRecommendations();
  const next = h.published.at(-1);
  assert.equal(next.sourceReady, true);
  assert.equal(next.items[0].review.text, '来源待核');
  assert.equal(h.context.openRecommendationEvidence(item), true);
});
