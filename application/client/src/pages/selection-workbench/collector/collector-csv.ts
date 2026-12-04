import { Engine } from '../engine.ts';
import type { CollectorResult } from './collector-types.ts';

const WINDOW_COLUMN = '罗盘窗口数据';

function isPlain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isEmptyPlain(value: unknown): boolean {
  return isPlain(value) && Object.keys(value).length === 0;
}

/**
 * Fill only genuinely missing keys. Existing source values always win, so a
 * collector run can never replace what the CSV already contains. Plain objects
 * are merged recursively, which keeps nested `rankProduct` payloads lossless.
 */
function fillMissing(existing: unknown, incoming: unknown): unknown {
  if (incoming === undefined) return existing;
  if (
    existing === undefined ||
    existing === null ||
    existing === '' ||
    isEmptyPlain(existing)
  ) {
    return incoming;
  }
  if (!isPlain(existing) || !isPlain(incoming)) return existing;
  const merged: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    merged[key] = fillMissing(existing[key], value);
  }
  return merged;
}

/** Source product IDs are strings; unsafe numeric IDs must not be silently rounded. */
function productIdentity(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  return '';
}

function mergedWindowJson(
  cell: string,
  product: Record<string, unknown> | undefined,
): string | null {
  const incoming = product?.windows;
  if (!isPlain(incoming) || !Object.keys(incoming).length) return null;
  const raw = String(cell ?? '').trim();
  if (!raw) return JSON.stringify(incoming);
  let existing: unknown;
  try {
    existing = JSON.parse(raw);
  } catch {
    // A malformed source cell is user data; leave it untouched instead of
    // replacing it with a partially understood structure.
    return null;
  }
  if (!isPlain(existing)) return null;
  const merged = fillMissing(existing, incoming);
  return JSON.stringify(merged) === JSON.stringify(existing)
    ? null
    : JSON.stringify(merged);
}

// Older local services keep images, provenance and window payloads in JSON but
// omit them from CSV. Match by product ID only; never join by title or
// overwrite a source-provided field.
export function completeCollectorCsv(result: CollectorResult): string {
  const [header, ...rows] = Engine.csvRows(result.csv);
  const idIndex = header?.indexOf('商品ID') ?? -1;
  if (idIndex < 0) return result.csv;
  const products = new Map<string, Record<string, unknown>>();
  for (const value of result.products ?? []) {
    if (!value || typeof value !== 'object') continue;
    const product = value as Record<string, unknown>;
    const id = productIdentity(product.productId);
    if (id) products.set(id, product);
  }
  const windowIndex = header.indexOf(WINDOW_COLUMN);
  const hasProductWindows = [...products.values()].some(
    (product) => isPlain(product.windows) && Object.keys(product.windows).length > 0,
  );
  const fields = ['商品主图', '来源页'].filter((name) => !header.includes(name));
  if (windowIndex < 0 && hasProductWindows) fields.push(WINDOW_COLUMN);
  if (!fields.length && windowIndex < 0) return result.csv;
  let changed = false;
  const output = [
    header.concat(fields),
    ...rows.map((sourceRow) => {
      const product = products.get(sourceRow[idIndex]);
      const row = [...sourceRow];
      const patch = fields.map((field) => {
        if (field === '商品主图') {
          return typeof product?.imageUrl === 'string' ? product.imageUrl : '';
        }
        if (field === WINDOW_COLUMN) {
          return isPlain(product?.windows)
            ? JSON.stringify(product.windows)
            : '';
        }
        if (!Array.isArray(product?.sourcePages)) return '';
        return product.sourcePages
          .filter((value) => {
            const page = isPlain(value) ? value.page : undefined;
            return typeof page === 'number' && Number.isInteger(page) && page > 0;
          })
          .map((value) => {
            const page = isPlain(value) ? value.page : '';
            const window = isPlain(value) ? value.window : '';
            return `${String(window ?? '')} 第${String(page)}页`;
          })
          .join('；');
      });
      if (windowIndex >= 0) {
        const merged = mergedWindowJson(String(row[windowIndex] ?? ''), product);
        if (merged !== null) {
          row[windowIndex] = merged;
          changed = true;
        }
      }
      if (!fields.length) return row;
      changed = changed || patch.some((value) => value !== '');
      return row.concat(patch);
    }),
  ];
  if (!changed && !fields.length) return result.csv;
  return '\uFEFF' + output.map((row) => row.map((value) => {
    const text = String(value ?? '');
    return '"' + (/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replace(/"/g, '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}
