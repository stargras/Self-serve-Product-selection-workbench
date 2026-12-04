import type { FC } from 'react';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import type { ServiceReportPriceDistribution } from './types.ts';

interface ReportChartsProps {
  distribution: ServiceReportPriceDistribution;
}

interface ChartCategory {
  label: string;
  count: number;
}

/**
 * Price distribution chart. Loaded lazily by the section (see ReportSections)
 * so ECharts never enters the page entry chunk. Counts come straight from the
 * frozen snapshot: each product is in at most one bucket, and spanning /
 * missing / unparsed are separate bars instead of being folded into a bucket.
 */
const ReportCharts: FC<ReportChartsProps> = ({ distribution }) => {
  const categories: ChartCategory[] = [
    ...distribution.buckets.map((bucket) => ({
      label: bucket.label,
      count: bucket.count,
    })),
    { label: '跨价格档，未计入单一价格档', count: distribution.spanning.count },
    { label: '缺价（未按 0）', count: distribution.missing.count },
    { label: '有值但无法解析', count: distribution.unparsed.count },
  ];

  const option: EChartsOption = {
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      axisPointer: { type: 'shadow' },
    },
    legend: {
      type: 'scroll',
      bottom: 0,
      data: ['商品款数'],
    },
    grid: {
      left: '3%',
      right: '4%',
      top: 24,
      bottom: '30%',
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      boundaryGap: true,
      data: categories.map((entry) => entry.label),
      axisLabel: { interval: 0, rotate: 30, fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      name: '款数',
      minInterval: 1,
    },
    series: [
      {
        name: '商品款数',
        type: 'bar',
        barMaxWidth: 48,
        data: categories.map((entry, index) => ({
          value: entry.count,
          itemStyle: {
            color: index < distribution.buckets.length ? '#2e5e47' : '#a8b89a',
            borderRadius: [4, 4, 0, 0],
          },
        })),
      },
    ],
  };

  return (
    <figure className="srv-chart-figure" aria-labelledby="srv-price-chart-title">
      <figcaption id="srv-price-chart-title" className="srv-chart-caption">
        价格带分布（每款商品最多计入一个价格档，跨价格档与缺价单列）
      </figcaption>
      <ReactECharts
        option={option}
        theme="ud"
        className="srv-chart"
        notMerge
        lazyUpdate
      />
      <div className="srv-scroll-x">
        <table className="srv-table-local srv-chart-values">
          <caption>图表数值（可读取）</caption>
          <thead>
            <tr>
              <th scope="col">分类</th>
              <th scope="col">款数</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((entry) => (
              <tr key={entry.label}>
                <th scope="row">{entry.label}</th>
                <td>{entry.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
};

export default ReportCharts;
