import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type SubmitHandler } from 'react-hook-form';
import { z } from 'zod';

import { Button } from '@client/src/components/ui/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@client/src/components/ui/form';
import { Input } from '@client/src/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@client/src/components/ui/select';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { logger } from '@lark-apaas/client-toolkit/logger';

import { COLLECTOR_WINDOWS, WINDOW_LABELS } from './collector/collector-types';
import { shopBrowserBridge } from './collector/shop-browser-bridge';
import type { ShopBrowserState } from './collector/shop-browser-types';
import { useShopBrowser } from './hooks/useShopBrowser';
import './shop-browser.css';

const SHOP_BROWSER_PAGE_MIN = 1;
const SHOP_BROWSER_PAGE_MAX = 20;

const STATE_TEXT: Record<ShopBrowserState, string> = {
  idle: '罗盘官方窗口未登录，先打开官方登录窗口。',
  waiting: '正在等待官方窗口完成店铺登录。',
  detected: '已检测到当前登录店铺，请确认后授权。',
  authorized: '该店铺已授权，可以采集短视频榜。',
};

// 页数按字符串保留编辑中间态，提交前在字段内校验整数 1–20。
const collectSchema = z.object({
  windowKey: z.enum(COLLECTOR_WINDOWS),
  maxPages: z.string().refine((text: string) => {
    const trimmed = text.trim();
    if (!/^\d{1,2}$/.test(trimmed)) return false;
    const value = Number(trimmed);
    return (
      Number.isInteger(value) &&
      value >= SHOP_BROWSER_PAGE_MIN &&
      value <= SHOP_BROWSER_PAGE_MAX
    );
  }, `本次页数需为 ${SHOP_BROWSER_PAGE_MIN}–${SHOP_BROWSER_PAGE_MAX} 的整数。`),
});

type CollectValues = z.input<typeof collectSchema>;

const StatusSkeleton = () => (
  <div className="shop-browser-status" aria-busy="true">
    <span className="shop-browser-sr" role="status">
      正在读取店铺状态
    </span>
    <Skeleton className="h-4 w-48" />
    <Skeleton className="h-3 w-64" />
    <Skeleton className="h-3 w-40" />
  </div>
);

const closeWorkbenchDataDialog = (): void => {
  const dialog = document.getElementById(
    'workbench-data-dialog',
  ) as HTMLDialogElement | null;
  dialog?.close();
};

