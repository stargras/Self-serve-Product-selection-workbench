import { Engine } from '../engine.ts';
import type { CollectorResult } from './collector-types.ts';

// Older local services keep images and page provenance in JSON but omit them from CSV.
// Match by product ID only; never join by title or overwrite a source-provided field.
export function completeCollectorCsv(result: CollectorResult): string {
  const [header, ...rows] = Engine.csvRows(result.csv);
  const idIndex = header?.indexOf('商品ID') ?? -1;
  if (idIndex < 0) return result.csv;
  const products = new Map<string, Record<string, unknown>>();
  for (const value of result.products ?? []) {
    if (!value || typeof value !== 'object') continue;
    const product = value as Record<string, unknown>;
    if (product.productId != null) products.set(String(product.productId), product);
  }
  const fields = ['商品主图', '来源页'].filter(name => !header.includes(name));
  if (!fields.length) return result.csv;
  const output = [header.concat(fields), ...rows.map(row => {
    const p = products.get(row[idIndex]);
    return row.concat(fields.map(field => {
      if (field === '商品主图') return typeof p?.imageUrl === 'string' ? p.imageUrl : '';
      if (!Array.isArray(p?.sourcePages)) return '';
      return p.sourcePages.filter(v => v && Number.isInteger(v.page) && v.page > 0)
        .map(v => `${String(v.window ?? '')} 第${v.page}页`).join('；');
    }));
  })];
  return '\uFEFF' + output.map(row => row.map(value => {
    const text = String(value ?? '');
    return '"' + (/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replace(/"/g, '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}
