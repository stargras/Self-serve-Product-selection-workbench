import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatRankJson,
  getRankProductDisplay,
  parseRankPriceBand,
  rankPriceBandText,
  safeRankUrl,
  type RankProductRow,
} from '../../client/src/pages/selection-workbench/rank-product.ts';

const period = (label: string, begin: string, end: string) => ({
  label,
  begin,
  end,
  timezone: 'Asia/Shanghai',
});

function fourWindowRow(): RankProductRow {
  return {
    name: '四窗口商品',
    productId: '9007199254740993',
    store: '旧店铺',
    image: 'https://legacy.example/a.png',
    url: 'https://legacy.example/a',
    compassPriceBand: { lo: 1, hi: 2 },
    compassWindows: {
      realtime: {
        rank: 1,
        rankChange: -3,
        newOnRank: true,
        gmv: { lo: 1000, hi: 2000 },
        clicks: { lo: 10, hi: 20 },
        qty: { lo: 2, hi: 3 },
        videos: { lo: 4, hi: 5 },
        window: period('今日实时', '2026-12-04', '2026-12-04'),
        rankProduct: {
          priceBand: '19.9-39.9',
          imageUrl: 'https://cdn.example/rt.png',
          shopName: '实时店',
          detailUrl: 'https://compass.example/p/1',
          topVideos: [{ url: 'https://douyin.example/v/1' }],
        },
      },
      day: {
        rank: 8,
        rankChange: 0,
        newOnRank: false,
        clicks: { lo: 3, hi: 3 },
        window: period('昨日', '2026-12-03', '2026-12-03'),
        rankProduct: {
          priceBand: 29,
          imageUrl: 'https://cdn.example/day.png',
          shopName: '昨日店',
          detailUrl: 'https://compass.example/p/2',
          topVideos: [],
        },
      },
      week: {
        rank: 12,
        gmv: { lo: 300, hi: 400 },
        qty: { lo: 7, hi: 9 },
        window: period('近7天', '2026-11-28', '2026-12-04'),
        rankProduct: {
          priceBand: { min: 40, max: 60 },
          shopName: '近7天店',
          detailUrl: 'https://compass.example/p/3',
        },
      },
      month: {
        rank: 30,
        videos: { lo: 1, hi: 2 },
        window: period('近30天', '2026-11-05', '2026-12-04'),
        rankProduct: {
          priceBand: { lo: 70, hi: 90 },
          shopName: '近30天店',
        },
      },
    },
  };
}

test('四个窗口各取各的 rankProduct，不借其他窗口的店铺、价格带和指标', () => {
  const row = fourWindowRow();
  const realtime = getRankProductDisplay(row, 'realtime');
  const day = getRankProductDisplay(row, 'day');
  const week = getRankProductDisplay(row, 'week');
  const month = getRankProductDisplay(row, 'month');

  assert.equal(realtime.shopName, '实时店');
  assert.equal(day.shopName, '昨日店');
  assert.equal(week.shopName, '近7天店');
  assert.equal(month.shopName, '近30天店');
  assert.equal(realtime.priceBandText, '¥19.9–¥39.9');
  assert.equal(day.priceBandText, '¥29');
  assert.equal(week.priceBandText, '¥40–¥60');
  assert.equal(month.priceBandText, '¥70–¥90');
  assert.equal(realtime.period.begin, '2026-12-04');
  assert.equal(day.period.begin, '2026-12-03');
  assert.equal(day.period.label, '昨日');
  assert.equal(day.gmvText, '未提供');
  assert.ok(!week.gmvText.includes('1,000'), '昨日不能借实时窗口的 GMV');
  assert.equal(realtime.gmvText, '1,000–2,000 元');
  assert.equal(week.gmvText, '300–400 元');
  assert.equal(realtime.detailUrl, 'https://compass.example/p/1');
  assert.equal(week.detailUrl, 'https://compass.example/p/3');
  assert.equal(week.topVideosRaw, undefined);
});

