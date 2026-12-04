import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import { recommendationMarketCsv } from '../../client/src/pages/selection-workbench/recommendation-market-csv.ts';
import {
  defaultConditions,
  filterCandidates,
  metricValue,
  nextBatch,
  sortCandidates,
  type Candidate,
  type Conditions,
} from '../../client/src/pages/selection-workbench/recommendation-model.ts';

// 真机同型链路：真实 Engine.parseCSV → Candidate → filterCandidates →
// sortCandidates → recommendationMarketCsv → Engine.csvRows / Engine.parseCSV 回导。
// 大盘按钮把 run && sorted 传给同一个函数并复用 download，这里只覆盖纯数据函数。

const BAND_TEXT = '8.3–29.9';
const BAND_OBJECT = { lo: 8.3, hi: 29.9 };
const ESCAPE_NAME = '棘轮"螺丝刀",加长版\n第二行收纳盒';
const ESCAPE_SHOP = '罗盘旗舰店,一分店"官方"\nA座';
const FORMULA_NAME = '=SUM(A1:A2) 折叠工具箱';
const ESCAPE_VIDEOS: Record<string, unknown>[] = [
  {
    cover_url: 'https://img.example.com/cover-1.jpg',
    title: '封面标题,含"引号"',
    url: 'https://video.example.com/1',
  },
  {
    cover_url: 'https://img.example.com/cover-2.jpg',
    title: '第二段\n换行',
    url: 'https://video.example.com/2',
  },
];

interface Period {
  label: string;
  begin: string;
  end: string;
  timezone: string;
}

interface MetricBand {
  lo: number;
  hi: number;
}

interface WindowSeed {
  rank?: number;
  rankChange?: number;
  newOnRank?: boolean;
  gmv?: MetricBand;
  qty?: MetricBand;
  clicks?: MetricBand;
  videos?: MetricBand;
  rankProduct?: Record<string, unknown>;
}

interface SeedRow {
  id: string;
  name: string;
  price: string;
  estimated?: string;
  videoQty?: string;
  videoGmv?: string;
  windows: Record<string, unknown>;
}

interface CsvTable {
  header: string[];
  rows: string[][];
}

const REALTIME_PERIOD: Period = {
  label: '今日实时',
  begin: '2026-12-04',
  end: '2026-12-04',
  timezone: 'Asia/Shanghai',
};
const WEEK_PERIOD: Period = {
  label: '近7天',
  begin: '2026-11-28',
  end: '2026-12-04',
  timezone: 'Asia/Shanghai',
};

const realtime = (seed: WindowSeed): Record<string, unknown> => ({ ...seed, window: REALTIME_PERIOD });
const week = (seed: WindowSeed): Record<string, unknown> => ({ ...seed, window: WEEK_PERIOD });

// 19 位数字字符串 ID：不得被数值化，也不得被防公式单引号改写。
const longId = (n: number): string => `71234567890123456${String(n).padStart(2, '0')}`;

const quoteCell = (value: unknown): string => `"${String(value ?? '').replaceAll('"', '""')}"`;

