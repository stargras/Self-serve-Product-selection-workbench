import type { ShopBrowserActions, ShopBrowserSnapshot } from './shop-browser-types';

const INITIAL_SNAPSHOT: ShopBrowserSnapshot = {
  connected: false,
  supported: false,
  status: null,
  stale: true,
  checking: false,
  polling: false,
  busy: null,
  error: '',
  notice: '请先连接本机服务。',
  loaded: false,
};

let snapshot: ShopBrowserSnapshot = INITIAL_SNAPSHOT;
let actions: ShopBrowserActions | null = null;
let visible: boolean = false;
const listeners: Set<() => void> = new Set();

export function publishShopBrowserSnapshot(value: ShopBrowserSnapshot): void {
  snapshot = value;
  listeners.forEach((listener: () => void) => listener());
}

export function bindShopBrowserActions(value: ShopBrowserActions): () => void {
  actions = value;
  // 新绑定同步一次当前可见性，保证重挂载后仍按面板实际开关恢复状态检查。
  value.setVisible(visible);
  return (): void => {
    // 所有权保护：旧实例的清理不得注销新实例的绑定或复位新实例快照。
    if (actions !== value) return;
    actions = null;
    publishShopBrowserSnapshot(INITIAL_SNAPSHOT);
  };
}

export const shopBrowserBridge = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return (): void => { listeners.delete(listener); };
  },
  getSnapshot(): ShopBrowserSnapshot { return snapshot; },
  // 幂等：同值重复通知不下发，避免忙碌 DOM 更新反复触发状态检查。
  setVisible(value: boolean): void {
    const next = value === true;
    if (visible === next) return;
    visible = next;
    actions?.setVisible(next);
  },
  open: async (): Promise<void> => { await actions?.open(); },
  refresh: async (): Promise<void> => { await actions?.refresh(); },
  stop: (): void => { actions?.stop(); },
  confirm: async (): Promise<void> => { await actions?.confirm(); },
  collect: async (request: Parameters<ShopBrowserActions['collect']>[0]): Promise<void> => {
    await actions?.collect(request);
  },
  cancelCollect: (): void => { actions?.cancelCollect(); },
};
