// Pure builder for the 服务商格式 detailed selection report.
//
// No DOM, storage, clock or network access. All numbers used for aggregation
// come from the matching pool entry's original window `metricValue`; formatted
// display strings are only copied, never parsed back into amounts.
import {
  WINDOW_OPTIONS,
  metricValue,
  productKey,
  recommendationPriceRange,
  type MetricValue,
  type MetricWindow,
  type PoolEntry,
  type RecommendationReport,
  type ReportProduct,
} from '../recommendation-model.ts';
import {
  rankPriceBandText,
  type RankBand,
  type RankProductDisplay,
} from '../rank-product.ts';
import {
  SERVICE_REPORT_PRICE_BUCKETS,
  SERVICE_REPORT_SCHEMA_VERSION,
  type ServiceReport,
  type ServiceReportCarrierLabel,
  type ServiceReportCarriers,
  type ServiceReportCompetition,
  type ServiceReportCompetitionGroup,
  type ServiceReportDetailRow,
  type ServiceReportHeader,
  type ServiceReportMetricCoverage,
  type ServiceReportMissingDimension,
  type ServiceReportPriceBucket,
  type ServiceReportPriceBucketDefinition,
  type ServiceReportPriceDistribution,
  type ServiceReportPriceExcluded,
  type ServiceReportPriceSource,
  type ServiceReportScaleGroup,
  type ServiceReportSellingPoint,
  type ServiceReportSellingPoints,
  type ServiceReportShopCount,
  type ServiceReportSummary,
  type ServiceReportSummaryItem,
  type ServiceReportUnrecognizedTitle,
  type ServiceReportWindow,
} from './types.ts';

const METRIC_LABELS = {
  gmv: '短视频用户支付金额',
  qty: '短视频成交件数',
  clicks: '短视频点击次数',
  videos: '带货视频数',
} as const;

type MetricField = keyof typeof METRIC_LABELS;
const METRIC_FIELDS: readonly MetricField[] = ['gmv', 'qty', 'clicks', 'videos'];

const text = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value).trim();

const unique = (values: readonly string[]): string[] => [
  ...new Set(values.filter(Boolean)),
];

const numberText = (value: number): string =>
  new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 }).format(value);

const labelForWindow = (window: MetricWindow | ''): string =>
  WINDOW_OPTIONS.find((option) => option.value === window)?.label ??
  (window ? '统计窗口待核' : '未提供统计窗口');

/** Display-only range text; the underlying MetricValue keeps its precision. */
export function serviceReportMetricRange(value: MetricValue | null): string {
  if (!value) return '待核（缺数据）';
  const display =
    value.lo === value.hi
      ? numberText(value.lo)
      : `${numberText(value.lo)}–${numberText(value.hi)}`;
  return `${display}${value.unit ? ` ${value.unit}` : ''}`;
}

function calendarDay(value: unknown): string {
  const raw = text(value);
  const match = raw.match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?$/);
  if (!match) return '';
  const day = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === day
    ? day
    : '';
}

interface MetricAccumulator {
  lo: number;
  hi: number;
  count: number;
  units: Set<string>;
  sources: Set<MetricValue['source']>;
  firstSource: MetricValue['source'] | null;
  estimated: boolean;
}

function createAccumulator(): MetricAccumulator {
  return {
    lo: 0,
    hi: 0,
    count: 0,
    units: new Set<string>(),
    sources: new Set<MetricValue['source']>(),
    firstSource: null,
    estimated: false,
  };
}

function addValue(
  accumulator: MetricAccumulator,
  value: MetricValue | null,
): void {
  if (!value) return;
  accumulator.lo += value.lo;
  accumulator.hi += value.hi;
  accumulator.count += 1;
  accumulator.units.add(value.unit);
  accumulator.sources.add(value.source);
  accumulator.firstSource = accumulator.firstSource ?? value.source;
  accumulator.estimated = accumulator.estimated || value.estimated;
}

function finishAccumulator(
  accumulator: MetricAccumulator,
): MetricValue | null {
  if (!accumulator.count || accumulator.firstSource === null) return null;
  const units = [...accumulator.units];
  return {
    lo: accumulator.lo,
    hi: accumulator.hi,
    estimated: accumulator.estimated,
    source: accumulator.firstSource,
    unit: units[0] ?? '',
  };
}

interface GroupDraft {
  key: string;
  source: string;
  datasetName: string;
  datasetMode: string;
  window: MetricWindow | '';
  windowLabel: string;
  begin: string;
  end: string;
  timezone: string;
  comparable: boolean;
  productKeys: string[];
  accumulators: Record<MetricField, MetricAccumulator>;
  notes: Set<string>;
  missingEntries: number;
}