const ShopBrowserPanel = () => {
  const snapshot = useShopBrowser();
  // UI 动作被拒（未就绪、忙碌、状态过期）也要内联可见，不能只写日志。
  const [actionError, setActionError] = useState('');
  const form = useForm<CollectValues>({
    resolver: zodResolver(collectSchema),
    defaultValues: { windowKey: 'realtime', maxPages: '1' },
  });

  const status = snapshot.status;
  const shopName = (status?.shopName ?? '').trim();
  const category = (status?.category ?? '').trim();
  const busy = snapshot.busy !== null;
  const canConfirm = Boolean(
    status &&
      status.state === 'detected' &&
      shopName &&
      !snapshot.stale &&
      !busy,
  );
  const canCollect = Boolean(
    status && status.state === 'authorized' && shopName && !snapshot.stale,
  ) && !busy;
  const showSkeleton = snapshot.supported && snapshot.checking && !status;

  const reportActionError = (failure: string, error: unknown): void => {
    logger.error(failure, error);
    const message =
      error instanceof Error && error.message.trim()
        ? error.message
        : `${failure}。`;
    // 控制器已把采集/导入失败写进快照时由快照区展示，避免同一原因重复两句。
    if (!shopBrowserBridge.getSnapshot().error) setActionError(message);
  };

  const run = (action: () => Promise<void>, failure: string): void => {
    void action()
      .then(() => setActionError(''))
      .catch((error: unknown) => reportActionError(failure, error));
  };

  const onSubmit: SubmitHandler<CollectValues> = async (values) => {
    setActionError('');
    try {
      await shopBrowserBridge.collect({
        windowKey: values.windowKey,
        maxPages: Number(values.maxPages),
      });
    } catch (error) {
      reportActionError('采集罗盘短视频榜失败', error);
    }
  };

  return (
    <section className="shop-browser" aria-labelledby="shop-browser-title">
      <div className="shop-browser-head">
        <h3 id="shop-browser-title">连接罗盘店铺</h3>
      </div>

      {!snapshot.connected ? (
        <p className="note" role="status">
          请先连接本机服务，连接成功后再打开罗盘官方登录窗口。
        </p>
      ) : null}

      {snapshot.connected && !snapshot.supported ? (
        <div className="shop-browser-upgrade" role="status">
          <p>
            当前本机服务未声明店铺浏览器能力（shopBrowser version 1），请升级本机服务后点「刷新店铺状态」重试。
          </p>
        </div>
      ) : null}

      {snapshot.supported ? (
        <div className="shop-browser-body">
          <div className="shop-browser-actions">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => run(shopBrowserBridge.open, '打开罗盘官方登录窗口失败')}
            >
              打开罗盘官方登录窗口
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => run(shopBrowserBridge.refresh, '刷新店铺状态失败')}
            >
              刷新店铺状态
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!snapshot.polling}
              onClick={() => shopBrowserBridge.stop()}
            >
              停止状态检查
            </Button>
          </div>

          {showSkeleton ? <StatusSkeleton /> : null}

          {!showSkeleton && status ? (
            <div className="shop-browser-status" aria-busy={snapshot.checking}>
              <p className="shop-browser-state" role="status" aria-live="polite">
                {STATE_TEXT[status.state]}
              </p>
              <dl className="shop-browser-facts">
                <div>
                  <dt>店铺</dt>
                  <dd>{shopName || '未检测'}</dd>
                </div>
                <div>
                  <dt>行业类目</dt>
                  <dd>
                    {category ||
                      '官方窗口尚未返回类目，请在官方窗口中确认行业后刷新'}
                  </dd>
                </div>
                <div>
                  <dt>官方窗口</dt>
                  <dd>{status.windowKey || '未提供'}</dd>
                </div>
                <div>
                  <dt>当前页码</dt>
                  <dd>
                    {typeof status.page === 'number'
                      ? `第 ${status.page} 页`
                      : '未提供'}
                  </dd>
                </div>
              </dl>
              {snapshot.stale ? (
                <p className="note" role="alert" data-error="true">
                  店铺状态已过期，请刷新后再确认或采集；过期期间不能授权此店铺。
                </p>
              ) : null}
            </div>
          ) : null}

          {!showSkeleton && !status ? (
            <p className="note" role="status">
              尚未读取店铺状态，点「刷新店铺状态」再试。
            </p>
          ) : null}

          {status && status.state === 'detected' ? (
            <div className="shop-browser-actions">
              <Button
                type="button"
                size="sm"
                disabled={!canConfirm}
                onClick={() => run(shopBrowserBridge.confirm, '授权店铺失败')}
              >
                授权此店铺
              </Button>
              <span className="subtle">
                {shopName
                  ? `确认授权「${shopName}」后才会启用采集。`
                  : '检测到空店铺名，请在官方窗口登录店铺后刷新。'}
              </span>
            </div>
          ) : null}

          {snapshot.error ? (
            <p className="note" role="alert" data-error="true">
              {snapshot.error}
            </p>
          ) : null}

          {actionError ? (
            <p className="note" role="alert" data-error="true" aria-live="assertive">
              {actionError}
            </p>
          ) : null}

          {snapshot.notice ? (
            <p className="note" role="status" aria-live="polite">
              {snapshot.notice}
            </p>
          ) : null}

          {snapshot.loaded ? (
            <div className="shop-browser-done" role="status">
              <p>采集结果已载入工作台，可从首页的罗盘短视频榜入口查看本批数据。</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={closeWorkbenchDataDialog}
              >
                返回首页查看短视频榜
              </Button>
            </div>
          ) : null}

          <Form {...form}>
            <form
              className="shop-browser-form"
              noValidate
              aria-busy={snapshot.busy === 'collect'}
              onSubmit={form.handleSubmit(onSubmit)}
            >
              <div className="shop-browser-fields">
                <FormField
                  control={form.control}
                  name="windowKey"
                  render={({ field }) => (
                    <FormItem className="shop-browser-field">
                      <FormLabel>统计窗口</FormLabel>
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                      >
                        <FormControl>
                          <SelectTrigger onBlur={field.onBlur}>
                            <SelectValue placeholder="选择统计窗口" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {COLLECTOR_WINDOWS.map((windowKey) => (
                            <SelectItem key={windowKey} value={windowKey}>
                              {WINDOW_LABELS[windowKey]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="maxPages"
                  render={({ field }) => (
                    <FormItem className="shop-browser-field">
                      <FormLabel>本次页数（1–20）</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="1"
                        />
                      </FormControl>
                      <FormDescription>
                        从第 1 页读到所选页数；数值来自罗盘官方页面。
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="shop-browser-actions">
                <Button type="submit" size="sm" disabled={!canCollect}>
                  采集短视频榜并载入
                </Button>
                {snapshot.busy === 'collect' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => shopBrowserBridge.cancelCollect()}
                  >
                    取消等待
                  </Button>
                ) : null}
              </div>

              {snapshot.busy === 'collect' ? (
                <p className="subtle">
                  「取消等待」只结束本页等待，不会停止本机已开始的采集。
                </p>
              ) : null}
            </form>
          </Form>
        </div>
      ) : null}
    </section>
  );
};

export default ShopBrowserPanel;
