import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { initCollector } from '../../client/src/pages/selection-workbench/collector/collector-adapter.ts';
import { CONNECTION_SETTINGS_KEY } from '../../client/src/pages/selection-workbench/collector/connection-settings.ts';

const WORKBENCH_ORIGIN = 'https://wb.example';
const WORKBENCH_HREF = 'https://wb.example/app/app_1/workbench';
const SERVICE_ORIGIN = 'http://127.0.0.1:8766';
const HEALTH = {
  version: 1,
  platform: 'mac',
  accounts: [{ id: 'a1', name: '测试店', ready: true }],
};
const STATUS = { service: 'selection-compass-collector', version: 1 };
const CATEGORIES = { version: 1, categories: [{ key: 'k1', label: '类目一' }] };
const PAIRING_REQUIRED = { error: { code: 'PAIRING_REQUIRED', message: '请先授权此工作台。' } };

interface FakeElement {
  value: string;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  checked: boolean;
  dataset: Record<string, string>;
  children: unknown[];
  addEventListener(type: string, fn: (ev: unknown) => void): void;
  removeEventListener(type: string): void;
  dispatch(type: string, ev?: unknown): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  replaceChildren(...nodes: unknown[]): void;
  appendChild(node: unknown): void;
  focus(): void;
  click(): void;
  checkValidity(): boolean;
}

function makeElement(): FakeElement {
  const handlers = new Map<string, (ev: unknown) => void>();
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
    dispatch(type, ev) {
      handlers.get(type)?.(ev ?? { preventDefault() {} });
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

interface FakeWindow {
  location: { href: string };
  closed: boolean;
  close(): void;
}

function makeWindow(): FakeWindow {
  return {
    location: { href: '' },
    closed: false,
    close() {
      this.closed = true;
    },
  };
}

class FakeClock {
  private timers = new Map<number, { fn: () => void; due: number }>();
  private nextId = 1;
  private now = 0;
  private origSetTimeout: typeof setTimeout | null = null;
  private origClearTimeout: typeof clearTimeout | null = null;
  private origDateNow: (() => number) | null = null;

  install(): void {
    this.origSetTimeout = globalThis.setTimeout;
    this.origClearTimeout = globalThis.clearTimeout;
    this.origDateNow = Date.now;
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      const id = this.nextId++;
      this.timers.set(id, { fn, due: this.now + (ms ?? 0) });
      return id as unknown as NodeJS.Timeout;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: unknown) => {
      this.timers.delete(id as number);
    }) as typeof clearTimeout;
    Date.now = (): number => this.now;
  }

  restore(): void {
    if (this.origSetTimeout) globalThis.setTimeout = this.origSetTimeout;
    if (this.origClearTimeout) globalThis.clearTimeout = this.origClearTimeout;
    if (this.origDateNow) Date.now = this.origDateNow;
    this.timers.clear();
    this.now = 0;
  }

  private async settle(): Promise<void> {
    for (let i = 0; i < 10; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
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
      await this.settle();
    }
  }

  pending(): number {
    return this.timers.size;
  }
}

interface Harness {
  els: Map<string, FakeElement>;
  destroy: () => void;
  openCalls: Array<{ url: string; target?: string; features?: string }>;
  fetchCalls: Array<{ url: string; init?: RequestInit }>;
  messageListeners: Set<(ev: unknown) => void>;
  windowHandle: FakeWindow;
  storage: Map<string, string> | null;
  postMessage(data: unknown, source: unknown, origin?: string): Promise<void>;
}

interface HarnessConfig {
  openResult?: 'window' | null;
  storage?: Map<string, string>;
  applyDefaults?: boolean;
}

const clock = new FakeClock();
let harness: Harness | null = null;