function createGroupDraft(
  key: string,
  product: ReportProduct,
  window: MetricWindow | '',
  begin: string,
  end: string,
  comparable: boolean,
): GroupDraft {
  return {
    key,
    source: text(product.source) || '来源待核',
    datasetName: text(product.datasetName),
    datasetMode: text(product.datasetMode),
    window,
    windowLabel: text(product.period.label) || labelForWindow(window),
    begin,
    end,
    timezone: text(product.period.timezone),
    comparable,
    productKeys: [],
    accumulators: {
      gmv: createAccumulator(),
      qty: createAccumulator(),
      clicks: createAccumulator(),
      videos: createAccumulator(),
    },
    notes: new Set<string>(),
    missingEntries: 0,
  };
}

function coverageOf(
  accumulator: MetricAccumulator,
  total: number,
): ServiceReportMetricCoverage {
  return { withValue: accumulator.count, total };
}

function finalizeGroup(group: GroupDraft): ServiceReportScaleGroup {
  const total = group.productKeys.length;
  const notes = [...group.notes];
  if (!group.comparable) {
    notes.push(
      '未提供完整且有效的起止日期，该组单独成组，不与其他商品合并比较；不以报告生成时间代替统计日期。',
    );
  }
  if (group.comparable && total === 1) {
    notes.push('该组仅覆盖 1 款商品，区间合计即该品数值，不代表市场总量。');
  }
  if (!group.timezone && group.comparable) {
    notes.push('未提供统计时区，日期口径待核。');
  }
  for (const field of METRIC_FIELDS) {
    const missing = total - group.accumulators[field].count;
    if (missing > 0) {
      notes.push(
        `${METRIC_LABELS[field]}：${missing} 款缺值，未按 0 计入（覆盖 ${group.accumulators[field].count}/${total}）。`,
      );
    }
  }
  if (group.missingEntries > 0) {
    notes.push(
      `${group.missingEntries} 款未匹配到入池记录，未参与金额合计；明细仍按报告快照展示。`,
    );
  }
  if (group.accumulators.gmv.sources.size > 1) {
    notes.push('该组金额来源含多种口径，按来源原值相加，未做二次单位换算。');
  }
  return {
    key: group.key,
    source: group.source,
    datasetName: group.datasetName,
    datasetMode: group.datasetMode,
    window: group.window,
    windowLabel: group.windowLabel,
    begin: group.begin,
    end: group.end,
    timezone: group.timezone,
    comparable: group.comparable,
    productCount: total,
    productKeys: [...group.productKeys],
    gmv: finishAccumulator(group.accumulators.gmv),
    qty: finishAccumulator(group.accumulators.qty),
    clicks: finishAccumulator(group.accumulators.clicks),
    videos: finishAccumulator(group.accumulators.videos),
    coverage: {
      gmv: coverageOf(group.accumulators.gmv, total),
      qty: coverageOf(group.accumulators.qty, total),
      clicks: coverageOf(group.accumulators.clicks, total),
      videos: coverageOf(group.accumulators.videos, total),
    },
    notes,
  };
}

function resolveDetailPrice(
  row: unknown,
  window: MetricWindow,
  view: RankProductDisplay,
): { band: RankBand | null; text: string; source: ServiceReportPriceSource } {
  if (view.priceBandSource === 'window') {
    return view.priceBand
      ? { band: view.priceBand, text: view.priceBandText, source: 'window' }
      : { band: null, text: view.priceBandText, source: 'unparsed' };
  }
  if (view.priceBandSource === 'legacy') {
    return view.priceBand
      ? {
          band: view.priceBand,
          text: `${view.priceBandText}（遗留客单价/区间，非平台窗口价格带）`,
          source: 'legacy',
        }
      : { band: null, text: view.priceBandText, source: 'unparsed' };
  }
  const fallback = recommendationPriceRange(row, window);
  if (fallback) {
    return {
      band: fallback,
      text: `${rankPriceBandText(fallback)}（遗留客单价/区间，非平台窗口价格带）`,
      source: 'legacy',
    };
  }
  return { band: null, text: '未提供', source: 'missing' };
}

function bucketForBand(
  band: RankBand,
): ServiceReportPriceBucketDefinition | null {
  return (
    SERVICE_REPORT_PRICE_BUCKETS.find(
      (bucket) =>
        band.lo >= bucket.min &&
        (bucket.max === null || band.hi < bucket.max),
    ) ?? null
  );
}

