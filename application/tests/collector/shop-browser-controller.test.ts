import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createShopBrowserController,
  parseShopBrowserStatus,
  type ShopBrowserController,
} from '../../client/src/pages/selection-workbench/collector/shop-browser-controller.ts';
import type {
  ShopBrowserRequestOptions,
  ShopBrowserSnapshot,
} from '../../client/src/pages/selection-workbench/collector/shop-browser-types.ts';
import { initCollector, registerCollectionCommand } from '../../client/src/pages/selection-workbench/collector/collector-adapter.ts';
import {
  bindShopBrowserActions,
  publishShopBrowserSnapshot,
  shopBrowserBridge,
} from '../../client/src/pages/selection-workbench/collector/shop-browser-bridge.ts';

const SERVICE_ORIGIN = 'http://127.0.0.1:8766';
const PROBE_STATUS = { service: 'selection-compass-collector', version: 1 };

(globalThis as unknown as Record<string, unknown>).window = globalThis;

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function waitUntil(predicate: () => boolean, tries = 400): Promise<void> {
  for (let i = 0; i < tries; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(predicate(), 'waitUntil 等待条件超时');
}

class FakeClock {
  private timers = new Map<number, { fn: () => void; due: number }>();
  private nextId = 1;
  private now = 0;
  private originals: Array<[string, unknown]> = [];

  install(): void {
    this.originals = [
      ['setTimeout', globalThis.setTimeout],
      ['clearTimeout', globalThis.clearTimeout],
    ];
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      const id = this.nextId++;
      this.timers.set(id, { fn, due: this.now + (ms ?? 0) });
      return id as unknown as NodeJS.Timeout;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: unknown) => {
      this.timers.delete(id as number);
    }) as typeof clearTimeout;
  }

  restore(): void {
    for (const [key, value] of this.originals) {
      (globalThis as unknown as Record<string, unknown>)[key] = value;
    }
    this.originals = [];
    this.timers.clear();
    this.now = 0;
  }

  async advance(ms: number): Promise<void> {
    const endAt = this.now + ms;
    for (;;) {
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.due <= endAt)
        .sort((a, b) => a[1].due - b[1].due || a[0] - b[0]);
      if (due.length === 0) {
        this.now = endAt;
        return;
      }
      const [id, timer] = due[0];
      this.timers.delete(id);
      this.now = Math.max(this.now, timer.due);
      timer.fn();
      await flush();
    }
  }

  pending(): number {
    return this.timers.size;
  }
}

const status = (
  patch: Partial<{ state: string; shopName: string; category: string; windowKey: string; page: number | null }> = {},
): Record<string, unknown> => ({
  state: 'waiting',
  shopName: '',
  category: '',
  windowKey: '',
  page: null,
  ...patch,
});
const detected = (shopName: string): Record<string, unknown> =>
  status({ state: 'detected', shopName, category: '智能家居', windowKey: '数字商品' });
const authorized = (shopName: string): Record<string, unknown> =>
  status({ state: 'authorized', shopName, category: '智能家居', windowKey: '数字商品' });

interface Harness {
  controller: ShopBrowserController;
  calls: Array<{ path: string; options?: ShopBrowserRequestOptions }>;
  last: () => ShopBrowserSnapshot;
}

function makeController(
  handler: (path: string, options: ShopBrowserRequestOptions) => Promise<unknown>,
  supported = true,
): Harness {
  const snapshots: ShopBrowserSnapshot[] = [];
  const calls: Array<{ path: string; options?: ShopBrowserRequestOptions }> = [];
  const controller = createShopBrowserController({
    supported,
    publish: (snapshot: ShopBrowserSnapshot) => snapshots.push(snapshot),
    request: async <T,>(path: string, options?: ShopBrowserRequestOptions): Promise<T> => {
      calls.push({ path, options });
      return (await handler(path, options ?? {})) as T;
    },
  });
  return { controller, calls, last: () => snapshots[snapshots.length - 1] };
}

const pathOf = (call: { path: string }): string => call.path.split('/').pop() ?? '';
const statusCalls = (h: Harness): number => h.calls.filter((call) => pathOf(call) === 'status').length;

test('店铺状态严格校验：未知 state、非整数页码、已授权但空店名都被拒绝', () => {
  assert.throws(() => parseShopBrowserStatus(status({ state: 'ready' })), /约定范围/);
  assert.throws(() => parseShopBrowserStatus(status({ page: 0 })), /页码/);
  assert.throws(() => parseShopBrowserStatus(status({ page: 2.5 })), /页码/);
  assert.throws(() => parseShopBrowserStatus(status({ state: 'authorized', shopName: '  ' })), /没有返回店铺名称/);
  assert.throws(() => parseShopBrowserStatus({ state: 'waiting', shopName: 1 }), /店铺名称字段无效/);
  assert.throws(() => parseShopBrowserStatus(null), /格式无效/);
  const ok = parseShopBrowserStatus(detected(' A店 '));
  assert.equal(ok.shopName, 'A店');
  assert.equal(ok.page, null);
});

