// 《选品逻辑全拆解 v0.2》默认规则配置。所有暂定值都带状态标记，不包装成已确认标准。
import {
  RULE_STATUS,
  type ConfigValidationIssue,
  type RuleConfig,
  type RuleMode,
  type WorkbenchRuleMode,
} from './types.ts';

export const RULES_VERSION = 'v0.2-draft.1';

const meta = (
  value: number,
  status: RuleConfig['boundary']['yesterdaySplit']['status'],
  note: string,
) => ({ value, status, note });

export function createDefaultConfig(): RuleConfig {
  return {
    version: RULES_VERSION,
    boundary: {
      yesterdaySplit: meta(
        1000,
        RULE_STATUS.placeholder,
        '昨日销量 1000 作为潜力股/爆品跟款分界，占位待运营确认（v0.7 §7.1：占位，不作淘汰线）。',
      ),
    },
    shared: {
      commissionPass: meta(
        30,
        RULE_STATUS.placeholder,
        '佣金 ≥30% 通过（对应 ROI 约 3.0），口述，未经统一确认。',
      ),
      commissionStrong: meta(
        50,
        RULE_STATUS.placeholder,
        '佣金 ≥50% 仅作高佣金/强推标记，不覆盖观察，待确认。',
      ),
      reviewPass: meta(90, RULE_STATUS.placeholder, '普通类目好评率 ≥90% 通过，口述，未经统一确认。'),
      reviewWatch: meta(
        85,
        RULE_STATUS.placeholder,
        '普通类目好评率 85% 至不足 90% 进观察，口述，未经统一确认。',
      ),
      reviewReject: meta(
        85,
        RULE_STATUS.placeholder,
        '普通类目好评率低于 85% 淘汰，口述，未经统一确认。',
      ),
      applianceReviewPass: meta(
        90,
        RULE_STATUS.placeholder,
        '家电好评率不放宽，低于 90% 淘汰，口述，未经统一确认。',
      ),
      excludeWords: [
        '玻璃',
        '陶瓷',
        '瓷',
        '易碎',
        '液体',
        '精油',
        '香水',
        '洗发水',
        '沐浴露',
        '洗衣液',
        '灯泡',
        '镜子',
      ],
      applianceWords: [
        '冰箱',
        '洗衣机',
        '空调',
        '电视',
        '热水器',
        '油烟机',
        '燃气灶',
        '消毒柜',
        '洗碗机',
        '微波炉',
        '电烤箱',
        '电磁炉',
        '空气净化器',
        '电风扇',
        '取暖器',
        '加湿器',
        '吸尘器',
        '净水器',
      ],
      applianceCategories: [
        '家用电器',
        '大家电',
        '厨房电器',
        '生活电器',
        '个护健康电器',
        '影音电器',
      ],
      counterfeitWords: [],
      audienceMismatchWords: [],
    },
    potential: {
      todayMin: meta(
        50,
        RULE_STATUS.placeholder,
        '今日销量下限 50，防 0→3 噪声，占位待确认（附件 3、8.1）。',
      ),
      surgeRatio: meta(
        2,
        RULE_STATUS.placeholder,
        '今/昨突增 ≥2 倍；昨日为 0 视为从零起量，占位待确认。',
      ),
      influencerMax: meta(
        10,
        RULE_STATUS.placeholder,
        '潜力股在售达人 ≤10 才算未扎堆，占位待确认。',
      ),
    },
    hit: {
      pullbackRatio: meta(
        0.8,
        RULE_STATUS.placeholder,
        '爆品今/昨 <0.8 判回落见顶淘汰，占位待确认。',
      ),
      influencerNormal: meta(10, RULE_STATUS.placeholder, '跟款在售达人 ≤10 正常，占位。'),
      influencerWatch: meta(
        30,
        RULE_STATUS.placeholder,
        '跟款在售达人 11–30 观察、需找切口，>30 淘汰，占位。',
      ),
    },
    scoring: {
      status: RULE_STATUS.draft,
      dimFloor: 40,
      dimPass: 60,
      keyDimPass: 70,
    },
  };
}

const isPercent = (v: number): boolean => Number.isFinite(v) && v >= 0 && v <= 100;
const isNonNegative = (v: number): boolean => Number.isFinite(v) && v >= 0;