interface PriceDraft {
  bucketKeys: Map<string, string[]>;
  spanning: ServiceReportPriceExcluded;
  missing: ServiceReportPriceExcluded;
  unparsed: ServiceReportPriceExcluded;
  sourceCounts: ServiceReportPriceDistribution['sourceCounts'];
}

function distributePrices(
  details: readonly ServiceReportDetailRow[],
  bands: ReadonlyMap<string, RankBand | null>,
): ServiceReportPriceDistribution {
  const draft: PriceDraft = {
    bucketKeys: new Map<string, string[]>(
      SERVICE_REPORT_PRICE_BUCKETS.map(
        (bucket): [string, string[]] => [bucket.key, []],
      ),
    ),
    spanning: { count: 0, productKeys: [], raws: [] },
    missing: { count: 0, productKeys: [], raws: [] },
    unparsed: { count: 0, productKeys: [], raws: [] },
    sourceCounts: { window: 0, legacy: 0, missing: 0, unparsed: 0 },
  };
  for (const detail of details) {
    draft.sourceCounts[detail.priceBandSource] += 1;
    // The band comes from the same frozen lookup used to build the detail;
    // display text is never parsed back into a bucket.
    const band = bands.get(detail.key) ?? null;
    if (detail.priceBandSource === 'missing') {
      draft.missing.count += 1;
      draft.missing.productKeys.push(detail.key);
      draft.missing.raws.push(detail.priceBandText);
      continue;
    }
    if (detail.priceBandSource === 'unparsed') {
      draft.unparsed.count += 1;
      draft.unparsed.productKeys.push(detail.key);
      draft.unparsed.raws.push(detail.priceBandText);
      continue;
    }
    if (!band) {
      draft.unparsed.count += 1;
      draft.unparsed.productKeys.push(detail.key);
      draft.unparsed.raws.push(detail.priceBandText);
      continue;
    }
    const bucket = bucketForBand(band);
    if (!bucket) {
      draft.spanning.count += 1;
      draft.spanning.productKeys.push(detail.key);
      draft.spanning.raws.push(detail.priceBandText);
      continue;
    }
    const keys = draft.bucketKeys.get(bucket.key);
    if (keys) keys.push(detail.key);
  }
  const buckets: ServiceReportPriceBucket[] = SERVICE_REPORT_PRICE_BUCKETS.map(
    (bucket) => ({
      key: bucket.key,
      label: bucket.label,
      min: bucket.min,
      max: bucket.max,
      count: (draft.bucketKeys.get(bucket.key) ?? []).length,
      productKeys: [...(draft.bucketKeys.get(bucket.key) ?? [])],
    }),
  );
  return {
    buckets,
    spanning: draft.spanning,
    missing: draft.missing,
    unparsed: draft.unparsed,
    total: details.length,
    sourceCounts: draft.sourceCounts,
    notes: [
      '固定价格档为半开区间 [下限, 上限)：单值 0 计入首个价格档，等于端点值计入下一价格档。',
      '每款商品最多计入一个价格档；价格区间跨多个价格档时单列，不重复计数，不取中点。',
      '缺价格不计为 0；有原值但无法解析时单列，不借其他字段或窗口。',
      '价格带仅描述本次样本的商品标价区间，不代表成交价、GMV 或客单价。',
      ...(draft.sourceCounts.legacy > 0
        ? [
            '部分商品使用遗留客单价/区间作为价格带，已标明来源，不是平台窗口价格带。',
          ]
        : []),
    ],
  };
}

const SELLING_POINT_RULES: ReadonlyArray<{
  key: string;
  label: string;
  terms: readonly string[];
}> = [
  { key: 'portable', label: '便携', terms: ['便携', '随身', '迷你'] },
  { key: 'wireless', label: '无线', terms: ['无线', '充电式'] },
  { key: 'insulated', label: '保温', terms: ['保温', '保冷'] },
  { key: 'foldable', label: '可折叠', terms: ['折叠', '可折'] },
  { key: 'rechargeable', label: '可充电', terms: ['可充电', '锂电'] },
  { key: 'multiFunction', label: '多功能', terms: ['多功能', '一物多用'] },
  { key: 'largeCapacity', label: '大容量', terms: ['大容量', '超大容量'] },
  { key: 'stainless', label: '不锈钢', terms: ['不锈钢', '304'] },
  { key: 'silent', label: '静音', terms: ['静音', '低噪'] },
  { key: 'waterproof', label: '防水', terms: ['防水', '防泼'] },
];

