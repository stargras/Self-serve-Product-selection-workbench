import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';

import * as wizard from '../../client/src/pages/selection-workbench/wizard-state.ts';

const source = readFileSync(
  new URL('../../client/src/pages/selection-workbench/interface.ts', import.meta.url),
  'utf8',
);
const layout = readFileSync(
  new URL('../../client/src/pages/selection-workbench/SelectionWorkbench.tsx', import.meta.url),
  'utf8',
);

function productionBlock(start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `Production navigation block not found: ${start}`);
  return stripTypeScriptTypes(source.slice(from, to), { mode: 'transform' });
}

// Keep the actual panel mapping, snapshot, navigation rendering, gates and filter
// completion together. Only unrelated filtering, cards and browser APIs are stubbed.
const code = [
  productionBlock('const WIZARD_PANEL_MAP:', 'function setDataSourceMode('),
  productionBlock('function goWizardStep(', 'function changePicked('),
  productionBlock('async function runFilters(', 'const submitFilters='),
].join('\n');

function harness({ hasData = false, picked = false, step = 1 } = {}) {
  // Missing elements stay missing: adding steps to the state machine without the
  // matching JSX must fail here, including when legacy navigation is hidden.
  const elements = new Map(
    [...layout.matchAll(/\bid="([^"]+)"/g)].map((match) => [
      match[1],
      {
        textContent: '',
        value: match[1] === 'candidate-limit' ? '8' : '',
        hidden: false,
        inert: false,
        disabled: false,
        dataset: {} as Record<string, string>,
        attributes: new Map<string, string>(),
        classList: { toggle() {} },
        setAttribute(name: string, value: string) { this.attributes.set(name, value); },
        removeAttribute(name: string) { this.attributes.delete(name); },
        focus() {},
        scrollIntoView() {},
      },
    ]),
  );
  const item = { row: { productId: 'navigation-fixture', sourceRow: 1, name: '测试商品' } };
  const state: any = {
    wizardStep: step,
    view: 'input',
    data: hasData ? { rows: [item.row] } : null,
    output: null,
    draft: {},
    picked: new Map(picked ? [['1', item]] : []),
    decisions: new Map(),
    selectionRun: null,
    ruleMode: 'basic',
    ruleRun: null,
  };
  let deepRenders = 0;
  const errors: unknown[] = [];
  const context: any = vm.createContext({
    ...wizard,
    state,
    $: (id: string) => elements.get(id) ?? null,
    requestAnimationFrame: (callback: () => void) => { callback(); return 1; },
    AbortController,
    structuredClone,
    valid: () => '',
    tags: () => [],
    SelectionStrategy: {
      run: async () => ({ missing: [], items: [item], unusable: 0, uncertain: 0, differentWindow: 0 }),
    },
    applyRuleTiering: (items: unknown[]) => items,
    decisionInfo: () => ({ key: item.row.productId }),
    note() {},
    logger: { info() {}, error: (...args: unknown[]) => errors.push(args) },
    renderStep3: () => { deepRenders += 1; },
    renderOutput: () => context.syncWizard(),
    submitFilters: () => context.runFilters(),
  });
  vm.runInContext(code, context);
  return { state, elements, context, errors, get deepRenders() { return deepRenders; } };
}

test('empty workspace renders actual navigation against the mounted JSX without missing nodes', () => {
  const h = harness();
  assert.doesNotThrow(() => h.context.syncWizard());
  assert.equal(h.state.view, 'input');
  assert.equal(h.elements.get('wb-step-1')?.hidden, false);
  assert.equal(h.elements.get('wb-step-3-candidates')?.inert, true);
  assert.equal(h.elements.get('output-view')?.inert, true);
  assert.equal(h.elements.get('wizard-tab-1')?.attributes.get('aria-current'), 'step');
  assert.equal(h.elements.get('wizard-primary')?.disabled, true);
});

test('successful first filtering remains in candidate selection and does not render deep analysis', async () => {
  const h = harness({ hasData: true });
  await h.context.runFilters();
  assert.deepEqual(h.errors, []);
  assert.equal(h.state.output.type, 'rows');
  assert.equal(h.state.output.items.length, 1);
  assert.equal(h.state.wizardStep, 2);
  assert.equal(h.state.view, 'input');
  assert.equal(h.deepRenders, 0);
  assert.equal(h.elements.get('wizard-tab-2')?.attributes.get('aria-current'), 'step');
  assert.equal(h.elements.get('wizard-status')?.dataset.error, 'false');
  assert.equal(h.elements.get('wizard-primary')?.disabled, true);
});

test('refiltering with a retained selection does not automatically open the old selection for analysis', async () => {
  const h = harness({ hasData: true, picked: true, step: 2 });
  await h.context.runFilters();
  assert.deepEqual(h.errors, []);
  assert.equal(h.state.output.type, 'rows');
  assert.equal(h.state.picked.size, 1);
  assert.equal(h.state.wizardStep, 2);
  assert.equal(h.state.view, 'input');
  assert.equal(h.deepRenders, 0);
  assert.equal(h.elements.get('wizard-primary')?.disabled, false);
});

test('deep analysis requires a current filter result and a selection; valid selection opens analysis', async () => {
  const h = harness({ hasData: true, step: 2 });
  await h.context.runFilters();
  h.context.goWizardStep(3);
  assert.equal(h.state.wizardStep, 2);
  assert.equal(h.elements.get('wizard-status')?.dataset.error, 'true');
  assert.equal(h.deepRenders, 0);

  h.state.picked.set('1', h.state.output.items[0]);
  const currentResult = h.state.output;
  h.state.output = null;
  h.context.goWizardStep(3);
  assert.equal(h.state.wizardStep, 2);
  assert.equal(h.deepRenders, 0);

  h.state.output = currentResult;
  h.context.handleWizardPrimary();
  assert.equal(h.state.wizardStep, 3);
  assert.equal(h.state.view, 'analysis');
  assert.equal(h.deepRenders, 1);
});