test('面板可见时每 2 秒单飞轮询：停止后不再请求，刷新可恢复', async () => {
  const clock = new FakeClock();
  clock.install();
  try {
    const h = makeController(async () => status());
    h.controller.setVisible(true);
    await flush();
    assert.equal(statusCalls(h), 1, '进入面板先立刻请求一次 status');
    assert.equal(h.last().status?.state, 'waiting');

    await clock.advance(2000);
    assert.equal(statusCalls(h), 2, '可见时每 2 秒轮询一次');

    h.controller.stop();
    await clock.advance(20000);
    assert.equal(statusCalls(h), 2, '停止后不再请求');
    assert.match(h.last().notice, /已停止店铺状态检查/);
    assert.equal(clock.pending(), 0);

    await h.controller.refresh();
    assert.equal(statusCalls(h), 3, '刷新立即检查一次');
    await clock.advance(2000);
    assert.equal(statusCalls(h), 4, '刷新后恢复轮询');

    h.controller.setVisible(false);
    await clock.advance(20000);
    assert.equal(statusCalls(h), 4, '面板隐藏后停止轮询');
    h.controller.dispose();
  } finally {
    clock.restore();
  }
});

test('状态请求在途时不并发第二个请求', async () => {
  const clock = new FakeClock();
  clock.install();
  try {
    const box: { release: (() => void) | null } = { release: null };
    const h = makeController(
      () => new Promise<unknown>((resolve) => { box.release = () => resolve(status()); }),
    );
    h.controller.setVisible(true);
    await flush();
    assert.equal(statusCalls(h), 1);
    await clock.advance(10000);
    assert.equal(statusCalls(h), 1, '单飞：上一次未返回不发下一次');
    box.release?.();
    await flush();
    await clock.advance(2000);
    assert.equal(statusCalls(h), 2);
    h.controller.dispose();
  } finally {
    clock.restore();
  }
});

test('confirm 必须 POST 当前 shopName 且随后 status 已授权同店，才显示授权成功', async () => {
  let current = detected('A店');
  let confirmBody: unknown = null;
  const h = makeController(async (path, options) => {
    const name = path.split('/').pop();
    if (name === 'status') return current;
    if (name === 'confirm') {
      confirmBody = options.body;
      current = authorized('A店');
      return undefined; // 空响应体也要能处理
    }
    throw new Error(`unexpected ${path}`);
  });

  await h.controller.refresh();
  assert.equal(h.last().status?.state, 'detected');
  await assert.rejects(
    h.controller.runCollect({ windowKey: 'realtime', maxPages: 1 }),
    /尚未完成授权确认/,
  );

  await h.controller.confirm();
  assert.deepEqual(confirmBody, { shopName: 'A店' });
  assert.equal(h.last().status?.state, 'authorized');
  assert.match(h.last().notice, /已授权店铺/);
  assert.equal(h.last().busy, null);
  h.controller.dispose();
});

test('confirm 成功后 status 仍非 authorized 或换了店名，都不算授权成功', async () => {
  let current = detected('A店');
  const h = makeController(async (path) => {
    const name = path.split('/').pop();
    if (name === 'status') return current;
    if (name === 'confirm') return undefined;
    throw new Error(`unexpected ${path}`);
  });

  await h.controller.refresh();
  current = detected('B店');
  await assert.rejects(h.controller.confirm(), /尚未确认授权|不一致/);
  assert.notEqual(h.last().status?.state, 'authorized');

  current = authorized('C店');
  await assert.rejects(h.controller.confirm(), /尚未确认授权/);
  assert.notEqual(h.last().status?.state, 'authorized');
  assert.equal(h.last().busy, null);

  // 空店名/状态过期都不得确认
  current = status({ state: 'detected', shopName: '' });
  await h.controller.refresh();
  await assert.rejects(h.controller.confirm(), /没有检测到可授权的店铺名称/);
  h.controller.dispose();
});

test('confirm 请求失败不报已授权，保留可重试状态', async () => {
  const h = makeController(async (path) => {
    const name = path.split('/').pop();
    if (name === 'status') return detected('A店');
    if (name === 'confirm') throw new Error('授权服务不可用');
    throw new Error(`unexpected ${path}`);
  });
  await h.controller.refresh();
  await assert.rejects(h.controller.confirm(), /授权服务不可用/);
  assert.notEqual(h.last().status?.state, 'authorized');
  assert.equal(h.last().busy, null);
  assert.match(h.last().notice, /授权未成功/);
  h.controller.dispose();
});

