import type { CollectorPlatform, HealthResponse } from './collector-types.ts';

// 无凭据可达性检查必须短：失败要立刻留在面板，不能把人拖进 180 秒授权等待。
export const PREFLIGHT_TIMEOUT_MS = 5000;
// 新版服务用无凭据 /api/status 声明身份；仅当它 404 时才回退旧版 /api/health。
export const PROBE_STATUS_PATH = '/api/status';
export const PROBE_HEALTH_PATH = '/api/health';
export const COLLECTOR_SERVICE_NAME = 'selection-compass-collector';
export const COLLECTOR_CONTRACT_VERSION = 1;

export type ProbeFailureKind =
  | 'timeout'
  | 'network'
  | 'origin-denied'
  | 'pairing-denied'
  | 'host-invalid'
  | 'forbidden'
  | 'unauthorized'
  | 'not-found'
  | 'not-json'
  | 'invalid-service'
  | 'invalid-version'
  | 'platform-mismatch'
  | 'invalid-accounts'
  | 'unexpected-status';

export interface ProbeDiagnosis {
  kind: ProbeFailureKind;
  title: string;
  message: string;
  steps: string[];
}

export interface StatusResponse {
  service: string;
  version: 1;
}

// /api/status 只用于确认身份与合同版本，不据此推断授权、配对或店铺状态。
export type StatusProbeResult =
  | { kind: 'ready'; status: StatusResponse }
  | { kind: 'legacy' }
  | { kind: 'failure'; diagnosis: ProbeDiagnosis };

export type ProbeClassification =
  | { kind: 'ready'; status: StatusResponse }
  | { kind: 'pairing-required' }
  | { kind: 'health'; health: HealthResponse }
  | { kind: 'failure'; diagnosis: ProbeDiagnosis };

export type ProbeBody = {
  service?: unknown;
  version?: unknown;
  platform?: unknown;
  accounts?: unknown;
  capabilities?: unknown;
  error?: { code?: unknown; message?: unknown };
} | null;

export type LoopbackPolicy = 'blocked' | 'allowed' | 'unknown';

export interface ProbeEnvironment {
  embedded: boolean;
  policy: LoopbackPolicy;
}

const POLICY_BLOCKED_STEP =
  '浏览器 Permissions-Policy 已在本页禁用本机网络访问（local-network-access），需要改在允许该策略的顶层页面打开工作台后再连接。';

// 只报告「可读到的」禁令：先用 features() 确认名称被策略源支持，再问 allowsFeature。
// 无法枚举支持项时一律 unknown；未声明的别名不得用 false 否决已允许的支持项。
export function policyFromSource(source: unknown): LoopbackPolicy {
  if (!source || typeof source !== 'object') return 'unknown';
  const policy = source as { allowsFeature?: unknown; features?: unknown };
  if (typeof policy.allowsFeature !== 'function') return 'unknown';
  if (typeof policy.features !== 'function') return 'unknown';
  const listFeatures = policy.features as () => unknown;
  let supported: unknown;
  try {
    supported = listFeatures.call(source);
  } catch {
    return 'unknown';
  }
  if (!Array.isArray(supported)) return 'unknown';
  const names = supported.filter((name): name is string => typeof name === 'string');
  if (!names.length) return 'unknown';
  const check = policy.allowsFeature as (feature: string) => unknown;
  let blocked = false;
  let known = false;
  for (const feature of ['local-network-access', 'local-network']) {
    if (!names.includes(feature)) continue;
    known = true;
    let value: unknown;
    try {
      value = check.call(source, feature);
    } catch {
      continue;
    }
    if (value === true) return 'allowed';
    if (value === false) blocked = true;
  }
  if (!known) return 'unknown';
  return blocked ? 'blocked' : 'unknown';
}

export function detectLoopbackPolicy(): LoopbackPolicy {
  if (typeof document === 'undefined') return 'unknown';
  const doc = document as unknown as {
    permissionsPolicy?: unknown;
    featurePolicy?: unknown;
  };
  return policyFromSource(doc.permissionsPolicy ?? doc.featurePolicy);
}

