// Exports for the 服务商格式 report: Markdown (all eight chapters) and the
// selected-only CSV snapshot. Both read the frozen ServiceReport and never
// consult entries, storage or the clock.
import { reportMarkdown } from '../recommendation-model.ts';
import type { RecommendationReport } from '../recommendation-model.ts';
import type {
  ServiceReport,
  ServiceReportDetailRow,
  ServiceReportMissingDimension,
  ServiceReportScaleGroup,
} from './types.ts';
import { serviceReportMetricRange } from './model.ts';

/**
 * Independent Markdown escaping for source/user text. It prevents a product
 * name, note or shop name from injecting headings, tables, links or raw HTML
 * into the generated document.
 */
function esc(value: unknown): string {
  return (value === null || value === undefined ? '' : String(value))
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_{}[\]()#+!|~]/g, '\\$&')
    .replace(/\r?\n/g, ' / ');
}

function table(headers: readonly string[], rows: readonly string[][]): string[] {
  return [
    `| ${headers.map(esc).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(esc).join(' | ')} |`),
  ];
}

function coverageText(withValue: number, total: number): string {
  return `${withValue}/${total}`;
}

function periodText(group: ServiceReportScaleGroup): string {
  return `${group.begin || '起始待核'} 至 ${group.end || '截止待核'}`;
}

function batchText(group: ServiceReportScaleGroup): string {
  const dataset = group.datasetName || '未记录';
  const mode = group.datasetMode || '未记录';
  return `${group.source} / ${dataset} / ${mode}`;
}

function namesOf(
  detailMap: ReadonlyMap<string, ServiceReportDetailRow>,
  keys: readonly string[],
): string {
  return keys
    .map((key) => detailMap.get(key)?.name ?? key)
    .join('、');
}

function missingByKey(
  report: ServiceReport,
  key: ServiceReportMissingDimension['key'],
): ServiceReportMissingDimension | undefined {
  return report.missingDimensions.find((entry) => entry.key === key);
}

function limitationLines(
  report: ServiceReport,
  keys: readonly ServiceReportMissingDimension['key'][],
): string[] {
  const entries = keys
    .map((key) => missingByKey(report, key))
    .filter((entry): entry is ServiceReportMissingDimension => !!entry);
  if (!entries.length) return ['- 该项数据已具备。'];
  return entries.map((entry) => `- 缺项：${entry.label}。${entry.reason}`);
}