// 8 款完整落入 0–1000（价格带 8.3–29.9，字符串与对象都有），2 款不匹配。
// 1/2/5 另有近7天窗口，指标刻意远大于实时，用来证明不串窗口。
const SEEDS: SeedRow[] = [
  {
    id: longId(1),
    name: ESCAPE_NAME,
    price: '¥39',
    videoQty: '1000~2500',
    videoGmv: '2.5w~5w',
    windows: {
      realtime: realtime({
        rank: 1,
        rankChange: -5,
        newOnRank: true,
        gmv: { lo: 1000, hi: 1500 },
        qty: { lo: 12, hi: 15 },
        clicks: { lo: 300, hi: 320 },
        videos: { lo: 2, hi: 3 },
        rankProduct: {
          priceBand: BAND_TEXT,
          shopName: ESCAPE_SHOP,
          detailUrl: `https://haohuo.jinritemai.com/views/product/detail?id=${longId(1)}`,
          imageUrl: 'https://img.example.com/1.jpg',
          topVideos: ESCAPE_VIDEOS,
          videoOverlayLabel: '本批第1页叠层',
          brand: '测试品牌甲',
        },
      }),
      week: week({
        rank: 99,
        rankChange: -3,
        gmv: { lo: 99999, hi: 100000 },
        qty: { lo: 9000, hi: 9100 },
        clicks: { lo: 55555, hi: 55555 },
        videos: { lo: 66, hi: 68 },
        rankProduct: {
          priceBand: '500–600',
          shopName: '周窗口店铺',
          imageUrl: 'https://img.example.com/week-1.jpg',
        },
      }),
    },
  },
  {
    id: longId(2),
    name: '磁吸批头收纳套装',
    price: '¥59',
    videoQty: '800~1600',
    videoGmv: '1.8w~3.2w',
    windows: {
      realtime: realtime({
        rank: 2,
        rankChange: 2,
        newOnRank: false,
        gmv: { lo: 2000, hi: 2500 },
        qty: { lo: 22, hi: 25 },
        clicks: { lo: 200, hi: 210 },
        videos: { lo: 3, hi: 4 },
        rankProduct: {
          priceBand: BAND_OBJECT,
          shopName: '磁吸官方旗舰店',
          detailUrl: `https://haohuo.jinritemai.com/views/product/detail?id=${longId(2)}`,
          imageUrl: 'https://img.example.com/2.jpg',
          topVideos: [{ cover_url: 'https://img.example.com/cover-3.jpg', url: 'https://video.example.com/3' }],
          videoOverlayLabel: '本批第2页叠层',
          brand: '测试品牌乙',
        },
      }),
      week: week({
        rank: 12,
        gmv: { lo: 77777, hi: 77778 },
        clicks: { lo: 66666, hi: 66666 },
        rankProduct: { shopName: '周窗口店铺' },
      }),
    },
  },
  {
    id: longId(3),
    name: FORMULA_NAME,
    price: '¥46',
    windows: {
      realtime: realtime({
        rank: 3,
        gmv: { lo: 3000, hi: 3500 },
        qty: { lo: 32, hi: 35 },
        clicks: { lo: 150, hi: 160 },
        videos: { lo: 4, hi: 5 },
        rankProduct: {
          priceBand: BAND_TEXT,
          shopName: '工具箱旗舰店',
          detailUrl: `https://haohuo.jinritemai.com/views/product/detail?id=${longId(3)}`,
        },
      }),
    },
  },
  {
    id: longId(4),
    name: '抽屉式零件整理盒',
    price: '',
    windows: {
      realtime: realtime({
        rank: 4,
        gmv: { lo: 4000, hi: 4500 },
        qty: { lo: 42, hi: 45 },
        clicks: { lo: 120, hi: 130 },
        videos: { lo: 5, hi: 6 },
        rankProduct: { priceBand: BAND_OBJECT, shopName: '整理盒专营店' },
      }),
    },
  },
  {
    id: longId(5),
    name: '可叠放衣物收纳袋',
    price: '',
    windows: {
      realtime: realtime({
        rank: 5,
        qty: { lo: 52, hi: 55 },
        videos: { lo: 1, hi: 1 },
        rankProduct: { priceBand: BAND_TEXT },
      }),
      week: week({
        rank: 3,
        gmv: { lo: 88888, hi: 88888 },
        clicks: { lo: 44444, hi: 44444 },
        rankProduct: { priceBand: '500–600', shopName: '周窗口店铺' },
      }),
    },
  },
  {
    id: longId(6),
    name: '不锈钢厨房夹三件套',
    price: '',
    windows: {
      realtime: realtime({
        rank: 6,
        gmv: { lo: 0, hi: 0 },
        qty: { lo: 0, hi: 0 },
        clicks: { lo: 0, hi: 0 },
        videos: { lo: 0, hi: 0 },
        rankProduct: { priceBand: BAND_OBJECT, shopName: '零成交五金店' },
      }),
    },
  },
  {
    id: longId(7),
    name: '桌面理线收纳套装',
    price: '¥27',
    windows: {
      realtime: realtime({
        rank: 7,
        gmv: { lo: 7000, hi: 7500 },
        qty: { lo: 72, hi: 75 },
        clicks: { lo: 90, hi: 95 },
        videos: { lo: 7, hi: 8 },
        rankProduct: { priceBand: BAND_TEXT, shopName: '理线收纳店' },
      }),
    },
  },
  {
    id: longId(8),
    name: '折叠露营灯挂扣',
    price: '¥31',
    windows: {
      realtime: realtime({
        rank: 8,
        gmv: { lo: 8000, hi: 8500 },
        qty: { lo: 82, hi: 85 },
        clicks: { lo: 80, hi: 85 },
        videos: { lo: 8, hi: 9 },
        rankProduct: { priceBand: BAND_OBJECT, shopName: '户外灯饰店' },
      }),
    },
  },
  {
    // 不匹配：整段价格带高于 1000
    id: longId(9),
    name: '精密镊子五件套',
    price: '¥22',
    windows: {
      realtime: realtime({
        rank: 9,
        gmv: { lo: 1200, hi: 1300 },
        qty: { lo: 11, hi: 12 },
        clicks: { lo: 60, hi: 70 },
        videos: { lo: 1, hi: 2 },
        rankProduct: { priceBand: '1280–1580', shopName: '超范围店铺' },
      }),
    },
  },
  {
    // 不匹配：无可比较价格带，估计成交均价不参与
    id: longId(10),
    name: '迷你卷尺双件组',
    price: '',
    estimated: '15',
    windows: {
      realtime: realtime({
        rank: 10,
        gmv: { lo: 900, hi: 950 },
        qty: { lo: 9, hi: 10 },
        clicks: { lo: 50, hi: 60 },
        videos: { lo: 1, hi: 1 },
        rankProduct: { shopName: '无价带店铺' },
      }),
    },
  },
];

