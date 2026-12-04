// Recommendation data is an observation, never an automatic launch decision.
// This module has no DOM, storage, clock, or network side effects.
import { parseFlagship } from './rule-mapper.ts';
import {
  getRankProductDisplay,
  parseRankPriceBand,
  type RankBand,
  type RankProductDisplay,
} from './rank-product.ts';

export type MetricWindow = 'realtime' | 'day' | 'week' | 'month';
export type Criterion =
  | 'newOnRank'
  | 'gmv'
  | 'qty'
  | 'price'
  | 'rank'
  | 'rankChange'
  | 'clicks'
  | 'videos';
export type Direction = 'asc' | 'desc';
export type PriceBasis = 'exact' | 'estimated';
export interface Candidate {
  row: any;
  flagship?: boolean | null;
  v03Clues?: { signals?: string[]; risks?: string[]; review?: string };
  v03Rule?: {
    missingFields?: string[];
    pendingChecks?: string[];
    [key: string]: any;
  };
  customerEvidence?: any;
  v03Record?: any;
  [key: string]: any;
}
export interface Conditions {
  category: string;
  min: string;
  max: string;
  /** Metric display basis for 客单价; the price range filter does not use it. */
  priceBasis: PriceBasis;
  /** Kept for saved pool/report history; the price range filter ignores it. */
  includeBand: boolean;
  excludeFlagship: boolean;
  window: MetricWindow;
}
export const WINDOW_OPTIONS: ReadonlyArray<{
  value: MetricWindow;
  label: string;
}> = [
  { value: 'realtime', label: '今日实时' },
  { value: 'day', label: '昨日' },
  { value: 'week', label: '近7天' },
  { value: 'month', label: '近30天' },
];
export const RANK_OPTIONS: ReadonlyArray<{
  value: Criterion;
  label: string;
  defaultDirection: Direction;
}> = [
  { value: 'newOnRank', label: '新上榜标记', defaultDirection: 'desc' },
  { value: 'gmv', label: 'GMV', defaultDirection: 'desc' },
  { value: 'qty', label: '销量', defaultDirection: 'desc' },
  { value: 'price', label: '客单价', defaultDirection: 'asc' },
  { value: 'rank', label: '榜单排名', defaultDirection: 'asc' },
  { value: 'rankChange', label: '排名变化原值', defaultDirection: 'desc' },
  { value: 'clicks', label: '商品点击量', defaultDirection: 'desc' },
  { value: 'videos', label: '带货视频数', defaultDirection: 'desc' },
];
export function defaultConditions(): Conditions {
  return {
    category: '',
    min: '',
    max: '',
    priceBasis: 'exact',
    includeBand: true,
    excludeFlagship: false,
    window: 'week',
  };
}

export interface MetricValue {
  lo: number;
  hi: number;
  /** True only for a derived price, not simply because a platform value is a range. */
  estimated: boolean;
  source:
    | 'window'
    | 'csv-week'
    | 'exact-price'
    | 'price-band'
    | 'estimated-price'
    | 'daily-trend';
  unit: string;
}
const text = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value).trim();
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const windowLabel = (window: MetricWindow): string =>
  WINDOW_OPTIONS.find((option) => option.value === window)?.label ?? '窗口待核';
const criterionLabel = (criterion: Criterion): string =>
  RANK_OPTIONS.find((option) => option.value === criterion)?.label ??
  '指标待核';
const unique = (values: string[]): string[] => [
  ...new Set(values.map((value) => text(value)).filter(Boolean)),
];
function range(
  value: any,
  source: MetricValue['source'],
  unit: string,
  signed = false,
): MetricValue | null {
  const lo = finite(value) ? value : value?.lo;
  const hi = finite(value) ? value : value?.hi;
  if (!finite(lo) || !finite(hi) || lo > hi || (!signed && lo < 0)) return null;
  return { lo, hi, estimated: source === 'estimated-price', source, unit };
}

