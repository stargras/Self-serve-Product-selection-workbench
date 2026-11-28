// 去重纯函数：优先产品 ID，其次完整商品链接；品名相似不自动合并不同规格。
export interface DedupableRow {
  productId?: string | null;
  productUrl?: string | null;
  name?: string | null;
}

export interface DedupGroup {
  key: string;
  reason: 'productId' | 'url';
  kept: number;
  removed: number;
}

export interface DedupResult<T extends DedupableRow> {
  rows: T[];
  duplicateCount: number;
  groups: DedupGroup[];
}

const clean = (value: string | null | undefined): string =>
  String(value ?? '')
    .normalize('NFKC')
    .trim();

export function dedupeProducts<T extends DedupableRow>(rows: T[]): DedupResult<T> {
  const groups: DedupGroup[] = [];
  const removed = new Set<number>();
  const keepFirst = (
    keyOf: (row: T) => string,
    reason: DedupGroup['reason'],
    eligible: (index: number) => boolean,
  ) => {
    const seen = new Map<string, number>();
    rows.forEach((row, index) => {
      if (!eligible(index) || removed.has(index)) return;
      const key = keyOf(row);
      if (!key) return;
      const first = seen.get(key);
      if (first === undefined) {
        seen.set(key, index);
        return;
      }
      removed.add(index);
      const existing = groups.find((group) => group.key === key && group.reason === reason);
      if (existing) existing.removed += 1;
      else groups.push({ key, reason, kept: first, removed: 1 });
    });
  };

  // 第一优先级：产品 ID。
  keepFirst((row) => clean(row.productId), 'productId', () => true);
  // 第二优先级：完整商品链接（仅对仍保留的行）。
  keepFirst((row) => clean(row.productUrl), 'url', (index) => !removed.has(index));

  return {
    rows: rows.filter((_, index) => !removed.has(index)),
    duplicateCount: removed.size,
    groups,
  };
}