const pairMessage = (state: string, token: string) => ({
  status: 'approved',
  type: 'workbench-collector-pair',
  version: 1,
  endpoint: SERVICE_ORIGIN,
  platform: 'mac',
  token,
  state,
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const authOf = (init?: RequestInit): string | undefined =>
  (init?.headers as Record<string, string> | undefined)?.Authorization ?? undefined;

const statusCalls = (h: Harness) => h.fetchCalls.filter((c) => c.url.includes('/pair/status'));
const probeCalls = (h: Harness) =>
  h.fetchCalls.filter(
    (c) =>
      !authOf(c.init) &&
      (c.url.endsWith('/api/status') || c.url.endsWith('/api/health')),
  );
const healthProbeCalls = (h: Harness) =>
  h.fetchCalls.filter((c) => c.url.endsWith('/api/health'));
const healthCalls = (h: Harness) =>
  h.fetchCalls.filter((c) => c.url.endsWith('/api/health') && !!authOf(c.init));
const stateOf = (url: string): string => new URL(url).searchParams.get('state') ?? '';
const noteOf = (h: Harness): string => h.els.get('collector-pair-note')?.textContent ?? '';
const connected = (h: Harness): string => h.els.get('collector-connection')?.textContent ?? '';

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

// 预检/连接链先走微任务，轮询靠假时钟；两步都要等，避免固定排空次数的竞态。
async function pump(ms: number): Promise<void> {
  await flush();
  await clock.advance(ms);
  await flush();
}

async function waitUntil(predicate: () => boolean, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(predicate(), 'waitUntil 等待条件超时');
}

async function setupHarness(
  fetchHandler: (url: string, init?: RequestInit) => Promise<Response>,
  config: HarnessConfig = {},
): Promise<Harness> {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = globalThis;
  g.location = { origin: WORKBENCH_ORIGIN, href: WORKBENCH_HREF };
  g.WorkbenchData = { register: () => () => undefined };
  g.Option = class FakeOption {
    text: string;
    value: string;
    constructor(text: string, value?: string) {
      this.text = text;
      this.value = value ?? '';
    }
  };

  const els = new Map<string, FakeElement>();
  g.document = {
    getElementById(id: string): FakeElement {
      let el = els.get(id);
      if (!el) {
        el = makeElement();
        els.set(id, el);
      }
      return el;
    },
    querySelectorAll(): FakeElement[] {
      return [];
    },
  };

  const storage = config.storage ?? null;
  if (storage) {
    g.localStorage = {
      getItem: (key: string): string | null => storage.get(key) ?? null,
      setItem: (key: string, value: string): void => {
        storage.set(key, value);
      },
    };
  } else {
    delete g.localStorage;
  }

  const openCalls: Array<{ url: string; target?: string; features?: string }> = [];
  const windowHandle = makeWindow();
  g.open = (url: string, target?: string, features?: string): unknown => {
    openCalls.push({ url, target, features });
    return config.openResult === null ? null : windowHandle;
  };

  const messageListeners = new Set<(ev: unknown) => void>();
  g.addEventListener = (type: string, fn: (ev: unknown) => void): void => {
    if (type === 'message') messageListeners.add(fn);
  };
  g.removeEventListener = (type: string, fn: (ev: unknown) => void): void => {
    if (type === 'message') messageListeners.delete(fn);
  };

  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  g.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push({ url, init });
    return fetchHandler(url, init);
  }) as typeof fetch;

  const destroy = initCollector();
  if (config.applyDefaults !== false) {
    els.get('collector-platform')!.value = 'mac';
    els.get('collector-endpoint')!.value = SERVICE_ORIGIN;
  }
  const built: Harness = {
    els,
    destroy,
    openCalls,
    fetchCalls,
    messageListeners,
    windowHandle,
    storage,
    async postMessage(data: unknown, source: unknown, origin = SERVICE_ORIGIN): Promise<void> {
      messageListeners.forEach((fn) => fn({ source, origin, data }));
      await flush();
    },
  };
  harness = built;
  return built;
}

beforeEach(() => clock.install());
afterEach(() => {
  harness?.destroy();
  harness = null;
  clock.restore();
});

