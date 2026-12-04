import { COLLECTOR_WINDOWS, type CollectorWindow } from './collector/collector-types';
import {
  getRankProductDisplay,
  type RankProductDisplay,
  type RankProductRow,
  type RankWindowMetrics,
} from './rank-product';

export type CompassRankWindow = CollectorWindow | 'unbound';

export interface CompassRankSourceRow extends RankProductRow {
  sourcePage?: string;
  sourceRow?: number;
  recordId?: string;
}

export interface CompassRankTableRow {
  key: string;
  name: string;
  category: string;
  sourcePage: string;
  sourceRow: CompassRankSourceRow;
  display: RankProductDisplay;
  bindingIssue: string;
}

export interface CompassRankSummary {
  count: number;
  periodText: string;
  sourcePages: string[];
}

function isMetrics(value: unknown): value is RankWindowMetrics {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function availableCompassRankWindows(
  rows: readonly CompassRankSourceRow[],
): CollectorWindow[] {
  return COLLECTOR_WINDOWS.filter((window: CollectorWindow) =>
    rows.some((row: CompassRankSourceRow) => isMetrics(row.compassWindows?.[window])),
  );
}

export function defaultCompassRankWindow(
  rows: readonly CompassRankSourceRow[],
): CompassRankWindow {
  return availableCompassRankWindows(rows)[0] ?? 'unbound';
}

export function compassRankCategories(rows: readonly CompassRankSourceRow[]): string[] {
  const categories: Set<string> = new Set();
  for (const row of rows) {
    const category: string = row.category?.trim() ?? '';
    if (category) categories.add(category);
  }
  return [...categories].sort((left: string, right: string) => left.localeCompare(right, 'zh-CN'));
}

export function hasUnboundCompassRank(rows: readonly CompassRankSourceRow[]): boolean {
  return rows.some((row: CompassRankSourceRow) =>
    Boolean(row.compassRankBindingIssue && row.compassRankRaw),
  );
}

export function buildCompassRankRows(
  rows: readonly CompassRankSourceRow[],
  window: CompassRankWindow,
  search: string = '',
  category: string = '',
): CompassRankTableRow[] {
  const query: string = search.trim().toLocaleLowerCase();
  const result: CompassRankTableRow[] = [];
  rows.forEach((row: CompassRankSourceRow, index: number) => {
    if (query && !(row.name ?? '').toLocaleLowerCase().includes(query)) return;
    if (category && row.category?.trim() !== category) return;
    if (window === 'unbound') {
      if (!row.compassRankBindingIssue || !isMetrics(row.compassRankRaw)) return;
    } else if (!isMetrics(row.compassWindows?.[window])) return;
    const displayRow: RankProductRow = window === 'unbound'
      ? { ...row, compassWindows: { realtime: row.compassRankRaw ?? undefined } }
      : row;
    const display: RankProductDisplay = getRankProductDisplay(
      displayRow,
      window === 'unbound' ? 'realtime' : window,
    );
    if (window === 'unbound') {
      display.period = { label: '窗口未提供', begin: '', end: '', timezone: '' };
      display.periodLabel = '窗口未提供 · 不纳入四窗口排行';
    }
    result.push({
      key: `${row.recordId ?? row.productId ?? 'row'}-${index}`,
      name: row.name?.trim() || '商品名称未提供',
      category: row.category?.trim() || '未提供',
      sourcePage: row.sourcePage?.trim() || '未提供',
      sourceRow: row,
      display,
      bindingIssue: row.compassRankBindingIssue || '',
    });
  });
  if (window !== 'unbound') {
    result.sort((left: CompassRankTableRow, right: CompassRankTableRow) => {
      const leftRank: number = left.display.rank ?? Number.POSITIVE_INFINITY;
      const rightRank: number = right.display.rank ?? Number.POSITIVE_INFINITY;
      return leftRank === rightRank ? 0 : leftRank - rightRank;
    });
  }
  return result;
}

export function summarizeCompassRank(rows: readonly CompassRankTableRow[]): CompassRankSummary {
  const periods: Set<string> = new Set();
  const pages: Set<string> = new Set();
  let missingDate: boolean = false;
  for (const row of rows) {
    const period: RankProductDisplay['period'] = row.display.period;
    if (period.begin && period.end) {
      periods.add(`${period.label} · ${period.begin} 至 ${period.end}${period.timezone ? ` · ${period.timezone}` : ''}`);
    } else missingDate = true;
    if (row.sourcePage !== '未提供') pages.add(row.sourcePage);
  }
  const periodText: string = periods.size > 1
    ? '本批统计日期不一致，请核对逐行窗口'
    : periods.size === 1
      ? `${[...periods][0]}${missingDate ? ' · 部分起止日期未提供' : ''}`
      : '起止日期未提供';
  return { count: rows.length, periodText, sourcePages: [...pages] };
}
