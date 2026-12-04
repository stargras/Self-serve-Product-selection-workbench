import type { FC } from 'react';
import {
  Table,
  type TableColumnsType,
} from '@lark-apaas/client-toolkit/antd-table';
import type { ServiceReportDetailRow } from './types.ts';

interface ReportDetailsTableProps {
  rows: readonly ServiceReportDetailRow[];
}

const show = (value: string): string => value || '未提供';

function dateCell(row: ServiceReportDetailRow): string {
  const begin = row.begin || '起始待核';
  const end = row.end || '截止待核';
  const zone = row.timezone ? ` · ${row.timezone}` : '';
  return `${row.windowLabel}：${begin} 至 ${end}${zone}`;
}

function sourceCell(row: ServiceReportDetailRow): string {
  const batch = row.datasetName || '批次未记录';
  const mode = row.datasetMode || '模式未记录';
  return `${row.source} / ${batch} / ${mode}`;
}

/**
 * Chapter 8 detail table. Values are the snapshot display strings; nothing is
 * parsed back into amounts. Paging and scrolling are local to this table.
 */
export const ReportDetailsTable: FC<ReportDetailsTableProps> = ({ rows }) => {
  const columns: TableColumnsType<ServiceReportDetailRow> = [
    {
      title: '商品',
      key: 'name',
      fixed: 'left',
      width: 220,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <div className="srv-detail-product">
          <b>{row.name}</b>
          <small>{row.category || '类目未提供'}</small>
        </div>
      ),
    },
    {
      title: '商品 ID',
      key: 'productId',
      width: 140,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <span className="srv-detail-text">{show(row.productId)}</span>
      ),
    },
    {
      title: '店铺',
      key: 'shopName',
      width: 160,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <span className="srv-detail-text">{show(row.shopName)}</span>
      ),
    },
    {
      title: '原榜排名',
      key: 'rankText',
      width: 110,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <span className="srv-detail-text">{show(row.rankText)}</span>
      ),
    },
    {
      title: '排名变化',
      key: 'rankChangeText',
      width: 120,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <span className="srv-detail-text">{show(row.rankChangeText)}</span>
      ),
    },
    {
      title: '价格带',
      key: 'priceBandText',
      width: 190,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <span className="srv-detail-text">{show(row.priceBandText)}</span>
      ),
    },
    {
      title: '支付金额（GMV）',
      key: 'gmvText',
      width: 160,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <span className="srv-detail-text">{show(row.gmvText)}</span>
      ),
    },
    {
      title: '点击次数',
      key: 'clicksText',
      width: 130,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <span className="srv-detail-text">{show(row.clicksText)}</span>
      ),
    },
    {
      title: '窗口日期',
      key: 'period',
      width: 190,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <span className="srv-detail-text">{dateCell(row)}</span>
      ),
    },
    {
      title: '来源 / 批次',
      key: 'source',
      width: 190,
      render: (_value: unknown, row: ServiceReportDetailRow) => (
        <span className="srv-detail-text">{sourceCell(row)}</span>
      ),
    },
  ];

  return (
    <div
      className="srv-table-wrap"
      role="region"
      aria-label="商品明细表（本次勾选快照），可局部横向滚动"
      tabIndex={0}
    >
      <Table<ServiceReportDetailRow>
        className="srv-table"
        columns={columns}
        dataSource={[...rows]}
        rowKey="key"
        size="middle"
        tableLayout="fixed"
        scroll={{ x: 1620, y: 460 }}
        pagination={{
          pageSize: 10,
          showSizeChanger: true,
          pageSizeOptions: [10, 20, 50],
          showTotal: (total: number) => `共 ${total} 款`,
        }}
      />
    </div>
  );
};

export default ReportDetailsTable;
