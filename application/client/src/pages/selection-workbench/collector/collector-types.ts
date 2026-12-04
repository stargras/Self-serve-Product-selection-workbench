export const COLLECTOR_DEFAULT_ENDPOINT = 'http://127.0.0.1:8766';
export const COLLECTOR_HEADER_CLIENT = 'X-Workbench-Client';
export const COLLECTOR_PLATFORMS = ['mac', 'windows'] as const;
export type CollectorPlatform = (typeof COLLECTOR_PLATFORMS)[number];
export const COLLECTOR_WINDOWS = ['realtime', 'day', 'week', 'month'] as const;
export type CollectorWindow = (typeof COLLECTOR_WINDOWS)[number];

export const WINDOW_LABELS: Record<CollectorWindow, string> = {
  realtime: '今日实时',
  day: '昨日',
  week: '近 7 天',
  month: '近 30 天',
};

export const COLLECTOR_MAX_PAGES = 100;
export const COLLECTOR_MAX_DETAIL = 200;
// 罗盘短视频榜单可采范围固定为第 1–20 页；第 3–20 页用于挖掘潜力股。
export const COLLECTOR_MIN_PAGE = 1;
export const COLLECTOR_MAX_PAGE = 20;
export const COLLECTOR_POTENTIAL_START_PAGE = 3;

export interface PageRange {
  startPage: number;
  endPage: number;
}

export interface PageRangeCheck {
  ok: boolean;
  error?: string;
}

export function validatePageRange(start: number, end: number): PageRangeCheck {
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    return { ok: false, error: '起始页与结束页需为整数。' };
  }
  if (start < COLLECTOR_MIN_PAGE || end > COLLECTOR_MAX_PAGE) {
    return { ok: false, error: `榜单可采范围为第 ${COLLECTOR_MIN_PAGE}–${COLLECTOR_MAX_PAGE} 页。` };
  }
  if (start > end) {
    return { ok: false, error: '起始页不能大于结束页。' };
  }
  return { ok: true };
}

export function clampPage(value: number): number {
  if (!Number.isInteger(value)) return COLLECTOR_MIN_PAGE;
  return Math.min(COLLECTOR_MAX_PAGE, Math.max(COLLECTOR_MIN_PAGE, value));
}
export const REQUEST_TIMEOUT_MS = 30000;
export const JOB_TIMEOUT_MS = 30 * 60 * 1000;
export const POLL_INTERVAL_MS = 800;
// opener 无关配对轮询：每 500ms 查一次本机 /pair/status，最长 180s。
export const PAIR_POLL_INTERVAL_MS = 500;
export const PAIR_POLL_TIMEOUT_MS = 180000;
// 每次状态轮询的单次上限；总等待仍由 PAIR_POLL_TIMEOUT_MS 约束。
export const PAIR_POLL_REQUEST_TIMEOUT_MS = 5000;
export const PAIR_MESSAGE_TYPE = 'workbench-collector-pair';
export const PAIR_MESSAGE_VERSION = 1;

export interface CollectorProfile {
  endpoint: string;
  token: string;
  platform: CollectorPlatform;
}

export interface CollectorAccount {
  id: string;
  name: string;
  ready: boolean;
  notices?: string[];
}

export interface PageRangeCapability {
  supported: boolean;
  minPage: number;
  maxPage: number;
}

export interface CollectorCapabilities {
  pageRange?: PageRangeCapability;
  shopBrowser?: { version: number };
}

export interface HealthResponse {
  version: number;
  platform: string;
  // 新版服务返回的可选能力；旧服务不返回该字段，前端据此拦截起始页>1。
  capabilities?: CollectorCapabilities;
  accounts: CollectorAccount[];
  activeJobId?: string | null;
}

// 运行时判断连接到的服务是否支持指定起始页。未声明能力的旧服务一律视为不支持。
export function serviceSupportsStartPage(
  health: HealthResponse | null | undefined,
  startPage: number,
): boolean {
  const capability = health?.capabilities?.pageRange;
  if (!capability || capability.supported !== true) return false;
  return (
    startPage >= capability.minPage &&
    startPage <= capability.maxPage
  );
}

export interface CategoryItem {
  key: string;
  label: string;
  industryId?: string;
  categoryId?: string;
  [key: string]: unknown;
}

export interface CategoriesResponse {
  version: number;
  categories: CategoryItem[];
  snapshot?: boolean;
}

export interface JobOptions {
  accountId: string;
  categoryKeys: string[];
  windows: CollectorWindow[];
  maxPages: number;
  // 预留起始页：仅当本机服务升级确认支持时才随请求下发；当前 v1 合同下前端拦截 startPage>1。
  startPage?: number;
  keyword: string;
  enrich: boolean;
  compare: boolean;
  detailLimit: number;
}

export type JobStateValue = 'running' | 'completed' | 'failed' | 'cancelled';

