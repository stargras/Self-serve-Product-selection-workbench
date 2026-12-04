import { useMemo, useState, type FC } from 'react';
import { ArrowLeft, FileText, Link2, SearchX, Table2 } from 'lucide-react';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@client/src/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@client/src/components/ui/select';
import {
  COLLECTOR_WINDOWS,
  WINDOW_LABELS,
  type CollectorWindow,
} from './collector/collector-types';
import {
  availableCompassRankWindows,
  buildCompassRankRows,
  compassRankCategories,
  defaultCompassRankWindow,
  hasUnboundCompassRank,
  summarizeCompassRank,
  type CompassRankSourceRow,
  type CompassRankTableRow,
  type CompassRankWindow,
} from './compass-rank-model';
import { CompassRankTable } from './CompassRankTable';
import { RankProductDetailPanel } from './RankProductDetails';
import './compass-rank.css';

const UNBOUND_LABEL = '窗口未绑定';
const ALL_CATEGORY = 'all';

export function readCompassRankRows(source: unknown): CompassRankSourceRow[] {
  if (!source || typeof source !== 'object') return [];
  const rows: unknown = (source as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  return rows.filter(
    (row: unknown): row is CompassRankSourceRow =>
      !!row && typeof row === 'object' && !Array.isArray(row),
  );
}

interface CompassRankWorkspaceProps {
  rows: CompassRankSourceRow[];
  onClose: () => void;
  onOpenData: (mode?: 'collect' | 'csv') => void;
}

const windowLabel = (window: CompassRankWindow): string =>
  window === 'unbound' ? UNBOUND_LABEL : WINDOW_LABELS[window];

export const CompassRankWorkspace: FC<CompassRankWorkspaceProps> = ({
  rows,
  onClose,
  onOpenData,
}) => {
  const [window, setWindow] = useState<CompassRankWindow>(() =>
    defaultCompassRankWindow(rows),
  );
  const [search, setSearch] = useState<string>('');
  const [category, setCategory] = useState<string>('');
  const [detailRow, setDetailRow] = useState<CompassRankTableRow | null>(null);

  const availableWindows = useMemo<CollectorWindow[]>(
    () => availableCompassRankWindows(rows),
    [rows],
  );
  const categories = useMemo<string[]>(
    () => compassRankCategories(rows),
    [rows],
  );
  const showUnbound = useMemo<boolean>(
    () =>
      hasUnboundCompassRank(rows) ||
      (rows.length > 0 && availableWindows.length === 0),
    [rows, availableWindows],
  );
  const windowRows = useMemo<CompassRankTableRow[]>(
    () => buildCompassRankRows(rows, window),
    [rows, window],
  );
  const visibleRows = useMemo<CompassRankTableRow[]>(
    () => buildCompassRankRows(rows, window, search, category),
    [rows, window, search, category],
  );
  const summary = useMemo(() => summarizeCompassRank(windowRows), [windowRows]);
  const dateMismatch = summary.periodText.includes('不一致');
  const hasFilter = search.trim() !== '' || category !== '';
  const clearFilters = (): void => {
    setSearch('');
    setCategory('');
  };
  const windowOptions: CompassRankWindow[] = showUnbound
    ? [...COLLECTOR_WINDOWS, 'unbound']
    : [...COLLECTOR_WINDOWS];

  return (
    <section className="compass-rank-workspace" aria-label="罗盘短视频榜对照">
      <header className="compass-rank-header">
        <div>
          <h1>抖音商品 TOP200 · 短视频榜</h1>
        </div>
        <div className="compass-rank-header-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenData('csv')}
          >
            <FileText />
            导入 CSV
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenData('collect')}
          >
            <Link2 />
            连接罗盘采集
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            aria-label="返回今日推荐"
            data-rank-primary="true"
          >
            <ArrowLeft />
            返回推荐
          </Button>
        </div>
      </header>

      <div className="compass-rank-meta">
        <span>本批总数 {rows.length} 条</span>
        <span>当前窗口有效 {windowRows.length} 条</span>
        <span>搜索结果 {visibleRows.length} 条</span>
        <span>本批商品类目 {category || '全部类目'}</span>
        <span>当前窗口 {windowLabel(window)}</span>
        <span className={dateMismatch ? 'is-warning' : undefined}>
          {summary.periodText}
        </span>
        <span>
          来源页 {summary.sourcePages.length ? summary.sourcePages.join('、') : '未提供'}
        </span>
      </div>

      <div className="compass-rank-toolbar">
        <div className="compass-rank-windows" role="group" aria-label="统计窗口">
          {windowOptions.map((option: CompassRankWindow) => {
            const provided =
              option === 'unbound' || availableWindows.includes(option);
            return (
              <button
                key={option}
                type="button"
                aria-pressed={window === option}
                onClick={() => setWindow(option)}
              >
                {windowLabel(option)}
                {!provided && <em>本批未提供</em>}
              </button>
            );
          })}
        </div>
        <div className="compass-rank-filters">
          <label className="compass-rank-search">
            <span>按商品名搜索</span>
            <Input
              type="search"
              aria-label="按商品名搜索榜单商品"
              placeholder="输入商品名称关键词"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label className="compass-rank-category">
            <span>本批商品类目</span>
            <Select
              value={category || ALL_CATEGORY}
              onValueChange={(value: string) =>
                setCategory(value === ALL_CATEGORY ? '' : value)
              }
              disabled={!categories.length}
            >
              <SelectTrigger
                className="compass-rank-select"
                aria-label="按类目筛选榜单商品"
              >
                <SelectValue
                  placeholder={
                    categories.length ? '全部类目' : '本批未提供类目'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_CATEGORY}>全部类目</SelectItem>
                {categories.map((item: string) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          {hasFilter && (
            <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
              清除搜索与类目
            </Button>
          )}
        </div>
      </div>

      {window !== 'unbound' && !availableWindows.includes(window) && (
        <p className="compass-rank-notice">
          本批没有{windowLabel(window)}窗口记录，请切换窗口或补充数据。
        </p>
      )}

      {!rows.length ? (
        <div className="compass-rank-empty">
          <Table2 aria-hidden="true" />
          <h2>本批还没有罗盘榜单数据</h2>
          <p>
            请导入带罗盘窗口数据的 CSV，或连接本机服务采集。
          </p>
          <div className="compass-rank-empty-actions">
            <Button
              type="button"
              size="sm"
              onClick={() => onOpenData('csv')}
              data-rank-primary="true"
            >
              <FileText />
              导入 CSV
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onOpenData('collect')}
            >
              <Link2 />
              连接罗盘采集
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={onClose}>
              返回今日推荐
            </Button>
          </div>
        </div>
      ) : !windowRows.length ? (
        <div className="compass-rank-empty">
          <SearchX aria-hidden="true" />
          <h2>
            {window === 'unbound'
              ? '本批没有未绑定窗口的同行列数据'
              : `当前窗口「${windowLabel(window)}」在本批没有可绑定的记录`}
          </h2>
          <p>
            本批共 {rows.length} 条导入记录。可切换已提供的窗口继续对照，或回到推荐页补充数据。
          </p>
          <div className="compass-rank-empty-actions">
            {availableWindows.map((option: CollectorWindow) => (
              <Button
                key={option}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setWindow(option)}
              >
                切换到 {WINDOW_LABELS[option]}
              </Button>
            ))}
            <Button type="button" size="sm" variant="secondary" onClick={onClose}>
              返回今日推荐
            </Button>
          </div>
        </div>
      ) : !visibleRows.length ? (
        <div className="compass-rank-empty">
          <SearchX aria-hidden="true" />
          <h2>没有符合搜索与类目的商品</h2>
          <p>
            当前窗口 {windowRows.length} 条记录中，没有匹配
            {search.trim() ? `「${search.trim()}」` : ''}
            {category ? `「${category}」` : ''}的商品。
          </p>
          <div className="compass-rank-empty-actions">
            <Button
              type="button"
              size="sm"
              onClick={clearFilters}
              data-rank-primary="true"
            >
              清除搜索与类目
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={onClose}>
              返回今日推荐
            </Button>
          </div>
        </div>
      ) : (
        <CompassRankTable rows={visibleRows} onOpenDetail={setDetailRow} />
      )}

      <Dialog
        open={detailRow !== null}
        onOpenChange={(open: boolean) => {
          if (!open) setDetailRow(null);
        }}
      >
        <DialogContent className="rank-dialog">
          {detailRow && (
            <>
              <DialogHeader>
                <DialogTitle>{detailRow.name}</DialogTitle>
                <DialogDescription>
                  {detailRow.category} · {detailRow.sourcePage} ·{' '}
                  {detailRow.display.periodLabel}
                  {detailRow.bindingIssue
                    ? ` · 窗口未绑定：${detailRow.bindingIssue}`
                    : ''}
                </DialogDescription>
              </DialogHeader>
              <div className="rank-dialog-body">
                <RankProductDetailPanel display={detailRow.display} />
              </div>
              <DialogFooter className="rank-dialog-footer">
                <Button
                  type="button"
                  onClick={() => setDetailRow(null)}
                  aria-label="关闭榜单详情并回到榜单"
                  data-rank-primary="true"
                >
                  关闭回榜单
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
};
