// Authoritative contract for the "详细选品报告" (服务商格式) snapshot.
//
// Pure data only: no React, DOM, storage, clock or network. Every field is
// derived from the generated RecommendationReport plus the selected pool
// entries, so the page, Markdown and CSV all read the same immutable snapshot.
import type { MetricValue, MetricWindow } from '../recommendation-model.ts';

export const SERVICE_REPORT_SCHEMA_VERSION = 2;

export interface ServiceReportWindow {
  window: MetricWindow | '';
  label: string;
  begin: string;
  end: string;
  timezone: string;
  productCount: number;
  comparable: boolean;
}

export interface ServiceReportHeader {
  title: string;
  /** 本次入选商品的类目原文（去重）；未提供时为空数组。 */
  categories: string[];
  categoryText: string;
  /** 沿用小盘已有的标题/店铺搜索条件，不是新的平台搜索。 */
  keyword: string;
  keywordText: string;
  /** 实际统计窗口及起止时间；多窗口时明确未合并。 */
  windowText: string;
  windows: ServiceReportWindow[];
  /** 各品入池时的商品价格范围；不一致时明确标注多组条件。 */
  priceRangeText: string;
  priceRangeIsMixed: boolean;
  sources: string[];
  datasetNames: string[];
  datasetModes: string[];
  selectedCount: number;
  generatedAt: string;
  sampleNote: string;
  keywordNote: string;
}

export interface ServiceReportSummaryItem {
  text: string;
  basis: string;
  ruleGenerated: true;
}

export interface ServiceReportSummary {
  ruleGenerated: true;
  disclosure: string;
  findings: ServiceReportSummaryItem[];
  actions: ServiceReportSummaryItem[];
}

export interface ServiceReportMetricCoverage {
  withValue: number;
  total: number;
}

export interface ServiceReportScaleGroup {
  key: string;
  source: string;
  datasetName: string;
  datasetMode: string;
  window: MetricWindow | '';
  windowLabel: string;
  begin: string;
  end: string;
  timezone: string;
  /** 仅当窗口与完整起止日期都存在时为 true；否则该组不与其他组比较。 */
  comparable: boolean;
  productCount: number;
  productKeys: string[];
  gmv: MetricValue | null;
  qty: MetricValue | null;
  clicks: MetricValue | null;
  videos: MetricValue | null;
  coverage: {
    gmv: ServiceReportMetricCoverage;
    qty: ServiceReportMetricCoverage;
    clicks: ServiceReportMetricCoverage;
    videos: ServiceReportMetricCoverage;
  };
  notes: string[];
}

export interface ServiceReportShopCount {
  shopName: string;
  productCount: number;
  productKeys: string[];
}

export interface ServiceReportCompetitionGroup {
  key: string;
  source: string;
  datasetName: string;
  windowLabel: string;
  begin: string;
  end: string;
  comparable: boolean;
  productCount: number;
  shopCount: number;
  missingShopCount: number;
  shops: ServiceReportShopCount[];
}

export interface ServiceReportCompetition {
  /** 榜单合同没有店铺 ID，计数只按店铺名称原文。 */
  shopIdentity: 'name';
  groups: ServiceReportCompetitionGroup[];
  notes: string[];
}

export interface ServiceReportPriceBucketDefinition {
  key: string;
  label: string;
  min: number;
  max: number | null;
}

/**
 * 固定互斥桶，半开区间 [min, max)。单值 0 落入首桶，等于端点值落入下一桶。
 * 一个商品的完整价格带只归入一个桶；跨桶商品单列，不重复计数。
 */
export const SERVICE_REPORT_PRICE_BUCKETS: readonly ServiceReportPriceBucketDefinition[] = [
  { key: '0-20', label: '¥0–<20', min: 0, max: 20 },
  { key: '20-50', label: '¥20–<50', min: 20, max: 50 },
  { key: '50-100', label: '¥50–<100', min: 50, max: 100 },
  { key: '100-200', label: '¥100–<200', min: 100, max: 200 },
  { key: '200+', label: '¥200 及以上', min: 200, max: null },
];

