import { Suspense, lazy, type FC, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@client/src/components/ui/button';
import { Skeleton } from '@client/src/components/ui/skeleton';
import type {
  ServiceReport,
  ServiceReportMissingDimension,
  ServiceReportMissingKey,
  ServiceReportPriceExcluded,
  ServiceReportScaleGroup,
} from './types.ts';
import { serviceReportMetricRange } from './model.ts';
import { chapterDomId } from './chapters.ts';

const ReportCharts = lazy(() => import('./ReportCharts'));
const ReportDetailsTable = lazy(() => import('./ReportDetailsTable'));

interface ReportSectionsProps {
  report: ServiceReport;
  onDownloadDetails: () => void;
}

interface ChapterProps {
  id: string;
  title: string;
  note: string;
  children: ReactNode;
}

const Chapter: FC<ChapterProps> = ({ id, title, note, children }) => {
  const domId = chapterDomId(id);
  return (
    <section id={domId} className="srv-chapter" aria-labelledby={`${domId}-title`}>
      <header className="srv-chapter-head">
        <h3 id={`${domId}-title`}>{title}</h3>
      </header>
      <p className="srv-chapter-note">{note}</p>
      {children}
    </section>
  );
};

const MissingCard: FC<{ entry: ServiceReportMissingDimension | undefined }> = ({
  entry,
}) =>
  entry ? (
    <div className="srv-missing">
      <b>{entry.label}：未取得</b>
      <p>{entry.reason}</p>
    </div>
  ) : null;

const ChartSkeleton: FC = () => (
  <div className="srv-chart-figure" role="status" aria-live="polite">
    <span className="srv-aux">价格分布图表加载中，数值表格随后显示。</span>
    <Skeleton className="h-4 w-48" />
    <Skeleton className="h-[300px] w-full" />
    <Skeleton className="h-20 w-full" />
  </div>
);

const TABLE_SKELETON_ROWS: readonly number[] = [0, 1, 2, 3, 4, 5];

const TableSkeleton: FC = () => (
  <div className="srv-table-wrap" role="status" aria-live="polite">
    <span className="srv-aux">商品明细表加载中。</span>
    <div className="srv-table-skeleton">
      {TABLE_SKELETON_ROWS.map((row) => (
        <Skeleton key={row} className="h-6 w-full" />
      ))}
    </div>
  </div>
);

const coverageText = (withValue: number, total: number): string =>
  `${withValue}/${total} 款有值`;

const namesOf = (
  map: ReadonlyMap<string, string>,
  keys: readonly string[],
): string => keys.map((key) => map.get(key) ?? key).join('、') || '见明细表';

function ScaleGroupCard({ group }: { group: ServiceReportScaleGroup }) {
  return (
    <div className="srv-block">
      <div className="srv-block-head">
        <b>{group.windowLabel}</b>
        <span className="srv-tag">
          {group.comparable ? '同源可比组' : '独立组，不与其他组比较'}
        </span>
        <span className="srv-aux">{group.productCount} 款</span>
      </div>
      <p className="srv-meta">
        {group.source} · {group.datasetName || '批次未记录'} ·{' '}
        {group.datasetMode || '模式未记录'}
      </p>
      <p className="srv-meta">
        {group.begin || '起始日期待核'} 至 {group.end || '截止日期待核'} ·{' '}
        {group.timezone || '时区未提供'}
      </p>
      <dl className="srv-metrics">
        {[
          {
            label: '短视频用户支付金额',
            range: serviceReportMetricRange(group.gmv),
            coverage: group.coverage.gmv,
          },
          {
            label: '短视频成交件数',
            range: serviceReportMetricRange(group.qty),
            coverage: group.coverage.qty,
          },
          {
            label: '短视频点击次数',
            range: serviceReportMetricRange(group.clicks),
            coverage: group.coverage.clicks,
          },
          {
            label: '带货视频数',
            range: serviceReportMetricRange(group.videos),
            coverage: group.coverage.videos,
          },
        ].map((metric) => (
          <div key={metric.label}>
            <dt>{metric.label}</dt>
            <dd>{metric.range}</dd>
            <dd className="srv-coverage">
              覆盖 {coverageText(metric.coverage.withValue, group.productCount)}
            </dd>
          </div>
        ))}
      </dl>
      {group.notes.length > 0 && (
        <ul className="srv-notes">
          {group.notes.map((note, index) => (
            <li key={`${note}-${index}`}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ExcludedRow({
  label,
  entry,
  names,
}: {
  label: string;
  entry: ServiceReportPriceExcluded;
  names: (keys: readonly string[]) => string;
}) {
  const raws = entry.raws.filter((raw) => raw && raw !== '未提供');
  return (
    <p className="srv-meta">
      <b>{label}</b>：{entry.count} 款
      {entry.count > 0 && `（${names(entry.productKeys)}）`}
      {raws.length > 0 && `；原值：${raws.join('、')}`}
    </p>
  );
}

/**
 * Chapters 1-8 in the fixed reading order. Each chapter reads only the frozen
 * snapshot; missing dimensions are shown inside the chapter they belong to and
 * never replaced by an inferred industry number.
 */
export const ReportSections: FC<ReportSectionsProps> = ({
  report,
  onDownloadDetails,
}) => {
  const detailNames = new Map<string, string>(
    report.details.map((detail): [string, string] => [detail.key, detail.name]),
  );
  const names = (keys: readonly string[]): string => namesOf(detailNames, keys);
  const missing = (key: ServiceReportMissingKey) =>
    report.missingDimensions.find((entry) => entry.key === key);

  const price = report.priceDistribution;
  const bucketTotal = price.buckets.reduce(
    (sum, bucket) => sum + bucket.count,
    0,
  );

  return (
    <div className="srv-sections">
      <Chapter
        id="scale"
        title="市场规模与趋势"
        note="金额与件数为来源区间汇总，不是市场总量、行业份额或增长趋势。"
      >
        {report.scaleGroups.length === 0 ? (
          <p className="srv-empty">未纳入任何商品，无法计算规模。</p>
        ) : (
          report.scaleGroups.map((group) => (
            <ScaleGroupCard key={group.key} group={group} />
          ))
        )}
        <div className="srv-block">
          <b>趋势与可比期</b>
          <p className="srv-aux">
            本次为单一窗口快照，不推算增长趋势，也不计算同比或环比；分组间只在同源、同批次、同窗口、同起止日期时才可横向比较。
          </p>
          <div className="srv-missing-grid">
            <MissingCard entry={missing('comparablePeriod')} />
            <MissingCard entry={missing('adSpend')} />
            <MissingCard entry={missing('impressions')} />
            <MissingCard entry={missing('roi')} />
          </div>
        </div>
      </Chapter>

      <Chapter
        id="competition"
        title="市场竞争态势"
        note="按同组店铺名称原文计数，没有店铺 ID，不推断竞争程度或市场份额。"
      >
        {report.competition.groups.length === 0 ? (
          <p className="srv-empty">同组没有可计数的店铺名称。</p>
        ) : (
          report.competition.groups.map((group) => (
            <div className="srv-block" key={group.key}>
              <div className="srv-block-head">
                <b>
                  {group.windowLabel} · {group.source}
                </b>
                <span className="srv-aux">
                  {group.productCount} 款 / {group.shopCount} 家店铺
                </span>
              </div>
              <p className="srv-meta">
                {group.begin || '起始日期待核'} 至{' '}
                {group.end || '截止日期待核'}
                {group.comparable ? '' : ' · 独立组，不与其他组比较'}
              </p>
              {group.shops.length > 0 ? (
                <ul className="srv-shop-list">
                  {group.shops.map((shop) => (
                    <li key={shop.shopName}>
                      <span className="srv-shop-name">{shop.shopName}</span>
                      <span className="srv-shop-bar" aria-hidden="true">
                        <i
                          style={{
                            width: `${Math.round(
                              (shop.productCount / group.productCount) * 100,
                            )}%`,
                          }}
                        />
                      </span>
                      <span className="srv-count">{shop.productCount} 款</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="srv-aux">同组没有可计数的店铺名称。</p>
              )}
              {group.missingShopCount > 0 && (
                <p className="srv-caution">
                  {group.missingShopCount} 款未提供店铺名称，属缺项，不推定为无店铺。
                </p>
              )}
            </div>
          ))
        )}
        <ul className="srv-notes">
          {report.competition.notes.map((note, index) => (
            <li key={`${note}-${index}`}>{note}</li>
          ))}
        </ul>
      </Chapter>

      <Chapter
        id="price"
        title="价格带分布"
        note="固定互斥价格档，半开区间 [下限, 上限)；每款商品最多计入一个价格档，跨价格档、缺价、无法解析各自单列。"
      >
        <Suspense fallback={<ChartSkeleton />}>
          <ReportCharts distribution={price} />
        </Suspense>
        <div className="srv-block">
          <b>未计入价格档与来源</b>
          <ExcludedRow
            label="跨价格档，未计入单一价格档"
            entry={price.spanning}
            names={names}
          />
          <ExcludedRow label="缺价格（未按 0）" entry={price.missing} names={names} />
          <ExcludedRow
            label="有原值但无法解析"
            entry={price.unparsed}
            names={names}
          />
          <p className="srv-aux">
            已计入价格档 {bucketTotal} 款，总样本 {price.total} 款；跨价格档、缺价、无法解析各自独立计数，商品不重复计入任一价格档。
          </p>
          <p className="srv-aux">
            价格带来源：平台窗口价格带 {price.sourceCounts.window} 款；遗留客单价/区间{' '}
            {price.sourceCounts.legacy} 款；缺价 {price.sourceCounts.missing} 款；
            无法解析 {price.sourceCounts.unparsed} 款。
          </p>
        </div>
        <ul className="srv-notes">
          {price.notes.map((note, index) => (
            <li key={`${note}-${index}`}>{note}</li>
          ))}
        </ul>
      </Chapter>

      <Chapter
        id="selling-points"
        title="商品热销卖点"
        note="仅规则识别商品标题中的字面线索，不代表真实热销原因，也不证明某个词推动了成交。"
      >
        {report.sellingPoints.clues.length > 0 ? (
          <div className="srv-scroll-x">
            <table className="srv-table-local">
              <caption>标题线索与匹配款数</caption>
              <thead>
                <tr>
                  <th scope="col">标题线索</th>
                  <th scope="col">匹配款数</th>
                  <th scope="col">识别规则</th>
                  <th scope="col">涉及商品</th>
                </tr>
              </thead>
              <tbody>
                {report.sellingPoints.clues.map((clue) => (
                  <tr key={clue.key}>
                    <th scope="row">{clue.label}</th>
                    <td>{clue.productCount}</td>
                    <td>{clue.rule}</td>
                    <td>{names(clue.productKeys)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="srv-empty">标题中未命中预设卖点线索。</p>
        )}
        <p className="srv-caution">
          {report.sellingPoints.clues[0]?.caveat ??
            '标题线索（规则生成），不代表真实热销原因。'}
        </p>
        {report.sellingPoints.unrecognized.length > 0 && (
          <div className="srv-block">
            <b>未识别预设词的标题（待人工核实）</b>
            <ul className="srv-name-list">
              {report.sellingPoints.unrecognized.map((entry) => (
                <li key={entry.key}>{entry.name}</li>
              ))}
            </ul>
            <p className="srv-aux">
              未识别不等于没有卖点；规则只覆盖有限的字面词。
            </p>
          </div>
        )}
        <ul className="srv-notes">
          {report.sellingPoints.notes.map((note, index) => (
            <li key={`${note}-${index}`}>{note}</li>
          ))}
        </ul>
      </Chapter>

      <Chapter
        id="carriers"
        title="载体类型分布"
        note="本次采集数据没有载体类型字段，无法计算视频/直播等载体占比，以下只列来源叠层原文与已返回素材数量。"
      >
        <dl className="srv-facts srv-facts-compact">
          <div>
            <dt>含来源叠层标记</dt>
            <dd>{report.carriers.withOverlayLabelCount} 款</dd>
          </div>
          <div>
            <dt>已返回视频素材商品</dt>
            <dd>{report.carriers.returnedVideoProducts} 款</dd>
          </div>
          <div>
            <dt>已返回视频素材条数</dt>
            <dd>{report.carriers.returnedVideoCount} 条</dd>
          </div>
        </dl>
        {report.carriers.overlayLabels.length > 0 ? (
          <div className="srv-scroll-x">
            <table className="srv-table-local">
              <caption>来源叠层标记原文（不是成交归因）</caption>
              <thead>
                <tr>
                  <th scope="col">叠层标记原文</th>
                  <th scope="col">款数</th>
                  <th scope="col">涉及商品</th>
                </tr>
              </thead>
              <tbody>
                {report.carriers.overlayLabels.map((entry) => (
                  <tr key={entry.label}>
                    <th scope="row">{entry.label}</th>
                    <td>{entry.productCount}</td>
                    <td>{names(entry.productKeys)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="srv-empty">没有可展示的来源叠层标记原文。</p>
        )}
        <MissingCard entry={missing('carrierType')} />
        <p className="srv-caution">
          本榜属于短视频榜，不等于 100% 视频成交；已知素材数量不代表全部载体来源。
        </p>
        <ul className="srv-notes">
          {report.carriers.notes.map((note, index) => (
            <li key={`${note}-${index}`}>{note}</li>
          ))}
        </ul>
      </Chapter>

      <Chapter
        id="city"
        title="货主城市分布"
        note="本次来源未提供货主城市字段，不能输出城市分布。"
      >
        <div className="srv-missing-grid">
          <MissingCard entry={missing('city')} />
        </div>
        <p className="srv-caution">
          不从店铺名称或商品标题解析地址，也不以平台地域大盘替代本次样本。
        </p>
      </Chapter>

      <Chapter
        id="audience"
        title="买家人群分布"
        note="本次来源未提供买家人群字段，不能输出人群分布。"
      >
        <div className="srv-missing-grid">
          <MissingCard entry={missing('audience')} />
        </div>
        <p className="srv-caution">
          不推断年龄、性别或消费层级，也不引用行业人群结论。
        </p>
      </Chapter>

      <Chapter
        id="details"
        title="商品明细与下载"
        note="以下为本次勾选快照逐品明细，下载内容与本表同源。"
      >
        <div className="srv-detail-head">
          <b>本次勾选快照 {report.details.length} 款</b>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="srv-download"
            onClick={onDownloadDetails}
          >
            <Download aria-hidden="true" />
            下载明细
          </Button>
        </div>
        <Suspense fallback={<TableSkeleton />}>
          <ReportDetailsTable rows={report.details} />
        </Suspense>
      </Chapter>
    </div>
  );
};

export default ReportSections;
