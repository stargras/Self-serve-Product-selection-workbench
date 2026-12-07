import { completeCollectorCsv } from './collector-csv.ts';
import { COLLECTOR_DESKTOP_DOWNLOADS, initialCollectorPlatform } from './collector-desktop.ts';
import { automaticCollectionRange, categoryChoices, categoryGroups, collectionScopeNote, fillMissingCollectionCategory, type CollectionSource } from './collector-presentation.ts';
import {
  COLLECTOR_HEADER_CLIENT,
  COLLECTOR_MAX_DETAIL,
  WINDOW_LABELS,
  JOB_TIMEOUT_MS,
  PAIR_POLL_INTERVAL_MS,
  PAIR_POLL_REQUEST_TIMEOUT_MS,
  PAIR_POLL_TIMEOUT_MS,
  POLL_INTERVAL_MS,
  REQUEST_TIMEOUT_MS,
  clampDetailLimit,
  isPairPollStatus,
  isCollectorPlatform,
  isCollectorWindow,
  parseEndpoint,
  randomPairState,
  validatePairMessage,
  type CategoriesResponse,
  type CollectorAccount,
  type CollectorPlatform,
  type CollectorProfile,
  type CollectorResult,
  type HealthResponse,
  type JobOptions,
  type JobStateResponse,
  type PairMessage,
} from './collector-types';
import {
  PREFLIGHT_TIMEOUT_MS,
  PROBE_HEALTH_PATH,
  PROBE_STATUS_PATH,
  classifyProbeResponse,
  classifyStatusResponse,
  diagnoseProbeNetwork,
  formatDiagnosisLine,
  readProbeEnvironment,
  type ProbeBody,
  type ProbeClassification,
} from './connection-diagnostics.ts';
import {
  readConnectionSettings,
  writeConnectionSettings,
} from './connection-settings.ts';
import {
  clearCollectorSession,
  readCollectorSession,
  saveCollectorSession,
  sessionMatches,
} from './collector-session.ts';
import { bindShopBrowserActions, publishShopBrowserSnapshot } from './shop-browser-bridge.ts';
import {
  createShopBrowserController,
  type ShopBrowserController,
} from './shop-browser-controller.ts';
import type {
  ShopBrowserCollectRequest,
  ShopBrowserRequestOptions,
} from './shop-browser-types.ts';

interface CollectorElements {
  form: HTMLFormElement;
  platform: HTMLSelectElement;
  endpoint: HTMLInputElement;
  token: HTMLInputElement;
  pair: HTMLButtonElement;
  pairNote: HTMLElement;
  cancelPair: HTMLButtonElement;
  openAuth: HTMLButtonElement;
  openTop: HTMLButtonElement;
  connect: HTMLButtonElement;
  connection: HTMLElement;
  account: HTMLSelectElement;
  accountCount: HTMLElement;
  legacy: HTMLElement;
  legacyAdvanced: HTMLElement;
  categoryGroup: HTMLSelectElement;
  search: HTMLInputElement;
  category: HTMLSelectElement;
  keyword: HTMLInputElement;
  windowChecks: NodeListOf<HTMLInputElement>;
  enrich: HTMLInputElement;
  compare: HTMLInputElement;
  detailLimit: HTMLInputElement;
  start: HTMLButtonElement;
  cancel: HTMLButtonElement;
  json: HTMLButtonElement;
  csv: HTMLButtonElement;
  progress: HTMLElement;
  categoryEmpty: HTMLElement;
  categoryError: HTMLElement;
  windowError: HTMLElement;
  detailError: HTMLElement;
  enterpriseLoad: HTMLButtonElement;
}

const requireElement = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`采集面板缺少元素 #${id}`);
  return element as T;
};

function combineSignal(a: AbortSignal, b: AbortSignal): AbortSignal {
  const controller = new AbortController();
  if (a.aborted || b.aborted) controller.abort();
  else {
    const onAbort = (): void => controller.abort();
    a.addEventListener('abort', onAbort, { once: true });
    b.addEventListener('abort', onAbort, { once: true });
  }
  return controller.signal;
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      window.clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

interface TimedFetch {
  response: Response | null;
  body: unknown;
  timedOut: boolean;
}

interface PairStatusBody {
  status?: unknown;
  error?: { code?: unknown; message?: unknown };
}

// 单次上限必须同时覆盖响应头与响应体：头到了但 body 停滞也要按截止时间结束。
// Promise.race 与 abort 让停滞的 body 不会拖过截止时间；计时器、监听都在 finally 清理。
async function fetchTimed(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outer: AbortSignal | null,
): Promise<TimedFetch> {
  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = (): void => controller.abort();
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', onOuterAbort, { once: true });
  }
  let onAbort: (() => void) | null = null;
  const aborted = new Promise<never>((_resolve, reject) => {
    const handler = (): void => reject(new DOMException('aborted', 'AbortError'));
    onAbort = handler;
    if (controller.signal.aborted) handler();
    else controller.signal.addEventListener('abort', handler, { once: true });
  });
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const work = (async () => {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const body = await response.json().catch(() => null);
      return { response, body };
    })();
    // race 已接管 work 的失败；额外 catch 只为避免超时后迟到 rejection 变成未处理。
    void work.catch(() => undefined);
    const settled = await Promise.race([work, aborted]);
    return { response: settled.response, body: settled.body, timedOut };
  } catch {
    return { response: null, body: null, timedOut };
  } finally {
    window.clearTimeout(timer);
    if (onAbort) controller.signal.removeEventListener('abort', onAbort);
    outer?.removeEventListener('abort', onOuterAbort);
  }
}

// 只检查所配置的单个 origin：先无凭据 GET /api/status（不带口令/cookie/自定义头），
// 仅当它 404 时才回退旧版无凭据 /api/health；两次尝试共用 5 秒总截止时间。
async function probeEndpoint(
  origin: string,
  platform: CollectorPlatform,
  signal: AbortSignal | null,
): Promise<ProbeClassification> {
  const deadline = Date.now() + PREFLIGHT_TIMEOUT_MS;
  const environment = readProbeEnvironment();
  const init: RequestInit = {
    method: 'GET',
    credentials: 'omit',
    cache: 'no-store',
    mode: 'cors',
  };
  const statusAttempt = await fetchTimed(
    `${origin}${PROBE_STATUS_PATH}`,
    init,
    PREFLIGHT_TIMEOUT_MS,
    signal,
  );
  if (!statusAttempt.response) {
    return {
      kind: 'failure',
      diagnosis: diagnoseProbeNetwork(
        origin,
        environment,
        statusAttempt.timedOut,
        PROBE_STATUS_PATH,
      ),
    };
  }
  const statusResult = classifyStatusResponse(
    statusAttempt.response.status,
    statusAttempt.body as ProbeBody,
  );
  if (statusResult.kind !== 'legacy') return statusResult;

  // 只有 404 回退；403、错误身份/版本、非 JSON、网络失败都直接结束。
  const remaining = deadline - Date.now();
  if (signal?.aborted || remaining <= 0) {
    return {
      kind: 'failure',
      diagnosis: diagnoseProbeNetwork(
        origin,
        environment,
        true,
        PROBE_HEALTH_PATH,
      ),
    };
  }
  const healthAttempt = await fetchTimed(
    `${origin}${PROBE_HEALTH_PATH}`,
    init,
    remaining,
    signal,
  );
  if (!healthAttempt.response) {
    return {
      kind: 'failure',
      diagnosis: diagnoseProbeNetwork(
        origin,
        environment,
        healthAttempt.timedOut,
        PROBE_HEALTH_PATH,
      ),
    };
  }
  return classifyProbeResponse(
    healthAttempt.response.status,
    healthAttempt.body as ProbeBody,
    platform,
  );
}