test('旧数据没有 rankProduct 时回退 row.image/store/url/compassPriceBand 并标明来源', () => {
  const display = getRankProductDisplay(
    {
      name: '旧数据',
      productId: '101',
      store: '旧店铺',
      image: 'https://legacy.example/a.png',
      url: 'https://legacy.example/a',
      compassPriceBand: { lo: 1, hi: 2 },
      compassWindows: {
        week: {
          rank: 5,
          gmv: { lo: 30, hi: 40 },
          window: period('近7天', '2026-11-28', '2026-12-04'),
        },
      },
    },
    'week',
  );
  assert.equal(display.source, 'legacy');
  assert.equal(display.imageUrl, 'https://legacy.example/a.png');
  assert.equal(display.shopName, '旧店铺');
  assert.equal(display.detailUrl, 'https://legacy.example/a');
  assert.equal(display.priceBandText, '¥1–¥2');
  assert.equal(display.rankText, '5');
  assert.equal(display.periodLabel, '近7天 · 2026-11-28 至 2026-12-04');
});

test('价格带接受字符串、数字、lo/hi 与 min/max，无法解析保留原文待核', () => {
  assert.deepEqual(parseRankPriceBand('¥19.9-39.9').band, { lo: 19.9, hi: 39.9 });
  assert.deepEqual(parseRankPriceBand(25).band, { lo: 25, hi: 25 });
  assert.deepEqual(parseRankPriceBand({ lo: 10, hi: 20 }).band, { lo: 10, hi: 20 });
  assert.deepEqual(parseRankPriceBand({ min: 10, max: 20 }).band, { lo: 10, hi: 20 });
  assert.equal(rankPriceBandText('39.9~59.9'), '¥39.9–¥59.9');
  assert.match(rankPriceBandText('面议'), /原值「面议」（无法解析，待核）/);
  assert.equal(rankPriceBandText(undefined), '未提供');
});

test('null、undefined 与缺字段显示未提供，不写成 0', () => {
  const display = getRankProductDisplay(
    {
      name: '空商品',
      compassWindows: {
        week: {
          rank: null,
          rankChange: null,
          newOnRank: null,
          gmv: null,
          clicks: null,
          qty: null,
          videos: null,
          rankProduct: null,
          window: { label: '近7天' },
        },
      },
    },
    'week',
  );
  for (const value of [
    display.rankText,
    display.rankChangeText,
    display.gmvText,
    display.clicksText,
    display.qtyText,
    display.videosText,
    display.priceBandText,
  ]) {
    assert.equal(value, '未提供');
  }
  assert.equal(display.newOnRank, 'missing');
  assert.equal(display.priceBand, null);
  assert.equal(display.source, 'missing');
  assert.equal(display.period.begin, '');
  assert.match(display.periodLabel, /起止日期未提供/);
});

test('GMV 已是元，区间不二次换算', () => {
  const display = getRankProductDisplay(
    {
      compassWindows: {
        week: {
          gmv: { lo: 1000, hi: 2000 },
          qty: { lo: 3, hi: 3 },
          window: period('近7天', '2026-11-28', '2026-12-04'),
        },
      },
    },
    'week',
  );
  assert.equal(display.gmvText, '1,000–2,000 元');
  assert.equal(display.qtyText, '3 件');
});

test('排名变化保留负值原值，新上榜保持三态', () => {
  const row: RankProductRow = {
    compassWindows: {
      week: { rankChange: -3, newOnRank: false, window: period('近7天', '2026-11-28', '2026-12-04') },
      day: { rankChange: 2, newOnRank: true },
      month: { newOnRank: 0 },
    },
  };
  const week = getRankProductDisplay(row, 'week');
  assert.equal(week.rankChange, -3);
  assert.equal(week.rankChangeText, '-3（方向未提供）');
  assert.equal(getRankProductDisplay(row, 'day').rankChange, 2);
  assert.equal(getRankProductDisplay(row, 'day').rankChangeText, '2（方向未提供）');
  assert.equal(week.newOnRank, 'no');
  assert.equal(week.newOnRankText, '否（当前未标记）');
  assert.equal(getRankProductDisplay(row, 'day').newOnRankText, '是（平台标记，不是首次上榜日期）');
  assert.equal(getRankProductDisplay(row, 'month').newOnRank, 'no');
  assert.equal(getRankProductDisplay({}, 'week').newOnRank, 'missing');
});

