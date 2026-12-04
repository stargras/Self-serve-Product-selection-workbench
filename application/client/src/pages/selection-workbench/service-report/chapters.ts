// Chapter order is the fixed reading order of the 服务商格式 report.
// Only identifiers and labels live here so the sidebar navigation and the
// rendered sections cannot drift apart.
export interface ReportChapter {
  id: string;
  index: string;
  label: string;
}

export const REPORT_CHAPTERS: readonly ReportChapter[] = [
  { id: 'scale', index: '①', label: '市场规模与趋势' },
  { id: 'competition', index: '②', label: '市场竞争态势' },
  { id: 'price', index: '③', label: '价格带分布' },
  { id: 'selling-points', index: '④', label: '商品热销卖点' },
  { id: 'carriers', index: '⑤', label: '载体类型分布' },
  { id: 'city', index: '⑥', label: '货主城市分布' },
  { id: 'audience', index: '⑦', label: '买家人群分布' },
  { id: 'details', index: '⑧', label: '商品明细与下载' },
];

export const chapterDomId = (id: string): string => `srv-chapter-${id}`;