interface PageReport {
  window?: string;
  startPage?: number;
  endPage?: number;
  pageSequence?: number[];
  stopReason?: string;
}

// 汇总服务端实际请求的页范围与页序列，证明不是先取 1–N 再过滤，也不把请求完成当全榜完成。
export function summarizePageRange(reports: unknown): string {
  if (!Array.isArray(reports) || reports.length === 0) return '';
  const lines = (reports as PageReport[]).slice(0, 4).map((report) => {
    const seq = Array.isArray(report.pageSequence) ? report.pageSequence : [];
    const range =
      report.startPage !== undefined && report.endPage !== undefined
        ? `第 ${report.startPage}–${report.endPage} 页`
        : '';
    const actual = seq.length ? `实际请求页 [${seq.join(',')}]` : '';
    return [report.window, range, actual].filter(Boolean).join(' · ');
  });
  return `分页记录：${lines.join('；')}。`;
}

// 工作台当前的数据载入命令（由 interface.ts 挂载，走唯一 loader）。
// 适配器不直接 import interface，避免页面引擎与采集面板形成循环依赖。
let collectionCommand: (() => Promise<void>) | null = null;

export function registerCollectionCommand(
  command: (() => Promise<void>) | null,
): () => void {
  collectionCommand = command;
  return () => {
    if (collectionCommand === command) collectionCommand = null;
  };
}

