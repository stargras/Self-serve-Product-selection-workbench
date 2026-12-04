// Client-side entry for the collector's own JSON export ("导出 JSON").
//
// Only the version 1 service result envelope is accepted:
//   { version: 1, name, csv, products, metadata }
// Either the CSV is reused as-is (completed by product ID) or, when the export
// has no CSV, products are converted with exactly the same column names as the
// local service's productsToCsv. The service module is never imported here.
import { completeCollectorCsv } from './collector-csv.ts';
import type { CollectorMetadata, CollectorResult } from './collector-types.ts';

export interface CollectorImportResult {
  name: string;
  csv: string;
  collection?: CollectorMetadata;
}

// Same header order and labels as collector-service-src/collector/protocol.mjs.
const IMPORT_CSV_HEADERS = [
  '产品名称',
  '产品所属类目',
  '客单价',
  '上架日期',
  '选品日期',
  '店铺名称',
  '选品来源',
  '近7天视频销量（区间）',
  '近7天视频销售额（区间）',
  '选品理由',
  '产品链接',
  '快照日期',
  '统计截止时间',
  '商品ID',
  '估计成交均价',
  '罗盘窗口数据',
  '罗盘详情数据',
];

function isPlain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  return (
    '"' +
    (/^[=+\-@\t\r]/.test(raw) ? "'" + raw : raw).replace(/"/g, '""') +
    '"'
  );
}

function displayBand(value: unknown): string {
  if (!isPlain(value)) return '';
  const lo = typeof value.lo === 'number' && Number.isFinite(value.lo) ? value.lo : null;
  const hi = typeof value.hi === 'number' && Number.isFinite(value.hi) ? value.hi : null;
  if (lo === null || hi === null) return '';
  return lo === hi ? String(lo) : `${lo}-${hi}`;
}

function nested(source: unknown, keys: readonly string[]): unknown {
  let current: unknown = source;
  for (const key of keys) {
    if (!isPlain(current)) return undefined;
    current = current[key];
  }
  return current;
}

function productIdentity(value: unknown, index: number): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(
        `第 ${index + 1} 个商品的数字商品ID超出安全整数范围，JSON 可能已丢失精度；请改用字符串ID导出。`,
      );
    }
    return String(value);
  }
  return '';
}

function normalizeProduct(value: unknown, index: number): Record<string, unknown> {
  if (!isPlain(value)) {
    throw new Error(`products[${index}] 不是对象，无法识别为采集商品。`);
  }
  const productId = productIdentity(value.productId, index);
  const name = text(value.name);
  if (!productId && !name) {
    throw new Error(`第 ${index + 1} 个商品既没有名称也没有商品ID，无法导入。`);
  }
  return { ...value, productId, name };
}

function normalizeMetadata(value: unknown): CollectorMetadata | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlain(value)) throw new Error('metadata 必须是对象；请使用服务导出的原始 JSON。');
  if (value.warnings !== undefined && !Array.isArray(value.warnings)) {
    throw new Error('metadata.warnings 必须是数组。');
  }
  return { ...value };
}

function productRow(product: Record<string, unknown>, date: string): unknown[] {
  const windows = isPlain(product.windows) ? product.windows : undefined;
  const week = windows && isPlain(windows.week) ? windows.week : undefined;
  const weekWindow = week && isPlain(week.window) ? week.window : undefined;
  const estimate = isPlain(product.estimatedPrice) ? product.estimatedPrice : undefined;
  const listingDate = nested(product.details, ['basic', 'data', 'listingDate']);
  const reason = `【近7天·罗盘短视频】${
    weekWindow
      ? `${text(weekWindow.begin)} 至 ${text(weekWindow.end)}`
      : '该商品无7天榜单记录'
  }；${
    estimate
      ? '成交均价为区间推算，仅供复核，不参与精确客单价筛选。'
      : '未提供精确客单价。'
  }`;
  return [
    text(product.name),
    text(product.categoryName),
    '',
    text(listingDate),
    '',
    text(product.shopName),
    '抖音电商罗盘',
    displayBand(week?.qty),
    displayBand(week?.gmv),
    reason,
    text(product.detailUrl),
    date,
    text(weekWindow?.end),
    text(product.productId),
    estimate && estimate.value !== null && estimate.value !== undefined
      ? estimate.value
      : '',
    JSON.stringify(windows ?? {}),
    JSON.stringify(product.details ?? {}),
  ];
}

function productsToCsv(
  products: readonly Record<string, unknown>[],
  date: string,
): string {
  const rows = products.map((product) => productRow(product, date));
  return (
    '\uFEFF' +
    [IMPORT_CSV_HEADERS, ...rows]
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n') +
    '\r\n'
  );
}

/**
 * Parse a collector JSON export into `{ name, csv, collection }`.
 * Throws with a human-readable reason for unknown shapes, versions, empty data
 * or unsafe numeric IDs; callers keep the previously loaded data untouched.
 */
export function parseCollectorImport(
  rawText: string,
  name: string,
): CollectorImportResult {
  const label = name.trim() || '采集结果 JSON';
  if (!rawText.trim()) throw new Error(`${label} 为空，未导入任何数据。`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(`${label} 不是有效 JSON（需 UTF-8 编码的服务结果文件）。`);
  }
  if (!isPlain(parsed)) {
    throw new Error(`${label} 结构未知：需要 {version, name, csv, products, metadata} 封装。`);
  }
  const envelope = parsed;
  if (envelope.version !== 1) {
    throw new Error(
      `${label} 版本不受支持（${String(envelope.version ?? '未提供')}），仅接受 version 1。`,
    );
  }
  const resultName = text(envelope.name);
  if (!resultName) throw new Error(`${label} 缺少结果名称（name），无法确认数据来源。`);

  const rawProducts = envelope.products;
  if (rawProducts !== undefined && rawProducts !== null && !Array.isArray(rawProducts)) {
    throw new Error(`${label} 的 products 必须是数组。`);
  }
  const products = Array.isArray(rawProducts)
    ? rawProducts.map((value, index) => normalizeProduct(value, index))
    : [];
  const csv = typeof envelope.csv === 'string' ? envelope.csv : '';
  if (!csv.trim() && !products.length) {
    throw new Error(`${label} 既没有 CSV 也没有商品记录，未导入任何数据。`);
  }
  const metadata = normalizeMetadata(envelope.metadata);
  const result: CollectorResult = {
    version: 1,
    name: resultName,
    csv,
    products,
    metadata: metadata ?? {},
  };
  const completed = csv.trim()
    ? completeCollectorCsv(result)
    : completeCollectorCsv({
        ...result,
        csv: productsToCsv(products, text(metadata?.date)),
      });
  if (!completed.trim()) throw new Error(`${label} 转换后没有可用商品。`);
  return {
    name: resultName,
    csv: completed,
    ...(metadata ? { collection: metadata } : {}),
  };
}
