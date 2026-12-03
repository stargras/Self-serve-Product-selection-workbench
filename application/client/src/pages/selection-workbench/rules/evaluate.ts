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
): { rejected: FailedRule | null; excludeHit: boolean; highCommission: boolean; clue?: string } {
  const text = `${product.name} ${product.category}`;
  const excludeHitWords = matchWords(text, config.shared.excludeWords);
  if (excludeHitWords.length > 0) {
    // v0.7：排除词只作履约风险线索，不硬淘汰（运营已选 clue）。
    return {
      rejected: null,
      excludeHit: true,
      highCommission: false,
      clue: `履约风险线索：品名或类目含「${excludeHitWords.join('、')}」，报价时确认包装与货损`,
    };
  }

  const counterfeit = matchWords(text, config.shared.counterfeitWords);
  const audience = matchWords(text, config.shared.audienceMismatchWords);
  if (counterfeit.length > 0 || audience.length > 0) {
    // v0.7：仿品/客群不符只作线索，需人工核实合规与客群。
    return {
      rejected: null,
      excludeHit: false,
      highCommission: false,
      clue: `合规/客群线索：命中「${[...counterfeit, ...audience].join('、')}」，需人工核实`,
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
    // 佣金低于门槛只作线索，不硬淘汰（v0.7 运营选择：仅排除词保留硬淘汰）。
    if (commission.value < config.shared.commissionPass.value) {
      return {
        rejected: null,
        excludeHit: false,
        highCommission: false,
        clue: `佣金 ${commission.value}% 低于 ${config.shared.commissionPass.value}% 门槛，仅作线索，需人工核对利润`,
      };
    }
    return { rejected: null, excludeHit: false, highCommission: high };
  }
  // 缺佣金：佣金门槛规则缺数据，无法判断；不填 0，不影响其他规则。
  partial.pendingChecks.push('佣金门槛规则：缺数据，无法判断（补佣金比例后复核利润）。');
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
      // v0.7：家电好评低于线只作线索，不硬淘汰；门槛不放宽。
      return {
        rejected: null,
        watchReason: `家电好评率 ${rate}% 低于 ${config.shared.applianceReviewPass.value}%，仅作线索，需人工核实`,
      };
    }
    return { rejected: null, watchReason: null };
  }
  // 普通类目好评率只作提示，不改变分档（v0.7 运营选择）。
  if (rate < config.shared.reviewPass.value) {
    return { rejected: null, watchReason: `好评率 ${rate}% 低于 ${config.shared.reviewPass.value}%，仅作提示，需人工核实` };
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
  const clues: string[] = shared.clue ? [shared.clue] : [];
  if (product.isFlagship === true) clues.push('品牌旗舰店商品，需核实是否为大品牌主导，不直接作为测款对象');
  if (product.isFlagship === null) partial.pendingChecks.push('是否品牌旗舰店未知，待核');

  let ratio: number | null = null;
  let fromZero = false;
  const clues2 = clues;
  const todayMid = product.today?.range.mid ?? null;
  const yesterdayMid = product.yesterday?.range.mid ?? null;
  // 按规则字段依赖独立判断：今日下限只需今日；昨日分界只需昨日；突增倍数需两者且时间对齐。缺数不填 0，不用近 7 天替代。
  if (todayMid === null) {
    partial.missingFields.push('今日销量');
    partial.pendingChecks.push('今日销量下限：缺今日销量，待核（不以近7天销量替代）。');
    clues2.push('缺今日销量，今日下限与突增判断待核');
  } else {
    partial.evidence.push({ label: '今日销量', value: `中值 ${todayMid} 件（原 ${product.today!.raw || '区间'}）` });
    if (todayMid < config.potential.todayMin.value) {
      clues2.push(`今日 ${todayMid} 件低于下限 ${config.potential.todayMin.value}，疑似 0→少量噪声，需核实`);
    }
  }
  if (yesterdayMid === null) {
    partial.missingFields.push('昨日销量');
    partial.pendingChecks.push('昨日销量分界：缺昨日销量，待核（不以近7天销量替代）。');
    clues2.push('缺昨日销量，模式分界与突增判断待核');
  } else {
    partial.evidence.push({ label: '昨日销量', value: `中值 ${yesterdayMid} 件（原 ${product.yesterday!.raw || '区间'}）` });
    if (yesterdayMid >= config.boundary.yesterdaySplit.value) {
      clues2.push(`昨日销量 ${yesterdayMid} ≥ 分界 ${config.boundary.yesterdaySplit.value}，已较大，可考虑切换到「${RULE_MODE_LABELS.hit}」模式`);
      partial.suggestSwitch = 'hit';
    }
  }
  if (todayMid !== null && yesterdayMid !== null) {
    if (!product.today!.timeAligned || !product.yesterday!.timeAligned) {
      partial.pendingChecks.push('突增倍数：今昨统计口径未校齐，待核（不比较未结束的今日与昨日全天）。');
      clues2.push('今昨统计口径未校齐，突增倍数待核');
    } else {
      ({ ratio, fromZero } = salesRatio(todayMid, yesterdayMid));
      partial.evidence.push({
        label: '今日/昨日销量',
        value: `今/昨${fromZero ? '：昨日为 0，从零起量' : ratio !== null ? `倍数 ${ratio.toFixed(2)}` : ''}`,
      });
      if (fromZero) partial.fromZero = true;
      if (!fromZero && ratio !== null && ratio < config.potential.surgeRatio.value) {
        clues2.push(`今/昨倍数 ${ratio.toFixed(2)} 低于 ${config.potential.surgeRatio.value} 倍，突增不足，需核实`);
      }
    }
  }

  // 规则 7/8：好评率（只提示）与家电好评。
  const review = reviewGate(partial, product, config, 7);
  const watchReasons: string[] = [...clues];
  if (review.watchReason) watchReasons.push(review.watchReason);

  // 规则 9：扎堆达人。v0.7：只作线索，不硬淘汰。
  const influencer = product.influencerCount;
  if (influencer !== null) {
    partial.evidence.push({ label: '在售达人数', value: `${influencer} 人（来源 ${product.influencerSource || '未标注'}）` });
    if (influencer > config.potential.influencerMax.value) {
      watchReasons.push(`在售达人 ${influencer} 超过 ${config.potential.influencerMax.value}，疑似扎堆，需核实`);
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
  const clues: string[] = shared.clue ? [shared.clue] : [];
  if (product.isFlagship === true) clues.push('品牌旗舰店商品，需核实是否为大品牌主导，不直接作为跟款对象');
  if (product.isFlagship === null) partial.pendingChecks.push('是否品牌旗舰店未知，待核');

  let ratio: number | null = null;
  const watchReasons: string[] = [...clues];
  const todayMid = product.today?.range.mid ?? null;
  const yesterdayMid = product.yesterday?.range.mid ?? null;
  if (yesterdayMid === null) {
    partial.missingFields.push('昨日销量');
    partial.pendingChecks.push('昨日销量分界：缺昨日销量，待核（不以近7天销量替代）。');
    watchReasons.push('缺昨日销量，模式分界与回落判断待核');
  } else {
    partial.evidence.push({ label: '昨日销量', value: `中值 ${yesterdayMid} 件（原 ${product.yesterday!.raw || '区间'}）` });
    if (yesterdayMid < config.boundary.yesterdaySplit.value) {
      watchReasons.push(`昨日销量 ${yesterdayMid} < 分界 ${config.boundary.yesterdaySplit.value}，按原文更接近潜力股，可考虑切换`);
      partial.suggestSwitch = 'potential';
    }
  }
  if (todayMid === null) {
    partial.missingFields.push('今日销量');
    partial.pendingChecks.push('回落线：缺今日销量，待核（不以近7天销量替代）。');
    watchReasons.push('缺今日销量，回落判断待核');
  } else {
    partial.evidence.push({ label: '今日销量', value: `中值 ${todayMid} 件（原 ${product.today!.raw || '区间'}）` });
  }
  if (todayMid !== null && yesterdayMid !== null) {
    if (!product.today!.timeAligned || !product.yesterday!.timeAligned) {
      partial.pendingChecks.push('回落线：今昨统计口径未校齐，待核。');
      watchReasons.push('今昨统计口径未校齐，回落判断待核');
    } else {
      ({ ratio } = salesRatio(todayMid, yesterdayMid));
      partial.evidence.push({ label: '今日/昨日销量', value: ratio !== null ? `今/昨比 ${ratio.toFixed(2)}` : '昨日为 0，比值不适用' });
      if (ratio !== null && ratio < config.hit.pullbackRatio.value) {
        watchReasons.push(`今/昨比 ${ratio.toFixed(2)} 低于回落线 ${config.hit.pullbackRatio.value}，疑似见顶，需核实`);
      }
    }
  }

  const review = reviewGate(partial, product, config, 6);
  if (review.watchReason) watchReasons.push(review.watchReason);

  // 规则 7：竞争达人分档。v0.7：超过观察线只作线索，不硬淘汰。
  const influencer = product.influencerCount;
  if (influencer !== null) {
    partial.evidence.push({ label: '在售达人数', value: `${influencer} 人（来源 ${product.influencerSource || '未标注'}）` });
    if (influencer > config.hit.influencerWatch.value) {
      watchReasons.push(`在售达人 ${influencer} 超过 ${config.hit.influencerWatch.value}，竞争偏热，需核实`);
    } else if (influencer > config.hit.influencerNormal.value) {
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
  // 不再因缺佣金或缺今昨销量整体判「数据不可用」：只有依赖这些字段的规则标「缺数据，无法判断」，其余规则照常评估。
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