test('切店或退出后再出现 authorized 也不自动恢复，必须重新确认', async () => {
  let current = authorized('A店');
  const h = makeController(async (path) => {
    const name = path.split('/').pop();
    if (name === 'status') return current;
    if (name === 'confirm') {
      current = authorized('B店');
      return undefined;
    }
    throw new Error(`unexpected ${path}`);
  });

  await h.controller.refresh();
  assert.equal(h.last().status?.state, 'authorized', '服务已授权的首次恢复允许');

  current = status({ state: 'waiting' });
  await h.controller.refresh();
  assert.equal(h.last().status?.state, 'waiting');
  await assert.rejects(
    h.controller.runCollect({ windowKey: 'day', maxPages: 1 }),
    /尚未完成授权确认/,
  );

  current = authorized('A店');
  await h.controller.refresh();
  assert.equal(h.last().status?.state, 'detected', '观察退出后不接受自动恢复');
  assert.match(h.last().notice, /重新确认/);

  current = detected('B店');
  await h.controller.refresh();
  assert.equal(h.last().status?.state, 'detected');
  await h.controller.confirm();
  assert.equal(h.last().status?.state, 'authorized');
  assert.equal(h.last().status?.shopName, 'B店');
  h.controller.dispose();
});

test('status 失败标记 stale：保留上次店铺信息，确认与采集都被禁用', async () => {
  let fail = false;
  const h = makeController(async (path) => {
    const name = path.split('/').pop();
    if (name !== 'status') throw new Error(`unexpected ${path}`);
    if (fail) throw new Error('本机服务连接中断');
    return authorized('A店');
  });

  await h.controller.refresh();
  assert.equal(h.last().stale, false);

  fail = true;
  await assert.rejects(h.controller.refresh(), /连接中断/);
  assert.equal(h.last().stale, true);
  assert.equal(h.last().status?.shopName, 'A店', '保留上次店铺信息');
  assert.match(h.last().error, /连接中断/);
  assert.match(h.last().notice, /检查失败/);

  await assert.rejects(h.controller.confirm(), /已过期/);
  await assert.rejects(
    h.controller.runCollect({ windowKey: 'week', maxPages: 1 }),
    /已过期/,
  );
  h.controller.dispose();
});

test('collect 只提交 windowKey/maxPages 并使用 30 分钟超时，结果经解析返回', async () => {
  const response = {
    version: 1,
    name: '罗盘短视频榜',
    csv: '商品名称,商品ID\nA,101',
    products: [{ name: 'A', productId: '101' }],
    metadata: { complete: true, date: '2026-12-04' },
  };
  let collected: { body: unknown; timeoutMs?: number } | null = null;
  const h = makeController(async (path, options) => {
    const name = path.split('/').pop();
    if (name === 'status') return authorized('A店');
    if (name === 'collect') {
      collected = { body: options.body, timeoutMs: options.timeoutMs };
      return response;
    }
    throw new Error(`unexpected ${path}`);
  });

  await h.controller.refresh();
  const result = await h.controller.runCollect({ windowKey: 'week', maxPages: 3 });
  assert.deepEqual(collected, {
    body: { windowKey: 'week', maxPages: 3 },
    timeoutMs: 30 * 60 * 1000,
  });
  assert.equal(result.name, '罗盘短视频榜');
  assert.match(result.csv, /101/);
  assert.deepEqual(result.collection.windows, ['week']);
  assert.equal(result.collection.categoryLabel, '智能家居');
  // 只收到结果不等于已载入：父页面导入前 loaded=false、busy 保持。
  assert.equal(h.last().loaded, false);
  assert.equal(h.last().busy, 'collect');
  assert.match(h.last().notice, /正在按原流程载入工作台/);
  assert.equal(h.controller.getCollectOutcome(), 'completed');

  h.controller.markImported();
  assert.equal(h.last().loaded, true);
  assert.equal(h.last().busy, null);
  h.controller.dispose();
});

test('collect 参数非法、结果不完整或采集期间切店都不载入', async () => {
  const h = makeController(async (path) => {
    const name = path.split('/').pop();
    if (name === 'status') return authorized('A店');
    if (name === 'collect') {
      return { version: 1, name: '空结果', csv: '', products: [], metadata: { complete: false } };
    }
    throw new Error(`unexpected ${path}`);
  });
  await h.controller.refresh();

  for (const maxPages of [0, 21, 1.5, Number.NaN]) {
    await assert.rejects(
      h.controller.runCollect({ windowKey: 'realtime', maxPages }),
      /页数/,
    );
  }
  await assert.rejects(
    h.controller.runCollect({ windowKey: 'tomorrow' as never, maxPages: 1 }),
    /采集窗口无效/,
  );

  await assert.rejects(h.controller.runCollect({ windowKey: 'day', maxPages: 2 }), /未完整完成/);
  assert.equal(h.last().loaded, false);
  assert.equal(h.last().busy, null);
  h.controller.dispose();
});

