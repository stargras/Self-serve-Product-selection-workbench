// Pure display contract for the compass "短视频榜" product rows.
//
// The collector stores window-scoped raw fields under
// `row.compassWindows[window].rankProduct`. This module only reads that window,
// never borrows metrics from another window, and never turns a missing value
// into 0. Amounts are already in 元; no second unit conversion happens here.
//
// No React or DOM access: callers pass the row and the window actually selected.
import { WINDOW_LABELS, type CollectorWindow } from './collector/collector-types';

export interface RankProduct {
  priceBand?: unknown;
  imageUrl?: unknown;
  shopName?: unknown;
  detailUrl?: unknown;
  topVideos?: unknown;
  videoOverlayLabel?: unknown;
  videoOverlaySource?: unknown;
  brand?: unknown;
  [key: string]: unknown;
}

export interface RankWindowMetrics {
  rank?: unknown;
  rankChange?: unknown;
  rankChangeText?: unknown;
  newOnRank?: unknown;
  gmv?: unknown;
  clicks?: unknown;
  qty?: unknown;
  videos?: unknown;
  rankProduct?: RankProduct | null;
  window?: {
    label?: string;
    begin?: string;
    end?: string;
    timezone?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface RankProductRow {
  name?: string;
  category?: string;
  productId?: string;
  image?: unknown;
  store?: unknown;
  url?: unknown;
  compassPriceBand?: unknown;
  compassWindows?: Partial<Record<CollectorWindow, RankWindowMetrics>> | null;
  compassDetails?: unknown;
  /** 中文同行列适配后的原始窗口指标；未绑定窗口时仍保留供单独分组展示。 */
  compassRankRaw?: RankWindowMetrics | null;
  compassRankBindingIssue?: string;
}

export interface RankBand {
  lo: number;
  hi: number;
}

export interface RankWindowPeriod {
  label: string;
  begin: string;
  end: string;
  timezone: string;
}

export interface RankVideoLink {
  index: number;
  url: string;
  coverUrl: string;
  title: string;
  raw: unknown;
}

export interface RankProductDisplay {
  priceBandText: string;
  priceBand: RankBand | null;
  priceBandRaw: string;
  priceBandSource: 'window' | 'legacy' | 'missing';
  imageUrl: string;
  shopName: string;
  productId: string;
  detailUrl: string;
  /** A link exists but the platform still requires the operator's own login. */
  detailUrlNeedsPermission: boolean;
  topVideos: unknown[];
  /** Original structure, kept untouched for export/debug. */
  topVideosRaw: unknown;
  videoLinks: RankVideoLink[];
  source: 'window' | 'legacy' | 'missing';
  periodLabel: string;
  period: RankWindowPeriod;
  rank: number | null;
  rankText: string;
  rankChange: number | null;
  rankChangeText: string;
  newOnRank: 'yes' | 'no' | 'missing';
  newOnRankText: string;
  gmvText: string;
  clicksText: string;
  qtyText: string;
  videosText: string;
  /** 来源叠层标记原文，与 videos 计数区间、已返回视频条数独立。 */
  videoOverlayLabel: string;
  videoOverlaySource: 'window' | 'legacy' | 'missing';
  brandText: string;
  compassRankBindingIssue: string;
}

const PRICE_BAND_SEPARATOR = /(?:-|–|—|~|～|至|到)/;
const VIDEO_URL_KEYS = ['url', 'detailUrl', 'videoUrl', 'link'] as const;
const VIDEO_COVER_KEYS = ['cover_url', 'coverUrl', 'cover'] as const;
const VIDEO_TITLE_KEYS = ['title', 'videoTitle'] as const;

function isPlain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function numberText(value: number): string {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(
    value,
  );
}

/** Only http(s) sources without embedded credentials may become links. */
export function safeRankUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const raw = value.trim();
  if (!raw || raw.length > 2048) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function firstSafeUrl(
  source: Record<string, unknown>,
  keys: readonly string[],
): string {
  for (const key of keys) {
    const url = safeRankUrl(source[key]);
    if (url) return url;
  }
  return '';
}

function firstText(
  source: Record<string, unknown>,
  keys: readonly string[],
): string {
  for (const key of keys) {
    const value = text(source[key]);
    if (value) return value;
  }
  return '';
}

export const RANK_JSON_PREVIEW_LIMIT = 2000;

/** JSON text for `<pre>` blocks, capped for layout while the raw value stays in the row. */
export function formatRankJson(
  value: unknown,
  limit: number = RANK_JSON_PREVIEW_LIMIT,
): string {
  if (value === undefined) return '';
  let json: string;
  try {
    json = JSON.stringify(value, null, 2);
  } catch {
    json = String(value);
  }
  if (typeof json !== 'string') json = String(json);
  if (json.length <= limit) return json;
  return `${json.slice(0, limit)}\n…（已截断，共 ${json.length} 字符；原始数据保留在导入记录中，可继续导出）`;
}

function preview(value: unknown, limit: number): string {
  const raw = typeof value === 'string' ? value : formatRankJson(value, limit);
  return raw.length > limit ? `${raw.slice(0, limit)}…` : raw;
}

export interface RankPriceBandParse {
  band: RankBand | null;
  raw: string;
  kind: 'missing' | 'number' | 'range' | 'unparsed';
}

/**
 * Accepts the compass shapes: string, number, `{lo,hi}` and `{min,max}`.
 * Unparseable text is kept verbatim and reported as 待核, never guessed.
 */
export function parseRankPriceBand(value: unknown): RankPriceBandParse {
  if (value === null || value === undefined) {
    return { band: null, raw: '', kind: 'missing' };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      return { band: null, raw: String(value), kind: 'unparsed' };
    }
    return { band: { lo: value, hi: value }, raw: String(value), kind: 'number' };
  }
  if (typeof value === 'string') {
    const raw = value.trim();
    if (!raw) return { band: null, raw: '', kind: 'missing' };
    const cleaned = raw
      .replace(/[¥￥,，\s]/g, '')
      .replace(/(?:元|RMB|rmb)$/, '');
    const parts = cleaned.split(PRICE_BAND_SEPARATOR);
    if (!parts.length || parts.length > 2) {
      return { band: null, raw, kind: 'unparsed' };
    }
    const numbers = parts.map((part) =>
      /^\d+(?:\.\d+)?$/.test(part) ? Number(part) : NaN,
    );
    if (numbers.some((entry) => !Number.isFinite(entry))) {
      return { band: null, raw, kind: 'unparsed' };
    }
    const lo = Math.min(...numbers);
    const hi = Math.max(...numbers);
    return {
      band: { lo, hi },
      raw,
      kind: lo === hi ? 'number' : 'range',
    };
  }
  if (isPlain(value)) {
    const raw = preview(value, 120);
    const lo = typeof value.lo === 'number' && Number.isFinite(value.lo)
      ? value.lo
      : typeof value.min === 'number' && Number.isFinite(value.min)
        ? value.min
        : null;
    const hi = typeof value.hi === 'number' && Number.isFinite(value.hi)
      ? value.hi
      : typeof value.max === 'number' && Number.isFinite(value.max)
        ? value.max
        : null;
    if (lo === null && hi === null) return { band: null, raw, kind: 'unparsed' };
    const lower = lo ?? (hi as number);
    const upper = hi ?? (lo as number);
    if (lower < 0 || upper < lower) return { band: null, raw, kind: 'unparsed' };
    return {
      band: { lo: lower, hi: upper },
      raw,
      kind: lower === upper ? 'number' : 'range',
    };
  }
  return { band: null, raw: preview(value, 120), kind: 'unparsed' };
}

export function rankPriceBandText(value: unknown): string {
  const parsed = parseRankPriceBand(value);
  if (parsed.kind === 'missing') return '未提供';
  if (!parsed.band) return `原值「${preview(parsed.raw, 80)}」（无法解析，待核）`;
  return parsed.band.lo === parsed.band.hi
    ? `¥${numberText(parsed.band.lo)}`
    : `¥${numberText(parsed.band.lo)}–¥${numberText(parsed.band.hi)}`;
}

const METRIC_RANGE_SEPARATOR = /(?:-|–|—|~|～|至|到)/;
const METRIC_TRAILING_UNIT = /(?:元|次|件|条|单|个)$/;

function metricScale(token: string): number | null {
  const match = token.match(/^(\d+(?:\.\d+)?)([wW万kK]?)$/);
  if (!match) return null;
  const unit = match[2];
  const scale =
    unit === 'w' || unit === 'W' || unit === '万'
      ? 10000
      : unit === 'k' || unit === 'K'
        ? 1000
        : 1;
  const value = Number(match[1]) * scale;
  return Number.isFinite(value) ? value : null;
}

function metricBandFromText(value: string): RankBand | null {
  const cleaned = value
    .normalize('NFKC')
    .replace(/[¥￥,，\s]/g, '')
    .replace(METRIC_TRAILING_UNIT, '');
  if (!cleaned) return null;
  const parts = cleaned
    .split(METRIC_RANGE_SEPARATOR)
    .filter((part) => part !== '');
  if (!parts.length || parts.length > 2) return null;
  const lo = metricScale(parts[0]);
  const hi = parts.length === 2 ? metricScale(parts[1]) : lo;
  if (lo === null || hi === null || lo < 0 || hi < lo) return null;
  return { lo, hi };
}

function metricBand(value: unknown): RankBand | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0
      ? { lo: value, hi: value }
      : null;
  }
  if (typeof value === 'string') return metricBandFromText(value.trim());
  if (!isPlain(value)) return null;
  const lo = typeof value.lo === 'number' && Number.isFinite(value.lo) ? value.lo : null;
  const hi = typeof value.hi === 'number' && Number.isFinite(value.hi) ? value.hi : null;
  if (lo === null || hi === null || lo < 0 || hi < lo) return null;
  return { lo, hi };
}

