import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import {
  buildReport,
  defaultConditions,
  filterCandidates,
  formatMetric,
  metricValue,
  nextBatch,
  observedWeekTrend,
  productKey,
  reportMarkdown,
  sortCandidates,
  datasetCategories,
  availableMetricWindows,
  conditionsForImportedData,
  type Candidate,
  type Conditions,
  type PoolEntry,
} from '../../client/src/pages/selection-workbench/recommendation-model.ts';

// Exercise the actual CSV parser so blank cells, interval prices and collector
// metadata have the same representation as products entering the workbench.
function fromCsv(headers: string[], rows: unknown[][]): Candidate[] {
  const csv = [headers, ...rows].map(row => row.map(value =>
    '"' + String(value ?? '').replaceAll('"', '""') + '"',
  ).join(',')).join('\r\n');
  return Engine.parseCSV(csv, 'recommendation-fixture.csv').rows.map(row => ({ row }));
}

function candidate(id: string, values: Record<string, unknown> = {}): Candidate {
  return { row: { name: `商品${id}`, source: '抖音电商罗盘', sourceKey: '抖音电商罗盘', productId: id, ...values } };
}

function conditions(overrides: Partial<Conditions> = {}): Conditions {
  return { ...defaultConditions(), category: '', min: '', max: '', priceBasis: 'exact', includeBand: false, excludeFlagship: false, window: 'week', ...overrides };
}

const ids = (items: Candidate[]) => items.map(item => item.row.productId);

test('真实CSV：四个统计窗口分别取值，不把昨日、实时和近7天销量混用', () => {
  const windows = {
    realtime: { qty: { lo: 1, hi: 2 }, gmv: { lo: 10, hi: 20 } },
    day: { qty: { lo: 7, hi: 9 }, gmv: { lo: 70, hi: 90 } },
    week: { qty: { lo: 30, hi: 40 }, gmv: { lo: 300, hi: 400 } },
    month: { qty: { lo: 90, hi: 100 }, gmv: { lo: 900, hi: 1000 } },
  };
  const [{ row }] = fromCsv(
    ['商品名称', '商品ID', '罗盘窗口数据', '近7天视频销量', '近7天视频销售额'],
    [['多窗口商品', '101', JSON.stringify(windows), '500', '5000']],
  );
  for (const window of ['realtime', 'day', 'week', 'month'] as const) {
    const qty = metricValue(row, 'qty', window);
    const gmv = metricValue(row, 'gmv', window);
    assert.ok(qty && gmv);
    assert.equal(qty.lo, windows[window].qty.lo);
    assert.equal(qty.hi, windows[window].qty.hi);
    assert.equal(gmv.lo, windows[window].gmv.lo);
    assert.equal(gmv.hi, windows[window].gmv.hi);
    assert.ok(qty.source, '已提供指标应保留可解释来源');
  }
});

test('真实CSV：7天列只补7天窗口，近24小时和前24小时不冒充昨日自然日', () => {
  const [{ row }] = fromCsv(
    ['商品名称', '近7天视频销量', '近7天视频销售额', '近24小时销量', '前24小时销量'],
    [['只有汇总列', '120-180', '1200-1800', '999', '888']],
  );
  assert.equal(metricValue(row, 'qty', 'week')?.lo, 120);
  assert.equal(metricValue(row, 'gmv', 'week')?.hi, 1800);
  for (const window of ['realtime', 'day', 'month'] as const) {
    assert.equal(metricValue(row, 'qty', window), null);
    assert.equal(metricValue(row, 'gmv', window), null);
  }
});

test('真实CSV：标注近1天的视频数据既不冒充7天，也不推断为昨日', () => {
  const [{ row }] = fromCsv(
    ['商品名称', '近7天视频销量', '近7天视频销售额', '选品理由'],
    [['单日旧导出', '1000', '20000', '【近1天·罗盘短视频】仅近1天窗口']],
  );
  assert.equal(row.videoWindow, 1);
  for (const window of ['realtime', 'day', 'week', 'month'] as const) {
    assert.equal(metricValue(row, 'qty', window), null);
    assert.equal(metricValue(row, 'gmv', window), null);
  }
});