/** Monetary price is a separate attribute, never inferred from the selected sales window. */
export function metricValue(
  row: any,
  criterion: Criterion,
  window: MetricWindow = 'week',
  priceBasis: PriceBasis = 'exact',
  includeBand = false,
): MetricValue | null {
  if (!row || typeof row !== 'object') return null;
  if (criterion === 'price') {
    if (priceBasis === 'estimated')
      return range(row.estimatedPrice, 'estimated-price', '元');
    return (
      range(row.price, 'exact-price', '元') ??
      (includeBand ? range(row.priceBand, 'price-band', '元') : null)
    );
  }
  const observed = row.compassWindows?.[window];
  if (criterion === 'newOnRank') {
    const value = observed?.newOnRank;
    return typeof value === 'boolean' || value === 0 || value === 1
      ? range(Number(value), 'window', '')
      : null;
  }
  const unit =
    criterion === 'gmv'
      ? '元'
      : criterion === 'qty'
        ? '件'
        : criterion === 'videos'
          ? '条'
          : criterion === 'clicks'
            ? '次'
            : '';
  const metric = range(
    observed?.[criterion],
    'window',
    unit,
    criterion === 'rankChange',
  );
  if (metric) return metric;
  // These Engine fields explicitly describe the CSV's seven-day video window.
  // A rolling one-day value is neither calendar yesterday nor today's realtime.
  if (
    window === 'week' &&
    row.videoWindow !== 1 &&
    (criterion === 'gmv' || criterion === 'qty')
  ) {
    return range(
      criterion === 'gmv' ? row.gmvBand : row.qtyBand,
      'csv-week',
      unit,
    );
  }
  return null;
}

/**
 * Product price band used by the recommendation price range.
 *
 * It is the same value the product card shows for the selected window: the
 * window's `rankProduct.priceBand` (single value or interval) parsed by the
 * card contract. Only when the card has no price band value at all may an
 * older import's exact 客单价 stand in, then its legacy interval field. A
 * display that exists but cannot be parsed yields no comparable price instead
 * of borrowing another field or another window, and a missing value never
 * becomes 0.
 */
export function recommendationPriceRange(
  row: any,
  window: MetricWindow = 'week',
): RankBand | null {
  if (!row || typeof row !== 'object') return null;
  const display = getRankProductDisplay(row, window);
  if (display.priceBand) return display.priceBand;
  if (display.priceBandSource !== 'missing') return null;
  const exact = range(row.price, 'exact-price', '元');
  if (exact) return { lo: exact.lo, hi: exact.hi };
  return parseRankPriceBand(row.priceBand).band;
}

/** Only imported category values may become homepage filters. */
export function datasetCategories(rows: readonly any[]): string[] {
  return unique(rows.map((row) => text(row?.category))).sort((a, b) =>
    a.localeCompare(b, 'zh-CN'),
  );
}

/** A price alone is not evidence that a sales window was collected. */
export function availableMetricWindows(rows: readonly any[]): MetricWindow[] {
  return WINDOW_OPTIONS.filter(({ value }) =>
    rows.some((row) =>
      RANK_OPTIONS.some(({ value: criterion }) =>
        criterion !== 'price' && metricValue(row, criterion, value) !== null,
      ),
    ),
  ).map(({ value }) => value);
}

/** A new batch can invalidate a category, but never silently widen a price range. */
export function conditionsForImportedData(
  current: Conditions,
  rows: readonly any[],
  windowChosenByUser: boolean,
): { conditions: Conditions; notes: string[]; windows: MetricWindow[] } {
  const conditions = { ...current }, notes: string[] = [];
  const categories = datasetCategories(rows);
  if (conditions.category && !categories.includes(text(conditions.category))) {
    notes.push(`新数据不含“${conditions.category}”，已切换为本批全部类目。`);
    conditions.category = '';
  }
  const windows = availableMetricWindows(rows);
  if (!windows.includes(conditions.window)) {
    if (!windowChosenByUser && windows.length) {
      conditions.window = windows.includes('week') ? 'week' : windows[0];
      notes.push(`已采用本批实际提供的${windowLabel(conditions.window)}数据。`);
    } else {
      notes.push(`本批未提供${windowLabel(conditions.window)}排行数据，相关指标显示待核。`);
    }
  }
  return { conditions, notes, windows };
}

const numberText = (value: number): string =>
  new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 }).format(value);
