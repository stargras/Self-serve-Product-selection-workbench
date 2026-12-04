import { useEffect, useSyncExternalStore } from 'react';

import { shopBrowserBridge } from '../collector/shop-browser-bridge';
import type { ShopBrowserSnapshot } from '../collector/shop-browser-types';

const WORKBENCH_DIALOG_ID = 'workbench-data-dialog';
const COLLECT_PANE_ID = 'data-pane-collect';
// 骨架节点在 React 提交后即已存在；极少数尚未挂载时最多再等几帧，不做全文档监听。
const LOOKUP_FRAMES = 3;

// 采集面板只在数据弹窗打开且停留在「在线采集」页时可见；隐藏/关闭必须停轮询。
function readVisible(
  dialog: HTMLDialogElement | null,
  pane: HTMLElement | null,
): boolean {
  if (!dialog?.open) return false;
  if (!pane) return false;
  if (pane.hidden) return false;
  if (pane.hasAttribute('inert')) return false;
  return true;
}

// 店铺浏览器状态由逻辑层的 action 绑定后经 bridge 推送，UI 只订阅非敏感快照。
export function useShopBrowser(): ShopBrowserSnapshot {
  const snapshot = useSyncExternalStore(
    shopBrowserBridge.subscribe,
    shopBrowserBridge.getSnapshot,
    shopBrowserBridge.getSnapshot,
  );

  useEffect(() => {
    let dialog = document.getElementById(
      WORKBENCH_DIALOG_ID,
    ) as HTMLDialogElement | null;
    let pane = document.getElementById(COLLECT_PANE_ID);
    let dialogObserver: MutationObserver | null = null;
    let paneObserver: MutationObserver | null = null;
    let frame: number | null = null;
    let framesLeft = LOOKUP_FRAMES;

    const sync = (): void => {
      shopBrowserBridge.setVisible(readVisible(dialog, pane));
    };

    const onToggle = (): void => sync();

    const attach = (): void => {
      if (dialog) {
        dialogObserver = new MutationObserver(sync);
        // 只看弹窗自身的 open 属性，不观察 body 子节点变化。
        dialogObserver.observe(dialog, {
          attributes: true,
          attributeFilter: ['open'],
        });
        dialog.addEventListener('toggle', onToggle);
      }
      if (pane) {
        paneObserver = new MutationObserver(sync);
        paneObserver.observe(pane, {
          attributes: true,
          attributeFilter: ['hidden', 'inert'],
        });
      }
    };

    const lookup = (): void => {
      frame = null;
      dialog = document.getElementById(
        WORKBENCH_DIALOG_ID,
      ) as HTMLDialogElement | null;
      pane = document.getElementById(COLLECT_PANE_ID);
      if (dialog && pane) {
        attach();
        sync();
        return;
      }
      if (framesLeft <= 0 || typeof window.requestAnimationFrame !== 'function') {
        sync();
        return;
      }
      framesLeft -= 1;
      frame = window.requestAnimationFrame(lookup);
    };

    lookup();

    return (): void => {
      if (frame !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(frame);
      }
      dialogObserver?.disconnect();
      paneObserver?.disconnect();
      dialog?.removeEventListener('toggle', onToggle);
      // 只撤回可见性：不清快照、不解绑动作，重挂载可继续复用当前连接。
      shopBrowserBridge.setVisible(false);
    };
  }, []);

  return snapshot;
}