test('首次上榜区分明确否、明确是与未提供，真实0和负排名变化不丢失', () => {
  for (const value of [true, 1]) {
    assert.equal(metricValue({ compassWindows: { week: { newOnRank: value } } }, 'newOnRank')?.lo, 1);
  }
  for (const value of [false, 0]) {
    assert.equal(metricValue({ compassWindows: { week: { newOnRank: value } } }, 'newOnRank')?.lo, 0);
  }
  for (const value of [undefined, null, '', 'false', 'true', '0', '1']) {
    assert.equal(metricValue({ compassWindows: { week: { newOnRank: value } } }, 'newOnRank'), null);
  }
  const row = { compassWindows: { week: { qty: { lo: 0, hi: 0 }, rankChange: -3 } } };
  assert.equal(metricValue(row, 'qty')?.lo, 0);
  assert.equal(metricValue(row, 'rankChange')?.lo, -3);
  assert.notEqual(formatMetric(metricValue(row, 'qty'), 'qty'), formatMetric(null, 'qty'));
});

test('排序使用指定窗口和区间下界，同值稳定，缺数升降都最后且不改原数组', () => {
  const items = [
    candidate('wide', { compassWindows: { week: { qty: { lo: 100, hi: 10000 } }, day: { qty: { lo: 900, hi: 900 } } } }),
    candidate('narrow', { compassWindows: { week: { qty: { lo: 200, hi: 201 } }, day: { qty: { lo: 1, hi: 1 } } } }),
    candidate('tie', { compassWindows: { week: { qty: { lo: 200, hi: 500 } } } }),
    candidate('missing'),
    candidate('zero', { compassWindows: { week: { qty: { lo: 0, hi: 0 } } } }),
  ];
  const before = structuredClone(items);
  assert.deepEqual(ids(sortCandidates(items, 'qty', 'desc')), ['narrow', 'tie', 'wide', 'zero', 'missing']);
  assert.deepEqual(ids(sortCandidates(items, 'qty', 'asc')), ['zero', 'wide', 'narrow', 'tie', 'missing']);
  assert.deepEqual(ids(sortCandidates(items, 'qty', 'desc', 'day')), ['wide', 'narrow', 'tie', 'missing', 'zero']);
  assert.deepEqual(items, before);
});

test('没有价格条件时，缺精确客单价的商品仍可推荐；不会用估价冒充精确价', () => {
  const items = fromCsv(
    ['商品名称', '商品ID', '客单价', '估计成交均价'],
    [['无精确价', 'missing', '', '19.9'], ['零价格', 'zero', '0', '50']],
  );
  assert.equal(metricValue(items[0].row, 'price', 'week', 'exact'), null);
  assert.equal(metricValue(items[0].row, 'price', 'week', 'estimated')?.lo, 19.9);
  assert.equal(metricValue(items[0].row, 'price', 'week', 'estimated')?.estimated, true);
  assert.deepEqual(ids(filterCandidates(items, conditions()).items), ['missing', 'zero']);
  const filtered = filterCandidates(items, conditions({ min: '0', max: '0' }));
  assert.deepEqual(ids(filtered.items), ['zero']);
  assert.equal(filtered.diagnostics.missingPrice, 1);
});

test('真实CSV：估计成交价必须主动选择，缺估价不回退精确价', () => {
  const items = fromCsv(
    ['商品名称', '商品ID', '客单价', '估计成交均价'],
    [['仅精确', 'exact', '15', ''], ['仅估计', 'estimate', '', '15']],
  );
  assert.deepEqual(ids(filterCandidates(items, conditions({ min: '10', max: '20' })).items), ['exact']);
  const estimated = filterCandidates(items, conditions({ min: '10', max: '20', priceBasis: 'estimated' }));
  assert.deepEqual(ids(estimated.items), ['estimate']);
  assert.equal(estimated.diagnostics.missingPrice, 1);
  assert.equal(metricValue(items[0].row, 'price', 'week', 'estimated'), null);
});

test('商品价格范围默认完整包含：区间价无需额外开关，跨界与完全在外分开诊断', () => {
  const items = fromCsv(
    ['商品名称', '商品ID', '客单价'],
    [['整体在内', 'inside', '10-20'], ['跨下界', 'low', '9-15'], ['跨上界', 'high', '15-21'], ['完全在外', 'outside', '21-30']],
  );
  // 指标口径不变：客单价指标仍只认精确值，不因筛选口径改变
  assert.equal(metricValue(items[0].row, 'price', 'week', 'exact', false), null);
  for (const includeBand of [false, true]) {
    const result = filterCandidates(items, conditions({ min: '10', max: '20', includeBand }));
    assert.deepEqual(ids(result.items), ['inside'], '区间价整体落入即纳入，不再要求手动勾选');
    assert.equal(result.diagnostics.uncertainPrice, 2);
    assert.equal(result.diagnostics.priceOutOfRange, 1);
    assert.equal(result.diagnostics.missingPrice, 0);
  }
  assert.equal(metricValue(items[0].row, 'price', 'week', 'exact', true)?.hi, 20);
});