export function isEmbeddedPage(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    // 跨源读取 top 会抛错，说明确实在 iframe 里。
    return true;
  }
}

export function readProbeEnvironment(): ProbeEnvironment {
  return { embedded: isEmbeddedPage(), policy: detectLoopbackPolicy() };
}

// 前端拿不到拒绝原因（CORS/预检失败只暴露 TypeError），只给「可能原因 + 核对步骤」，不伪造 ERR_CONNECTION_REFUSED。
export function diagnoseProbeNetwork(
  origin: string,
  environment: ProbeEnvironment,
  timedOut: boolean,
  path: string = PROBE_STATUS_PATH,
): ProbeDiagnosis {
  const steps = [
    `在采集电脑的终端确认本机服务已启动，监听地址与所填地址一致（${origin}）。`,
    '核对地址与端口：8766 只是默认值，实际端口以服务终端打印的地址为准；端口填错常表现为连接被拒绝。',
    '确认当前页面来源已加入本机服务的 allowedOrigins 白名单（修改后需重启服务）。',
    'Chrome 首次访问本机/局域网地址时，需在地址栏提示或「网站设置 → 本地网络访问」中允许本页访问设备。',
  ];
  if (environment.policy === 'blocked') steps.unshift(POLICY_BLOCKED_STEP);
  if (environment.embedded) {
    steps.push(
      '当前页面嵌在 iframe 中，浏览器可能限制其访问本机地址；可点「独立预览」在顶层重试。',
    );
  } else {
    steps.push(
      '若工作台仍嵌在 iframe 中，可点「独立预览」后重试；独立预览只解除页面嵌入限制，不会启动服务。',
    );
  }
  return {
    kind: timedOut ? 'timeout' : 'network',
    title: timedOut ? '本机服务 5 秒内没有响应' : '无法从当前页面连接本机服务',
    message: timedOut
      ? `已向 ${origin}${path} 发出无口令检查，5 秒总截止时间内没有完整响应，可能是端口未启动、地址/端口填错、响应体停滞，或浏览器拦截了本机请求。`
      : `已向 ${origin}${path} 发出无口令检查，浏览器没有返回可读响应（既没有状态码也没有 JSON）。常见原因是端口未启动或地址/端口填错，也可能被来源白名单、Chrome 本地网络访问权限或 iframe 策略拦截；仅凭前端无法断言是哪一种。`,
    steps,
  };
}

function errorCode(body: ProbeBody): string {
  const code = body?.error?.code;
  return typeof code === 'string' ? code : '';
}

function errorMessage(body: ProbeBody): string {
  const message = body?.error?.message;
  return typeof message === 'string' ? message : '';
}

function diagnosisOf(
  kind: ProbeFailureKind,
  title: string,
  message: string,
  steps: string[],
): ProbeDiagnosis {
  return { kind, title, message, steps };
}

function failure(
  kind: ProbeFailureKind,
  title: string,
  message: string,
  steps: string[],
): ProbeClassification {
  return { kind: 'failure', diagnosis: diagnosisOf(kind, title, message, steps) };
}