const SOURCE_HEADERS: string[] = [
  '商品ID', '产品名称', '产品所属类目', '客单价', '上架日期', '选品日期',
  '选品来源', '来源说明', '来源页', '商品链接', '统计截止时间', '销量',
  '近7天视频销量（区间）', '近7天视频销售额（区间）', '估计成交均价',
  '罗盘窗口数据',
];

function sourceRow(seed: SeedRow): string[] {
  return [
    seed.id,
    seed.name,
    '家居收纳',
    seed.price,
    '2026-11-01',
    '2026-12-01',
    '抖音电商罗盘',
    '罗盘短视频榜导出（测试样例）',
    '第1页',
    `https://haohuo.example.com/i/${seed.id}`,
    '2026-12-04 23:59',
    '120',
    seed.videoQty ?? '',
    seed.videoGmv ?? '',
    seed.estimated ?? '',
    JSON.stringify(seed.windows),
  ];
}

const MARKET_CONDITIONS: Conditions = {
  ...defaultConditions(),
  category: '',
  min: '0',
  max: '1000',
  priceBasis: 'exact',
  includeBand: false,
  excludeFlagship: false,
  window: 'realtime',
};

function parseMarketItems(): Candidate[] {
  const csv = [SOURCE_HEADERS, ...SEEDS.map(sourceRow)]
    .map((row) => row.map(quoteCell).join(','))
    .join('\r\n');
  return Engine.parseCSV(csv, 'market-source.csv').rows.map((row) => ({ row }));
}

function tableOf(csv: string): CsvTable {
  const parsed: string[][] = Engine.csvRows(csv);
  const [header, ...rows] = parsed;
  return { header, rows };
}

function exportSorted(sorted: readonly Candidate[]): CsvTable & { csv: string } {
  const csv = recommendationMarketCsv(sorted, 'realtime');
  return { csv, ...tableOf(csv) };
}

function column(table: CsvTable, name: string): string[] {
  const index = table.header.indexOf(name);
  assert.notEqual(index, -1, `CSV 缺少列：${name}`);
  return table.rows.map((row) => row[index]);
}

function cellOf(table: CsvTable, name: string, id: string): string {
  const index = column(table, '商品ID').indexOf(id);
  assert.notEqual(index, -1, `CSV 中没有商品 ${id}`);
  return column(table, name)[index];
}

function idsOf(items: readonly Candidate[]): string[] {
  return items.map((item) => String(item.row.productId));
}