test('类目去首尾空白后精确匹配，不把同名前缀类目混入', () => {
  const items = [candidate('match', { category: ' 五金工具 ' }), candidate('prefix', { category: '五金工具配件' }), candidate('missing')];
  const result = filterCandidates(items, conditions({ category: ' 五金工具 ' }));
  assert.deepEqual(ids(result.items), ['match']);
  assert.equal(result.diagnostics.excludedCategory, 2);
});

test('排除旗舰店只排除明确是，未知店铺保留并计入待核', () => {
  const items: Candidate[] = [
    { ...candidate('yes'), flagship: true },
    { ...candidate('no'), flagship: false },
    { ...candidate('unknown'), flagship: null },
  ];
  const result = filterCandidates(items, conditions({ excludeFlagship: true }));
  assert.deepEqual(ids(result.items), ['no', 'unknown']);
  assert.equal(result.diagnostics.excludedFlagship, 1);
  assert.equal(result.diagnostics.unknownFlagship, 1);
  assert.deepEqual(ids(filterCandidates(items, conditions()).items), ['yes', 'no', 'unknown']);
});

test('非法价格条件给出错误，不静默放开筛选；执行不修改条件或商品', () => {
  const items = [candidate('one', { price: 15 })];
  for (const overrides of [{ min: '十元', max: '20' }, { min: '30', max: '20' }]) {
    const input = conditions(overrides), before = structuredClone({ input, items });
    const result = filterCandidates(items, input);
    assert.ok(result.diagnostics.errors.length > 0);
    assert.equal(result.items.length, 0);
    assert.deepEqual({ input, items }, before);
  }
});

test('身份优先来源和商品ID，其次链接；无ID同名商品按原行区分', () => {
  const original = candidate('101', { sourceRow: 1 });
  assert.equal(productKey(original.row), productKey({ ...original.row, sourceRow: 99, name: '名称更新' }));
  assert.notEqual(productKey(original.row), productKey({ ...original.row, sourceKey: '另一来源' }));
  const link = { name: '同名', sourceKey: 'fixture', url: 'https://example.invalid/product/1', sourceRow: 1 };
  assert.equal(productKey(link), productKey({ ...link, sourceRow: 2 }));
  assert.notEqual(productKey(link), productKey({ ...link, url: 'https://example.invalid/product/2' }));
  const anonymous = { name: '同名', sourceKey: 'fixture', category: '五金', store: '甲店', sourceRow: 1 };
  assert.notEqual(productKey(anonymous), productKey({ ...anonymous, sourceRow: 2 }));
  assert.equal(productKey(anonymous), productKey(structuredClone(anonymous)));
});

test('换一批按商品身份去重、跳过已看，不消耗或修改调用方seen集合', () => {
  const a = candidate('a'), duplicate = candidate('a', { name: '同ID另一名称' });
  const items = [a, duplicate, ...'bcdefgh'.split('').map(id => candidate(id))];
  const seen = new Set([productKey(a.row)]), before = [...seen];
  assert.deepEqual(ids(nextBatch(items, seen, 3)), ['b', 'c', 'd']);
  assert.deepEqual([...seen], before);
  assert.deepEqual(ids(nextBatch(items, before, 3)), ['b', 'c', 'd']);
  assert.equal(nextBatch(items, [], 20).length, 8);
  assert.equal(nextBatch(items, []).length, 6);
  assert.equal(items.length, 9);
});

test('筛选结果去重并报告重复数，避免同一商品占多个推荐卡位', () => {
  const first = candidate('same'), second = candidate('same', { sourceRow: 2 }), other = candidate('other');
  const result = filterCandidates([first, second, other], conditions());
  assert.deepEqual(ids(result.items), ['same', 'other']);
  assert.equal(result.diagnostics.total, 3);
  assert.equal(result.diagnostics.matched, 2);
  assert.equal(result.diagnostics.duplicateCount, 1);
});

