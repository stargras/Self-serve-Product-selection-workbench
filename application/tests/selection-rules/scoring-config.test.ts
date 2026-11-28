import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultConfig,
  evaluateProduct,
  ruleConfigSignature,
  configFingerprintShort,
  scoreInitial,
  validateConfig,
} from '../../client/src/pages/selection-workbench/rules/index.ts';
import { makeProduct } from './fixtures.ts';

const config = createDefaultConfig();
const product = makeProduct();

test('初评分需求分按公式且封顶，从零起量为 100，缺倍数为 null', () => {
  assert.equal(scoreInitial(product, 2, false, config).demand, 70);
  assert.equal(scoreInitial(product, 10, false, config).demand, 100);
  assert.equal(scoreInitial(product, 0, true, config).demand, 100);
  assert.equal(scoreInitial(product, null, false, config).demand, null);
});

test('初评分利润分照附件公式，缺佣金为 null', () => {
  assert.equal(scoreInitial(makeProduct({ commissionRaw: '30%' }), 2, false, config).profit, 40);
  assert.equal(scoreInitial(makeProduct({ commissionRaw: '40%' }), 2, false, config).profit, 55);
  assert.equal(scoreInitial(makeProduct({ commissionRaw: '50%' }), 2, false, config).profit, 90);
  assert.equal(scoreInitial(makeProduct({ commissionRaw: '60%' }), 2, false, config).profit, 100);
  assert.equal(scoreInitial(makeProduct({ commissionRaw: null }), 2, false, config).profit, null);
});

test('五维缺证据维度为 null 且建议待核，不建议直接测款', () => {
  const result = scoreInitial(product, 4, false, config);
  assert.equal(result.differentiation, null);
  assert.equal(result.supply, null);
  assert.equal(result.compliance, null);
  // 基线缺内容热度/货源等，潜力股五维存在缺维度 → 建议观察待核。
  const eval5 = makeProduct({});
  const evaluation = evaluateProduct(eval5, 'potential', config);
  assert.ok(evaluation.fiveDim.missingDimensions.length > 0);
  assert.equal(evaluation.fiveDim.suggestion, 'review');
});

test('默认配置通过校验，破坏阈值后报错；指纹随模式变化', () => {
  assert.deepEqual(validateConfig(config), []);
  const broken = createDefaultConfig();
  broken.shared.reviewWatch.value = 95;
  assert.ok(validateConfig(broken).length > 0);
  const sigPotential = ruleConfigSignature('potential', config);
  const sigHit = ruleConfigSignature('hit', config);
  assert.notEqual(sigPotential, sigHit);
  const sigAgain = ruleConfigSignature('potential', createDefaultConfig());
  assert.equal(sigPotential, sigAgain);
});

test('配置短哈希能区分阈值修改与词表新增，默认配置稳定', () => {
  const base = createDefaultConfig();
  const changedThreshold = createDefaultConfig();
  changedThreshold.shared.commissionPass.value = 40;
  const addedWords = createDefaultConfig();
  addedWords.shared.counterfeitWords.push('高仿');
  const baseFp = configFingerprintShort(base);
  assert.match(baseFp, /^[0-9a-f]{8}$/);
  assert.equal(configFingerprintShort(createDefaultConfig()), baseFp);
  assert.notEqual(configFingerprintShort(changedThreshold), baseFp);
  assert.notEqual(configFingerprintShort(addedWords), baseFp);
  assert.notEqual(configFingerprintShort(changedThreshold), configFingerprintShort(addedWords));
});