export interface JobProgress {
  phase?: string;
  category?: string;
  window?: string;
  page?: number;
  products?: number;
  requests?: number;
  detailIndex?: number;
  detailTotal?: number;
  name?: string;
}

export interface JobStateResponse {
  id?: string;
  state: JobStateValue;
  progress?: JobProgress;
  error?: { message?: string };
  collected?: number;
}

export interface CollectorMetadata {
  date?: string;
  complete?: boolean;
  bounded?: boolean;
  warnings?: string[];
  [key: string]: unknown;
}

export interface CollectorResult {
  version: number;
  name: string;
  csv: string;
  products: unknown[];
  metadata: CollectorMetadata;
}

export interface PairMessage {
  type: string;
  version: number;
  endpoint: string;
  platform: CollectorPlatform;
  token: string;
  state: string;
}

// 本机 /pair/status 轮询状态：waiting/pending 继续等待，其余为终态。
export const PAIR_POLL_STATUSES = [
  'waiting',
  'pending',
  'approved',
  'cancelled',
  'expired',
  'consumed',
] as const;
export type PairPollStatus = (typeof PAIR_POLL_STATUSES)[number];

// approved 响应在原配对消息字段外多加 status；其余状态仅含 status。
export type PairStatusResponse =
  | { status: 'waiting' | 'pending' | 'cancelled' | 'expired' | 'consumed' }
  | (PairMessage & { status: 'approved' });

export function isPairPollStatus(value: unknown): value is PairPollStatus {
  return (
    typeof value === 'string' &&
    (PAIR_POLL_STATUSES as readonly string[]).includes(value)
  );
}

export interface EndpointCheck {
  ok: boolean;
  origin?: string;
  error?: string;
}

const ENDPOINT_ERROR = '服务地址应是 HTTP(S) 地址，不含路径、账号或查询参数。';

export function parseEndpoint(raw: string): EndpointCheck {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, error: ENDPOINT_ERROR };
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    return { ok: false, error: '服务地址仅支持 http 或 https 协议。' };
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    return { ok: false, error: ENDPOINT_ERROR };
  }
  return { ok: true, origin: url.origin };
}

export function isCollectorPlatform(value: string): value is CollectorPlatform {
  return (COLLECTOR_PLATFORMS as readonly string[]).includes(value);
}

export function isCollectorWindow(value: string): value is CollectorWindow {
  return (COLLECTOR_WINDOWS as readonly string[]).includes(value);
}

// 高熵一次性 nonce：24 字节随机数编码为 base64url（无填充），每次配对重新生成。
export function randomPairState(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export interface PairExpectation {
  origin: string;
  state: string;
}

export interface PairValidation {
  ok: boolean;
  reason?: string;
  message?: PairMessage;
}

export function validatePairMessage(
  data: unknown,
  expectation: PairExpectation,
): PairValidation {
  if (!data || typeof data !== 'object') {
    return { ok: false, reason: '配对消息格式无效，已拒绝。' };
  }
  const message = data as Record<string, unknown>;
  if (message.type !== PAIR_MESSAGE_TYPE) {
    return { ok: false, reason: '配对消息类型不符，已拒绝。' };
  }
  if (message.version !== PAIR_MESSAGE_VERSION) {
    return { ok: false, reason: '配对合同版本不符，已拒绝。' };
  }
  if (typeof message.state !== 'string' || message.state !== expectation.state) {
    return { ok: false, reason: '配对 state 不匹配，已拒绝。' };
  }
  if (typeof message.endpoint !== 'string') {
    return { ok: false, reason: '配对消息缺少服务地址，已拒绝。' };
  }
  const endpoint = parseEndpoint(message.endpoint);
  if (!endpoint.ok || endpoint.origin !== expectation.origin) {
    return { ok: false, reason: '配对来源与所开服务不一致，已拒绝。' };
  }
  if (
    typeof message.platform !== 'string' ||
    !isCollectorPlatform(message.platform)
  ) {
    return { ok: false, reason: '配对平台字段无效，已拒绝。' };
  }
  if (typeof message.token !== 'string' || !message.token.trim()) {
    return { ok: false, reason: '配对消息缺少连接口令，已拒绝。' };
  }
  return {
    ok: true,
    message: {
      type: PAIR_MESSAGE_TYPE,
      version: PAIR_MESSAGE_VERSION,
      endpoint: endpoint.origin,
      platform: message.platform,
      token: message.token,
      state: message.state,
    },
  };
}

export function clampPages(value: number): number {
  if (!Number.isInteger(value)) return COLLECTOR_MAX_PAGES;
  return Math.min(COLLECTOR_MAX_PAGES, Math.max(1, value));
}

export function clampDetailLimit(value: number): number {
  if (!Number.isInteger(value)) return 0;
  return Math.min(COLLECTOR_MAX_DETAIL, Math.max(0, value));
}