function collectSellingPoints(
  details: readonly ServiceReportDetailRow[],
): ServiceReportSellingPoints {
  const clues: ServiceReportSellingPoint[] = [];
  const recognized = new Set<string>();
  for (const rule of SELLING_POINT_RULES) {
    const matched = details.filter((detail) =>
      rule.terms.some((term) => detail.name.includes(term)),
    );
    if (!matched.length) continue;
    matched.forEach((detail) => recognized.add(detail.key));
    clues.push({
      key: rule.key,
      label: rule.label,
      productCount: matched.length,
      productKeys: matched.map((detail) => detail.key),
      basis: 'title-rule',
      rule: `商品标题包含${rule.terms.map((term) => `「${term}」`).join('或')}`,
      caveat: '标题线索（规则生成），不代表该词促成热销，也不能证明热销原因。',
    });
  }
  const unrecognized: ServiceReportUnrecognizedTitle[] = details
    .filter((detail) => !recognized.has(detail.key))
    .map((detail) => ({ key: detail.key, name: detail.name }));
  return {
    clues: clues.sort(
      (a, b) => b.productCount - a.productCount || a.key.localeCompare(b.key),
    ),
    unrecognized,
    notes: [
      '卖点仅来自商品标题的字面匹配，由固定规则生成，不是平台卖点标签。',
      '未识别到预设词的标题原文列为待人工核实，不能据此判断商品没有卖点。',
      '标题线索不能说明某个词推动了销量或成交，也不构成行业结论。',
    ],
  };
}

function collectCarriers(
  details: readonly ServiceReportDetailRow[],
): ServiceReportCarriers {
  const labels = new Map<string, string[]>();
  const returnedVideoKeys: string[] = [];
  let returnedVideoCount = 0;
  for (const detail of details) {
    const label = text(detail.videoOverlayLabel);
    if (label && label !== '未提供') {
      labels.set(label, [...(labels.get(label) ?? []), detail.key]);
    }
    if (detail.returnedVideoCount > 0) {
      returnedVideoKeys.push(detail.key);
      returnedVideoCount += detail.returnedVideoCount;
    }
  }
  const overlayLabels: ServiceReportCarrierLabel[] = [...labels.entries()]
    .map(([label, productKeys]) => ({
      label,
      productCount: productKeys.length,
      productKeys,
    }))
    .sort((a, b) => b.productCount - a.productCount);
  return {
    overlayLabels,
    withOverlayLabelCount: overlayLabels.reduce(
      (sum, entry) => sum + entry.productCount,
      0,
    ),
    returnedVideoProducts: returnedVideoKeys.length,
    returnedVideoCount,
    returnedVideoKeys,
    distributionAvailable: false,
    notes: [
      'videoOverlayLabel 只是来源叠层标记，不是成交归因，也不能当作载体占比。',
      'topVideos 仅表示已返回的短视频素材（非载体占比），不代表全部成交来源。',
      '本次采集数据没有载体类型字段，无法输出视频/直播等载体分布；本榜属于短视频榜不等于 100% 视频成交。',
    ],
  };
}

function missingDimensions(): ServiceReportMissingDimension[] {
  return [
    {
      key: 'adSpend',
      label: '广告花费',
      reason: '本次采集数据未提供广告花费字段，不能计算投放消耗或成本。',
    },
    {
      key: 'impressions',
      label: '曝光量',
      reason: '本次采集数据未提供曝光量字段，不能计算曝光相关效率。',
    },
    {
      key: 'roi',
      label: 'ROI（投入产出比）',
      reason: '缺少广告花费及对应成交口径，不计算、不推断 ROI。',
    },
    {
      key: 'city',
      label: '货主城市',
      reason: '本次采集数据没有货主城市字段，也不从店铺名或标题解析地址。',
    },
    {
      key: 'audience',
      label: '买家人群',
      reason: '本次采集数据没有买家人群字段，不推断年龄、性别或消费层级。',
    },
    {
      key: 'comparablePeriod',
      label: '可比期',
      reason:
        '本次仅有单一窗口快照，没有历史同窗口可比期，不计算同比、环比或增长趋势。',
    },
    {
      key: 'carrierType',
      label: '载体类型分布',
      reason:
        '本次采集数据没有明确载体类型字段，只能列出源标记和已返回视频素材数量。',
    },
  ];
}

