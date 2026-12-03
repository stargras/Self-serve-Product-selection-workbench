// engine 数据行 → 规则领域 RuleProduct 适配层。集中处理百分比、今昨口径、家电识别与缺值，
// 让 interface 只负责调用与渲染。视频数绝不映射为在售达人数。
import { Engine } from './engine.ts';
import {
  buildMetricRange,
  detectAppliance,
  parsePercent,
  resolveSalesCaliber,
  type MetricRange,
  type RuleConfig,
  type RuleProduct,
} from './rules/index.ts';

// mapper 实际依赖的 engine 行字段（结构化最小契约，engine 行可直接满足）。
export interface WorkbenchRuleRow {
  name: string;
  category: string;
  url?: string;
  productId?: string;
  sourceRow?: number | string;
  source?: string;
  commissionRaw?: string;
  commissionRawSource?: string;
  positiveRateRaw?: string;
  positiveRateRawSource?: string;
  influencerRaw?: string;
  influencerRawSource?: string;
  flagshipRaw?: string;
  qty24h?: { lo: number; hi: number } | null;
  previous24h?: { lo: number; hi: number } | null;
  todaySupplementRaw?: string;
  yesterdaySupplementRaw?: string;
  seriesRaw?: string;
  purchasePriceRaw?: string;
  videoCountRaw?: string;
  contentHeatRaw?: string;
  qtyBand?: { lo: number; hi: number } | null;
  statsEnd?: string;
  sourcePage?: string;
  [key: string]: unknown;
}

function fromBand(
  band: { lo: number; hi: number } | null | undefined,
  raw?: string,
): MetricRange | null {
  if (!band) return null;
  return buildMetricRange(band.lo, band.hi, raw ?? `${band.lo}~${band.hi}`);
}

function parseCount(raw: string | undefined): number | null {
  const text = String(raw ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/,/g, '');
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

// 旗舰店：只认明确的是/否；空或无法识别返回 null（界面标「待核」），绝不默认为非旗舰。
export function parseFlagship(raw: string | undefined): boolean | null {
  const text = String(raw ?? '').normalize('NFKC').trim();
  if (['是', 'true', '1', 'Y', 'y', '旗舰店'].includes(text)) return true;
  if (['否', 'false', '0', 'N', 'n', '非旗舰店'].includes(text)) return false;
  return null;
}

function parseSeries(raw: string | undefined): number[] | null {
  return Engine.parseSeries(raw);
}

function sourceLabel(row: WorkbenchRuleRow, rawSource: string | undefined, fallback: string): string {
  return rawSource || row.source || fallback;
}

export function mapRowToRuleProduct(
  row: WorkbenchRuleRow,
  config: RuleConfig,
): RuleProduct {
  const id = String(row.productId || row.url || row.sourceRow || row.name);
  const commission = row.commissionRaw
    ? parsePercent(row.commissionRaw, sourceLabel(row, row.commissionRawSource, '百应CSV'))
    : null;
  const positiveRate = row.positiveRateRaw
    ? parsePercent(row.positiveRateRaw, sourceLabel(row, row.positiveRateRawSource, '百应CSV'))
    : null;
  // 在售达人数只取专门字段；视频数（videoCountRaw）不得替代。
  const influencerCount = parseCount(row.influencerRaw);

  const rolling24h = fromBand(row.qty24h ?? null);
  const rollingPrev24h = fromBand(row.previous24h ?? null);
  const calendarToday = row.todaySupplementRaw
    ? fromBand(Engine.metricRange(row.todaySupplementRaw), row.todaySupplementRaw)
    : null;
  const calendarYesterday = row.yesterdaySupplementRaw
    ? fromBand(Engine.metricRange(row.yesterdaySupplementRaw), row.yesterdaySupplementRaw)
    : null;
  const weekVideo = fromBand(row.qtyBand ?? null);

  const sales = resolveSalesCaliber({
    rolling24h,
    rollingPrev24h,
    calendarToday,
    calendarYesterday,
    weekVideo,
    source: row.source || 'CSV',
  });

  const videoCount = parseCount(row.videoCountRaw);
  const contentHeat = String(row.contentHeatRaw ?? '').trim();
  const hasEvidence = videoCount !== null || contentHeat.length > 0;

  return {
    id,
    name: row.name,
    category: row.category,
    productUrl: row.url || '',
    commission,
    positiveRate,
    influencerCount,
    influencerSource: row.influencerRaw
      ? sourceLabel(row, row.influencerRawSource, '百应（在售达人字段待确认）')
      : '',
    isFlagship: parseFlagship(row.flagshipRaw),
    flagshipSource: row.flagshipRaw ? sourceLabel(row, undefined, 'CSV') : '',
    today: sales.today,
    yesterday: sales.yesterday,
    series3to7: parseSeries(row.seriesRaw),
    purchasePrice: row.purchasePriceRaw ? Engine.amount(row.purchasePriceRaw) : null,
    contentEvidence: hasEvidence
      ? { videoCount, heat: contentHeat, source: row.source || 'CSV' }
      : null,
    weekVideo,
    statsEnd: row.statsEnd || '',
    appliance: detectAppliance(
      row.name,
      row.category,
      config.shared.applianceCategories,
      config.shared.applianceWords,
    ),
  };
}

export function mapRowsToRuleProducts(
  rows: WorkbenchRuleRow[],
  config: RuleConfig,
): RuleProduct[] {
  return rows.map((row) => mapRowToRuleProduct(row, config));
}
