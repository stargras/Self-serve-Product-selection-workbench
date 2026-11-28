// 有序规则评估（附件第 3、4 节）。纯函数，输入规整后的 RuleProduct，输出四档与完整依据。
import {
  RULE_MODE_LABELS,
  RULE_VERDICT_LABELS,
  type FailedRule,
  type RuleConfig,
  type RuleEvaluation,
  type RuleEvidence,
  type RuleMode,
  type RuleProduct,
  type RuleRunResult,
  type RuleVerdict,
} from './types.ts';
import { ruleConfigSignature } from './default-config.ts';
import { salesRatio } from './metrics.ts';
import { scoreFiveDimensions, scoreInitial } from './scoring.ts';

const norm = (value: string): string => value.normalize('NFKC').trim().toLowerCase();

function matchWords(text: string, words: string[]): string[] {
  const hay = norm(text);
  return words.filter((word) => {
    const key = norm(word);
    return key.length > 0 && hay.includes(key);
  });
}

function caliberNoteOf(product: RuleProduct): string {
  const caliber =
    product.today?.caliber ??
    product.yesterday?.caliber ??
    (product.weekVideo ? 'week7d' : 'none');
  if (caliber === 'rolling24h') {
    return '今/昨采用显式近24小时/前24小时口径，可比；区间值按中值试算并保留上下界。';
  }
  if (caliber === 'calendar') {
    return '日历今日/昨日试算，全天昨日与未结束的今日时间未校齐，需补数确认口径。';
  }
  if (caliber === 'week7d') {
    return '仅有近7天视频销量，不能当作今日/昨日销量。';
  }
  return '缺少今日/昨日销量。';
}

function baseEvaluation(
  product: RuleProduct,
  mode: RuleMode,
  config: RuleConfig,
): Omit<RuleEvaluation, 'verdict' | 'failedRule' | 'fiveDim' | 'initialScores'> {
  return {
    id: product.id,
    name: product.name,
    mode,
    evidence: [],
    missingFields: [],
    pendingChecks: [],
    suggestSwitch: null,
    fromZero: false,
    highCommission: false,
    caliberNote: caliberNoteOf(product),
  };
}

function finalize(
  partial: RuleEvaluation,
  product: RuleProduct,
  mode: RuleMode,
  config: RuleConfig,
  ratio: number | null,
  fromZero: boolean,
  excludeHit: boolean,
): RuleEvaluation {
  partial.failedRule ??= null;
  partial.initialScores = scoreInitial(product, ratio, fromZero, config);
  partial.fiveDim = scoreFiveDimensions(product, mode, ratio, fromZero, excludeHit, config);
  return partial;
}

function unavailable(
  product: RuleProduct,
  mode: RuleMode,
  config: RuleConfig,
  missingFields: string[],
  pendingChecks: string[],
): RuleEvaluation {
  const partial = baseEvaluation(product, mode, config) as RuleEvaluation;
  partial.verdict = 'unavailable';
  partial.failedRule = null;
  partial.missingFields = missingFields;
  partial.pendingChecks = pendingChecks;
  if (product.weekVideo) {
    partial.evidence.push({
      label: '近7天视频销量',
      value: `区间中值 ${product.weekVideo.mid} 件（原 ${product.weekVideo.lo}~${product.weekVideo.hi}），独立口径，不冒充今昨。`,
    });
  }
  return finalize(partial, product, mode, config, null, false, false);
}