function priceRangeText(report: RecommendationReport): {
  text: string;
  mixed: boolean;
} {
  const conditionList = report.products.length
    ? report.products.map((product) => product.conditions)
    : [report.conditions];
  const ranges = unique(
    conditionList.map((item) => {
      const min = text(item.min);
      const max = text(item.max);
      if (min && max) return `${min}–${max} 元`;
      if (min) return `≥${min} 元`;
      if (max) return `≤${max} 元`;
      return '不限';
    }),
  );
  if (!ranges.length) return { text: '不限', mixed: false };
  if (ranges.length === 1) return { text: ranges[0], mixed: false };
  return {
    text: `多组价格条件（${ranges.length} 种），见各商品入池条件`,
    mixed: true,
  };
}

function windowTextOf(windows: readonly ServiceReportWindow[]): string {
  if (!windows.length) return '统计窗口与起止时间未提供。';
  if (windows.length === 1) {
    const window = windows[0];
    return `${window.label} · ${window.begin || '起始日期待核'} 至 ${
      window.end || '截止日期待核'
    }${window.timezone ? `（${window.timezone}）` : ''}`;
  }
  return `含 ${windows.length} 个窗口/日期区间（不合并）：${windows
    .map(
      (window) =>
        `${window.label} ${window.begin || '起始待核'} 至 ${
          window.end || '截止待核'
        }`,
    )
    .join('；')}`;
}

function buildHeader(
  report: RecommendationReport,
  details: readonly ServiceReportDetailRow[],
  windows: ServiceReportWindow[],
  keyword: string,
): ServiceReportHeader {
  const categories = unique(details.map((detail) => detail.category));
  const sources = unique(details.map((detail) => detail.source));
  const datasetNames = unique(details.map((detail) => detail.datasetName));
  const datasetModes = unique(details.map((detail) => detail.datasetMode));
  const price = priceRangeText(report);
  const keywordValue = text(keyword);
  return {
    title: '详细选品报告（服务商格式）',
    categories,
    categoryText: categories.length
      ? categories.join('、')
      : '未指定（商品未提供类目）',
    keyword: keywordValue,
    keywordText: keywordValue
      ? `${keywordValue}（沿用小盘筛选）`
      : '未指定（本次未按关键词筛选）',
    windowText: windowTextOf(windows),
    windows,
    priceRangeText: price.text,
    priceRangeIsMixed: price.mixed,
    sources,
    datasetNames,
    datasetModes,
    selectedCount: details.length,
    generatedAt: text(report.generatedAt),
    sampleNote: `仅本次入选样本（${details.length} 款），不是市场总量、行业份额或平台大盘。`,
    keywordNote: keywordValue
      ? '关键词沿用小盘已有的标题/店铺搜索条件，仅说明本次入选范围，不是新的平台搜索。'
      : '本次未设置关键词，标题/店铺范围以实际勾选商品为准。',
  };
}