export function formatMetric(
  value: MetricValue | null | undefined,
  criterion?: Criterion,
): string {
  if (!value) return '待核（缺数据）';
  if (criterion === 'newOnRank')
    return value.lo === 1
      ? '是（标记，不是首次上榜日期）'
      : '否（标记，不证明从未上榜）';
  const display =
    value.lo === value.hi
      ? numberText(value.lo)
      : `${numberText(value.lo)}–${numberText(value.hi)}`;
  return `${display}${value.unit ? ` ${value.unit}` : ''}${value.estimated ? '（估计，需核价）' : value.source === 'price-band' ? '（区间待核价）' : ''}`;
}

export interface ObservedTrendPoint {
  date: string;
  gmv: MetricValue | null;
  qty: MetricValue | null;
  videos: MetricValue | null;
}
function calendarDate(value: unknown): string {
  const match = text(value).match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?$/);
  if (!match) return '';
  const date = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : '';
}
function trendDate(value: unknown, row: any): string {
  const exact = calendarDate(value);
  if (exact) return exact;
  const partial = text(value).match(/^(\d{1,2})[-/月](\d{1,2})日?$/);
  const bounds = row?.compassWindows?.week?.window;
  const begin = calendarDate(bounds?.begin), end = calendarDate(bounds?.end);
  if (!partial || !begin || !end || begin > end || Date.parse(end) - Date.parse(begin) > 6 * 86400000) return '';
  const matches: string[] = [];
  for (let year = Number(begin.slice(0, 4)); year <= Number(end.slice(0, 4)); year++) {
    const candidate = calendarDate(`${year}-${partial[1]}-${partial[2]}`);
    if (candidate && candidate >= begin && candidate <= end) matches.push(candidate);
  }
  return matches.length === 1 ? matches[0] : '';
}

/** Only actual natural-day detail points; no totals-to-series or growth inference. */
export function observedWeekTrend(row: any): ObservedTrendPoint[] {
  const entry = row?.compassDetails?.weekTrend, data = entry?.data;
  if (entry?.status !== 'ready' || !Array.isArray(data?.points) || (data.valueKind && data.valueKind !== '自然日值')) return [];
  const points = new Map<string, ObservedTrendPoint>(), conflicts = new Set<string>();
  for (const raw of data.points) {
    const date = trendDate(raw?.date, row);
    if (!date || conflicts.has(date)) continue;
    const point: ObservedTrendPoint = { date,
      gmv: !data.units?.gmv || data.units.gmv === '元' ? range(raw?.gmv, 'daily-trend', '元') : null,
      qty: !data.units?.qty || data.units.qty === '件' ? range(raw?.qty, 'daily-trend', '件') : null,
      videos: !data.units?.videos || data.units.videos === '条' ? range(raw?.videos, 'daily-trend', '条') : null,
    };
    if (!point.gmv && !point.qty && !point.videos) continue;
    const previous = points.get(date);
    if (previous && JSON.stringify(previous) !== JSON.stringify(point)) {
      points.delete(date); conflicts.add(date); continue;
    }
    points.set(date, point);
  }
  return [...points.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Identity is source-qualified. A product's name is never its sole identity. */
export function productKey(row: any): string {
  const source = text(row?.sourceKey) || text(row?.source) || '来源未注明';
  const id = text(row?.productId);
  if (id) return JSON.stringify([source, 'product', id]);
  const url = text(row?.url);
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        parsed.hash = '';
        return JSON.stringify([source, 'url', parsed.href]);
      }
    } catch {
      /* An invalid link does not become a product identity. */
    }
  }
  // Imported rows without an ID retain row and specification context. Across
  // separate imports they cannot be confidently identified as the same product.
  return JSON.stringify([
    source,
    'row',
    // A row number is only meaningful within an import. The bridge stamps this
    // once per data load and keeps it in persisted pool snapshots.
    text(row?.recommendationBatchId),
    text(row?.recordId),
    text(row?.tableId),
    text(row?.sourceRow),
    text(row?.name),
    text(row?.store),
    text(row?.category),
    text(row?.specRaw),
    text(row?.image),
    url,
  ]);
}