function entry(item: Candidate, selectedConditions: Conditions, overrides: Partial<PoolEntry> = {}): PoolEntry {
  return {
    key: productKey(item.row), item, conditions: structuredClone(selectedConditions),
    criterion: 'qty', direction: 'desc', selectedAt: '2026-12-03T09:00:00+08:00',
    note: '留给客户核实规格', included: true, ...overrides,
  };
}

test('报告仅纳入勾选商品，每品保留入池时条件和窗口，不能套用当前条件', () => {
  const chosenConditions = conditions({ category: '五金', min: '10', max: '20', window: 'week' });
  const currentConditions = conditions({ category: '家居', min: '100', max: '200', window: 'day' });
  const item = candidate('chosen', {
    category: '五金', price: 15, statsEnd: '2026-12-02 23:59:59',
    compassWindows: {
      week: { qty: { lo: 321, hi: 321 }, window: { label: '近7天', begin: '2026-11-26', end: '2026-12-02' } },
      day: { qty: { lo: 12, hi: 12 }, window: { label: '昨日', begin: '2026-12-02', end: '2026-12-02' } },
    },
  });
  const entries = [entry(item, chosenConditions), entry(candidate('not-included'), currentConditions, { included: false })];
  const before = structuredClone(entries);
  const report = buildReport({ generatedAt: '2026-12-03T10:00:00+08:00', conditions: currentConditions, entries, datasetName: '罗盘测试数据', datasetMode: 'import', scopeNote: '仅第3至5页，非全榜' });
  assert.equal(report.products.length, 1);
  const product = report.products[0];
  assert.equal(product.productId, 'chosen');
  assert.deepEqual(product.conditions, chosenConditions);
  assert.equal(product.period.window, 'week');
  assert.equal(product.period.begin, '2026-11-26');
  assert.equal(product.period.end, '2026-12-02');
  assert.match(product.metrics.qty, /321/);
  assert.equal(product.selectedAt, entries[0].selectedAt);
  assert.equal(product.note, entries[0].note);
  assert.deepEqual(entries, before);
  entries[0].conditions.min = '999';
  assert.equal(product.conditions.min, '10', '已生成报告应是条件快照，不随随后编辑变化');
  const markdown = reportMarkdown(report);
  assert.ok(markdown.includes(report.title));
  assert.ok(markdown.includes('chosen'));
  assert.ok(markdown.includes('留给客户核实规格'));
  assert.ok(markdown.includes('仅第3至5页，非全榜'));
  assert.ok(!markdown.includes('not-included'));
});

test('缺指标的报告明确待核，不把缺数写成0或编造人工证据', () => {
  const item = candidate('no-data');
  const report = buildReport({ generatedAt: '2026-12-03T10:00:00+08:00', conditions: conditions(), entries: [entry(item, conditions())], datasetName: '缺数字段测试', datasetMode: 'import' });
  const product = report.products[0];
  for (const criterion of ['gmv', 'qty', 'price', 'rank', 'rankChange', 'clicks', 'videos', 'newOnRank'] as const) {
    assert.equal(product.metrics[criterion], formatMetric(null, criterion));
  }
  assert.ok(product.pending.length > 0, '需要告诉运营哪些证据尚未取得');
  assert.deepEqual(product.manualEvidence, {});
  assert.ok(!product.reasons.some(reason => /(?:增长|上涨)\s*\d+(?:\.\d+)?%|(?:利润|ROI|投产).*(?:达标|保证|可盈利)/.test(reason)));
});

test('报告保留已有人工证据并标为人工输入，不把空值、对象或未知字段写成事实', () => {
  const direct = Object.assign(candidate('direct'), {
    customerEvidence: { sellingPoints: '已实测可折叠，客户待验样', newness: '', fulfillment: '包装货损待供应商确认', customer: '测试客户甲', unexpected: '不应透传', competition: { fabricated: true } },
  });
  const nested = Object.assign(candidate('nested'), {
    customerEvidence: { evidence: { newness: '已按同图搜款，保存了同款链接' } },
  });
  const legacy = Object.assign(candidate('legacy'), {
    v03Record: { evidence: { sellingPoints: '旧记录中的人工卖点线索' } },
  });
  const report = buildReport({ generatedAt: '2026-12-03T10:00:00+08:00', conditions: conditions(), entries: [direct, nested, legacy].map(item => entry(item, conditions())), datasetName: '人工证据测试', datasetMode: 'import' });
  const values = report.products.map(product => Object.values(product.manualEvidence));
  assert.ok(values[0].includes('已实测可折叠，客户待验样'));
  assert.ok(values[0].includes('包装货损待供应商确认'));
  assert.ok(values[0].includes('测试客户甲'));
  assert.ok(!values[0].includes('不应透传'));
  assert.ok(values[0].every(value => typeof value === 'string' && value.trim().length > 0));
  assert.ok(values[1].includes('已按同图搜款，保存了同款链接'));
  assert.ok(values[2].includes('旧记录中的人工卖点线索'));
  const markdown = reportMarkdown(report);
  assert.ok(markdown.includes('已实测可折叠，客户待验样'));
  assert.match(markdown, /人工/);
});

