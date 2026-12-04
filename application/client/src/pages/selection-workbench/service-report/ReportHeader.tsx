import type { FC } from 'react';
import type { ServiceReportHeader } from './types.ts';

interface ReportHeaderProps {
  header: ServiceReportHeader;
}

/**
 * Report head: category, the pool's existing search keyword, the actual
 * window/date range, the pool price condition, sources and the selected count.
 * Every value is copied from the frozen snapshot; nothing is recomputed here.
 */
export const ReportHeader: FC<ReportHeaderProps> = ({ header }) => (
  <header className="srv-header">
    <div className="srv-header-head">
      <h3 className="srv-header-title">本批样本与统计口径</h3>
      <p className="srv-header-sample">{header.sampleNote}</p>
    </div>
    <dl className="srv-facts">
      <div>
        <dt>本批类目</dt>
        <dd>{header.categoryText}</dd>
      </div>
      <div>
        <dt>搜索关键词</dt>
        <dd>{header.keywordText}</dd>
      </div>
      <div>
        <dt>价格范围</dt>
        <dd>{header.priceRangeText}</dd>
      </div>
      <div>
        <dt>勾选款数</dt>
        <dd>{header.selectedCount} 款</dd>
      </div>
      <div>
        <dt>来源</dt>
        <dd>{header.sources.join('、') || '未记录'}</dd>
      </div>
      <div>
        <dt>原数据批次</dt>
        <dd>{header.datasetNames.join('、') || '未记录'}</dd>
      </div>
      <div>
        <dt>数据模式</dt>
        <dd>{header.datasetModes.join('、') || '未记录'}</dd>
      </div>
      <div>
        <dt>生成时间</dt>
        <dd>{header.generatedAt || '未记录'}</dd>
      </div>
    </dl>
    <div className="srv-window-block">
      <p className="srv-window-label">实际统计窗口与时间：{header.windowText}</p>
      {header.windows.length > 0 && (
        <ul className="srv-window-list">
          {header.windows.map((window) => (
            <li key={`${window.window}|${window.begin}|${window.end}`}>
              <b>{window.label}</b>
              <span>
                {window.begin || '起始日期待核'} 至{' '}
                {window.end || '截止日期待核'}
              </span>
              <span>{window.timezone || '时区未提供'}</span>
              <span>{window.productCount} 款</span>
              {!window.comparable && <em>起止待核，不与其他组比较</em>}
            </li>
          ))}
        </ul>
      )}
    </div>
    {header.priceRangeIsMixed && (
      <p className="srv-caution">
        各品入池价格条件不一致，报告头保留“多组价格条件”，不合并为单一范围。
      </p>
    )}
    <p className="srv-aux">{header.keywordNote}</p>
  </header>
);

export default ReportHeader;
