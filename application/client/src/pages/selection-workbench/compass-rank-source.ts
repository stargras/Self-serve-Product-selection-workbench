import {
  COLLECTOR_WINDOWS,
  type CollectorWindow,
} from './collector/collector-types.ts';

export type CompassRankSourceField =
  | 'rank'
  | 'rankChange'
  | 'priceBand'
  | 'imageUrl'
  | 'shopName'
  | 'detailUrl'
  | 'brand'
  | 'videoOverlay'
  | 'videoList'
  | 'videoCount'
  | 'gmv'
  | 'clicks'
  | 'qty'
  | 'window';

export const COMPASS_RANK_SOURCE_ALIASES: Record<
  CompassRankSourceField,
  readonly string[]
> = {
  rank: ['排名', '榜单排名', '商品排名', '原榜排名', 'rank'],
  rankChange: ['排名变化', '排名变动', '排名升降', 'rank_change'],
  priceBand: [
    '商品价格带',
    '价格带',
    '商品价格（仅展示非客单价）',
    '商品价格（非客单价）',
    '商品价格区间',
    '价格区间',
    '商品价格',
    'price_band',
  ],
  imageUrl: ['商品主图', '主图', '主图链接', 'image_url'],
  shopName: ['店铺名称', '店铺名', '店铺', 'shop_name'],
  detailUrl: [
    '原始详情入口',
    '原始详情链接',
    '详情入口',
    '详情链接',
    '商品详情链接',
    'detail_url',
  ],
  brand: ['品牌', '商品品牌', 'brand'],
  videoOverlay: ['视频叠层标记', '叠层标记', '视频叠加标记', 'overlay_label'],
  videoList: [
    '带货短视频（已展示封面）',
    '带货短视频(已展示封面)',
    '带货短视频',
    '短视频（已展示封面）',
    '短视频列表',
    '带货视频列表',
  ],
  videoCount: ['带货视频数', '带货短视频数', '视频数', 'video_count'],
  gmv: [
    '短视频用户支付金额（元）',
    '短视频用户支付金额(元)',
    '短视频用户支付金额',
    '短视频支付金额',
    '短视频成交金额',
  ],
  clicks: [
    '短视频点击次数（次）',
    '短视频点击次数(次)',
    '短视频点击次数',
    '短视频点击数',
  ],
  qty: ['短视频成交件数', '短视频成交单量', '短视频成交件'],
  window: ['统计窗口', '榜单窗口', '窗口', '窗口列', '榜单窗口名', '罗盘窗口'],
};

export const COMPASS_RANK_SOURCE_FIELDS: readonly CompassRankSourceField[] = [
  'rank',
  'rankChange',
  'priceBand',
  'imageUrl',
  'shopName',
  'detailUrl',
  'brand',
  'videoOverlay',
  'videoList',
  'videoCount',
  'gmv',
  'clicks',
  'qty',
  'window',
];

const WINDOW_TOKENS: Record<string, CollectorWindow> = {
  realtime: 'realtime',
  'real-time': 'realtime',
  实时: 'realtime',
  实时榜: 'realtime',
  今日实时: 'realtime',
  day: 'day',
  昨日: 'day',
  昨天: 'day',
  近1天: 'day',
  近1日: 'day',
  '1天': 'day',
  '1日': 'day',
  week: 'week',
  近7天: 'week',
  近7日: 'week',
  '7天': 'week',
  '7日': 'week',
  month: 'month',
  近30天: 'month',
  近30日: 'month',
  '30天': 'month',
  '30日': 'month',
};

const RANGE_SEPARATOR = /(?:-|–|—|~|～|至|到)/;
const TRAILING_UNIT = /(?:元|次|件|条|单|个)$/;

export interface RankBand {
  lo: number;
  hi: number;
}

export interface CompassRankSourceInput {
  values: Partial<Record<CompassRankSourceField, string>>;
  windowKeys?: readonly string[];
}