test('报告按真实商品身份去重，重复入池不增加报告商品数', () => {
  const first = candidate('duplicate'), repeated = candidate('duplicate', { sourceRow: 20, name: '同ID改名' });
  const report = buildReport({ generatedAt: '2026-12-03T10:00:00+08:00', conditions: conditions(), entries: [entry(first, conditions()), entry(repeated, conditions()), entry(candidate('other'), conditions())], datasetName: '重复条目测试', datasetMode: 'import' });
  assert.equal(report.products.length, 2);
  assert.deepEqual(report.products.map(product => product.productId), ['duplicate', 'other']);
});

test('无ID或链接的同名商品跨导入保持独立，真实ID和链接仍跨批稳定', () => {
  const headers = ['商品名称', '店铺名称', '产品所属类目', '近7天视频销量'];
  const [oldItem] = fromCsv(headers, [['同名收纳盒', '甲店', '家居', '10']]);
  const [newItem] = fromCsv(headers, [['同名收纳盒', '甲店', '家居', '900']]);
  oldItem.row.recommendationBatchId = 'original-import';
  newItem.row.recommendationBatchId = 'later-import';
  assert.equal(oldItem.row.sourceRow, newItem.row.sourceRow);
  assert.notEqual(productKey(oldItem.row), productKey(newItem.row));
  assert.equal(nextBatch([newItem], [productKey(oldItem.row)]).length, 1);
  const report = buildReport({ generatedAt: '2026-12-03', conditions: conditions(),
    entries: [entry(oldItem, conditions()), entry(newItem, conditions())], datasetName: '新批次', datasetMode: 'import' });
  assert.equal(report.products.length, 2, '旧池快照不应被新导入同名行吞并');
  assert.match(report.products[0].metrics.qty, /10/);
  assert.match(report.products[1].metrics.qty, /900/);
  assert.equal(productKey({ ...oldItem.row, productId: 'known-101' }), productKey({ ...newItem.row, productId: 'known-101' }));
  assert.equal(productKey({ ...oldItem.row, url: 'https://example.invalid/p/101' }), productKey({ ...newItem.row, url: 'https://example.invalid/p/101' }));
});

test('跨批报告逐品保留原数据来源，旧演示商品不能被当前实采批次洗成真实数据', () => {
  const demo = candidate('old-demo', { recommendationDatasetName: '演示批次甲', recommendationDatasetMode: 'demo' });
  const imported = candidate('new-live', { recommendationDatasetName: '罗盘实采批次乙', recommendationDatasetMode: 'import' });
  const unknown = candidate('legacy-without-origin');
  const report = buildReport({ generatedAt: '2026-12-03', conditions: conditions(),
    entries: [demo, imported, unknown].map(item => entry(item, conditions())), datasetName: '当前另一个批次丙', datasetMode: 'import' });
  assert.equal(report.products[0].datasetName, '演示批次甲');
  assert.equal(report.products[0].datasetMode, 'demo');
  assert.equal(report.products[1].datasetName, '罗盘实采批次乙');
  assert.equal(report.products[2].datasetName, '');
  assert.ok(report.notes.some(note => note.includes('报告含虚构演示数据')));
  assert.ok(report.notes.some(note => note.includes('旧池记录未保存')));
  const markdown = reportMarkdown(report);
  assert.match(markdown, /演示批次甲.*虚构演示/);
  assert.match(markdown, /原始数据批次：未记录，待核/);
  assert.ok(!markdown.includes('原始数据批次：当前另一个批次丙'));
});

