// 线性三步向导的纯状态机：不依赖 DOM / React，可被 node:test 直接回归。
// 完成态只来自真实数据、有效筛选、已选与决定记录，绝不来自“访问过（visited）”。
// v0.7 对齐：取消五步流程，改为三步；原第 2、3 步合并为“挑选候选”，原第 4、5 步合并为“深挖与决定”。

export const WIZARD_STEPS = [1, 2, 3] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export type WizardView = 'input' | 'analysis';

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
    short: '挑选候选',
    title: '挑选候选',
    goal: '设置需求条件，生成候选并查看起量线索与风险；勾选要深挖的商品。',
  },
  3: {
    index: 3,
    short: '深挖与决定',
    title: '深挖与决定',
    goal: '记录选品证据与风险，客户报价后再核算；保存当前状态与依据。未报价不判利润通过。',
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

// 第 1–2 步为输入与挑选视图，第 3 步为深挖与决定视图。
export function deriveView(step: WizardStep): WizardView {
  return step <= 2 ? 'input' : 'analysis';
}

// 进入目标步骤的硬性前置；不满足时返回具体中文原因，禁止跳过必要条件。
export function canReachStep(target: WizardStep, snap: WizardSnapshot): StepGate {
  if (target === 1) return { ok: true };
  if (target === 2) {
    if (!snap.hasData) {
      return { ok: false, reason: '请先在第 1 步载入商品数据，再挑选候选。' };
    }
    return { ok: true };
  }
  // target === 3
  if (!snap.hasValidFilterResult) {
    return {
      ok: false,
      reason: '筛选条件、规则或数据已变更，请先在第 2 步重新生成候选，再进入深挖。',
    };
  }
  if (snap.pickedCount <= 0) {
    return { ok: false, reason: '请先在第 2 步勾选至少一款要深挖的商品。' };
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

// 完成判定全部基于真实业务状态。第 2 步完成 = 有效候选且已勾选；第 3 步完成 = 存在决定记录。
// 五维是否通过仍由证据规则独立判定，不因看过页面而伪造精筛通过。
export function isStepDone(step: WizardStep, snap: WizardSnapshot): boolean {
  switch (step) {
    case 1:
      return snap.hasData;
    case 2:
      return snap.hasValidFilterResult && snap.pickedCount > 0;
    case 3:
      return snap.decisionCount > 0;
  }
}

export function describeStep(step: WizardStep, snap: WizardSnapshot): string {
  switch (step) {
    case 1:
      return snap.hasData ? `已载入 ${snap.dataRowCount} 条` : '待载入数据';
    case 2:
      if (snap.selectionRunning) return '正在筛选';
      if (!snap.hasValidFilterResult)
        return snap.pickedCount ? '旧名单 · 待重新筛选' : '待生成候选';
      return snap.pickedCount ? `已选 ${snap.pickedCount} 款` : '已生成候选 · 待勾选';
    case 3:
      if (!snap.hasValidFilterResult)
        return snap.pickedCount ? '旧名单 · 待重新筛选' : '前置：先勾选候选';
      if (snap.decisionCount) return `已决定 ${snap.decisionCount} 款`;
      return snap.pickedCount ? `深挖 ${snap.pickedCount} 款` : '前置：先勾选候选';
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
        ? { hidden: false, label: '下一步：挑选候选', disabled: false }
        : {
            hidden: false,
            label: '下一步：挑选候选',
            disabled: true,
            reason: '请先在线采集或导入商品数据；不会自动载入演示数据来解锁。',
          };
    case 2:
      if (snap.selectionRunning) return { hidden: false, label: '正在筛选…', disabled: true };
      if (snap.hasValidFilterResult && snap.pickedCount > 0)
        return { hidden: false, label: `深挖已选 ${snap.pickedCount} 款`, disabled: false };
      if (snap.hasValidFilterResult)
        return {
          hidden: false,
          label: '深挖已选商品',
          disabled: true,
          reason: '请先在候选卡片上勾选至少一款要深挖的商品。',
        };
      return { hidden: false, label: '生成候选', disabled: false };
    case 3:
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
