import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { windowRange, rankQuery, trendQuery, band, metricsOf, baseInfo, parseWeek, parseBasic,
  parseRealtime, compareFourHours, flattenCategories, productsToCsv, estimatedPrice } from '../protocol.mjs';
import { createSigner } from '../signer.mjs';
import { account, item, categories } from './helpers.mjs';
test('中国时区窗口在跨年时仍截止到完整昨日', () => {
  assert.deepEqual(['realtime', 'day', 'week', 'month'].map(key => {
    const w = windowRange(key, '2027-01-01'); return [w.dateType, w.begin, w.end];
  }), [[1, '2027-01-01', '2027-01-01'], [20, '2026-12-31', '2026-12-31'],
    [21, '2026-12-25', '2026-12-31'], [23, '2026-12-02', '2026-12-31']]);
  assert.throws(() => windowRange('week', '2026-02-30'));
});
test('榜单 query 保持原字段顺序和 Python quote_plus 编码', () => {
  const actual = rankQuery({ page: 2, categoryId: categories[0].categoryId, industryId: '7',
    window: windowRange('week', '2026-11-25'), keyword: 'a+b /~!*' }, account);
  assert.equal(actual, 'page_no=2&page_size=10&industry_id=7&category_id=1000005069%2C1000005074%2C0&brand_type=-1&price_bin=%E4%B8%8D%E9%99%90&search_info=a%2Bb+%2F~%21%2A&rank_data_type=1&begin_date=2026%2F11%2F18+00%3A00%3A00&end_date=2026%2F11%2F24+00%3A00%3A00&date_type=21&activity_id=&_lid=synthetic-lid&verifyFp=synthetic-fp&fp=synthetic-fp&msToken=synthetic-ms');
  const query = new URLSearchParams(trendQuery('100', 'pay_amt,pay_combo_cnt,video_cnt', windowRange('week', '2026-11-25'), account));
  assert.equal(query.get('date_type'), '21'); assert.equal(query.get('content_type'), '2');
  assert.equal(query.get('index_list'), 'pay_amt,pay_combo_cnt,video_cnt');
});
test('金额分转元保留小数、零和缺值，不以中值覆盖区间', () => {
  const metrics = metricsOf(item());
  assert.deepEqual(metrics.gmv, { lo: 1001.23, hi: 2004.56, mid: (1001.23 + 2004.56) / 2, estimated: true });
  assert.equal(metrics.clicks, null);
  assert.deepEqual(band([0]), { lo: 0, hi: 0, mid: 0, estimated: false });
  assert.equal(band([]), null); assert.equal(band(['', 100]), null);
  assert.equal(estimatedPrice({ qty: band([0]), gmv: band([100]) }), null);
  assert.equal(baseInfo(item()).productId, '1234567890123456789');
  assert.equal(baseInfo(item(1234567890123456789)), null);
});
test('实采返回 value/unit 对象区间，按 value 读取而不丢销量与金额', () => {
  const metrics = metricsOf({ pay_amt: { value_range: [
    { unit: 'price', value: 50000000 }, { unit: 'price', value: 75000000 },
  ] }, pay_combo_cnt: { value_range: [
    { unit: 'number', value: 10000 }, { unit: 'number', value: 25000 },
  ] }, video_cnt: { value_range: [{ unit: 'number', value: 250 }, { unit: 'number', value: 500 }] } });
  assert.deepEqual(metrics.gmv, { lo: 500000, hi: 750000, mid: 625000, estimated: true });
  assert.deepEqual(metrics.qty, { lo: 10000, hi: 25000, mid: 17500, estimated: true });
  assert.equal(metrics.videos.mid, 375);
  assert.equal(metrics.rawRanges.payFen[0].value, 50000000);
  assert.equal(band([{ unit: 'number' }, { value: 0 }]), null);
});
test('详情字段路径、日曲线与小时曲线金额单位各自正确', () => {
  assert.deepEqual(parseBasic({ first_on_shelf_time: '2026年11月1日', bad_comment_rate: { value: { value: 0.0014 } } }),
    { listingDate: '2026-11-01', badCommentRate: 0.0014 });
  const daily = parseWeek({ data: { trend: { value: [{ x: '11/24', y: {
    pay_amt: { value: 1250 }, pay_combo_cnt: { value: 0 }, video_cnt: { value: null } } }] } } });
  assert.deepEqual(daily.points, [{ date: '11/24', gmv: 1250, qty: 0, videos: null }]);
  const series = parseRealtime({ trend: { value: [
    { x: '04:00', y: { today: { value: 100, lower: 9000, upper: 11000 }, yesterday: { value: 50 } } },
    { x: '08:00', y: { today: { value: 250, lower: 20000, upper: 30000 }, yesterday: { value: 150 } } },
  ] } }, 'pay_amt');
  assert.equal(series.today[0].lower, 90); assert.equal(series.today[1].cumul, 250);
  assert.equal(series.today[0].incr, null);
  assert.equal(compareFourHours(series).incr4, 150); assert.equal(compareFourHours(series).vsYesterday4, 50);
  const qty = parseRealtime({ trend: { value: [{ x: '02:00', y: { today: { value: 5, lower: 2, upper: 7 }, yesterday: { value: 0 } } }] } }, 'pay_combo_cnt');
  assert.equal(qty.today[0].lower, 2); assert.equal(compareFourHours(qty).durationHours, 2);
  assert.equal(compareFourHours(qty).vsYesterday4Pct, null);
  const missing = compareFourHours({ today: [{ hour: '08:00', cumul: 20 }], yesterday: [], unit: '件' });
  assert.equal(missing.incr4, null);
});
test('类目节点按行业与叶子路径生成，不把全部0作为独立类目', () => {
  const list = flattenCategories([{ cate_id: '7', cate_name: '行业', children: [
    { cate_id: '0', cate_name: '全部' }, { cate_id: '100', cate_name: '一层', children: [{ cate_id: '101', cate_name: '二层' }] },
  ] }]);
  assert.equal(list.length, 3); assert.equal(list[2].categoryId, '100,101,0'); assert.equal(list[2].industryId, '7');
});
test('真实签名函数在 Mac Node 中生成签名，未运行尾部样例', () => {
  const sign = createSigner(account.ua);
  const value = sign('page_no=1&page_size=10');
  assert.equal(typeof value, 'string'); assert.equal(value.length, 176);
  assert.match(value, /^[A-Za-z0-9_+/=-]+$/);
});
test('采集 CSV 通过现有 Engine 解析，估价不进入精确客单价，四窗JSON完整保留', async () => {
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const code = html.match(/<script id="engine">([\s\S]*?)<\/script>/)[1];
  const context = vm.createContext(); vm.runInContext(code + '\nglobalThis.engine=Engine;', context);
  const metrics = { ...metricsOf(item()), window: windowRange('week', '2026-11-25') };
  const products = [{ ...baseInfo(item()), categoryName: '收纳', windows: { week: metrics },
    estimatedPrice: estimatedPrice(metrics), details: {} }];
  const result = context.engine.parseCSV(productsToCsv(products, '2026-11-25'), 'test.csv');
  assert.equal(result.rows[0].price, null); assert.ok(result.rows[0].estimatedPrice > 0);
  assert.equal(result.rows[0].gmvBand.lo, 1001.23); assert.equal(result.rows[0].compassWindows.week.window.end, '2026-11-24');
  assert.equal(result.rows[0].productId, '1234567890123456789');
  assert.equal(result.rows[0].recordDate, '');
  assert.equal(result.rows[0].date, '');
  const snapshot = JSON.parse(html.match(/<script type="application\/json" id="base-snapshot">([\s\S]*?)<\/script>/)[1]);
  assert.equal(context.engine.fromSnapshot(snapshot).rows.length, snapshot.tables.reduce((n, table) => n + table.rows.length, 0));
});