test('点连接先预留空白窗口并做 5 秒无凭据检查，通过后才导航授权页并加载店铺类目', async () => {
  let polls = 0;
  const h = await setupHarness(async (url, init) => {
    if (url.endsWith('/api/status')) return jsonResponse(STATUS);
    if (url.endsWith('/api/health')) {
      return authOf(init) ? jsonResponse(HEALTH) : jsonResponse(PAIRING_REQUIRED, 401);
    }
    if (url.includes('/pair/status')) {
      polls += 1;
      if (polls === 1) return jsonResponse({ status: 'waiting' });
      return jsonResponse(pairMessage(stateOf(url), 'TOK_POLL'));
    }
    if (url.endsWith('/api/categories')) return jsonResponse(CATEGORIES);
    return jsonResponse({ error: { message: 'unexpected' } }, 404);
  });

  h.els.get('collector-pair')?.dispatch('click');
  assert.deepEqual(
    h.openCalls.map((call) => call.url),
    ['about:blank'],
    '点击手势内只预留空白窗口，不直接打开 /pair',
  );
  assert.equal(h.els.get('collector-pair')?.disabled, true);
  assert.equal(h.els.get('collector-pair-open')?.hidden, false);
  await flush();
  assert.equal(
    h.fetchCalls.filter((call) => call.url.includes('/pair')).length,
    0,
    '预检通过前不得请求授权接口',
  );

  const probe = probeCalls(h)[0];
  assert.ok(probe, '必须先做可达性/兼容性检查');
  assert.equal(probe.url, `${SERVICE_ORIGIN}/api/status`);
  assert.equal(probe.init?.credentials, 'omit', '检查请求必须不带 cookie');
  assert.equal(authOf(probe.init), undefined, '检查请求不得带口令');
  assert.equal(probe.init?.headers, undefined, '检查请求不得带自定义头');

  const pairUrl = h.windowHandle.location.href;
  assert.match(pairUrl, /\/pair\?origin=/);
  assert.match(pairUrl, /&state=/);
  assert.equal(h.windowHandle.closed, false);

  h.els.get('collector-pair-open')?.dispatch('click');
  assert.equal(h.openCalls[1]?.url, pairUrl, '备用入口必须打开同一带 state 的授权 URL');
  assert.equal(h.openCalls[1]?.features, undefined, '旧服务依赖 opener，不能加 noopener');

  await pump(1000);
  const statusReq = statusCalls(h)[0];
  assert.ok(statusReq, '应发起 /pair/status 轮询');
  assert.equal(authOf(statusReq.init), undefined);
  assert.equal(
    (statusReq.init?.headers as Record<string, string>)?.['X-Workbench-Client'],
    '1',
  );
  assert.equal(statusReq.init?.credentials, 'omit');

  await waitUntil(() => /已连接/.test(connected(h)));
  const health = healthCalls(h);
  assert.equal(health.length, 1);
  assert.equal(authOf(health[0].init), 'Bearer TOK_POLL', '配对 token 必须用于带口令健康检查');
  // 顶部只描述服务连接（不再拼接店铺数量），可用旧账号数标在旧区。
  assert.equal(connected(h), '已连接 Mac');
  assert.equal(h.els.get('collector-account-count')?.textContent, '（1）');
  assert.ok(
    h.els.get('collector-account')?.children.some(
      (option) => JSON.stringify(option).includes('测试店') || String(option).includes('测试店'),
    ),
    '授权终态应加载店铺',
  );
  assert.equal(h.els.get('collector-category-group')?.disabled, false, '应加载类目');
  assert.equal(h.els.get('collector-pair-cancel')?.hidden, true);
  assert.equal(h.els.get('collector-pair-open')?.hidden, true);
  assert.equal(h.els.get('collector-pair')?.disabled, false);
  assert.match(noteOf(h), /已配对并连接/);
  assert.equal(h.windowHandle.closed, false, '已导航的授权窗口不能被关掉');

  // 刷新复用已批准的配对
  h.els.get('collector-connect')?.dispatch('click');
  await waitUntil(() => healthCalls(h).length === 2);
  assert.equal(authOf(healthCalls(h)[1].init), 'Bearer TOK_POLL');
  assert.equal(
    probeCalls(h).length,
    2,
    '配对与刷新各做一次无凭据检查；配对回调复用本次结果，不再重复探测',
  );

  // 地址/口令变更清旧配对，不再复用旧口令
  h.els.get('collector-endpoint')?.dispatch('input');
  h.els.get('collector-connect')?.dispatch('click');
  await flush();
  await waitUntil(() => /连接口令/.test(noteOf(h)));
  assert.equal(healthCalls(h).length, 2, '配对已清除，不得再带旧口令请求');
});

test('预检网络错误立即结束：关掉预留窗口、不导航、不轮询，并给对症排查步骤', async () => {
  const h = await setupHarness(async (url, init) => {
    if (!authOf(init)) throw new TypeError('Failed to fetch');
    return jsonResponse({}, 500);
  });

  h.els.get('collector-pair')?.dispatch('click');
  await flush();

  const note = noteOf(h);
  assert.match(note, /端口/, '应提示端口未启动/地址错误');
  assert.match(note, /白名单/, '应提示来源白名单');
  assert.match(note, /本地网络访问/, '应提示 Chrome 局域网权限');
  assert.match(note, /iframe/, '应提示 iframe 策略与顶层恢复');
  assert.doesNotMatch(note, /ERR_CONNECTION_REFUSED/, '不得伪造 ERR_CONNECTION_REFUSED');
  assert.doesNotMatch(note, /来源拒绝/, '不得把网络错误硬叫来源拒绝');
  assert.match(note, /未打开授权页/, '失败不得进入 180 秒授权等待');

  assert.equal(h.windowHandle.location.href, '', '预检失败不得导航授权页');
  assert.equal(h.windowHandle.closed, true, '预检失败必须关掉预留空窗口');
  assert.equal(statusCalls(h).length, 0);
  assert.equal(clock.pending(), 0, '失败后不得留下计时器');
  assert.equal(h.els.get('collector-pair')?.disabled, false);

  await clock.advance(180000);
  assert.equal(statusCalls(h).length, 0, '失败后不得再轮询');
});

