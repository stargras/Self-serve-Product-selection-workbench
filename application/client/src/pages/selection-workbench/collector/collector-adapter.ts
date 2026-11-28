import { completeCollectorCsv } from './collector-csv.ts';
import {
  COLLECTOR_DEFAULT_ENDPOINT,
  COLLECTOR_HEADER_CLIENT,
  COLLECTOR_MAX_DETAIL,
  COLLECTOR_MAX_PAGE,
  COLLECTOR_MIN_PAGE,
  COLLECTOR_POTENTIAL_START_PAGE,
  JOB_TIMEOUT_MS,
  PAIR_POLL_INTERVAL_MS,
  PAIR_POLL_TIMEOUT_MS,
  POLL_INTERVAL_MS,
  REQUEST_TIMEOUT_MS,
  clampDetailLimit,
  clampPage,
  isPairPollStatus,
  isCollectorPlatform,
  isCollectorWindow,
  parseEndpoint,
  randomPairState,
  serviceSupportsStartPage,
  validatePageRange,
  validatePairMessage,
  type CategoriesResponse,
  type CollectorPlatform,
  type CollectorProfile,
  type CollectorResult,
  type HealthResponse,
  type JobOptions,
  type JobStateResponse,
  type PairMessage,
  type PairStatusResponse,
} from './collector-types';