test('采集结束后 status 观察到切店/退出则不载入结果', async () => {
  let after = authorized('A店');
  const h = makeController(async (path) => {
    const name = path.split('/').pop();
    if (name === 'status') return after;
    if (name === 'collect') {
      after = detected('B店');
      return {
        version: 1,
        name: '罗盘短视频榜',
        csv: '商品名称,商品ID\nA,101',
        products: [{ name: 'A', productId: '101' }],
        metadata: { complete: true },
      };
    }
    throw new Error(`unexpected ${path}`);
  });
  await h.controller.refresh();
  await assert.rejects(h.controller.runCollect({ windowKey: 'day', maxPages: 1 }), /不载入/);
  assert.equal(h.last().loaded, false);
  assert.equal(h.last().status?.state, 'detected');
  h.controller.dispose();
});

test('类目与面板、官网或采集报告不一致时保留原批次，同类目的「全部」写法可以载入', async () => {
  const expected = '智能家居 / 五金/工具';
  const other = '智能家居 / 家装建材';
  for (const scenario of ['before', 'after', 'report', 'same']) {
    let reads = 0;
    let posts = 0;
    const h = makeController(async path => {
      if (path.endsWith('/status')) {
        reads++;
        const mismatch = (scenario === 'before' && reads === 2) || (scenario === 'after' && reads === 3);
        return { ...authorized('甲店'), category: mismatch ? other : expected };
      }
      posts++;
      return { version: 1, name: '甲店短视频榜', csv: '商品名称,商品ID\nA,101', products: [{ name: 'A', productId: '101' }],
        metadata: { complete: true, reports: [{ categoryName: scenario === 'report' ? other : expected + ' / 全部' }] } };
    });
    await h.controller.refresh();
    const result = h.controller.runCollect({ windowKey: 'realtime', maxPages: 1 });
    if (scenario === 'same') {
      assert.equal((await result).collection.categoryLabel, expected + ' / 全部');
    } else {
      await assert.rejects(result, error => error instanceof Error && error.message.includes(expected) && error.message.includes(other));
      assert.equal(h.last().loaded, false);
      assert.equal(h.controller.getCollectOutcome(), 'failed');
      assert.equal(posts, scenario === 'before' ? 0 : 1);
    }
    h.controller.dispose();
  }
});

test('自动刷新同一授权店铺时保留失败原因，手动刷新可恢复', async () => {
  const clock = new FakeClock();
  clock.install();
  const h = makeController(async path => {
    if (path.endsWith('/collect')) throw new Error('第 18 页的商品重复');
    return authorized('甲店');
  });
  try {
    h.controller.setVisible(true);
    await flush();
    await assert.rejects(h.controller.runCollect({ windowKey: 'realtime', maxPages: 20 }), /第 18 页/);
    await clock.advance(2500);
    assert.match(h.last().error, /第 18 页/);
    assert.match(h.last().notice, /原数据/);
    await h.controller.refresh();
    assert.equal(h.last().error, '');
  } finally {
    h.controller.dispose();
    clock.restore();
  }
});

test('取消采集只停止前端等待：请求被中止，迟到结果不落地', async () => {
  const h = makeController(async (path, options) => {
    const name = path.split('/').pop();
    if (name === 'status') return authorized('A店');
    if (name === 'collect') {
      return new Promise((_resolve, reject) => {
        options.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('aborted', 'AbortError')),
          { once: true },
        );
      });
    }
    throw new Error(`unexpected ${path}`);
  });
  await h.controller.refresh();
  const pending = h.controller.runCollect({ windowKey: 'month', maxPages: 5 });
  await flush();
  assert.equal(h.last().busy, 'collect');

  h.controller.cancelCollect();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(h.last().busy, null);
  assert.equal(h.last().loaded, false);
  assert.match(h.last().notice, /已取消/);

  // 连接变化：dispose 后再落地的结果不得载入
  h.controller.dispose();
  assert.equal(h.last().loaded, false);
});

test('旧服务未声明能力时新接口一律不请求', async () => {
  const h = makeController(async () => {
    throw new Error('不应发出请求');
  }, false);
  h.controller.setVisible(true);
  await flush();
  await assert.rejects(h.controller.open(), /未声明店铺浏览器能力/);
  await assert.rejects(h.controller.refresh(), /未声明店铺浏览器能力/);
  await assert.rejects(h.controller.confirm(), /未声明店铺浏览器能力/);
  await assert.rejects(
    h.controller.runCollect({ windowKey: 'day', maxPages: 1 }),
    /未声明店铺浏览器能力/,
  );
  assert.equal(h.calls.length, 0);
  assert.equal(h.last().supported, false);
  h.controller.dispose();
});

/* ------------------------------------------------------------------ */
/* 与真实 adapter / 真实 WorkbenchData loader 的集成（空 accounts 场景） */
/* ------------------------------------------------------------------ */

interface FakeElement {
  value: string;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  checked: boolean;
  dataset: Record<string, string>;
  children: unknown[];
  addEventListener(type: string, fn: (event: unknown) => void): void;
  removeEventListener(type: string): void;
  dispatch(type: string, event?: unknown): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  replaceChildren(...nodes: unknown[]): void;
  appendChild(node: unknown): void;
  focus(): void;
  click(): void;
  checkValidity(): boolean;
}

