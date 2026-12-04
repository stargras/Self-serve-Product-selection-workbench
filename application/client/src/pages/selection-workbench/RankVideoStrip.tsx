import { useState, type FC } from 'react';
import { Image } from '@client/src/components/ui/image';
import { Button } from '@client/src/components/ui/button';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';
import { formatRankJson, type RankProductDisplay } from './rank-product';
import './rank-video.css';

/** 默认展示条数；其余按每页 20 条展开，最多渲染 100 条。 */
export const RANK_VIDEO_INITIAL_COUNT = 5;
export const RANK_VIDEO_PAGE_SIZE = 20;
export const RANK_VIDEO_RENDER_LIMIT = 100;

const COVER_WIDTH = 96;
const COVER_WIDTH_COMPACT = 72;

const OVERLAY_SOURCE_TEXT: Record<
  RankProductDisplay['videoOverlaySource'],
  string
> = {
  window: '窗口原文',
  legacy: '旧字段回退',
  missing: '来源未提供',
};

interface RankVideoCoverProps {
  src: string;
  alt: string;
  compact?: boolean;
}

/**
 * 封面只用来源提供且已通过安全校验的 URL。
 * 失败状态与当前 src 绑定：换窗口换图后自动重新尝试，不会永久停在失败态。
 */
const RankVideoCover: FC<RankVideoCoverProps> = ({ src, alt, compact }) => {
  const [failedSrc, setFailedSrc] = useState<string>('');
  const width = compact ? COVER_WIDTH_COMPACT : COVER_WIDTH;
  const sizeText = `${width}px`;

  if (!src) {
    return (
      <div
        className={`rec-video-cover rec-video-cover-fallback${
          compact ? ' is-compact' : ''
        }`}
      >
        <span>封面未提供</span>
      </div>
    );
  }

  if (failedSrc === src) {
    return (
      <div
        className={`rec-video-cover rec-video-cover-fallback${
          compact ? ' is-compact' : ''
        }`}
      >
        <span>封面加载失败</span>
      </div>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      width={width}
      height={width}
      sizes={sizeText}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={`rec-video-cover${compact ? ' is-compact' : ''}`}
      onError={() => setFailedSrc(src)}
    />
  );
};

interface RankVideoStripProps {
  display: RankProductDisplay;
  compact?: boolean;
}

/**
 * 罗盘短视频榜的带货视频条。列表与详情共用同一 display 语义：
 * 封面/链接只取窗口真实字段，来源叠层、计数区间、已返回条数三者互不推算。
 */
export const RankVideoStrip: FC<RankVideoStripProps> = ({
  display,
  compact,
}) => {
  const [visibleCount, setVisibleCount] = useState<number>(
    RANK_VIDEO_INITIAL_COUNT,
  );

  const links = display.videoLinks;
  const total = links.length;
  const rendered = Math.min(visibleCount, total, RANK_VIDEO_RENDER_LIMIT);
  const shown = links.slice(0, rendered);
  const hiddenCount = Math.max(total - rendered, 0);
  const hasRaw =
    display.topVideosRaw !== undefined && display.topVideosRaw !== null;

  const revealMore = (): void => {
    setVisibleCount((prev: number) => {
      const next = Math.min(
        Math.max(prev, RANK_VIDEO_INITIAL_COUNT) + RANK_VIDEO_PAGE_SIZE,
        RANK_VIDEO_RENDER_LIMIT,
      );
      return next;
    });
  };

  return (
    <div className={`rec-video-strip${compact ? ' is-compact' : ''}`}>
      <div className="rec-video-meta">
        <span>
          带货视频数：<b>{display.videosText}</b>
        </span>
        <span>
          本批已返回：<b>{total} 条</b>
        </span>
        <span>
          叠层标记：<b>{display.videoOverlayLabel}</b>
          （{OVERLAY_SOURCE_TEXT[display.videoOverlaySource]}）
        </span>
      </div>
      {total ? (
        <ul className="rec-video-list">
          {shown.map((video) => {
            const label = `视频 ${video.index + 1}`;
            const coverAlt = video.title
              ? `${video.title} 封面`
              : `${label} 封面`;
            return (
              <li
                className="rec-video-item"
                key={video.index}
              >
                <RankVideoCover
                  src={video.coverUrl}
                  alt={coverAlt}
                  compact={compact}
                />
                <div className="rec-video-item-body">
                  <span className="rec-video-index">{label}</span>
                  {video.title && (
                    <span className="rec-video-title">{video.title}</span>
                  )}
                  {video.url ? (
                    <UniversalLink
                      to={video.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rec-video-link"
                      aria-label={`在新标签打开${label}来源页`}
                    >
                      打开视频来源 ↗
                    </UniversalLink>
                  ) : (
                    <small className="rec-video-missing">
                      未提供可用视频链接，请在罗盘查看。
                    </small>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rec-video-empty">未提供带货短视频列表。</p>
      )}

      {hiddenCount > 0 && rendered < RANK_VIDEO_RENDER_LIMIT && (
        <div className="rec-video-more">
          <Button type="button" variant="outline" size="sm" onClick={revealMore}>
            查看其余 {hiddenCount} 条
          </Button>
        </div>
      )}

      {hiddenCount > 0 && rendered >= RANK_VIDEO_RENDER_LIMIT && (
        <p className="rec-video-more-note">
          已展示 {RANK_VIDEO_RENDER_LIMIT} 条，其余 {hiddenCount} 条请查看原始视频数据。
        </p>
      )}

      {hasRaw && (
        <details className="rec-video-raw">
          <summary>查看原始视频数据</summary>
          <pre className="rec-video-json">
            {formatRankJson(display.topVideosRaw)}
          </pre>
        </details>
      )}
    </div>
  );
};