function buildSummary(
  details: readonly ServiceReportDetailRow[],
  groups: readonly ServiceReportScaleGroup[],
  competition: ServiceReportCompetition,
  price: ServiceReportPriceDistribution,
  selling: ServiceReportSellingPoints,
  header: ServiceReportHeader,
): ServiceReportSummary {
  const findings: ServiceReportSummaryItem[] = [];
  const actions: ServiceReportSummaryItem[] = [];
  findings.push({
    text: `本次入选 ${details.length} 款商品，来自 ${header.sources.length} 个来源、${
      header.datasetNames.length
    } 个已记录的原数据批次，按来源/批次/窗口/起止日期分为 ${
      groups.length
    } 个统计组。`,
    basis: '本次勾选商品与各品入池条件；不同来源、批次、窗口或日期不合并。',
    ruleGenerated: true,
  });
  const sortedGroups = [...groups].sort(
    (a, b) => b.productCount - a.productCount,
  );
  const mainGroup = sortedGroups.find((group) => !!group.gmv) ?? sortedGroups[0];
  if (mainGroup?.gmv) {
    findings.push({
      text: `${mainGroup.source} · ${mainGroup.windowLabel}（${
        mainGroup.begin || '起始待核'
      } 至 ${mainGroup.end || '截止待核'}）：${
        mainGroup.coverage.gmv.withValue
      }/${mainGroup.productCount} 款有 GMV，区间合计 ${serviceReportMetricRange(
        mainGroup.gmv,
      )}。`,
      basis: '同一分组内按各品原榜金额区间的上下界求和；缺值不计 0，真实 0 参与。',
      ruleGenerated: true,
    });
  } else {
    findings.push({
      text: '未取得可同组汇总的 GMV 数值，金额相关结论留空待核，不按 0 计算。',
      basis: '各品原榜金额区间为空或分组不可合并。',
      ruleGenerated: true,
    });
  }
  const topBucketCount = price.buckets.reduce(
    (max, bucket) => (bucket.count > max ? bucket.count : max),
    0,
  );
  // Every bucket holding the highest count is named, so a tie is never
  // reported as a single "most" bucket.
  const topBuckets = price.buckets.filter(
    (bucket) => bucket.count > 0 && bucket.count === topBucketCount,
  );
  if (topBuckets.length) {
    const bucketNames = topBuckets
      .map((bucket) => `「${bucket.label}」`)
      .join('、');
    findings.push({
      text:
        topBuckets.length > 1
          ? `价格带分布中${bucketNames}并列第一，各 ${topBucketCount} 款；跨价格档未计入单一价格档 ${price.spanning.count} 款、缺价 ${price.missing.count} 款。`
          : `价格带分布中${bucketNames}有 ${topBucketCount} 款，跨价格档未计入单一价格档 ${price.spanning.count} 款、缺价 ${price.missing.count} 款。`,
      basis: '每品价格带按固定半开区间最多计入一个价格档，跨价格档与缺价单列，不重复计数。',
      ruleGenerated: true,
    });
  }
  const mainCompetition = [...competition.groups].sort(
    (a, b) => b.productCount - a.productCount,
  )[0];
  const topShopCount = mainCompetition
    ? mainCompetition.shops.reduce(
        (max, shop) => (shop.productCount > max ? shop.productCount : max),
        0,
      )
    : 0;
  const topShops = mainCompetition
    ? mainCompetition.shops.filter(
        (shop) => shop.productCount > 0 && shop.productCount === topShopCount,
      )
    : [];
  if (mainCompetition && topShops.length) {
    findings.push({
      text:
        topShops.length > 1
          ? `同组店铺名计数${topShops
              .map((shop) => `「${shop.shopName}」`)
              .join('、')}并列第一，各覆盖 ${topShopCount}/${mainCompetition.productCount} 款。`
          : `同组店铺名计数最多为「${topShops[0].shopName}」，覆盖 ${topShopCount}/${mainCompetition.productCount} 款。`,
      basis: '同组内按店铺名称原文计数；没有店铺 ID，同名不证明同一主体，不推断竞争程度或市场份额。',
      ruleGenerated: true,
    });
  }
  const topClueCount = selling.clues.length ? selling.clues[0].productCount : 0;
  const topClues = selling.clues.filter(
    (clue) => clue.productCount > 0 && clue.productCount === topClueCount,
  );
  if (topClues.length) {
    findings.push({
      text:
        topClues.length > 1
          ? `标题线索命中${topClues
              .map((clue) => `「${clue.label}」`)
              .join('、')}并列第一，各涉及 ${topClueCount} 款。`
          : `标题线索命中最多为「${topClues[0].label}」，涉及 ${topClueCount} 款。`,
      basis: '商品标题字面匹配预设词（规则生成），不代表该词促成热销。',
      ruleGenerated: true,
    });
  }

  const missingShop = competition.groups.reduce(
    (sum, group) => sum + group.missingShopCount,
    0,
  );
  if (missingShop > 0) {
    actions.push({
      text: `${missingShop} 款商品未提供店铺名称，需回源补齐后再评估店铺分布。`,
      basis: '同组店铺名计数发现缺项；缺失不推定为无店铺。',
      ruleGenerated: true,
    });
  }
  if (price.spanning.count > 0) {
    actions.push({
      text: `${price.spanning.count} 款商品价格区间跨多个价格档，未计入单一价格档；需核实实际规格和成交价后人工判断价格档。`,
      basis: '跨价格档商品只列一次，未取中点或重复计数。',
      ruleGenerated: true,
    });
  }
  if (selling.unrecognized.length > 0) {
    actions.push({
      text: `${selling.unrecognized.length} 款标题未识别预设卖点词，需人工查看标题原文核实，不能判定没有卖点。`,
      basis: '卖点规则仅覆盖有限字面词。',
      ruleGenerated: true,
    });
  }
  if (header.windows.length > 1) {
    actions.push({
      text: `本次快照含 ${header.windows.length} 个窗口/日期区间，需按分组分别解读，不能跨组相加或比较。`,
      basis: '分组键包含来源、批次、窗口、起止日期和时区。',
      ruleGenerated: true,
    });
  }
  actions.push({
    text: '补齐广告花费、曝光量、ROI、货主城市、买家人群和可比期数据前，不形成投放或行业结论。',
    basis: '本次采集数据缺少上述字段，相关章节只说明缺项。',
    ruleGenerated: true,
  });

  return {
    ruleGenerated: true,
    disclosure:
      '以下发现与建议由固定规则基于本次勾选快照生成，不调用模型，不代表平台、行业或投放结论。',
    findings,
    actions,
  };
}

