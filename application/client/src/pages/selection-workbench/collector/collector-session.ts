// 当前浏览器页面内存的最近一次有效连接。
//
// 只保存在模块内存里：不写 localStorage/sessionStorage、不写日志、不进 URL、
// 不发服务端。整页刷新或关闭页面后必须重新配对；开发热更新沿 Vite 现有内存机制。
import type { CollectorPlatform, CollectorProfile } from './collector-types';

export interface CollectorMemorySession {
  endpoint: string;
  token: string;
  platform: CollectorPlatform;
  // 口令是否来自本页配对（true 时重挂载恢复也不要求重新填口令）。
  paired: boolean;
  savedAt: number;
}

let session: CollectorMemorySession | null = null;

export function readCollectorSession(): CollectorMemorySession | null {
  return session;
}

export function saveCollectorSession(value: {
  profile: CollectorProfile;
  paired: boolean;
}): void {
  session = {
    endpoint: value.profile.endpoint,
    token: value.profile.token,
    platform: value.profile.platform,
    paired: value.paired,
    savedAt: Date.now(),
  };
}

export function clearCollectorSession(): void {
  session = null;
}

// 端点或系统变化即视为另一条连接：不在旧会话上恢复。
export function sessionMatches(
  value: CollectorMemorySession | null,
  endpoint: string,
  platform: string,
): value is CollectorMemorySession {
  return (
    !!value &&
    value.endpoint === endpoint &&
    value.platform === platform &&
    !!value.token
  );
}
