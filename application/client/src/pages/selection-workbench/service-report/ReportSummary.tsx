import type { FC } from 'react';
import type { ServiceReportSummary } from './types.ts';
import { REPORT_CHAPTERS, chapterDomId } from './chapters.ts';

interface ReportSummaryProps {
  summary: ServiceReportSummary;
  limits: readonly string[];
}

function scrollToChapter(id: string): void {
  const target = document.getElementById(chapterDomId(id));
  if (!target) return;
  target.scrollIntoView({ block: 'start' });
}

/**
 * Left column: the collapsible rule-generated interpretation plus the chapter
 * directory. Buttons only scroll to the chapter already rendered below; they
 * never open a route, dialog or share target.
 */
export const ReportSummary: FC<ReportSummaryProps> = ({ summary, limits }) => (
  <>
    <details className="srv-summary" open>
      <summary className="srv-summary-toggle">
        摘要解读（规则生成，可收起）
      </summary>
      <div className="srv-summary-body">
        <p className="srv-disclosure">{summary.disclosure}</p>
        <section className="srv-summary-group" aria-labelledby="srv-findings">
          <h4 id="srv-findings">有依据的发现</h4>
          <ul className="srv-summary-list">
            {summary.findings.map((item, index) => (
              <li key={`${item.text}-${index}`}>
                <p>{item.text}</p>
                <p className="srv-basis">依据：{item.basis}</p>
              </li>
            ))}
          </ul>
        </section>
        <section className="srv-summary-group" aria-labelledby="srv-actions">
          <h4 id="srv-actions">建议动作</h4>
          <ul className="srv-summary-list">
            {summary.actions.map((item, index) => (
              <li key={`${item.text}-${index}`}>
                <p>{item.text}</p>
                <p className="srv-basis">依据：{item.basis}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </details>
    <nav className="srv-nav" aria-label="报告章节目录">
      <p className="srv-nav-title">章节目录</p>
      <ul>
        {REPORT_CHAPTERS.map((chapter) => (
          <li key={chapter.id}>
            <button
              type="button"
              className="srv-nav-button"
              onClick={() => scrollToChapter(chapter.id)}
            >
              {chapter.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
    {limits.length > 0 && (
      <details className="srv-limits">
        <summary className="srv-summary-toggle">数据与口径限制</summary>
        <ul className="srv-notes">
          {limits.map((limit, index) => (
            <li key={`${limit}-${index}`}>{limit}</li>
          ))}
        </ul>
      </details>
    )}
  </>
);

export default ReportSummary;