function makeElement(): FakeElement {
  const handlers = new Map<string, (event: unknown) => void>();
  return {
    value: '',
    textContent: '',
    hidden: false,
    disabled: false,
    checked: false,
    dataset: {},
    children: [],
    addEventListener(type, fn) {
      handlers.set(type, fn);
    },
    removeEventListener(type) {
      handlers.delete(type);
    },
    dispatch(type, event) {
      handlers.get(type)?.(event ?? { preventDefault() {} });
    },
    setAttribute() {},
    removeAttribute() {},
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    appendChild(node) {
      this.children.push(node);
    },
    focus() {},
    click() {},
    checkValidity() {
      return true;
    },
  };
}

const jsonResponse = (body: unknown, statusCode = 200): Response =>
  new Response(JSON.stringify(body), {
    status: statusCode,
    headers: { 'content-type': 'application/json' },
  });

interface AdapterHarness {
  els: Map<string, FakeElement>;
  fetchCalls: Array<{ url: string; init?: RequestInit }>;
  snapshot: () => ShopBrowserSnapshot;
  destroy: () => void;
}

function setupAdapter(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): AdapterHarness {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = globalThis;
  g.location = { origin: 'https://wb.example', href: 'https://wb.example/app/app_1/workbench' };
  g.Option = class FakeOption {
    text: string;
    value: string;
    constructor(text: string, value?: string) {
      this.text = text;
      this.value = value ?? '';
    }
  };
  const els = new Map<string, FakeElement>();
  const windows = [
    { value: 'week', checked: true, removeAttribute() {}, setAttribute() {}, focus() {}, addEventListener() {} },
  ];
  g.document = {
    getElementById(id: string): FakeElement {
      let element = els.get(id);
      if (!element) {
        element = makeElement();
        els.set(id, element);
      }
      return element;
    },
    querySelectorAll(): unknown[] {
      return windows;
    },
  };
  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  g.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  const destroy = initCollector();
  els.get('collector-platform')!.value = 'mac';
  els.get('collector-endpoint')!.value = SERVICE_ORIGIN;
  els.get('collector-token')!.value = 'TOK_SHOP';
  return {
    els,
    fetchCalls,
    snapshot: () => shopBrowserBridge.getSnapshot(),
    destroy,
  };
}

const authOf = (init?: RequestInit): unknown =>
  (init?.headers as Record<string, unknown> | undefined)?.Authorization;

const headerOf = (init: RequestInit | undefined, name: string): unknown =>
  (init?.headers as Record<string, unknown> | undefined)?.[name];

const shopCalls = (h: AdapterHarness): Array<{ url: string; init?: RequestInit }> =>
  h.fetchCalls.filter((call) => call.url.includes('/api/shop-browser/'));

async function ensureWorkbenchData(): Promise<typeof import('../../client/src/pages/selection-workbench/data-source.ts')> {
  (globalThis as unknown as Record<string, unknown>).window = globalThis;
  return import('../../client/src/pages/selection-workbench/data-source.ts');
}

