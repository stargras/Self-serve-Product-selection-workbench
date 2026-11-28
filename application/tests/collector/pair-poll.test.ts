import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { initCollector } from '../../client/src/pages/selection-workbench/collector/collector-adapter.ts';

const WORKBENCH_ORIGIN = 'https://wb.example';
const SERVICE_ORIGIN = 'http://127.0.0.1:8766';
const HEALTH = {
  version: 1,
  platform: 'mac',
  accounts: [{ id: 'a1', name: '测试店', ready: true }],
};
const CATEGORIES = { version: 1, categories: [{ key: 'k1', label: '类目一' }] };

interface FakeElement {
  value: string;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  checked: boolean;
  href: string;
  dataset: Record<string, string>;
  className: string;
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
    href: '',
    dataset: {},
    className: '',
    addEventListener(type, fn) {
      handlers.set(type, fn);
    },
    removeEventListener(type) {
      handlers.delete(type);
    },
    dispatch(type, ev) {
      handlers.get(type)?.(ev);
    },
    setAttribute() {},
    removeAttribute() {},
    replaceChildren() {},
    appendChild() {},
    focus() {},
    click() {},
    checkValidity() {
      return true;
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
    for (let i = 0; i < 8; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  async advance(ms: number): Promise<void> {
    const endAt = this.now + ms;
    for (;;) {
      const due = [...this.timers.entries()]
        .filter(([, t]) => t.due <= endAt)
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
  openCalls: string[];
  fetchCalls: Array<{ url: string; init?: RequestInit }>;
  messageListeners: Set<(ev: unknown) => void>;
  openedWindow: unknown;
  clock: FakeClock;
  postMessage(data: unknown, source: unknown): Promise<void>;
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

async function setupHarness(
  fetchHandler: (url: string, init?: RequestInit) => Promise<Response>,
  openedWindow: unknown,
): Promise<Harness> {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = globalThis;
  g.location = { origin: WORKBENCH_ORIGIN };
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

  const openCalls: string[] = [];
  g.open = (url: string): unknown => {
    openCalls.push(url);
    return openedWindow;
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
  // 模拟真实 DOM 的 defaultValue：服务地址与平台初始值。
  els.get('collector-platform')!.value = 'mac';
  els.get('collector-endpoint')!.value = SERVICE_ORIGIN;
  const built: Harness = {
    els,
    destroy,
    openCalls,
    fetchCalls,
    messageListeners,
    openedWindow,
    clock,
    async postMessage(data: unknown, source: unknown): Promise<void> {
      messageListeners.forEach((fn) => fn({ source, origin: SERVICE_ORIGIN, data }));
      for (let i = 0; i < 3; i += 1) {
        await clock.advance(0);
      }
    },
  };
  harness = built;
  return built;
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const statusCalls = (h: Harness): Array<{ url: string; init?: RequestInit }> =>
  h.fetchCalls.filter((c) => c.url.includes('/pair/status'));
const healthCalls = (h: Harness): Array<{ url: string; init?: RequestInit }> =>
  h.fetchCalls.filter((c) => c.url.includes('/api/health'));
const stateOf = (url: string): string | null => new URL(url).searchParams.get('state');

// connect 链只靠微任务/setImmediate 推进（fetch 为 mock，不依赖 fake setTimeout），
// 用真实 setImmediate 确定性等待断言成立，避免固定排空次数的竞态。
async function waitUntil(predicate: () => boolean, tries = 100): Promise<void> {
  for (let i = 0; i < tries; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(predicate(), 'waitUntil 等待条件超时');
}

beforeEach(() => clock.install());
afterEach(() => {
  harness?.destroy();
  harness = null;
  clock.restore();
});

test('无 opener：轮询 waiting→approved 后携带内存 token 走 health/categories 成功连接', async () => {
  let pollCount = 0;
  const h = await setupHarness(async (url) => {
    if (url.includes('/pair/status')) {
      pollCount += 1;
      const state = stateOf(url) ?? '';
      return jsonResponse(pollCount === 1 ? { status: 'waiting' } : pairMessage(state, 'TOK_POLL'));
    }
    if (url.includes('/api/health')) return jsonResponse(HEALTH);
    if (url.includes('/api/categories')) return jsonResponse(CATEGORIES);
    return jsonResponse({ error: { message: 'unexpected' } }, 404);
  }, null);

  h.els.get('collector-pair')?.dispatch('click');
  assert.equal(h.els.get('collector-pair-open')?.hidden, false, '等待中应显示打开授权页入口');
  h.els.get('collector-pair-open')?.dispatch('click');
  assert.equal(h.openCalls.length, 2, '备用入口应在点击手势内再次 window.open');
  assert.equal(h.openCalls[1], h.openCalls[0], '备用入口必须打开与主按钮同一带 state 的授权 URL');
  await clock.advance(2000);

  assert.match(h.openCalls[0] ?? '', /\/pair\?origin=/);
  assert.match(h.openCalls[0] ?? '', /&state=/);
  const statusReq = statusCalls(h)[0];
  assert.ok(statusReq, '应发起 /pair/status 轮询');
  assert.equal((statusReq.init?.headers as Record<string, string>)?.Authorization, undefined);
  assert.equal(
    (statusReq.init?.headers as Record<string, string>)?.['X-Workbench-Client'],
    '1',
  );
  const health = healthCalls(h);
  assert.equal(health.length, 1);
  assert.equal(
    (health[0].init?.headers as Record<string, string>)?.Authorization,
    'Bearer TOK_POLL',
    '配对 token 必须保留并用于 health，证明未被 connect 首行清空',
  );
  assert.match(h.els.get('collector-connection')?.textContent ?? '', /已连接/);
  assert.equal(h.els.get('collector-pair-cancel')?.hidden, true);
  assert.equal(h.els.get('collector-pair-open')?.hidden, true);
  assert.equal(h.els.get('collector-pair')?.disabled, false);
  h.els.get('collector-connect')?.dispatch('click');
  await clock.advance(0);
  assert.equal(healthCalls(h).length, 2, '刷新应复用已批准的配对');
  assert.equal((healthCalls(h)[1].init?.headers as Record<string,string>)?.Authorization, 'Bearer TOK_POLL');
  assert.match(h.els.get('collector-pair-note')?.textContent ?? '', /已配对并连接/);
  h.els.get('collector-endpoint')?.dispatch('input');
  h.els.get('collector-connect')?.dispatch('click');
  await clock.advance(0);
  assert.equal(healthCalls(h).length, 2, '地址变更后必须清除配对，不能继续使用旧口令');
});

test('postMessage 先达时单次完成，重复消息不重复连接，轮询随后停止', async () => {
  const h = await setupHarness(async (url) => {
    if (url.includes('/pair/status')) return jsonResponse({ status: 'waiting' });
    if (url.includes('/api/health')) return jsonResponse(HEALTH);
    if (url.includes('/api/categories')) return jsonResponse(CATEGORIES);
    return jsonResponse({ error: { message: 'unexpected' } }, 404);
  }, { fakeWindow: true });

  h.els.get('collector-pair')?.dispatch('click');
  await clock.advance(600);
  const state = stateOf(statusCalls(h)[0].url) ?? '';
  await h.postMessage(pairMessage(state, 'TOK_PM'), h.openedWindow);
  await waitUntil(() =>
    /已连接/.test(h.els.get('collector-connection')?.textContent ?? ''),
  );

  assert.equal(healthCalls(h).length, 1, '只应连接一次');
  assert.equal(
    (healthCalls(h)[0].init?.headers as Record<string, string>)?.Authorization,
    'Bearer TOK_PM',
  );
  await h.postMessage(pairMessage(state, 'TOK_PM'), h.openedWindow);
  await waitUntil(() => h.messageListeners.size === 0);
  assert.equal(healthCalls(h).length, 1, '完成后监听已移除，重复消息不得再次连接');
  assert.equal(h.messageListeners.size, 0);
});

test('点取消连接立即终止轮询，推进到超时也不再请求', async () => {
  const h = await setupHarness(async (url) => {
    if (url.includes('/pair/status')) return jsonResponse({ status: 'waiting' });
    return jsonResponse({ error: { message: 'unexpected' } }, 404);
  }, null);

  h.els.get('collector-pair')?.dispatch('click');
  await clock.advance(500);
  const beforeCancel = statusCalls(h).length;
  assert.ok(beforeCancel >= 1);
  h.els.get('collector-pair-cancel')?.dispatch('click');
  assert.match(h.els.get('collector-pair-note')?.textContent ?? '', /取消/);
  assert.equal(clock.pending(), 0, '取消后不应保留轮询定时器');
  await clock.advance(180000);
  assert.equal(statusCalls(h).length, beforeCancel, '取消后不得再轮询');
});

test('404 与 403 给出明确的升级/白名单提示，不静默挂住', async () => {
  const h404 = await setupHarness(async (url) => {
    if (url.includes('/pair/status')) return jsonResponse({ error: {} }, 404);
    return jsonResponse({}, 404);
  }, null);
  h404.els.get('collector-pair')?.dispatch('click');
  await clock.advance(1000);
  assert.match(h404.els.get('collector-pair-note')?.textContent ?? '', /升级/);
  h404.destroy();

  const h403 = await setupHarness(async (url) => {
    if (url.includes('/pair/status')) return jsonResponse({ error: {} }, 403);
    return jsonResponse({}, 403);
  }, null);
  h403.els.get('collector-pair')?.dispatch('click');
  await clock.advance(1000);
  assert.match(h403.els.get('collector-pair-note')?.textContent ?? '', /403/);
  h403.destroy();
});

test('cancelled/expired/consumed 终态各自明确结束并恢复按钮', async (): Promise<void> => {
  const cases: Array<{ status: string; keyword: string }> = [
    { status: 'cancelled', keyword: '取消' },
    { status: 'expired', keyword: '过期' },
    { status: 'consumed', keyword: '领取' },
  ];
  for (const c of cases) {
    const h = await setupHarness(async (url) => {
      if (url.includes('/pair/status')) return jsonResponse({ status: c.status });
      return jsonResponse({}, 404);
    }, null);
    h.els.get('collector-pair')?.dispatch('click');
    await clock.advance(1000);
    assert.match(h.els.get('collector-pair-note')?.textContent ?? '', new RegExp(c.keyword));
    assert.equal(h.els.get('collector-pair')?.disabled, false);
    assert.equal(clock.pending(), 0, '终态后定时器必须清空');
    h.destroy();
  }
});

test('重新配对生成新 nonce，旧 nonce 的迟到 approved 被拒绝，仅新会话能完成', async () => {
  const tokenByState = new Map<string, string>();
  const h = await setupHarness(async (url) => {
    if (url.includes('/pair/status')) {
      const state = stateOf(url) ?? '';
      const token = tokenByState.get(state);
      return token
        ? jsonResponse(pairMessage(state, token))
        : jsonResponse({ status: 'waiting' });
    }
    if (url.includes('/api/health')) return jsonResponse(HEALTH);
    if (url.includes('/api/categories')) return jsonResponse(CATEGORIES);
    return jsonResponse({}, 404);
  }, null);

  h.els.get('collector-pair')?.dispatch('click');
  await clock.advance(600);
  const oldState = stateOf(statusCalls(h)[0].url) ?? '';
  assert.ok(oldState);

  h.els.get('collector-pair')?.dispatch('click');
  await clock.advance(600);
  const latest = statusCalls(h)[statusCalls(h).length - 1];
  const newState = stateOf(latest.url) ?? '';
  assert.notEqual(newState, oldState, '重配对必须使用新的 state nonce');
  tokenByState.set(oldState, 'TOK_OLD');
  tokenByState.set(newState, 'TOK_NEW');

  await clock.advance(2000);
  assert.match(h.els.get('collector-connection')?.textContent ?? '', /已连接/);
  assert.equal(
    (healthCalls(h)[0].init?.headers as Record<string, string>)?.Authorization,
    'Bearer TOK_NEW',
    '旧 nonce 的批准结果必须被丢弃，只采用当前会话 token',
  );
  const afterRepair = statusCalls(h).filter((c) =>
    c.url.includes(`state=${encodeURIComponent(newState)}`),
  );
  assert.ok(afterRepair.length >= 1, '新会话应轮询新 state');
  const oldAfterRepair = statusCalls(h).filter((c) =>
    c.url.includes(`state=${encodeURIComponent(oldState)}`),
  );
  assert.ok(
    oldAfterRepair.every((c) => statusCalls(h).indexOf(c) < statusCalls(h).indexOf(latest)),
    '重配对后旧会话必须中止，不得再用旧 nonce 轮询',
  );
});

test('destroy 后清理轮询定时器与 message 监听，不再发起请求', async () => {
  const h = await setupHarness(async (url) => {
    if (url.includes('/pair/status')) return jsonResponse({ status: 'waiting' });
    return jsonResponse({}, 404);
  }, null);
  h.els.get('collector-pair')?.dispatch('click');
  await clock.advance(500);
  const requestsBeforeDestroy = h.fetchCalls.length;
  h.destroy();
  assert.equal(clock.pending(), 0);
  assert.equal(h.messageListeners.size, 0);
  await clock.advance(180000);
  assert.equal(h.fetchCalls.length, requestsBeforeDestroy);
});
