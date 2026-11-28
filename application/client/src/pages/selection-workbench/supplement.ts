// 跨来源补数、三平台比价、字段覆盖率纯函数。无 DOM 依赖，缺值保持 null，冲突显式可见不静默覆盖。
export const COMPARE_PLATFORMS = ['1688', 'douyin_live', 'pdd'] as const;
export type ComparePlatform = (typeof COMPARE_PLATFORMS)[number];
export const COMPARE_PLATFORM_LABELS: Record<ComparePlatform, string> = {
  '1688': '1688 同款拿货价',
  douyin_live: '抖音直播间爆款比价',
  pdd: '拼多多同需求同款',
};

export interface SupplementEntry {
  productId?: string | null;
  productUrl?: string | null;
  commissionRaw?: string | null;
  positiveRateRaw?: string | null;
  influencerRaw?: string | null;
  todayRaw?: string | null;
  yesterdayRaw?: string | null;
  seriesRaw?: string | null;
  videoCountRaw?: string | null;
  contentHeatRaw?: string | null;
  // 补录来源说明（必填），用于证据追溯。
  source: string;
}

export interface SupplementConflict {
  rowKey: string;
  field: string;
  original: string;
  incoming: string;
  source: string;
}

export interface SupplementResult<T extends Record<string, unknown>> {
  rows: T[];
  mergedCount: number;
  unmatched: number;
  conflicts: SupplementConflict[];
}

export interface PriceCompareEntry {
  productId?: string | null;
  productUrl?: string | null;
  platform: ComparePlatform;
  price: number | null;
  url: string;
  spec: string;
  collectedAt: string;
  note: string;
}

export type CompareStatus = 'comparable' | 'pending';

export interface EvaluatedCompare extends PriceCompareEntry {
  status: CompareStatus;
  pendingReasons: string[];
}

interface MatchableRow {
  productId?: string | null;
  url?: string | null;
  productUrl?: string | null;
}

const clean = (value: string | null | undefined): string =>
  String(value ?? '')
    .normalize('NFKC')
    .trim();

// 可被补录填充的原始字段（空补录值不覆盖，保持 null/空）。
const SUPPLEMENT_FIELDS: { key: keyof SupplementEntry; target: string }[] = [
  { key: 'commissionRaw', target: 'commissionRaw' },
  { key: 'positiveRateRaw', target: 'positiveRateRaw' },
  { key: 'influencerRaw', target: 'influencerRaw' },
  { key: 'todayRaw', target: 'todaySupplementRaw' },
  { key: 'yesterdayRaw', target: 'yesterdaySupplementRaw' },
  { key: 'seriesRaw', target: 'seriesRaw' },
  { key: 'videoCountRaw', target: 'videoCountRaw' },
  { key: 'contentHeatRaw', target: 'contentHeatRaw' },
];

function rowKeyOf(row: MatchableRow): string {
  return clean(row.productId) || clean(row.productUrl ?? row.url);
}

function matchIndex(rows: MatchableRow[], entry: SupplementEntry): number {
  const id = clean(entry.productId);
  if (id) {
    const byId = rows.findIndex((row) => clean(row.productId) === id);
    if (byId >= 0) return byId;
  }
  const url = clean(entry.productUrl);
  if (url) {
    return rows.findIndex((row) => clean(row.productUrl ?? row.url) === url);
  }
  return -1;
}

// 跨来源补数：同产品 ID/链接合并，已有不同值记为冲突但保留原值，缺值不覆盖，确保补数不被去重丢弃。
export function mergeSupplement<T extends Record<string, unknown>>(
  rows: T[],
  entries: SupplementEntry[],
): SupplementResult<T> {
  const next: Record<string, unknown>[] = rows.map((row) => ({ ...row }));
  const conflicts: SupplementConflict[] = [];
  let mergedCount = 0;
  let unmatched = 0;

  entries.forEach((entry) => {
    const index = matchIndex(next, entry);
    if (index < 0) {
      unmatched += 1;
      return;
    }
    const row = next[index];
    const rowKey = rowKeyOf(row);
    let touched = false;
    SUPPLEMENT_FIELDS.forEach(({ key, target }) => {
      const incoming = clean(entry[key] as string | null | undefined);
      if (!incoming) return; // 缺值保持 null，不覆盖。
      const existing = clean(row[target] as string | null | undefined);
      if (existing && existing !== incoming) {
        conflicts.push({
          rowKey,
          field: target,
          original: existing,
          incoming,
          source: entry.source,
        });
        return; // 冲突保留原值，不覆盖。
      }
      if (!existing) {
        row[target] = incoming;
        row[`${target}Source`] = entry.source;
        touched = true;
      }
    });
    if (touched) mergedCount += 1;
  });

  return { rows: next as T[], mergedCount, unmatched, conflicts };
}

// 三平台比价：规格/采集日期/价格任一缺失即待核，不自动计算价格优势。
export function evaluateCompareEntry(entry: PriceCompareEntry): EvaluatedCompare {
  const pendingReasons: string[] = [];
  if (entry.price === null || !Number.isFinite(entry.price)) pendingReasons.push('缺可比价格');
  if (!clean(entry.spec)) pendingReasons.push('缺规格，无法确认是否同款');
  if (!clean(entry.collectedAt)) pendingReasons.push('缺采集日期，无法判断时效');
  return {
    ...entry,
    status: pendingReasons.length > 0 ? 'pending' : 'comparable',
    pendingReasons,
  };
}

export interface FieldCoverage {
  field: string;
  label: string;
  filled: number;
  total: number;
  rate: number;
}

// 必需字段覆盖率：基于非空判定，帮助数据准备页提示缺口。
export function fieldCoverage<T extends Record<string, unknown>>(
  rows: T[],
  fields: { key: string; label: string; filled?: (row: T) => boolean }[],
): FieldCoverage[] {
  const total = rows.length;
  return fields.map(({ key, label, filled }) => ({
    field: key,
    label,
    total,
    filled: rows.filter((row) =>
      filled ? filled(row) : clean(row[key] as string | null | undefined).length > 0,
    ).length,
    rate: total === 0 ? 0 : rows.filter((row) =>
      filled ? filled(row) : clean(row[key] as string | null | undefined).length > 0,
    ).length / total,
  }));
}