test('能力就绪后空 accounts 也能授权与采集：四接口带 Bearer/X-Workbench-Client，结果经真实 loader 载入', async () => {
  const { WorkbenchSource } = await ensureWorkbenchData();
  const health = {
    version: 1,
    platform: 'mac',
    accounts: [],
    capabilities: { shopBrowser: { version: 1 } },
  };
  let current = status({ state: 'waiting' });
  const h = setupAdapter(async (url, init) => {
    if (url.endsWith('/api/status')) return jsonResponse(PROBE_STATUS);
    if (url.endsWith('/api/health')) return jsonResponse(health);
    if (url.endsWith('/api/categories')) return jsonResponse({}, 500);
    if (url.endsWith('/api/shop-browser/open')) {
      assert.equal(String(init?.body), '{}');
      return new Response('', { status: 200 });
    }
    if (url.endsWith('/api/shop-browser/status')) return jsonResponse(current);
    if (url.endsWith('/api/shop-browser/confirm')) {
      assert.deepEqual(JSON.parse(String(init?.body)), { shopName: '罗盘店' });
      current = authorized('罗盘店');
      return new Response('', { status: 200 });
    }
    if (url.endsWith('/api/shop-browser/collect')) {
      return jsonResponse({
        version: 1,
        name: '罗盘短视频榜',
        csv: '商品名称,商品ID\nA,101',
        products: [{ name: 'A', productId: '101' }],
        metadata: { complete: true, date: '2026-12-04' },
      });
    }
    return jsonResponse({}, 404);
  });

  const box: {
    loaded: { rows: unknown[] } | null;
    loadedBeforeImport: boolean | null;
  } = { loaded: null, loadedBeforeImport: null };
  try {
    h.els.get('collector-connect')!.dispatch('click');
    await waitUntil(() =>
      h.els.get('collector-connection')!.textContent.includes('已连接 Mac'),
    );
    assert.equal(h.snapshot().connected, true);
    // 无可用旧账号：顶部只写连接系统，不发旧类目请求，旧操作组整组隐藏
    assert.equal(h.snapshot().supported, true);
    assert.equal(
      h.fetchCalls.some((call) => call.url.endsWith('/api/categories')),
      false,
      '没有 ready 旧账号时不得请求旧类目',
    );
    assert.equal(h.els.get('collector-account')!.children.length, 0, '占位/空账号不写入选项');
    assert.equal(h.els.get('collector-account-count')!.textContent, '');
    assert.equal(h.els.get('collector-legacy')!.hidden, true);
    assert.equal(h.els.get('collector-legacy-advanced')!.hidden, true);

    shopBrowserBridge.setVisible(true);
    await waitUntil(() => h.snapshot().status !== null);
    assert.equal(h.snapshot().status?.state, 'waiting');

    await shopBrowserBridge.open();
    current = detected('罗盘店');
    await shopBrowserBridge.refresh();
    assert.equal(h.snapshot().status?.state, 'detected');

    await shopBrowserBridge.confirm();
    assert.equal(h.snapshot().status?.state, 'authorized');

    registerCollectionCommand(async () => {
      box.loaded = await WorkbenchSource.load(undefined as never);
      // 父页面 setData 之前控制器不得宣告已载入。
      box.loadedBeforeImport = h.snapshot().loaded;
    });
    await shopBrowserBridge.collect({ windowKey: 'realtime', maxPages: 1 });
    assert.ok(box.loaded, '必须经真实 WorkbenchData loader 载入');
    assert.ok(box.loaded.rows.length >= 1, '真实 loader 应解析出商品行');
    assert.equal(box.loadedBeforeImport, false, '导入前不得宣告已载入');
    assert.equal(h.snapshot().loaded, true, '父页面导入完成后才发布已载入');

    const calls = shopCalls(h);
    const names = calls.map((call) => call.url.split('/').pop());
    for (const name of ['open', 'status', 'confirm', 'collect']) {
      assert.ok(names.includes(name), `缺少 ${name} 请求`);
    }
    for (const call of calls) {
      assert.equal(authOf(call.init), 'Bearer TOK_SHOP', `${call.url} 必须带 Bearer`);
      assert.equal(headerOf(call.init, 'X-Workbench-Client'), '1', `${call.url} 必须带客户端标识`);
      assert.equal(call.init?.credentials, 'omit', `${call.url} 不得带 cookie`);
    }
    const collect = calls.find((call) => call.url.endsWith('/collect'))!;
    assert.deepEqual(Object.keys(JSON.parse(String(collect.init?.body))).sort(), [
      'maxPages',
      'windowKey',
    ]);
  } finally {
    registerCollectionCommand(null);
    shopBrowserBridge.setVisible(false);
    h.destroy();
  }
});

test('旧服务无能力：只提示升级、不发新版接口，占位店铺不能沿旧流程采集', async () => {
  const { WorkbenchSource } = await ensureWorkbenchData();
  const health = {
    version: 1,
    platform: 'mac',
    accounts: [{ id: 'a1', name: '占位店铺', ready: false }],
  };
  const h = setupAdapter(async (url) => {
    if (url.endsWith('/api/status')) return jsonResponse(PROBE_STATUS);
    if (url.endsWith('/api/health')) return jsonResponse(health);
    if (url.endsWith('/api/categories')) {
      return jsonResponse({ version: 1, categories: [{ key: 'k1', label: '类目一' }] });
    }
    return jsonResponse({}, 404);
  });

  try {
    h.els.get('collector-connect')!.dispatch('click');
    await waitUntil(() => h.els.get('collector-connection')!.textContent.includes('已连接'));
    assert.equal(h.snapshot().supported, false);
    assert.match(h.snapshot().notice, /升级/);
    // ready:false 占位店铺不写入选项、不计数，也不请求旧类目
    assert.equal(h.els.get('collector-account')!.children.length, 0);
    assert.equal(h.els.get('collector-account-count')!.textContent, '');
    assert.equal(h.els.get('collector-legacy')!.hidden, true);
    assert.equal(
      h.fetchCalls.some((call) => call.url.endsWith('/api/categories')),
      false,
    );

    shopBrowserBridge.setVisible(true);
    await flush();
    await assert.rejects(shopBrowserBridge.open(), /未声明店铺浏览器能力/);
    assert.equal(shopCalls(h).length, 0, '旧服务不得收到 shop-browser 请求');

    h.els.get('collector-account')!.value = 'a1';
    h.els.get('collector-category-group')!.value = 'k1';
    h.els.get('collector-category')!.value = 'k1';
    await assert.rejects(WorkbenchSource.load(undefined as never), /配置授权/);
    assert.equal(
      h.fetchCalls.some((call) => call.url.endsWith('/api/jobs')),
      false,
      '未就绪店铺不得发起旧采集任务',
    );
  } finally {
    shopBrowserBridge.setVisible(false);
    h.destroy();
  }
});