export interface FilterDiagnostics {
  total: number;
  matched: number;
  excludedCategory: number;
  excludedFlagship: number;
  unknownFlagship: number;
  missingPrice: number;
  priceOutOfRange: number;
  /** The band is only partly inside the range (crosses a filled bound). */
  uncertainPrice: number;
  duplicateCount: number;
  errors: string[];
  notes: string[];
}
function bound(value: unknown): number | null {
  if (text(value) === '') return null;
  const n = Number(text(value));
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}
export function filterCandidates<T extends Candidate>(
  items: readonly T[],
  conditions: Conditions,
): { items: T[]; diagnostics: FilterDiagnostics } {
  const diagnostics: FilterDiagnostics = {
    total: items.length,
    matched: 0,
    excludedCategory: 0,
    excludedFlagship: 0,
    unknownFlagship: 0,
    missingPrice: 0,
    priceOutOfRange: 0,
    uncertainPrice: 0,
    duplicateCount: 0,
    errors: [],
    notes: [],
  };
  const min = bound(conditions.min),
    max = bound(conditions.max);
  if (Number.isNaN(min) || Number.isNaN(max))
    diagnostics.errors.push('价格范围需填写不小于0的有效数字，或留空。');
  if (min !== null && max !== null && min > max)
    diagnostics.errors.push('最低价格不能高于最高价格。');
  if (!WINDOW_OPTIONS.some((option) => option.value === conditions.window))
    diagnostics.errors.push('请选择有效统计窗口。');
  if (!['exact', 'estimated'].includes(conditions.priceBasis))
    diagnostics.errors.push('请选择精确客单价或估计成交均价。');
  if (diagnostics.errors.length) return { items: [], diagnostics };
  const hasPrice = min !== null || max !== null;
  const category = text(conditions.category),
    seen = new Set<string>(),
    kept: T[] = [];
  for (const item of items) {
    if (category && text(item.row?.category) !== category) {
      diagnostics.excludedCategory++;
      continue;
    }
    const flagship =
      typeof item.flagship === 'boolean'
        ? item.flagship
        : parseFlagship(item.row?.flagshipRaw);
    if (conditions.excludeFlagship && flagship === true) {
      diagnostics.excludedFlagship++;
      continue;
    }
    // The recommendation range compares the product price band the card
    // actually shows; the old estimated-price path keeps its own contract.
    const price = hasPrice
      ? conditions.priceBasis === 'estimated'
        ? metricValue(item.row, 'price', conditions.window, 'estimated')
        : recommendationPriceRange(item.row, conditions.window)
      : null;
    if (hasPrice) {
      if (!price) {
        diagnostics.missingPrice++;
        continue;
      }
      // Closed containment: equal endpoints match; only filled bounds compare.
      if ((min !== null && price.hi < min) || (max !== null && price.lo > max)) {
        diagnostics.priceOutOfRange++;
        continue;
      }
      if ((min !== null && price.lo < min) || (max !== null && price.hi > max)) {
        diagnostics.uncertainPrice++;
        continue;
      }
    }
    const key = productKey(item.row);
    if (seen.has(key)) {
      diagnostics.duplicateCount++;
      continue;
    }
    seen.add(key);
    kept.push(item);
    if (flagship === null) diagnostics.unknownFlagship++;
  }
  diagnostics.matched = kept.length;
  if (conditions.excludeFlagship && diagnostics.unknownFlagship)
    diagnostics.notes.push(
      `${diagnostics.unknownFlagship}款旗舰店身份未知，已保留待核。`,
    );
  if (diagnostics.missingPrice)
    diagnostics.notes.push(
      `${diagnostics.missingPrice}款缺少可比较的商品价格（价格带或客单价），未计入当前价格范围；缺失不当作0。`,
    );
  if (diagnostics.uncertainPrice)
    diagnostics.notes.push(
      `${diagnostics.uncertainPrice}款商品价格区间未完整落入所选范围，未计为匹配。`,
    );
  if (conditions.priceBasis === 'estimated')
    diagnostics.notes.push(
      '估计成交均价仅作初筛，不是真实售价或利润依据；未标注估价来源窗口时不得用于窗口趋势比较。',
    );
  return { items: kept, diagnostics };
}