// 共享前置：排除项、仿品/客群缺口、佣金门槛。返回硬失败或软/标记结果。
function sharedGate(
  partial: RuleEvaluation,
  product: RuleProduct,
  config: RuleConfig,
): { rejected: FailedRule | null; excludeHit: boolean; highCommission: boolean } {
  const text = `${product.name} ${product.category}`;
  const excludeHitWords = matchWords(text, config.shared.excludeWords);
  if (excludeHitWords.length > 0) {
    return {
      rejected: {
        order: 1,
        code: 'exclude',
        label: '排除项（易碎/液体/异形）',
        detail: `品名或类目命中排除词：${excludeHitWords.join('、')}`,
      },
      excludeHit: true,
      highCommission: false,
    };
  }

  const counterfeit = matchWords(text, config.shared.counterfeitWords);
  const audience = matchWords(text, config.shared.audienceMismatchWords);
  if (counterfeit.length > 0 || audience.length > 0) {
    return {
      rejected: {
        order: 2,
        code: 'counterfeit',
        label: '仿品/客群不符',
        detail: `命中词表：${[...counterfeit, ...audience].join('、')}`,
      },
      excludeHit: false,
      highCommission: false,
    };
  }
  if (config.shared.counterfeitWords.length === 0 && config.shared.audienceMismatchWords.length === 0) {
    partial.pendingChecks.push('仿品、客群不符词表为缺口（空表），当前不参与判定，待补词表后复核。');
  }

  const commission = product.commission;
  if (commission) {
    const high = commission.value >= config.shared.commissionStrong.value;
    partial.evidence.push({
      label: '佣金比例',
      value: `${commission.value}%（原值「${commission.raw}」，${
        commission.unit === 'percent' ? '百分数' : '小数比例折算'
      }，来源 ${commission.source || '未标注'}）${high ? '，达高佣金标记线' : ''}`,
    });
    if (commission.value < config.shared.commissionPass.value) {
      return {
        rejected: {
          order: 3,
          code: 'commission',
          label: '佣金门槛',
          detail: `佣金 ${commission.value}% 低于 ${config.shared.commissionPass.value}% 门槛`,
        },
        excludeHit: false,
        highCommission: false,
      };
    }
    return { rejected: null, excludeHit: false, highCommission: high };
  }
  return { rejected: null, excludeHit: false, highCommission: false };
}

// 好评率/家电门槛：硬淘汰返回失败规则，软观察返回原因。
function reviewGate(
  partial: RuleEvaluation,
  product: RuleProduct,
  config: RuleConfig,
  orderBase: number,
): { rejected: FailedRule | null; watchReason: string | null } {
  const rate = product.positiveRate?.value ?? null;
  if (product.positiveRate) {
    partial.evidence.push({
      label: '好评率',
      value: `${rate}%（原值「${product.positiveRate.raw}」，${
        product.positiveRate.unit === 'percent' ? '百分数' : '小数比例折算'
      }，来源 ${product.positiveRate.source || '未标注'}）`,
    });
  }
  if (rate === null) {
    partial.missingFields.push('好评率');
    return { rejected: null, watchReason: '好评率缺失，新品可能未积累，需核实' };
  }
  if (product.appliance.isAppliance) {
    partial.evidence.push({
      label: '家电识别',
      value: `判定为家电（${product.appliance.matched.join('、') || '类目'}），好评线不放宽。`,
    });
    if (rate < config.shared.applianceReviewPass.value) {
      return {
        rejected: {
          order: orderBase + 1,
          code: 'applianceReview',
          label: '家电好评率',
          detail: `家电好评率 ${rate}% 低于 ${config.shared.applianceReviewPass.value}%`,
        },
        watchReason: null,
      };
    }
    return { rejected: null, watchReason: null };
  }
  if (rate < config.shared.reviewReject.value) {
    return {
      rejected: {
        order: orderBase,
        code: 'review',
        label: '好评率',
        detail: `好评率 ${rate}% 低于 ${config.shared.reviewReject.value}% 淘汰线`,
      },
      watchReason: null,
    };
  }
  if (rate < config.shared.reviewPass.value) {
    return { rejected: null, watchReason: `好评率 ${rate}% 处于 85%~不足90% 观察档` };
  }
  return { rejected: null, watchReason: null };
}

