// 五维「有效结论」纯函数：只依据运营确认的有效分（须有证据/来源，缺证据为 null），不消费规则草稿分。
// 规则初评分与五维最终评分严格分离；货源稳定、资质、投诉、仿品等不得由销量自动生成，缺证据即 null。
import type { FiveDimKey, RuleConfig, RuleMode } from './types.ts';

export type EffectiveVerdict = 'trial' | 'review' | 'reject' | 'pending';

export interface EffectiveConclusion {
  verdict: EffectiveVerdict;
  label: string;
  // 逐条可解释原因（含具体维度），用于保存提示、卡片、运营前置、五文字报告与 AI。
  reasons: string[];
  // 仍待核（有效分为 null）的维度。
  missing: FiveDimKey[];
  // 低于淘汰线的维度。
  belowFloor: FiveDimKey[];
  // 是否达到可进入运营复核的草稿建议测款/跟款线。
  pass: boolean;
}

const DIM_LABEL: Record<FiveDimKey, string> = {
  demand: '需求潜力',
  differentiation: '差异化',
  profit: '利润空间',
  supply: '履约能力',
  compliance: '合规把握',
};

export const FIVE_DIM_KEYS: FiveDimKey[] = [
  'demand',
  'differentiation',
  'profit',
  'supply',
  'compliance',
];

export function concludeEffectiveFiveDim(
  mode: RuleMode,
  effectiveScores: Record<FiveDimKey, number | null>,
  config: RuleConfig,
): EffectiveConclusion {
  const { dimFloor, dimPass, keyDimPass } = config.scoring;
  const missing = FIVE_DIM_KEYS.filter((key) => effectiveScores[key] === null);
  const belowFloor = FIVE_DIM_KEYS.filter(
    (key) => effectiveScores[key] !== null && (effectiveScores[key] as number) < dimFloor,
  );
  const reasons: string[] = [];

  // 规则 1：任一有效维低于淘汰线 → 不建议测款/跟款（具体维度可见）。
  if (belowFloor.length) {
    reasons.push(
      `以下维度低于淘汰线 ${dimFloor}：${belowFloor.map((k) => `${DIM_LABEL[k]} ${effectiveScores[k]}`).join('、')}，不建议${mode === 'hit' ? '跟款' : '测款'}。`,
    );
    return { verdict: 'reject', label: '不建议（有维度低于淘汰线）', reasons, missing, belowFloor, pass: false };
  }

  // 规则 2：存在待核维度（缺证据/缺跟款序列）→ 待核，不计通过，补齐证据前不得据此认定测款。
  if (missing.length) {
    reasons.push(
      `存在待核维度（有效分为空）：${missing.map((k) => DIM_LABEL[k]).join('、')}；待核不计通过，补齐证据后再决定。`,
    );
    if (mode === 'hit' && missing.includes('demand')) {
      reasons.push('跟款模式缺有效 3–7 日销量序列，需求潜力维度必须待核（null），不能给确定评分。');
    }
    return { verdict: 'pending', label: '待核（证据不齐，不计通过）', reasons, missing, belowFloor, pass: false };
  }

  const score = (key: FiveDimKey): number => effectiveScores[key] as number;

  if (mode === 'potential') {
    // 潜力股：五维全部 ≥ 通过线，且需求/利润 ≥ 关键维线，才草稿建议测款；其余观察。
    const allPass = FIVE_DIM_KEYS.every((key) => score(key) >= dimPass);
    const keyOk = score('demand') >= keyDimPass && score('profit') >= keyDimPass;
    if (allPass && keyOk) {
      reasons.push(`五维均 ≥ ${dimPass} 且需求/利润 ≥ ${keyDimPass}，达到草稿测款线（最终做/不做仍由运营决定）。`);
      return { verdict: 'trial', label: '草稿建议测款', reasons, missing, belowFloor, pass: true };
    }
    if (!keyOk) {
      const failedKeys: FiveDimKey[] = (['demand', 'profit'] as FiveDimKey[]).filter(
        (key) => score(key) < keyDimPass,
      );
      reasons.push(
        `关键维未达标：${failedKeys.map((k) => `${DIM_LABEL[k]} ${score(k)} < ${keyDimPass}`).join('、')}，建议观察。`,
      );
    }
    const weakKeys = FIVE_DIM_KEYS.filter((key) => score(key) < dimPass);
    if (weakKeys.length) {
      reasons.push(`以下维度低于通过线 ${dimPass}：${weakKeys.map((k) => `${DIM_LABEL[k]} ${score(k)}`).join('、')}，建议观察。`);
    }
    return { verdict: 'review', label: '观察（未全部达标）', reasons, missing, belowFloor, pass: false };
  }

  // 跟款（原文第 6 节）：差异化 < 通过线 60 一律观察/淘汰。
  if (score('differentiation') < dimPass) {
    reasons.push(`差异化 ${score('differentiation')} < 通过线 ${dimPass}，一律观察或淘汰，不建议跟款。`);
    return { verdict: 'reject', label: '不建议跟款（差异化不足）', reasons, missing, belowFloor, pass: false };
  }
  // 前置已保证无维度 < 淘汰线(40)、无待核 null；跟款只需差异化/利润 ≥ 关键维 70，其余三维 ≥40 即可，不要求全维 ≥60。
  const hitKeyOk = score('differentiation') >= keyDimPass && score('profit') >= keyDimPass;
  if (hitKeyOk) {
    reasons.push(`差异化/利润 ≥ ${keyDimPass}，且五维均不低于淘汰线 ${dimFloor}、证据齐全无待核（含有效 3–7 日序列），达到草稿跟款线。`);
    return { verdict: 'trial', label: '草稿建议跟款', reasons, missing, belowFloor, pass: true };
  }
  const failedKeys: FiveDimKey[] = (['differentiation', 'profit'] as FiveDimKey[]).filter(
    (key) => score(key) < keyDimPass,
  );
  reasons.push(
    `关键维未达标：${failedKeys.map((k) => `${DIM_LABEL[k]} ${score(k)} < ${keyDimPass}`).join('、')}（跟款要求差异化/利润 ≥ ${keyDimPass}，其余三维 ≥ ${dimFloor} 即可），建议观察，不直接跟款。`,
  );
  return { verdict: 'review', label: '观察（关键维未达标）', reasons, missing, belowFloor, pass: false };
}