function itemOf(items: readonly Candidate[], id: string): Candidate {
  const found = items.find((item) => String(item.row.productId) === id);
  assert.ok(found, `商品 ${id} 不存在`);
  return found;
}

// 回导允许附加绑定元数据（rawColumns/source），但原JSON的每个键值都不能丢、不能被覆盖。
function assertPreserved(actual: unknown, expected: unknown, path: string): void {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${path} 回导后不是数组`);
    assert.deepEqual(actual, expected, `${path} 数组内容被改变`);
    return;
  }
  if (expected !== null && typeof expected === 'object') {
    assert.ok(actual !== null && typeof actual === 'object', `${path} 回导后不是对象`);
    const actualRecord = actual as Record<string, unknown>;
    const expectedRecord = expected as Record<string, unknown>;
    for (const key of Object.keys(expectedRecord)) {
      assert.ok(key in actualRecord, `${path}.${key} 回导后丢失`);
      assertPreserved(actualRecord[key], expectedRecord[key], `${path}.${key}`);
    }
    return;
  }
  assert.deepEqual(actual, expected, `${path} 回导后与原值不一致`);
}

test('大盘全量筛选排序：8款匹配、2款不匹配不出CSV、行序与sorted一致且含未翻批次', () => {
  const items = parseMarketItems();
  assert.equal(items.length, 10);
  const sourceBefore = structuredClone(SEEDS);
  const itemsBefore = structuredClone(items);
  const filtered = filterCandidates(items, MARKET_CONDITIONS);
  assert.equal(filtered.items.length, 8);
  assert.equal(filtered.diagnostics.missingPrice, 1, '无价带款不借用估计成交均价');
  assert.equal(filtered.diagnostics.priceOutOfRange, 1);
  assert.equal(filtered.diagnostics.uncertainPrice, 0);

  const descending = sortCandidates(filtered.items, 'gmv', 'desc', 'realtime');
  assert.deepEqual(idsOf(descending), [8, 7, 4, 3, 2, 1, 6, 5].map(longId));
  const exported = exportSorted(descending);
  assert.equal(exported.rows.length, 8);
  assert.deepEqual(column(exported, '商品ID'), idsOf(descending));

  const firstPage = nextBatch(descending, [], 6);
  assert.equal(firstPage.length, 6);
  const unseen = descending
    .filter((item) => !firstPage.includes(item))
    .map((item) => String(item.row.productId));
  assert.equal(unseen.length, 2, '大盘共有 2 款在第 6 卡之后');
  for (const id of unseen) {
    assert.ok(column(exported, '商品ID').includes(id), `${id} 未翻到也必须整行导出`);
  }
  for (const id of [longId(9), longId(10)]) {
    assert.equal(column(exported, '商品ID').includes(id), false, `${id} 不匹配不应出行`);
    assert.equal(exported.csv.includes(id), false, `${id} 不得出现在CSV任何位置`);
  }

  assert.deepEqual(SEEDS, sourceBefore, '导出不改写来源种子数据');
  assert.deepEqual(items, itemsBefore, '导出不改写推荐商品对象');
});

test('降序、升序与榜单排名排序各自逐行对应，缺数在两侧都排后', () => {
  const items = parseMarketItems();
  const matched = filterCandidates(items, MARKET_CONDITIONS).items;

  const ascending = sortCandidates(matched, 'gmv', 'asc', 'realtime');
  assert.deepEqual(idsOf(ascending), [6, 1, 2, 3, 4, 7, 8, 5].map(longId));
  assert.deepEqual(column(exportSorted(ascending), '商品ID'), idsOf(ascending));

  const byRank = sortCandidates(matched, 'rank', 'asc', 'realtime');
  assert.deepEqual(idsOf(byRank), [1, 2, 3, 4, 5, 6, 7, 8].map(longId));
  const rankCsv = exportSorted(byRank);
  assert.deepEqual(column(rankCsv, '商品ID'), idsOf(byRank));
  assert.ok(column(rankCsv, '商品ID').includes(longId(5)), '缺金额商品仍整行导出');
});

test('CSV格式：BOM三字节、CRLF结尾、引号逗号换行与19位ID原文导出', () => {
  const matched = filterCandidates(parseMarketItems(), MARKET_CONDITIONS).items;
  const exported = exportSorted(sortCandidates(matched, 'gmv', 'desc', 'realtime'));

  assert.equal(Buffer.from(exported.csv).subarray(0, 3).toString('hex'), 'efbbbf');
  assert.equal(exported.csv.charCodeAt(0), 0xfeff);
  assert.ok(exported.csv.endsWith('\r\n'));
  assert.equal(exported.csv.endsWith('\r\n\r\n'), false, '只保留一个结尾CRLF');
  assert.equal(exported.rows.length, 8, '商品名内换行不得多切一行');

  for (const id of column(exported, '商品ID')) {
    assert.match(id, /^\d{19}$/u);
    assert.equal(id.startsWith("'"), false, '数字ID不加防公式前缀');
    assert.equal(SEEDS.some((seed) => seed.id === id), true, `长ID ${id} 必须逐字保留`);
  }
  assert.equal(cellOf(exported, '产品名称', longId(1)), ESCAPE_NAME);
  assert.ok(
    exported.csv.includes('"棘轮""螺丝刀"",加长版\n第二行收纳盒"'),
    '商品名的引号按双写转义、换行留在同一个引号单元格内',
  );
  assert.equal(cellOf(exported, '店铺名称', longId(1)), ESCAPE_SHOP);
  assert.equal(cellOf(exported, '带货短视频', longId(1)), JSON.stringify(ESCAPE_VIDEOS));
});

test('缺值与真实0分列：空单元格留空、0保留、价格带不进客单价、旧客单价与近7天指标保留', () => {
  const matched = filterCandidates(parseMarketItems(), MARKET_CONDITIONS).items;
  const exported = exportSorted(sortCandidates(matched, 'gmv', 'desc', 'realtime'));
  const missing = longId(5);
  for (const name of [
    '短视频用户支付金额（元）', '短视频点击次数（次）', '店铺名称',
    '带货短视频', '视频叠层标记', '品牌', '客单价',
  ]) {
    assert.equal(cellOf(exported, name, missing), '', `${missing} 的「${name}」应留空而不是0`);
  }

  const zero = longId(6);
  assert.equal(cellOf(exported, '短视频用户支付金额（元）', zero), '0');
  assert.equal(cellOf(exported, '短视频点击次数（次）', zero), '0');
  assert.equal(cellOf(exported, '短视频成交件数', zero), '0');
  assert.equal(cellOf(exported, '客单价', zero), '', '价格带不写入客单价');
  assert.match(cellOf(exported, '商品价格带', zero), /^8\.3\D29\.9$/u, '对象价格带同样按区间展示');

  assert.equal(cellOf(exported, '客单价', longId(1)), '¥39');
  assert.equal(cellOf(exported, '商品价格带', longId(1)), BAND_TEXT);
  assert.match(cellOf(exported, '商品价格带', longId(2)), /^8\.3\D29\.9$/u, '对象价格带写法同样保留');
  assert.equal(cellOf(exported, '近7天视频销量（区间）', longId(1)), '1000~2500');
  assert.equal(cellOf(exported, '近7天视频销售额（区间）', longId(1)), '2.5w~5w');

  const bandOnly = itemOf(parseMarketItems(), longId(5));
  assert.equal(metricValue(bandOnly.row, 'price', 'realtime', 'exact', true), null);
});

test('多窗口隔离：week 指标不进显示列，完整窗口JSON原样导出且回导不丢原值', () => {
  const items = parseMarketItems();
  const matched = filterCandidates(items, MARKET_CONDITIONS).items;
  const descending = sortCandidates(matched, 'gmv', 'desc', 'realtime');
  assert.equal(String(descending[0].row.productId), longId(8), '排序只看实时窗口，week 的 99999 不参与');

  const exported = exportSorted(descending);
  assert.equal(cellOf(exported, '商品价格带', longId(1)), BAND_TEXT);
  assert.equal(cellOf(exported, '店铺名称', longId(1)), ESCAPE_SHOP);
  assert.equal(cellOf(exported, '排名', longId(1)), '1');
  assert.match(cellOf(exported, '短视频用户支付金额（元）', longId(1)), /^1000\D1500$/u);
  assert.equal(cellOf(exported, '统计窗口', longId(1)), '今日实时');
  assert.equal(cellOf(exported, '统计开始时间', longId(1)), '2026-12-04');
  assert.equal(cellOf(exported, '统计时区', longId(1)), 'Asia/Shanghai');
  assert.equal(cellOf(exported, '短视频用户支付金额（元）', longId(5)), '', 'week 的 88888 不得填进实时列');

  const sourceWindows = itemOf(items, longId(1)).row.compassWindows;
  assert.deepEqual(JSON.parse(cellOf(exported, '罗盘窗口数据', longId(1))), sourceWindows);
  assert.deepEqual(Object.keys(sourceWindows as object).sort(), ['realtime', 'week']);

  const round = Engine.parseCSV(exported.csv, 'market-round-trip.csv').rows;
  assert.equal(round.length, 8);
  const roundById = new Map<string, Record<string, unknown>>(
    round.map((row) => [String(row.productId), row as Record<string, unknown>]),
  );
  for (const id of [longId(1), longId(2), longId(5)]) {
    const actual = roundById.get(id)?.compassWindows;
    assertPreserved(actual, itemOf(items, id).row.compassWindows, `${id} 罗盘窗口数据`);
    assert.deepEqual(Object.keys(actual as object).sort(), ['realtime', 'week']);
  }
  const zeroWindows = roundById.get(longId(6))?.compassWindows as Record<string, unknown>;
  assert.deepEqual((zeroWindows.realtime as Record<string, unknown>).gmv, { lo: 0, hi: 0 });
  assert.equal(cellOf(exported, '产品名称', longId(1)), ESCAPE_NAME, '回导前原文不被改写');
});

test('回导保留全部来源窗口值，仅允许既有导入器附加绑定元数据', () => {
  const items = parseMarketItems();
  const matched = filterCandidates(items, MARKET_CONDITIONS).items;
  const exported = exportSorted(sortCandidates(matched, 'gmv', 'desc', 'realtime'));
  const round = Engine.parseCSV(exported.csv, 'market-round-trip.csv').rows;
  const roundById = new Map<string, Record<string, unknown>>(
    round.map((row) => [String(row.productId), row as Record<string, unknown>]),
  );
  for (const id of idsOf(matched)) {
    const reloaded = roundById.get(id)?.compassWindows;
    const original = itemOf(items, id).row.compassWindows;
    assertPreserved(reloaded, original, `${id}.compassWindows`);
    assert.deepEqual(
      JSON.parse(cellOf(exported, '罗盘窗口数据', id)),
      original,
      `${id} 下载文件内完整JSON应与原JSON深等`,
    );
  }
});

test('防公式：ASCII 公式名称加单引号前缀，金额与负排名变化保持原值', () => {
  const matched = filterCandidates(parseMarketItems(), MARKET_CONDITIONS).items;
  const exported = exportSorted(sortCandidates(matched, 'gmv', 'desc', 'realtime'));

  const name = cellOf(exported, '产品名称', longId(3));
  assert.equal(name, `'${FORMULA_NAME}`);
  assert.equal(name.startsWith("'="), true);
  assert.equal(cellOf(exported, '客单价', longId(3)), '¥46', '金额不加前缀也不抹掉符号');
  assert.equal(cellOf(exported, '排名变化', longId(1)), '-5', '负数排名变化保持原值');
  assert.equal(cellOf(exported, '排名变化', longId(2)), '2');

  const source = itemOf(parseMarketItems(), longId(3)).row;
  assert.equal(source.name, FORMULA_NAME, '来源名称未被防公式前缀改写');
});

test('空商品列表只输出表头（按钮禁用由父级 UI 负责）', () => {
  const csv = recommendationMarketCsv([], 'realtime');
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.ok(csv.endsWith('\r\n'));
  const rows: string[][] = Engine.csvRows(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0][0], '商品ID');
  assert.equal(rows[0].includes('产品名称'), true);
  assert.equal(csv, `\uFEFF${rows[0].map(quoteCell).join(',')}\r\n`);
});