test('旧版 ready 账号仍沿旧 jobs 流程采集，新版区域不改变旧参数', async () => {
  const { WorkbenchSource } = await ensureWorkbenchData();
  const health = {
    version: 1,
    platform: 'mac',
    accounts: [{ id: 'a1', name: '已就绪店铺', ready: true }],
    capabilities: { shopBrowser: { version: 1 } },
  };
  const h = setupAdapter(async (url) => {
    if (url.endsWith('/api/status')) return jsonResponse(PROBE_STATUS);
    if (url.endsWith('/api/health')) return jsonResponse(health);
    if (url.endsWith('/api/categories')) {
      return jsonResponse({ version: 1, categories: [{ key: 'k1', label: '类目一' }] });
    }
    if (url.endsWith('/api/jobs')) return jsonResponse({ id: 'job1' });
    if (url.includes('/api/jobs/job1')) {
      return jsonResponse({ state: 'failed', error: { message: '模拟任务停止' }, collected: 0 });
    }
    return jsonResponse({}, 404);
  });

  try {
    h.els.get('collector-connect')!.dispatch('click');
    await waitUntil(() => h.els.get('collector-connection')!.textContent.includes('已连接'));
    assert.equal(h.els.get('collector-account-count')!.textContent, '（1）');
    assert.equal(h.els.get('collector-legacy')!.hidden, false, '有可用旧账号时旧操作组可见');
    assert.equal(h.els.get('collector-account')!.children.length, 1);
    h.els.get('collector-account')!.value = 'a1';
    h.els.get('collector-category-group')!.value = 'k1';
    h.els.get('collector-category')!.value = 'k1';

    await assert.rejects(WorkbenchSource.load(undefined as never), /模拟任务停止/);
    const posted = h.fetchCalls.find(
      (call) => call.url.endsWith('/api/jobs') && call.init?.method === 'POST',
    );
    assert.ok(posted, '已就绪店铺仍应发起旧采集任务');
    assert.equal(JSON.parse(String(posted.init?.body)).accountId, 'a1');
    assert.equal(
      h.fetchCalls.some((call) => call.url.endsWith('/api/shop-browser/collect')),
      false,
      '旧版采集不得调用新版 collect',
    );
  } finally {
    h.destroy();
  }
});

/* ------------------------------------------------------------------ */
/* 可见性、代次分离与父页面导入闭环的定向回归                                  */
/* ------------------------------------------------------------------ */

const collectResponse = {
  version: 1,
  name: '罗盘短视频榜',
  csv: '商品名称,商品ID\nA,101',
  products: [{ name: 'A', productId: '101' }],
  metadata: { complete: true, date: '2026-12-04' },
};

test('相同可见性重复通知不重复请求状态', async () => {
  const h = makeController(async () => status());
  h.controller.setVisible(true);
  await flush();
  h.controller.setVisible(true);
  h.controller.setVisible(true);
  await flush();
  assert.equal(statusCalls(h), 1, '同值可见性不得再发状态请求');
  h.controller.dispose();
});

test('停止状态检查后重新显示面板不会自动恢复轮询', async () => {
  const clock = new FakeClock();
  clock.install();
  try {
    const h = makeController(async () => status());
    h.controller.setVisible(true);
    await flush();
    h.controller.stop();
    await flush();
    assert.equal(statusCalls(h), 1);
    h.controller.setVisible(false);
    h.controller.setVisible(true);
    await clock.advance(10000);
    assert.equal(statusCalls(h), 1, '停止标记不被可见性重置');
    assert.equal(clock.pending(), 0);
    h.controller.dispose();
  } finally {
    clock.restore();
  }
});

test('背景轮询、停止检查与隐藏面板都不取消在途采集', async () => {
  const clock = new FakeClock();
  clock.install();
  try {
    const box: { release: ((value: unknown) => void) | null } = { release: null };
    const h = makeController(async (path) => {
      const name = path.split('/').pop();
      if (name === 'status') return authorized('A店');
      if (name === 'collect') {
        return new Promise<unknown>((resolve) => {
          box.release = (value: unknown) => resolve(value);
        });
      }
      throw new Error(`unexpected ${path}`);
    });

    h.controller.setVisible(true);
    await flush();
    const pending = h.controller.runCollect({ windowKey: 'realtime', maxPages: 1 });
    await flush();
    assert.equal(h.last().busy, 'collect');

    await assert.rejects(h.controller.refresh(), /正在处理店铺操作/);
    await clock.advance(6000);
    h.controller.stop();
    await clock.advance(2000);
    h.controller.setVisible(false);
    h.controller.setVisible(true);
    await clock.advance(2000);

    box.release?.(collectResponse);
    const result = await pending;
    assert.equal(result.name, '罗盘短视频榜');
    assert.equal(h.last().loaded, false, '父页面导入前不宣告已载入');
    assert.equal(h.last().busy, 'collect', '导入期间保持忙碌');
    assert.match(h.last().error, /^$/, '未被主动取消时不得报错误');

    h.controller.markImported();
    assert.equal(h.last().loaded, true);
    assert.equal(h.last().busy, null);
    h.controller.dispose();
  } finally {
    clock.restore();
  }
});

