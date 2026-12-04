import { getRankProductDisplay } from './rank-product.ts';
import type { Candidate, MetricWindow } from './recommendation-model.ts';

function sourceText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  const range: Record<string, unknown> = value as Record<string, unknown>;
  if (typeof range.raw === 'string' && range.raw !== '') return range.raw;
  const lo: unknown = range.lo ?? range.min;
  const hi: unknown = range.hi ?? range.max;
  if (typeof lo === 'number' && typeof hi === 'number') {
    return lo === hi ? String(lo) : `${lo}–${hi}`;
  }
  return JSON.stringify(value);
}

function csvCell(value: unknown): string {
  const text: string = sourceText(value);
  const safe: string = /^[=+@\t\r]/u.test(text) || /^-\D/u.test(text)
    ? `'${text}`
    : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function recommendationMarketCsv(
  items: readonly Candidate[],
  window: MetricWindow,
): string {
  const headers: string[] = [
    '商品ID', '产品名称', '产品所属类目', '店铺名称', '客单价',
    '商品价格带', '排名', '排名变化', '新上榜标记',
    '短视频用户支付金额（元）', '短视频成交件数', '短视频点击次数（次）',
    '带货视频数', '带货短视频', '视频叠层标记', '品牌',
    '统计窗口', '统计开始时间', '统计结束时间', '统计时区', '统计截止时间',
    '选品来源', '来源说明', '来源页', '商品链接', '原始详情入口', '商品主图',
    '罗盘窗口数据', '罗盘详情数据', '上架日期', '选品日期', '销量',
    '近7天视频销量（区间）', '近7天视频销售额（区间）', '估计成交均价',
    '商品售价', '商品介绍', '选品理由', '是否选中及原因',
    '佣金比例', '好评率', '在售达人数', '是否品牌旗舰店',
    '近24小时销量', '前24小时销量', '3-7日销量序列', '1688拿货价',
    '内容热度', '同行打法', '评价摘要', '直播间比价价', '直播间链接',
    '直播间规格', '拼多多价格', '拼多多链接', '拼多多规格', '商品规格',
  ];
  const rows: unknown[][] = items.map((item: Candidate) => {
    const row: Record<string, unknown> = item.row;
    const windows: Record<string, unknown> | null = row.compassWindows as Record<string, unknown> | null;
    const metrics: Record<string, unknown> = (windows?.[window] ?? {}) as Record<string, unknown>;
    const rankProduct: Record<string, unknown> = (metrics.rankProduct ?? {}) as Record<string, unknown>;
    const view = getRankProductDisplay(item.row, window);
    const period: Record<string, unknown> = (metrics.window ?? {}) as Record<string, unknown>;
    return [
      row.productId, row.name, row.category, view.shopName,
      row.priceRaw ?? row.price,
      view.priceBandSource === 'window' ? rankProduct.priceBand : view.priceBandRaw,
      metrics.rank, metrics.rankChangeText || metrics.rankChange, metrics.newOnRank,
      metrics.gmv, metrics.qty, metrics.clicks, metrics.videos,
      rankProduct.topVideos, rankProduct.videoOverlayLabel, rankProduct.brand,
      period.label || window, period.begin, period.end, period.timezone, row.statsEnd,
      row.source, row.sourceNoteRaw, row.sourcePage, row.url, view.detailUrl, view.imageUrl,
      windows && Object.keys(windows).length ? JSON.stringify(windows) : '',
      row.compassDetails ? JSON.stringify(row.compassDetails) : '',
      row.date, row.recordDate, row.sales, row.videoQty, row.videoGmv, row.estimatedPrice,
      row.salePrice, row.intro, row.reason, row.decision,
      row.commissionRaw, row.positiveRateRaw, row.influencerRaw, row.flagshipRaw,
      row.qty24h, row.previous24h, row.seriesRaw, row.purchasePriceRaw,
      row.contentHeatRaw, row.peerPlay, row.reviewSummary, row.livePriceRaw,
      row.liveUrlRaw, row.liveSpecRaw, row.pddPriceRaw, row.pddUrlRaw,
      row.pddSpecRaw, row.specRaw,
    ];
  });
  return '\uFEFF' + [headers, ...rows]
    .map((row: unknown[]) => row.map(csvCell).join(','))
    .join('\r\n') + '\r\n';
}