interface CollectorElements {
  form: HTMLFormElement;
  platform: HTMLSelectElement;
  endpoint: HTMLInputElement;
  token: HTMLInputElement;
  pair: HTMLButtonElement;
  pairNote: HTMLElement;
  cancelPair: HTMLButtonElement;
  openAuth: HTMLButtonElement;
  connect: HTMLButtonElement;
  connection: HTMLElement;
  account: HTMLSelectElement;
  search: HTMLInputElement;
  category: HTMLSelectElement;
  keyword: HTMLInputElement;
  pageStart: HTMLInputElement;
  pageEnd: HTMLInputElement;
  quickPotential: HTMLButtonElement;
  quickFull: HTMLButtonElement;
  pageNote: HTMLElement;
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
  pageError: HTMLElement;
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
    connect: requireElement<HTMLButtonElement>('collector-connect'),
    connection: requireElement<HTMLElement>('collector-connection'),
    account: requireElement<HTMLSelectElement>('collector-account'),
    search: requireElement<HTMLInputElement>('collector-search'),
    category: requireElement<HTMLSelectElement>('collector-category'),
    keyword: requireElement<HTMLInputElement>('collector-keyword'),
    pageStart: requireElement<HTMLInputElement>('collector-page-start'),
    pageEnd: requireElement<HTMLInputElement>('collector-page-end'),
    quickPotential: requireElement<HTMLButtonElement>('collector-quick-potential'),
    quickFull: requireElement<HTMLButtonElement>('collector-quick-full'),
    pageNote: requireElement<HTMLElement>('collector-page-note'),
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
    pageError: requireElement<HTMLElement>('collector-page-error'),
    detailError: requireElement<HTMLElement>('collector-detail-error'),
    enterpriseLoad: requireElement<HTMLButtonElement>('enterprise-load'),
  };

  let connection: CollectorProfile | null = null;
  let unregister: (() => void) | null = null;
  let categories: CategoriesResponse['categories'] = [];
  let controller: AbortController | null = null;
  let latest: CollectorResult | null = null;
  interface PairSession {
    state: string;
    origin: string;
    url: string;
    controller: AbortController;
    deadline: number;
    settled: boolean;
  }

  let connectRun = 0;
  let paired: { origin: string; token: string; platform: CollectorPlatform } | null = null;
  // 每次配对递增，拒绝旧 nonce 的迟到轮询/消息；session 持有本轮状态与中止器。
  let pairRun = 0;
  let pairSession: PairSession | null = null;
  let pairPollTimer: number | null = null;
  let pairListener: ((event: MessageEvent) => void) | null = null;
  let pairOpenedWindow: Window | null = null;
  // 运行时保存所连服务的 health 能力；旧服务无 capabilities 时起始页>1 被拦截。
  let serverHealth: HealthResponse | null = null;

  const setStatus = (target: HTMLElement, message: string, isError = false): void => {
    target.textContent = message;
    target.dataset.error = String(isError);
  };

  const clearPairing = (): void => {
    if (pairPollTimer !== null) {
      window.clearTimeout(pairPollTimer);
      pairPollTimer = null;
    }
    if (pairListener) {
      window.removeEventListener('message', pairListener);
      pairListener = null;
    }
    if (pairSession) {
      pairSession.controller.abort();
      pairSession = null;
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
    options: { signal?: AbortSignal; method?: string; body?: unknown } = {},
  ): Promise<T> {
    const { signal, method = 'GET', body } = options;
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const requestSignal = signal ? combineSignal(signal, timeout) : timeout;
    let response: Response;
    try {
      response = await fetch(profile.endpoint + path, {
        method,
        signal: requestSignal,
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
    if (!data) throw new Error('采集服务响应格式无效。');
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
    const manualToken = el.token.value.trim();
    const token =
      manualToken || (paired && paired.origin === endpoint ? paired.token : '');
    if (!token) {
      throw new Error('请填写连接口令，或点「连接本机服务」完成配对。');
    }
    return { endpoint, token, platform: platformValue };
  }

  // 刷新连接保留本页已批准的配对；更改地址、系统或手动口令仍清除配对。
  function resetConnection(preservePair: boolean): void {
    connectRun += 1;
    controller?.abort();
    clearPairing();
    if (!preservePair) paired = null;
    serverHealth = null;
    unregister?.();
    unregister = null;
    connection = null;
    el.start.disabled = true;
    el.account.disabled = true;
    el.category.disabled = true;
  }

  function removeConnection(): void {
    resetConnection(false);
    setStatus(el.connection, '连接已变更，请重新连接。');
  }

  function renderCategories(): void {
    const previous = el.category.value;
    const query = el.search.value.trim();
    const filtered = categories.filter((item) => item.label.includes(query));
    const shown = filtered.slice(0, 250);
    const retained = categories.find((item) => item.key === previous);
    if (retained && !shown.includes(retained)) shown.unshift(retained);
    el.category.replaceChildren(
      new Option(
        filtered.length > 250
          ? '请输入关键词缩小范围（当前显示前 250 类）'
          : '请选择采集类目',
        '',
      ),
      ...shown.map((item) => new Option(item.label, item.key)),
    );
    if (retained) el.category.value = retained.key;
    const hasQuery: boolean = el.search.value.trim().length > 0;
    el.categoryEmpty.hidden = !(hasQuery && filtered.length === 0);
  }

  async function connect(options: { fromPairing?: boolean } = {}): Promise<void> {
    resetConnection(options.fromPairing === true || (paired?.origin === el.endpoint.value.trim() && paired?.platform === el.platform.value));
    const run = connectRun;
    setStatus(el.connection, '正在连接…');
    try {
      const profile = currentProfile();
      const health = await request<HealthResponse>(profile, '/api/health');
      if (run !== connectRun) return;
      serverHealth = health;
      if (health.version !== 1 || health.platform !== profile.platform) {
        const actual = health.platform || '未知系统';
        const expected = profile.platform === 'mac' ? 'Mac' : 'Windows';
        throw new Error(
          `目标服务运行于 ${actual}，与所选 ${expected} 不一致。请核对服务地址与系统选项。`,
        );
      }
      const categoryData = await request<CategoriesResponse>(
        profile,
        '/api/categories',
      );
      if (run !== connectRun) return;
      if (!Array.isArray(categoryData.categories)) {
        throw new Error('采集服务未返回类目列表。');
      }
      categories = categoryData.categories;
      connection = profile;
      el.account.replaceChildren(
        ...health.accounts.map(
          (account) =>
            new Option(
              `${account.name}${account.ready ? '' : '（待配置授权）'}`,
              account.id,
            ),
        ),
      );
      el.account.disabled = !health.accounts.length;
      el.category.disabled = false;
      renderCategories();
      const notices = health.accounts.flatMap((account) => account.notices ?? []);
      setStatus(
        el.connection,
        `已连接 ${profile.platform === 'mac' ? 'Mac' : 'Windows'} · ${health.accounts.length} 个店铺${
          notices.length ? ' · 授权待配置' : ''
        }`,
      );
      setStatus(
        el.progress,
        notices.length
          ? notices.join(' ')
          : '服务已就绪。请选择采集类目，再采集并载入工作台。',
      );
      unregister = window.WorkbenchData?.register({
        version: 1,
        load: loadCollection,
      }) as () => void;
      el.start.disabled = !health.accounts.length;
      setStatus(el.pairNote, paired ? '已配对并连接本机服务，口令仅保存在本页内存。' : '已使用手动口令连接本机服务。');
      setStatus(el.pageNote, serviceSupportsStartPage(health, COLLECTOR_POTENTIAL_START_PAGE)
        ? `服务支持第 ${COLLECTOR_MIN_PAGE}–${COLLECTOR_MAX_PAGE} 页范围采集；当前按所填范围取数，不代表全榜。`
        : '当前服务仅支持从第 1 页开始采集；使用其他起始页需升级本机服务。');
    } catch (error) {
      if (run === connectRun) {
        setStatus(el.connection, error instanceof Error ? error.message : '连接失败。', true);
        setStatus(el.pairNote, paired ? '配对已完成，但服务连接失败；可点击连接／刷新服务重试。' : '尚未连接本机服务。', true);
      }
    } finally {
      setPairIdle();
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

  // opener 无关通道：轮询本机 /pair/status，不带 Bearer，仅带客户端标识头。
  async function pollPairStatus(run: number): Promise<void> {
    if (run !== pairRun || !pairSession || pairSession.settled) return;
    const session = pairSession;
    if (Date.now() >= session.deadline) {
      endPairingWait(run, '配对超时（180 秒），请重试，或改用手动口令连接。', true);
      return;
    }
    const url = `${session.origin}/pair/status?origin=${encodeURIComponent(
      location.origin,
    )}&state=${encodeURIComponent(session.state)}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        signal: session.controller.signal,
        headers: { [COLLECTOR_HEADER_CLIENT]: '1' },
      });
    } catch {
      if (run !== pairRun || !pairSession || pairSession.settled) return;
      if (session.controller.signal.aborted) return;
      if (Date.now() >= session.deadline) {
        endPairingWait(
          run,
          '无法连接本机采集服务，请确认服务已启动且当前来源已获允许，或改用手动口令连接。',
          true,
        );
        return;
      }
      schedulePairPoll(run);
      return;
    }
    if (run !== pairRun || !pairSession || pairSession.settled) return;

    if (response.status === 404) {
      endPairingWait(
        run,
        '当前本机服务版本较旧，不支持免弹窗配对，请升级采集服务，或手动填写连接口令后点「连接 / 刷新服务」。',
        true,
      );
      return;
    }
    if (response.status === 403) {
      endPairingWait(
        run,
        '本机服务拒绝了配对来源（403）。请确认当前页面来源已在服务白名单中，或改用手动口令连接。',
        true,
      );
      return;
    }
    if (!response.ok) {
      if (Date.now() >= session.deadline) {
        endPairingWait(run, `配对状态查询失败（HTTP ${response.status}），请重试或改用手动口令。`, true);
        return;
      }
      schedulePairPoll(run);
      return;
    }

    const data = (await response.json().catch(() => null)) as PairStatusResponse | null;
    if (run !== pairRun || !pairSession || pairSession.settled) return;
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

  function startPairing(): void {
    const checked = parseEndpoint(el.endpoint.value);
    if (!checked.ok || !checked.origin) {
      setStatus(el.pairNote, checked.error || '服务地址无效。', true);
      return;
    }
    const origin = checked.origin;
    const state = randomPairState();
    const pairUrl = `${origin}/pair?origin=${encodeURIComponent(
      location.origin,
    )}&state=${encodeURIComponent(state)}`;
    const run = pairRun + 1;
    pairRun = run;
    clearPairing();
    const controller = new AbortController();
    pairSession = {
      state,
      origin,
      url: pairUrl,
      controller,
      deadline: Date.now() + PAIR_POLL_TIMEOUT_MS,
      settled: false,
    };

    // 同步手势内打开；WindowProxy 为空/closed 在部分 WebView 不可靠，不作为失败依据。
    try {
      pairOpenedWindow = window.open(pairUrl, '_blank');
    } catch {
      pairOpenedWindow = null;
    }

    el.openAuth.hidden = false;
    el.cancelPair.hidden = false;
    el.pair.disabled = true;
    setStatus(
      el.pairNote,
      '等待本机授权，请在授权窗口点击「连接此工作台」。若未弹出窗口，可点「打开本机授权页」，或取消改用手动口令。',
    );

    // 通道一：postMessage（服务仍提供 opener 时可先完成）。
    pairListener = (event: MessageEvent) => {
      if (pairOpenedWindow && event.source !== pairOpenedWindow) return;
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

    // 通道二：opener 无关轮询，无 opener 的内置浏览器也能领到批准结果。
    schedulePairPoll(run);
  }

  function applyQuickRange(start: number, end: number): void {
    el.pageStart.value = String(clampPage(start));
    el.pageEnd.value = String(clampPage(end));
    setStatus(
      el.pageNote,
      `已填入第 ${start}–${end} 页，仅设置范围，不会自动开始采集；请确认后手动点击「采集并载入工作台」。`,
    );
  }

  function readOptions(): JobOptions {
    const category = el.category.value;
    const windows = [...el.windowChecks]
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => checkbox.value)
      .filter(isCollectorWindow);
    if (!category) throw new Error('请选择一个采集类目。');
    if (!windows.length) throw new Error('请至少选择一个统计窗口。');
    const startPage = clampPage(Number(el.pageStart.value));
    const endPage = clampPage(Number(el.pageEnd.value));
    const range = validatePageRange(startPage, endPage);
    if (!range.ok) throw new Error(range.error || '页码范围无效。');
    if (startPage > COLLECTOR_MIN_PAGE && !serviceSupportsStartPage(serverHealth, startPage)) {
      throw new Error(
        `当前连接的本机采集服务不支持起始页 ${startPage}（第 ${COLLECTOR_POTENTIAL_START_PAGE}–${COLLECTOR_MAX_PAGE} 页潜力股范围）。请在原电脑安装分页升级包并重启服务后再使用；已保留第 1 页起的原取数路径，不会伪装成已采到该范围。`,
      );
    }
    const detailLimit = clampDetailLimit(Number(el.detailLimit.value));
    if (detailLimit > COLLECTOR_MAX_DETAIL) throw new Error(`详情补采最多 ${COLLECTOR_MAX_DETAIL} 个商品。`);
    return {
      accountId: el.account.value,
      categoryKeys: [category],
      windows,
      // v1 合同：起始页为 1 时下发页数 = 结束页；起始页能力预留 startPage，未升级不下发。
      maxPages: endPage - startPage + 1,
      ...(startPage > COLLECTOR_MIN_PAGE ? { startPage } : {}),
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
      [el.pageError, el.pageStart],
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

  // 统一前置校验：连接 → 原生数字/required → 类目/窗口/页码范围/起始页能力/补采上限。
  // 任一步失败都返回具体中文原因与应聚焦字段，不发起 POST、不覆盖工作台数据。
  function validateCollectInputs(): PreflightResult {
    if (!connection) {
      return preflightFail('请先连接采集服务并确认店铺授权就绪，再开始采集。', null, null);
    }
    if (!el.pageStart.checkValidity() || !el.pageEnd.checkValidity()) {
      return preflightFail(
        `榜单页码需为第 ${COLLECTOR_MIN_PAGE}–${COLLECTOR_MAX_PAGE} 页的整数，请修正起始页与结束页。`,
        el.pageError,
        el.pageStart,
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
      if (!el.category.value) {
        return preflightFail(
          '请在‘采集类目’下拉框中选择一个类目；输入搜索词后仍需选择。',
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
      if (message.includes('页')) {
        return preflightFail(message, el.pageError, el.pageStart);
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
  }): Promise<{ name: string; csv: string }> {
    if (!connection) throw new Error('请先连接采集服务。');
    if (controller) throw new Error('已有采集任务正在运行。');
    const preflight = validateCollectInputs();
    if (preflight.ok === false) {
      reportPreflight(preflight);
      throw new Error(preflight.message);
    }
    const profile = connection;
    const selected = preflight.options;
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
            : `${progress.category ?? ''} · ${progress.window ?? ''} · 第 ${progress.page ?? 0} 页`;
        setStatus(
          el.progress,
          `${progressText} · 已采 ${progress.products ?? 0} 款 · ${progress.requests ?? 0} 次请求`,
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
          result.csv = completeCollectorCsv(result);
          latest = result;
          el.csv.disabled = false;
          el.json.disabled = false;
          const rangeNote = summarizePageRange(result.metadata?.reports);
          const bounded = result.metadata?.bounded
            ? '存在范围截断（重复/空页或到达请求末页），不等于全榜完成。'
            : '请求范围内榜单已自然穷尽。';
          const warnings = result.metadata?.warnings ?? [];
          setStatus(
            el.progress,
            `已采集 ${result.products.length} 款。${rangeNote}${bounded}${
              warnings.length ? ` ${warnings.length} 项提示：${warnings.slice(0, 2).join(' ')}` : ''
            } 7 天指标按区间保留，估计成交均价不作为精确客单价筛选。`,
          );
          return {
            name: `${result.name}${result.metadata?.bounded ? '（限定页数）' : ''}`,
            csv: result.csv,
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
      controller = null;
      el.start.disabled = !connection;
      el.cancel.hidden = true;
      el.connect.disabled = false;
      el.form.setAttribute('aria-busy', 'false');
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

  const onPlatformChange = (): void => {
    removeConnection();
    el.endpoint.value = COLLECTOR_DEFAULT_ENDPOINT;
    el.token.value = '';
  };
  const onEndpointOrTokenChange = (): void => removeConnection();
  const onSearchInput = (): void => renderCategories();
  const onConnectClick = (): void => {
    void connect();
  };
  const onPairClick = (): void => startPairing();
  const onCancelPairClick = (): void => {
    endPairingWait(pairRun, '已取消本机配对，可重新连接或改用手动口令连接。', false);
  };
  // 备用入口：弹窗被拦截或无 opener 时，在用户手势内用当前会话同一授权 URL 重开（显式 noopener）。
  const onOpenAuthClick = (): void => {
    if (!pairSession || pairSession.settled) return;
    try {
      window.open(pairSession.url, '_blank', 'noopener');
    } catch {
      setStatus(el.pairNote, '无法打开本机授权页，请确认浏览器未拦截弹窗，或改用手动口令连接。', true);
      return;
    }
    setStatus(
      el.pairNote,
      '已再次打开本机授权页，请在该窗口点击「连接此工作台」，工作台会自动轮询授权结果。',
    );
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
  const onQuickPotential = (): void =>
    applyQuickRange(COLLECTOR_POTENTIAL_START_PAGE, COLLECTOR_MAX_PAGE);
  const onQuickFull = (): void => applyQuickRange(COLLECTOR_MIN_PAGE, COLLECTOR_MAX_PAGE);
  const onJsonClick = (): void => download('json');
  const onCsvClick = (): void => download('csv');

  el.platform.addEventListener('change', onPlatformChange);
  el.endpoint.addEventListener('input', onEndpointOrTokenChange);
  el.token.addEventListener('input', onEndpointOrTokenChange);
  el.search.addEventListener('input', onSearchInput);
  el.connect.addEventListener('click', onConnectClick);
  el.pair.addEventListener('click', onPairClick);
  el.cancelPair.addEventListener('click', onCancelPairClick);
  el.openAuth.addEventListener('click', onOpenAuthClick);
  el.form.addEventListener('submit', onFormSubmit);
  el.cancel.addEventListener('click', onCancelClick);
  el.quickPotential.addEventListener('click', onQuickPotential);
  el.quickFull.addEventListener('click', onQuickFull);
  el.json.addEventListener('click', onJsonClick);
  el.csv.addEventListener('click', onCsvClick);

  return () => {
    clearPairing();
    controller?.abort();
    unregister?.();
    el.platform.removeEventListener('change', onPlatformChange);
    el.endpoint.removeEventListener('input', onEndpointOrTokenChange);
    el.token.removeEventListener('input', onEndpointOrTokenChange);
    el.search.removeEventListener('input', onSearchInput);
    el.connect.removeEventListener('click', onConnectClick);
    el.pair.removeEventListener('click', onPairClick);
    el.cancelPair.removeEventListener('click', onCancelPairClick);
    el.openAuth.removeEventListener('click', onOpenAuthClick);
    el.form.removeEventListener('submit', onFormSubmit);
    el.cancel.removeEventListener('click', onCancelClick);
    el.quickPotential.removeEventListener('click', onQuickPotential);
    el.quickFull.removeEventListener('click', onQuickFull);
    el.json.removeEventListener('click', onJsonClick);
    el.csv.removeEventListener('click', onCsvClick);
  };
}
