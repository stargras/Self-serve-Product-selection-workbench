// 跨来源同 ID 合并：同一商品的多平台/多来源行做缺字段互补，冲突显式保留核对，绝不静默丢弃。

export interface MergeOrigin {
  source: string;
  sourceNote: string;
  sourceRow: number | string;
}

export interface MergeConflict {
  field: string;
  original: string;
  incoming: string;
  originalSource: string;
  incomingSource: string;
}

export interface FieldOrigin {
  field: string;
  value: string;
  source: string;
  sourceRow: number | string;
}

export interface MergeGroupReport {
  key: string;
  reason: 'productId' | 'url' | 'standalone';
  mergedRows: number;
  filledFields: string[];
  conflicts: MergeConflict[];
  fieldOrigins: FieldOrigin[];
  origins: MergeOrigin[];
}

export interface MergedRecord<T> {
  record: T;
  report: MergeGroupReport;
}

export interface MergeOptions<T> {
  idOf: (record: T) => string;
  urlOf: (record: T) => string;
  sourceOf: (record: T) => string;
  noteOf: (record: T) => string;
  rowOf: (record: T, index: number) => number | string;
  // 来源/分组键类字段不参与通用互补，各自保留到 origins。
  passthroughFields: string[];
}

const clean = (value: unknown): string => String(value ?? '').normalize('NFKC').trim();

export function mergeRecordsByIdentity<T extends Record<string, unknown>>(
  records: T[],
  options: MergeOptions<T>,
): MergedRecord<T>[] {
  const groups = new Map<string, { reason: 'productId' | 'url'; members: T[] }>();
  const standalone: T[] = [];

  records.forEach((record) => {
    const id = clean(options.idOf(record));
    const url = clean(options.urlOf(record));
    if (id) {
      const key = `id:${id}`;
      const group = groups.get(key);
      if (group) group.members.push(record);
      else groups.set(key, { reason: 'productId', members: [record] });
      return;
    }
    if (url) {
      const key = `url:${url}`;
      const group = groups.get(key);
      if (group) group.members.push(record);
      else groups.set(key, { reason: 'url', members: [record] });
      return;
    }
    standalone.push(record);
  });

  const output: MergedRecord<T>[] = [];

  groups.forEach((group, key) => {
    const [base, ...others] = group.members;
    const merged: Record<string, unknown> = { ...base };
    const report: MergeGroupReport = {
      key,
      reason: group.reason,
      mergedRows: group.members.length,
      filledFields: [],
      conflicts: [],
      fieldOrigins: [],
      origins: [],
    };
    const originOf = (record: T, index: number): MergeOrigin => ({
      source: clean(options.sourceOf(record)) || '未注明来源',
      sourceNote: clean(options.noteOf(record)),
      sourceRow: options.rowOf(record, index),
    });
    report.origins.push(originOf(base, 0));
    // 跟踪每个字段当前值的实际来源，冲突时原值来源可精确到填充它的那一行。
    const valueSource = new Map<string, string>();
    Object.keys(base).forEach((field) => {
      if (options.passthroughFields.includes(field)) return;
      if (clean(base[field])) valueSource.set(field, report.origins[0]?.source ?? '基线来源');
    });

    others.forEach((incoming, memberIndex) => {
      const incomingOrigin = originOf(incoming, memberIndex + 1);
      report.origins.push(incomingOrigin);
      Object.keys(incoming).forEach((field) => {
        if (options.passthroughFields.includes(field)) return;
        const incomingValue = clean(incoming[field]);
        if (!incomingValue) return;
        const baseValue = clean(merged[field]);
        if (!baseValue) {
          merged[field] = incoming[field];
          valueSource.set(field, incomingOrigin.source);
          if (!report.filledFields.includes(field)) report.filledFields.push(field);
          report.fieldOrigins.push({
            field,
            value: incomingValue,
            source: incomingOrigin.source,
            sourceRow: incomingOrigin.sourceRow,
          });
          return;
        }
        if (baseValue !== incomingValue) {
          report.conflicts.push({
            field,
            original: baseValue,
            incoming: incomingValue,
            originalSource: valueSource.get(field) ?? report.origins[0]?.source ?? '基线来源',
            incomingSource: incomingOrigin.source,
          });
        }
      });
    });

    output.push({ record: merged as T, report });
  });

  standalone.forEach((record, index) => {
    output.push({
      record,
      report: {
        key: `row:${options.rowOf(record, index)}`,
        reason: 'standalone',
        mergedRows: 1,
        filledFields: [],
        conflicts: [],
        fieldOrigins: [],
        origins: [
          {
            source: clean(options.sourceOf(record)) || '未注明来源',
            sourceNote: clean(options.noteOf(record)),
            sourceRow: options.rowOf(record, index),
          },
        ],
      },
    });
  });

  return output;
}