test('未知视频结构原样保留，仅显式安全链接成为可点击来源', () => {
  const rawTopVideos = {
    list: [{ url: 'https://douyin.example/v/1' }, { videoId: 'raw-1' }],
    note: '未知结构',
  };
  const unknown = getRankProductDisplay(
    { compassWindows: { week: { rankProduct: { topVideos: rawTopVideos } } } },
    'week',
  );
  assert.deepEqual(unknown.topVideosRaw, rawTopVideos);
  assert.equal(unknown.topVideos.length, 0);
  assert.equal(unknown.videoLinks.length, 1);
  assert.equal(unknown.videoLinks[0].url, '');

  const known = getRankProductDisplay(
    {
      compassWindows: {
        week: {
          rankProduct: {
            topVideos: [
              { url: 'https://douyin.example/v/1' },
              { detailUrl: 'javascript:alert(1)', videoId: 'raw-2' },
            ],
          },
        },
      },
    },
    'week',
  );
  assert.equal(known.videoLinks.length, 2);
  assert.equal(known.videoLinks[0].url, 'https://douyin.example/v/1');
  assert.equal(known.videoLinks[1].url, '');
  assert.deepEqual(known.topVideos[1], { detailUrl: 'javascript:alert(1)', videoId: 'raw-2' });

  const previewText = formatRankJson(rawTopVideos, 40);
  assert.match(previewText, /已截断/);
  assert.ok(previewText.length < 200);
});

test('视频封面与标题只取显式字段，有封面无链接不可播放', () => {
  const display = getRankProductDisplay(
    {
      compassWindows: {
        realtime: {
          rankProduct: {
            videoOverlayLabel: '+6',
            videoOverlaySource: 'window',
            brand: '品牌X',
            topVideos: [
              { cover_url: 'https://cdn.example/c1.png', title: '短视频A' },
              { coverUrl: 'https://cdn.example/c2.png' },
              { url: 'https://douyin.example/v/3', cover: 'javascript:alert(1)' },
            ],
          },
        },
      },
    },
    'realtime',
  );
  assert.equal(display.videoOverlayLabel, '+6');
  assert.equal(display.videoOverlaySource, 'window');
  assert.equal(display.brandText, '品牌X');
  assert.equal(display.videoLinks.length, 3);
  assert.equal(display.videoLinks[0].url, '');
  assert.equal(display.videoLinks[0].coverUrl, 'https://cdn.example/c1.png');
  assert.equal(display.videoLinks[0].title, '短视频A');
  assert.equal(display.videoLinks[1].coverUrl, 'https://cdn.example/c2.png');
  assert.equal(display.videoLinks[2].url, 'https://douyin.example/v/3');
  assert.equal(display.videoLinks[2].coverUrl, '');

  const plain = getRankProductDisplay({}, 'week');
  assert.equal(plain.videoOverlayLabel, '未提供');
  assert.equal(plain.videoOverlaySource, 'missing');
  assert.equal(plain.brandText, '未提供');
  assert.equal(plain.compassRankBindingIssue, '');
});

test('字符串区间指标保留单位不重复，非空未知文本标明待核', () => {
  const ranged = getRankProductDisplay(
    {
      compassWindows: {
        week: {
          gmv: '25000-50000元',
          clicks: '7,500~10,000次',
          videos: '面议',
        },
      },
    },
    'week',
  );
  assert.equal(ranged.gmvText, '25,000–50,000 元');
  assert.equal(ranged.clicksText, '7,500–10,000 次');
  assert.equal(ranged.videosText, '原值「面议」（待核）');
  assert.equal(
    getRankProductDisplay({ compassWindows: { week: { gmv: '' } } }, 'week')
      .gmvText,
    '未提供',
  );
});

