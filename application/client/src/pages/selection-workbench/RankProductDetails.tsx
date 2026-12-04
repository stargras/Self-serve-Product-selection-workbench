import { useState, type FC } from 'react';
import { Package } from 'lucide-react';
import { Image } from '@client/src/components/ui/image';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';
import type { RankProductDisplay } from './rank-product';
import { RankVideoStrip } from './RankVideoStrip';

interface RankProductThumbProps {
  display: RankProductDisplay;
  alt: string;
  className?: string;
  width?: number;
  sizes?: string;
}

/** Product image only comes from a source-provided, credential-free http(s) URL. */
export const RankProductThumb: FC<RankProductThumbProps> = ({
  display,
  alt,
  className,
  width = 320,
  sizes = '(max-width: 900px) 45vw, 220px',
}) => {
  // 失败态与当前 src 绑定：换窗口换图后会自动重新加载，不会永久停在占位。
  const [failedSrc, setFailedSrc] = useState<string>('');
  const src = display.imageUrl;
  const failed = !!src && failedSrc === src;
  return src && !failed ? (
    <Image
      src={src}
      alt={alt}
      width={width}
      height={width}
      sizes={sizes}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
      onError={() => setFailedSrc(src)}
    />
  ) : (
    <div className={`rec-image-placeholder ${className ?? ''}`.trim()}>
      <Package aria-hidden="true" />
      <span>暂无商品图</span>
    </div>
  );
};

interface RankPriceBandProps {
  display: RankProductDisplay;
  compact?: boolean;
}

/** Price band stays a band: it is never treated as 客单价 or exact revenue. */
export const RankPriceBand: FC<RankPriceBandProps> = ({ display, compact }) => (
  <div className={`rec-rank-band${compact ? ' is-compact' : ''}`}>
    <span>商品价格带</span>
    <b>{display.priceBandText}</b>
  </div>
);

interface RankProductIdProps {
  display: RankProductDisplay;
}

export const RankProductId: FC<RankProductIdProps> = ({ display }) => (
  <p className="rec-rank-id">
    商品ID · {display.productId || '未提供'}
  </p>
);

interface RankProductFactsProps {
  display: RankProductDisplay;
}

/** Raw ranking columns in the selected window, keeping ranges and missing values. */
export const RankProductFacts: FC<RankProductFactsProps> = ({ display }) => (
  <dl className="rec-rank-facts">
    <div>
      <dt>榜单排名</dt>
      <dd>{display.rankText}</dd>
    </div>
    <div>
      <dt>排名变化</dt>
      <dd>{display.rankChangeText}</dd>
    </div>
    <div>
      <dt>新上榜</dt>
      <dd>{display.newOnRankText}</dd>
    </div>
    <div>
      <dt>短视频用户支付金额</dt>
      <dd>{display.gmvText}</dd>
    </div>
    <div>
      <dt>短视频点击次数</dt>
      <dd>{display.clicksText}</dd>
    </div>
    <div>
      <dt>短视频成交件数</dt>
      <dd>{display.qtyText}</dd>
    </div>
    <div>
      <dt>带货视频数</dt>
      <dd>{display.videosText}</dd>
    </div>
    <div>
      <dt>统计窗口</dt>
      <dd>
        {display.periodLabel}
        <small>时区：{display.period.timezone || '未提供'}</small>
      </dd>
    </div>
  </dl>
);

interface RankVideoListProps {
  display: RankProductDisplay;
}

/**
 * 详情与列表共用同一个视频条，避免两处语义分叉：
 * 封面只来自来源真实 cover_url，链接只打开原始来源页，不内嵌播放。
 */
export const RankVideoList: FC<RankVideoListProps> = ({ display }) => (
  <RankVideoStrip display={display} />
);

interface RankSourceLinkProps {
  display: RankProductDisplay;
}

export const RankSourceLink: FC<RankSourceLinkProps> = ({ display }) => (
  <div className="rec-rank-source">
    {display.detailUrl ? (
      <UniversalLink
        to={display.detailUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        打开商品来源 ↗（需罗盘登录权限）
      </UniversalLink>
    ) : (
      <span>未提供可用的商品详情链接。</span>
    )}
  </div>
);

interface RankProductDetailPanelProps {
  display: RankProductDisplay;
}

/** Dialog body for the currently selected window; shares the card's display. */
export const RankProductDetailPanel: FC<RankProductDetailPanelProps> = ({
  display,
}) => (
  <>
    <section>
      <h3>商品与统计窗口</h3>
      <p>{display.periodLabel}</p>
      <p>时区：{display.period.timezone || '未提供'}</p>
      <p>商品ID：{display.productId || '未提供'} · 店铺：{display.shopName || '未提供'}</p>
      <details>
        <summary>数据说明</summary>
        <p>
          商品字段：{display.source === 'window'
            ? '当前统计窗口'
            : display.source === 'legacy'
              ? '历史商品数据'
              : '未提供'}。商品价格带不是客单价或成交金额。
        </p>
      </details>
      <RankPriceBand display={display} />
      <RankSourceLink display={display} />
    </section>
    <section>
      <h3>榜单原文指标</h3>
      <RankProductFacts display={display} />
    </section>
    <section>
      <h3>带货短视频列表</h3>
      <RankVideoList display={display} />
    </section>
  </>
);
