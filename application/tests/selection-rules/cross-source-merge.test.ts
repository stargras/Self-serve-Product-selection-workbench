import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import { mergeRecordsByIdentity, type MergeConflict, type FieldOrigin, type MergeOrigin } from '../../client/src/pages/selection-workbench/rules/cross-source-merge.ts';

const CSV = [
  '商品ID,产品名称,产品所属类目,客单价,上架日期,选品来源,佣金比例,好评率,在售达人数,近24小时销量,前24小时销量,来源说明,商品规格',
  'SYN-MERGE,虚构跨来源收纳盒,家居收纳,39,2026-11-20,抖音电商罗盘,,,,300,100,完全虚构罗盘同口径完整24小时数据,单只标准款',
  'SYN-MERGE,虚构跨来源收纳盒,家居收纳,,,抖音百应,30%,90%,10,,,完全虚构百应按商品ID补录,单只标准款',
  'SYN-MERGE,虚构跨来源收纳盒,家居收纳,49,,抖音百应,40%,,,,,完全虚构同ID冲突输入需保留核对,单只标准款',
  'SYN-OTHER,虚构跨来源收纳盒,家居收纳,39,2026-11-20,抖音百应,30%,90%,10,300,100,完全虚构同名不同商品ID不应合并,两只加大款',
].join('\n');

test('同 ID 跨来源互补：保留两个 ID，缺字段补齐，冲突保留原值并报告', () => {
  const data = Engine.parseCSV(CSV, '跨来源验收.csv');
  assert.equal(data.rows.length, 2, '同名不同 ID 不合并，应保留 2 个商品');
  assert.equal(data.duplicates, 2, '3 行 SYN-MERGE 合并为 1，合并掉 2 条补充行');
  assert.equal(data.mergeGroups.length, 2);
  assert.equal(data.conflictCount, 2);

  const merge = data.rows.find((row) => row.productId === 'SYN-MERGE');
  assert.ok(merge, 'SYN-MERGE 必须保留');
  assert.equal(merge.price, 39, '价格冲突保留首个来源原值 39，不被 49 覆盖');
  assert.match(merge.commissionRaw, /30%/, '佣金互补为 30%，40% 作为冲突保留核对');
  assert.equal(merge.positiveRateRaw, '90%');
  assert.equal(merge.influencerRaw, '10');
  assert.ok(merge.qty24h, '近 24 小时销量来自罗盘基线，不应丢失');
  assert.ok(merge.previous24h, '前 24 小时销量来自罗盘基线，不应丢失');
  assert.equal(merge.specRaw, '单只标准款');
  // 逐字段来源：佣金/好评/达人互补自百应，销量主来源仍是罗盘基线，不得混为一谈。
  assert.equal(merge.commissionRawSource, '抖音百应');
  assert.equal(merge.positiveRateRawSource, '抖音百应');
  assert.equal(merge.influencerRawSource, '抖音百应');
  assert.equal(merge.source, '抖音电商罗盘', '商品主来源保留首个来源（罗盘销量）');

  const report = merge.crossSource;
  assert.equal(report.mergedRows, 3);
  const conflictFields = report.conflicts.map((c: MergeConflict) => c.field).sort();
  assert.deepEqual(conflictFields, ['佣金比例', '客单价']);
  const priceConflict = report.conflicts.find((c: MergeConflict) => c.field === '客单价');
  assert.equal(priceConflict.original, '39');
  assert.equal(priceConflict.incoming, '49');
  const commissionConflict = report.conflicts.find((c: MergeConflict) => c.field === '佣金比例');
  assert.equal(commissionConflict.originalSource, '抖音百应', '原值 30% 来自第二行百应，来源需精确');
  assert.equal(commissionConflict.incomingSource, '抖音百应');

  const commissionOrigin = report.fieldOrigins.find((f: FieldOrigin) => f.field === '佣金比例');
  assert.ok(commissionOrigin);
  assert.equal(commissionOrigin.source, '抖音百应');
  const sources = report.origins.map((o: MergeOrigin) => o.source);
  assert.ok(sources.includes('抖音电商罗盘') && sources.includes('抖音百应'));

  const other = data.rows.find((row) => row.productId === 'SYN-OTHER');
  assert.ok(other);
  assert.equal(other.specRaw, '两只加大款');
  assert.equal(other.crossSource.mergedRows, 1, '独立 ID 不参与合并');

  // 回归保护：合并后 sourceRow 必须全局唯一，否则下游按行身份去重会抛 Invalid candidate match。
  const sourceRows = data.rows.map((row) => String(row.sourceRow));
  assert.equal(new Set(sourceRows).size, sourceRows.length, 'sourceRow 不得重复');
  assert.deepEqual(sourceRows, ['1', '2']);
  // 原始物理行号仍保留在跨来源报告中可追溯。
  const mergeOriginRows = merge.crossSource.origins.map((o: MergeOrigin) => o.sourceRow);
  assert.deepEqual(mergeOriginRows, [1, 2, 3]);
});

test('合并纯函数：无 ID 无链接的行独立保留，不互相补字段', () => {
  const records = [
    { name: 'A', productId: '', url: '', source: 'S1', commission: '30%' },
    { name: 'B', productId: '', url: '', source: 'S2', commission: '40%' },
  ];
  const result = mergeRecordsByIdentity(records, {
    idOf: (r) => r.productId,
    urlOf: (r) => r.url,
    sourceOf: (r) => r.source,
    noteOf: () => '',
    rowOf: (_r, i) => i + 1,
    passthroughFields: ['source'],
  });
  assert.equal(result.length, 2);
  assert.deepEqual(result.map((m) => m.report.reason), ['standalone', 'standalone']);
  assert.equal(result[0].record.commission, '30%');
  assert.equal(result[1].record.commission, '40%');
});

test('无 ID 同名异规格：不合并，独立保留且 sourceRow 唯一', () => {
  const header = '商品ID,产品名称,产品所属类目,客单价,选品来源,佣金比例,好评率,在售达人数,近24小时销量,前24小时销量,商品规格';
  const noIdCsv = [
    header,
    ',同名异规格盒,家居收纳,39,抖音百应,30%,90%,10,300,100,标准款',
    ',同名异规格盒,家居收纳,39,抖音百应,30%,90%,10,300,100,加大款',
  ].join('\n');
  const data = Engine.parseCSV(noIdCsv, 'no-id.csv');
  assert.equal(data.rows.length, 2, '无 ID 时同名商品不得自动合并');
  assert.deepEqual(data.rows.map((r) => r.specRaw), ['标准款', '加大款']);
  const sourceRows = data.rows.map((r) => String(r.sourceRow));
  assert.equal(new Set(sourceRows).size, sourceRows.length);
});

test('序列列名兼容 en/em dash 与普通连字符，parseCSV 能解析 3–7 日序列', () => {
  const base = '商品ID,产品名称,产品所属类目,客单价,选品来源,SERIES_COL';
  const body = 'SYN-S,序列盒,家居收纳,39,抖音百应,900|950|1000|800';
  for (const seriesHeader of ['3–7日销量序列', '3—7日销量序列', '3-7日销量序列', '3～7日销量序列']) {
    const csv = [base.replace('SERIES_COL', seriesHeader), body].join('\n');
    const parsed = Engine.parseCSV(csv, 'series.csv');
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].seriesRaw, '900|950|1000|800', `${seriesHeader} 应被识别为序列列`);
  }
});
