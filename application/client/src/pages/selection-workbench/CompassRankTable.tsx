import type { FC } from 'react';
import { Table, type TableColumnsType } from '@lark-apaas/client-toolkit/antd-table';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';
import { Button } from '@client/src/components/ui/button';
import type { CompassRankTableRow } from './compass-rank-model';
import { RankProductThumb } from './RankProductDetails';
import { RankVideoStrip } from './RankVideoStrip';

interface CompassRankTableProps {
  rows: CompassRankTableRow[];
  onOpenDetail: (row: CompassRankTableRow) => void;
}

export const CompassRankTable: FC<CompassRankTableProps> = ({
  rows,
  onOpenDetail,
}) => {
  const columns: TableColumnsType<CompassRankTableRow> = [
    {
      title: '原榜排名',
      key: 'rank',
      fixed: 'left',
      width: 96,
      render: (_value: unknown, row: CompassRankTableRow) => (
        <div className="compass-rank-number-cell">
          <b className="compass-rank-number">{row.display.rankText}</b>
          {row.display.newOnRank === 'yes' && (
            <em className="compass-rank-tag">新上榜标记</em>
          )}
        </div>
      ),
    },
    {
      title: '商品',
      key: 'product',
      fixed: 'left',
      width: 320,
      render: (_value: unknown, row: CompassRankTableRow) => (
        <div className="compass-rank-product">
          <RankProductThumb
            display={row.display}
            alt={`${row.name} 主图`}
            width={56}
            sizes="56px"
            className="compass-rank-product-img"
          />
          <div className="compass-rank-product-body">
            <b title={row.name}>{row.name}</b>
            <small>
              {row.display.productId
                ? `商品ID ${row.display.productId}`
                : '商品ID 未提供'}
            </small>
            <span>商品价格带 · {row.display.priceBandText}</span>
            <small>
              {row.display.brandText === '未提供'
                ? '品牌：未提供'
                : `品牌：${row.display.brandText}`}
            </small>
            <small>
              {row.category} · {row.sourcePage}
            </small>
            {row.bindingIssue && (
              <small className="compass-rank-issue">
                窗口未绑定：{row.bindingIssue}
              </small>
            )}
          </div>
        </div>
      ),
    },
    {
      title: '带货短视频',
      key: 'videos',
      width: 360,
      render: (_value: unknown, row: CompassRankTableRow) => (
        <div className="compass-rank-video-cell">
          <RankVideoStrip display={row.display} compact />
          <small className="compass-rank-video-extra">
            短视频成交件数 · {row.display.qtyText}
          </small>
        </div>
      ),
    },
    {
      title: '店铺',
      key: 'shop',
      width: 156,
      render: (_value: unknown, row: CompassRankTableRow) => (
        <span className="compass-rank-text">
          {row.display.shopName || '未提供'}
        </span>
      ),
    },
    {
      title: '短视频用户支付金额',
      key: 'gmv',
      width: 168,
      render: (_value: unknown, row: CompassRankTableRow) => (
        <div className="compass-rank-metric-cell">
          <span className="compass-rank-metric">{row.display.gmvText}</span>
        </div>
      ),
    },
    {
      title: '短视频点击次数',
      key: 'clicks',
      width: 148,
      render: (_value: unknown, row: CompassRankTableRow) => (
        <div className="compass-rank-metric-cell">
          <span className="compass-rank-metric">{row.display.clicksText}</span>
        </div>
      ),
    },
    {
      title: '排名变化',
      key: 'rankChange',
      width: 132,
      render: (_value: unknown, row: CompassRankTableRow) => (
        <div className="compass-rank-metric-cell">
          <span className="compass-rank-text">
            {row.display.rankChangeText}
          </span>
        </div>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: 172,
      render: (_value: unknown, row: CompassRankTableRow) => (
        <div className="compass-rank-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenDetail(row)}
            aria-label={`查看 ${row.name} 的工作台榜单详情`}
          >
            榜单详情
          </Button>
          {row.display.detailUrl ? (
            <UniversalLink
              className="compass-rank-source-link"
              to={row.display.detailUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              原始详情 ↗
            </UniversalLink>
          ) : (
            <small className="compass-rank-missing">
              未提供原始详情链接
            </small>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="compass-rank-tablewrap">
      <Table<CompassRankTableRow>
        columns={columns}
        dataSource={rows}
        rowKey="key"
        pagination={false}
        virtual={rows.length >= 100}
        scroll={{ x: 1560, y: 620 }}
        size="small"
        tableLayout="fixed"
      />
    </div>
  );
};
