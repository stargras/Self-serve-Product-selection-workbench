// 选品规则领域类型（《选品逻辑全拆解 v0.2》）。纯类型与常量，不含任何 DOM / engine 依赖。

export const RULE_STATUS = {
  confirmed: 'confirmed',
  placeholder: 'placeholder',
  draft: 'draft',
  gap: 'gap',
} as const;
export type RuleStatus = (typeof RULE_STATUS)[keyof typeof RULE_STATUS];
export const RULE_STATUS_LABELS: Record<RuleStatus, string> = {
  confirmed: '已确认',
  placeholder: '占位',
  draft: '草稿',
  gap: '缺口',
};

export const RULE_MODES = ['potential', 'hit'] as const;
export type RuleMode = (typeof RULE_MODES)[number];
export const WORKBENCH_RULE_MODES = ['basic', ...RULE_MODES] as const;
export type WorkbenchRuleMode = (typeof WORKBENCH_RULE_MODES)[number];
export const RULE_MODE_LABELS: Record<RuleMode, string> = {
  potential: '潜力股',
  hit: '爆品跟款',
};

export const RULE_VERDICTS = ['trial', 'watch', 'reject', 'unavailable'] as const;
export type RuleVerdict = (typeof RULE_VERDICTS)[number];
export const RULE_VERDICT_LABELS: Record<RuleVerdict, string> = {
  trial: '测款候选',
  watch: '观察',
  reject: '淘汰',
  unavailable: '数据不可用',
};

// 销量口径：连续两个 24 小时 / 日历今昨（时间未校齐）/ 近 7 天（不可当今昨）/ 无数据。
export const SALES_CALIBERS = ['rolling24h', 'calendar', 'week7d', 'none'] as const;
export type SalesCaliber = (typeof SALES_CALIBERS)[number];
export const SALES_CALIBER_LABELS: Record<SalesCaliber, string> = {
  rolling24h: '近24小时/前24小时',
  calendar: '日历今日/昨日（时间未校齐）',
  week7d: '近7天视频销量',
  none: '无今昨销量',
};

export type PercentUnit = 'percent' | 'decimal';

export interface PercentMetric {
  // 统一折算为百分制数值，如 30 表示 30%；不允许把缺值补成 0。
  value: number;
  raw: string;
  unit: PercentUnit;
  source: string;
}

export interface MetricRange {
  lo: number;
  hi: number;
  // 区间中值试算结果；单点值时 lo===hi===mid。
  mid: number;
  raw: string;
  // true 表示由区间折算（界面需标注「区间中值试算」）。
  estimated: boolean;
}

export interface SalesMetric {
  range: MetricRange;
  caliber: SalesCaliber;
  // 日历今昨口径下为 false，提示「时间未校齐」；rolling24h 为 true。
  timeAligned: boolean;
  raw: string;
  source: string;
}

export interface ContentEvidence {
  videoCount: number | null;
  heat: string;
  source: string;
}

export interface ApplianceMatch {
  isAppliance: boolean;
  // 命中明确家电类目（强信号）。
  byCategory: boolean;
  // 仅命中草稿家电词表（弱信号，可编辑）。
  byKeyword: boolean;
  matched: string[];
}

// 规则评估输入：由 engine/interface 把原始行规整后提供，缺失一律 null，禁止用 0 顶替。
export interface RuleProduct {
  id: string;
  name: string;
  category: string;
  productUrl: string;
  commission: PercentMetric | null;
  positiveRate: PercentMetric | null;
  influencerCount: number | null;
  influencerSource: string;
  // 是否品牌旗舰店：true/false 为明确来源；null 表示未知，界面须标「待核」，不得默认为非旗舰。
  isFlagship: boolean | null;
  flagshipSource: string;
  today: SalesMetric | null;
  yesterday: SalesMetric | null;
  series3to7: number[] | null;
  purchasePrice: number | null;
  contentEvidence: ContentEvidence | null;
  weekVideo: MetricRange | null;
  statsEnd: string;
  appliance: ApplianceMatch;
}