/** Stable lower-bound ordering: missing values remain last in both directions. */
export function sortCandidates<T extends Candidate>(
  items: readonly T[],
  criterion: Criterion,
  direction: Direction,
  window: MetricWindow = 'week',
  priceBasis: PriceBasis = 'exact',
  includeBand = false,
): T[] {
  return items
    .map((item, index) => ({
      item,
      index,
      value: metricValue(item.row, criterion, window, priceBasis, includeBand),
    }))
    .sort((a, b) => {
      if (!a.value) return b.value ? 1 : a.index - b.index;
      if (!b.value) return -1;
      const comparison = a.value.lo - b.value.lo;
      return comparison === 0
        ? a.index - b.index
        : direction === 'asc'
          ? comparison
          : -comparison;
    })
    .map((entry) => entry.item);
}

/** The caller marks displayed keys as seen; neither this function nor sorting mutates its inputs. */
export function nextBatch<T extends Candidate>(
  items: readonly T[],
  seenKeys: ReadonlySet<string> | readonly string[],
  size = 6,
): T[] {
  if (!Number.isInteger(size) || size < 1) return [];
  const seen = new Set(seenKeys),
    batch: T[] = [];
  for (const item of items) {
    const key = productKey(item.row);
    if (seen.has(key)) continue;
    seen.add(key);
    batch.push(item);
    if (batch.length === size) break;
  }
  return batch;
}