function evaluatePotential(product: RuleProduct, config: RuleConfig): RuleEvaluation {
  const partial = baseEvaluation(product, 'potential', config) as RuleEvaluation;
  const shared = sharedGate(partial, product, config);
  if (shared.rejected) {
    partial.verdict = 'reject';
    partial.failedRule = shared.rejected;
    return finalize(partial, product, 'potential', config, null, false, shared.excludeHit);
  }
  partial.highCommission = shared.highCommission;

  const todayMid = product.today?.range.mid ?? 0;
  const yesterdayMid = product.yesterday?.range.mid ?? 0;
  const { ratio, fromZero } = salesRatio(todayMid, yesterdayMid);
  partial.evidence.push({
    label: '今日/昨日销量',
    value: `今日中值 ${todayMid} 件、昨日中值 ${yesterdayMid} 件${
      fromZero ? '（昨日为 0，从零起量）' : ratio !== null ? `，倍数 ${ratio.toFixed(2)}` : ''
    }`,
  });

  // 规则 4（进入门槛）：潜力股要求昨日 < 分界；不满足即淘汰，首因记为模式进入门槛，另给切换建议（不冒充观察通过）。
  if (yesterdayMid >= config.boundary.yesterdaySplit.value) {
    partial.verdict = 'reject';
    partial.failedRule = {
      order: 4,
      code: 'modeEntry',
      label: '潜力股进入条件 · 昨日销量',
      detail: `昨日销量 ${yesterdayMid} ≥ 分界 ${config.boundary.yesterdaySplit.value}，不满足潜力股「昨日 < 分界」条件`,
    };
    partial.suggestSwitch = 'hit';
    partial.pendingChecks.push(
      `建议切换到「${RULE_MODE_LABELS.hit}」模式重新评估；切换只改模式并需重新确认，不会自动批准，也不代表本商品不适合经营。`,
    );
    return finalize(partial, product, 'potential', config, ratio, fromZero, shared.excludeHit);
  }

  // 规则 5：今日下限，防 0→3 噪声；昨日 0 且今日达下限可从零起量。
  if (todayMid < config.potential.todayMin.value) {
    partial.verdict = 'reject';
    partial.failedRule = {
      order: 5,
      code: 'todayMin',
      label: '今日销量下限',
      detail: `今日 ${todayMid} 件低于下限 ${config.potential.todayMin.value}，疑似 0→少量噪声`,
    };
    return finalize(partial, product, 'potential', config, ratio, fromZero, shared.excludeHit);
  }
  if (fromZero) partial.fromZero = true;

  // 规则 6：突增倍数；从零起量视为满足，不输出 Infinity。
  if (!fromZero && ratio !== null && ratio < config.potential.surgeRatio.value) {
    partial.verdict = 'reject';
    partial.failedRule = {
      order: 6,
      code: 'surge',
      label: '突增倍数',
      detail: `今/昨倍数 ${ratio.toFixed(2)} 低于 ${config.potential.surgeRatio.value} 倍`,
    };
    return finalize(partial, product, 'potential', config, ratio, fromZero, shared.excludeHit);
  }

  // 规则 7/8：好评率与家电。
  const review = reviewGate(partial, product, config, 7);
  if (review.rejected) {
    partial.verdict = 'reject';
    partial.failedRule = review.rejected;
    return finalize(partial, product, 'potential', config, ratio, fromZero, shared.excludeHit);
  }
  const watchReasons: string[] = [];
  if (review.watchReason) watchReasons.push(review.watchReason);

  // 规则 9：扎堆达人。
  const influencer = product.influencerCount;
  if (influencer !== null) {
    partial.evidence.push({ label: '在售达人数', value: `${influencer} 人（来源 ${product.influencerSource || '未标注'}）` });
    if (influencer > config.potential.influencerMax.value) {
      partial.verdict = 'reject';
      partial.failedRule = {
        order: 9,
        code: 'influencer',
        label: '扎堆达人',
        detail: `在售达人 ${influencer} 超过 ${config.potential.influencerMax.value}，已扎堆`,
      };
      return finalize(partial, product, 'potential', config, ratio, fromZero, shared.excludeHit);
    }
  } else {
    partial.missingFields.push('在售达人数');
    watchReasons.push('在售达人数缺失，无法判断扎堆');
  }

  partial.verdict = watchReasons.length > 0 ? 'watch' : 'trial';
  partial.failedRule = null;
  partial.pendingChecks.push(...watchReasons);
  return finalize(partial, product, 'potential', config, ratio, fromZero, shared.excludeHit);
}

