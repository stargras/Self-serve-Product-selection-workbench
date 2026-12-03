import { test } from 'node:test';
import assert from 'node:assert/strict';

// The source adapter is browser-owned; this isolated test needs only its public registration surface.
(globalThis as any).window = {};
const { WorkbenchSource, collectionScope } = await import('../../client/src/pages/selection-workbench/data-source.ts');

test('collection scope keeps real taxonomy and windows but never copies arbitrary adapter fields', () => {
  const omittedAdapterValue = { syntheticFixture: true };
  const scope = collectionScope({ source: 'compass', categoryKey: 'kitchen-42', categoryLabel: '智能家居 / 餐饮厨具', windows: ['week', 'week', 'unsupported'], date: '2026-12-03', finishedAt: '2026-12-03T12:00:00Z', scopeNote: '仅覆盖本次采集范围。', token: omittedAdapterValue, cookie: omittedAdapterValue });
  assert.deepEqual(scope, { source: 'compass', categoryKey: 'kitchen-42', categoryLabel: '智能家居 / 餐饮厨具', windows: ['week'], date: '2026-12-03', finishedAt: '2026-12-03T12:00:00Z', scopeNote: '仅覆盖本次采集范围。' });
  assert.equal(collectionScope(undefined), undefined);
  assert.equal(collectionScope({ source: 'other' }), undefined);
});

test('successful collector import retains observed leaf category and selected source path separately', async () => {
  const detach = WorkbenchSource.register({ version: 1, load: async () => ({ name: '模拟采集结果', csv: '商品名称,商品ID,商品类目,客单价\n测试锅,fixture-1,餐饮厨具,88', collection: { source: 'compass', categoryKey: 'kitchen-42', categoryLabel: '智能家居 / 餐饮厨具', windows: ['week'] } }) });
  const data = await WorkbenchSource.load();
  assert.equal(data.rows[0].category, '餐饮厨具');
  assert.equal(data.rows[0].price, 88);
  assert.equal(data.collection?.categoryLabel, '智能家居 / 餐饮厨具');
  assert.deepEqual(data.collection?.windows, ['week']);
  detach();
});