export interface PoolEntry<T extends Candidate = Candidate> {
  key: string;
  item: T;
  conditions: Conditions;
  criterion: Criterion;
  direction: Direction;
  selectedAt: string;
  note: string;
  included: boolean;
}
export interface ReportProduct {
  key: string;
  name: string;
  source: string;
  productId: string;
  url: string;
  category: string;
  datasetName: string;
  datasetMode: string;
  selectedAt: string;
  note: string;
  conditions: Conditions;
  criterion: Criterion;
  direction: Direction;
  period: {
    window: MetricWindow;
    label: string;
    begin: string;
    end: string;
    timezone: string;
    statsEnd: string;
  };
  /** Window-scoped product fields (price band, shop, image, source link, videos). */
  productView: RankProductDisplay;
  metrics: Record<Criterion, string>;
  dailyTrend: ObservedTrendPoint[];
  reasons: string[];
  risks: string[];
  pending: string[];
  manualEvidence: Record<string, string>;
}
export interface ReportInput {
  generatedAt: string;
  conditions: Conditions;
  entries: readonly PoolEntry[];
  datasetName: string;
  datasetMode: string;
  scopeNote?: string;
}
export interface RecommendationReport {
  title: string;
  generatedAt: string;
  summary: string;
  conditions: Conditions;
  datasetName: string;
  datasetMode: string;
  scopeNote: string;
  notes: string[];
  products: ReportProduct[];
}
const evidenceLabels: Record<string, string> = {
  customer: '客户',
  group: '人工同款分组',
  rankHistory: '人工观察记录',
  trend: '人工趋势证据',
  videos: '视频素材线索',
  newness: '新品核对',
  similarLinks: '同款链接与规格价格',
  sellingPoints: '人工选品理由',
  competition: '竞争线索',
  qualification: '资质待核',
  fulfillment: '履约风险',
  fit: '客户适配',
  banBasis: '禁入依据记录',
  uncertainties: '不确定项与下一步',
  feedback: '结果回流',
};
function evidenceFor(item: Candidate): Record<string, string> {
  const data =
    item.customerEvidence?.evidence ??
    item.customerEvidence ??
    item.v03Record?.evidence ??
    {};
  return Object.fromEntries(
    Object.entries(evidenceLabels)
      .filter(([key]) => typeof data[key] === 'string' && text(data[key]))
      .map(([key, label]) => [label, text(data[key])]),
  );
}
function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];
}
function safeLink(value: unknown): string {
  try {
    const parsed = new URL(text(value));
    return ['http:', 'https:'].includes(parsed.protocol) &&
      !parsed.username &&
      !parsed.password
      ? parsed.href
      : '';
  } catch {
    return '';
  }
}
export function buildReport(input: ReportInput): RecommendationReport {
  const products: ReportProduct[] = [],
    seen = new Set<string>();
  for (const entry of input.entries) {
    if (!entry.included) continue;
    const { item } = entry,
      row = item.row ?? {},
      key = productKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    const conditions = { ...entry.conditions },
      window = conditions.window;
    const observed = row.compassWindows?.[window],
      period = observed?.window ?? {},
      productView = getRankProductDisplay(row, window);
    const values = Object.fromEntries(
      RANK_OPTIONS.map(({ value }) => [
        value,
        metricValue(
          row,
          value,
          window,
          conditions.priceBasis,
          conditions.includeBand,
        ),
      ]),
    ) as Record<Criterion, MetricValue | null>;
    const metrics = Object.fromEntries(
      RANK_OPTIONS.map(({ value }) => [
        value,
        formatMetric(values[value], value),
      ]),
    ) as Record<Criterion, string>;
    const label = criterionLabel(entry.criterion),
      selected = values[entry.criterion];
    const reasons = [
      selected
        ? `入池参考：${windowLabel(window)}，按${label}${entry.direction === 'asc' ? '升序' : '降序'}；该品${label}为${metrics[entry.criterion]}${selected.lo !== selected.hi ? '，排序使用区间下界' : ''}。`
        : `入池参考：${windowLabel(window)}，按${label}${entry.direction === 'asc' ? '升序' : '降序'}；该指标缺数据，不能据此证明该品表现。`,
    ];
    if (text(row.reason))
      reasons.push(`原始选品理由（来源记录，需核实）：${text(row.reason)}`);
    const manualEvidence = evidenceFor(item);
    const dailyTrend = observedWeekTrend(row);
    if (manualEvidence['人工选品理由'])
      reasons.push(`人工补充：${manualEvidence['人工选品理由']}`);
    const pending = stringList(item.v03Rule?.pendingChecks).map(
      (value) => `原规则待核：${value}`,
    );
    if (!dailyTrend.length) pending.push('未取得可核验日期的近7天逐日明细，7天汇总不能替代趋势曲线。');
    else if (dailyTrend.length < 7) pending.push(`逐日明细仅有${dailyTrend.length}个有效日期，缺失日不补值、不推算增长。`);
    else if (dailyTrend.length > 7) pending.push('补采明细超过7个日期，统计窗口口径需核实。');
    pending.push(
      ...stringList(item.v03Rule?.missingFields).map(
        (value) => `原规则缺少：${value}`,
      ),
    );
    for (const criterion of unique([
      entry.criterion,
      'gmv',
      'qty',
      'price',
    ]) as Criterion[]) {
      if (!values[criterion])
        pending.push(
          `${criterion === 'price' ? (conditions.priceBasis === 'estimated' ? '估计成交均价' : '精确客单价') : windowLabel(window) + criterionLabel(criterion)}缺数据。`,
        );
    }
    if (!text(period.begin) || !text(period.end))
      pending.push(
        '未提供该统计窗口的完整起止日期，不能由上架日、选品日或报告生成日推算。',
      );
    if (conditions.priceBasis === 'estimated')
      pending.push(
        '使用估计成交均价初筛；核实真实售价及估价来源窗口后再做报价/利润决策。',
      );
    if (values.price?.source === 'price-band')
      pending.push('价格是区间，实际规格及成交价待核。');
    if (
      typeof item.flagship !== 'boolean' &&
      parseFlagship(row.flagshipRaw) === null
    )
      pending.push('旗舰店身份未知；保留不等于已确认非旗舰店。');
    const risks = stringList(item.v03Clues?.risks);
    for (const label of ['资质待核', '履约风险', '客户适配'])
      if (manualEvidence[label])
        risks.push(`人工${label}：${manualEvidence[label]}`);
    if (
      typeof item.v03Clues?.review === 'string' &&
      item.v03Clues.review.trim()
    )
      pending.push(`评价核对：${item.v03Clues.review.trim()}`);
    products.push({
      key,
      name: text(row.name) || '未命名商品',
      source: text(row.source) || text(row.sourceKey) || '来源待核',
      productId: text(row.productId),
      url: productView.detailUrl || safeLink(row.url),
      category: text(row.category),
      // The reference pool survives later imports: never borrow the report's
      // current dataset label for an older product snapshot.
      datasetName: text(row.recommendationDatasetName),
      datasetMode: text(row.recommendationDatasetMode),
      selectedAt: entry.selectedAt,
      note: text(entry.note),
      conditions,
      criterion: entry.criterion,
      direction: entry.direction,
      period: {
        window,
        label: text(period.label) || windowLabel(window),
        begin: text(period.begin),
        end: text(period.end),
        timezone: text(period.timezone),
        statsEnd: text(row.statsEnd),
      },
      productView,
      metrics,
      dailyTrend,
      reasons: unique(reasons),
      risks: unique(risks),
      pending: unique(pending),
      manualEvidence,
    });
  }
  return {
    title: '选品参考报告',
    generatedAt: input.generatedAt,
    summary: `参考池共${input.entries.length}条记录，本报告纳入${products.length}款当前保留的商品。是否完成逐品核实以记录为准；排序与入池不等于可上线结论。`,
    conditions: { ...input.conditions },
    datasetName: input.datasetName,
    datasetMode: input.datasetMode,
    scopeNote: input.scopeNote ?? '',
    notes: [
      '每款商品保留入池时的条件、参考标准及统计窗口；报告生成时的当前条件不会改写旧池记录。',
      '商品指标及来源批次为入池时保存的快照；人工证据为生成报告时取得的记录，不等于已自动核实。',
      '区间数据展示上下界，按下界排序；缺值始终排后，不能当成0或负面证据。',
      '新上榜仅是平台标记，不是首次上榜日期，也不证明新品；排名变化保留平台原值，方向口径需核实。',
      '近7天榜单汇总不等于逐日曲线；本报告不补造增长趋势、同款搜索结果、利润或上线结论。',
      '销量、GMV等以各商品所示来源和窗口为准；不同窗口、截止日期或平台口径不直接横比。',
      '价格范围按商品卡片所示商品价格带（含单值与区间）完整落入判断：只比较实际填写的上下限，商品下限不低于所填下限、商品上限不高于所填上限才算符合，等于端点也符合；缺价不当作0，价格带不写入客单价，也不替代实际成交数据。',
      ...(products.some(product => product.datasetMode === 'demo')
        ? ['报告含虚构演示数据，已逐品标注；演示指标不能作为真实经营依据。']
        : input.datasetMode === 'demo'
          ? ['生成报告时工作台为虚构演示模式；旧池商品以各自原始数据模式为准，未记录的仍待核。']
          : []),
      ...(products.some(product => !product.datasetName || !product.datasetMode)
        ? ['部分旧池记录未保存原始批次或数据模式，来源真实性待核；不能用当前数据批次替代。']
        : []),
    ],
    products,
  };
}