test('预检 5 秒上限：超时即结束并提示端口/地址，不进入 180 秒等待', async () => {
  const h = await setupHarness(
    async (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      }),
  );

  h.els.get('collector-pair')?.dispatch('click');
  await flush();
  assert.equal(statusCalls(h).length, 0);

  await clock.advance(5000);
  await flush();

  const note = noteOf(h);
  assert.match(note, /5 秒/);
  assert.match(note, /端口/);
  assert.equal(h.windowHandle.closed, true);
  assert.equal(clock.pending(), 0);
  assert.equal(h.els.get('collector-pair')?.disabled, false);
  assert.equal(statusCalls(h).length, 0);
});

test('普通 401（未声明 PAIRING_REQUIRED）不被当作可配对的兼容服务', async () => {
  const h = await setupHarness(async (url) =>
    url.endsWith('/api/status')
      ? jsonResponse({}, 404)
      : jsonResponse({ error: { code: 'BAD_TOKEN', message: '口令无效。' } }, 401),
  );
  h.els.get('collector-pair')?.dispatch('click');
  await flush();

  assert.match(noteOf(h), /PAIRING_REQUIRED/);
  assert.equal(h.windowHandle.location.href, '', '普通 401 不得导航授权页');
  assert.equal(h.windowHandle.closed, true);
  assert.equal(statusCalls(h).length, 0);
});

test('200 但不是 JSON、或系统/店铺不符时都不装作成功', async () => {
  const notJson = await setupHarness(async (url) =>
    url.endsWith('/api/status') ? jsonResponse({}, 404) : new Response('ok', { status: 200 }),
  );
  notJson.els.get('collector-pair')?.dispatch('click');
  await flush();
  assert.match(noteOf(notJson), /不是 JSON/);
  assert.equal(notJson.windowHandle.location.href, '');
  notJson.destroy();

  const mismatch = await setupHarness(async (url) =>
    url.endsWith('/api/status')
      ? jsonResponse({}, 404)
      : jsonResponse({ version: 1, platform: 'windows', accounts: [] }),
  );
  mismatch.els.get('collector-pair')?.dispatch('click');
  await flush();
  assert.match(noteOf(mismatch), /windows/);
  assert.match(noteOf(mismatch), /Mac/);
  assert.equal(mismatch.windowHandle.location.href, '');
  mismatch.destroy();

  const noAccounts = await setupHarness(async (url) =>
    url.endsWith('/api/status')
      ? jsonResponse({}, 404)
      : jsonResponse({ version: 1, platform: 'mac' }),
  );
  noAccounts.els.get('collector-pair')?.dispatch('click');
  await flush();
  assert.match(noteOf(noAccounts), /accounts/);
  assert.equal(noAccounts.windowHandle.location.href, '');
});

test('可读 403 按错误码给对症提示，无可读码时不硬判来源拒绝', async () => {
  const denied = await setupHarness(async () =>
    jsonResponse(
      { error: { code: 'ORIGIN_DENIED', message: '此页面来源未在服务端允许列表中。' } },
      403,
    ),
  );
  denied.els.get('collector-pair')?.dispatch('click');
  await flush();
  assert.match(noteOf(denied), /ORIGIN_DENIED/);
  assert.match(noteOf(denied), /allowedOrigins/);
  assert.equal(denied.windowHandle.location.href, '');
  assert.equal(healthProbeCalls(denied).length, 0, '403 不得回退旧版 /api/health');
  denied.destroy();

  const unreadable = await setupHarness(async () => new Response('', { status: 403 }));
  unreadable.els.get('collector-pair')?.dispatch('click');
  await flush();
  assert.match(noteOf(unreadable), /不能判定/);
  assert.match(noteOf(unreadable), /日志/);
  assert.doesNotMatch(noteOf(unreadable), /来源白名单问题/);
});