export interface ServiceReportPriceBucket {
  key: string;
  label: string;
  min: number;
  max: number | null;
  count: number;
  productKeys: string[];
}

export interface ServiceReportPriceExcluded {
  count: number;
  productKeys: string[];
  /** 原始价格带文本，便于人工核对。 */
  raws: string[];
}

export interface ServiceReportPriceDistribution {
  buckets: ServiceReportPriceBucket[];
  /** 价格带跨过桶边界，未计入任一桶，只计一次。 */
  spanning: ServiceReportPriceExcluded;
  /** 完全缺价格，未当作 0。 */
  missing: ServiceReportPriceExcluded;
  /** 有原值但无法解析，未借其他字段。 */
  unparsed: ServiceReportPriceExcluded;
  total: number;
  sourceCounts: {
    window: number;
    legacy: number;
    missing: number;
    unparsed: number;
  };
  notes: string[];
}

export interface ServiceReportSellingPoint {
  key: string;
  label: string;
  productCount: number;
  productKeys: string[];
  basis: 'title-rule';
  rule: string;
  caveat: string;
}

export interface ServiceReportUnrecognizedTitle {
  key: string;
  name: string;
}

export interface ServiceReportSellingPoints {
  clues: ServiceReportSellingPoint[];
  unrecognized: ServiceReportUnrecognizedTitle[];
  notes: string[];
}

export interface ServiceReportCarrierLabel {
  label: string;
  productCount: number;
  productKeys: string[];
}

export interface ServiceReportCarriers {
  /** 仅来自明确 videoOverlayLabel 的来源叠层标记，不是成交归因。 */
  overlayLabels: ServiceReportCarrierLabel[];
  withOverlayLabelCount: number;
  returnedVideoProducts: number;
  returnedVideoCount: number;
  returnedVideoKeys: string[];
  /** 当前合同没有载体类型字段，无法输出视频/直播占比。 */
  distributionAvailable: false;
  notes: string[];
}

export const SERVICE_REPORT_MISSING_KEYS = [
  'adSpend',
  'impressions',
  'roi',
  'city',
  'audience',
  'comparablePeriod',
  'carrierType',
] as const;

export type ServiceReportMissingKey =
  (typeof SERVICE_REPORT_MISSING_KEYS)[number];

export interface ServiceReportMissingDimension {
  key: ServiceReportMissingKey;
  label: string;
  reason: string;
}

export type ServiceReportPriceSource =
  | 'window'
  | 'legacy'
  | 'missing'
  | 'unparsed';

export interface ServiceReportDetailRow {
  key: string;
  name: string;
  productId: string;
  shopName: string;
  category: string;
  window: MetricWindow | '';
  windowLabel: string;
  begin: string;
  end: string;
  timezone: string;
  source: string;
  datasetName: string;
  datasetMode: string;
  /** 以下展示细项保存报告快照原文，不由格式化文本反推数值。 */
  rankText: string;
  rankChangeText: string;
  priceBandText: string;
  priceBandSource: ServiceReportPriceSource;
  gmvText: string;
  clicksText: string;
  qtyText: string;
  videosText: string;
  videoOverlayLabel: string;
  returnedVideoCount: number;
  selectedAt: string;
  note: string;
  /** 聚合用数值，来自匹配 entry 的原窗口 metricValue；缺值保持 null。 */
  gmv: MetricValue | null;
  qty: MetricValue | null;
  clicks: MetricValue | null;
  videos: MetricValue | null;
}

export interface ServiceReport {
  schemaVersion: 2;
  header: ServiceReportHeader;
  summary: ServiceReportSummary;
  scaleGroups: ServiceReportScaleGroup[];
  competition: ServiceReportCompetition;
  priceDistribution: ServiceReportPriceDistribution;
  sellingPoints: ServiceReportSellingPoints;
  carriers: ServiceReportCarriers;
  missingDimensions: ServiceReportMissingDimension[];
  details: ServiceReportDetailRow[];
  limits: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString);
}