export function initCollector(): () => void {
  const form = document.getElementById('collector-form');
  if (!form || !window.WorkbenchData) return () => undefined;

  const el: CollectorElements = {
    form: form as HTMLFormElement,
    platform: requireElement<HTMLSelectElement>('collector-platform'),
    endpoint: requireElement<HTMLInputElement>('collector-endpoint'),
    token: requireElement<HTMLInputElement>('collector-token'),
    pair: requireElement<HTMLButtonElement>('collector-pair'),
    pairNote: requireElement<HTMLElement>('collector-pair-note'),
    cancelPair: requireElement<HTMLButtonElement>('collector-pair-cancel'),
    openAuth: requireElement<HTMLButtonElement>('collector-pair-open'),
    openTop: requireElement<HTMLButtonElement>('collector-open-top'),
    connect: requireElement<HTMLButtonElement>('collector-connect'),
    connection: requireElement<HTMLElement>('collector-connection'),
    account: requireElement<HTMLSelectElement>('collector-account'),
    accountCount: requireElement<HTMLElement>('collector-account-count'),
    legacy: requireElement<HTMLElement>('collector-legacy'),
    legacyAdvanced: requireElement<HTMLElement>('collector-legacy-advanced'),
    categoryGroup: requireElement<HTMLSelectElement>('collector-category-group'),
    search: requireElement<HTMLInputElement>('collector-search'),
    category: requireElement<HTMLSelectElement>('collector-category'),
    keyword: requireElement<HTMLInputElement>('collector-keyword'),
    windowChecks: document.querySelectorAll<HTMLInputElement>('input[name="collector-window"]'),
    enrich: requireElement<HTMLInputElement>('collector-enrich'),
    compare: requireElement<HTMLInputElement>('collector-compare'),
    detailLimit: requireElement<HTMLInputElement>('collector-detail-limit'),
    start: requireElement<HTMLButtonElement>('collector-start'),
    cancel: requireElement<HTMLButtonElement>('collector-cancel'),
    json: requireElement<HTMLButtonElement>('collector-json'),
    csv: requireElement<HTMLButtonElement>('collector-csv'),
    progress: requireElement<HTMLElement>('collector-progress'),
    categoryEmpty: requireElement<HTMLElement>('collector-category-empty'),
    categoryError: requireElement<HTMLElement>('collector-category-error'),
    windowError: requireElement<HTMLElement>('collector-window-error'),
    detailError: requireElement<HTMLElement>('collector-detail-error'),
    enterpriseLoad: requireElement<HTMLButtonElement>('enterprise-load'),
  };

  // 只复用地址与系统；口令/nonce 永远只在本页内存。默认地址只是默认值，不猜实际端口。
  const savedSettings = readConnectionSettings();
  if (savedSettings) {
    el.endpoint.value = savedSettings.endpoint;
  }
  el.platform.value = initialCollectorPlatform(savedSettings?.platform, navigator);
  const desktopDownload = document.getElementById('collector-desktop-download');

  // 开发重挂载/组件重新挂载：同端点与系统的本页内存连接直接复用并重新 health/status 核对，
  // 不要求重填口令，也不自动确认授权；真实页面刷新后内存为空，仍需重新配对。
  function restoreMemoryConnection(): boolean {
    const memory = readCollectorSession();
    const checked = parseEndpoint(el.endpoint.value);
    const origin = checked.ok && checked.origin ? checked.origin : '';
    if (!origin || !sessionMatches(memory, origin, el.platform.value)) return false;
    paired = memory.paired
      ? { origin: memory.endpoint, token: memory.token, platform: memory.platform }
      : null;
    el.token.value = memory.token;
    setStatus(el.connection, '正在按本页内存恢复上次连接…');
    void connect({ fromPairing: true, restored: true });
    return true;
  }

  let connection: CollectorProfile | null = null;
  let unregister: (() => void) | null = null;
  let categories: CategoriesResponse['categories'] = [];
  let accounts: CollectorAccount[] = [];
  let controller: AbortController | null = null;
  let latest: CollectorResult | null = null;
  // 新版店铺区域：一次连接一个 controller，连接变化时整体作废（含迟到响应）。
  let shopController: ShopBrowserController | null = null;
  let unbindShopActions: (() => void) | null = null;
  // 一次新版采集的请求参数：由 bridge.collect 登记，只由唯一 loader 消费一次。
  let pendingShopRequest: ShopBrowserCollectRequest | null = null;
  interface PairSession {
    state: string;
    origin: string;
    platform: CollectorPlatform;
    url: string;
    controller: AbortController;
    deadline: number;
    settled: boolean;
    window: Window | null;
    // 是否已把预留窗口导航到授权页；未导航的空白窗口在结束时必须关掉。
    navigated: boolean;
    pollDisabled: boolean;
  }

  let connectRun = 0;
  let paired: { origin: string; token: string; platform: CollectorPlatform } | null = null;
  // 每次配对递增，拒绝旧 nonce 的迟到轮询/消息；session 持有本轮状态与中止器。
  let pairRun = 0;
  let pairSession: PairSession | null = null;
  let pairPollTimer: number | null = null;
  let pairDeadlineTimer: number | null = null;
  let pairListener: ((event: MessageEvent) => void) | null = null;
  let pairOpenedWindow: Window | null = null;

  const setStatus = (target: HTMLElement, message: string, isError = false): void => {
    target.textContent = message;
    target.dataset.error = String(isError);
  };

  // 旧账号区按「已就绪账号」显隐：节点常驻，整组 hidden/inert，不影响新版店铺区与服务连接设置。
  function setLegacyVisible(visible: boolean): void {
    for (const group of [el.legacy, el.legacyAdvanced]) {
      group.hidden = !visible;
      if (visible) group.removeAttribute('inert');
      else group.setAttribute('inert', '');
    }
    if (visible) return;
    el.start.disabled = true;
    el.account.disabled = true;
    el.categoryGroup.disabled = true;
    el.category.disabled = true;
    el.categoryGroup.value = '';
    el.category.value = '';
    el.categoryEmpty.hidden = true;
    el.categoryError.hidden = true;
    el.windowError.hidden = true;
    el.detailError.hidden = true;
    setStatus(el.progress, '');
  }

  const clearPairing = (): void => {
    if (pairPollTimer !== null) {
      window.clearTimeout(pairPollTimer);
      pairPollTimer = null;
    }
    if (pairDeadlineTimer !== null) {
      window.clearTimeout(pairDeadlineTimer);
      pairDeadlineTimer = null;
    }
    if (pairListener) {
      window.removeEventListener('message', pairListener);
      pairListener = null;
    }
    if (pairSession) {
      const session = pairSession;
      pairSession = null;
      session.controller.abort();
      // 只关掉尚未导航的预留空白窗口；已打开的授权页留给操作者，不能误关也不能泄漏空窗。
      if (session.navigated === false && session.window) {
        try {
          session.window.close();
        } catch {
          // 跨源 close 失败无需处理，窗口本就未导航。
        }
      }
    }
    pairOpenedWindow = null;
  };

  const setPairIdle = (): void => {
    el.pair.disabled = false;
    el.cancelPair.hidden = true;
    el.openAuth.hidden = true;
  };

  async function request<T>(
    profile: CollectorProfile,
    path: string,
    options: {
      signal?: AbortSignal;
      method?: string;
      body?: unknown;
      // 新版 collect 最长等待 30 分钟，沿用同一鉴权通道但不止 30 秒。
      timeoutMs?: number;
      // open/confirm 的响应体未约定：允许空 body，不猜字段。
      allowEmpty?: boolean;
    } = {},
  ): Promise<T> {
    const { signal, method = 'GET', body, timeoutMs, allowEmpty = false } = options;
    const timeout = AbortSignal.timeout(timeoutMs ?? REQUEST_TIMEOUT_MS);
    const requestSignal = signal ? combineSignal(signal, timeout) : timeout;
    let response: Response;
    try {
      response = await fetch(profile.endpoint + path, {
        method,
        signal: requestSignal,
        credentials: 'omit',
        headers: {
          Authorization: `Bearer ${profile.token}`,
          [COLLECTOR_HEADER_CLIENT]: '1',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (timeout.aborted) throw new Error('连接采集服务超时。');
      throw new Error(
        '无法连接采集服务。请确认已在本机启动服务，且当前页面来源已获服务端允许。',
      );
    }
    const data = (await response.json().catch(() => null)) as
      | T
      | { error?: { message?: string } }
      | null;
    if (!response.ok) {
      const envelope = data as { error?: { message?: string } } | null;
      throw new Error(
        envelope?.error?.message || `采集服务返回 HTTP ${response.status}。`,
      );
    }
    if (!data) {
      if (allowEmpty) return undefined as T;
      throw new Error('采集服务响应格式无效。');
    }
    return data as T;
  }

  function currentProfile(): CollectorProfile {
    const checked = parseEndpoint(el.endpoint.value);
    if (!checked.ok || !checked.origin) {
      throw new Error(checked.error || '服务地址无效。');
    }
    const endpoint = checked.origin;
    const platformValue = el.platform.value;
    if (!isCollectorPlatform(platformValue)) {
      throw new Error('请选择 Mac 或 Windows 采集服务。');
    }
    const matchedPair =
      paired && paired.origin === endpoint && paired.platform === platformValue
        ? paired
        : null;
    // 配对结果优先：输入框里残留的旧口令不能顶掉本次配对 token；主动改口令会先清除配对。
    const token = matchedPair ? matchedPair.token : el.token.value.trim();
    if (!token) {
      throw new Error('请填写连接口令，或点「连接本机服务」完成配对。');
    }
    return { endpoint, token, platform: platformValue };
  }

  // 刷新连接保留本页已批准的配对；更改地址、系统或手动口令仍清除配对。
  function resetConnection(preservePair: boolean): void {
    connectRun += 1;
    controller?.abort();
    // 地址/系统/口令变化：新版区域连同在途请求与授权状态一起作废。
    disposeShopBrowser();
    clearPairing();
    if (!preservePair) {
      paired = null;
      // 端点/系统/口令变化即另一条连接：本页内存会话一并作废。
      clearCollectorSession();
    }
    unregister?.();
    unregister = null;
    connection = null;
    accounts = [];
    el.account.replaceChildren(new Option('请先连接服务', ''));
    el.accountCount.textContent = '';
    setLegacyVisible(false);
    el.start.disabled = true;
    el.account.disabled = true;
    el.categoryGroup.disabled = true;
    el.category.disabled = true;
    el.categoryGroup.value = '';
    el.category.value = '';
    categories = [];
  }

  function removeConnection(): void {
    resetConnection(false);
    setStatus(el.connection, '连接已变更，请重新连接。');
  }

  function renderCategories(): void {
    const { choices, selected } = categoryChoices(categories, el.categoryGroup.value, el.search.value, el.category.value);
    el.category.replaceChildren(
      new Option(!el.categoryGroup.value && !el.search.value.trim() ? '请先选一级类目或输入关键词' : '请选择商品类目', ''),
      ...choices.map((item) => new Option(item.label, item.key)),
    );
    el.category.value = selected;
    el.categoryEmpty.hidden = !((el.search.value.trim() || el.categoryGroup.value) && choices.length === 0);
  }

  // 新版店铺区域整块作废：中止在途请求、清轮询、解绑 bridge 动作。
  function disposeShopBrowser(): void {
    shopController?.dispose();
    shopController = null;
    pendingShopRequest = null;
    unbindShopActions?.();
    unbindShopActions = null;
  }

  // 新版区域只认 health.capabilities.shopBrowser.version===1，不等旧类目；
  // 旧账号 ready 仅决定旧操作组显隐，不影响新版授权与采集。
  function initShopBrowser(profile: CollectorProfile, health: HealthResponse): void {
    disposeShopBrowser();
    const supported = health.capabilities?.shopBrowser?.version === 1;
    const shop = createShopBrowserController({
      supported,
      request: <T,>(path: string, options?: ShopBrowserRequestOptions): Promise<T> =>
        request<T>(profile, path, options),
      publish: publishShopBrowserSnapshot,
    });
    shopController = shop;
    unbindShopActions = bindShopBrowserActions({
      setVisible: (visible: boolean) => shop.setVisible(visible),
      open: () => shop.open(),
      refresh: () => shop.refresh(),
      stop: () => shop.stop(),
      confirm: () => shop.confirm(),
      collect: collectFromShop,
      cancelCollect: () => shop.cancelCollect(),
    });
    // 绑定不依赖可见性：面板隐藏时也能拿到真实的连接/能力快照，重新可见时不丢状态。
    publishShopBrowserSnapshot(shop.getSnapshot());
  }

  // bridge.collect：登记一次本次请求，再 await 工作台的唯一载入命令；
  // 实际请求、核对与结果归一都在 controller 内，避免另起一条数据通道。
  async function collectFromShop(input: ShopBrowserCollectRequest): Promise<void> {
    const active = shopController;
    if (!active) throw new Error('新版店铺区域尚未就绪，请重新连接本机服务。');
    if (controller) throw new Error('已有旧版采集任务正在运行，请等待完成或先取消。');
    if (active.isCollecting() || pendingShopRequest) {
      throw new Error('已有采集正在进行，请等待完成。');
    }
    const command = collectionCommand;
    if (!command) throw new Error('工作台尚未就绪，无法载入采集结果；请刷新页面后重试。');
    pendingShopRequest = input;
    try {
      await command();
      // 父页面已走完 load→parse→setData：只有这里才发布已载入。
      active.markImported();
    } catch (error) {
      const outcome = active.getCollectOutcome();
      // controller 已发布采集失败/主动取消时不再覆盖，只补导入阶段的真实原因。
      if (outcome !== 'failed' && outcome !== 'cancelled') {
        active.failImport(
          error instanceof Error && error.message.trim()
            ? error.message
            : '工作台未能载入本次采集结果。',
        );
      }
      throw error;
    } finally {
      pendingShopRequest = null;
    }
  }

  async function connect(
    options: { fromPairing?: boolean; restored?: boolean } = {},
  ): Promise<void> {
    const checked = parseEndpoint(el.endpoint.value);
    const endpoint = checked.ok && checked.origin ? checked.origin : '';
    const platformValue = el.platform.value;
    const fromPairing = options.fromPairing === true;
    const restored = options.restored === true;
    const keepPair =
      fromPairing ||
      restored ||
      (!!endpoint &&
        paired?.origin === endpoint &&
        paired?.platform === platformValue);
    // 刷新/恢复沿用本页已批准的配对；改地址、系统或口令仍清除旧配对与内存会话。
    resetConnection(keepPair);
    const run = connectRun;
    setPairIdle();
    if (!endpoint) {
      setStatus(el.connection, checked.error || '服务地址无效。', true);
      return;
    }
    if (!isCollectorPlatform(platformValue)) {
      setStatus(el.connection, '请选择 Mac 或 Windows 采集服务。', true);
      return;
    }
    // 手动/刷新连接先做无凭据检查：失败留在面板，不发任何带口令请求。
    // 配对回调与内存恢复已经过检查/已有口令，直接用本次 profile 连接，不重复探测。
    let probe: ProbeClassification | null = null;
    if (fromPairing === false && restored === false) {
      setStatus(el.connection, '正在检查本机服务（最长 5 秒，不带口令）…');
      probe = await probeEndpoint(endpoint, platformValue, null);
      if (run !== connectRun) return;
      if (probe.kind === 'failure') {
        setStatus(el.connection, probe.diagnosis.title, true);
        setStatus(el.pairNote, formatDiagnosisLine(probe.diagnosis), true);
        return;
      }
    }
    let stage = '连接本机服务';
    try {
      const profile = currentProfile();
      stage = '店铺信息（带口令）';
      setStatus(el.connection, '正在验证店铺信息…');
      const health = await request<HealthResponse>(profile, '/api/health');
      if (run !== connectRun) return;
      if (health.version !== 1 || health.platform !== profile.platform) {
        const actual = health.platform || '未知系统';
        const expected = profile.platform === 'mac' ? 'Mac' : 'Windows';
        throw new Error(
          `目标服务运行于 ${actual}，与所选 ${expected} 不一致。请核对服务地址与系统选项。`,
        );
      }
      connection = profile;
      // 旧账号只认 ready===true：配置占位名不写入选项、不计数，也不能进入旧采集。
      accounts = health.accounts.filter((account) => account.ready === true);
      writeConnectionSettings({
        endpoint: profile.endpoint,
        platform: profile.platform,
      });
      // 只存本页内存：不落存储、不发服务端；整页刷新需重新配对。
      saveCollectorSession({ profile, paired: paired !== null });
      el.account.replaceChildren(
        ...accounts.map((account) => new Option(account.name, account.id)),
      );
      el.accountCount.textContent = accounts.length ? `（${accounts.length}）` : '';
      el.account.disabled = !accounts.length;
      el.start.disabled = !accounts.length;
      setLegacyVisible(accounts.length > 0);
      const platformLabel = profile.platform === 'mac' ? 'Mac' : 'Windows';
      setStatus(el.connection, `已连接 ${platformLabel}`);
      // 唯一数据 loader：新旧采集都沿 load→WorkbenchSource.load→Engine.parseCSV→setData。
      unregister = window.WorkbenchData?.register({
        version: 1,
        load: loadCollection,
      }) as () => void;
      // 能力就绪即初始化独立新版区域，不等旧类目、不看旧账号 ready。
      initShopBrowser(profile, health);
      // 只有存在可用旧账号才请求旧类目；否则不发请求，也不展示旧类目/采集控件。
      if (accounts.length > 0) {
        stage = '旧账号类目（带口令）';
        try {
          const categoryData = await request<CategoriesResponse>(profile, '/api/categories');
          if (run !== connectRun) return;
          if (!Array.isArray(categoryData.categories)) {
            throw new Error('采集服务未返回类目列表。');
          }
          categories = categoryData.categories;
          el.categoryGroup.replaceChildren(
            new Option('请选择一级类目，或搜索全部类目', ''),
            ...categoryGroups(categories).map((group) => new Option(group.label, group.key)),
          );
          el.categoryGroup.value = '';
          el.categoryGroup.disabled = false;
          el.category.disabled = false;
          el.category.value = '';
          renderCategories();
          el.start.disabled = false;
        } catch (error) {
          if (run !== connectRun) return;
          // 旧类目失败只影响旧账号采集，不能拖垮新版连接与授权状态。
          categories = [];
          el.categoryGroup.replaceChildren(new Option('旧账号类目未加载', ''));
          el.categoryGroup.value = '';
          el.categoryGroup.disabled = true;
          el.category.disabled = true;
          el.category.value = '';
          el.start.disabled = true;
          const message = error instanceof Error ? error.message : '类目加载失败。';
          setStatus(el.connection, `已连接但旧账号类目加载失败：${message}`, true);
          setStatus(
            el.progress,
            `旧账号采集暂不可用：${message} 罗盘店铺区域不受影响，可重新连接重试。`,
            true,
          );
        }
      }
      const notices = accounts.flatMap((account) => account.notices ?? []);
      if (notices.length) setStatus(el.progress, notices.join(' '));
      else if (accounts.length > 0) {
        setStatus(el.progress, '服务已就绪。旧账号可选择类目采集；罗盘店铺请在上方区域授权。');
      }
      if (restored) {
        setStatus(
          el.pairNote,
          '已按本页内存恢复上次连接（口令仅在本页内存，不落盘）；服务状态与店铺授权已重新核对，仍需手动确认店铺。',
        );
      } else {
        setStatus(el.pairNote, paired ? '已配对并连接本机服务，口令仅保存在本页内存。' : '已使用手动口令连接本机服务。');
      }
    } catch (error) {
      if (run === connectRun) {
        const message = error instanceof Error ? error.message : '连接失败。';
        setStatus(el.connection, message, true);
        const hint = paired
          ? `配对已成功，但${stage}失败；可重新点「连接本机服务」或刷新重试，并核对地址/端口、来源白名单与本机服务日志。`
          : probe?.kind === 'pairing-required'
            ? '本机服务可达，但当前页面尚未获授权：点「连接本机服务」完成配对，或在高级设置填写连接口令。'
            : '';
        setStatus(el.pairNote, `${hint}${message}`, true);
      }
    } finally {
      // 新 run 已接管时，旧 run 的收尾不得重置按钮状态。
      if (run === connectRun) setPairIdle();
    }
  }

  // 两条通道（postMessage / 轮询）只允许完成一次；run 拒绝旧 nonce 的迟到结果。
  function finishPairing(message: PairMessage, run: number): void {
    if (run !== pairRun || !pairSession || pairSession.settled) return;
    pairSession.settled = true;
    clearPairing();
    paired = {
      origin: message.endpoint,
      token: message.token,
      platform: message.platform,
    };
    el.platform.value = message.platform;
    el.endpoint.value = message.endpoint;
    setStatus(
      el.pairNote,
      `已与${message.platform === 'mac' ? ' Mac' : ' Windows'}本机服务配对，连接口令仅保存在本页内存，正在连接…`,
    );
    setPairIdle();
    // fromPairing 保留刚写入的内存 token，沿原 health→accounts→categories 加载。
    void connect({ fromPairing: true });
  }

  function endPairingWait(run: number, message: string, isError: boolean): void {
    if (run !== pairRun || !pairSession || pairSession.settled) return;
    pairSession.settled = true;
    clearPairing();
    setStatus(el.pairNote, message, isError);
    setPairIdle();
  }

  function schedulePairPoll(run: number): void {
    pairPollTimer = window.setTimeout(() => {
      void pollPairStatus(run);
    }, PAIR_POLL_INTERVAL_MS);
  }

  // opener 无关通道：轮询本机 /pair/status，不带 Bearer，仅带客户端标识头，单次 5 秒上限。
  async function pollPairStatus(run: number): Promise<void> {
    pairPollTimer = null;
    const session = pairSession;
    if (run !== pairRun || !session || session.settled || session.pollDisabled) return;
    if (Date.now() >= session.deadline) {
      endPairingWait(run, '配对超时（180 秒），请重试，或改用手动口令连接。', true);
      return;
    }
    const url = `${session.origin}/pair/status?origin=${encodeURIComponent(
      location.origin,
    )}&state=${encodeURIComponent(session.state)}`;
    const attempt = await fetchTimed(
      url,
      {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        headers: { [COLLECTOR_HEADER_CLIENT]: '1' },
      },
      PAIR_POLL_REQUEST_TIMEOUT_MS,
      session.controller.signal,
    );
    if (run !== pairRun || !pairSession || pairSession.settled) return;
    const response = attempt.response;
    if (!response) {
      if (session.controller.signal.aborted) return;
      if (Date.now() >= session.deadline) {
        endPairingWait(
          run,
          '无法连接本机采集服务（单次请求 5 秒内无响应），请确认服务仍在运行，或改用手动口令连接。',
          true,
        );
        return;
      }
      schedulePairPoll(run);
      return;
    }

    const data = attempt.body as PairStatusBody | null;
    if (response.status === 404) {
      // 旧服务没有 /pair/status：只停轮询，保留 postMessage 与总超时，旧授权窗口仍可完成。
      session.pollDisabled = true;
      setStatus(
        el.pairNote,
        '当前本机服务版本较旧，不支持免弹窗状态回传（/pair/status 返回 404）。请在已打开的授权页点击「连接本机服务」，工作台仍能收到授权结果；若授权窗口已关闭，可点「打开本机授权页」重试，或手动填写连接口令。',
      );
      return;
    }

    if (run !== pairRun || !pairSession || pairSession.settled) return;
    if (response.status !== 200) {
      const classified = classifyProbeResponse(
        response.status,
        data,
        session.platform,
        '/pair/status',
      );
      if (classified.kind === 'failure') {
        endPairingWait(
          run,
          `HTTP ${response.status}：${formatDiagnosisLine(classified.diagnosis)}`,
          true,
        );
        return;
      }
      schedulePairPoll(run);
      return;
    }
    const status = data?.status;
    if (!isPairPollStatus(status)) {
      schedulePairPoll(run);
      return;
    }

    if (status === 'approved') {
      const validation = validatePairMessage(data, {
        origin: session.origin,
        state: session.state,
      });
      if (!validation.ok || !validation.message) {
        endPairingWait(run, validation.reason || '配对结果校验失败，已拒绝。', true);
        return;
      }
      finishPairing(validation.message, run);
      return;
    }
    if (status === 'cancelled') {
      endPairingWait(run, '本机授权已取消，可重新点「连接本机服务」，或改用手动口令连接。', false);
      return;
    }
    if (status === 'expired') {
      endPairingWait(run, '配对已过期，请重新点「连接本机服务」生成新的授权。', true);
      return;
    }
    if (status === 'consumed') {
      endPairingWait(run, '配对结果已被领取，请勿重复使用；请重新连接生成新的授权。', true);
      return;
    }
    if (Date.now() >= session.deadline) {
      endPairingWait(run, '配对超时（180 秒），请重试，或改用手动口令连接。', true);
      return;
    }
    schedulePairPoll(run);
  }

  // 同步点击手势内预留空白窗口；预检失败直接关掉，不提前请求 /pair。
  function reserveAuthWindow(): Window | null {
    try {
      return window.open('about:blank', '_blank');
    } catch {
      return null;
    }
  }

  // 独立总超时：与轮询间隔、单次请求超时分离，旧服务停轮询后仍然按 180 秒结束。
  function armPairDeadline(run: number): void {
    pairDeadlineTimer = window.setTimeout(() => {
      pairDeadlineTimer = null;
      if (run !== pairRun || !pairSession || pairSession.settled) return;
      endPairingWait(run, '配对超时（180 秒），请重试，或改用手动口令连接。', true);
    }, PAIR_POLL_TIMEOUT_MS);
  }

  async function beginPairing(run: number): Promise<void> {
    const session = pairSession;
    if (run !== pairRun || !session) return;
    const probe = await probeEndpoint(
      session.origin,
      session.platform,
      session.controller.signal,
    );
    if (run !== pairRun || !pairSession || pairSession.settled) return;
    if (probe.kind === 'failure') {
      // 预检失败：关掉预留窗口、留在面板，不导航授权页也不开始 180 秒等待。
      endPairingWait(
        run,
        `${formatDiagnosisLine(probe.diagnosis)} 本次未打开授权页，也没有开始授权等待。`,
        true,
      );
      return;
    }
    // 仅授权导航复用已打开的 WindowProxy.location；业务页面导航不走这条路径。
    const target = session.window;
    if (target && target.closed === false) {
      try {
        target.location.href = session.url;
        session.navigated = true;
      } catch {
        session.navigated = false;
      }
    }
    setStatus(
      el.pairNote,
      session.navigated
        ? '已通过本机服务检查，请在授权窗口点击「连接本机服务」允许本页面。等待授权最长 180 秒。'
        : '已通过本机服务检查，但未能确认授权窗口已打开。请点「打开本机授权页」；工作台会继续等待授权结果（最长 180 秒）。',
    );
    armPairDeadline(run);
    schedulePairPoll(run);
  }

  function startPairing(): void {
    const checked = parseEndpoint(el.endpoint.value);
    if (!checked.ok || !checked.origin) {
      setStatus(el.pairNote, checked.error || '服务地址无效。', true);
      return;
    }
    const platformValue = el.platform.value;
    if (!isCollectorPlatform(platformValue)) {
      setStatus(el.pairNote, '请选择 Mac 或 Windows 采集服务。', true);
      return;
    }
    const origin = checked.origin;
    const state = randomPairState();
    const run = pairRun + 1;
    pairRun = run;
    clearPairing();
    // 主动重新配对就是新连接身份：旧内存会话随新配对替换。
    clearCollectorSession();
    const reserved = reserveAuthWindow();
    pairOpenedWindow = reserved;
    pairSession = {
      state,
      origin,
      platform: platformValue,
      url: `${origin}/pair?origin=${encodeURIComponent(
        location.origin,
      )}&state=${encodeURIComponent(state)}`,
      controller: new AbortController(),
      deadline: Date.now() + PAIR_POLL_TIMEOUT_MS,
      settled: false,
      window: reserved,
      navigated: false,
      pollDisabled: false,
    };

    el.openAuth.hidden = false;
    el.cancelPair.hidden = false;
    el.pair.disabled = true;
    setStatus(
      el.pairNote,
      '正在检查本机服务（最长 5 秒，不带口令、不带 cookie）…',
    );

    // 通道一：postMessage。必须能核对到所打开窗口的句柄，否则拒收，不放宽来源校验。
    pairListener = (event: MessageEvent) => {
      if (run !== pairRun || !pairSession || pairSession.settled) return;
      if (!pairOpenedWindow) {
        setStatus(
          el.pairNote,
          '收到的授权消息没有可核对的授权窗口句柄，已拒绝。请点「打开本机授权页」重新授权。',
          true,
        );
        return;
      }
      if (event.source !== pairOpenedWindow) return;
      if (event.origin !== origin) {
        setStatus(el.pairNote, '收到未知来源的配对消息，已拒绝。', true);
        return;
      }
      const validation = validatePairMessage(event.data, { origin, state });
      if (!validation.ok || !validation.message) {
        setStatus(el.pairNote, validation.reason || '配对消息校验失败，已拒绝。', true);
        return;
      }
      finishPairing(validation.message, run);
    };
    window.addEventListener('message', pairListener);

    // 预检通过后才导航授权页、才启动 180 秒等待与轮询。
    void beginPairing(run);
  }

  function readOptions(): JobOptions {
    const category = el.category.value;
    const windows = [...el.windowChecks]
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => checkbox.value)
      .filter(isCollectorWindow);
    if (!category || !categories.some(item => item.key === category)) throw new Error('请明确选择一个有效的商品类目。');
    if (!windows.length) throw new Error('请至少选择一个统计窗口。');
    const detailLimit = clampDetailLimit(Number(el.detailLimit.value));
    if (detailLimit > COLLECTOR_MAX_DETAIL) throw new Error(`详情补采最多 ${COLLECTOR_MAX_DETAIL} 个商品。`);
    return {
      accountId: el.account.value,
      categoryKeys: [category],
      windows,
      ...automaticCollectionRange(),
      keyword: el.keyword.value.trim(),
      enrich: el.enrich.checked,
      compare: el.compare.checked,
      detailLimit,
    };
  }

  type PreflightOk = { ok: true; options: JobOptions };
  type PreflightFail = {
    ok: false;
    message: string;
    errorEl: HTMLElement | null;
    control: HTMLElement | null;
  };
  type PreflightResult = PreflightOk | PreflightFail;

  const clearFieldErrors = (): void => {
    const pairs: Array<[HTMLElement, HTMLElement]> = [
      [el.categoryError, el.category],
      [el.windowError, el.windowChecks[0]],
      [el.detailError, el.detailLimit],
    ];
    for (const [errorEl, control] of pairs) {
      errorEl.hidden = true;
      errorEl.textContent = '';
      errorEl.dataset.error = 'false';
      control.removeAttribute('aria-invalid');
    }
  };

  const showFieldError = (
    errorEl: HTMLElement,
    control: HTMLElement,
    message: string,
  ): void => {
    errorEl.textContent = message;
    errorEl.hidden = false;
    errorEl.dataset.error = 'true';
    control.setAttribute('aria-invalid', 'true');
  };

  const preflightFail = (
    message: string,
    errorEl: HTMLElement | null,
    control: HTMLElement | null,
  ): PreflightFail => ({ ok: false, message, errorEl, control });

  // 统一前置校验：连接 → 商品类目/窗口/补采上限；采集范围由内部默认控制。
  // 任一步失败都返回具体中文原因与应聚焦字段，不发起 POST、不覆盖工作台数据。
  function validateCollectInputs(): PreflightResult {
    if (!connection) {
      return preflightFail('请先连接采集服务并确认店铺授权就绪，再开始采集。', null, null);
    }
    // 旧账号必须真实 ready：只从可用账号集合里选，占位名不得进入旧采集。
    const selectedAccount = accounts.find((account) => account.id === el.account.value);
    if (!selectedAccount || selectedAccount.ready !== true) {
      return preflightFail(
        '所选店铺尚未完成配置授权，旧版采集不可用；请选择已就绪店铺，或在新版罗盘店铺区域授权后采集。',
        null,
        el.account,
      );
    }
    if (!el.detailLimit.checkValidity()) {
      return preflightFail('最多补采商品数需为 0–200 的整数。', el.detailError, el.detailLimit);
    }
    let options: JobOptions;
    try {
      options = readOptions();
    } catch (error) {
      const message: string = error instanceof Error ? error.message : '采集条件无效，请检查后重试。';
      if (!el.category.value || message.includes('商品类目')) {
        return preflightFail(
          '请在“商品类目”中明确选择一个类目；输入搜索词后仍需选择。',
          el.categoryError,
          el.category,
        );
      }
      const hasWindow: boolean = [...el.windowChecks].some(
        (checkbox: HTMLInputElement) => checkbox.checked,
      );
      if (!hasWindow) {
        return preflightFail('请至少选择一个统计窗口。', el.windowError, el.windowChecks[0]);
      }
      if (message.includes('详情') || message.includes('补采')) {
        return preflightFail(message, el.detailError, el.detailLimit);
      }
      return preflightFail(message, null, null);
    }
    return { ok: true, options };
  }

  // 按钮附近实时区给具体原因，并把错误落到对应字段、聚焦该字段。
  const reportPreflight = (result: PreflightFail): void => {
    setStatus(el.progress, result.message, true);
    if (result.errorEl && result.control) {
      showFieldError(result.errorEl, result.control, result.message);
      result.control.focus();
      return;
    }
    if (result.control) result.control.focus();
    else el.start.focus();
  };

  async function loadCollection({
    signal,
  }: {
    signal?: AbortSignal;
  }): Promise<{ name: string; csv: string; collection: CollectionSource }> {
    const shopRequest = pendingShopRequest;
    if (shopRequest) {
      // 只消费一次：新版采集不读旧账号/类目表单，也不修改旧采集参数。
      pendingShopRequest = null;
      const active = shopController;
      if (!active) throw new Error('新版店铺区域尚未就绪，请重新连接本机服务。');
      if (controller) throw new Error('已有旧版采集任务正在运行，请等待完成或先取消。');
      return active.runCollect(shopRequest, signal);
    }
    if (shopController?.isCollecting()) {
      throw new Error('新版店铺采集正在进行，请等待完成。');
    }
    if (!connection) throw new Error('请先连接采集服务。');
    if (controller) throw new Error('已有采集任务正在运行。');
    const preflight = validateCollectInputs();
    if (preflight.ok === false) {
      reportPreflight(preflight);
      throw new Error(preflight.message);
    }
    const profile = connection;
    const selected = preflight.options;
    const selectedCategory = categories.find(item => item.key === selected.categoryKeys[0])!;
    const local = new AbortController();
    controller = local;
    const combined = signal ? combineSignal(signal, local.signal) : local.signal;
    let jobId: string | null = null;
    el.start.disabled = true;
    el.cancel.hidden = false;
    el.connect.disabled = true;
    el.form.setAttribute('aria-busy', 'true');
    latest = null;
    el.csv.disabled = true;
    el.json.disabled = true;
    setStatus(el.progress, '正在创建采集任务…');
    try {
      const job = await request<{ id: string }>(profile, '/api/jobs', {
        method: 'POST',
        body: selected,
      });
      jobId = job.id;
      combined.throwIfAborted();
      const deadline = Date.now() + JOB_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const state = await request<JobStateResponse>(
          profile,
          `/api/jobs/${encodeURIComponent(jobId)}`,
          { signal: combined },
        );
        const progress = state.progress ?? {};
        const progressText =
          progress.phase === 'details'
            ? `补采详情 ${progress.detailIndex ?? 0}/${progress.detailTotal ?? 0} · ${progress.name ?? ''}`
            : `${progress.category ?? selectedCategory.label} · ${isCollectorWindow(progress.window ?? '') ? WINDOW_LABELS[progress.window as keyof typeof WINDOW_LABELS] : '正在读取榜单'}`;
        setStatus(
          el.progress,
          `${progressText} · 已采 ${progress.products ?? 0} 款`,
        );
        if (state.state === 'completed') {
          const result = await request<CollectorResult>(
            profile,
            `/api/jobs/${encodeURIComponent(jobId)}/result`,
            { signal: combined },
          );
          combined.throwIfAborted();
          if (!result.products?.length) {
            throw new Error('本轮采集没有可用商品，已保留工作台原数据。');
          }
          if (result.metadata?.complete === false) throw new Error('本轮结果未完整完成，已保留工作台原数据。');
          result.csv = fillMissingCollectionCategory(completeCollectorCsv(result), selectedCategory.label);
          latest = result;
          el.csv.disabled = false;
          el.json.disabled = false;
          const scopeNote = collectionScopeNote(result.metadata);
          const warnings = result.metadata?.warnings ?? [];
          setStatus(
            el.progress,
            `已采集 ${result.products.length} 款。${scopeNote}${
              warnings.length ? ` ${warnings.length} 项提示：${warnings.slice(0, 2).join(' ')}` : ''
            } 7 天指标按区间保留，估计成交均价不作为精确客单价筛选。`,
          );
          return {
            name: `${result.name}${result.metadata?.bounded ? '（部分范围）' : ''}`,
            csv: result.csv,
            collection: {
              source: 'compass',
              categoryKey: selectedCategory.key,
              categoryLabel: selectedCategory.label,
              windows: [...selected.windows],
              date: typeof result.metadata?.date === 'string' ? result.metadata.date : '',
              finishedAt: typeof result.metadata?.finishedAt === 'string' ? result.metadata.finishedAt : '',
              scopeNote,
            },
          };
        }
        if (state.state === 'failed' || state.state === 'cancelled') {
          if ((state.collected ?? 0) > 0) {
            latest = await request<CollectorResult>(
              profile,
              `/api/jobs/${encodeURIComponent(jobId)}/result`,
              { signal: combined },
            );
            el.json.disabled = false;
            el.csv.disabled = false;
          }
          throw new Error(state.error?.message || '采集已停止。');
        }
        await pause(POLL_INTERVAL_MS, combined);
      }
      throw new Error('采集超过 30 分钟，已停止；请缩小范围后重试。');
    } catch (error) {
      if (jobId) {
        await request(profile, `/api/jobs/${encodeURIComponent(jobId)}`, {
          method: 'DELETE',
        }).catch(() => undefined);
      }
      const aborted = combined.aborted;
      const partialNote =
        latest?.metadata?.complete === false
          ? ` 可下载中止前的 ${latest.products.length} 款部分结果。`
          : '';
      setStatus(
        el.progress,
        `${aborted ? '已取消采集。' : error instanceof Error ? error.message : '采集失败。'} 工作台原数据已保留。${partialNote}`,
        !aborted,
      );
      if (aborted) throw new DOMException('已取消采集。', 'AbortError');
      throw error;
    } finally {
      // 只有仍是当前请求时才恢复按钮，旧请求不得解锁新请求。
      if (controller === local) {
        controller = null;
        el.start.disabled = !connection;
        el.cancel.hidden = true;
        el.connect.disabled = false;
        el.form.setAttribute('aria-busy', 'false');
      }
    }
  }

  function download(format: 'csv' | 'json'): void {
    if (!latest) return;
    const text =
      format === 'csv' ? latest.csv : JSON.stringify(latest, null, 2);
    const url = URL.createObjectURL(
      new Blob([text], {
        type:
          format === 'csv'
            ? 'text/csv;charset=utf-8'
            : 'application/json;charset=utf-8',
      }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `罗盘采集-${latest.metadata?.date ?? 'result'}.${format}`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const persistConnectionSettings = (): void => {
    const checked = parseEndpoint(el.endpoint.value);
    const platformValue = el.platform.value;
    if (!checked.ok || !checked.origin || !isCollectorPlatform(platformValue)) return;
    writeConnectionSettings({ endpoint: checked.origin, platform: platformValue });
  };
  // 平台切换清旧配对与连接，但不复位地址：地址由操作者配置并可复用。
  const onPlatformChange = (): void => {
    removeConnection();
    persistConnectionSettings();
  };
  const onEndpointInput = (): void => removeConnection();
  const onEndpointChange = (): void => persistConnectionSettings();
  const onTokenInput = (): void => removeConnection();
  const onSearchInput = (): void => renderCategories();
  const onCategoryGroupChange = (): void => { el.category.value = ''; renderCategories(); };
  const onConnectClick = (): void => {
    void connect();
  };
  const onPairClick = (): void => startPairing();
  const onDesktopDownloadClick = (): void => {
    const platformValue: string = el.platform.value;
    if (!isCollectorPlatform(platformValue)) return;
    window.open(COLLECTOR_DESKTOP_DOWNLOADS[platformValue], '_blank', 'noopener,noreferrer');
  };
  const onCancelPairClick = (): void => {
    endPairingWait(pairRun, '已取消本机配对，可重新连接或改用手动口令连接。', false);
  };
  // 备用入口：在用户手势内用同一授权 URL 重开；旧服务靠 opener.postMessage 回传，不能加 noopener。
  const onOpenAuthClick = (): void => {
    const session = pairSession;
    if (!session || session.settled) return;
    let opened: Window | null = null;
    try {
      opened = window.open(session.url, '_blank');
    } catch {
      setStatus(el.pairNote, '无法打开本机授权页，请确认浏览器未拦截弹窗，或改用手动口令连接。', true);
      return;
    }
    if (opened) {
      // 有句柄就继续用句柄核对消息来源。
      pairOpenedWindow = opened;
      session.window = opened;
      session.navigated = true;
    }
    setStatus(
      el.pairNote,
      opened
        ? '已再次打开本机授权页，请在该窗口点击「连接本机服务」；工作台会继续接收授权结果。'
        : '浏览器可能拦截了新窗口：请允许本站弹出窗口后重试，或改用手动口令连接。',
    );
  };
  // 顶层恢复：只解决浏览器/iframe 权限，不启动服务，也不带口令。
  const onOpenTopClick = (): void => {
    const href = location.href || location.origin;
    try {
      window.open(href, '_blank', 'noopener');
      setStatus(
        el.pairNote,
        '已在独立的新标签打开当前工作台（链接就是当前地址，不含口令）。独立预览只解除页面嵌入/iframe 限制，不保证消除端口未启动、来源未授权、浏览器本地网络权限或弹窗拦截。',
      );
    } catch {
      setStatus(el.pairNote, '无法打开顶层窗口，请确认浏览器未拦截弹窗。', true);
    }
  };
  const onFormSubmit = (event: Event): void => {
    event.preventDefault();
    clearFieldErrors();
    if (controller) {
      setStatus(el.progress, '已有采集任务正在运行，请等待完成或先取消。', true);
      return;
    }
    const preflight = validateCollectInputs();
    if (preflight.ok === false) {
      reportPreflight(preflight);
      return;
    }
    el.enterpriseLoad.click();
  };
  const onCancelClick = (): void => controller?.abort();
  const onJsonClick = (): void => download('json');
  const onCsvClick = (): void => download('csv');

  desktopDownload?.addEventListener('click', onDesktopDownloadClick);
  el.platform.addEventListener('change', onPlatformChange);
  el.endpoint.addEventListener('input', onEndpointInput);
  el.endpoint.addEventListener('change', onEndpointChange);
  el.token.addEventListener('input', onTokenInput);
  el.search.addEventListener('input', onSearchInput);
  el.categoryGroup.addEventListener('change', onCategoryGroupChange);
  el.connect.addEventListener('click', onConnectClick);
  el.pair.addEventListener('click', onPairClick);
  el.cancelPair.addEventListener('click', onCancelPairClick);
  el.openAuth.addEventListener('click', onOpenAuthClick);
  el.openTop.addEventListener('click', onOpenTopClick);
  el.form.addEventListener('submit', onFormSubmit);
  el.cancel.addEventListener('click', onCancelClick);
  el.json.addEventListener('click', onJsonClick);
  el.csv.addEventListener('click', onCsvClick);

  // 所有静态绑定就绪后再尝试恢复本页内存连接（connect 内部会引用上方的 const 与监听状态）。
  restoreMemoryConnection();

  return () => {
    clearPairing();
    controller?.abort();
    unregister?.();
    disposeShopBrowser();
    desktopDownload?.removeEventListener('click', onDesktopDownloadClick);
    el.platform.removeEventListener('change', onPlatformChange);
    el.endpoint.removeEventListener('input', onEndpointInput);
    el.endpoint.removeEventListener('change', onEndpointChange);
    el.token.removeEventListener('input', onTokenInput);
    el.search.removeEventListener('input', onSearchInput);
    el.categoryGroup.removeEventListener('change', onCategoryGroupChange);
    el.connect.removeEventListener('click', onConnectClick);
    el.pair.removeEventListener('click', onPairClick);
    el.cancelPair.removeEventListener('click', onCancelPairClick);
    el.openAuth.removeEventListener('click', onOpenAuthClick);
    el.openTop.removeEventListener('click', onOpenTopClick);
    el.form.removeEventListener('submit', onFormSubmit);
    el.cancel.removeEventListener('click', onCancelClick);
    el.json.removeEventListener('click', onJsonClick);
    el.csv.removeEventListener('click', onCsvClick);
  };
}
