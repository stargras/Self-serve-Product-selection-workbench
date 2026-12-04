import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import { completeCollectorCsv } from '../../client/src/pages/selection-workbench/collector/collector-csv.ts';
import type { CollectorResult } from '../../client/src/pages/selection-workbench/collector/collector-types.ts';
import {
  buildReport,
  defaultConditions,
  productKey,
  type Candidate,
  type Conditions,
  type PoolEntry,
  type RecommendationReport,
} from '../../client/src/pages/selection-workbench/recommendation-model.ts';
import { buildServiceReport } from '../../client/src/pages/selection-workbench/service-report/model.ts';
import {
  serviceReportCsv,
  serviceReportMarkdown,
} from '../../client/src/pages/selection-workbench/service-report/markdown.ts';
import {
  isServiceReport,
  type ServiceReport,
  type ServiceReportMissingKey,
} from '../../client/src/pages/selection-workbench/service-report/types.ts';

const WEEK_WINDOW = {
  label: '近7天',
  begin: '2026-11-26',
  end: '2026-12-02',
  timezone: 'Asia/Shanghai',
};

function conditions(overrides: Partial<Conditions> = {}): Conditions {
  return { ...defaultConditions(), window: 'week', ...overrides };
}

function candidate(
  id: string,
  values: Record<string, unknown> = {},
): Candidate {
  return {
    row: {
      name: `商品${id}`,
      source: '抖音电商罗盘',
      sourceKey: '抖音电商罗盘',
      productId: id,
      recommendationDatasetName: '采集批次甲',
      recommendationDatasetMode: 'import',
      ...values,
    },
  };
}

function entry(
  item: Candidate,
  overrides: Partial<PoolEntry> = {},
): PoolEntry {
  return {
    key: productKey(item.row),
    item,
    conditions: conditions(),
    criterion: 'qty',
    direction: 'desc',
    selectedAt: '2026-12-03T09:00:00+08:00',
    note: '',
    included: true,
    ...overrides,
  };
}

function makeReport(
  items: Candidate[],
  included: boolean[],
  chosen: Conditions = conditions(),
  datasetName = '采集批次甲',
  notes: string[] = [],
): { report: RecommendationReport; entries: PoolEntry[] } {
  const entries = items.map((item, index) =>
    entry(item, {
      conditions: chosen,
      included: included[index],
      note: notes[index] ?? '',
    }),
  );
  const report = buildReport({
    generatedAt: '2026-12-04T10:00:00+08:00',
    conditions: chosen,
    entries,
    datasetName,
    datasetMode: 'import',
  });
  return { report, entries };
}

function weekWindow(
  values: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    gmv: { lo: 100, hi: 200 },
    clicks: { lo: 10, hi: 20 },
    qty: { lo: 2, hi: 3 },
    videos: { lo: 1, hi: 1 },
    window: WEEK_WINDOW,
    rankProduct: {
      priceBand: '20-50',
      shopName: '甲店',
      detailUrl: 'https://compass.example/p/1',
      topVideos: [{ url: 'https://douyin.example/v/1' }],
      videoOverlayLabel: '短视频榜',
    },
    ...values,
  };
}

function candidatesWithPrices(): Candidate[] {
  const price = (id: string, band: unknown): Candidate =>
    candidate(id, {
      compassWindows: {
        week: weekWindow({ rankProduct: { priceBand: band, shopName: '甲店' } }),
      },
    });
  return [
    price('zero', 0),
    price('twenty', 20),
    price('fifty', '50'),
    price('hundred', '100'),
    price('twoHundred', '200'),
    price('spanning', '15-60'),
    candidate('missingPrice', {
      compassWindows: {
        week: weekWindow({ rankProduct: { shopName: '甲店' } }),
      },
    }),
  ];
}

function csvText(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows]
    .map((row) =>
      row
        .map((value) => '"' + String(value ?? '').replaceAll('"', '""') + '"')
        .join(','),
    )
    .join('\n');
}