function isMetricOrNull(value: unknown): boolean {
  if (value === null) return true;
  return (
    isRecord(value) &&
    isFiniteNumber(value.lo) &&
    isFiniteNumber(value.hi) &&
    isString(value.unit)
  );
}

function isCoverage(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const fields = ['gmv', 'qty', 'clicks', 'videos'];
  return fields.every((field) => {
    const entry = value[field];
    return (
      isRecord(entry) &&
      isFiniteNumber(entry.withValue) &&
      isFiniteNumber(entry.total)
    );
  });
}

function isScaleGroup(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.key) &&
    isString(value.source) &&
    isString(value.datasetName) &&
    isString(value.datasetMode) &&
    isString(value.windowLabel) &&
    isString(value.begin) &&
    isString(value.end) &&
    isString(value.timezone) &&
    typeof value.comparable === 'boolean' &&
    isFiniteNumber(value.productCount) &&
    isStringArray(value.productKeys) &&
    isMetricOrNull(value.gmv) &&
    isMetricOrNull(value.qty) &&
    isMetricOrNull(value.clicks) &&
    isMetricOrNull(value.videos) &&
    isCoverage(value.coverage) &&
    isStringArray(value.notes)
  );
}

function isShopCount(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.shopName) &&
    isFiniteNumber(value.productCount) &&
    isStringArray(value.productKeys)
  );
}

function isCompetitionGroup(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.key) &&
    isString(value.source) &&
    isString(value.datasetName) &&
    isString(value.windowLabel) &&
    isString(value.begin) &&
    isString(value.end) &&
    typeof value.comparable === 'boolean' &&
    isFiniteNumber(value.productCount) &&
    isFiniteNumber(value.shopCount) &&
    isFiniteNumber(value.missingShopCount) &&
    Array.isArray(value.shops) &&
    value.shops.every(isShopCount)
  );
}

function isPriceBucket(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.key) &&
    isString(value.label) &&
    isFiniteNumber(value.min) &&
    (value.max === null || isFiniteNumber(value.max)) &&
    isFiniteNumber(value.count) &&
    isStringArray(value.productKeys)
  );
}

function isPriceExcluded(value: unknown): boolean {
  return (
    isRecord(value) &&
    isFiniteNumber(value.count) &&
    isStringArray(value.productKeys) &&
    isStringArray(value.raws)
  );
}

function isSellingPoint(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.key) &&
    isString(value.label) &&
    isFiniteNumber(value.productCount) &&
    isStringArray(value.productKeys) &&
    value.basis === 'title-rule' &&
    isString(value.rule) &&
    isString(value.caveat)
  );
}

function isCarrierLabel(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.label) &&
    isFiniteNumber(value.productCount) &&
    isStringArray(value.productKeys)
  );
}

function isMissingDimension(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.key) &&
    isString(value.label) &&
    isString(value.reason)
  );
}

function isDetailRow(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const strings = [
    'key',
    'name',
    'productId',
    'shopName',
    'category',
    'windowLabel',
    'begin',
    'end',
    'timezone',
    'source',
    'datasetName',
    'datasetMode',
    'rankText',
    'rankChangeText',
    'priceBandText',
    'gmvText',
    'clicksText',
    'qtyText',
    'videosText',
    'videoOverlayLabel',
    'selectedAt',
    'note',
  ];
  return (
    strings.every((field) => isString(value[field])) &&
    isString(value.window) &&
    ['window', 'legacy', 'missing', 'unparsed'].includes(
      String(value.priceBandSource),
    ) &&
    isFiniteNumber(value.returnedVideoCount) &&
    isMetricOrNull(value.gmv) &&
    isMetricOrNull(value.qty) &&
    isMetricOrNull(value.clicks) &&
    isMetricOrNull(value.videos)
  );
}

function isWindowEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.window) &&
    isString(value.label) &&
    isString(value.begin) &&
    isString(value.end) &&
    isString(value.timezone) &&
    isFiniteNumber(value.productCount) &&
    typeof value.comparable === 'boolean'
  );
}

function isSummaryItem(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.text) &&
    isString(value.basis) &&
    value.ruleGenerated === true
  );
}

