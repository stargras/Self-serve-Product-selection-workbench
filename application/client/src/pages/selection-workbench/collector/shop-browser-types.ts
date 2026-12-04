import type { CollectorWindow } from './collector-types';

export const SHOP_BROWSER_STATES = ['idle', 'waiting', 'detected', 'authorized'] as const;
export type ShopBrowserState = (typeof SHOP_BROWSER_STATES)[number];

export interface ShopBrowserStatus {
  state: ShopBrowserState;
  shopName: string;
  category: string;
  windowKey: string;
  page: number | null;
}

export interface ShopBrowserCollectRequest {
  windowKey: CollectorWindow;
  maxPages: number;
}

export interface ShopBrowserSnapshot {
  connected: boolean;
  supported: boolean;
  status: ShopBrowserStatus | null;
  stale: boolean;
  checking: boolean;
  polling: boolean;
  busy: 'open' | 'confirm' | 'collect' | null;
  error: string;
  notice: string;
  loaded: boolean;
}

export interface ShopBrowserActions {
  setVisible: (visible: boolean) => void;
  open: () => Promise<void>;
  refresh: () => Promise<void>;
  stop: () => void;
  confirm: () => Promise<void>;
  collect: (request: ShopBrowserCollectRequest) => Promise<void>;
  cancelCollect: () => void;
}

export interface ShopBrowserRequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  allowEmpty?: boolean;
}

export interface ShopBrowserTransport {
  request: <T>(path: string, options?: ShopBrowserRequestOptions) => Promise<T>;
}