test('真实采集同型CSV：2款勾选1款未勾选，未选ID不进入任何导出', () => {
  const collector: CollectorResult = {
    version: 1,
    name: '罗盘短视频榜采集',
    csv: csvText(
      ['商品名称', '商品ID'],
      [
        ['便携折叠保温杯', 'SR-1'],
        ['无线静音风扇', 'SR-2'],
        ['未勾选商品', 'SR-UNIQUE'],
      ],
    ),
    metadata: { date: '2026-12-04', complete: true },
    products: [
      {
        productId: 'SR-1',
        windows: {
          week: weekWindow({
            rank: 2,
            rankChange: -1,
            gmv: { lo: 100, hi: 200 },
            qty: { lo: 0, hi: 0 },
            clicks: { lo: 10, hi: 20 },
            rankProduct: {
              priceBand: '0-20',
              shopName: '甲店',
              detailUrl: 'https://compass.example/p/1',
              topVideos: [{ url: 'https://douyin.example/v/1' }],
              videoOverlayLabel: '短视频榜',
            },
          }),
        },
      },
      {
        productId: 'SR-2',
        windows: {
          week: weekWindow({
            rank: 8,
            rankChange: 3,
            gmv: { lo: 0, hi: 0 },
            qty: { lo: 5, hi: 5 },
            clicks: { lo: 30, hi: 30 },
            rankProduct: { priceBand: '50-100', shopName: '乙店' },
          }),
        },
      },
      {
        productId: 'SR-UNIQUE',
        windows: {
          week: weekWindow({
            rank: 1,
            gmv: { lo: 99999, hi: 99999 },
            rankProduct: { priceBand: '200+', shopName: '未勾选店铺' },
          }),
        },
      },
    ],
  };
  const completed = completeCollectorCsv(collector);
  const data = Engine.parseCSV(completed, collector.name);
  assert.equal(data.rows.length, 3);
  for (const row of data.rows) {
    row.recommendationDatasetName = '采集批次甲';
    row.recommendationDatasetMode = 'import';
  }
  const rows = new Map<string, unknown>();
  for (const row of data.rows) {
    if (row.productId) rows.set(String(row.productId), row);
  }
  const selectedRows = ['SR-1', 'SR-2'].map((id) => rows.get(id));
  const skipped = rows.get('SR-UNIQUE');
  const items: Candidate[] = [...selectedRows, skipped]
    .filter((row) => row !== undefined)
    .map((row) => ({ row }));

  const chosen = conditions();
  const { report, entries } = makeReport(
    items,
    [true, true, false],
    chosen,
    '采集批次甲',
  );
  const before = structuredClone({ report, entries });
  const service = buildServiceReport(report, entries, '保温');

  assert.equal(report.products.length, 2);
  assert.equal(service.header.selectedCount, 2);
  assert.equal(service.details.length, 2);
  assert.deepEqual(
    service.details.map((detail) => detail.productId),
    ['SR-1', 'SR-2'],
  );
  assert.equal(service.header.keyword, '保温');
  assert.match(service.header.keywordText, /保温/);
  assert.match(service.header.keywordNote, /不是新的平台搜索/);
  assert.equal(service.scaleGroups.length, 1);
  const group = service.scaleGroups[0];
  assert.equal(group.productCount, 2);
  assert.deepEqual(group.gmv, {
    lo: 100,
    hi: 200,
    estimated: false,
    source: 'window',
    unit: '元',
  });
  assert.equal(group.qty?.lo, 5, '真实0参与合计，缺值不计0');
  assert.equal(group.coverage.gmv.withValue, 2);

  const markdown = serviceReportMarkdown(service, report);
  const csv = serviceReportCsv(service);
  for (const exported of [markdown, csv]) {
    assert.ok(exported.includes('SR-1'));
    assert.ok(exported.includes('SR-2'));
    assert.ok(!exported.includes('SR-UNIQUE'));
    assert.ok(!exported.includes('未勾选店铺'));
    assert.ok(!exported.includes('99,999'));
  }
  assert.ok(isServiceReport(service));
  assert.deepEqual({ report, entries }, before, '报告输入不得被改写');
});