function detailsByKey(
  details: readonly ServiceReportDetailRow[],
): Map<string, ServiceReportDetailRow> {
  return new Map(details.map((detail) => [detail.key, detail]));
}

function buildCompetition(
  groups: readonly ServiceReportScaleGroup[],
  detailMap: ReadonlyMap<string, ServiceReportDetailRow>,
): ServiceReportCompetition {
  const competitionGroups: ServiceReportCompetitionGroup[] = groups.map(
    (group) => {
      const shops = new Map<string, string[]>();
      let missingShopCount = 0;
      for (const key of group.productKeys) {
        const detail = detailMap.get(key);
        const shopName = text(detail?.shopName);
        if (!shopName) {
          missingShopCount += 1;
          continue;
        }
        shops.set(shopName, [...(shops.get(shopName) ?? []), key]);
      }
      const counts: ServiceReportShopCount[] = [...shops.entries()]
        .map(([shopName, productKeys]) => ({
          shopName,
          productCount: productKeys.length,
          productKeys,
        }))
        .sort(
          (a, b) =>
            b.productCount - a.productCount ||
            a.shopName.localeCompare(b.shopName, 'zh-CN'),
        );
      return {
        key: group.key,
        source: group.source,
        datasetName: group.datasetName,
        windowLabel: group.windowLabel,
        begin: group.begin,
        end: group.end,
        comparable: group.comparable,
        productCount: group.productCount,
        shopCount: counts.length,
        missingShopCount,
        shops: counts,
      };
    },
  );
  return {
    shopIdentity: 'name',
    groups: competitionGroups,
    notes: [
      '本次采集数据没有店铺 ID，同组店铺只按名称原文计数；同名不证明同一主体。',
      '店铺集中度不代表竞争程度或市场份额，也不推断平台流量分配。',
      '未提供店铺名称的商品单列为缺项，不推定为无店铺。',
    ],
  };
}

/**
 * Build the structured service-provider report from the already-generated
 * recommendation report and the pool entries that produced it.
 *
 * `report.products` is the authoritative selected snapshot: entries that were
 * not selected (or not in the report) never add products, shops or amounts.
 */