test('旧服务 /pair/status 返回 404：只停轮询，postMessage 仍能完成授权', async () => {
  const h = await setupHarness(async (url, init) => {
    if (url.endsWith('/api/health')) {
      return authOf(init) ? jsonResponse(HEALTH) : jsonResponse(PAIRING_REQUIRED, 401);
    }
    if (url.includes('/pair/status')) return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    if (url.endsWith('/api/categories')) return jsonResponse(CATEGORIES);
    return jsonResponse({}, 404);
  });

  h.els.get('collector-pair')?.dispatch('click');
  await pump(600);

  assert.equal(statusCalls(h).length, 1, '404 后不得继续轮询');
  assert.match(noteOf(h), /404/);
  assert.match(noteOf(h), /较旧/);
  assert.equal(h.els.get('collector-pair-open')?.hidden, false, '仍保留重新打开授权页入口');
  assert.equal(clock.pending(), 1, '只保留 180 秒总超时定时器');

  await clock.advance(2000);
  assert.equal(statusCalls(h).length, 1, '旧服务下不重复无意义轮询');

  const state = stateOf(statusCalls(h)[0].url);
  await h.postMessage(pairMessage(state, 'TOK_LEGACY'), h.windowHandle);
  await waitUntil(() => /已连接/.test(connected(h)));
  assert.equal(authOf(healthCalls(h)[0].init), 'Bearer TOK_LEGACY');
  assert.equal(h.messageListeners.size, 0, '完成后必须移除 message 监听');
  assert.equal(clock.pending(), 0);

  // 迟到结果不得覆盖已经成功的状态。
  await clock.advance(180000);
  assert.match(connected(h), /已连接/);
  assert.doesNotMatch(noteOf(h), /404|较旧/, '成功的配对事实不被旧版提示覆盖');
  assert.equal(statusCalls(h).length, 1, '成功后不得再轮询');
  assert.equal(h.windowHandle.closed, false, '已导航的授权窗口不能被关掉');
});

test('postMessage 只接受所打开窗口的精确 origin 与 nonce，重复消息只完成一次', async () => {
  const h = await setupHarness(async (url, init) => {
    if (url.endsWith('/api/health')) {
      return authOf(init) ? jsonResponse(HEALTH) : jsonResponse(PAIRING_REQUIRED, 401);
    }
    if (url.includes('/pair/status')) return jsonResponse({ status: 'waiting' });
    if (url.endsWith('/api/categories')) return jsonResponse(CATEGORIES);
    return jsonResponse({}, 404);
  });

  h.els.get('collector-pair')?.dispatch('click');
  await pump(600);
  const state = stateOf(statusCalls(h)[0].url);
  assert.ok(state);

  await h.postMessage(pairMessage(state, 'TOK_X'), null);
  assert.equal(healthCalls(h).length, 0, '来源不是所打开窗口时必须拒收');

  await h.postMessage(pairMessage(state, 'TOK_X'), h.windowHandle, 'https://evil.example');
  assert.match(noteOf(h), /未知来源/);
  assert.equal(healthCalls(h).length, 0);

  await h.postMessage(pairMessage('wrong-nonce-value', 'TOK_X'), h.windowHandle);
  assert.match(noteOf(h), /state/);
  assert.equal(healthCalls(h).length, 0);

  await h.postMessage(pairMessage(state, 'TOK_OK'), h.windowHandle);
  await waitUntil(() => /已连接/.test(connected(h)));
  assert.equal(healthCalls(h).length, 1);
  assert.equal(authOf(healthCalls(h)[0].init), 'Bearer TOK_OK');

  await h.postMessage(pairMessage(state, 'TOK_OK'), h.windowHandle);
  await flush();
  assert.equal(healthCalls(h).length, 1, '完成后监听已移除，重复消息不得再次连接');
  assert.equal(h.messageListeners.size, 0);
});

test('窗口句柄缺失时不下「被拦截」结论，提供重开入口并拒收无句柄消息，轮询仍可完成', async () => {
  let polls = 0;
  const h = await setupHarness(
    async (url, init) => {
      if (url.endsWith('/api/health')) {
        return authOf(init) ? jsonResponse(HEALTH) : jsonResponse(PAIRING_REQUIRED, 401);
      }
      if (url.includes('/pair/status')) {
        polls += 1;
        if (polls === 1) return jsonResponse({ status: 'waiting' });
        return jsonResponse(pairMessage(stateOf(url), 'TOK_NOWIN'));
      }
      if (url.endsWith('/api/categories')) return jsonResponse(CATEGORIES);
      return jsonResponse({}, 404);
    },
    { openResult: null },
  );

  h.els.get('collector-pair')?.dispatch('click');
  await pump(600);

  assert.match(noteOf(h), /打开本机授权页/);
  assert.doesNotMatch(noteOf(h), /已拦截/, '不能只凭空句柄断言弹窗被拦截');

  const state = stateOf(statusCalls(h)[0].url);
  await h.postMessage(pairMessage(state, 'TOK_NOWIN'), null);
  assert.match(noteOf(h), /句柄/);
  assert.equal(healthCalls(h).length, 0, '无句柄时不得放宽来源校验');

  await pump(1000);
  await waitUntil(() => /已连接/.test(connected(h)));
  assert.equal(authOf(healthCalls(h)[0].init), 'Bearer TOK_NOWIN');
});