function diagnoseForbidden(
  code: string,
  detail: string,
  path: string,
): ProbeDiagnosis {
  if (code === 'ORIGIN_DENIED') {
    return diagnosisOf(
      'origin-denied',
      '当前页面来源未在本机服务允许列表中',
      `本机服务拒绝了当前页面来源（403 · ORIGIN_DENIED）。${detail}`,
      [
        '在本机服务配置的 allowedOrigins 中加入当前页面来源，然后重启服务。',
        '若工作台嵌在 iframe 中，可在面板点「独立预览」后重试。',
      ],
    );
  }
  if (code === 'PAIRING_DENIED') {
    return diagnosisOf(
      'pairing-denied',
      '本机服务拒绝了本次授权页面请求',
      `本机服务拒绝打开授权页（403 · PAIRING_DENIED）。${detail}`,
      [
        '确认授权页是从采集电脑本机打开，且服务配置中的 allowedOrigins 含当前工作台来源。',
        '核对所填地址与端口就是服务自身地址，再重新点「连接本机服务」。',
      ],
    );
  }
  if (code === 'HOST_INVALID') {
    return diagnosisOf(
      'host-invalid',
      '本机服务不接受该地址',
      `本机服务认为请求地址不属于自身监听地址（403 · HOST_INVALID）。${detail}`,
      [
        '改用服务终端打印的地址（通常为 127.0.0.1 或 localhost 加实际端口）。',
        '若服务监听在局域网地址，请在高级设置里改成该 IP 与端口。',
      ],
    );
  }
  return diagnosisOf(
    'forbidden',
    `本机服务在 ${path} 返回 403，但没有可读错误码`,
    '仅凭 403 状态码不能判定是来源白名单造成的，也可能来自服务自身的地址或授权校验。请先查看服务终端日志确认拒绝原因，再决定是否调整来源或口令。',
    [
      '查看本机服务终端的拒绝日志，确认拒绝码。',
      '确认地址与端口就是服务自身打印的地址。',
    ],
  );
}

function forbiddenFailure(
  code: string,
  detail: string,
  path: string,
): ProbeClassification {
  return { kind: 'failure', diagnosis: diagnoseForbidden(code, detail, path) };
}

// 无凭据 GET /api/status：200 只认服务标识与合同版本，不要求 platform/accounts。
// 仅 404 表示旧版服务可回退；403、错误身份/版本、非 JSON 等都直接结束。
export function classifyStatusResponse(
  status: number,
  body: ProbeBody,
  path: string = PROBE_STATUS_PATH,
): StatusProbeResult {
  const code = errorCode(body);
  const detail = errorMessage(body);
  if (status === 404) return { kind: 'legacy' };
  if (status === 401) {
    return {
      kind: 'failure',
      diagnosis: diagnosisOf(
        'unauthorized',
        '本机服务对无口令检查要求授权',
        `${path} 在无口令请求下返回 401${code ? `（${code}）` : ''}，不能据此确认是可配对的选品采集服务。${detail}`,
        [
          '核对地址与端口是否指向选品采集服务，而不是其他本机应用。',
          '若确实是选品采集服务，请在其终端确认服务版本与公开状态接口。',
        ],
      ),
    };
  }
  if (status === 403) {
    return { kind: 'failure', diagnosis: diagnoseForbidden(code, detail, path) };
  }
  if (status !== 200) {
    return {
      kind: 'failure',
      diagnosis: diagnosisOf(
        'unexpected-status',
        `本机服务返回 HTTP ${status}`,
        `${path} 的无口令检查收到非预期状态码${code ? `（${code}）` : ''}。${detail}`,
        ['查看本机服务终端日志，确认该状态码来源。', '确认地址指向的是选品采集服务。'],
      ),
    };
  }
  if (!body) {
    return {
      kind: 'failure',
      diagnosis: diagnosisOf(
        'not-json',
        '本机服务的响应不是 JSON',
        `${path} 的响应不是 JSON 或无法解析，无法确认是可配对的选品采集服务。`,
        ['核对地址与端口是否填成了其他本机应用。', '确认采集服务已升级到当前版本。'],
      ),
    };
  }
  const service = typeof body.service === 'string' ? body.service : '';
  if (service !== COLLECTOR_SERVICE_NAME) {
    const actual = service || '未声明';
    return {
      kind: 'failure',
      diagnosis: diagnosisOf(
        'invalid-service',
        '该地址不是选品采集服务',
        `${path} 返回的服务标识为 ${actual}，不是选品采集服务（${COLLECTOR_SERVICE_NAME}）。`,
        ['核对地址与端口是否填成了其他本机应用。', '确认本机选品采集服务已启动。'],
      ),
    };
  }
  if (body.version !== COLLECTOR_CONTRACT_VERSION) {
    return {
      kind: 'failure',
      diagnosis: diagnosisOf(
        'invalid-version',
        '本机服务合同版本不符',
        `${path} 声明的 version 为 ${String(body.version)}，与当前合同版本（${COLLECTOR_CONTRACT_VERSION}）不一致，不能继续配对。`,
        ['升级本机采集服务到与当前工作台一致的版本。'],
      ),
    };
  }
  return { kind: 'ready', status: { service, version: 1 } };
}