export function validateConfig(config: RuleConfig): ConfigValidationIssue[] {
  const issues: ConfigValidationIssue[] = [];
  const push = (path: string, message: string) => issues.push({ path, message });
  const num = (path: string, m: { value: number }, ok: (v: number) => boolean, msg: string) => {
    if (!ok(m.value)) push(path, msg);
  };

  num('boundary.yesterdaySplit', config.boundary.yesterdaySplit, isNonNegative, '分界销量需为非负数。');
  num('shared.commissionPass', config.shared.commissionPass, isPercent, '佣金通过率需在 0–100。');
  num('shared.commissionStrong', config.shared.commissionStrong, isPercent, '强推佣金率需在 0–100。');
  num('shared.reviewPass', config.shared.reviewPass, isPercent, '好评通过率需在 0–100。');
  num('shared.reviewWatch', config.shared.reviewWatch, isPercent, '好评观察线需在 0–100。');
  num('shared.reviewReject', config.shared.reviewReject, isPercent, '好评淘汰线需在 0–100。');
  num(
    'shared.applianceReviewPass',
    config.shared.applianceReviewPass,
    isPercent,
    '家电好评线需在 0–100。',
  );
  if (config.shared.reviewWatch.value >= config.shared.reviewPass.value) {
    push('shared.reviewWatch', '普通好评观察线应低于通过线。');
  }
  if (config.shared.commissionPass.value > config.shared.commissionStrong.value) {
    push('shared.commissionPass', '佣金通过率不应高于强推率。');
  }
  num('potential.todayMin', config.potential.todayMin, isNonNegative, '今日下限需为非负数。');
  num(
    'potential.surgeRatio',
    config.potential.surgeRatio,
    (v) => Number.isFinite(v) && v > 0,
    '突增倍数需大于 0。',
  );
  num(
    'potential.influencerMax',
    config.potential.influencerMax,
    (v) => Number.isInteger(v) && v >= 0,
    '潜力股达人数需为非负整数。',
  );
  num(
    'hit.pullbackRatio',
    config.hit.pullbackRatio,
    (v) => Number.isFinite(v) && v > 0 && v <= 1,
    '回落线需在 0–1 之间。',
  );
  num(
    'hit.influencerNormal',
    config.hit.influencerNormal,
    (v) => Number.isInteger(v) && v >= 0,
    '跟款正常达人数需为非负整数。',
  );
  num(
    'hit.influencerWatch',
    config.hit.influencerWatch,
    (v) => Number.isInteger(v) && v >= 0,
    '跟款观察达人数需为非负整数。',
  );
  if (config.hit.influencerNormal.value >= config.hit.influencerWatch.value) {
    push('hit.influencerNormal', '跟款正常达人线应低于观察达人线。');
  }
  const { dimFloor, dimPass, keyDimPass } = config.scoring;
  if (!(dimFloor >= 0 && dimFloor < dimPass && dimPass <= keyDimPass && keyDimPass <= 100)) {
    push('scoring', '五维分数线需满足 0 ≤ 淘汰线 < 通过线 ≤ 关键维线 ≤ 100。');
  }
  for (const [path, words] of [
    ['shared.excludeWords', config.shared.excludeWords],
    ['shared.applianceWords', config.shared.applianceWords],
  ] as const) {
    if (!Array.isArray(words) || words.some((w) => typeof w !== 'string')) {
      push(path, '词表需为字符串数组。');
    }
  }
  return issues;
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

// 模式 + 规则配置的稳定指纹；配置或模式变化即改变，用于使旧筛选/AI 任务失效。
export function ruleConfigSignature(mode: RuleMode, config: RuleConfig): string {
  return stableStringify({ mode, config });
}

// 工作台模式（含基础模式）+ 规则配置的稳定指纹。基础模式不跑潜力股/跟款有序规则，
// 显式记录 ruleTieringApplied:false，不与其他模式指纹混用；模式或配置变化即改变，用于使旧 AI 任务失效。
export function workbenchRuleSignature(mode: WorkbenchRuleMode, config: RuleConfig): string {
  if (mode === 'basic') {
    return stableStringify({ mode, ruleTieringApplied: false, config });
  }
  return ruleConfigSignature(mode, config);
}

// 仅规则配置内容的指纹（不含模式），用于配置 revision 核对与 AI 任务携带。
export function configFingerprint(config: RuleConfig): string {
  return stableStringify({ config });
}

// FNV-1a 32 位短哈希：把完整稳定指纹压成可区分的 8 位十六进制短码用于页面展示。
export function shortHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// 页面展示用配置短码；完整 configFingerprint 仍随 AI 任务做严格校验。
export function configFingerprintShort(config: RuleConfig): string {
  return shortHash(configFingerprint(config));
}
