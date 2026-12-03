import { Engine } from '../engine.ts';
import { COLLECTOR_MAX_PAGE, type CategoryItem, type CollectorMetadata, type CollectorWindow } from './collector-types.ts';

export interface CollectionSource {
  source: 'compass';
  categoryKey: string;
  categoryLabel: string;
  windows: CollectorWindow[];
  date: string;
  finishedAt: string;
  scopeNote: string;
}

export interface CategoryGroup { key: string; label: string; count: number }

function validCategories(items: readonly CategoryItem[]): CategoryItem[] {
  const seen = new Set<string>();
  return items.filter(item => {
    if (!item || typeof item.key !== 'string' || !item.key.trim() || typeof item.label !== 'string' || !item.label.trim() || seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
}

function groupKey(item: CategoryItem): string {
  return typeof item.industryId === 'string' && item.industryId ? item.industryId : item.key.split('/')[0];
}

function rootLabel(item: CategoryItem): string {
  return typeof item.name === 'string' && item.name.trim() ? item.name : item.label.replace(/\s+\/\s+全部$/, '');
}

export function categoryGroups(items: readonly CategoryItem[]): CategoryGroup[] {
  const valid = validCategories(items), groups = new Map<string, CategoryGroup>();
  for (const item of valid) {
    const key = groupKey(item);
    if (!groups.has(key)) {
      const root = valid.find(candidate => candidate.key === key);
      groups.set(key, { key, label: root ? rootLabel(root) : `类目组 ${key}`, count: 0 });
    }
    groups.get(key)!.count++;
  }
  return [...groups.values()];
}

/** Identity and hierarchy come from platform keys/path; '/' may be part of a name. */
export function categoryChoices(items: readonly CategoryItem[], group: string, query: string, previous = '') {
  const valid = validCategories(items), search = query.trim().toLocaleLowerCase();
  const roots = new Map(valid.filter(item => item.key === groupKey(item)).map(item => [item.key, rootLabel(item)]));
  const choices = !group && !search ? [] : valid
    .filter(item => (!group || groupKey(item) === group) && (!search || item.label.toLocaleLowerCase().includes(search)))
    .map(item => {
      const root = roots.get(groupKey(item));
      const parts = Array.isArray(item.path) && item.path.every(value => typeof value === 'string') ? item.path as string[] : null;
      const label = root && item.key === groupKey(item) ? `${root} › 全部`
        : root && parts?.length ? [root, ...parts].join(' › ') : item.label;
      return { key: item.key, label, groupKey: groupKey(item) };
    });
  return { choices, selected: choices.some(item => item.key === previous) ? previous : '' };
}

/** The old service contract also accepts maxPages and always starts at the first result. */
export function automaticCollectionRange() { return { maxPages: COLLECTOR_MAX_PAGE }; }

export function collectionScopeNote(metadata: CollectorMetadata | null | undefined): string {
  if (metadata?.complete !== true) return '本次采集未完整完成，不能视为所选范围的完整结果。';
  const reports = Array.isArray(metadata.reports) ? metadata.reports : [];
  const full = metadata.bounded !== true && reports.length > 0 && reports.every(report => report && typeof report === 'object' && report.truncated !== true &&
    (report.fullRankCovered === true || (report.stopReason === 'rank_exhausted' && report.startPage === 1)));
  if (full) return '所选商品类目与统计窗口的可返回榜单已采集完毕；不代表罗盘全量数据。';
  if (reports.some(report => report?.stopReason === 'duplicate_or_empty')) return '返回结果出现重复或为空，采集已停止；本次结果不代表完整榜单。';
  if (metadata.bounded === true || reports.some(report => report?.truncated || report?.stopReason === 'range_end')) return '已到达本次采集范围上限；本次结果不代表完整榜单。';
  return '采集任务已完成，完整榜单覆盖情况尚未确认；请按本次实际返回的数据判断。';
}

/** Only fill genuinely missing category cells with the explicitly selected platform path. */
export function fillMissingCollectionCategory(csv: string, categoryLabel: string): string {
  if (!categoryLabel.trim()) return csv;
  const [header, ...rows] = Engine.csvRows(csv);
  if (!header?.length || !rows.length) return csv;
  const aliases = ['产品所属类目', '所属类目', '商品类目', '一级类目', '类目', '所属类别', '类别', 'category'];
  const index = aliases.map(alias => header.findIndex(value => Engine.norm(value).replace(/\s/g, '').toLowerCase() === alias)).find(value => value >= 0) ?? -1;
  if (index >= 0 && rows.every(row => String(row[index] ?? '').trim())) return csv;
  const output = [index < 0 ? [...header, '产品所属类目'] : header, ...rows.map(row => {
    if (index < 0) return [...row, categoryLabel];
    const next = [...row];
    if (!String(next[index] ?? '').trim()) next[index] = categoryLabel;
    return next;
  })];
  return '\uFEFF' + output.map(row => row.map(value => {
    const text = String(value ?? '');
    return '"' + (/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replace(/"/g, '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}