test('价格带固定半开区间：0计入首档、端点入下一档、跨档与缺价各计一次', () => {
  const items = candidatesWithPrices();
  const { report, entries } = makeReport(
    items,
    items.map(() => true),
  );
  const service = buildServiceReport(report, entries, '');
  const price = service.priceDistribution;
  assert.deepEqual(
    price.buckets.map((bucket) => bucket.count),
    [1, 1, 1, 1, 1],
  );
  assert.equal(price.buckets[0].productKeys[0], productKey(items[0].row));
  assert.equal(price.buckets[1].productKeys[0], productKey(items[1].row));
  assert.equal(price.buckets[2].productKeys[0], productKey(items[2].row));
  assert.equal(price.buckets[3].productKeys[0], productKey(items[3].row));
  assert.equal(price.buckets[4].productKeys[0], productKey(items[4].row));
  assert.equal(price.spanning.count, 1);
  assert.equal(price.spanning.productKeys[0], productKey(items[5].row));
  assert.equal(price.missing.count, 1);
  assert.equal(price.missing.productKeys[0], productKey(items[6].row));
  assert.equal(price.total, 7);
  assert.equal(
    price.buckets.reduce((sum, bucket) => sum + bucket.count, 0) +
      price.spanning.count +
      price.missing.count +
      price.unparsed.count,
    price.total,
    '总数无重漏，每品只归一处',
  );
  assert.ok(price.notes.some((note) => note.includes('半开区间')));
  assert.ok(price.notes.some((note) => note.includes('不取中点')));
});

/** Every user-facing string generated for the report, in one flat list. */
function displayTexts(service: ServiceReport): string[] {
  return [
    service.header.sampleNote,
    service.header.keywordNote,
    service.summary.disclosure,
    ...service.summary.findings.flatMap((item) => [item.text, item.basis]),
    ...service.summary.actions.flatMap((item) => [item.text, item.basis]),
    ...service.limits,
    ...service.scaleGroups.flatMap((group) => group.notes),
    ...service.competition.notes,
    ...service.priceDistribution.notes,
    ...service.sellingPoints.notes,
    ...service.sellingPoints.clues.map((clue) => clue.caveat),
    ...service.carriers.notes,
    ...service.missingDimensions.flatMap((entry) => [entry.label, entry.reason]),
  ];
}

const BANNED_DISPLAY_TERMS = /桶|合同|report\.products|metricValue/;

test('业务读者文案不含技术术语，并列最高值列全名称并标注并列第一', () => {
  const items = [
    candidate('tie-a', {
      name: '便携保温杯',
      compassWindows: {
        week: weekWindow({
          rankProduct: { priceBand: '5-10', shopName: '甲店' },
        }),
      },
    }),
    candidate('tie-b', {
      name: '无线风扇',
      compassWindows: {
        week: weekWindow({ rankProduct: { priceBand: '60', shopName: '乙店' } }),
      },
    }),
  ];
  const { report, entries } = makeReport(items, [true, true]);
  const service = buildServiceReport(report, entries, '');

  for (const value of displayTexts(service)) {
    assert.doesNotMatch(
      value,
      BANNED_DISPLAY_TERMS,
      `展示文案不应出现技术术语：${value}`,
    );
  }

  const findings = service.summary.findings
    .map((item) => item.text)
    .join('\n');
  assert.match(findings, /并列第一/);
  for (const shop of ['「甲店」', '「乙店」']) {
    assert.ok(findings.includes(shop), `并列店铺应列出 ${shop}`);
  }
  for (const clue of ['「便携」', '「无线」', '「保温」']) {
    assert.ok(findings.includes(clue), `并列标题线索应列出 ${clue}`);
  }
  assert.ok(findings.includes('「¥0–<20」'));
  assert.ok(findings.includes('「¥50–<100」'));

  // 数据侧不变：区间合计、勾选范围、价格档分布与无并列时口径一致。
  assert.deepEqual(
    service.details.map((detail) => detail.productId).sort(),
    ['tie-a', 'tie-b'],
  );
  assert.deepEqual(service.scaleGroups[0].gmv, {
    lo: 200,
    hi: 400,
    estimated: false,
    source: 'window',
    unit: '元',
  });
  assert.deepEqual(
    service.priceDistribution.buckets.map((bucket) => bucket.count),
    [1, 0, 1, 0, 0],
  );

  const markdown = serviceReportMarkdown(service, report);
  const chapters = markdown.split('### 附：旧版逐品依据')[0];
  assert.doesNotMatch(chapters, BANNED_DISPLAY_TERMS);
  assert.match(chapters, /并列第一/);
  assert.ok(chapters.includes('已计入价格档'));
  for (const name of ['甲店', '乙店', '便携', '无线']) {
    assert.ok(chapters.includes(name), `Markdown 应含 ${name}`);
  }
});