test('报告将备注保留为字面文本，商品链接拒绝脚本和内嵌凭据', () => {
  const payload = '[伪造官方结论](javascript:alert(1))\n<img src=x onerror=alert(1)>\n# 伪造标题';
  // Synthetic URL user-info verifies rejection; no credentials are embedded in source.
  const credentialUrl = new URL('https://example.invalid/product'); credentialUrl.username = 'synthetic-user'; credentialUrl.password = randomUUID();
  const items = [candidate('script-link', { url: 'javascript:alert(1)' }), candidate('credential-link', { url: credentialUrl.href })];
  const report = buildReport({ generatedAt: '2026-12-03', conditions: conditions(),
    entries: items.map(item => entry(item, conditions(), { note: payload })), datasetName: '注入文本测试', datasetMode: 'import' });
  assert.ok(report.products.every(product => product.url === ''));
  const markdown = reportMarkdown(report);
  assert.doesNotMatch(markdown, /<img\b|<script\b|^# 伪造标题/im);
  assert.doesNotMatch(markdown, /(?<!\\)\[伪造官方结论(?<!\\)\]\(/);
  assert.match(markdown, /伪造官方结论/);
  assert.ok(markdown.includes('&lt;img src=x onerror=alert\\(1\\)&gt;'));
  assert.doesNotMatch(markdown, /user:secret/);
});

test('默认类目加价格主路径纳入完整匹配的区间价，仍不使用估价或跨界区间', () => {
  const items = fromCsv(['商品名称', '商品ID', '产品所属类目', '客单价', '估计成交均价'], [
    ['区间匹配', 'band', '家居', '10-20', ''],
    ['区间跨界', 'crossing', '家居', '5-15', ''],
    ['仅有估价', 'estimated', '家居', '', '15'],
  ]);
  const selected = defaultConditions();
  assert.equal(selected.includeBand, true);
  assert.equal(selected.priceBasis, 'exact');
  Object.assign(selected, { category: '家居', min: '10', max: '20' });
  const result = filterCandidates(items, selected);
  assert.deepEqual(ids(result.items), ['band']);
  assert.equal(result.diagnostics.uncertainPrice, 1);
  assert.equal(result.diagnostics.missingPrice, 1);
  const price = metricValue(result.items[0].row, 'price', selected.window, selected.priceBasis, selected.includeBand);
  assert.match(formatMetric(price, 'price'), /区间待核价/);
  assert.equal(price?.lo, 10);
  assert.equal(price?.hi, 20);
  assert.equal(defaultConditions().category, '', '默认条件工厂不会被上次筛选改写');
});

test('导入类目为唯一筛选来源：保留实际末级类目，不混入演示类目或采集全路径', () => {
  const items = fromCsv(['商品名称', '商品ID', '产品所属类目', '客单价'], [
    ['碗架', 'rack', '厨房置物架', '10-20'],
    ['餐盘', 'plate', '餐具', '18'],
    ['另一碗架', 'rack-2', '厨房置物架', '15'],
  ]);
  const rows = items.map(item => item.row);
  assert.deepEqual(datasetCategories([]), []);
  assert.deepEqual(new Set(datasetCategories(rows)), new Set(['厨房置物架', '餐具']));
  const original = conditions({ category: '家具', min: '10', max: '20', includeBand: true });
  const prepared = conditionsForImportedData(original, rows, false);
  assert.equal(prepared.conditions.category, '', '失效的旧类目不应令新批次空白');
  assert.equal(prepared.conditions.min, '10');
  assert.equal(prepared.conditions.max, '20');
  assert.match(prepared.notes.join(''), /新数据不含“家具”/);
  assert.equal(original.category, '家具', '不改写上一次条件快照');
  assert.equal(filterCandidates(items, prepared.conditions).items.length, 3);
  const retained = conditionsForImportedData({ ...original, category: '厨房置物架' }, rows, false);
  assert.equal(retained.conditions.category, '厨房置物架');
  assert.deepEqual(ids(filterCandidates(items, retained.conditions).items), ['rack', 'rack-2']);
});

test('新采集批次默认采用实际有值窗口，用户主动选择的窗口不会被偷换', () => {
  const items = fromCsv(['商品名称', '商品ID', '罗盘窗口数据'], [[
    '昨日商品', 'yesterday', JSON.stringify({ day: { qty: { lo: 0, hi: 0 }, gmv: { lo: 0, hi: 0 } } }),
  ]]);
  const rows = items.map(item => item.row);
  assert.deepEqual(availableMetricWindows(rows), ['day']);
  const prepared = conditionsForImportedData(defaultConditions(), rows, false);
  assert.equal(prepared.conditions.window, 'day');
  assert.match(prepared.notes.join(''), /实际提供的昨日/);
  assert.equal(metricValue(rows[0], 'qty', prepared.conditions.window)?.lo, 0);
  const explicit = conditionsForImportedData(defaultConditions(), rows, true);
  assert.equal(explicit.conditions.window, 'week');
  assert.match(explicit.notes.join(''), /未提供近7天/);
  assert.equal(metricValue(rows[0], 'qty', 'week'), null);
});

test('只有价格或滚动24小时数据时，不宣称已采到自然日或七天排行数据', () => {
  assert.deepEqual(availableMetricWindows([{ price: 19.9 }]), []);
  assert.deepEqual(availableMetricWindows([{ videoWindow: 1, qtyBand: { lo: 3, hi: 4 } }]), []);
  assert.deepEqual(availableMetricWindows([{ videoWindow: 7, qtyBand: { lo: 3, hi: 4 } }]), ['week']);
  const prepared = conditionsForImportedData(conditions({ min: '100', max: '200' }), [{ price: 19.9 }], false);
  assert.equal(prepared.conditions.min, '100');
  assert.equal(prepared.conditions.max, '200');
  assert.equal(prepared.conditions.window, 'week');
  assert.match(prepared.notes.join(''), /未提供近7天/);
});

test('真实详情CSV进入报告自然日表，保留区间和0，不把汇总或小时值拼成趋势', () => {
  const detail = { weekTrend: { status: 'ready', data: {
    valueKind: '自然日值', units: { gmv: '元', qty: '件', videos: '条' }, points: [
      { date: '2026-12-02', gmv: { lo: 120, hi: 240 }, qty: 0, videos: 3 },
      { date: '2026-12-01', gmv: null, qty: { lo: 10, hi: 20 }, videos: null },
    ],
  } }, realtimeGmv: { status: 'ready', data: { today: [{ hour: '12:00', cumul: 999999 }] } } };
  const [item] = fromCsv(['商品名称', '商品ID', '近7天视频销量', '罗盘详情数据'], [['有日明细', 'daily', '888', JSON.stringify(detail)]]);
  const before = structuredClone(item);
  const points = observedWeekTrend(item.row);
  assert.deepEqual(points.map(point => point.date), ['2026-12-01', '2026-12-02']);
  assert.equal(points[0].gmv, null);
  assert.equal(points[0].qty?.hi, 20);
  assert.equal(points[1].qty?.lo, 0);
  assert.equal(points[1].gmv?.lo, 120);
  assert.equal(points[1].gmv?.hi, 240);
  assert.deepEqual(item, before);
  const report = buildReport({ generatedAt: '2030-01-01', conditions: conditions({ window: 'day' }),
    entries: [entry(item, conditions({ window: 'day' }))], datasetName: '日明细', datasetMode: 'import' });
  assert.deepEqual(report.products[0].dailyTrend, points);
  const markdown = reportMarkdown(report);
  assert.match(markdown, /近7天补采的自然日明细/);
  assert.match(markdown, /2026-12-02.*120–240 元.*0 件.*3 条/);
  assert.doesNotMatch(markdown, /999,999|999999/);
  assert.ok(report.products[0].pending.some(note => note.includes('仅有2个有效日期')));
});

test('月日趋势只从实际7天范围唯一补年，跨年正确，禁止用报告日期补年', () => {
  const row = { compassWindows: { week: { window: { begin: '2026-12-27', end: '2027-01-02' } } },
    compassDetails: { weekTrend: { status: 'ready', data: { points: [
      { date: '01/01', qty: 10 }, { date: '12/31', qty: 5 }, { date: '12/01', qty: 999 }, { date: '2026-02-30', qty: 999 },
    ] } } } };
  assert.deepEqual(observedWeekTrend(row).map(point => point.date), ['2026-12-31', '2027-01-01']);
  assert.deepEqual(observedWeekTrend({ ...row, compassWindows: {} }), []);
  assert.deepEqual(observedWeekTrend({ ...row, compassWindows: { week: { window: { begin: '2026-01-01', end: '2027-01-02' } } } }), []);
});

test('失败详情、累计小时口径和冲突日期不进入日表，错误金额单位不冒充元', () => {
  const points = [{ date: '2026-12-01', qty: 10 }];
  for (const entry of [
    { status: 'failed', data: { points } },
    { status: 'ready', data: { valueKind: '累计值', points } },
  ]) assert.deepEqual(observedWeekTrend({ compassDetails: { weekTrend: entry } }), []);
  const row = { seriesRaw: '1|2|3', qtyBand: { lo: 100, hi: 200 }, compassDetails: { weekTrend: { status: 'ready', data: {
    units: { gmv: '分', qty: '件' }, points: [
      { date: '2026-12-01', gmv: 10000, qty: 5 }, { date: '2026-12-01', gmv: 10000, qty: 6 },
      { date: '2026-12-02', gmv: 10000, qty: 0 },
    ],
  } } } };
  const result = observedWeekTrend(row);
  assert.equal(result.length, 1);
  assert.equal(result[0].date, '2026-12-02');
  assert.equal(result[0].gmv, null);
  assert.equal(result[0].qty?.lo, 0);
  assert.deepEqual(observedWeekTrend({ seriesRaw: '1|2|3', qtyBand: { lo: 100, hi: 200 } }), []);
});

test('窗口商品价格带参与推荐价格范围，但不进入客单价指标', () => {
  const items = fromCsv(
    ['商品名称', '商品ID', '罗盘窗口数据'],
    [['带区间', 'band', JSON.stringify({ week: { rankProduct: { priceBand: { lo: 10, hi: 20 }, shopName: '店铺A' } } })]],
  );
  const row = items[0].row;
  assert.equal(row.price, null);
  assert.equal(row.priceBand, null);
  // 客单价指标仍是缺数据，价格带不冒充成交价
  assert.equal(metricValue(row, 'price', 'week', 'exact', true), null);
  const filtered = filterCandidates(items, conditions({ min: '10', max: '20', includeBand: false }));
  assert.deepEqual(ids(filtered.items), ['band']);
  assert.equal(filtered.diagnostics.missingPrice, 0);
  const tooHigh = filterCandidates(items, conditions({ min: '10', max: '19.9' }));
  assert.deepEqual(tooHigh.items, []);
  assert.equal(tooHigh.diagnostics.uncertainPrice, 1);
});

test('报告使用入池窗口的 rankProduct：店铺、价格带、链接、排名原值与视频保持原样', () => {
  const item = candidate('view', {
    store: '旧店铺',
    compassWindows: {
      day: {
        rank: 3,
        rankChange: -2,
        newOnRank: false,
        gmv: { lo: 100, hi: 200 },
        clicks: { lo: 5, hi: 5 },
        qty: { lo: 2, hi: 2 },
        videos: { lo: 4, hi: 4 },
        window: { label: '昨日', begin: '2026-12-03', end: '2026-12-03', timezone: 'Asia/Shanghai' },
        rankProduct: {
          priceBand: '30-50',
          imageUrl: 'https://cdn.example/v.png',
          shopName: '窗口店铺',
          detailUrl: 'https://compass.example/p/view',
          topVideos: [{ url: 'https://douyin.example/v/1' }, { videoId: 'raw-1' }],
        },
      },
    },
  });
  const chosen = conditions({ window: 'day' });
  const report = buildReport({
    generatedAt: '2026-12-04T10:00:00+08:00',
    conditions: chosen,
    entries: [entry(item, chosen)],
    datasetName: '窗口展示测试',
    datasetMode: 'import',
  });
  const product = report.products[0];
  assert.equal(product.period.window, 'day');
  assert.equal(product.period.label, '昨日');
  assert.equal(product.period.begin, '2026-12-03');
  assert.equal(product.period.timezone, 'Asia/Shanghai');
  assert.equal(product.productView.shopName, '窗口店铺');
  assert.equal(product.productView.priceBandText, '¥30–¥50');
  assert.equal(product.productView.rankChangeText, '-2（方向未提供）');
  assert.equal(product.productView.gmvText, '100–200 元');
  assert.equal(product.productView.topVideos.length, 2);
  assert.equal(product.url, 'https://compass.example/p/view');
  const markdown = reportMarkdown(report);
  assert.ok(markdown.includes('窗口店铺'));
  assert.ok(markdown.includes('¥30–¥50'));
  assert.ok(markdown.includes('排名变化原值 -2'));
  assert.ok(markdown.includes('https://douyin.example/v/1'));
  assert.ok(markdown.includes('时区：Asia/Shanghai'));
});