/** Range text in the metric's own unit; no scaling, no re-conversion. */
function metricText(value: unknown, unit: string): string {
  const band = metricBand(value);
  const suffix = unit ? ` ${unit}` : '';
  if (band) {
    return band.lo === band.hi
      ? `${numberText(band.lo)}${suffix}`
      : `${numberText(band.lo)}–${numberText(band.hi)}${suffix}`;
  }
  const raw =
    typeof value === 'string'
      ? value.trim()
      : value === null || value === undefined
        ? ''
        : preview(value, 120);
  if (!raw) return '未提供';
  return `原值「${preview(raw, 120)}」（待核）`;
}

function integer(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) ? value : null;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

function signedNumber(value: unknown): {
  value: number | null;
  text: string;
} {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { value, text: `${String(value)}（方向未提供）` };
  }
  const raw = text(value);
  if (!raw) return { value: null, text: '未提供' };
  if (/^[+-]?\d+(?:\.\d+)?$/.test(raw)) {
    return { value: Number(raw), text: `${raw}（方向未提供）` };
  }
  return { value: null, text: raw };
}

function rankFlag(value: unknown): 'yes' | 'no' | 'missing' {
  if (value === true || value === 1) return 'yes';
  if (value === false || value === 0) return 'no';
  return 'missing';
}