test('预检阶段取消立即关闭预留空窗口，不导航、不轮询、不留计时器', async () => {
  const h = await setupHarness(
    async (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      }),
  );

  h.els.get('collector-pair')?.dispatch('click');
  h.els.get('collector-pair-cancel')?.dispatch('click');

  assert.match(noteOf(h), /取消/);
  assert.equal(h.windowHandle.closed, true, '预检阶段的预留窗口必须关闭，不能泄漏');
  assert.equal(h.windowHandle.location.href, '');
  await flush();
  assert.equal(clock.pending(), 0);
  assert.equal(statusCalls(h).length, 0);

  await clock.advance(180000);
  assert.equal(statusCalls(h).length, 0);
});

test('cancelled/expired/consumed 终态各自明确结束并清理定时器', async () => {
  const cases: Array<{ status: string; keyword: string }> = [
    { status: 'cancelled', keyword: '取消' },
    { status: 'expired', keyword: '过期' },
    { status: 'consumed', keyword: '领取' },
  ];
  for (const current of cases) {
    const h = await setupHarness(async (url, init) => {
      if (url.endsWith('/api/health')) {
        return authOf(init) ? jsonResponse(HEALTH) : jsonResponse(PAIRING_REQUIRED, 401);
      }
      if (url.includes('/pair/status')) return jsonResponse({ status: current.status });
      return jsonResponse({}, 404);
    });
    h.els.get('collector-pair')?.dispatch('click');
    await pump(600);
    assert.match(noteOf(h), new RegExp(current.keyword));
    assert.equal(h.els.get('collector-pair')?.disabled, false);
    assert.equal(clock.pending(), 0, '终态后不得保留任何定时器');
    h.destroy();
  }
});

test('重新配对生成新 nonce，旧 nonce 的迟到批准被拒绝，卸载清理监听与计时器', async () => {
  const tokenByState = new Map<string, string>();
  const h = await setupHarness(async (url, init) => {
    if (url.endsWith('/api/health')) {
      return authOf(init) ? jsonResponse(HEALTH) : jsonResponse(PAIRING_REQUIRED, 401);
    }
    if (url.includes('/pair/status')) {
      const state = stateOf(url);
      const token = tokenByState.get(state);
      return token ? jsonResponse(pairMessage(state, token)) : jsonResponse({ status: 'waiting' });
    }
    if (url.endsWith('/api/categories')) return jsonResponse(CATEGORIES);
    return jsonResponse({}, 404);
  });

  h.els.get('collector-pair')?.dispatch('click');
  await pump(600);
  const oldState = stateOf(statusCalls(h)[0].url);
  assert.ok(oldState);

  h.els.get('collector-pair')?.dispatch('click');
  await pump(600);
  const latest = statusCalls(h)[statusCalls(h).length - 1];
  const newState = stateOf(latest.url);
  assert.notEqual(newState, oldState, '重配对必须使用新的 state nonce');

  tokenByState.set(oldState, 'TOK_OLD');
  tokenByState.set(newState, 'TOK_NEW');
  await pump(2000);
  await waitUntil(() => /已连接/.test(connected(h)));
  assert.equal(authOf(healthCalls(h)[0].init), 'Bearer TOK_NEW', '旧 nonce 结果必须被丢弃');

  const requestsBeforeDestroy = h.fetchCalls.length;
  h.destroy();
  assert.equal(clock.pending(), 0, '卸载必须清理轮询/总超时计时器');
  assert.equal(h.messageListeners.size, 0);
  await clock.advance(180000);
  assert.equal(h.fetchCalls.length, requestsBeforeDestroy, '卸载后不得再发请求');
});