test('父页面中止采集等待时按失败展示原因，不冒充主动取消', async () => {
  const h = makeController(async (path, options) => {
    const name = path.split('/').pop();
    if (name === 'status') return authorized('A店');
    if (name === 'collect') {
      return new Promise<unknown>((_resolve, reject) => {
        options.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('aborted', 'AbortError')),
          { once: true },
        );
      });
    }
    throw new Error(`unexpected ${path}`);
  });
  await h.controller.refresh();
  const external = new AbortController();
  const pending = h.controller.runCollect({ windowKey: 'day', maxPages: 1 }, external.signal);
  await flush();
  external.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(h.last().loaded, false);
  assert.equal(h.last().busy, null);
  assert.match(h.last().error, /中止/);
  assert.match(h.last().notice, /未载入/);
  assert.doesNotMatch(h.last().notice, /已取消前端等待/);
  assert.equal(h.controller.getCollectOutcome(), 'failed');
  h.controller.dispose();
});

test('bridge 可见性幂等：同值不下发，新绑定同步当前值，旧绑定清理不覆盖新实例', () => {
  const aCalls: boolean[] = [];
  const bCalls: boolean[] = [];
  const makeActions = (sink: boolean[]) => ({
    setVisible: (value: boolean): void => { sink.push(value); },
    open: async (): Promise<void> => undefined,
    refresh: async (): Promise<void> => undefined,
    stop: (): void => undefined,
    confirm: async (): Promise<void> => undefined,
    collect: async (): Promise<void> => undefined,
    cancelCollect: (): void => undefined,
  });

  shopBrowserBridge.setVisible(false);
  const unbindA = bindShopBrowserActions(makeActions(aCalls));
  assert.deepEqual(aCalls, [false], '绑定同步当前可见性一次');
  shopBrowserBridge.setVisible(false);
  assert.deepEqual(aCalls, [false], '同值重复通知不下发');
  shopBrowserBridge.setVisible(true);
  assert.deepEqual(aCalls, [false, true]);

  const marker: ShopBrowserSnapshot = {
    ...shopBrowserBridge.getSnapshot(),
    connected: true,
    notice: '新实例快照',
  };
  publishShopBrowserSnapshot(marker);
  const unbindB = bindShopBrowserActions(makeActions(bCalls));
  assert.deepEqual(bCalls, [true], '新绑定仍同步当前可见性');
  unbindA();
  assert.equal(shopBrowserBridge.getSnapshot(), marker, '旧绑定清理不得复位新实例快照');
  shopBrowserBridge.setVisible(false);
  assert.deepEqual(bCalls, [true, false], '新绑定仍能收到后续变化');
  unbindB();
  shopBrowserBridge.setVisible(false);
});

test('父页面导入失败时显示真实原因且不宣告已载入', async () => {
  const { WorkbenchSource } = await ensureWorkbenchData();
  const health = {
    version: 1,
    platform: 'mac',
    accounts: [],
    capabilities: { shopBrowser: { version: 1 } },
  };
  const h = setupAdapter(async (url) => {
    if (url.endsWith('/api/status')) return jsonResponse(PROBE_STATUS);
    if (url.endsWith('/api/health')) return jsonResponse(health);
    if (url.endsWith('/api/shop-browser/status')) return jsonResponse(authorized('罗盘店'));
    if (url.endsWith('/api/shop-browser/collect')) return jsonResponse(collectResponse);
    return jsonResponse({}, 404);
  });

  try {
    h.els.get('collector-connect')!.dispatch('click');
    await waitUntil(() => h.els.get('collector-connection')!.textContent.includes('已连接'));
    shopBrowserBridge.setVisible(true);
    await waitUntil(() => h.snapshot().status?.state === 'authorized');

    registerCollectionCommand(async () => {
      const loaded = await WorkbenchSource.load(undefined as never);
      assert.ok(loaded.rows.length >= 1);
      assert.equal(h.snapshot().loaded, false, '导入前不得宣告已载入');
      throw new Error('模拟父页面导入失败');
    });

    await assert.rejects(
      shopBrowserBridge.collect({ windowKey: 'realtime', maxPages: 1 }),
      /模拟父页面导入失败/,
    );
    assert.equal(h.snapshot().loaded, false);
    assert.equal(h.snapshot().busy, null);
    assert.match(h.snapshot().error, /模拟父页面导入失败/);
    assert.match(h.snapshot().notice, /原数据已保留/);
  } finally {
    registerCollectionCommand(null);
    shopBrowserBridge.setVisible(false);
    h.destroy();
  }
});