function rankFlagText(value: 'yes' | 'no' | 'missing'): string {
  if (value === 'yes') return '是（平台标记，不是首次上榜日期）';
  if (value === 'no') return '否（当前未标记）';
  return '未提供（不推断）';
}

export function rankVideoLinks(value: unknown): RankVideoLink[] {
  const fromEntry = (raw: unknown, index: number): RankVideoLink => {
    if (typeof raw === 'string') {
      return { index, url: safeRankUrl(raw), coverUrl: '', title: '', raw };
    }
    if (!isPlain(raw)) {
      return { index, url: '', coverUrl: '', title: '', raw };
    }
    return {
      index,
      url: firstSafeUrl(raw, VIDEO_URL_KEYS),
      coverUrl: firstSafeUrl(raw, VIDEO_COVER_KEYS),
      title: firstText(raw, VIDEO_TITLE_KEYS),
      raw,
    };
  };
  if (Array.isArray(value)) return value.map(fromEntry);
  if (value === null || value === undefined) return [];
  return [fromEntry(value, 0)];
}

function legacyPriceBand(row: RankProductRow): unknown {
  if (row.compassPriceBand !== null && row.compassPriceBand !== undefined) {
    return row.compassPriceBand;
  }
  const details = row.compassDetails;
  if (!isPlain(details) || !isPlain(details.basic)) return undefined;
  const basic = details.basic;
  if (!isPlain(basic.data)) return undefined;
  const data = basic.data;
  return data.priceBand ?? data.priceRange ?? data.price;
}