test('地址与系统配置可复用，口令与 nonce 不进入存储，平台切换不复位地址', async () => {
  const storage = new Map<string, string>();
  const handler = async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/health')) {
      return authOf(init) ? jsonResponse(HEALTH) : jsonResponse(PAIRING_REQUIRED, 401);
    }
    if (url.endsWith('/api/categories')) return jsonResponse(CATEGORIES);
    return jsonResponse({}, 404);
  };

  const first = await setupHarness(handler, { storage });
  first.els.get('collector-endpoint')!.value = 'http://127.0.0.1:9123';
  first.els.get('collector-endpoint')!.dispatch('change');
  assert.deepEqual(JSON.parse(storage.get(CONNECTION_SETTINGS_KEY) ?? '{}'), {
    endpoint: 'http://127.0.0.1:9123',
    platform: 'mac',
  });

  first.els.get('collector-platform')!.value = 'windows';
  first.els.get('collector-platform')!.dispatch('change');
  assert.equal(first.els.get('collector-endpoint')!.value, 'http://127.0.0.1:9123', '平台切换不得复位地址');
  assert.deepEqual(JSON.parse(storage.get(CONNECTION_SETTINGS_KEY) ?? '{}'), {
    endpoint: 'http://127.0.0.1:9123',
    platform: 'windows',
  });

  first.els.get('collector-token')!.value = 'SECRET_TOKEN';
  first.els.get('collector-token')!.dispatch('input');
  assert.doesNotMatch(storage.get(CONNECTION_SETTINGS_KEY) ?? '', /SECRET_TOKEN/);

  first.els.get('collector-endpoint')!.value = 'http://127.0.0.1:9123/with-path';
  first.els.get('collector-endpoint')!.dispatch('change');
  assert.equal(
    JSON.parse(storage.get(CONNECTION_SETTINGS_KEY) ?? '{}').endpoint,
    'http://127.0.0.1:9123',
    '无效地址不得覆盖已保存的配置',
  );
  first.destroy();

  const second = await setupHarness(handler, { storage, applyDefaults: false });
  assert.equal(second.els.get('collector-endpoint')!.value, 'http://127.0.0.1:9123');
  assert.equal(second.els.get('collector-platform')!.value, 'windows');
  assert.equal(second.els.get('collector-token')!.value, '', '口令不进入存储');
  assert.doesNotMatch(storage.get(CONNECTION_SETTINGS_KEY) ?? '', /token|state|nonce/i);
});

test('独立预览只做导航，旧本机工作台入口已移除且不再触发跳转', async () => {
  const h = await setupHarness(async () => jsonResponse({}, 404));

  h.els.get('collector-open-top')?.dispatch('click');
  assert.equal(h.openCalls[0]?.url, WORKBENCH_HREF, '独立预览必须用当前实际地址为新标签');
  assert.equal(h.openCalls[0]?.features, 'noopener');
  assert.match(noteOf(h), /独立预览/);
  assert.match(noteOf(h), /不保证/, '环境说明不得承诺消除全部限制');
  assert.doesNotMatch(noteOf(h), /token|state=/i);

  // 适配器不再查找/绑定旧本机工作台入口；页面上残留同名节点也不得有处理函数。
  assert.equal(h.els.has('collector-open-local'), false, '旧本机工作台按钮不得被适配器绑定');
  h.els.set('collector-open-local', makeElement());
  h.els.get('collector-open-local')?.dispatch('click');
  assert.equal(h.openCalls.length, 1, '旧入口不得产生新的跳转');
  assert.match(noteOf(h), /独立预览/, '不得再出现旧版本机工作台的恢复文案');
  assert.doesNotMatch(noteOf(h), /CSV\/JSON|旧版/);

  const urls = h.openCalls.map((call) => call.url).join(' ');
  assert.equal(urls, WORKBENCH_HREF, '只允许当前草稿地址');
  assert.doesNotMatch(urls, /token|state=/i);
  assert.equal(h.fetchCalls.length, 0, '入口只做导航，不得顺带请求本机服务');
});

test('/api/status 返回错误身份、版本或 403 时不回退旧版检查', async () => {
  const cases: Array<{ body: unknown; status?: number; keyword: RegExp }> = [
    { body: { service: 'other-app', version: 1 }, keyword: /不是选品/ },
    { body: { service: 'selection-compass-collector', version: 2 }, keyword: /合同版本/ },
    {
      body: { error: { code: 'PAIRING_REQUIRED' } },
      status: 401,
      keyword: /不能据此确认/,
    },
    {
      body: { error: { code: 'ORIGIN_DENIED', message: '来源不在允许列表' } },
      status: 403,
      keyword: /ORIGIN_DENIED/,
    },
  ];
  for (const current of cases) {
    const h = await setupHarness(async () => jsonResponse(current.body, current.status ?? 200));
    h.els.get('collector-pair')?.dispatch('click');
    await flush();
    assert.match(noteOf(h), current.keyword);
    assert.equal(healthProbeCalls(h).length, 0, '非 404 不得回退旧版 /api/health');
    assert.equal(h.windowHandle.location.href, '');
    assert.equal(statusCalls(h).length, 0);
    assert.equal(clock.pending(), 0);
    h.destroy();
  }
});

