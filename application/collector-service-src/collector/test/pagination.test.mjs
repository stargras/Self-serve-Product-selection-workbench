import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  collect,
  CompassClient,
  validateOptions,
  resolvePageRange,
  CollectionError,
  MIN_PAGE,
  MAX_PAGE,
} from '../collector.mjs';
import { createCollectorServer } from '../server.mjs';
import { account, categories, item, fixedNow, reply } from './helpers.mjs';

function rankClient({ sameId = false, total = 9999, emptyOn = null } = {}) {
  const seenPages = [];
  const client = new CompassClient(account, {
    fetchImpl: async (url) => {
      const page = Number(new URL(url).searchParams.get('page_no'));
      seenPages.push(page);
      if (emptyOn !== null && page === emptyOn) {
        return reply({ st: 0, data: { page_result: { total }, data_result: [] } });
      }
      const firstId = sameId ? '1234567890123456789' : String(1000 + page);
      const secondId = sameId ? '1234567890123456780' : String(2000 + page);
      return reply({
        st: 0,
        data: { page_result: { total }, data_result: [item(firstId), item(secondId)] },
      });
    },
    sign: () => 'test-signature',
    minGapMs: 0,
  });
  return { client, seenPages };
}

const baseOptions = { categoryKeys: [categories[0].key], windows: ['week'] };

test('页码常量锁定罗盘短视频榜单 1–20 范围', () => {
  assert.equal(MIN_PAGE, 1);
  assert.equal(MAX_PAGE, 20);
});

test('旧合同仅传 maxPages 时仍从第 1 页开始，保持向后兼容', async () => {
  const { client, seenPages } = rankClient();
  const result = await collect({
    account,
    options: { ...baseOptions, maxPages: 3 },
    categories,
    client,
    now: fixedNow,
  });
  assert.deepEqual(seenPages, [1, 2, 3]);
  assert.equal(result.metadata.reports[0].startPage, 1);
  assert.equal(result.metadata.reports[0].endPage, 3);
});

test('新合同 startPage=3 endPage=20 只请求第 3–20 页，绝不请求第 1、2 页', async () => {
  const { client, seenPages } = rankClient();
  const result = await collect({
    account,
    options: { ...baseOptions, startPage: 3, endPage: 20 },
    categories,
    client,
    now: fixedNow,
  });
  assert.equal(seenPages.length, 18);
  assert.deepEqual(seenPages[0], 3);
  assert.deepEqual(seenPages.at(-1), 20);
  assert.ok(!seenPages.includes(1) && !seenPages.includes(2));
  assert.deepEqual(result.metadata.reports[0].pageSequence, Array.from({ length: 18 }, (_, i) => i + 3));
  // 实际请求到 endPage：指定范围已走完（rangeComplete=true），但未覆盖全榜（fullRankCovered=false）。
  assert.equal(result.metadata.reports[0].truncated, true);
  assert.equal(result.metadata.reports[0].stopReason, 'range_end');
  assert.equal(result.metadata.reports[0].rangeComplete, true);
  assert.equal(result.metadata.reports[0].fullRankCovered, false);
  assert.deepEqual(result.metadata.pageRange.omittedPages, { from: 1, to: 2 });
  assert.equal(result.metadata.pageRange.rangeComplete, true);
  assert.equal(result.metadata.pageRange.fullRankCovered, false);
  assert.equal(result.metadata.bounded, true);
});

test('每件商品记录首次出现的来源页，来源页可追溯', async () => {
  const { client } = rankClient();
  const result = await collect({
    account,
    options: { ...baseOptions, startPage: 3, endPage: 5 },
    categories,
    client,
    now: fixedNow,
  });
  const product = result.products.find((p) => p.productId === String(1003));
  assert.ok(product);
  assert.deepEqual(product.sourcePages, [{ window: 'week', page: 3, categoryKey: categories[0].key }]);
  assert.equal(product.windows.week.sourcePage, 3);
});

test('非法页码范围被拒绝：起始大于结束、越界、非整数', () => {
  assert.throws(() => validateOptions({ ...baseOptions, startPage: 5, endPage: 3 }, categories), CollectionError);
  assert.throws(() => validateOptions({ ...baseOptions, startPage: 0, endPage: 5 }, categories), CollectionError);
  assert.throws(() => validateOptions({ ...baseOptions, startPage: 1, endPage: 21 }, categories), CollectionError);
  assert.throws(() => validateOptions({ ...baseOptions, startPage: 1.5, endPage: 3 }, categories), CollectionError);
  assert.equal(resolvePageRange({ startPage: 1, endPage: 20 }).legacy, false);
  assert.equal(resolvePageRange({ maxPages: 3 }).legacy, true);
});

