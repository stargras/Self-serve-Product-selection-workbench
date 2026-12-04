import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, CompassClient, DetailCache, CollectionError } from '../collector.mjs';
import { account, categories, item, options, fixedNow, reply, rank } from './helpers.mjs';
function client(fetchImpl) { return new CompassClient(account, { fetchImpl, sign: () => 'test-signature', minGapMs: 0 }); }
test('跨页去重、四窗合并同商品，页数上限显式标记', async () => {
  let requests = 0;
  const c = client(async url => {
    requests++;
    const query = new URL(url).searchParams, page = Number(query.get('page_no'));
    return reply({ st: 0, data: { page_result: { total: 15 }, data_result:
      page === 1 ? [item(), item('200')] : [item(), item('300')] } });
  });
  const result = await collect({ account, options, categories, client: c, now: fixedNow });
  assert.equal(requests, 8); assert.equal(result.products.length, 3);
  assert.equal(Object.keys(result.products[0].windows).length, 4); assert.equal(result.metadata.bounded, false);
  const limited = await collect({ account, options: { ...options, maxPages: 1, windows: ['week'] }, categories, client: c, now: fixedNow });
  assert.equal(limited.metadata.bounded, true); assert.equal(limited.metadata.reports[0].total, 15);
});
test('分页重复终止，不在不完整数据上冒充完整成功', async () => {
  const result = await collect({ account, options: { ...options, windows: ['week'] }, categories,
    client: client(async () => reply({ st: 0, data: { data_result: [item()], page_result: { total: 100 } } })), now: fixedNow });
  assert.equal(result.metadata.requests, 2); assert.equal(result.metadata.bounded, true); assert.equal(result.products.length, 1);
});
test('主榜缺权限与协议变化均失败；风控立即停止，不重试', async () => {
  for (const [json, expected] of [[{ st: 600002 }, 'PERMISSION_DENIED'], [{ st: 0, data: {} }, 'PROTOCOL_CHANGED']]) {
    let calls = 0;
    await assert.rejects(collect({ account, options, categories, now: fixedNow, client: client(async () => {
      calls++; return reply(json);
    }) }), error => error.code === expected && error.partialResult.metadata.complete === false);
    assert.equal(calls, 1);
  }
  let calls = 0;
  await assert.rejects(collect({ account, options, categories, now: fixedNow, client: client(async () => {
    calls++; return new Response('challenge', { status: 429 });
  }) }), { code: 'RISK_CONTROL' });
  assert.equal(calls, 1);
});
test('详情无权限独立冷却，basic无权限仍拉7天曲线；缓存按账号隔离', async () => {
  const cache = new DetailCache(); let basicCalls = 0, weekCalls = 0;
  const c = client(async url => {
    const path = new URL(url).pathname;
    if (path.endsWith('basic_info')) { basicCalls++; return reply({ st: 600002 }); }
    if (path.endsWith('index_trend')) { weekCalls++; return reply({ st: 0, trend: { value: [
      { x: '11/24', y: { pay_amt: { value: 100 }, pay_combo_cnt: { value: 4 } } },
    ] } }); }
    return reply(rank([item()]));
  });
  const input = { account, options: { ...options, windows: ['week'], enrich: true }, categories, cache, client: c, now: fixedNow };
  const first = await collect(input);
  assert.equal(first.products[0].details.basic.status, 'permission_denied');
  assert.equal(first.products[0].details.weekTrend.status, 'ready');
  await collect(input); assert.equal(basicCalls, 1); assert.equal(weekCalls, 1);
  await collect({ ...input, account: { ...account, id: 'another-shop' } });
  assert.equal(basicCalls, 2); assert.equal(weekCalls, 2);
});
test('取消中断进行中的请求，保留partialResult但不标成功', async () => {
  const controller = new AbortController(); let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const running = collect({ account, options, categories, now: fixedNow, signal: controller.signal,
    client: client(async (url, { signal }) => {
      entered();
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }) });
  await started; controller.abort();
  await assert.rejects(running, error => error.name === 'AbortError' && error.partialResult.metadata.complete === false);
});
test('未配置凭据时不向罗盘请求，网络超时与非JSON明确区分', async () => {
  let calls = 0;
  await assert.rejects(collect({ account: { ...account, cookie: '' }, options, categories, client: client(async () => { calls++; }) }),
    { code: 'CREDENTIALS_MISSING' });
  assert.equal(calls, 0);
  const c = new CompassClient(account, { sign: () => 'test', minGapMs: 0, timeoutMs: 20,
    fetchImpl: async (url, { signal }) => new Promise((resolve, reject) => {
      const keepAlive = setTimeout(() => reject(new Error('unexpected timeout')), 100);
      signal.addEventListener('abort', () => { clearTimeout(keepAlive); reject(signal.reason); }, { once: true });
    }) });
  await assert.rejects(c.get('rank', 'test'), { code: 'UPSTREAM_TIMEOUT' });
  await assert.rejects(client(async () => new Response('<html>login</html>')).get('rank', 'test'), { code: 'UPSTREAM_NOT_JSON' });
});

test('不同窗口独立保留价格带、视频和指标，并通过 CSV 交给工作台', async () => {
  const c = client(async url => {
    const realtime = new URL(url).searchParams.get('date_type') === '1';
    const row = item();
    row.product_info.price_bin = realtime ? '4.92-43.92' : '5-45';
    row.product_info.image_url = 'https://example.com/product.png';
    row.product_info.rank_change = 0;
    row.video_list = [{ title: realtime ? '实时视频' : '周榜视频' }];
    row.pay_amt = { value_range: [7500000, 10000000] };
    row.product_click_cnt = { value_range: [1000, 2500] };
    return reply(rank([row]));
  });
  const result = await collect({ account, categories, client: c, now: fixedNow,
    options: { ...options, windows: ['realtime','week'] } });
  const { realtime, week } = result.products[0].windows;
  assert.equal(realtime.rankChange, 0);
  assert.equal(realtime.gmv.lo, 75000);
  assert.equal(realtime.gmv.hi, 100000);
  assert.equal(realtime.clicks.lo, 1000);
  assert.equal(realtime.clicks.hi, 2500);
  assert.equal(realtime.rankProduct.priceBand, '4.92-43.92');
  assert.equal(week.rankProduct.priceBand, '5-45');
  assert.equal(week.rankProduct.imageUrl, 'https://example.com/product.png');
  assert.equal(realtime.rankProduct.topVideos[0].title, '实时视频');
  assert.equal(week.rankProduct.topVideos[0].title, '周榜视频');
  assert.match(result.csv, /实时视频/);
  assert.match(result.csv, /周榜视频/);
});