// Escape source/user text so exported Markdown cannot inject HTML or new report sections.
const md = (value: unknown): string =>
  text(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_{}\[\]()#+!|]/g, '\\$&')
    .replace(/\r?\n/g, ' / ');
function conditionText(conditions: Conditions): string {
  return [
    conditions.category || '类目不限',
    windowLabel(conditions.window),
    `商品价格范围：${conditions.min || '不限'}–${conditions.max || '不限'}`,
    conditions.priceBasis === 'estimated'
      ? '指标价格口径：估计成交均价（仅展示与排序）'
      : '',
    conditions.excludeFlagship
      ? '排除已识别旗舰店，未知保留待核'
      : '未排除旗舰店',
  ]
    .filter(Boolean)
    .join('；');
}
export function reportMarkdown(report: RecommendationReport): string {
  const lines = [
    `# ${md(report.title)}`,
    '',
    `生成时间：${md(report.generatedAt)}`,
    '',
    `数据批次：${md(report.datasetName)}；模式：${md(report.datasetMode || '未注明')}`,
    '',
    md(report.summary),
    '',
    `生成报告时当前条件：${md(conditionText(report.conditions))}`,
    '',
    ...(report.scopeNote ? [`采集范围说明：${md(report.scopeNote)}`, ''] : []),
    '## 数据与判断口径',
    '',
    ...report.notes.map((note) => `- ${md(note)}`),
    '',
    '## 人工保留商品',
    '',
  ];
  if (!report.products.length) lines.push('当前没有纳入报告的商品。', '');
  report.products.forEach((product, index) => {
    lines.push(
      `### ${index + 1}. ${md(product.name)}`,
      '',
      `来源：${md(product.source)}；商品 ID：${md(product.productId || '未提供')}；类目：${md(product.category || '未提供')}`,
      '',
      `原始数据批次：${md(product.datasetName || '未记录，待核')}；数据模式：${md(product.datasetMode === 'demo' ? '虚构演示（不能用于真实经营）' : product.datasetMode || '未记录，待核')}`,
      '',
      `商品链接：${md(product.url || '未提供有效链接')}`,
      '',
      `入池时间：${md(product.selectedAt || '未记录')}`,
      '',
      `入池时条件：${md(conditionText(product.conditions))}`,
      '',
      `原参考标准：${md(criterionLabel(product.criterion))}（${product.direction === 'asc' ? '升序' : '降序'}）`,
      '',
      `统计范围：${md(product.period.label)}；${md(product.period.begin || '起始日期待核')} 至 ${md(product.period.end || '截止日期待核')}；时区：${md(product.period.timezone || '未提供')}`,
      '',
      `原表统计截止：${md(product.period.statsEnd || '未提供，不能用报告日期代替')}`,
      '',
      `店铺：${md(product.productView.shopName || '未提供')}`,
      '',
      `商品价格带：${md(product.productView.priceBandText)}（罗盘原始区间，仅作参考，不是精确客单价或成交金额）`,
      '',
      `商品图：${md(product.productView.imageUrl || '未提供')}`,
      '',
      `商品详情链接：${md(product.productView.detailUrl || '未提供有效链接')}${product.productView.detailUrlNeedsPermission ? '（需罗盘登录权限）' : ''}`,
      '',
      `榜单原文：排名 ${md(product.productView.rankText)}；排名变化原值 ${md(product.productView.rankChangeText)}（不推断方向）；新上榜 ${md(product.productView.newOnRankText)}；短视频用户支付金额 ${md(product.productView.gmvText)}；短视频点击次数 ${md(product.productView.clicksText)}；短视频成交件数 ${md(product.productView.qtyText)}；带货视频数 ${md(product.productView.videosText)}`,
      '',
      `带货短视频：${
        product.productView.videoLinks.length
          ? product.productView.videoLinks
              .map((video, videoIndex) =>
                `${videoIndex + 1}. ${video.url || '原始数据无可识别链接'}`,
              )
              .join('；')
          : '未提供'
      }`,
      '',
      '| 指标 | 来源数据 |',
      '| --- | --- |',
      ...RANK_OPTIONS.map(
        ({ value, label }) =>
          `| ${md(value === 'price' && product.conditions.priceBasis === 'estimated' ? '估计成交均价' : label)} | ${md(product.metrics[value])} |`,
      ),
      '',
      '**近7天补采的自然日明细（独立于当前排行窗口）**',
      '',
      ...(product.dailyTrend.length ? [
        `仅列已取得的${product.dailyTrend.length}个有效日期；缺值保持待核，不据此自动计算增长或小时趋势。`, '',
        '| 日期 | GMV | 销量 | 视频数 |', '| --- | --- | --- | --- |',
        ...product.dailyTrend.map(point => `| ${md(point.date)} | ${md(formatMetric(point.gmv, 'gmv'))} | ${md(formatMetric(point.qty, 'qty'))} | ${md(formatMetric(point.videos, 'videos'))} |`), '',
      ] : ['待核：未取得有有效日期的逐日明细，榜单汇总不代替曲线。', '']),
      '**参考依据**',
      '',
      ...product.reasons.map((reason) => `- ${md(reason)}`),
      '',
      '**风险与待核**',
      '',
      ...unique([...product.risks, ...product.pending]).map(
        (note) => `- ${md(note)}`,
      ),
      '',
      '**人工细筛备注**',
      '',
      md(product.note || '未填写人工备注。'),
      '',
    );
    if (Object.keys(product.manualEvidence).length)
      lines.push(
        '**人工证据原文（未自动核验）**',
        '',
        ...Object.entries(product.manualEvidence).map(
          ([label, value]) => `- ${md(label)}：${md(value)}`,
        ),
        '',
      );
  });
  return lines.join('\n');
}