test('遗留客单价只作价格带来源，不造平台窗口价带', () => {
  const legacyExact = candidate('legacy-exact', { price: 15 });
  const legacyBand = candidate('legacy-band', {
    compassPriceBand: { lo: 30, hi: 40 },
  });
  const { report, entries } = makeReport([legacyExact, legacyBand], [true, true]);
  const service = buildServiceReport(report, entries, '');
  const exact = service.details.find(
    (detail) => detail.productId === 'legacy-exact',
  );
  const band = service.details.find(
    (detail) => detail.productId === 'legacy-band',
  );
  assert.equal(exact?.priceBandSource, 'legacy');
  assert.match(exact?.priceBandText ?? '', /遗留客单价\/区间/);
  assert.equal(band?.priceBandSource, 'legacy');
  assert.match(band?.priceBandText ?? '', /遗留/);
  assert.equal(service.priceDistribution.sourceCounts.legacy, 2);
  assert.equal(service.priceDistribution.sourceCounts.window, 0);
});

test('同源批次/窗口/起止日期才合并；缺起止日期单品独立且不可比', () => {
  const sameGroupA = candidate('same-a', {
    compassWindows: { week: weekWindow({ gmv: { lo: 10, hi: 20 } }) },
  });
  const sameGroupB = candidate('same-b', {
    compassWindows: { week: weekWindow({ gmv: { lo: 5, hi: 5 } }) },
  });
  const otherDates = candidate('other-dates', {
    compassWindows: {
      week: weekWindow({
        gmv: { lo: 1000, hi: 1000 },
        window: { ...WEEK_WINDOW, begin: '2026-11-25', end: '2026-12-01' },
      }),
    },
  });
  const noDates = candidate('no-dates', {
    compassWindows: {
      week: weekWindow({
        gmv: { lo: 777, hi: 777 },
        window: { label: '近7天' },
      }),
    },
  });
  const { report, entries } = makeReport(
    [sameGroupA, sameGroupB, otherDates, noDates],
    [true, true, true, true],
  );
  const service = buildServiceReport(report, entries, '');
  assert.equal(service.scaleGroups.length, 3);
  const merged = service.scaleGroups.find((group) => group.productCount === 2);
  assert.ok(merged);
  assert.deepEqual(merged.gmv, {
    lo: 15,
    hi: 25,
    estimated: false,
    source: 'window',
    unit: '元',
  });
  assert.equal(
    service.scaleGroups.some((group) => group.gmv?.hi === 1025),
    false,
    '不同起止日期不混加',
  );
  const single = service.scaleGroups.find(
    (group) => group.productKeys[0] === productKey(noDates.row),
  );
  assert.ok(single);
  assert.equal(single.comparable, false);
  assert.equal(single.begin, '');
  assert.equal(single.end, '');
  assert.ok(single.notes.some((note) => note.includes('单独成组')));
  assert.ok(single.notes.some((note) => note.includes('不以报告生成时间代替')));
  assert.equal(service.header.windows.length, 3);
  assert.match(service.header.windowText, /不合并/);
  assert.ok(!serviceReportMarkdown(service, report).includes('2026-12-04 至 2026-12-04'));
});

test('缺指标不按0：可汇总区间覆盖n/total，真实0参与', () => {
  const zeroA = candidate('zero-a', {
    compassWindows: { week: weekWindow({ gmv: { lo: 0, hi: 0 } }) },
  });
  const zeroB = candidate('zero-b', {
    compassWindows: { week: weekWindow({ gmv: 0 }) },
  });
  const missingGmv = candidate('missing-gmv', {
    compassWindows: {
      week: weekWindow({ gmv: undefined, qty: { lo: 3, hi: 3 } }),
    },
  });
  const { report, entries } = makeReport([zeroA, zeroB, missingGmv], [
    true,
    true,
    true,
  ]);
  const service = buildServiceReport(report, entries, '');
  const group = service.scaleGroups[0];
  assert.deepEqual(group.gmv, {
    lo: 0,
    hi: 0,
    estimated: false,
    source: 'window',
    unit: '元',
  });
  assert.equal(group.coverage.gmv.withValue, 2);
  assert.equal(group.coverage.qty.withValue, 3);
  assert.ok(group.notes.some((note) => note.includes('未按 0 计入')));
  const detail = service.details.find(
    (row) => row.productId === 'missing-gmv',
  );
  assert.equal(detail?.gmv, null);
  assert.equal(detail?.gmvText, '未提供');
});