export function buildServiceReport(
  report: RecommendationReport,
  entries: readonly PoolEntry[],
  keyword: string,
): ServiceReport {
  // Selection is governed by report.products only; the entry index is just a
  // lookup for the original window metrics of those selected keys.
  const entryByKey = new Map<string, PoolEntry>();
  for (const entry of entries) {
    const key = productKey(entry.item.row);
    if (!entryByKey.has(key)) entryByKey.set(key, entry);
  }

  const details: ServiceReportDetailRow[] = [];
  const detailBandByKey = new Map<string, RankBand | null>();
  const groups = new Map<string, GroupDraft>();
  const windows = new Map<string, ServiceReportWindow>();
  const seenProducts = new Set<string>();

  for (const product of report.products) {
    if (seenProducts.has(product.key)) continue;
    seenProducts.add(product.key);
    const entry = entryByKey.get(product.key);
    const view = product.productView;
    const windowValue: MetricWindow | '' =
      entry?.conditions.window ?? product.period.window;
    const beginRaw = text(product.period.begin);
    const endRaw = text(product.period.end);
    const normalizedBegin = calendarDay(beginRaw);
    const normalizedEnd = calendarDay(endRaw);
    const begin = normalizedBegin || beginRaw;
    const end = normalizedEnd || endRaw;
    const comparable = !!(
      windowValue &&
      normalizedBegin &&
      normalizedEnd &&
      normalizedBegin <= normalizedEnd
    );
    const price = resolveDetailPrice(
      entry?.item.row,
      product.period.window,
      view,
    );
    const gmv = entry
      ? metricValue(entry.item.row, 'gmv', entry.conditions.window)
      : null;
    const qty = entry
      ? metricValue(entry.item.row, 'qty', entry.conditions.window)
      : null;
    const clicks = entry
      ? metricValue(entry.item.row, 'clicks', entry.conditions.window)
      : null;
    const videos = entry
      ? metricValue(entry.item.row, 'videos', entry.conditions.window)
      : null;
    const windowLabel =
      text(product.period.label) ||
      labelForWindow(windowValue) ||
      '统计窗口待核';
    const detail: ServiceReportDetailRow = {
      key: product.key,
      name: text(product.name) || '未命名商品',
      productId: text(product.productId),
      shopName: text(view.shopName),
      category: text(product.category),
      window: windowValue,
      windowLabel,
      begin,
      end,
      timezone: text(product.period.timezone),
      source: text(product.source) || '来源待核',
      datasetName: text(product.datasetName),
      datasetMode: text(product.datasetMode),
      rankText: text(view.rankText),
      rankChangeText: text(view.rankChangeText),
      priceBandText: price.text,
      priceBandSource: price.source,
      gmvText: text(view.gmvText),
      clicksText: text(view.clicksText),
      qtyText: text(view.qtyText),
      videosText: text(view.videosText),
      videoOverlayLabel: text(view.videoOverlayLabel),
      returnedVideoCount: view.topVideos.length,
      selectedAt: text(product.selectedAt),
      note: text(product.note),
      gmv,
      qty,
      clicks,
      videos,
    };
    detailBandByKey.set(detail.key, price.band);
    details.push(detail);

    const groupKey = comparable
      ? `group:${detail.source}|${detail.datasetName}|${detail.datasetMode}|${windowValue}|${begin}|${end}|${detail.timezone}`
      : `single:${product.key}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = createGroupDraft(
        groupKey,
        product,
        windowValue,
        begin,
        end,
        comparable,
      );
      groups.set(groupKey, group);
    }
    group.productKeys.push(product.key);
    if (entry) {
      addValue(group.accumulators.gmv, gmv);
      addValue(group.accumulators.qty, qty);
      addValue(group.accumulators.clicks, clicks);
      addValue(group.accumulators.videos, videos);
    } else {
      group.missingEntries += 1;
    }

    const windowKey = `${windowValue}|${begin}|${end}|${detail.timezone}`;
    const headerWindow = windows.get(windowKey);
    if (headerWindow) {
      headerWindow.productCount += 1;
    } else {
      windows.set(windowKey, {
        window: windowValue,
        label: windowLabel,
        begin,
        end,
        timezone: detail.timezone,
        productCount: 1,
        comparable,
      });
    }
  }

  const scaleGroups = [...groups.values()].map(finalizeGroup);
  const detailMap = detailsByKey(details);
  const competition = buildCompetition(scaleGroups, detailMap);
  const priceDistribution = distributePrices(details, detailBandByKey);
  const sellingPoints = collectSellingPoints(details);
  const carriers = collectCarriers(details);
  const header = buildHeader(report, details, [...windows.values()], keyword);

  const limits = [
    '本报告仅为本次勾选快照的样本描述，不构成市场总量、行业份额、竞争程度或投放效果结论。',
    '规模合计只在来源、原数据批次、统计窗口、起止日期及时区都一致的分组内进行；缺起止日期的商品单独成组，不合并比较。',
    '金额与件数保留来源区间的上下界，缺值不按 0 计；真实 0 参与合计，未做二次金额换算。',
    '标题卖点只是规则识别的字面线索，不代表真实热销原因，也不能证明某个词推动成交。',
    '本次未取得广告花费、曝光量、ROI、货主城市、买家人群及可比期，不推断对应行业结论。',
    '价格带按固定半开区间计入价格档，每品最多计入一个价格档；跨价格档商品单列，不重复计数，缺价不计 0。',
    '榜单来源标记和已返回视频素材数量不代表载体成交占比；本榜属于短视频榜不等于 100% 视频成交。',
    '单窗口快照不推算增长趋势；旧版逐品自然日明细如存在，仅作原文保留，不据此推断增长率。',
    ...[
      ...(report.notes.filter((note) => /演示|旧池|原始批次/.test(note))),
    ],
    ...(details.some((detail) => detail.datasetMode === 'demo')
      ? ['本报告含虚构演示数据（已逐品标注），不能作为真实经营依据。']
      : []),
  ];

  return {
    schemaVersion: SERVICE_REPORT_SCHEMA_VERSION,
    header,
    summary: buildSummary(
      details,
      scaleGroups,
      competition,
      priceDistribution,
      sellingPoints,
      header,
    ),
    scaleGroups,
    competition,
    priceDistribution,
    sellingPoints,
    carriers,
    missingDimensions: missingDimensions(),
    details,
    limits: unique(limits),
  };
}