test('分页重复（无新增商品）提前停止并标记 duplicate_or_empty，不冒充完整成功', async () => {
  const { client, seenPages } = rankClient({ sameId: true });
  const result = await collect({
    account,
    options: { ...baseOptions, startPage: 1, endPage: 20 },
    categories,
    client,
    now: fixedNow,
  });
  assert.deepEqual(seenPages, [1, 2]);
  const report = result.metadata.reports[0];
  assert.equal(report.stopReason, 'duplicate_or_empty');
  assert.equal(report.truncated, true);
  // 提前中止，指定范围未走完。
  assert.equal(report.rangeComplete, false);
  assert.equal(report.fullRankCovered, false);
  assert.equal(result.metadata.pageRange.rangeComplete, false);
  assert.equal(result.metadata.pageRange.fullRankCovered, false);
  assert.equal(result.metadata.complete, true);
});

test('空页提前停止并标记 empty_page', async () => {
  const { client, seenPages } = rankClient({ emptyOn: 2 });
  const result = await collect({
    account,
    options: { ...baseOptions, startPage: 1, endPage: 20 },
    categories,
    client,
    now: fixedNow,
  });
  assert.deepEqual(seenPages, [1, 2]);
  assert.equal(result.metadata.reports[0].stopReason, 'empty_page');
  // 异常空页提前中止，指定范围未走完。
  assert.equal(result.metadata.reports[0].rangeComplete, false);
  assert.equal(result.metadata.pageRange.rangeComplete, false);
});

test('总榜在范围内自然穷尽时按 rank_exhausted 停止，第 1 页起才算全榜覆盖', async () => {
  const { client, seenPages } = rankClient({ total: 15 });
  const result = await collect({
    account,
    options: { ...baseOptions, startPage: 1, endPage: 20 },
    categories,
    client,
    now: fixedNow,
  });
  assert.deepEqual(seenPages, [1, 2]);
  const report = result.metadata.reports[0];
  assert.equal(report.stopReason, 'rank_exhausted');
  assert.equal(report.truncated, false);
  assert.equal(report.rangeComplete, true);
  assert.equal(report.fullRankCovered, true);
  assert.equal(result.metadata.pageRange.fullRankCovered, true);
  assert.equal(result.metadata.pageRange.omittedPages, null);
  assert.equal(result.metadata.bounded, false);
});

test('startPage>1 即使走到榜尾也不算全榜覆盖，明确省略前几页', async () => {
  const { client, seenPages } = rankClient({ total: 35 });
  const result = await collect({
    account,
    options: { ...baseOptions, startPage: 3, endPage: 20 },
    categories,
    client,
    now: fixedNow,
  });
  assert.deepEqual(seenPages, [3, 4]);
  const report = result.metadata.reports[0];
  assert.equal(report.stopReason, 'rank_exhausted');
  assert.equal(report.rangeComplete, true);
  assert.equal(report.fullRankCovered, false);
  assert.equal(result.metadata.pageRange.fullRankCovered, false);
  assert.deepEqual(result.metadata.pageRange.omittedPages, { from: 1, to: 2 });
  // bounded 语义保持不变：未发生 truncated，故仍为 false。
  assert.equal(result.metadata.bounded, false);
});

test('取消中断保留 partialResult，complete 为 false', async () => {
  const controller = new AbortController();
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const { client } = rankClient();
  client.fetch = (url, options) => {
    entered();
    return new Promise((resolve, reject) =>
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }),
    );
  };
  const running = collect({
    account,
    options: { ...baseOptions, startPage: 3, endPage: 20 },
    categories,
    client,
    now: fixedNow,
    signal: controller.signal,
  });
  await started;
  controller.abort();
  await assert.rejects(
    running,
    (error) => {
      assert.equal(error.name, 'AbortError');
      assert.equal(error.partialResult.metadata.complete, false);
      // 未完成结果不得显示范围完成或全榜覆盖。
      assert.equal(error.partialResult.metadata.pageRange.rangeComplete, false);
      assert.equal(error.partialResult.metadata.pageRange.fullRankCovered, false);
      return true;
    },
  );
});

test('health 返回分页能力且不泄露任何凭据', async (t) => {
  const { server, token } = await createCollectorServer({
    config: { accessToken: '', accounts: [account], allowedOrigins: [] },
    categories,
    collector: async () => ({ version: 1, products: [], csv: '', metadata: { reports: [] } }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${base}/api/health`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Workbench-Client': '1' },
  });
  const health = await response.json();
  assert.equal(health.version, 1);
  assert.deepEqual(health.capabilities.pageRange, { supported: true, minPage: 1, maxPage: 20 });
  assert.ok(!JSON.stringify(health).includes('synthetic'));
  assert.ok(!JSON.stringify(health).includes(token));
});