export interface ThresholdMeta {
  value: number;
  status: RuleStatus;
  note: string;
}

export interface RuleConfig {
  version: string;
  boundary: {
    // 模式分界：昨日销量 1000【占位】。
    yesterdaySplit: ThresholdMeta;
  };
  shared: {
    commissionPass: ThresholdMeta; // 佣金 ≥30% 通过【已确认】
    commissionStrong: ThresholdMeta; // 佣金 ≥50% 强推标记【已确认】
    reviewPass: ThresholdMeta; // 普通好评 ≥90% 通过【已确认】
    reviewWatch: ThresholdMeta; // 普通好评 85%~不足90% 观察【已确认】
    reviewReject: ThresholdMeta; // 普通好评 <85% 淘汰【已确认】
    applianceReviewPass: ThresholdMeta; // 家电好评 ≥90%，否则淘汰【已确认】
    excludeWords: string[]; // 排除词表【草稿】
    applianceWords: string[]; // 家电词表【草稿】
    applianceCategories: string[]; // 明确家电类目【已确认识别依据】
    counterfeitWords: string[]; // 仿品词表【缺口，空】
    audienceMismatchWords: string[]; // 客群不符词表【缺口，空】
  };
  potential: {
    todayMin: ThresholdMeta; // 今日销量下限 50【占位】
    surgeRatio: ThresholdMeta; // 突增倍数 2【占位】
    influencerMax: ThresholdMeta; // 扎堆达人 ≤10【占位】
  };
  hit: {
    pullbackRatio: ThresholdMeta; // 今/昨回落线 0.8【占位】
    influencerNormal: ThresholdMeta; // 达人 ≤10 正常【占位】
    influencerWatch: ThresholdMeta; // 达人 11~30 观察【占位】
  };
  scoring: {
    status: RuleStatus;
    // 五维分数线【草稿】
    dimFloor: number; // 任一维 <40 不建议
    dimPass: number; // 测款需五维 ≥60
    keyDimPass: number; // 关键维（需求/利润 或 差异化/利润）≥70
  };
}

export interface FailedRule {
  order: number;
  code: string;
  label: string;
  detail: string;
}

export interface RuleEvidence {
  label: string;
  value: string;
}

export interface InitialScores {
  // 规则试算/草稿；缺证据维度为 null，禁止编造。
  demand: number | null;
  profit: number | null;
  differentiation: null;
  supply: null;
  compliance: null;
  status: RuleStatus;
}

export type FiveDimKey =
  | 'demand'
  | 'differentiation'
  | 'profit'
  | 'supply'
  | 'compliance';

export interface FiveDimResult {
  scores: Record<FiveDimKey, number | null>;
  // 客户端依据合法分数计算的草稿建议档位；运营决定保持独立。
  suggestion: 'trial' | 'review' | 'reject';
  suggestionLabel: string;
  missingDimensions: FiveDimKey[];
  status: RuleStatus;
}

export interface RuleEvaluation {
  id: string;
  name: string;
  mode: RuleMode;
  verdict: RuleVerdict;
  // 第一个失败的有序规则；测款/观察的软门槛不写失败规则。
  failedRule: FailedRule | null;
  evidence: RuleEvidence[];
  missingFields: string[];
  pendingChecks: string[];
  // 昨日销量落到另一模式时的切换建议（不代表不适合经营）。
  suggestSwitch: RuleMode | null;
  fromZero: boolean;
  highCommission: boolean;
  caliberNote: string;
  initialScores: InitialScores;
  fiveDim: FiveDimResult;
}

export interface RuleRunSummary {
  total: number;
  counts: Record<RuleVerdict, number>;
  mode: RuleMode;
  configVersion: string;
  signature: string;
}

export interface RuleRunResult {
  evaluations: RuleEvaluation[];
  summary: RuleRunSummary;
}

export interface ConfigValidationIssue {
  path: string;
  message: string;
}