function evaluateHit(product: RuleProduct, config: RuleConfig): RuleEvaluation {
  const partial = baseEvaluation(product, 'hit', config) as RuleEvaluation;
  const shared = sharedGate(partial, product, config);
  if (shared.rejected) {
    partial.verdict = 'reject';
    partial.failedRule = shared.rejected;
    return finalize(partial, product, 'hit', config, null, false, shared.excludeHit);
  }
  partial.highCommission = shared.highCommission;

  const todayMid = product.today?.range.mid ?? 0;
  const yesterdayMid = product.yesterday?.range.mid ?? 0;
  const { ratio } = salesRatio(todayMid, yesterdayMid);
  partial.evidence.push({
    label: '今日/昨日销量',
    value: `今日中值 ${todayMid} 件、昨日中值 ${yesterdayMid} 件${
      ratio !== null ? `，今/昨比 ${ratio.toFixed(2)}` : ''
    }`,
  });

  // 规则 4（进入门槛）：跟款要求昨日 ≥ 分界，否则按原文归潜力股；本模式判淘汰，首因为进入门槛，另给切换建议。
  if (yesterdayMid < config.boundary.yesterdaySplit.value) {
    partial.verdict = 'reject';
    partial.failedRule = {
      order: 4,
      code: 'modeEntry',
      label: '爆品跟款进入条件 · 昨日销量',
      detail: `昨日销量 ${yesterdayMid} < 分界 ${config.boundary.yesterdaySplit.value}，不满足跟款「昨日 ≥ 分界」条件，按原文归潜力股`,
    };
    partial.suggestSwitch = 'potential';
    partial.pendingChecks.push(
      `建议切换到「${RULE_MODE_LABELS.potential}」模式重新评估；切换只改模式并需重新确认，不会自动批准。`,
    );
    return finalize(partial, product, 'hit', config, ratio, false, shared.excludeHit);
  }

  // 规则 5：回落线，<0.8 淘汰，0.8 通过。
  if (ratio !== null && ratio < config.hit.pullbackRatio.value) {
    partial.verdict = 'reject';
    partial.failedRule = {
      order: 5,
      code: 'pullback',
      label: '回落见顶',
      detail: `今/昨比 ${ratio.toFixed(2)} 低于回落线 ${config.hit.pullbackRatio.value}，疑似见顶`,
    };
    return finalize(partial, product, 'hit', config, ratio, false, shared.excludeHit);
  }

  const review = reviewGate(partial, product, config, 6);
  if (review.rejected) {
    partial.verdict = 'reject';
    partial.failedRule = review.rejected;
    return finalize(partial, product, 'hit', config, ratio, false, shared.excludeHit);
  }
  const watchReasons: string[] = [];
  if (review.watchReason) watchReasons.push(review.watchReason);

  // 规则 7：竞争达人分档。
  const influencer = product.influencerCount;
  if (influencer !== null) {
    partial.evidence.push({ label: '在售达人数', value: `${influencer} 人（来源 ${product.influencerSource || '未标注'}）` });
    if (influencer > config.hit.influencerWatch.value) {
      partial.verdict = 'reject';
      partial.failedRule = {
        order: 7,
        code: 'influencer',
        label: '竞争达人',
        detail: `在售达人 ${influencer} 超过 ${config.hit.influencerWatch.value}，竞争过热`,
      };
      return finalize(partial, product, 'hit', config, ratio, false, shared.excludeHit);
    }
    if (influencer > config.hit.influencerNormal.value) {
      watchReasons.push(`在售达人 ${influencer} 处于 11–30 观察档，需找差异化切口`);
    }
  } else {
    partial.missingFields.push('在售达人数');
    watchReasons.push('在售达人数缺失，无法判断竞争烈度');
  }

  partial.verdict = watchReasons.length > 0 ? 'watch' : 'trial';
  partial.failedRule = null;
  partial.pendingChecks.push(...watchReasons);
  return finalize(partial, product, 'hit', config, ratio, false, shared.excludeHit);
}

export function evaluateProduct(
  product: RuleProduct,
  mode: RuleMode,
  config: RuleConfig,
): RuleEvaluation {
  // 数据可用性闸门（附件 3.2）：缺佣金或缺今昨销量 → 数据不可用，不进淘汰/候选。
  const missingFields: string[] = [];
  const pendingChecks: string[] = [];
  if (!product.commission) {
    missingFields.push('佣金比例');
    pendingChecks.push('补佣金比例（百应选品广场），缺佣金不参与利润门槛判定。');
  }
  const hasTodayYesterday = product.today !== null && product.yesterday !== null;
  if (!hasTodayYesterday) {
    missingFields.push('今日/昨日销量');
    pendingChecks.push(caliberNoteOf(product).replace('。', '') + '，请补近24小时/前24小时或日历今昨数据。');
  }
  if (missingFields.length > 0) {
    return unavailable(product, mode, config, missingFields, pendingChecks);
  }
  return mode === 'potential' ? evaluatePotential(product, config) : evaluateHit(product, config);
}

export function evaluateProducts(
  products: RuleProduct[],
  mode: RuleMode,
  config: RuleConfig,
): RuleRunResult {
  const evaluations = products.map((product) => evaluateProduct(product, mode, config));
  const counts: Record<RuleVerdict, number> = { trial: 0, watch: 0, reject: 0, unavailable: 0 };
  evaluations.forEach((item) => {
    counts[item.verdict] += 1;
  });
  return {
    evaluations,
    summary: {
      total: products.length,
      counts,
      mode,
      configVersion: config.version,
      signature: ruleConfigSignature(mode, config),
    },
  };
}

export const RULE_VERDICT_ORDER: RuleVerdict[] = ['trial', 'watch', 'reject', 'unavailable'];
export { RULE_VERDICT_LABELS };
