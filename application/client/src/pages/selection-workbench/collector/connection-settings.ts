import {
  COLLECTOR_DEFAULT_ENDPOINT,
  isCollectorPlatform,
  parseEndpoint,
  type CollectorPlatform,
} from './collector-types.ts';

// 只复用「地址 + 系统」这类非凭据配置；口令与 nonce 永远不出内存。
export const CONNECTION_SETTINGS_KEY = 'workbench.collector.connection.v1';

export interface ConnectionSettings {
  endpoint: string;
  platform: CollectorPlatform;
}

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function defaultConnectionSettings(): ConnectionSettings {
  return { endpoint: COLLECTOR_DEFAULT_ENDPOINT, platform: 'mac' };
}

// 浏览器可能禁用存储（隐私模式、iframe 策略），读不到就当作没有配置，不抛错。
export function browserStorage(): SettingsStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    const storage = window.localStorage;
    return storage ? storage : null;
  } catch {
    return null;
  }
}

// 读取时同样校验：被改过或过期的记录直接丢弃，不把不可信地址带进连接流程。
export function readConnectionSettings(
  storage: SettingsStorage | null = browserStorage(),
): ConnectionSettings | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(CONNECTION_SETTINGS_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  const endpoint = typeof record.endpoint === 'string' ? parseEndpoint(record.endpoint) : null;
  const platformValue = typeof record.platform === 'string' ? record.platform : '';
  if (!endpoint || endpoint.ok === false || !endpoint.origin) return null;
  if (!isCollectorPlatform(platformValue)) return null;
  return { endpoint: endpoint.origin, platform: platformValue };
}

// 只写入校验通过的 origin 与平台；调用方即使误传凭据字段也不会落盘。
export function writeConnectionSettings(
  settings: ConnectionSettings,
  storage: SettingsStorage | null = browserStorage(),
): boolean {
  if (!storage) return false;
  const checked = parseEndpoint(settings.endpoint);
  if (checked.ok === false || !checked.origin) return false;
  if (!isCollectorPlatform(settings.platform)) return false;
  try {
    storage.setItem(
      CONNECTION_SETTINGS_KEY,
      JSON.stringify({ endpoint: checked.origin, platform: settings.platform }),
    );
    return true;
  } catch {
    return false;
  }
}
