import {
  buildMetricRange,
  createDefaultConfig,
  detectAppliance,
  makeSalesMetric,
  parsePercent,
  type RuleConfig,
  type RuleProduct,
  type SalesMetric,
} from '../../client/src/pages/selection-workbench/rules/index.ts';

export const config: RuleConfig = createDefaultConfig();

function sales(mid: number, lo = mid, hi = mid, raw = String(mid)): SalesMetric {
  const range = buildMetricRange(lo, hi, raw)!;
  return makeSalesMetric(range, 'rolling24h', true, raw, '罗盘CSV')!;
}

export interface ProductOverrides extends Partial<RuleProduct> {
  todayMid?: number | null;
  yesterdayMid?: number | null;
  commissionRaw?: string | null;
  reviewRaw?: string | null;
  influencer?: number | null;
  categoryName?: string;
}

// 基线：一条在潜力股模式可进测款的完整商品，测试用 overrides 改单字段。
export function makeProduct(overrides: ProductOverrides = {}): RuleProduct {
  const {
    todayMid = 200,
    yesterdayMid = 50,
    commissionRaw = '40%',
    reviewRaw = '92%',
    influencer = 5,
    categoryName = '五金工具',
    ...rest
  } = overrides;

  const name = rest.name ?? '棘轮螺丝刀套装';
  const category = rest.category ?? categoryName;
  const appliance =
    rest.appliance ??
    detectAppliance(name, category, config.shared.applianceCategories, config.shared.applianceWords);

  return {
    id: rest.id ?? 'P-1001',
    name,
    category,
    productUrl: rest.productUrl ?? 'https://example.com/item/1001',
    commission:
      commissionRaw === null ? null : parsePercent(commissionRaw, '百应CSV')!,
    positiveRate: reviewRaw === null ? null : parsePercent(reviewRaw, '百应CSV')!,
    influencerCount: influencer,
    influencerSource: '百应CSV',
    isFlagship: false,
    flagshipSource: '',
    today: todayMid === null ? null : sales(todayMid),
    yesterday: yesterdayMid === null ? null : sales(yesterdayMid),
    series3to7: rest.series3to7 ?? null,
    purchasePrice: rest.purchasePrice ?? null,
    contentEvidence: rest.contentEvidence ?? null,
    weekVideo: rest.weekVideo ?? null,
    statsEnd: rest.statsEnd ?? '2026-11-24 23:59',
    appliance,
    ...rest,
  };
}

export function weekOnlyProduct(): RuleProduct {
  const base = makeProduct({ todayMid: null, yesterdayMid: null, commissionRaw: null });
  base.weekVideo = buildMetricRange(1000, 2500, '1000~2500')!;
  return base;
}
