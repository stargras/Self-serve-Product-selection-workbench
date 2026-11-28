// 线性五步向导的纯状态机：不依赖 DOM / React，可被 node:test 直接回归。
// 完成态只来自真实数据、有效筛选、已选与复核记录，绝不来自“访问过（visited）”。

export const WIZARD_STEPS = [1, 2, 3, 4, 5] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export type WizardView = 'input' | 'analysis' | 'library';

export interface WizardStepMeta {
  index: number;
  short: string;
  title: string;
  goal: string;
}

export const WIZARD_STEP_META: Record<WizardStep, WizardStepMeta> = {
  1: {
    index: 1,
    short: '准备数据',
    title: '准备数据',
    goal: '连接本机采集服务或导入授权 CSV，核对来源、日期与数量，并按需补充数据。',
  },
  2: {
    index: 2,
    short: '明确需求',
    title: '明确需求',
    goal: '用手动条件或自然语言描述选品需求，选择规则模式并生成候选。',
  },
  3: {
    index: 3,
    short: '挑选候选',
    title: '挑选候选',
    goal: '查看起量线索与风险，勾选值得核对或向客户要报价的商品。',
  },
  4: {
    index: 4,
    short: '深挖自检',
    title: '深挖与自检',
    goal: '记录选品证据与四类风险，客户报价后计算盈亏ROI，完成六项自检。',
  },
  5: {
    index: 5,
    short: '保存决定',
    title: '保存决定',
    goal: '记录当前客户的待报价、待复核、可上线等状态与依据；未报价不判利润通过。',
  },
};

export interface WizardSnapshot {
  hasData: boolean;
  dataRowCount: number;
  hasValidFilterResult: boolean;
  selectionRunning: boolean;
  pickedCount: number;
  decisionCount: number;
}

export interface StepGate {
  ok: boolean;
  reason?: string;
}

export function isWizardStep(value: number): value is WizardStep {
  return (WIZARD_STEPS as readonly number[]).includes(value);
}

// 旧三视图由五步派生：1-3 共享原 input-view，4=output-view，5=library-view。
export function deriveView(step: WizardStep): WizardView {
  if (step <= 3) return 'input';
  if (step === 4) return 'analysis';
  return 'library';
}

// 进入目标步骤的硬性前置；不满足时返回具体中文原因，禁止跳过必要条件。
export function canReachStep(target: WizardStep, snap: WizardSnapshot): StepGate {
  if (target === 1) return { ok: true };
  if (target === 2) {
    if (!snap.hasData) {
      return { ok: false, reason: '请先在第 1 步载入商品数据，再明确需求。' };
    }
    return { ok: true };
  }
  if (target === 3) {
    if (!snap.hasData) {
      return { ok: false, reason: '请先在第 1 步载入商品数据。' };
    }
    if (!snap.hasValidFilterResult) {
      return {
        ok: false,
        reason: '请先在第 2 步设置条件并生成有效候选；不能跳过校验显示旧候选。',
      };
    }
    return { ok: true };
  }
  if (target === 4) {
    if (!snap.hasValidFilterResult) {
      return {
        ok: false,
        reason: '筛选条件、规则或数据已变更，请先回第 2 步重新生成候选，再进入深挖。',
      };
    }
    if (snap.pickedCount <= 0) {
      return { ok: false, reason: '请先在第 3 步勾选至少一款要深挖的商品。' };
    }
    return { ok: true };
  }
  if (!snap.hasValidFilterResult) {
    return {
      ok: false,
      reason: '当前筛选已失效，请先回第 2 步重新生成候选，再记录运营决定。',
    };
  }
  if (snap.pickedCount <= 0) {
    return { ok: false, reason: '请先勾选商品并完成深挖，再记录运营决定。' };
  }
  return { ok: true };
}

export type StepState = 'done' | 'current' | 'open' | 'locked';

export interface StepStatus {
  step: WizardStep;
  state: StepState;
  done: boolean;
  label: string;
}