test('/api/status 404 时才回退旧版无凭据 /api/health 并继续配对', async () => {
  const h = await setupHarness(async (url) => {
    if (url.endsWith('/api/status')) return jsonResponse({}, 404);
    if (url.endsWith('/api/health')) return jsonResponse(HEALTH);
    return jsonResponse({ status: 'waiting' });
  });

  h.els.get('collector-pair')?.dispatch('click');
  await flush();

  assert.deepEqual(
    h.fetchCalls
      .filter((call) => call.url.endsWith('/api/status') || call.url.endsWith('/api/health'))
      .map((call) => call.url),
    [`${SERVICE_ORIGIN}/api/status`, `${SERVICE_ORIGIN}/api/health`],
    '404 后才回退，且总截止时间覆盖两次尝试',
  );
  assert.match(h.windowHandle.location.href, /\/pair\?origin=/);
  assert.equal(statusCalls(h).length, 0, '预检未全部完成前不启动轮询');
});

test('响应头到了但 body 停滞，5 秒总截止时间一到即结束', async () => {
  const h = await setupHarness(async () =>
    ({
      status: 200,
      json: () => new Promise<unknown>(() => undefined),
    } as unknown as Response),
  );

  h.els.get('collector-pair')?.dispatch('click');
  await flush();
  assert.equal(statusCalls(h).length, 0, '检查未完成前不得开始轮询');

  await clock.advance(5000);
  await flush();

  assert.match(noteOf(h), /5 秒/);
  assert.equal(h.windowHandle.closed, true, '不能泄漏预留空窗口');
  assert.equal(clock.pending(), 0, '终止后不得残留计时器');
  assert.equal(h.els.get('collector-pair')?.disabled, false);
  assert.equal(statusCalls(h).length, 0);
});

test('body 停滞时取消立即结束并清理计时器与监听', async () => {
  const h = await setupHarness(async () =>
    ({
      status: 200,
      json: () => new Promise<unknown>(() => undefined),
    } as unknown as Response),
  );

  h.els.get('collector-pair')?.dispatch('click');
  await flush();
  h.els.get('collector-pair-cancel')?.dispatch('click');
  await flush();

  assert.match(noteOf(h), /取消/);
  assert.equal(h.windowHandle.closed, true);
  assert.equal(clock.pending(), 0);
  assert.equal(h.messageListeners.size, 0);
  assert.equal(statusCalls(h).length, 0);
});

test('输入框残留旧口令时，配对与刷新都用本次配对 token，主动改口令才走手动', async () => {
  const h = await setupHarness(async (url, init) => {
    if (url.endsWith('/api/status')) return jsonResponse(STATUS);
    if (url.endsWith('/api/health')) {
      return authOf(init) ? jsonResponse(HEALTH) : jsonResponse(PAIRING_REQUIRED, 401);
    }
    if (url.includes('/pair/status')) return jsonResponse(pairMessage(stateOf(url), 'TOK_FRESH'));
    if (url.endsWith('/api/categories')) return jsonResponse(CATEGORIES);
    return jsonResponse({}, 404);
  });

  h.els.get('collector-token')!.value = 'TOK_STALE';
  h.els.get('collector-pair')?.dispatch('click');
  await pump(1000);
  await waitUntil(() => /已连接/.test(connected(h)));
  assert.equal(authOf(healthCalls(h)[0].init), 'Bearer TOK_FRESH', '旧残留口令不能顶掉配对 token');

  h.els.get('collector-connect')?.dispatch('click');
  await waitUntil(() => healthCalls(h).length === 2);
  assert.equal(authOf(healthCalls(h)[1].init), 'Bearer TOK_FRESH', '刷新复用配对 token');

  h.els.get('collector-token')!.value = 'TOK_MANUAL';
  h.els.get('collector-token')!.dispatch('input');
  h.els.get('collector-connect')?.dispatch('click');
  await waitUntil(() => healthCalls(h).length === 3);
  assert.equal(authOf(healthCalls(h)[2].init), 'Bearer TOK_MANUAL', '主动改口令后走手动口令');
});