/** Demote legacy headings so the embedded old report cannot break chapter order. */
function demoteHeadings(markdown: string): string {
  return markdown
    .split('\n')
    .map((line) => {
      const match = line.match(/^(#{1,3}) /);
      if (!match) return line;
      return `${'#'.repeat(match[1].length + 3)} ${line.slice(match[1].length + 1)}`;
    })
    .join('\n');
}

function headerLines(report: ServiceReport): string[] {
  const header = report.header;
  return [
    '## 报告头',
    '',
    ...table(
      ['项目', '内容'],
      [
        ['报告', header.title],
        ['本批类目', header.categoryText],
        ['关键词', header.keywordText],
        ['统计窗口', header.windowText],
        ['价格范围', header.priceRangeText],
        ['来源', header.sources.join('、') || '未记录'],
        ['原数据批次', header.datasetNames.join('、') || '未记录'],
        ['数据模式', header.datasetModes.join('、') || '未记录'],
        ['勾选款数', String(header.selectedCount)],
        ['生成时间', header.generatedAt || '未记录'],
      ],
    ),
    '',
    `> ${esc(header.sampleNote)}`,
    `> ${esc(header.keywordNote)}`,
    '',
  ];
}

function summaryLines(report: ServiceReport): string[] {
  const summary = report.summary;
  return [
    '## 规则摘要（可收起）',
    '',
    `> ${esc(summary.disclosure)}`,
    '',
    '### 有依据的发现',
    '',
    ...summary.findings.map(
      (item) => `- ${esc(item.text)}（依据：${esc(item.basis)}）`,
    ),
    '',
    '### 建议动作',
    '',
    ...summary.actions.map(
      (item) => `- ${esc(item.text)}（依据：${esc(item.basis)}）`,
    ),
    '',
  ];
}

function limitLines(report: ServiceReport): string[] {
  return [
    '## 数据与口径限制',
    '',
    `- ${esc(report.header.sampleNote)}`,
    ...report.limits.map((limit) => `- ${esc(limit)}`),
    '',
    ...(report.header.priceRangeIsMixed
      ? ['- 各品入池价格条件不一致，报告头已标明“多组价格条件”，不合并为单一范围。', '']
      : []),
  ];
}

function scaleLines(report: ServiceReport): string[] {
  const groups = report.scaleGroups;
  const lines = [
    '## 一、市场规模与趋势',
    '',
    '> 仅本次入选样本；金额与件数均为来源区间汇总，不是市场总量或行业份额。',
    '',
  ];
  if (!groups.length) {
    lines.push('未纳入任何商品，无法计算规模。', '');
  } else {
    lines.push(
      ...table(
        [
          '分组',
          '来源 / 批次 / 模式',
          '窗口',
          '起止',
          '时区',
          '款数',
          'GMV 区间',
          'GMV 覆盖',
          '销量区间',
          '销量覆盖',
          '点击区间',
          '视频数区间',
        ],
        groups.map((group) => [
          group.comparable ? '同源可比' : '独立（不可比）',
          batchText(group),
          group.windowLabel,
          periodText(group),
          group.timezone || '未提供',
          String(group.productCount),
          serviceReportMetricRange(group.gmv),
          coverageText(group.coverage.gmv.withValue, group.productCount),
          serviceReportMetricRange(group.qty),
          coverageText(group.coverage.qty.withValue, group.productCount),
          serviceReportMetricRange(group.clicks),
          serviceReportMetricRange(group.videos),
        ]),
      ),
      '',
      '### 分组说明',
      '',
      ...groups.flatMap((group) => [
        `- ${esc(
          `${group.windowLabel} · ${periodText(group)} · ${batchText(group)}`,
        )}（${group.productCount} 款）`,
        ...group.notes.map((note) => `  - ${esc(note)}`),
      ]),
      '',
    );
  }
  lines.push(
    '### 趋势与可比期',
    '',
    '本次为单一窗口快照，不推算增长趋势，也不计算同比或环比；逐日明细如存在，仅保留在第八章旧版逐品依据原文中。',
    '',
    ...limitationLines(report, ['comparablePeriod', 'adSpend', 'impressions', 'roi']),
    '',
  );
  return lines;
}

function competitionLines(report: ServiceReport): string[] {
  const competition = report.competition;
  const rows: string[][] = [];
  const notes: string[] = [];
  for (const group of competition.groups) {
    const window = `${group.windowLabel} · ${
      group.begin || '起始待核'
    } 至 ${group.end || '截止待核'}`;
    const batch = `${group.source} / ${group.datasetName || '未记录'}`;
    if (!group.shops.length) {
      rows.push([window, batch, '未提供店铺名称', '0']);
    }
    for (const shop of group.shops) {
      rows.push([
        window,
        batch,
        shop.shopName,
        String(shop.productCount),
      ]);
    }
    if (group.missingShopCount > 0) {
      notes.push(
        `${group.windowLabel} 分组有 ${group.missingShopCount} 款商品缺少店铺名称，见明细表。`,
      );
    }
  }
  return [
    '## 二、市场竞争态势',
    '',
    '> 仅按同组店铺名称原文计数；没有店铺 ID，不推断竞争程度或市场份额。',
    '',
    ...(rows.length
      ? table(['同组窗口', '来源 / 批次', '店铺名称', '入选款数'], rows)
      : ['同组没有可计数的店铺名称。']),
    '',
    ...competition.notes.map((note) => `- ${esc(note)}`),
    ...notes.map((note) => `- ${esc(note)}`),
    ...(report.competition.groups.some((group) => !group.comparable)
      ? ['- 含缺起止日期或来源不一致的独立分组，不与同源可比组横比。']
      : []),
    '',
  ];
}

function priceLines(
  report: ServiceReport,
  detailMap: ReadonlyMap<string, ServiceReportDetailRow>,
): string[] {
  const price = report.priceDistribution;
  const excluded = (
    label: string,
    entry: { count: number; productKeys: string[]; raws: string[] },
  ): string => {
    if (!entry.count) return `- ${esc(label)}：0 款`;
    const names = esc(namesOf(detailMap, entry.productKeys) || '见明细');
    const raws = entry.raws.filter((raw) => raw && raw !== '未提供');
    return `- ${esc(label)}：${entry.count} 款（${names}）${
      raws.length ? `；原值：${esc(raws.join('、'))}` : ''
    }`;
  };
  return [
    '## 三、价格带分布',
    '',
    '> 固定互斥价格档，半开区间 [下限, 上限)；每品最多计入一个价格档，跨价格档与缺价单列，不重复计数。',
    '',
    ...table(
      ['价格带', '边界', '款数', '商品'],
      price.buckets.map((bucket) => [
        bucket.label,
        bucket.max === null
          ? `≥ ${bucket.min}`
          : `${bucket.min} ≤ 价格 < ${bucket.max}`,
        String(bucket.count),
        namesOf(detailMap, bucket.productKeys),
      ]),
    ),
    '',
    excluded('跨价格档，未计入单一价格档', price.spanning),
    excluded('缺价格（未按 0）', price.missing),
    excluded('有原值但无法解析', price.unparsed),
    '',
    `- 已计入价格档 ${price.buckets.reduce((sum, bucket) => sum + bucket.count, 0)} 款，总样本 ${price.total} 款；跨价格档、缺价、无法解析各自独立计数。`,
    `- 价格带来源计数：平台窗口价格带 ${price.sourceCounts.window} 款；遗留客单价/区间 ${price.sourceCounts.legacy} 款；缺价 ${price.sourceCounts.missing} 款；无法解析 ${price.sourceCounts.unparsed} 款。`,
    ...price.notes.map((note) => `- ${esc(note)}`),
    '',
  ];
}

function sellingLines(
  report: ServiceReport,
  detailMap: ReadonlyMap<string, ServiceReportDetailRow>,
): string[] {
  const selling = report.sellingPoints;
  return [
    '## 四、商品热销卖点',
    '',
    '> 仅列出商品标题中预设卖点词的字面线索（规则生成），不代表真实热销原因。',
    '',
    ...(selling.clues.length
      ? table(
          ['标题线索', '命中款数', '匹配规则', '商品'],
          selling.clues.map((clue) => [
            clue.label,
            String(clue.productCount),
            clue.rule,
            namesOf(detailMap, clue.productKeys),
          ]),
        )
      : ['标题中未识别到预设卖点词。']),
    '',
    `- 未识别到预设词的标题 ${selling.unrecognized.length} 款，列为原始标题线索待人工核实：${
      selling.unrecognized.map((entry) => esc(entry.name)).join('、') ||
      '无'
    }。`,
    ...selling.notes.map((note) => `- ${esc(note)}`),
    '',
  ];
}

function carrierLines(report: ServiceReport): string[] {
  const carriers = report.carriers;
  return [
    '## 五、载体类型分布',
    '',
    '> 无明确载体类型字段，无法输出视频/直播载体占比；以下仅为来源标记和素材数量。',
    '',
    ...(carriers.overlayLabels.length
      ? table(
          ['来源叠层标记', '涉及款数'],
          carriers.overlayLabels.map((entry) => [
            entry.label,
            String(entry.productCount),
          ]),
        )
      : ['没有明确的来源叠层标记。']),
    '',
    `- 已返回短视频素材（非载体占比）：${carriers.returnedVideoProducts} 款商品，共 ${carriers.returnedVideoCount} 条已返回素材。`,
    ...limitationLines(report, ['carrierType']),
    ...carriers.notes.map((note) => `- ${esc(note)}`),
    '',
  ];
}

function cityLines(report: ServiceReport): string[] {
  return [
    '## 六、货主城市分布',
    '',
    '> 本次采集数据没有货主城市字段，不输出城市排行，也不从店铺名或标题解析地址。',
    '',
    ...limitationLines(report, ['city']),
    '',
  ];
}

function audienceLines(report: ServiceReport): string[] {
  return [
    '## 七、买家人群分布',
    '',
    '> 本次采集数据没有买家人群字段，不输出年龄、性别或消费层级分布。',
    '',
    ...limitationLines(report, ['audience']),
    '',
  ];
}

function detailLines(
  report: ServiceReport,
  original: RecommendationReport,
): string[] {
  const details = report.details;
  return [
    '## 八、商品明细与下载',
    '',
    '> 明细与下载都只包含生成报告时勾选的商品快照；未勾选商品、后续新采集数据不会进入。',
    '',
    ...(details.length
      ? table(
          [
            '商品',
            '商品 ID',
            '店铺',
            '窗口',
            '起止',
            '来源 / 批次',
            '原榜名次',
            '名次变化',
            '价格带',
            '支付金额',
            '点击次数',
            '成交件数',
            '视频数',
            '入池时间',
            '备注',
          ],
          details.map((detail) => [
            detail.name,
            detail.productId || '未提供',
            detail.shopName || '未提供',
            detail.windowLabel,
            `${detail.begin || '起始待核'} 至 ${detail.end || '截止待核'}`,
            `${detail.source} / ${detail.datasetName || '未记录'}`,
            detail.rankText,
            detail.rankChangeText,
            `${detail.priceBandText}（${
              detail.priceBandSource === 'window'
                ? '平台窗口价格带'
                : detail.priceBandSource === 'legacy'
                  ? '遗留客单价/区间'
                  : detail.priceBandSource === 'unparsed'
                    ? '无法解析'
                    : '未提供'
            }）`,
            detail.gmvText,
            detail.clicksText,
            detail.qtyText,
            detail.videosText,
            detail.selectedAt || '未记录',
            detail.note || '',
          ]),
        )
      : ['本次没有纳入报告的勾选商品。']),
    '',
    '### 下载字段',
    '',
    'CSV 仅包含本次勾选快照，字段：商品名称、商品 ID、店铺名称、统计窗口、统计开始、统计结束、时区、来源、原数据批次、数据模式、原榜名次、原榜名次变化、价格带、价格带来源、短视频用户支付金额、短视频点击次数、短视频成交件数、带货视频数、来源叠层标记、已返回视频条数、入池时间、备注。',
    '',
    '### 附：旧版逐品依据（原样保留，仅降低标题层级）',
    '',
    '> 以下为旧版报告原文，保留人工证据、自然日明细和逐品依据；其中内容不改变本报告八章口径。',
    '',
    demoteHeadings(reportMarkdown(original)),
    '',
  ];
}

/** Full eight-chapter Markdown for the 服务商格式 report. */
export function serviceReportMarkdown(
  report: ServiceReport,
  original: RecommendationReport,
): string {
  const detailMap = new Map(
    report.details.map((detail) => [detail.key, detail]),
  );
  return [
    '# 详细选品报告（服务商格式）',
    '',
    ...headerLines(report),
    ...summaryLines(report),
    ...limitLines(report),
    ...scaleLines(report),
    ...competitionLines(report),
    ...priceLines(report, detailMap),
    ...sellingLines(report, detailMap),
    ...carrierLines(report),
    ...cityLines(report),
    ...audienceLines(report),
    ...detailLines(report, original),
  ].join('\n');
}

const PRICE_SOURCE_TEXT: Record<
  ServiceReportDetailRow['priceBandSource'],
  string
> = {
  window: '平台窗口价格带',
  legacy: '遗留客单价/区间',
  missing: '未提供',
  unparsed: '无法解析',
};

const CSV_HEADERS: readonly string[] = [
  '商品名称',
  '商品ID',
  '店铺名称',
  '统计窗口',
  '统计开始',
  '统计结束',
  '时区',
  '来源',
  '原数据批次',
  '数据模式',
  '原榜名次',
  '原榜名次变化',
  '价格带',
  '价格带来源',
  '短视频用户支付金额',
  '短视频点击次数',
  '短视频成交件数',
  '带货视频数',
  '来源叠层标记',
  '已返回视频条数',
  '入池时间',
  '备注',
];

/** Quote every cell and neutralise spreadsheet formula prefixes. */
function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const guarded = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${guarded.replace(/"/g, '""')}"`;
}

/** UTF-8 BOM + CRLF CSV of the selected snapshot only. */
export function serviceReportCsv(report: ServiceReport): string {
  const rows = report.details.map((detail) => [
    detail.name,
    detail.productId,
    detail.shopName,
    detail.windowLabel,
    detail.begin,
    detail.end,
    detail.timezone,
    detail.source,
    detail.datasetName,
    detail.datasetMode,
    detail.rankText,
    detail.rankChangeText,
    detail.priceBandText,
    PRICE_SOURCE_TEXT[detail.priceBandSource],
    detail.gmvText,
    detail.clicksText,
    detail.qtyText,
    detail.videosText,
    detail.videoOverlayLabel,
    String(detail.returnedVideoCount),
    detail.selectedAt,
    detail.note,
  ]);
  const lines = [CSV_HEADERS, ...rows].map((row) =>
    row.map(csvCell).join(','),
  );
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