export interface CompassRankSourceBinding {
  window: CollectorWindow | null;
  metrics: Record<string, unknown> | null;
  values: Record<string, string>;
  issue: string;
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isEmptyPlain(value: unknown): boolean {
  return isPlain(value) && Object.keys(value).length === 0;
}

function trimmed(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function isStandardWindow(value: string): value is CollectorWindow {
  return (COLLECTOR_WINDOWS as readonly string[]).includes(value);
}

export function parseCompassRankWindow(raw: string): CollectorWindow | null {
  const key = trimmed(raw)
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .toLowerCase();
  if (!key) return null;
  return WINDOW_TOKENS[key] ?? null;
}

function parseScaledNumber(token: string): number | null {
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

export function parseCompassRankRange(raw: string): RankBand | null {
  const cleaned = trimmed(raw)
    .normalize('NFKC')
    .replace(/[¥￥,，\s]/g, '')
    .replace(TRAILING_UNIT, '');
  if (!cleaned) return null;
  const parts = cleaned.split(RANGE_SEPARATOR).filter((part) => part !== '');
  if (!parts.length || parts.length > 2) return null;
  const lo = parseScaledNumber(parts[0]);
  const hi = parts.length === 2 ? parseScaledNumber(parts[1]) : lo;
  if (lo === null || hi === null || lo < 0 || hi < lo) return null;
  return { lo, hi };
}

function parseRankNumber(raw: string): number | null {
  const cleaned = trimmed(raw)
    .replace(/^第/, '')
    .replace(/(?:名|位)$/, '')
    .trim();
  if (!/^\d+$/.test(cleaned)) return null;
  return Number(cleaned);
}

function parseCount(raw: string): number | null {
  const cleaned = trimmed(raw).replace(TRAILING_UNIT, '');
  if (!cleaned) return null;
  const value = parseScaledNumber(cleaned);
  if (value === null || value < 0 || !Number.isInteger(value)) return null;
  return value;
}

function parseVideoList(raw: string): unknown {
  const cell = trimmed(raw);
  if (!cell) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(cell);
  } catch {
    return undefined;
  }
  if (Array.isArray(parsed)) return parsed;
  if (isPlain(parsed)) {
    for (const key of ['list', 'items', 'videos', 'data']) {
      const nested = parsed[key];
      if (Array.isArray(nested)) return nested;
    }
    return [parsed];
  }
  return undefined;
}

function metricValue(raw: string): RankBand | string {
  return parseCompassRankRange(raw) ?? raw;
}

function buildMetrics(
  values: Partial<Record<CompassRankSourceField, string>>,
): Record<string, unknown> {
  const metrics: Record<string, unknown> = {};

  const rank = parseRankNumber(values.rank ?? '');
  if (rank !== null) metrics.rank = rank;

  const changeRaw = trimmed(values.rankChange);
  if (changeRaw) {
    const numeric: boolean = /^[+-]?\d+(?:\.\d+)?$/.test(changeRaw);
    metrics.rankChange = numeric ? Number(changeRaw) : changeRaw;
    if (!numeric) metrics.rankChangeText = changeRaw;
  }

  const gmvRaw = trimmed(values.gmv);
  if (gmvRaw) metrics.gmv = metricValue(gmvRaw);

  const clicksRaw = trimmed(values.clicks);
  if (clicksRaw) metrics.clicks = metricValue(clicksRaw);

  const qtyRaw = trimmed(values.qty);
  if (qtyRaw) metrics.qty = metricValue(qtyRaw);

  const videoCountRaw = trimmed(values.videoCount);
  if (videoCountRaw) {
    const count = parseCount(videoCountRaw);
    metrics.videos = count === null ? videoCountRaw : { lo: count, hi: count };
  }

  const product: Record<string, unknown> = {};
  const priceBandRaw = trimmed(values.priceBand);
  if (priceBandRaw) product.priceBand = priceBandRaw;
  const imageRaw = trimmed(values.imageUrl);
  if (imageRaw) product.imageUrl = imageRaw;
  const shopRaw = trimmed(values.shopName);
  if (shopRaw) product.shopName = shopRaw;
  const detailRaw = trimmed(values.detailUrl);
  if (detailRaw) product.detailUrl = detailRaw;
  const brandRaw = trimmed(values.brand);
  if (brandRaw) product.brand = brandRaw;

  const topVideos = parseVideoList(values.videoList ?? '');
  if (topVideos !== undefined) product.topVideos = topVideos;

  const overlayRaw = trimmed(values.videoOverlay);
  if (overlayRaw) {
    product.videoOverlayLabel = overlayRaw.startsWith("'")
      ? overlayRaw.slice(1)
      : overlayRaw;
    product.videoOverlaySource = 'window';
  }

  if (Object.keys(product).length) metrics.rankProduct = product;
  return metrics;
}

function resolveWindow(input: CompassRankSourceInput): {
  window: CollectorWindow | null;
  issue: string;
} {
  const rawKeys = (input.windowKeys ?? [])
    .map((key) => trimmed(key))
    .filter((key) => key !== '');
  const keys: CollectorWindow[] = [];
  for (const key of rawKeys) {
    if (isStandardWindow(key)) keys.push(key);
  }
  const unknownKeys = rawKeys.filter((key) => !isStandardWindow(key));
  const declaredRaw = trimmed(input.values.window);

  if (declaredRaw) {
    const declared = parseCompassRankWindow(declaredRaw);
    if (!declared) {
      return {
        window: null,
        issue: `统计窗口「${declaredRaw}」无法识别，未绑定标准窗口（保留原值待核）`,
      };
    }
    if (keys.length && !keys.includes(declared)) {
      return {
        window: null,
        issue: `统计窗口「${declaredRaw}」与现有窗口键（${keys.join('、')}）冲突，未绑定`,
      };
    }
    return { window: declared, issue: '' };
  }

  if (keys.length === 1) return { window: keys[0], issue: '' };
  if (keys.length > 1) {
    return {
      window: null,
      issue: `存在多个窗口键（${keys.join('、')}）且无明确统计窗口，未绑定`,
    };
  }
  if (unknownKeys.length) {
    return {
      window: null,
      issue: `罗盘窗口键（${unknownKeys.join('、')}）不是标准窗口，未绑定`,
    };
  }
  return { window: null, issue: '未提供统计窗口列，也没有唯一窗口键可绑定' };
}

export function bindCompassRankSource(
  input: CompassRankSourceInput,
): CompassRankSourceBinding {
  const values: Record<string, string> = {};
  for (const field of COMPASS_RANK_SOURCE_FIELDS) {
    const raw = trimmed(input.values[field]);
    if (raw) values[field] = raw;
  }

  const metrics = buildMetrics(input.values);
  if (!Object.keys(metrics).length) {
    return { window: null, metrics: null, values, issue: '' };
  }

  metrics.rawColumns = { ...values };
  metrics.source = 'csv';

  const { window, issue } = resolveWindow(input);
  return { window, metrics, values, issue };
}

export function fillMissingDeep(existing: unknown, incoming: unknown): unknown {
  if (incoming === undefined) return existing;
  if (
    existing === undefined ||
    existing === null ||
    existing === '' ||
    isEmptyPlain(existing)
  ) {
    return incoming;
  }
  if (!isPlain(existing) || !isPlain(incoming)) return existing;
  const merged: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    merged[key] = fillMissingDeep(existing[key], value);
  }
  return merged;
}

export function mergeCompassRankWindow(
  windows: unknown,
  window: CollectorWindow,
  metrics: Record<string, unknown>,
): Record<string, unknown> {
  const base: Record<string, unknown> = isPlain(windows) ? { ...windows } : {};
  const merged = fillMissingDeep(base[window], metrics);
  if (isPlain(merged) && !trimmed(merged.rankChangeText) && trimmed(metrics.rankChangeText)) {
    merged.rankChangeText = metrics.rankChangeText;
  }
  base[window] = merged;
  return base;
}