test('标题卖点只标规则线索，未识别标题留待人工核实', () => {
  const items = [
    candidate('cup', { name: '便携折叠保温杯' }),
    candidate('fan', { name: '无线便携风扇' }),
    candidate('rack', { name: '普通置物架' }),
  ];
  const { report, entries } = makeReport(items, [true, true, true]);
  const service = buildServiceReport(report, entries, '');
  const clues = service.sellingPoints.clues;
  const labels = clues.map((clue) => clue.label);
  assert.ok(labels.includes('便携'));
  assert.ok(labels.includes('无线'));
  assert.ok(labels.includes('保温'));
  assert.ok(labels.includes('可折叠'));
  const portable = clues.find((clue) => clue.label === '便携');
  assert.equal(portable?.productCount, 2);
  assert.equal(portable?.basis, 'title-rule');
  assert.match(portable?.rule ?? '', /标题包含/);
  assert.match(portable?.caveat ?? '', /标题线索/);
  assert.match(portable?.caveat ?? '', /不代表/);
  assert.equal(service.sellingPoints.unrecognized.length, 1);
  assert.equal(
    service.sellingPoints.unrecognized[0].key,
    productKey(items[2].row),
  );
  const markdown = serviceReportMarkdown(service, report);
  assert.match(markdown, /标题线索/);
  assert.match(markdown, /待人工核实/);
  assert.match(markdown, /不代表该词促成热销/);
});

test('载体、城市、人群、广告花费、曝光、ROI与可比期如实缺项', () => {
  const item = candidate('carrier', {
    compassWindows: {
      week: weekWindow({
        rankProduct: {
          priceBand: '20-50',
          shopName: '甲店',
          topVideos: [
            { url: 'https://douyin.example/v/1' },
            { url: 'https://douyin.example/v/2' },
          ],
          videoOverlayLabel: '短视频榜',
        },
      }),
    },
  });
  const { report, entries } = makeReport([item], [true]);
  const service = buildServiceReport(report, entries, '');
  const keys = service.missingDimensions.map((dimension) => dimension.key);
  const expectedKeys: ServiceReportMissingKey[] = [
    'adSpend',
    'impressions',
    'roi',
    'city',
    'audience',
    'comparablePeriod',
    'carrierType',
  ];
  for (const key of expectedKeys) {
    assert.ok(keys.includes(key), `缺项应保留 ${key}`);
  }
  assert.equal(service.carriers.distributionAvailable, false);
  assert.equal(service.carriers.withOverlayLabelCount, 1);
  assert.equal(service.carriers.overlayLabels[0].label, '短视频榜');
  assert.equal(service.carriers.returnedVideoProducts, 1);
  assert.equal(service.carriers.returnedVideoCount, 2);
  const notes = service.carriers.notes.join(' ');
  assert.match(notes, /不是成交归因/);
  assert.match(notes, /非载体占比/);
  assert.match(notes, /不等于 100% 视频成交/);
  const markdown = serviceReportMarkdown(service, report);
  assert.match(markdown, /缺项：货主城市/);
  assert.match(markdown, /缺项：买家人群/);
  assert.match(markdown, /缺项：ROI/);
  assert.doesNotMatch(markdown, /市场份额[:：]\s*\d/);
});

