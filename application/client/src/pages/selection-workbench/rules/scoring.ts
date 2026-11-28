// 初评分与五维精筛（附件 3.3、5、6 节）。所有分数线与权重均为草稿，缺证据维度一律 null。
import { RULE_STATUS, type FiveDimResult, type InitialScores, type RuleConfig, type RuleMode, type RuleProduct, type FiveDimKey } from './types.ts';
import { clampScore } from './metrics.ts';

// 档位代表分（草稿试算，非附件精确分值）。
const BAND = { high: 85, good: 70, mid: 50, low: 30 } as const;

function hasHeat(product: RuleProduct): boolean {
  const evidence = product.contentEvidence;
  return !!evidence && (evidence.videoCount !== null || evidence.heat.trim().length > 0);
}

// 附件 3.3：需求分、利润分公式；其余三维初筛留空。
export function scoreInitial(
  product: RuleProduct,
  ratio: number | null,
  fromZero: boolean,
  config: RuleConfig,
): InitialScores {
  let demand: number | null = null;
  if (fromZero) {
    // 昨日为 0 视为无限倍，按上限 100 处理；不输出 Infinity。
    demand = 100;
  } else if (ratio !== null) {
    demand = clampScore(50 + Math.min(ratio, 5) * 10);
  }

  let profit: number | null = null;
  const commission = product.commission?.value ?? null;
  if (commission !== null) {
    let score = 40 + ((commission - config.shared.commissionPass.value) / 20) * 30;
    if (commission >= config.shared.commissionStrong.value) score += 20;
    profit = clampScore(score);
  }

  return {
    demand,
    profit,
    differentiation: null,
    supply: null,
    compliance: null,
    status: RULE_STATUS.draft,
  };
}

function potentialDemand(product: RuleProduct, ratio: number | null, fromZero: boolean): number | null {
  const today = product.today?.range.mid ?? null;
  const yesterday = product.yesterday?.range.mid ?? null;
  if (ratio === null && !fromZero) return null;
  if (fromZero) {
    // 仅单日起量数据，落在 40–59 档。
    return BAND.mid;
  }
  if (ratio === null || today === null || yesterday === null) return null;
  if (ratio >= 3 && yesterday < 500 && hasHeat(product)) return BAND.high;
  if (ratio >= 2 && yesterday < 1000) return BAND.good;
  if (ratio >= 2 && today < 100) return BAND.mid;
  return BAND.low;
}

function potentialDifferentiation(product: RuleProduct): number | null {
  const count = product.influencerCount;
  if (count === null) return null;
  if (count <= 5) return BAND.high;
  if (count <= 10) return BAND.good;
  return BAND.low;
}

function profitByCommission(product: RuleProduct): number | null {
  const commission = product.commission?.value ?? null;
  if (commission === null) return null;
  if (commission >= 50) return BAND.high;
  if (commission >= 40) return BAND.good;
  if (commission >= 30) return BAND.mid;
  return BAND.low;
}

function complianceScore(product: RuleProduct, config: RuleConfig): number | null {
  const rate = product.positiveRate?.value ?? null;
  if (rate === null) {
    // 无好评硬信号且无其它证据时不编造，交给待核。
    return null;
  }
  if (product.appliance.isAppliance) {
    return rate >= config.shared.applianceReviewPass.value ? BAND.high : BAND.low;
  }
  if (rate >= config.shared.reviewPass.value) return BAND.high;
  if (rate >= config.shared.reviewWatch.value) return BAND.good;
  return BAND.low;
}

function hitDemand(product: RuleProduct): number | null {
  const series = product.series3to7;
  if (!series || series.length < 2) return null; // 缺 3–7 日序列，需求分必须为 null。
  const first = series[0];
  const last = series[series.length - 1];
  if (last > first) return BAND.high;
  if (last === first) return BAND.good;
  return BAND.low; // 连续回落 <40。
}

function hitDifferentiation(product: RuleProduct, config: RuleConfig): number | null {
  const count = product.influencerCount;
  if (count === null) return null;
  if (count <= config.hit.influencerNormal.value) return BAND.high;
  if (count <= config.hit.influencerWatch.value) return BAND.low - 5; // 须有切口，数据无法证明，<40。
  return BAND.low;
}

export function scoreFiveDimensions(
  product: RuleProduct,
  mode: RuleMode,
  ratio: number | null,
  fromZero: boolean,
  excludeHit: boolean,
  config: RuleConfig,
): FiveDimResult {
  let scores: Record<FiveDimKey, number | null>;
  if (mode === 'potential') {
    scores = {
      demand: potentialDemand(product, ratio, fromZero),
      differentiation: potentialDifferentiation(product),
      profit: profitByCommission(product),
      // 货源稳定无法从现有数据证明；命中易碎/液体/异形给低分，否则留待核。
      supply: excludeHit ? BAND.low : null,
      compliance: complianceScore(product, config),
    };
  } else {
    scores = {
      demand: hitDemand(product),
      differentiation: hitDifferentiation(product, config),
      // 跟款需对比拿货价重算，缺拿货价不编造利润。
      profit: product.purchasePrice !== null ? profitByCommission(product) : null,
      supply: null,
      compliance: complianceScore(product, config),
    };
  }

  const entries = Object.entries(scores) as [FiveDimKey, number | null][];
  const missingDimensions = entries.filter(([, value]) => value === null).map(([key]) => key);
  const known = entries.map(([, value]) => value).filter((value): value is number => value !== null);
  const { dimFloor, dimPass, keyDimPass } = config.scoring;

  let suggestion: FiveDimResult['suggestion'];
  let suggestionLabel: string;
  if (known.some((value) => value < dimFloor)) {
    suggestion = 'reject';
    suggestionLabel = '有维度低于淘汰线，不建议测款（草稿）';
  } else if (missingDimensions.length > 0) {
    suggestion = 'review';
    suggestionLabel = '存在缺证据维度，先待核再决定（草稿）';
  } else if (mode === 'potential') {
    const keyOk = (scores.demand ?? 0) >= keyDimPass && (scores.profit ?? 0) >= keyDimPass;
    const allPass = known.every((value) => value >= dimPass);
    if (keyOk && allPass) {
      suggestion = 'trial';
      suggestionLabel = '五维达到测款线，可进入测款（草稿）';
    } else {
      suggestion = 'review';
      suggestionLabel = '五维未全部达标，建议观察（草稿）';
    }
  } else {
    const keyOk =
      (scores.differentiation ?? 0) >= keyDimPass && (scores.profit ?? 0) >= keyDimPass;
    const allPass = known.every((value) => value >= dimPass);
    if ((scores.differentiation ?? 0) < dimPass) {
      suggestion = 'reject';
      suggestionLabel = '差异化低于线，一律观察或淘汰（草稿）';
    } else if (keyOk && allPass) {
      suggestion = 'trial';
      suggestionLabel = '差异化与利润达标，可建议跟款（草稿）';
    } else {
      suggestion = 'review';
      suggestionLabel = '跟款五维未全部达标，建议观察（草稿）';
    }
  }

  return { scores, suggestion, suggestionLabel, missingDimensions, status: RULE_STATUS.draft };
}
