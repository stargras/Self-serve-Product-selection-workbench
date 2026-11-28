import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultConfig } from '../../client/src/pages/selection-workbench/rules/default-config.ts';
import {
  concludeEffectiveFiveDim,
  FIVE_DIM_KEYS,
  type EffectiveVerdict,
} from '../../client/src/pages/selection-workbench/rules/five-dim-conclusion.ts';
import type { FiveDimKey, RuleMode } from '../../client/src/pages/selection-workbench/rules/types.ts';

const config = createDefaultConfig();

type Scores = Record<FiveDimKey, number | null>;
const fullScores = (overrides: Partial<Scores> = {}): Scores => {
  const base = Object.fromEntries(FIVE_DIM_KEYS.map((key) => [key, 80])) as Scores;
  return { ...base, ...overrides };
};
const verdict = (mode: RuleMode, scores: Scores): EffectiveVerdict =>
  concludeEffectiveFiveDim(mode, scores, config).verdict;

test('潜力股：利润 50 不通过（低于关键维 70 且低于通过线 60）', () => {
  assert.equal(verdict('potential', fullScores({ profit: 50 })), 'review');
});

test('潜力股：利润 69 不通过（未达关键维 70）', () => {
  assert.equal(verdict('potential', fullScores({ profit: 69 })), 'review');
});

test('潜力股：全维 60 但需求 69 不通过（需求未达关键维 70）', () => {
  const scores = fullScores({
    demand: 69,
    differentiation: 60,
    profit: 70,
    supply: 60,
    compliance: 60,
  });
  assert.equal(verdict('potential', scores), 'review');
});

test('潜力股：恰好达线（全维 60，需求/利润 70）才建议测款', () => {
  const scores = fullScores({
    demand: 70,
    differentiation: 60,
    profit: 70,
    supply: 60,
    compliance: 60,
  });
  const conclusion = concludeEffectiveFiveDim('potential', scores, config);
  assert.equal(conclusion.verdict, 'trial');
  assert.equal(conclusion.pass, true);
});

test('潜力股：任一维 39 直接淘汰', () => {
  assert.equal(verdict('potential', fullScores({ compliance: 39 })), 'reject');
  assert.equal(verdict('potential', fullScores({ demand: 39 })), 'reject');
});

test('潜力股：缺证据（有效分 null）只能待核，不能通过', () => {
  const conclusion = concludeEffectiveFiveDim('potential', fullScores({ supply: null }), config);
  assert.equal(conclusion.verdict, 'pending');
  assert.equal(conclusion.pass, false);
  assert.deepEqual(conclusion.missing, ['supply']);
});

test('跟款：差异化 69 不通过（未达关键维 70，但 ≥60 给观察而非淘汰）', () => {
  const scores = fullScores({ demand: 80, differentiation: 69, profit: 70, supply: 75, compliance: 80 });
  assert.equal(verdict('hit', scores), 'review');
});

test('跟款：差异化 59（< 通过线 60）直接不建议跟款', () => {
  assert.equal(verdict('hit', fullScores({ differentiation: 59 })), 'reject');
});

test('跟款：缺 3–7 日序列导致需求 null，整体待核不通过', () => {
  const scores = fullScores({ demand: null });
  const conclusion = concludeEffectiveFiveDim('hit', scores, config);
  assert.equal(conclusion.verdict, 'pending');
  assert.ok(conclusion.reasons.some((r) => r.includes('3–7 日')));
});

test('跟款：全维达标且无待核才建议跟款', () => {
  const scores = fullScores({ demand: 75, differentiation: 72, profit: 70, supply: 65, compliance: 80 });
  const conclusion = concludeEffectiveFiveDim('hit', scores, config);
  assert.equal(conclusion.verdict, 'trial');
  assert.equal(conclusion.pass, true);
});

test('跟款（原文第6节）：差异化/利润≥70，其余三维仅≥40 即可建议跟款，不要求全维≥60', () => {
  // 顺序：需求40 差异化70 利润70 履约40 合规40
  const scores = fullScores({ demand: 40, differentiation: 70, profit: 70, supply: 40, compliance: 40 });
  const conclusion = concludeEffectiveFiveDim('hit', scores, config);
  assert.equal(conclusion.verdict, 'trial');
  assert.equal(conclusion.pass, true);
  assert.ok(!conclusion.reasons.some((r) => r.includes('五维均 ≥ 60')));
});

test('跟款：利润 69 未达关键维 70，给观察而非通过', () => {
  const scores = fullScores({ demand: 50, differentiation: 70, profit: 69, supply: 50, compliance: 50 });
  const conclusion = concludeEffectiveFiveDim('hit', scores, config);
  assert.equal(conclusion.verdict, 'review');
  assert.ok(conclusion.reasons.some((r) => r.includes('利润空间 69')));
});

test('跟款：任一维 39（低于淘汰线40）直接不建议', () => {
  assert.equal(verdict('hit', fullScores({ supply: 39 })), 'reject');
  assert.equal(verdict('hit', fullScores({ demand: 39 })), 'reject');
});