test('Markdown 八章固定顺序，含头/规则摘要/限制/区间与明细，末章保留旧逐品依据', () => {
  const item = candidate('ordered', {
    name: '便携折叠保温杯',
    compassWindows: { week: weekWindow({ rank: 2, rankChange: -1 }) },
    compassDetails: {
      weekTrend: {
        status: 'ready',
        data: {
          valueKind: '自然日值',
          units: { gmv: '元', qty: '件', videos: '条' },
          points: [
            { date: '2026-12-01', gmv: { lo: 10, hi: 20 }, qty: 1, videos: 1 },
            { date: '2026-12-02', gmv: { lo: 30, hi: 40 }, qty: 2, videos: 0 },
          ],
        },
      },
    },
  });
  // evidenceFor reads the Candidate-level evidence object, not a CSV row field.
  item.customerEvidence = { sellingPoints: '人工卖点线索' };
  const { report, entries } = makeReport(
    [item],
    [true],
    conditions(),
    '采集批次甲',
    ['留给客户核实规格'],
  );
  const service = buildServiceReport(report, entries, '保温');
  const markdown = serviceReportMarkdown(service, report);
  const chapters = [
    '## 报告头',
    '## 规则摘要（可收起）',
    '## 数据与口径限制',
    '## 一、市场规模与趋势',
    '## 二、市场竞争态势',
    '## 三、价格带分布',
    '## 四、商品热销卖点',
    '## 五、载体类型分布',
    '## 六、货主城市分布',
    '## 七、买家人群分布',
    '## 八、商品明细与下载',
  ];
  let cursor = -1;
  for (const heading of chapters) {
    const index = markdown.indexOf(heading);
    assert.ok(index > cursor, `${heading} 应存在且顺序正确`);
    cursor = index;
  }
  assert.ok(markdown.includes('留给客户核实规格'));
  assert.ok(markdown.includes('人工卖点线索'));
  assert.ok(markdown.includes('2026-12-02'));
  assert.ok(markdown.includes('旧版逐品依据'));
  assert.match(markdown, /不推算增长趋势/);
  assert.ok(markdown.includes(service.details[0].rankChangeText));
});

test('Markdown 与 CSV 转义源文本，不能注入标题、HTML或公式', () => {
  const payload = '# 伪造标题\n<img src=x onerror=alert(1)>\n| 管道 | 注入 |';
  const item = candidate('inject', {
    name: payload,
    compassWindows: { week: weekWindow({ rankChange: -2 }) },
  });
  const formula = candidate('formula', { name: '=SUM(1,1)' });
  const { report, entries } = makeReport(
    [item, formula],
    [true, true],
    conditions(),
    '采集批次甲',
    [payload, ''],
  );
  const service = buildServiceReport(report, entries, '');
  const markdown = serviceReportMarkdown(service, report);
  assert.doesNotMatch(markdown, /<img\b/);
  assert.doesNotMatch(markdown, /^# 伪造标题/m);
  assert.ok(markdown.includes('\\# 伪造标题'));
  assert.ok(markdown.includes('\\| 管道 \\| 注入 \\|'));
  assert.doesNotMatch(markdown, /\| 管道 \| 注入 \|/);

  const csv = serviceReportCsv(service);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('\r\n'));
  for (const header of [
    '商品名称',
    '商品ID',
    '店铺名称',
    '统计开始',
    '统计结束',
    '原数据批次',
    '原榜名次变化',
    '价格带',
    '短视频用户支付金额',
    '短视频点击次数',
  ]) {
    assert.ok(csv.includes(`"${header}"`), `CSV 应含字段 ${header}`);
  }
  assert.ok(csv.includes('"# 伪造标题'));
  assert.ok(csv.includes('"\'=SUM(1,1)"'), '公式单元格应加单引号防护');
  assert.ok(csv.includes('"\'-2（方向未提供）"'), '负号开头也需防公式注入');
});

test('isServiceReport 只放行必要展示结构，坏存储返回 false 不抛错', () => {
  const items = [candidate('guard')];
  const { report, entries } = makeReport(items, [true]);
  const service = buildServiceReport(report, entries, '');
  assert.equal(isServiceReport(service), true);
  assert.equal(
    isServiceReport(JSON.parse(JSON.stringify(service))),
    true,
    'JSON 存储往返仍可识别',
  );
  assert.equal(isServiceReport(null), false);
  assert.equal(isServiceReport('report'), false);
  assert.equal(isServiceReport({}), false);
  assert.equal(isServiceReport({ markdown: '# 旧报告' }), false);
  const wrongVersion = { ...service, schemaVersion: 1 };
  assert.equal(isServiceReport(wrongVersion), false);
  const brokenDetails = { ...service, details: [{ name: 1 }] };
  assert.equal(isServiceReport(brokenDetails), false);
  const brokenPrice = { ...service, priceDistribution: null };
  assert.equal(isServiceReport(brokenPrice), false);
  const brokenGroup = {
    ...service,
    scaleGroups: [{ ...service.scaleGroups[0], coverage: null }],
  };
  assert.equal(isServiceReport(brokenGroup), false);
});

