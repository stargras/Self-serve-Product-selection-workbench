// Deliberately synthetic data for the isolated browser regression.
// No live shop, credential, product, or service is represented by these values.
export const FIXTURE_ENDPOINT = 'http://collector-fixture.invalid';
export const FIXTURE_TOKEN = 'synthetic-browser-fixture-not-a-real-secret';
export const fixtureHealth = {
  version: 1,
  platform: 'mac',
  capabilities: { pageRange: { supported: true, minPage: 1, maxPage: 20 } },
  accounts: [{ id: 'synthetic-shop', name: '模拟测试店铺（非真实账户）', ready: true }],
  activeJobId: null,
};

const root = (key, name) => ({ key, name, label: `${name} / 全部`, industryId: key, categoryId: '0', path: [name] });
const child = (group, groupName, index, name) => ({
  key: `${group}/${index}`,
  name,
  label: `${groupName} / ${name}`,
  industryId: group,
  categoryId: `${index},0`,
  path: [name],
});

// The first group alone exceeds the old 250-item slice. The non-toy group and
// its final leaf must remain selectable; keys mirror the service's real shape.
export const fixtureCategories = [
  root('fixture-toys', '模拟玩具乐器'),
  ...Array.from({ length: 260 }, (_, index) => child('fixture-toys', '模拟玩具乐器', index + 1, `模拟玩具${String(index + 1).padStart(3, '0')}`)),
  root('fixture-home', '模拟智能家居'),
  ...Array.from({ length: 59 }, (_, index) => child('fixture-home', '模拟智能家居', index + 1, `模拟家居${String(index + 1).padStart(3, '0')}`)),
  child('fixture-home', '模拟智能家居', 60, '模拟餐饮厨具'),
];
export const targetCategory = fixtureCategories.at(-1);
export const categoriesResponse = { version: 1, categories: fixtureCategories, snapshot: true };

const cell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
export function fixtureCsv({ prefix = 'CSV模拟', count = 3, category = targetCategory.name, sparse = false } = {}) {
  return [
    ['商品名称', '商品ID', '类目', '客单价', '近7天视频销量', '近7天视频销售额', '数据来源', '店铺', '是否旗舰店', '佣金率', '好评率', '近24小时销量', '前24小时销量', '统计截止时间'],
    ...Array.from({ length: count }, (_, index) => [
      `${prefix}商品${index + 1}`, `${prefix}-${index + 1}`, category,
      sparse ? '' : 35 + index, 1000 - 50 * index, sparse ? '' : 35000 - 500 * index,
      '浏览器隔离模拟数据', '模拟测试店铺（非真实账户）', '否',
      sparse ? '' : '40%', sparse ? '' : '99%', sparse ? '' : 200,
      sparse ? '' : 50, '2026-12-03',
    ]),
  ].map((row) => row.map(cell).join(',')).join('\r\n');
}

export function fixtureCollection({ prefix = '采集模拟', count = 3, category = targetCategory, sparse = false, empty = false } = {}) {
  return {
    version: 1,
    name: `${prefix}（非真实采集）`,
    csv: fixtureCsv({ prefix, count: empty ? 0 : count, category: category.name, sparse }),
    products: empty ? [] : Array.from({ length: count }, (_, index) => ({
      productId: `${prefix}-${index + 1}`,
      name: `${prefix}商品${index + 1}`,
      sourcePages: [{ window: 'week', page: 1 }],
    })),
    metadata: {
      date: '2026-12-03', timezone: 'Asia/Shanghai', complete: true, bounded: true,
      warnings: ['此结果仅用于本地浏览器模拟回归，不来自真实罗盘。'],
      pageRange: { startPage: 1, endPage: 20 },
      reports: [{
        categoryKey: category.key, categoryName: category.label,
        window: 'week', begin: '2026-11-26', end: '2026-12-02',
        startPage: 1, endPage: 20, pageSequence: [1], pages: 1,
        collected: empty ? 0 : count, stopReason: 'empty-page', rangeComplete: true, fullRankCovered: false,
      }],
    },
  };
}