/**
 * Runtime guard for stored structured reports.
 *
 * It only verifies the structures the page has to render. Older records have no
 * structured snapshot at all and must fall back to the legacy Markdown view;
 * a malformed stored value returns false instead of throwing during render.
 */
export function isServiceReport(value: unknown): value is ServiceReport {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== SERVICE_REPORT_SCHEMA_VERSION) return false;
  const header = value.header;
  if (
    !isRecord(header) ||
    !isString(header.title) ||
    !isString(header.categoryText) ||
    !isString(header.keyword) ||
    !isString(header.keywordText) ||
    !isString(header.windowText) ||
    !isString(header.priceRangeText) ||
    !isString(header.generatedAt) ||
    !isString(header.sampleNote) ||
    !isString(header.keywordNote) ||
    !isFiniteNumber(header.selectedCount) ||
    !Array.isArray(header.windows) ||
    !header.windows.every(isWindowEntry) ||
    !isStringArray(header.categories) ||
    !isStringArray(header.sources) ||
    !isStringArray(header.datasetNames) ||
    !isStringArray(header.datasetModes)
  ) {
    return false;
  }
  const summary = value.summary;
  if (
    !isRecord(summary) ||
    summary.ruleGenerated !== true ||
    !isString(summary.disclosure) ||
    !Array.isArray(summary.findings) ||
    !summary.findings.every(isSummaryItem) ||
    !Array.isArray(summary.actions) ||
    !summary.actions.every(isSummaryItem)
  ) {
    return false;
  }
  if (!Array.isArray(value.scaleGroups) || !value.scaleGroups.every(isScaleGroup)) {
    return false;
  }
  const competition = value.competition;
  if (
    !isRecord(competition) ||
    competition.shopIdentity !== 'name' ||
    !Array.isArray(competition.groups) ||
    !competition.groups.every(isCompetitionGroup) ||
    !isStringArray(competition.notes)
  ) {
    return false;
  }
  const price = value.priceDistribution;
  if (
    !isRecord(price) ||
    !Array.isArray(price.buckets) ||
    !price.buckets.every(isPriceBucket) ||
    !isPriceExcluded(price.spanning) ||
    !isPriceExcluded(price.missing) ||
    !isPriceExcluded(price.unparsed) ||
    !isFiniteNumber(price.total) ||
    !isRecord(price.sourceCounts) ||
    !isFiniteNumber(price.sourceCounts.window) ||
    !isFiniteNumber(price.sourceCounts.legacy) ||
    !isFiniteNumber(price.sourceCounts.missing) ||
    !isFiniteNumber(price.sourceCounts.unparsed) ||
    !isStringArray(price.notes)
  ) {
    return false;
  }
  const selling = value.sellingPoints;
  if (
    !isRecord(selling) ||
    !Array.isArray(selling.clues) ||
    !selling.clues.every(isSellingPoint) ||
    !Array.isArray(selling.unrecognized) ||
    !selling.unrecognized.every(
      (entry: unknown) =>
        isRecord(entry) && isString(entry.key) && isString(entry.name),
    ) ||
    !isStringArray(selling.notes)
  ) {
    return false;
  }
  const carriers = value.carriers;
  if (
    !isRecord(carriers) ||
    !Array.isArray(carriers.overlayLabels) ||
    !carriers.overlayLabels.every(isCarrierLabel) ||
    !isFiniteNumber(carriers.withOverlayLabelCount) ||
    !isFiniteNumber(carriers.returnedVideoProducts) ||
    !isFiniteNumber(carriers.returnedVideoCount) ||
    !isStringArray(carriers.returnedVideoKeys) ||
    carriers.distributionAvailable !== false ||
    !isStringArray(carriers.notes)
  ) {
    return false;
  }
  if (
    !Array.isArray(value.missingDimensions) ||
    !value.missingDimensions.every(isMissingDimension)
  ) {
    return false;
  }
  if (!Array.isArray(value.details) || !value.details.every(isDetailRow)) {
    return false;
  }
  return isStringArray(value.limits);
}