test('关键词空值明确未指定；同商品重复入池不重复计数', () => {
  const item = candidate('dedupe', {
    compassWindows: { week: weekWindow() },
  });
  const entries: PoolEntry[] = [
    entry(item),
    entry(item, { note: '重复入池' }),
  ];
  const report = buildReport({
    generatedAt: '2026-12-04T10:00:00+08:00',
    conditions: conditions(),
    entries,
    datasetName: '去重测试',
    datasetMode: 'import',
  });
  assert.equal(report.products.length, 1);
  const service = buildServiceReport(report, entries, '   ');
  assert.equal(service.details.length, 1);
  assert.equal(service.scaleGroups[0].productCount, 1);
  assert.equal(service.header.keyword, '');
  assert.match(service.header.keywordText, /未指定/);
  assert.match(service.header.keywordNote, /未设置关键词/);
});

test('不同原数据批次即使同窗口也分组，不混加金额', () => {
  const batchA = candidate('batch-a', {
    recommendationDatasetName: '批次甲',
    compassWindows: { week: weekWindow({ gmv: { lo: 10, hi: 10 } }) },
  });
  const batchB = candidate('batch-b', {
    recommendationDatasetName: '批次乙',
    compassWindows: { week: weekWindow({ gmv: { lo: 90, hi: 90 } }) },
  });
  const { report, entries } = makeReport([batchA, batchB], [true, true]);
  const service = buildServiceReport(report, entries, '');
  assert.equal(service.scaleGroups.length, 2);
  assert.deepEqual(
    service.scaleGroups.map((group) => group.datasetName).sort(),
    ['批次乙', '批次甲'],
  );
  assert.equal(service.scaleGroups.every((group) => group.productCount === 1), true);
  assert.equal(
    service.scaleGroups.some((group) => group.gmv?.hi === 100),
    false,
  );
  assert.equal(service.header.datasetNames.length, 2);
});

test('同窗口不同平台来源也分组，不混加金额', () => {
  const douyin = candidate('douyin', {
    compassWindows: { week: weekWindow({ gmv: { lo: 1, hi: 1 } }) },
  });
  const chan = candidate('chan', {
    source: '蝉妈妈',
    sourceKey: '蝉妈妈',
    compassWindows: { week: weekWindow({ gmv: { lo: 2, hi: 2 } }) },
  });
  const { report, entries } = makeReport([douyin, chan], [true, true]);
  const service = buildServiceReport(report, entries, '');
  assert.equal(service.scaleGroups.length, 2);
  assert.deepEqual(
    service.scaleGroups.map((group) => group.source).sort(),
    ['抖音电商罗盘', '蝉妈妈'],
  );
  assert.equal(
    service.scaleGroups.some((group) => group.gmv?.hi === 3),
    false,
  );
});

test('不同统计窗口不合并，逐品使用各自入池窗口', () => {
  const weekItem = candidate('week-item', {
    compassWindows: { week: weekWindow({ gmv: { lo: 10, hi: 10 } }) },
  });
  const dayItem = candidate('day-item', {
    compassWindows: {
      day: weekWindow({
        gmv: { lo: 20, hi: 20 },
        window: {
          label: '昨日',
          begin: '2026-12-02',
          end: '2026-12-02',
          timezone: 'Asia/Shanghai',
        },
      }),
    },
  });
  const entries: PoolEntry[] = [
    entry(weekItem, { conditions: conditions({ window: 'week' }) }),
    entry(dayItem, { conditions: conditions({ window: 'day' }) }),
  ];
  const report = buildReport({
    generatedAt: '2026-12-04T10:00:00+08:00',
    conditions: conditions({ window: 'week' }),
    entries,
    datasetName: '窗口分组测试',
    datasetMode: 'import',
  });
  const service = buildServiceReport(report, entries, '');
  assert.equal(service.scaleGroups.length, 2);
  assert.deepEqual(
    service.scaleGroups.map((group) => group.window).sort(),
    ['day', 'week'],
  );
  assert.equal(
    service.scaleGroups.some((group) => group.gmv?.hi === 30),
    false,
  );
  assert.equal(service.details.length, 2);
});