// 完成判定全部基于真实业务状态；第 4 步只承认“存在真实已选对象”，
// 五维是否通过仍由证据规则独立判定，不因看过页面而伪造精筛通过。
export function isStepDone(step: WizardStep, snap: WizardSnapshot): boolean {
  switch (step) {
    case 1:
      return snap.hasData;
    case 2:
      return snap.hasValidFilterResult;
    case 3:
      return snap.hasValidFilterResult && snap.pickedCount > 0;
    case 4:
      return snap.hasValidFilterResult && snap.pickedCount > 0;
    case 5:
      return snap.decisionCount > 0;
  }
}

export function describeStep(step: WizardStep, snap: WizardSnapshot): string {
  switch (step) {
    case 1:
      return snap.hasData ? `已载入 ${snap.dataRowCount} 条` : '待载入数据';
    case 2:
      if (snap.selectionRunning) return '正在筛选';
      return snap.hasValidFilterResult ? '已生成候选' : '待生成候选';
    case 3:
      if (!snap.hasValidFilterResult)
        return snap.pickedCount ? '旧名单 · 待重新筛选' : '待勾选候选';
      return snap.pickedCount ? `已选 ${snap.pickedCount} 款` : '待勾选候选';
    case 4:
      if (!snap.hasValidFilterResult)
        return snap.pickedCount ? '旧名单 · 待重新筛选' : '前置：先勾选候选';
      return snap.pickedCount ? `深挖 ${snap.pickedCount} 款` : '前置：先勾选候选';
    case 5:
      return snap.decisionCount ? `已决定 ${snap.decisionCount} 款` : '待保存决定';
  }
}

export function getStepStatuses(
  current: WizardStep,
  snap: WizardSnapshot,
): StepStatus[] {
  return WIZARD_STEPS.map((step: WizardStep): StepStatus => {
    const done = isStepDone(step, snap);
    let state: StepState;
    if (step === current) state = 'current';
    else if (!canReachStep(step, snap).ok) state = 'locked';
    else state = 'open';
    return { step, state, done, label: describeStep(step, snap) };
  });
}

export interface PrimaryAction {
  hidden: boolean;
  label: string;
  disabled: boolean;
  reason?: string;
}

// 每步底部唯一主动作；disabled 时必须给出可解释原因，不允许静默不可点。
export function primaryActionFor(
  step: WizardStep,
  snap: WizardSnapshot,
): PrimaryAction {
  switch (step) {
    case 1:
      return snap.hasData
        ? { hidden: false, label: '下一步：明确需求', disabled: false }
        : {
            hidden: false,
            label: '下一步：明确需求',
            disabled: true,
            reason: '请先在线采集或导入商品数据；不会自动载入演示数据来解锁。',
          };
    case 2:
      return {
        hidden: false,
        label: snap.selectionRunning ? '正在筛选…' : '生成候选',
        disabled: snap.selectionRunning,
      };
    case 3:
      return snap.pickedCount > 0
        ? { hidden: false, label: `分析已选 ${snap.pickedCount} 款`, disabled: false }
        : {
            hidden: false,
            label: '分析已选商品',
            disabled: true,
            reason: '请先在候选卡片上勾选至少一款要深挖的商品。',
          };
    case 4:
      return { hidden: false, label: '进入决策', disabled: snap.pickedCount <= 0 };
    case 5:
      return { hidden: true, label: '', disabled: true };
  }
}

// 数据 / 规则 / 条件 / 自选变化后，后续步骤的完成态随之失效，向导只反映真实状态。
export function buildSnapshot(input: {
  dataRowCount: number;
  hasValidFilterResult: boolean;
  selectionRunning: boolean;
  pickedCount: number;
  decisionCount: number;
}): WizardSnapshot {
  return {
    hasData: input.dataRowCount > 0,
    dataRowCount: input.dataRowCount,
    hasValidFilterResult: input.hasValidFilterResult,
    selectionRunning: input.selectionRunning,
    pickedCount: input.pickedCount,
    decisionCount: input.decisionCount,
  };
}
