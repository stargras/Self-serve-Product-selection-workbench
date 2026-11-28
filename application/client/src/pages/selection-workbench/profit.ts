// 利润复核纯函数：原文「佣金收入」试算与「拿货毛利」试算严格分列，缺成本一律待核，绝不按 0 补全。

export interface ProfitInput {
  // 客单价/售价（元），未知为 null。
  price: number | null;
  // 佣金率（0–1 小数），未知为 null。
  commissionRate: number | null;
  // 运营预估：样品、运费、售后（元），未预估为 null（区别于 0）。
  sampleCost: number | null;
  shippingCost: number | null;
  afterSalesCost: number | null;
  // 1688 拿货价（元），未知为 null。
  purchasePrice: number | null;
}

export interface PendingCost {
  field: 'sampleCost' | 'shippingCost' | 'afterSalesCost' | 'purchasePrice' | 'price' | 'commissionRate';
  label: string;
}

export interface CommissionNetResult {
  kind: 'commissionNet';
  // 售价×佣金率得到的毛佣金（不是净利润、不是真实 ROI）。
  grossCommission: number | null;
  // 扣除样品/运费/售后后的佣金净收入；任一成本待核则为 null。
  net: number | null;
  pending: PendingCost[];
  note: string;
}

export interface PurchaseMarginResult {
  kind: 'purchaseMargin';
  // 售价−拿货价的简单毛利，未含其他成本；拿货价未知则待核。
  margin: number | null;
  pending: PendingCost[];
  note: string;
}

const COST_LABELS: Record<PendingCost['field'], string> = {
  price: '售价/客单价',
  commissionRate: '佣金率',
  sampleCost: '样品成本预估',
  shippingCost: '运费预估',
  afterSalesCost: '售后成本预估',
  purchasePrice: '1688 拿货价',
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

// 原文公式：佣金收入 = 售价 × 佣金率 − 样品 − 运费 − 售后。
// 佣金是带货佣金口径，不得称为净利润或真实 ROI。
export function calcCommissionNet(input: ProfitInput): CommissionNetResult {
  const pending: PendingCost[] = [];
  if (input.price === null) pending.push({ field: 'price', label: COST_LABELS.price });
  if (input.commissionRate === null) pending.push({ field: 'commissionRate', label: COST_LABELS.commissionRate });

  const grossCommission =
    input.price !== null && input.commissionRate !== null
      ? round2(input.price * input.commissionRate)
      : null;

  (['sampleCost', 'shippingCost', 'afterSalesCost'] as const).forEach((field) => {
    if (input[field] === null) pending.push({ field, label: COST_LABELS[field] });
  });

  const allCostsKnown =
    input.sampleCost !== null && input.shippingCost !== null && input.afterSalesCost !== null;
  const net =
    grossCommission !== null && allCostsKnown
      ? round2(
          grossCommission -
            (input.sampleCost as number) -
            (input.shippingCost as number) -
            (input.afterSalesCost as number),
        )
      : null;

  const note =
    net === null
      ? '佣金净收入无法确定：' +
        (pending.length ? pending.map((p) => p.label).join('、') + ' 待核；' : '') +
        '毛佣金（售价×佣金率）不是净利润，也不是真实 ROI。'
      : '佣金净收入 = 售价×佣金率 − 样品 − 运费 − 售后；仅为带货佣金口径，不等于店铺净利润或真实 ROI。';

  return { kind: 'commissionNet', grossCommission, net, pending, note };
}

// 另一口径：售价 − 1688 拿货价的简单毛利；拿货价未知即待核，禁止按 0 处理。
export function calcPurchaseMargin(input: ProfitInput): PurchaseMarginResult {
  const pending: PendingCost[] = [];
  if (input.price === null) pending.push({ field: 'price', label: COST_LABELS.price });
  if (input.purchasePrice === null) pending.push({ field: 'purchasePrice', label: COST_LABELS.purchasePrice });

  const margin =
    input.price !== null && input.purchasePrice !== null
      ? round2(input.price - input.purchasePrice)
      : null;

  const note =
    margin === null
      ? '拿货毛利待核：' +
        (pending.map((p) => p.label).join('、') || '成本项') +
        ' 未提供，缺成本不按 0 计算；该口径未含样品、运费、售后等其他成本。'
      : '简单拿货毛利 = 售价 − 1688 拿货价，未含样品/运费/售后等其他成本，不与佣金净收入混用。';

  return { kind: 'purchaseMargin', margin, pending, note };
}

export function reviewProfit(input: ProfitInput): {
  commissionNet: CommissionNetResult;
  purchaseMargin: PurchaseMarginResult;
  // 是否存在足以报确定优势的完整成本证据。
  canClaimAdvantage: boolean;
} {
  const commissionNet = calcCommissionNet(input);
  const purchaseMargin = calcPurchaseMargin(input);
  return {
    commissionNet,
    purchaseMargin,
    canClaimAdvantage: commissionNet.net !== null && purchaseMargin.margin !== null,
  };
}