function windowPeriod(
  metrics: RankWindowMetrics | undefined,
  window: CollectorWindow,
): RankWindowPeriod {
  const period = isPlain(metrics?.window) ? metrics?.window : undefined;
  return {
    label: text(period?.label) || WINDOW_LABELS[window] || '统计窗口待核',
    begin: text(period?.begin),
    end: text(period?.end),
    timezone: text(period?.timezone),
  };
}

export function getRankProductDisplay(
  row: RankProductRow,
  window: CollectorWindow,
): RankProductDisplay {
  const metrics = row?.compassWindows?.[window];
  const rankProduct = isPlain(metrics?.rankProduct)
    ? metrics?.rankProduct
    : undefined;

  const windowBandValue = rankProduct?.priceBand;
  const windowBand = parseRankPriceBand(windowBandValue);
  const legacyBandValue = legacyPriceBand(row);
  const legacyBand = parseRankPriceBand(legacyBandValue);

  const priceBand =
    windowBand.kind !== 'missing' ? windowBand.band : legacyBand.band;
  const priceBandRaw =
    windowBand.kind !== 'missing' ? windowBand.raw : legacyBand.raw;
  const priceBandSource: RankProductDisplay['priceBandSource'] =
    windowBand.kind !== 'missing'
      ? 'window'
      : legacyBand.kind !== 'missing'
        ? 'legacy'
        : 'missing';

  const windowImage = safeRankUrl(rankProduct?.imageUrl);
  const legacyImage = safeRankUrl(row?.image);
  const windowDetail = safeRankUrl(rankProduct?.detailUrl);
  const legacyDetail = safeRankUrl(row?.url);
  const windowShop = text(rankProduct?.shopName);
  const legacyShop = text(row?.store);

  const videosRaw = rankProduct?.topVideos;
  const topVideos = Array.isArray(videosRaw) ? videosRaw : [];
  const videoLinks = rankVideoLinks(videosRaw);
  const overlayLabel = text(rankProduct?.videoOverlayLabel);
  const brandText = text(rankProduct?.brand);

  const hasWindowValue = !!rankProduct && (
    (rankProduct.priceBand !== null &&
      rankProduct.priceBand !== undefined &&
      rankProduct.priceBand !== '') ||
    !!text(rankProduct.imageUrl) ||
    !!text(rankProduct.shopName) ||
    !!text(rankProduct.detailUrl) ||
    videosRaw !== null && videosRaw !== undefined
  );

  const hasLegacyValue =
    priceBandSource === 'legacy' ||
    (!windowImage && !!legacyImage) ||
    (!windowDetail && !!legacyDetail) ||
    (!windowShop && !!legacyShop);

  const source: RankProductDisplay['source'] = hasWindowValue
    ? 'window'
    : hasLegacyValue
      ? 'legacy'
      : 'missing';

  const period = windowPeriod(metrics, window);
  const rank = integer(metrics?.rank);
  const change = signedNumber(metrics?.rankChange);
  const flag = rankFlag(metrics?.newOnRank);

  return {
    priceBandText: rankPriceBandText(
      windowBand.kind !== 'missing' ? windowBandValue : legacyBandValue,
    ),
    priceBand,
    priceBandRaw,
    priceBandSource,
    imageUrl: windowImage || legacyImage,
    shopName: windowShop || legacyShop,
    productId: text(row?.productId),
    detailUrl: windowDetail || legacyDetail,
    detailUrlNeedsPermission: !!(windowDetail || legacyDetail),
    topVideos,
    topVideosRaw: videosRaw,
    videoLinks,
    source,
    periodLabel:
      period.begin && period.end
        ? `${period.label} · ${period.begin} 至 ${period.end}`
        : `${period.label} · 起止日期未提供`,
    period,
    rank,
    rankText: rank === null ? '未提供' : numberText(rank),
    rankChange: change.value,
    rankChangeText: text(metrics?.rankChangeText) || change.text,
    newOnRank: flag,
    newOnRankText: rankFlagText(flag),
    gmvText: metricText(metrics?.gmv, '元'),
    clicksText: metricText(metrics?.clicks, '次'),
    qtyText: metricText(metrics?.qty, '件'),
    videosText: metricText(metrics?.videos, '条'),
    videoOverlayLabel: overlayLabel || '未提供',
    videoOverlaySource: overlayLabel ? 'window' : 'missing',
    brandText: brandText || '未提供',
    compassRankBindingIssue: text(row?.compassRankBindingIssue),
  };
}