test('危险或带凭据的链接被过滤，只留 http/https', () => {
  const credentialUrl = new URL('https://example.com/a');
  credentialUrl.username = 'fixture';
  credentialUrl.password = credentialUrl.username;
  assert.equal(safeRankUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(safeRankUrl('http://example.com/b'), 'http://example.com/b');
  assert.equal(safeRankUrl('javascript:alert(1)'), '');
  assert.equal(safeRankUrl('data:text/html,<b>x</b>'), '');
  assert.equal(safeRankUrl('ftp://example.com/a'), '');
  assert.equal(safeRankUrl(credentialUrl.href), '');
  assert.equal(safeRankUrl('  '), '');
  assert.equal(safeRankUrl(123), '');
});

test('当前窗口文字与数字独立：文字优先，空白或无文字回退未提供', () => {
  const row: RankProductRow = {
    compassWindows: {
      realtime: { rankChange: 0, rankChangeText: '持平' },
      day: { rankChange: 4, rankChangeText: '上升4' },
      week: { rankChange: 4, rankChangeText: '   ' },
      month: { rankChange: 0 },
    },
  };

  const realtime = getRankProductDisplay(row, 'realtime');
  assert.equal(realtime.rankChange, 0, '数字原值不被文字替换');
  assert.equal(realtime.rankChangeText, '持平');

  const day = getRankProductDisplay(row, 'day');
  assert.equal(day.rankChange, 4);
  assert.equal(day.rankChangeText, '上升4');

  const week = getRankProductDisplay(row, 'week');
  assert.equal(week.rankChange, 4);
  assert.equal(week.rankChangeText, '4（方向未提供）', '空白文字回退方向未提供');

  const month = getRankProductDisplay(row, 'month');
  assert.equal(month.rankChange, 0);
  assert.equal(month.rankChangeText, '0（方向未提供）');
});

test('旧版 rankChange 方向字符串原样展示，不生成数值', () => {
  const row: RankProductRow = {
    compassWindows: {
      realtime: { rankChange: '持平' },
      day: { rankChange: '上升4' },
    },
  };

  const realtime = getRankProductDisplay(row, 'realtime');
  assert.equal(realtime.rankChange, null);
  assert.equal(realtime.rankChangeText, '持平');

  const day = getRankProductDisplay(row, 'day');
  assert.equal(day.rankChange, null);
  assert.equal(day.rankChangeText, '上升4');
});

test('同名不同店两行各取自身窗口商品信息，文字与数字不串行', () => {
  const rowA: RankProductRow = {
    name: '同名商品',
    productId: '1001',
    compassWindows: {
      realtime: {
        rank: 2,
        rankChange: 0,
        rankChangeText: '持平',
        rankProduct: { shopName: 'A店', priceBand: '29.9-49.9' },
      },
    },
  };
  const rowB: RankProductRow = {
    name: '同名商品',
    productId: '1002',
    compassWindows: {
      realtime: {
        rank: 5,
        rankChange: 4,
        rankChangeText: '上升4',
        rankProduct: { shopName: 'B店', priceBand: '59.9-99.9' },
      },
    },
  };

  const displayA = getRankProductDisplay(rowA, 'realtime');
  const displayB = getRankProductDisplay(rowB, 'realtime');

  assert.equal(displayA.shopName, 'A店');
  assert.equal(displayB.shopName, 'B店');
  assert.equal(displayA.productId, '1001');
  assert.equal(displayB.productId, '1002');
  assert.equal(displayA.priceBandText, '¥29.9–¥49.9');
  assert.equal(displayB.priceBandText, '¥59.9–¥99.9');
  assert.equal(displayA.rankChange, 0);
  assert.equal(displayA.rankChangeText, '持平');
  assert.equal(displayB.rankChange, 4);
  assert.equal(displayB.rankChangeText, '上升4');
  assert.notDeepEqual(displayA, displayB, '两行共享展示结构但不串数据');
});