// 只按可读状态码/错误码判断；任何「看起来像成功」的响应都要核对版本、系统与店铺字段。
export function classifyProbeResponse(
  status: number,
  body: ProbeBody,
  platform: CollectorPlatform,
  path: string = PROBE_HEALTH_PATH,
): ProbeClassification {
  const code = errorCode(body);
  const detail = errorMessage(body);
  if (status === 401) {
    if (code === 'PAIRING_REQUIRED') return { kind: 'pairing-required' };
    return failure(
      'unauthorized',
      '本机服务要求口令，但不是可配对的兼容服务',
      `本机服务返回 401${code ? `（${code}）` : '（未提供错误码）'}，没有 PAIRING_REQUIRED 标记，可能是其他应用的口令服务，不能当作已授权。${detail}`,
      [
        '核对地址与端口是否指向选品采集服务，而不是其他本机应用。',
        '若是选品采集服务，请用「连接本机服务」完成配对，或手动填写服务终端打印的口令。',
      ],
    );
  }
  if (status === 403) return forbiddenFailure(code, detail, path);
  if (status === 404) {
    return failure(
      'not-found',
      `地址可达，但没有 ${path}（404）`,
      `该地址上的服务没有健康检查接口（HTTP 404），可能指向了其他本机应用，或采集服务版本过旧。${detail}`,
      [
        '核对端口是否填成了其他本机应用。',
        '升级本机采集服务到当前版本，或重新启动服务后重试。',
      ],
    );
  }
  if (status !== 200) {
    return failure(
      'unexpected-status',
      `本机服务返回 HTTP ${status}`,
      `无口令检查收到非预期状态码${code ? `（${code}）` : ''}。${detail}`,
      ['查看本机服务终端日志，确认该状态码来源。', '确认地址指向的是选品采集服务。'],
    );
  }
  if (!body) {
    return failure(
      'not-json',
      '本机服务的响应不是 JSON',
      `地址可达，但 ${path} 的响应不是 JSON 或无法解析，无法确认是可配对的选品采集服务。`,
      ['核对地址与端口是否填成了其他本机应用。', '确认采集服务已升级到当前版本。'],
    );
  }
  if (body.version !== 1) {
    return failure(
      'invalid-version',
      '本机服务合同版本不符',
      `健康检查返回的 version 为 ${String(body.version)}，与当前合同（1）不一致，不能继续配对。`,
      ['升级本机采集服务到与当前工作台一致的版本。'],
    );
  }
  if (body.platform !== platform) {
    const actual = typeof body.platform === 'string' && body.platform ? body.platform : '未知';
    const expected = platform === 'mac' ? 'Mac' : 'Windows';
    return failure(
      'platform-mismatch',
      '服务系统与所选系统不一致',
      `目标服务运行于 ${actual}，与所选 ${expected} 不一致。`,
      ['在高级设置里把「采集服务」改成与服务实际运行系统一致，再重试。'],
    );
  }
  if (!Array.isArray(body.accounts)) {
    return failure(
      'invalid-accounts',
      '健康检查缺少店铺信息',
      '健康检查响应里没有 accounts 数组，无法确认店铺是否就绪。',
      ['确认采集服务已完成店铺授权配置并重启。'],
    );
  }
  const health: HealthResponse = {
    version: 1,
    platform,
    accounts: body.accounts as HealthResponse['accounts'],
  };
  if (body.capabilities && typeof body.capabilities === 'object') {
    health.capabilities = body.capabilities as HealthResponse['capabilities'];
  }
  return { kind: 'health', health };
}

export function formatDiagnosisLine(diagnosis: ProbeDiagnosis): string {
  if (!diagnosis.steps.length) return diagnosis.message;
  const steps = diagnosis.steps.map((step, index) => `${index + 1}. ${step}`).join(' ');
  return `${diagnosis.message} 排查：${steps}`;
}
