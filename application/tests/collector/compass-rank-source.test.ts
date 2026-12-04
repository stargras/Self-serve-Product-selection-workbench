import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../../client/src/pages/selection-workbench/engine.ts';
import {
  bindCompassRankSource,
  parseCompassRankRange,
  parseCompassRankWindow,
} from '../../client/src/pages/selection-workbench/compass-rank-source.ts';
import {
  getRankProductDisplay,
  type RankProductRow,
  type RankVideoLink,
} from '../../client/src/pages/selection-workbench/rank-product.ts';
import {
  buildCompassRankRows,
  type CompassRankTableRow,
} from '../../client/src/pages/selection-workbench/compass-rank-model.ts';

function rankProductOf(
  metrics: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const value = metrics?.rankProduct;
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function rawColumnsOf(
  metrics: Record<string, unknown> | null | undefined,
): Record<string, string> {
  const value = metrics?.rawColumns;
  return value && typeof value === 'object' ? (value as Record<string, string>) : {};
}

const csv = (headers: string[], ...rows: unknown[][]) =>
  [headers, ...rows]
    .map((row) =>
      row
        .map((value) => '"' + String(value ?? '').replaceAll('"', '""') + '"')
        .join(','),
    )
    .join('\n');

test('窗口列只接受四个标准窗口及其同义写法', () => {
  assert.equal(parseCompassRankWindow('实时'), 'realtime');
  assert.equal(parseCompassRankWindow('今日实时'), 'realtime');
  assert.equal(parseCompassRankWindow('realtime'), 'realtime');
  assert.equal(parseCompassRankWindow('昨日'), 'day');
  assert.equal(parseCompassRankWindow('近1天'), 'day');
  assert.equal(parseCompassRankWindow('day'), 'day');
  assert.equal(parseCompassRankWindow('近7天'), 'week');
  assert.equal(parseCompassRankWindow('week'), 'week');
  assert.equal(parseCompassRankWindow('近30天'), 'month');
  assert.equal(parseCompassRankWindow('month'), 'month');
  assert.equal(parseCompassRankWindow('近14天'), null);
  assert.equal(parseCompassRankWindow(''), null);
});

test('排名、金额、点击区间各自解析，缺失不加 0', () => {
  assert.deepEqual(parseCompassRankRange('25,000–50,000元'), {
    lo: 25000,
    hi: 50000,
  });
  assert.deepEqual(parseCompassRankRange('7,500~10,000次'), {
    lo: 7500,
    hi: 10000,
  });
  assert.deepEqual(parseCompassRankRange('2.5w'), { lo: 25000, hi: 25000 });
  assert.equal(parseCompassRankRange('面议'), null);

  const binding = bindCompassRankSource({
    values: {
      rank: '2',
      gmv: '25,000-50,000',
      clicks: '7,500-10,000',
      videoCount: '5',
    },
    windowKeys: ['realtime'],
  });
  assert.equal(binding.window, 'realtime');
  assert.equal(binding.issue, '');
  assert.equal(binding.metrics?.rank, 2);
  assert.deepEqual(binding.metrics?.gmv, { lo: 25000, hi: 50000 });
  assert.deepEqual(binding.metrics?.clicks, { lo: 7500, hi: 10000 });
  assert.deepEqual(binding.metrics?.videos, { lo: 5, hi: 5 });
  assert.equal(binding.metrics?.qty, undefined, '缺失的件数不能变成 0');
  assert.equal(binding.values.gmv, '25,000-50,000');
});

test('窗口绑定：唯一键可绑定，多键/冲突/未知/无窗口都不绑定', () => {
  const values = { rank: '3' };
  assert.equal(
    bindCompassRankSource({ values, windowKeys: ['day'] }).window,
    'day',
  );

  const multi = bindCompassRankSource({ values, windowKeys: ['day', 'week'] });
  assert.equal(multi.window, null);
  assert.match(multi.issue, /多个窗口键/);
  assert.equal(multi.metrics?.rank, 3, '未绑定也保留原始指标');

  const conflict = bindCompassRankSource({
    values: { rank: '3', window: 'week' },
    windowKeys: ['day'],
  });
  assert.equal(conflict.window, null);
  assert.match(conflict.issue, /冲突/);

  const unknown = bindCompassRankSource({ values: { rank: '3', window: '近14天' } });
  assert.equal(unknown.window, null);
  assert.match(unknown.issue, /无法识别/);

  const bare = bindCompassRankSource({ values });
  assert.equal(bare.window, null);
  assert.match(bare.issue, /未提供统计窗口列/);

  const unknownKey = bindCompassRankSource({ values, windowKeys: ['quarter'] });
  assert.equal(unknownKey.window, null);
  assert.match(unknownKey.issue, /不是标准窗口/);

  const declared = bindCompassRankSource({
    values: { rank: '3', window: 'week' },
    windowKeys: ['week'],
  });
  assert.equal(declared.window, 'week');
});

test('叠层只在自身字段去一层防公式前缀，原值另存', () => {
  const single = bindCompassRankSource({
    values: { videoOverlay: "'+6" },
    windowKeys: ['week'],
  });
  assert.equal(single.metrics?.videos, undefined, '叠层不推算计数');
  const product = rankProductOf(single.metrics);
  assert.equal(product.videoOverlayLabel, '+6');
  assert.equal(product.videoOverlaySource, 'window');
  assert.equal(rawColumnsOf(single.metrics).videoOverlay, "'+6");
  assert.equal(single.values.videoOverlay, "'+6");

  const double = bindCompassRankSource({
    values: { videoOverlay: "''+6" },
    windowKeys: ['week'],
  });
  assert.equal(
    rankProductOf(double.metrics).videoOverlayLabel,
    "'+6",
    '只去一层，不全局解码',
  );
});

test('视频列表按 JSON 保留原始结构，计数不来自列表条数', () => {
  const topVideos = [
    { url: 'https://douyin.example/v/1', cover_url: 'https://cdn.example/c1.png' },
    { videoId: 'raw-1', cover: 'https://cdn.example/c2.png' },
  ];
  const binding = bindCompassRankSource({
    values: { videoList: JSON.stringify(topVideos) },
    windowKeys: ['week'],
  });
  const product = rankProductOf(binding.metrics);
  assert.deepEqual(product.topVideos, topVideos);
  assert.equal(binding.metrics?.videos, undefined, '不从视频条数推算计数');
});

test('CSV 同行中文列按真实窗口绑定，价格带不写入客单价', () => {
  const topVideos = [
    { url: 'https://douyin.example/v/1', cover_url: 'https://cdn.example/c1.png' },
    { videoId: 'raw-1', cover: 'https://cdn.example/c2.png' },
  ];
  const text = csv(
    [
      '商品名称',
      '商品ID',
      '排名',
      '排名变化',
      '商品价格带',
      '商品主图',
      '店铺名称',
      '带货短视频（已展示封面）',
      '短视频用户支付金额（元）',
      '短视频点击次数（次）',
      '带货视频数',
      '品牌',
      '原始详情入口',
      '统计窗口',
    ],
    [
      '商品A',
      '9007199254740993',
      '2',
      '4',
      '39.9-59.9',
      'https://cdn.example/a.png',
      'A店',
      JSON.stringify(topVideos),
      '25,000-50,000',
      '7,500-10,000',
      '5',
      '品牌A',
      'https://compass.example/p/2',
      '实时',
    ],
  );
  const data = Engine.parseCSV(text, '同行列.csv');
  const row = data.rows[0];
  assert.equal(row.price, null, '商品价格带不能写成客单价');
  assert.equal(row.productId, '9007199254740993');
  assert.equal(row.compassRankBindingIssue, '');
  assert.equal(row.compassWindows.realtime.rank, 2);
  assert.equal(row.compassWindows.realtime.rankChange, 4);
  assert.deepEqual(row.compassWindows.realtime.gmv, { lo: 25000, hi: 50000 });
  assert.deepEqual(row.compassWindows.realtime.clicks, { lo: 7500, hi: 10000 });
  assert.deepEqual(row.compassWindows.realtime.videos, { lo: 5, hi: 5 });
  assert.equal(row.compassWindows.realtime.rankProduct.priceBand, '39.9-59.9');
  assert.equal(row.compassWindows.realtime.rankProduct.brand, '品牌A');
  assert.equal(
    row.compassWindows.realtime.rankProduct.detailUrl,
    'https://compass.example/p/2',
  );
  assert.deepEqual(row.compassWindows.realtime.rankProduct.topVideos, topVideos);
  assert.equal(row.compassWindows.day, undefined, '不额外造窗口');

  const display = getRankProductDisplay(row, 'realtime');
  assert.equal(display.priceBandText, '¥39.9–¥59.9');
  assert.equal(display.gmvText, '25,000–50,000 元');
  assert.equal(display.clicksText, '7,500–10,000 次');
  assert.equal(display.videosText, '5 条');
  assert.equal(display.rankChange, 4);
  assert.equal(display.rankChangeText, '4（方向未提供）');
  assert.equal(display.brandText, '品牌A');
  assert.equal(display.videoOverlayLabel, '未提供');
  assert.equal(display.videoLinks.length, 2);
  assert.equal(display.videoLinks[0].url, 'https://douyin.example/v/1');
  assert.equal(display.videoLinks[0].coverUrl, 'https://cdn.example/c1.png');
  assert.equal(display.videoLinks[1].url, '', '只有封面时不可播放');
  assert.equal(display.videoLinks[1].coverUrl, 'https://cdn.example/c2.png');
});

test('上升/持平按原文，数字只标方向未提供，不推断符号', () => {
  const row = {
    compassWindows: {
      week: { rankChange: '上升4', window: { label: '近7天' } },
      day: { rankChange: '持平' },
      month: { rankChange: '+6' },
    },
  };
  const week = getRankProductDisplay(row, 'week');
  assert.equal(week.rankChange, null);
  assert.equal(week.rankChangeText, '上升4');
  assert.equal(getRankProductDisplay(row, 'day').rankChangeText, '持平');
  const month = getRankProductDisplay(row, 'month');
  assert.equal(month.rankChange, 6);
  assert.equal(month.rankChangeText, '+6（方向未提供）');
});

test('无法解析的非空指标保留原文待核，空值仍为未提供', () => {
  const display = getRankProductDisplay(
    {
      compassWindows: {
        week: { gmv: '面议', clicks: '  ', videos: { raw: '未知对象' } },
      },
    },
    'week',
  );
  assert.equal(display.gmvText, '原值「面议」（待核）');
  assert.equal(display.clicksText, '未提供');
  assert.match(display.videosText, /原值「/);
});

test('已有窗口值优先，只补同一窗口缺失字段，不跨窗口借值', () => {
  const existing = JSON.stringify({
    realtime: { rank: 9, rankProduct: { priceBand: '99-100' } },
  });
  const text = csv(
    [
      '商品名称',
      '商品ID',
      '排名',
      '商品价格带',
      '店铺名称',
      '统计窗口',
      '罗盘窗口数据',
    ],
    ['商品B', '102', '1', '30-50', '新店', '实时', existing],
  );
  const data = Engine.parseCSV(text, '补缺.csv');
  const row = data.rows[0];
  assert.equal(row.compassWindows.realtime.rank, 9);
  assert.equal(row.compassWindows.realtime.rankProduct.priceBand, '99-100');
  assert.equal(row.compassWindows.realtime.rankProduct.shopName, '新店');
  assert.equal(row.compassWindows.day, undefined);
  assert.equal(row.compassWindows.week, undefined);
});

test('多窗口无窗口列不绑定，原始指标留给未知窗口分组', () => {
  const windows = JSON.stringify({
    day: { rank: 8 },
    week: { rank: 12 },
  });
  const text = csv(
    ['商品名称', '商品ID', '排名', '短视频点击次数', '罗盘窗口数据'],
    ['商品C', '103', '3', '500', windows],
  );
  const data = Engine.parseCSV(text, '多窗口.csv');
  const row = data.rows[0];
  assert.match(row.compassRankBindingIssue, /多个窗口键/);
  assert.equal(row.compassRankRaw.rank, 3);
  assert.deepEqual(row.compassRankRaw.clicks, { lo: 500, hi: 500 });
  assert.equal(row.compassWindows.day.rank, 8);
  assert.equal(row.compassWindows.week.rank, 12);
  assert.equal(row.compassWindows.realtime, undefined);
});

test('未知窗口不猜，展示层不显示该窗口的指标', () => {
  const text = csv(
    ['商品名称', '排名', '短视频点击次数', '统计窗口'],
    ['商品D', '3', '500', '近14天'],
  );
  const data = Engine.parseCSV(text, '未知窗口.csv');
  const row = data.rows[0];
  assert.match(row.compassRankBindingIssue, /无法识别/);
  assert.equal(row.compassRankRaw.rank, 3);
  assert.equal(row.compassWindows, null);
  const display = getRankProductDisplay(row, 'week');
  assert.equal(display.rankText, '未提供');
  assert.equal(display.clicksText, '未提供');
});

interface RealtimeWindowInput {
  rank: number;
  rankChange: number;
  shopName: string;
  imageUrl: string;
  detailUrl: string;
  priceBand: string;
  prefix: string;
}

function realtimeWindowJson(input: RealtimeWindowInput): string {
  const topVideos: { url: string; cover_url: string }[] = [1, 2, 3, 4, 5].map(
    (index: number) => ({
      url: `https://douyin.example/${input.prefix}/v${index}`,
      cover_url: `https://cdn.example/${input.prefix}-${index}.png`,
    }),
  );
  return JSON.stringify({
    realtime: {
      rank: input.rank,
      rankChange: input.rankChange,
      window: {
        label: '今日实时',
        begin: '2026-12-04',
        end: '2026-12-04',
        timezone: 'Asia/Shanghai',
      },
      rankProduct: {
        priceBand: input.priceBand,
        imageUrl: input.imageUrl,
        shopName: input.shopName,
        detailUrl: input.detailUrl,
        topVideos,
      },
    },
  });
}

test('真实CSV同行：同名不同店不合并，数字排名变化保留、文字独立补入，榜单与详情共享展示', () => {
  const headers: string[] = [
    '商品名称',
    '商品ID',
    '店铺名称',
    '排名',
    '排名变化',
    '商品价格带',
    '商品主图',
    '原始详情入口',
    '短视频用户支付金额（元）',
    '短视频点击次数（次）',
    '统计窗口',
    '罗盘窗口数据',
    '视频叠层标记',
  ];
  const text = csv(
    headers,
    [
      '同名商品',
      '1001',
      'A店',
      '2',
      '持平',
      '39.9-59.9',
      'https://cdn.example/a.png',
      'https://compass.example/a',
      '25,000-50,000',
      '7,500-10,000',
      '实时',
      realtimeWindowJson({
        rank: 2,
        rankChange: 0,
        shopName: 'A店',
        imageUrl: 'https://cdn.example/a.png',
        detailUrl: 'https://compass.example/p/a',
        priceBand: '29.9-49.9',
        prefix: 'a',
      }),
      '',
    ],
    [
      '同名商品',
      '1002',
      'B店',
      '5',
      '上升4',
      '59.9-99.9',
      'https://cdn.example/b.png',
      'https://compass.example/b',
      '25,000-50,000',
      '7,500-10,000',
      '实时',
      realtimeWindowJson({
        rank: 5,
        rankChange: 4,
        shopName: 'B店',
        imageUrl: 'https://cdn.example/b.png',
        detailUrl: 'https://compass.example/p/b',
        priceBand: '59.9-99.9',
        prefix: 'b',
      }),
      "'+6",
    ],
  );
  const data = Engine.parseCSV(text, '同行对照.csv');
  assert.equal(data.rows.length, 2, '同名但店铺与商品ID不同不能合并');
  assert.deepEqual(
    data.rows.map((row: RankProductRow) => row.productId),
    ['1001', '1002'],
  );
  assert.deepEqual(
    data.rows.map((row: RankProductRow) => ({
      store: row.store,
      issue: row.compassRankBindingIssue,
      rankChange: row.compassWindows?.realtime?.rankChange,
      rankChangeText: row.compassWindows?.realtime?.rankChangeText,
    })),
    [
      { store: 'A店', issue: '', rankChange: 0, rankChangeText: '持平' },
      { store: 'B店', issue: '', rankChange: 4, rankChangeText: '上升4' },
    ],
  );

  const rows: CompassRankTableRow[] = buildCompassRankRows(
    data.rows,
    'realtime',
  );
  assert.deepEqual(
    rows.map((item: CompassRankTableRow) => item.display.rank),
    [2, 5],
    '榜单按原榜排名排序',
  );
  assert.deepEqual(
    rows.map((item: CompassRankTableRow) => item.display.shopName),
    ['A店', 'B店'],
  );
  assert.deepEqual(rows[0].display, getRankProductDisplay(data.rows[0], 'realtime'));
  assert.deepEqual(rows[1].display, getRankProductDisplay(data.rows[1], 'realtime'));

  const rowA: RankProductRow = data.rows[0];
  const displayA = rows[0].display;
  const metricsA = rowA.compassWindows?.realtime;
  assert.ok(metricsA, '实时窗口应存在');
  assert.equal(displayA.rankChange, 0);
  assert.equal(displayA.rankChangeText, '持平');
  assert.equal(displayA.gmvText, '25,000–50,000 元');
  assert.equal(displayA.clicksText, '7,500–10,000 次');
  assert.equal(displayA.shopName, 'A店');
  assert.equal(displayA.imageUrl, 'https://cdn.example/a.png');
  assert.equal(displayA.detailUrl, 'https://compass.example/p/a');
  assert.equal(displayA.priceBandText, '¥29.9–¥49.9', 'JSON 价格带优先于同行列');
  assert.equal(displayA.videoOverlayLabel, '未提供');
  assert.equal(displayA.videoLinks.length, 5);
  assert.deepEqual(
    displayA.videoLinks.map((link: RankVideoLink) => link.coverUrl),
    [1, 2, 3, 4, 5].map(
      (index: number) => `https://cdn.example/a-${index}.png`,
    ),
  );
  assert.deepEqual(
    displayA.videoLinks.map((link: RankVideoLink) => link.url),
    [1, 2, 3, 4, 5].map(
      (index: number) => `https://douyin.example/a/v${index}`,
    ),
  );

  const productA = metricsA.rankProduct;
  assert.ok(productA, '实时窗口应写入 rankProduct');
  assert.deepEqual(
    Object.keys(productA).sort(),
    ['detailUrl', 'imageUrl', 'priceBand', 'shopName', 'topVideos'],
  );

  const rowB: RankProductRow = data.rows[1];
  const displayB = rows[1].display;
  assert.equal(displayB.rankChange, 4, 'JSON 数字排名变化不被文字替换');
  assert.equal(displayB.rankChangeText, '上升4');
  assert.equal(displayB.shopName, 'B店');
  assert.equal(displayB.gmvText, '25,000–50,000 元');
  assert.equal(displayB.clicksText, '7,500–10,000 次');
  assert.equal(displayB.videoOverlayLabel, '+6');
  assert.equal(displayB.videoOverlaySource, 'window');
  const metricsB = rowB.compassWindows?.realtime;
  assert.ok(metricsB, '实时窗口应存在');
  assert.equal(rawColumnsOf(metricsB).videoOverlay, "'+6");

  const productB = metricsB.rankProduct;
  assert.ok(productB, '实时窗口应写入 rankProduct');
  assert.deepEqual(Object.keys(productB).sort(), [
    'detailUrl',
    'imageUrl',
    'priceBand',
    'shopName',
    'topVideos',
    'videoOverlayLabel',
    'videoOverlaySource',
  ]);
});

test('双窗口CSV：只补明确绑定的实时，昨日保留自己的文字与数字', () => {
  const windows = JSON.stringify({
    realtime: { rank: 1, rankChange: 0, window: { label: '今日实时' } },
    day: {
      rank: 8,
      rankChange: 3,
      rankChangeText: '持平',
      window: { label: '昨日' },
    },
  });
  const text = csv(
    ['商品名称', '商品ID', '排名', '排名变化', '统计窗口', '罗盘窗口数据'],
    ['双窗口商品', '2001', '1', '上升4', '实时', windows],
  );
  const data = Engine.parseCSV(text, '双窗口.csv');
  const row = data.rows[0];
  assert.equal(row.compassRankBindingIssue, '');
  assert.equal(row.compassWindows.realtime.rankChange, 0, '数字原值不被替换');
  assert.equal(row.compassWindows.realtime.rankChangeText, '上升4');
  assert.equal(row.compassWindows.day.rankChange, 3);
  assert.equal(row.compassWindows.day.rankChangeText, '持平', '昨日文字不跨窗口覆盖');

  const realtime = getRankProductDisplay(row, 'realtime');
  const day = getRankProductDisplay(row, 'day');
  assert.equal(realtime.rankChange, 0);
  assert.equal(realtime.rankChangeText, '上升4');
  assert.equal(day.rankChange, 3);
  assert.equal(day.rankChangeText, '持平');
});

test('JSON 非空 rankChangeText 优先，空白才补；唯一窗口无统计列也可补', () => {
  const preferred = JSON.stringify({
    realtime: { rank: 2, rankChange: 0, rankChangeText: '下降1' },
  });
  const preferredData = Engine.parseCSV(
    csv(
      ['商品名称', '商品ID', '排名变化', '罗盘窗口数据'],
      ['文字优先商品', '3001', '持平', preferred],
    ),
    '文字优先.csv',
  );
  const preferredRow = preferredData.rows[0];
  assert.equal(preferredRow.compassWindows.realtime.rankChange, 0);
  assert.equal(preferredRow.compassWindows.realtime.rankChangeText, '下降1');
  assert.equal(
    getRankProductDisplay(preferredRow, 'realtime').rankChangeText,
    '下降1',
  );

  const blank = JSON.stringify({
    realtime: { rank: 4, rankChange: 4, rankChangeText: '   ' },
  });
  const blankData = Engine.parseCSV(
    csv(
      ['商品名称', '商品ID', '排名', '排名变化', '罗盘窗口数据'],
      ['补白商品', '3002', '4', '上升4', blank],
    ),
    '补白.csv',
  );
  const blankRow = blankData.rows[0];
  assert.equal(blankRow.compassWindows.realtime.rankChange, 4);
  assert.equal(blankRow.compassWindows.realtime.rankChangeText, '上升4');

  const unique = JSON.stringify({ realtime: { rank: 6, rankChange: 0 } });
  const uniqueData = Engine.parseCSV(
    csv(
      ['商品名称', '商品ID', '排名变化', '罗盘窗口数据'],
      ['唯一窗口商品', '3003', '持平', unique],
    ),
    '唯一窗口.csv',
  );
  const uniqueRow = uniqueData.rows[0];
  assert.equal(uniqueRow.compassRankBindingIssue, '');
  assert.equal(uniqueRow.compassWindows.realtime.rankChange, 0);
  assert.equal(uniqueRow.compassWindows.realtime.rankChangeText, '持平');
});

test('多窗口无绑定或冲突时不向任何窗口补文字，原始指标保留待核', () => {
  const windows = JSON.stringify({ day: { rank: 8 }, week: { rank: 12 } });
  const multiData = Engine.parseCSV(
    csv(
      ['商品名称', '商品ID', '排名变化', '罗盘窗口数据'],
      ['多窗口文字商品', '4001', '上升4', windows],
    ),
    '多窗口文字.csv',
  );
  const multiRow = multiData.rows[0];
  assert.match(multiRow.compassRankBindingIssue, /多个窗口键/);
  assert.equal(multiRow.compassWindows.day.rankChangeText, undefined);
  assert.equal(multiRow.compassWindows.week.rankChangeText, undefined);
  assert.equal(multiRow.compassRankRaw.rankChangeText, '上升4', '未绑定保留原文');
  assert.equal(getRankProductDisplay(multiRow, 'day').rankChangeText, '未提供');

  const conflictData = Engine.parseCSV(
    csv(
      ['商品名称', '商品ID', '排名变化', '统计窗口', '罗盘窗口数据'],
      [
        '冲突文字商品',
        '4002',
        '上升4',
        '近7天',
        JSON.stringify({ day: { rank: 8, rankChange: 2 } }),
      ],
    ),
    '冲突文字.csv',
  );
  const conflictRow = conflictData.rows[0];
  assert.match(conflictRow.compassRankBindingIssue, /冲突/);
  assert.equal(conflictRow.compassWindows.day.rankChange, 2);
  assert.equal(conflictRow.compassWindows.day.rankChangeText, undefined);
  assert.equal(conflictRow.compassWindows.week, undefined, '冲突不新建窗口');
});

test('仅数字无方向文字标方向未提供，旧版 rankChange 字符串原样兼容', () => {
  const realtimeNumeric = getRankProductDisplay(
    { compassWindows: { realtime: { rankChange: 0 }, day: { rankChange: 4 } } },
    'realtime',
  );
  assert.equal(realtimeNumeric.rankChange, 0);
  assert.equal(realtimeNumeric.rankChangeText, '0（方向未提供）');
  const dayNumeric = getRankProductDisplay(
    { compassWindows: { realtime: { rankChange: 0 }, day: { rankChange: 4 } } },
    'day',
  );
  assert.equal(dayNumeric.rankChange, 4);
  assert.equal(dayNumeric.rankChangeText, '4（方向未提供）');

  const legacyRow: RankProductRow = {
    compassWindows: {
      realtime: { rankChange: '持平' },
      day: { rankChange: '上升4' },
    },
  };
  const legacyRealtime = getRankProductDisplay(legacyRow, 'realtime');
  assert.equal(legacyRealtime.rankChange, null, '旧版文字不转数值');
  assert.equal(legacyRealtime.rankChangeText, '持平');
  const legacyDay = getRankProductDisplay(legacyRow, 'day');
  assert.equal(legacyDay.rankChange, null);
  assert.equal(legacyDay.rankChangeText, '上升4');
});
