// 字段规范化与口径纯函数：百分比辨识、区间中值、今昨口径、安全倍数、家电识别。
// 全部无 DOM 依赖，可独立单测。缺值一律返回 null，禁止补 0。
import type {
  ApplianceMatch,
  MetricRange,
  PercentMetric,
  PercentUnit,
  SalesCaliber,
  SalesMetric,
} from './types.ts';

const norm = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFKC')
    .trim();

// 配件/耗材指示词：命中家电词但同时是配件，且类目非明确家电时，不判为家电。
const ACCESSORY_HINTS = [
  '专用',
  '配件',
  '耗材',
  '袋',
  '罩',
  '盒',
  '支架',
  '挂钩',
  '清洁剂',
  '清洗',
  '滤网',
  '滤芯',
  '防尘',
  '保护套',
  '收纳',
];

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function buildMetricRange(lo: number, hi: number, raw: string): MetricRange | null {
  if (![lo, hi].every((n) => Number.isFinite(n))) return null;
  const safeLo = Math.min(lo, hi);
  const safeHi = Math.max(lo, hi);
  return {
    lo: safeLo,
    hi: safeHi,
    mid: (safeLo + safeHi) / 2,
    raw,
    estimated: safeLo !== safeHi,
  };
}

// 解析百分数/小数比例。带 % 永远按百分数；裸数字 <=1 默认按小数比例折算，可由导入设置关闭。
export function parsePercent(
  rawValue: unknown,
  source: string,
  preferDecimal = true,
): PercentMetric | null {
  const raw = norm(rawValue);
  if (!raw) return null;
  const hasSign = /%|％/.test(raw);
  const numeric = Number(raw.replace(/[%％\s,]/g, ''));
  if (!Number.isFinite(numeric)) return null;
  let unit: PercentUnit;
  let value: number;
  if (hasSign) {
    unit = 'percent';
    value = numeric;
  } else if (preferDecimal && numeric > 0 && numeric <= 1) {
    unit = 'decimal';
    value = numeric * 100;
  } else {
    unit = 'percent';
    value = numeric;
  }
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  return { value, raw, unit, source: norm(source) };
}

export function makeSalesMetric(
  range: MetricRange | null,
  caliber: SalesCaliber,
  timeAligned: boolean,
  raw: string,
  source: string,
): SalesMetric | null {
  if (!range) return null;
  return { range, caliber, timeAligned, raw, source: norm(source) };
}

// 今/昨销量口径决策：显式两个 24h 优先；日历今昨次之（标时间未校齐）；仅近 7 天则不冒充今昨。
export interface SalesCaliberInput {
  rolling24h: MetricRange | null;
  rollingPrev24h: MetricRange | null;
  calendarToday: MetricRange | null;
  calendarYesterday: MetricRange | null;
  weekVideo: MetricRange | null;
  source: string;
}

export interface ResolvedSales {
  today: SalesMetric | null;
  yesterday: SalesMetric | null;
  caliber: SalesCaliber;
  note: string;
}

export function resolveSalesCaliber(input: SalesCaliberInput): ResolvedSales {
  const { source } = input;
  // 今日、昨日各自取数，互不捆绑；缺一边就只缺那一边，不填 0、不用近 7 天替代。
  const todayRolling = input.rolling24h;
  const yesterdayRolling = input.rollingPrev24h;
  const today = todayRolling
    ? makeSalesMetric(todayRolling, 'rolling24h', true, todayRolling.raw, source)
    : input.calendarToday
      ? makeSalesMetric(input.calendarToday, 'calendar', false, input.calendarToday.raw, source)
      : null;
  const yesterday = yesterdayRolling
    ? makeSalesMetric(yesterdayRolling, 'rolling24h', true, yesterdayRolling.raw, source)
    : input.calendarYesterday
      ? makeSalesMetric(input.calendarYesterday, 'calendar', false, input.calendarYesterday.raw, source)
      : null;
  if (today || yesterday) {
    const caliber = (today ?? yesterday)!.caliber;
    const mixed = today && yesterday && today.caliber !== yesterday.caliber;
    return {
      today,
      yesterday,
      caliber,
      note: !today || !yesterday
        ? `仅有${today ? '今日' : '昨日'}销量，缺${today ? '昨日' : '今日'}销量；依赖缺失字段的规则待核。`
        : mixed
          ? '今日与昨日来自不同统计口径，增长/回落规则待核。'
          : caliber === 'rolling24h'
            ? '采用显式近24小时/前24小时销量，口径可比；区间按中值试算。'
            : '日历今日/昨日试算，当前全天昨日与尚未结束的今日时间未校齐，结论需补数确认。',
    };
  }
  if (input.weekVideo) {
    return {
      today: null,
      yesterday: null,
      caliber: 'week7d',
      note: '仅有近7天视频销量，不能当作今日/昨日销量；今昨规则判数据不可用，请补两个24小时或日历今昨数据。',
    };
  }
  return {
    today: null,
    yesterday: null,
    caliber: 'none',
    note: '缺少今日/昨日销量，今昨规则判数据不可用，请补数。',
  };
}

export interface RatioResult {
  ratio: number | null;
  fromZero: boolean;
}

// 今/昨倍数。昨日为 0 时不输出 Infinity：今日有量标记从零起量，倍数留 null。
export function salesRatio(todayMid: number, yesterdayMid: number): RatioResult {
  if (!Number.isFinite(todayMid) || !Number.isFinite(yesterdayMid) || yesterdayMid < 0) {
    return { ratio: null, fromZero: false };
  }
  if (yesterdayMid === 0) {
    return { ratio: null, fromZero: todayMid > 0 };
  }
  return { ratio: todayMid / yesterdayMid, fromZero: false };
}

export function detectAppliance(
  name: string,
  category: string,
  applianceCategories: string[],
  applianceWords: string[],
): ApplianceMatch {
  const hayName = norm(name).toLowerCase();
  const hayCategory = norm(category).toLowerCase();
  const matched: string[] = [];
  const byCategory = applianceCategories.some((word) => {
    const key = norm(word).toLowerCase();
    const hit = key.length > 0 && hayCategory.includes(key);
    if (hit) matched.push(word);
    return hit;
  });
  const keywordHits = applianceWords.filter((word) => {
    const key = norm(word).toLowerCase();
    return key.length > 0 && (hayName.includes(key) || hayCategory.includes(key));
  });
  keywordHits.forEach((word) => {
    if (!matched.includes(word)) matched.push(word);
  });
  const byKeyword = keywordHits.length > 0;
  const isAccessory = ACCESSORY_HINTS.some((hint) => hayName.includes(norm(hint).toLowerCase()));
  // 类目明确家电直接判定；仅词表命中且像配件/耗材时降权，避免「洗衣机专用洗衣袋」误判。
  const isAppliance = byCategory || (byKeyword && !isAccessory);
  return { isAppliance, byCategory, byKeyword: byKeyword && !byCategory, matched };
}
