import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import { parseCollectorImport } from '../../client/src/pages/selection-workbench/collector/collector-import.ts';

const csv = (headers: string[], ...values: unknown[][]) =>
  [headers, ...values]
    .map((row) => row.map((value) => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(','))
    .join('\n');

const rankProduct = {
  priceBand: '30-50',
  imageUrl: 'https://cdn.example/b.png',
  shopName: 'B店',
  detailUrl: 'https://compass.example/p/2',
  topVideos: [{ url: 'https://douyin.example/v/1' }, { videoId: 'raw-1' }],
};

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    name: '罗盘短视频榜采集',
    metadata: { date: '2026-12-04', complete: true },
    ...overrides,
  };
}

test('JSON 往返：带 csv 时复用原表并按商品ID补齐窗口与图片', () => {
  const text = JSON.stringify(
    envelope({
      csv: csv(['商品名称', '商品ID'], ['A', '101']),
      products: [
        {
          name: 'A',
          productId: '101',
          imageUrl: 'https://cdn.example/a.png',
          windows: {
            day: {
              rank: 7,
              rankChange: -2,
              newOnRank: false,
              gmv: { lo: 100, hi: 200 },
              window: { label: '昨日', begin: '2026-12-03', end: '2026-12-03', timezone: 'Asia/Shanghai' },
              rankProduct,
            },
          },
        },
      ],
    }),
  );
  const imported = parseCollectorImport(text, '采集结果.json');
  const data = Engine.parseCSV(imported.csv, imported.name);
  const row = data.rows[0];
  assert.equal(imported.name, '罗盘短视频榜采集');
  assert.equal(imported.collection?.complete, true);
  assert.equal(row.image, 'https://cdn.example/a.png');
  assert.equal(row.compassWindows.day.rank, 7);
  assert.deepEqual(row.compassWindows.day.rankProduct, rankProduct);
  assert.deepEqual(row.compassWindows.day.rankProduct.topVideos, rankProduct.topVideos);
  assert.equal(row.price, null);
});

test('只有 products 时按服务同名列生成 CSV，超大字符串ID保精度', () => {
  const text = JSON.stringify(
    envelope({
      products: [
        {
          name: '超大ID商品',
          productId: '9007199254740993',
          categoryName: '家居收纳',
          shopName: 'B店',
          detailUrl: 'https://compass.example/p/2',
          imageUrl: 'https://cdn.example/b.png',
          windows: {
            day: {
              rank: 7,
              rankChange: -2,
              newOnRank: false,
              gmv: { lo: 100, hi: 200 },
              clicks: { lo: 5, hi: 5 },
              qty: { lo: 1, hi: 1 },
              videos: { lo: 2, hi: 2 },
              window: { label: '昨日', begin: '2026-12-03', end: '2026-12-03', timezone: 'Asia/Shanghai' },
              rankProduct,
            },
          },
          details: { basic: { data: { listingDate: '2026-11-01' } } },
          estimatedPrice: { value: 25, estimated: true },
        },
      ],
    }),
  );
  const imported = parseCollectorImport(text, '仅商品.json');
  assert.match(imported.csv, /"产品名称"/);
  assert.match(imported.csv, /"罗盘窗口数据"/);
  assert.match(imported.csv, /"商品ID"/);
  const data = Engine.parseCSV(imported.csv, imported.name);
  const row = data.rows[0];
  assert.equal(row.productId, '9007199254740993');
  assert.equal(row.category, '家居收纳');
  assert.equal(row.store, 'B店');
  assert.equal(row.date, '2026-11-01');
  assert.equal(row.image, 'https://cdn.example/b.png');
  assert.equal(row.price, null);
  assert.ok(row.priceBand === null, '价格带不能写入客单价');
  assert.equal(row.estimatedPrice, 25);
  assert.deepEqual(row.compassWindows.day.rankProduct, rankProduct);
  assert.equal(row.compassWindows.day.gmv.hi, 200);
});

test('CSV已有窗口字段不覆盖，空窗口按ID补充，不存在按标题合并', () => {
  const existingWindows = JSON.stringify({
    week: { qty: { lo: 1, hi: 2 }, rankProduct: { priceBand: '99-100' } },
    month: {},
  });
  const text = JSON.stringify(
    envelope({
      csv: csv(
        ['商品名称', '商品ID', '罗盘窗口数据'],
        ['同名商品', '101', existingWindows],
        ['同名商品', '102', ''],
      ),
      products: [
        {
          name: '同名商品',
          productId: '101',
          windows: {
            week: { qty: { lo: 500, hi: 600 }, rank: 9, rankProduct: { priceBand: '1-2', shopName: '填补店' } },
            month: { rank: 3 },
          },
        },
        {
          name: '同名商品',
          productId: '999',
          windows: { week: { rank: 1, rankProduct: { shopName: '其他店' } } },
        },
      ],
    }),
  );
  const imported = parseCollectorImport(text, '窗口补齐.json');
  const data = Engine.parseCSV(imported.csv, imported.name);
  const first = data.rows.find((row) => row.productId === '101');
  const second = data.rows.find((row) => row.productId === '102');
  assert.ok(first && second);
  assert.equal(first.compassWindows.week.qty.lo, 1);
  assert.equal(first.compassWindows.week.qty.hi, 2);
  assert.equal(first.compassWindows.week.rank, 9);
  assert.equal(first.compassWindows.week.rankProduct.priceBand, '99-100');
  assert.equal(first.compassWindows.week.rankProduct.shopName, '填补店');
  assert.equal(first.compassWindows.month.rank, 3);
  assert.equal(second.compassWindows, null);
});

test('坏JSON、未知版本、无名、空数据、非数组products都被拒绝', () => {
  assert.throws(() => parseCollectorImport('not json', '坏文件.json'), /不是有效 JSON/);
  assert.throws(() => parseCollectorImport(JSON.stringify([]), '数组.json'), /结构未知/);
  assert.throws(
    () => parseCollectorImport(JSON.stringify({ ...envelope(), version: 2 }), '旧版本.json'),
    /仅接受 version 1/,
  );
  assert.throws(
    () => parseCollectorImport(JSON.stringify({ version: 1, name: '  ', products: [] }), '无名.json'),
    /缺少结果名称/,
  );
  assert.throws(
    () => parseCollectorImport(JSON.stringify(envelope({ products: [] })), '空.json'),
    /既没有 CSV 也没有商品记录/,
  );
  assert.throws(
    () => parseCollectorImport(JSON.stringify(envelope({ products: { 0: {} } })), '错误结构.json'),
    /products 必须是数组/,
  );
});

test('超出安全整数范围的数字商品ID被拒绝，不静默四舍五入', () => {
  const text = JSON.stringify(
    envelope({ products: [{ name: '数字ID商品', productId: 9007199254740993 }] }),
  );
  assert.throws(() => parseCollectorImport(text, '危险ID.json'), /安全整数/);
});
