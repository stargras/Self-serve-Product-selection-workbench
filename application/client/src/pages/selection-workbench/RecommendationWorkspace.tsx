import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ArrowDownUp,
  CalendarDays,
  LayoutDashboard,
  ListFilter,
  Package,
  Store,
  ArrowRight,
  BarChart3,
  Check,
  ChevronRight,
  Database,
  Download,
  FileText,
  FolderCheck,
  History,
  Layers3,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { recommendationBridge } from './recommendation-bridge';
import {
  RANK_OPTIONS,
  WINDOW_OPTIONS,
  defaultConditions,
  filterCandidates,
  sortCandidates,
  nextBatch,
  productKey,
  metricValue,
  formatMetric,
  buildReport,
  observedWeekTrend,
  datasetCategories,
  availableMetricWindows,
  conditionsForImportedData,
  type Candidate,
  type Conditions,
  type Criterion,
  type Direction,
  type MetricWindow,
} from './recommendation-model';
import './recommendation.css';
import { getRankProductDisplay } from './rank-product';
import { recommendationMarketCsv } from './recommendation-market-csv';
import {
  RankPriceBand,
  RankProductDetailPanel,
  RankProductId,
  RankProductThumb,
} from './RankProductDetails';
import {
  CompassRankWorkspace,
  readCompassRankRows,
} from './CompassRankWorkspace';
import type { CompassRankSourceRow } from './compass-rank-model';
import ServiceReportView from './service-report/ServiceReportView';
import { buildServiceReport } from './service-report/model';
import { serviceReportCsv, serviceReportMarkdown } from './service-report/markdown';
import { isServiceReport, type ServiceReport } from './service-report/types';
import './workbench-studio.css';

type PoolEntry = {
  key: string;
  item: Candidate;
  conditions: Conditions;
  criterion: Criterion;
  direction: Direction;
  selectedAt: string;
  note: string;
  included: boolean;
};
type Run = {
  conditions: Conditions;
  generatedAt: string;
  datasetName: string;
  datasetMode: string;
};
type SavedReport = {
  id: string;
  title: string;
  createdAt: string;
  markdown: string;
  entries?: PoolEntry[];
  serviceReport?: ServiceReport;
};
const POOL_KEY = 'selection-workbench.recommendation-pool.v1';
const REPORT_KEY = 'selection-workbench.recommendation-reports.v1';
function readStored<T>(
  key: string,
  valid: (entry: any) => boolean,
): { entries: T[]; error: string } {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { entries: [], error: '' };
    const value = JSON.parse(raw);
    if (!Array.isArray(value) || !value.every(valid)) throw Error();
    return { entries: value, error: '' };
  } catch {
    return {
      entries: [],
      error: '本地记录读取失败。原记录未覆盖，请先检查浏览器存储或导出备份。',
    };
  }
}
function isPoolEntry(entry: any): entry is PoolEntry {
  return (
    typeof entry?.key === 'string' &&
    typeof entry?.item?.row?.name === 'string' &&
    typeof entry?.selectedAt === 'string' &&
    Number.isFinite(Date.parse(entry.selectedAt)) &&
    typeof entry?.note === 'string' &&
    typeof entry?.included === 'boolean' &&
    RANK_OPTIONS.some((option) => option.value === entry.criterion) &&
    ['asc', 'desc'].includes(entry.direction) &&
    WINDOW_OPTIONS.some(
      (option) => option.value === entry.conditions?.window,
    ) &&
    ['exact', 'estimated'].includes(entry.conditions?.priceBasis) &&
    ['category', 'min', 'max'].every(
      (key) => typeof entry.conditions[key] === 'string',
    ) &&
    typeof entry.conditions.includeBand === 'boolean' &&
    typeof entry.conditions.excludeFlagship === 'boolean'
  );
}
function dateLabel(value: string) {
  return new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
const windowLabel = (value: MetricWindow) =>
  WINDOW_OPTIONS.find((option) => option.value === value)?.label ?? value;
const criterionLabel = (value: Criterion) =>
  RANK_OPTIONS.find((option) => option.value === value)?.label ?? value;
function download(text: string, name: string, mime = 'text/markdown;charset=utf-8') {
  const url = URL.createObjectURL(
    new Blob([text], { type: mime }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function facts(item: Candidate, conditions: Conditions, criterion: Criterion) {
  const value = metricValue(
    item.row,
    criterion,
    conditions.window,
    conditions.priceBasis,
    conditions.includeBand,
  );
  if (criterion === 'price' && !value) {
    const display = getRankProductDisplay(item.row, conditions.window);
    if (display.priceBand)
      return `未提供精确客单价；卡片商品价格带 ${display.priceBandText} 仅用于价格范围判断，不参与客单价排序。`;
  }
  if (!value) return `缺少${criterionLabel(criterion)}，保留待核，未据此推荐。`;
  if (criterion === 'newOnRank')
    return value.lo === 1
      ? '平台标记为新上榜；首次日期、新品身份仍需核实。'
      : '当前未标记为新上榜。';
  return `${windowLabel(conditions.window)} · ${criterionLabel(criterion)} ${formatMetric(value, criterion)}${value.lo !== value.hi ? '，按区间下限排序。' : '。'}`;
}

export default function RecommendationWorkspace() {
  const snapshot = useSyncExternalStore(
    recommendationBridge.subscribe,
    recommendationBridge.getSnapshot,
    recommendationBridge.getSnapshot,
  );
  const [conditions, setConditions] = useState<Conditions>(defaultConditions);
  const [run, setRun] = useState<Run | null>(null);
  const [criterion, setCriterion] = useState<Criterion>('gmv');
  const [direction, setDirection] = useState<Direction>('desc');
  const [sessions, setSessions] = useState<
    Record<string, { seen: string[]; keys: string[]; page: number }>
  >({});
  const initialPool = useMemo(
    () => readStored<PoolEntry>(POOL_KEY, isPoolEntry),
    [],
  );
  const initialReports = useMemo(
    () =>
      readStored<SavedReport>(
        REPORT_KEY,
        (entry) =>
          typeof entry?.markdown === 'string' &&
          typeof entry?.id === 'string' &&
          typeof entry?.createdAt === 'string' &&
          Number.isFinite(Date.parse(entry.createdAt)) &&
          (entry.entries === undefined ||
            (Array.isArray(entry.entries) && entry.entries.every(isPoolEntry))),
      ),
    [],
  );
  const [pool, setPool] = useState<PoolEntry[]>(initialPool.entries);
  const [reports, setReports] = useState<SavedReport[]>(initialReports.entries);
  const [notice, setNotice] = useState(
    initialPool.error || initialReports.error,
  );
  const [poolSearch, setPoolSearch] = useState('');
  const [poolQty, setPoolQty] = useState('');
  const [poolGmv, setPoolGmv] = useState('');
  const [focus, setFocus] = useState<{
    item: Candidate;
    conditions: Conditions;
    criterion: Criterion;
  } | null>(null);
  const [report, setReport] = useState<SavedReport | null>(null);
  const [reportHistory, setReportHistory] = useState(false);
  const [hasAdvanced, setHasAdvanced] = useState(false);
  const [showRank, setShowRank] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const marketRef = useRef<HTMLElement>(null);
  const poolRef = useRef<HTMLElement>(null);

  function goToSection(target: 'overview' | 'market' | 'pool') {
    setShowRank(false);
    const ref = target === 'overview' ? headingRef : target === 'market' ? marketRef : poolRef;
    requestAnimationFrame(() => {
      ref.current?.focus({ preventScroll: true });
      ref.current?.scrollIntoView({ block: 'start' });
    });
  }
  const windowChosenByUser = useRef(false);
  const previousImportRevision = useRef<number | null>(null);
  const detailDialog = useRef<HTMLDialogElement>(null);
  const reportDialog = useRef<HTMLDialogElement>(null);
  const updateConditions = (next: Partial<Conditions>) => {
    if (next.window !== undefined) windowChosenByUser.current = true;
    setConditions((previous) => ({ ...previous, ...next }));
  };
  const categoryOptions = useMemo(
    () => datasetCategories(snapshot.data?.rows ?? []),
    [snapshot.data],
  );
  const availableWindows = useMemo(
    () => availableMetricWindows(snapshot.data?.rows ?? []),
    [snapshot.data],
  );
  const compassRows = useMemo<CompassRankSourceRow[]>(
    () => readCompassRankRows(snapshot.data),
    [snapshot.data],
  );
  const currentKeys = useMemo(
    () => new Set(snapshot.items.map((item) => productKey(item.row))),
    [snapshot.items],
  );
  const rawKeys = useMemo(
    () =>
      new Set((snapshot.data?.rows ?? []).map((row: any) => productKey(row))),
    [snapshot.data],
  );
  const isBlocked = (entry: PoolEntry) =>
    rawKeys.has(entry.key) && !currentKeys.has(entry.key);
  const filtered = useMemo(
    () => filterCandidates(snapshot.items, run?.conditions ?? conditions),
    [snapshot.items, run, conditions],
  );
  const sorted = useMemo(
    () =>
      sortCandidates(
        filtered.items,
        criterion,
        direction,
        run?.conditions.window ?? conditions.window,
        run?.conditions.priceBasis ?? conditions.priceBasis,
        run?.conditions.includeBand ?? conditions.includeBand,
      ),
    [filtered, criterion, direction, run, conditions],
  );
  const sessionKey = JSON.stringify([run?.generatedAt, criterion, direction]);
  const session = sessions[sessionKey];
  const batch = run
    ? session
      ? sorted
          .filter((item) => session.keys.includes(productKey(item.row)))
          .sort(
            (a, b) =>
              session.keys.indexOf(productKey(a.row)) -
              session.keys.indexOf(productKey(b.row)),
          )
      : nextBatch(sorted, [], 6)
    : [];
  const seen = session?.seen ?? batch.map((item) => productKey(item.row));
  const remaining = sorted.filter(
    (item) => !seen.includes(productKey(item.row)),
  ).length;
  const dirty =
    !!run && JSON.stringify(run.conditions) !== JSON.stringify(conditions);
  const invalidPoolFilter = [poolQty, poolGmv].some(
    (value) =>
      value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0),
  );
  const visiblePool = pool.filter((entry) => {
    if (invalidPoolFilter) return false;
    if (
      poolSearch &&
      !`${entry.item.row.name} ${entry.item.row.store}`
        .toLowerCase()
        .includes(poolSearch.toLowerCase())
    )
      return false;
    for (const [key, value] of [
      ['qty', poolQty],
      ['gmv', poolGmv],
    ] as const) {
      if (value !== '') {
        const metric = metricValue(
          entry.item.row,
          key,
          entry.conditions.window,
        );
        if (!metric || metric.lo < Number(value)) return false;
      }
    }
    return true;
  });
  const reportEntries = visiblePool.filter(
    (entry) => entry.included && !isBlocked(entry),
  );
  const persisted = (entries: PoolEntry[]) => {
    setPool(entries);
    if (initialPool.error) {
      setNotice(initialPool.error);
      return;
    }
    try {
      localStorage.setItem(POOL_KEY, JSON.stringify(entries));
    } catch {
      setNotice('小盘已更新，但未能保存到当前浏览器。请生成并下载报告备份。');
    }
  };
  const generate = (selectedConditions = conditions, message = '') => {
    const data = recommendationBridge.getSnapshot().data;
    if (
      (selectedConditions.min !== '' &&
        (!Number.isFinite(Number(selectedConditions.min)) ||
          Number(selectedConditions.min) < 0)) ||
      (selectedConditions.max !== '' &&
        (!Number.isFinite(Number(selectedConditions.max)) ||
          Number(selectedConditions.max) < 0))
    ) {
      setNotice('请填写有效的非负商品价格。');
      return;
    }
    if (
      selectedConditions.min !== '' &&
      selectedConditions.max !== '' &&
      Number(selectedConditions.min) > Number(selectedConditions.max)
    ) {
      setNotice('最低商品价格不能高于最高商品价格。');
      return;
    }
    if (!data) {
      setNotice('条件已保留。先采集或导入商品数据，载入后自动生成推荐。');
      recommendationBridge.openData('collect');
      return;
    }
    setRun({
      conditions: { ...selectedConditions },
      generatedAt: new Date().toISOString(),
      datasetName: data.name ?? '已载入商品',
      datasetMode: data.mode ?? 'csv',
    });
    setSessions({});
    setNotice(`${message}推荐已生成。先判断这一批是否值得参考，再到小盘逐品核实。`);
  };
  useEffect(() => {
    // Evidence updates also publish snapshots. Only a real import starts a new
    // recommendation batch; edits must not reset the user's current page/pool.
    if (previousImportRevision.current === snapshot.dataImportRevision) return;
    previousImportRevision.current = snapshot.dataImportRevision;
    if (!snapshot.data) {
      setRun(null);
      setSessions({});
      return;
    }
    const prepared = conditionsForImportedData(
      conditions,
      snapshot.data.rows ?? [],
      windowChosenByUser.current,
    );
    setConditions(prepared.conditions);
    (
      document.getElementById('workbench-data-dialog') as HTMLDialogElement | null
    )?.close();
    setRun(null);
    setSessions({});
    generate(prepared.conditions, `已载入本批商品。${prepared.notes.join('')}`);
  }, [snapshot.dataImportRevision, snapshot.data]);
  useEffect(() => {
    if (focus && !detailDialog.current?.open) detailDialog.current?.showModal();
  }, [focus]);
  useEffect(() => {
    if ((report || reportHistory) && !reportDialog.current?.open)
      reportDialog.current?.showModal();
  }, [report, reportHistory]);
  const changeCriterion = (value: Criterion) => {
    setCriterion(value);
    setDirection(value === 'rank' || value === 'price' ? 'asc' : 'desc');
    setNotice('已切换排行。参考与换批只作用于当前排行的一批商品。');
  };
  const advance = (reference: boolean) => {
    if (!run || !batch.length || dirty) return;
    if (reference) {
      const existing = new Set(pool.map((entry) => entry.key));
      const additions = batch
        .filter((item) => !existing.has(productKey(item.row)))
        .map((item) => ({
          key: productKey(item.row),
          item: structuredClone(item),
          conditions: { ...run.conditions },
          criterion,
          direction,
          selectedAt: run.generatedAt,
          note: '',
          included: true,
        }));
      persisted([...pool, ...additions]);
      setNotice(
        `本批已参考，新增 ${additions.length} 款到小盘${batch.length > additions.length ? `，${batch.length - additions.length} 款已在小盘` : ''}。可在右侧取消单品、细筛或生成报告。`,
      );
      setSessions((previous) => ({
        ...previous,
        [sessionKey]: {
          seen,
          keys: batch.map((item) => productKey(item.row)),
          page: session?.page ?? 1,
        },
      }));
      return;
    }
    const next = nextBatch(sorted, seen, 6);
    setSessions((previous) => ({
      ...previous,
      [sessionKey]: {
        seen: [
          ...new Set([...seen, ...next.map((item) => productKey(item.row))]),
        ],
        keys: next.map((item) => productKey(item.row)),
        page: (session?.page ?? 1) + 1,
      },
    }));
    setNotice(
      next.length
        ? '已换为当前条件下尚未看过的一批，小盘保留不变。'
        : '当前排行的候选已看完。可调整类目或价格，或补充数据后重新生成；不会重复包装旧商品。',
    );
  };
  const createReport = () => {
    if (!reportEntries.length) {
      setNotice('请先参考一批商品，并在小盘中保留至少一款。');
      return;
    }
    const generatedAt = new Date().toISOString();
    const selectedEntries: PoolEntry[] = structuredClone(reportEntries.map((entry) => {
        const current = snapshot.items.find(
          (item) => productKey(item.row) === entry.key,
        );
        return current
          ? {
              ...entry,
              item: {
                ...entry.item,
                customerEvidence: current.customerEvidence,
                quoteSummary: current.quoteSummary,
                review: current.review,
                savedDecision: current.savedDecision,
              },
            }
          : entry;
      }));
    const built = buildReport({
      generatedAt,
      conditions: run?.conditions ?? conditions,
      entries: selectedEntries,
      datasetName: run?.datasetName ?? '小盘已选快照',
      datasetMode: run?.datasetMode ?? 'snapshot',
      scopeNote: `小盘共 ${pool.length} 款；按搜索、销量和 GMV 下限细筛后，选中 ${reportEntries.length} 款。小盘记录为参考时保存的快照，逐品标明原筛选条件。`,
    });
    const serviceReport = buildServiceReport(built, selectedEntries, poolSearch);
    const next: SavedReport = {
      id: generatedAt,
      title: `选品报告 · ${serviceReport.header.selectedCount} 款`,
      createdAt: generatedAt,
      markdown: serviceReportMarkdown(serviceReport, built),
      entries: selectedEntries,
      serviceReport,
    };
    setReport(next);
    setReportHistory(false);
  };
  const saveReport = () => {
    if (!report) return;
    if (initialReports.error) {
      setNotice(initialReports.error);
      return;
    }
    const next = [report, ...reports.filter((entry) => entry.id !== report.id)];
    try {
      localStorage.setItem(REPORT_KEY, JSON.stringify(next));
      setReports(next);
      setNotice('报告已保存到当前浏览器，可从“报告记录”再次打开。');
    } catch {
      setNotice('报告保存失败，请下载 Markdown 备份。');
    }
  };
  const openLegacy = (
    kind: 'evidence' | 'quote' | 'review' | 'decision',
    item: Candidate,
  ) => {
    const current = snapshot.items.find(
      (candidate) => productKey(candidate.row) === productKey(item.row),
    );
    const success = current
      ? kind === 'review'
        ? recommendationBridge.openReview(current)
        : kind === 'decision'
          ? recommendationBridge.openDecision(current)
          : recommendationBridge.openEvidence(current, kind)
      : false;
    if (!success)
      setNotice(
        '当前数据中已无此商品。请重新载入对应数据后核对证据、报价或决定；已选快照和报告仍可查看。',
      );
  };
  const updatePool = (key: string, patch: Partial<PoolEntry>) =>
    persisted(
      pool.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)),
    );
  const focusPool = focus
    ? pool.find((entry) => entry.key === productKey(focus.item.row))
    : undefined;
  const focusedCurrent = focus
    ? snapshot.items.find(
        (item) => productKey(item.row) === productKey(focus.item.row),
      )
    : null;
  const displayConditions = run?.conditions ?? conditions;
  const focusDisplay = focus
    ? getRankProductDisplay(focus.item.row, focus.conditions.window)
    : null;
  const windowDates = [
    ...new Set(
      filtered.items
        .map((item) => {
          const w = item.row.compassWindows?.[displayConditions.window]?.window;
          return w?.begin && w?.end ? `${w.begin} — ${w.end}` : '';
        })
        .filter(Boolean),
    ),
  ];
  return (
    <main className="rec-workspace studio-frame">
      <header className="rec-topbar studio-rail">
        <button className="rec-brand" type="button" onClick={() => goToSection('market')}>
          <span><Layers3 aria-hidden="true" /></span>
          <b>选品工作台</b>
        </button>
        <nav aria-label="工作台工具">
          <button type="button" aria-current={!showRank ? 'page' : undefined}
            onClick={() => goToSection('overview')}>
            <LayoutDashboard />今日选品
          </button>
          <button type="button" aria-current={showRank ? 'page' : undefined}
            aria-label="打开罗盘短视频榜对照视图"
            onClick={() => snapshot.data ? setShowRank(true) : recommendationBridge.openData('collect')}>
            <BarChart3 />罗盘短视频榜
          </button>
          <button type="button" onClick={() => recommendationBridge.openData()}>
            <Database />数据与采集
          </button>
          <button type="button"
            onClick={() => {
              setShowRank(false);
              setReportHistory(true);
              setReport(null);
            }}>
            <FileText />报告记录{reports.length > 0 && <em>{reports.length}</em>}
          </button>
          <button type="button" onClick={() => recommendationBridge.openHistory()}>
            <History />选品记录
          </button>
        </nav>
      </header>
      <div className="compass-home studio-content" hidden={showRank} inert={showRank}>
      <section className="rec-heading">
        <h1 ref={headingRef} tabIndex={-1}>今日选品</h1>
        <time className="rec-date">
          <CalendarDays aria-hidden="true" />
          {new Date().toLocaleDateString('zh-CN', {
            timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'long',
          })}
        </time>
      </section>
      <section className="studio-overview" aria-label="选品概况">
        <div className="studio-stat"><span className="studio-stat-icon"><Package /></span>
          <div><span>本批数据</span><strong>{snapshot.data?.rows.length ?? '—'}</strong></div>
        </div>
        <button type="button" className="studio-stat" onClick={() => goToSection('market')}>
          <span className="studio-stat-icon"><ListFilter /></span>
          <span><span>大盘匹配</span><strong>{run ? filtered.items.length : '—'}</strong></span>
          <ChevronRight className="studio-stat-link" />
        </button>
        <button type="button" className="studio-stat" onClick={() => goToSection('pool')}>
          <span className="studio-stat-icon"><FolderCheck /></span>
          <span><span>我的小盘</span><strong>{pool.length}</strong></span>
          <ChevronRight className="studio-stat-link" />
        </button>
      </section>
      <form
        className="rec-filter"
        onSubmit={(event) => {
          event.preventDefault();
          generate();
        }}
      >
        <h2 className="studio-filter-title"><SlidersHorizontal aria-hidden="true" />推荐条件</h2>
        <label className="rec-category">
          <span>本批商品类目</span>
          <select
            aria-label="本批商品类目"
            value={conditions.category}
            disabled={!categoryOptions.length}
            onChange={(event) =>
              updateConditions({ category: event.target.value })
            }
          >
            <option value="">
              {!snapshot.data
                ? '载入数据后选择类目'
                : categoryOptions.length
                  ? '本批全部类目'
                  : '未提供类目（展示全部商品）'}
            </option>
            {categoryOptions.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="rec-price">
          <legend>商品价格范围</legend>
          <div>
            <span>¥</span>
            <input
              aria-label="最低商品价格"
              type="number"
              min="0"
              step="any"
              placeholder="最低（不限）"
              value={conditions.min}
              onChange={(event) =>
                updateConditions({ min: event.target.value })
              }
            />
            <i>—</i>
            <input
              aria-label="最高商品价格"
              type="number"
              min="0"
              step="any"
              placeholder="最高（不限）"
              value={conditions.max}
              onChange={(event) =>
                updateConditions({ max: event.target.value })
              }
            />
          </div>
        </fieldset>
        <label className="rec-window">
          <span>参考数据</span>
          <select
            aria-label="参考统计窗口"
            value={conditions.window}
            onChange={(event) =>
              updateConditions({ window: event.target.value as MetricWindow })
            }
          >
            {WINDOW_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}{snapshot.data && !availableWindows.includes(option.value) ? '（本批未提供）' : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`rec-more-filter ${hasAdvanced ? 'is-active' : ''}`}
          onClick={() => setHasAdvanced(!hasAdvanced)}
          aria-expanded={hasAdvanced}
        >
          <SlidersHorizontal />
          更多条件
        </button>
        <button type="submit" className="rec-primary">
          <Sparkles />
          生成今日推荐
          <ArrowRight />
        </button>
        {hasAdvanced && (
          <div className="rec-advanced">
            <label className="rec-check">
              <input
                type="checkbox"
                checked={conditions.excludeFlagship}
                onChange={(event) =>
                  updateConditions({ excludeFlagship: event.target.checked })
                }
              />
              排除品牌旗舰店商品
            </label>
            <p>
              价格带须完整落入范围，含边界。
            </p>
          </div>
        )}
      </form>
      <div className="rec-source-bar">
        <span className={`rec-status-dot ${snapshot.data ? 'ready' : ''}`} />
        <span>
          {snapshot.data
            ? `${snapshot.data.mode === 'demo' ? '虚构演示 · ' : ''}${snapshot.data.name} · ${snapshot.data.rows.length} 条记录`
            : '尚未载入商品数据'}
          {snapshot.data?.collection?.categoryLabel && (
            <small> · 采集范围：{snapshot.data.collection.categoryLabel}</small>
          )}
        </span>
        <button
          type="button"
          onClick={() => recommendationBridge.openData('collect')}
        >
          {snapshot.data ? '更新数据' : '连接罗盘或导入 CSV'}
          <ChevronRight />
        </button>
      </div>
      {notice && (
        <p className="rec-notice" role="status" aria-live="polite">
          {notice}
        </p>
      )}
      <div className="rec-columns">
        <section
          className="rec-market"
          id="recommendation-market"
          ref={marketRef}
          tabIndex={-1}
          aria-label="推荐大盘"
        >
          <div className="rec-section-heading">
            <div>
              <h2>
                今日推荐大盘 <span>{run ? filtered.items.length : '—'}</span>
              </h2>
            </div>
            <div className="rec-market-export-actions">
              {run && <small>{dateLabel(run.generatedAt)} 生成</small>}
              <button
                type="button"
                className="rec-secondary"
                disabled={!run || !sorted.length}
                onClick={() => {
                  if (!run || !sorted.length) return;
                  const date = new Intl.DateTimeFormat('sv-SE', {
                    timeZone: 'Asia/Shanghai',
                    year: 'numeric', month: '2-digit', day: '2-digit',
                  }).format(new Date());
                  download(
                    recommendationMarketCsv(sorted, run.conditions.window),
                    `今日推荐大盘_${date}.csv`,
                    'text/csv;charset=utf-8',
                  );
                  setNotice(`已导出当前大盘完整列表 ${sorted.length} 款，包含尚未翻到的批次。`);
                }}
              >
                <Download />
                导出 CSV
              </button>
            </div>
          </div>
          <div className="rec-rank-tabs" role="group" aria-label="排行标准">
            {RANK_OPTIONS.map((option) => (
              <button
                type="button"
                key={option.value}
                aria-pressed={criterion === option.value}
                onClick={() => changeCriterion(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="rec-sortbar">
            <span>
              {criterionLabel(criterion)} ·{' '}
              {windowLabel(displayConditions.window)}
              <small>
                {criterion === 'newOnRank'
                  ? '上榜标记，非首次日期'
                  : '区间按下限，缺数排后'}
              </small>
            </span>
            <button
              type="button"
              onClick={() =>
                setDirection(direction === 'desc' ? 'asc' : 'desc')
              }
              aria-label="切换排序方向"
            >
              <ArrowDownUp />
              {direction === 'desc' ? '从高到低' : '从低到高'}
            </button>
          </div>
          {dirty && (
            <div className="rec-warning">
              条件已修改，当前仍是上次结果。请重新生成后参考或换批。
            </div>
          )}
          {run && !availableWindows.includes(displayConditions.window) && (
            <div className="rec-warning">
              当前数据没有{windowLabel(displayConditions.window)}排行指标，商品保留待核。
              {availableWindows.length
                ? `请选择本批已提供的${availableWindows.map(windowLabel).join('、')}后重新生成。`
                : '请采集或导入带统计窗口的销量、GMV等数据。'}
            </div>
          )}
          {run && (
            <details className="rec-scope">
              <summary>筛选口径与数据范围</summary>
              <span>
                {displayConditions.category || '全部类目'} · 商品价格{' '}
                {displayConditions.min === ''
                  ? '不限'
                  : `¥${displayConditions.min}`}
                —
                {displayConditions.max === ''
                  ? '不限'
                  : `¥${displayConditions.max}`}
                {' '}· 按卡片商品价格带完整落入
              </span>
              <span>
                {windowDates.length
                  ? `已提供的统计范围：${windowDates.join('；')}`
                  : '统计起止日期未提供，需核实数据新鲜度'}
              </span>
              {(filtered.diagnostics.missingPrice > 0 ||
                filtered.diagnostics.uncertainPrice > 0 ||
                filtered.diagnostics.excludedFlagship > 0 ||
                displayConditions.excludeFlagship ||
                filtered.items.some((item) => {
                  const w = item.row.compassWindows?.[displayConditions.window]?.window;
                  return !w?.begin || !w?.end;
                }) || windowDates.length > 1) && <span>
                {filtered.diagnostics.missingPrice > 0 &&
                  ` ${filtered.diagnostics.missingPrice} 款缺少可比较的商品价格（不计为0）；`}
                {filtered.diagnostics.uncertainPrice > 0 &&
                  ` ${filtered.diagnostics.uncertainPrice} 款商品价格区间未完整落入所选范围；`}
                {filtered.diagnostics.excludedFlagship > 0 &&
                  ` 已排除 ${filtered.diagnostics.excludedFlagship} 款旗舰店；`}
                {displayConditions.excludeFlagship && ' 未知状态保留。'}
                {filtered.items.some((item) => {
                  const w =
                    item.row.compassWindows?.[displayConditions.window]?.window;
                  return !w?.begin || !w?.end;
                }) && ' 部分商品缺少统计起止日期。'}
                {windowDates.length > 1 &&
                  ' 含不同统计日期，逐品核对后再比较。'}
              </span>}
            </details>
          )}
          {!run ? (
            <div className="rec-empty">
              <span className="rec-empty-icon">
                <Search />
              </span>
              <h3>
                {snapshot.data
                  ? '尚未生成推荐'
                  : '尚未载入商品数据'}
              </h3>
              <p>
                {snapshot.data ? '选择类目和价格后生成推荐。' : '请先连接罗盘或导入商品数据。'}
              </p>
              <button
                type="button"
                className="rec-primary"
                onClick={() => generate()}
              >
                {snapshot.data ? '按当前条件生成' : '载入商品数据'}
                <ArrowRight />
              </button>
            </div>
          ) : !batch.length ? (
            <div className="rec-empty">
              <FolderCheck />
              <h3>
                {sorted.length
                  ? '这一排行的候选已看完'
                  : '当前条件下没有可确认匹配的商品'}
              </h3>
              <p>
                {sorted.length
                  ? '小盘中的选择已保留。调整条件或补充数据后，可重新生成。'
                  : [
                      `本批已载入 ${snapshot.data?.rows?.length ?? 0} 条商品。`,
                      filtered.diagnostics.excludedCategory > 0
                        ? `${filtered.diagnostics.excludedCategory} 款不属于所选类目。` : '',
                      filtered.diagnostics.missingPrice > 0
                        ? `${filtered.diagnostics.missingPrice} 款缺少可比较的商品价格，无法确认是否符合价格范围（缺价不当作0）。` : '',
                      filtered.diagnostics.uncertainPrice > 0
                        ? `${filtered.diagnostics.uncertainPrice} 款商品价格区间未完整落入所选范围。` : '',
                      filtered.diagnostics.priceOutOfRange > 0
                        ? `${filtered.diagnostics.priceOutOfRange} 款价格不在所选范围内。` : '',
                      filtered.diagnostics.excludedFlagship > 0
                        ? `${filtered.diagnostics.excludedFlagship} 款已按条件排除旗舰店。` : '',
                      !snapshot.items.length && snapshot.data?.rows?.length
                        ? '本批商品均有已确认的禁入记录，请核对商品证据。' : '',
                    ].join('')}
              </p>
              {!sorted.length && (conditions.min !== '' || conditions.max !== '') && (
                <button
                  type="button"
                  className="rec-secondary"
                  onClick={() => {
                    const next = { ...conditions, min: '', max: '' };
                    setConditions(next);
                    generate(next, '已按你的操作清除价格条件。');
                  }}
                >
                  清除价格条件并重新生成
                </button>
              )}
              <button
                type="button"
                onClick={() => recommendationBridge.openData('collect')}
                className="rec-secondary"
              >
                重新采集或导入数据
              </button>
            </div>
          ) : (
            <>
              <div className="rec-product-grid">
                {batch.map((item, index) => {
                  const display = getRankProductDisplay(
                    item.row,
                    displayConditions.window,
                  );
                  return (
                  <article className="rec-product" key={productKey(item.row)}>
                    <div className="rec-product-head">
                      <div className="rec-thumb">
                        <RankProductThumb display={display} alt={item.row.name} />
                        <span>
                          {String(
                            ((session?.page ?? 1) - 1) * 6 + index + 1,
                          ).padStart(2, '0')}
                        </span>
                      </div>
                      <div>
                        <p className="rec-product-category">
                          {item.row.category || '类目待核'}
                        </p>
                        <h3 title={item.row.name}>{item.row.name}</h3>
                        <p className="rec-shop">
                          <Store aria-hidden="true" />{display.shopName || '店铺未提供'}
                        </p>
                        <RankProductId display={display} />
                      </div>
                    </div>
                    <div className="rec-product-metrics">
                      <span>
                        {display.rankText}
                        <small>榜单排名</small>
                      </span>
                      <span>
                        {display.gmvText}
                        <small>
                          GMV
                        </small>
                      </span>
                      <span>
                        {display.qtyText}
                        <small>
                          销量
                        </small>
                      </span>
                    </div>
                    <RankPriceBand display={display} compact />
                    <div className="rec-product-footer">
                      <span className="rec-pending">
                        {item.flagship == null
                          ? '旗舰店状态待核'
                          : item.flagship
                            ? '已识别旗舰店'
                            : '单品证据待核'}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setFocus({
                            item,
                            conditions: displayConditions,
                            criterion,
                          })
                        }
                      >
                        查看单品
                        <ChevronRight />
                      </button>
                    </div>
                    {pool.some(
                      (entry) => entry.key === productKey(item.row),
                    ) && (
                      <span className="rec-in-pool">
                        <Check />
                        已在小盘
                      </span>
                    )}
                  </article>
                  );
                })}
              </div>
              <div className="rec-batch-actions">
                <div>
                  <small>
                    第 {session?.page ?? 1} 批 · {batch.length} 款 · 尚有{' '}
                    {remaining} 款未看
                  </small>
                </div>
                <button
                  type="button"
                  className="rec-secondary"
                  disabled={dirty}
                  onClick={() => advance(false)}
                >
                  <RefreshCw />
                  不参考，换一批
                </button>
                <button
                  type="button"
                  className="rec-primary"
                  disabled={dirty}
                  onClick={() => advance(true)}
                >
                  <Check />
                  参考本批，加入小盘
                </button>
              </div>
            </>
          )}
        </section>
        <aside className="rec-pool" aria-label="小盘细筛" ref={poolRef} tabIndex={-1}>
          <div className="rec-section-heading">
            <div>
              <h2>
                我的小盘 <span>{pool.length}</span>
              </h2>
            </div>
            <FolderCheck />
          </div>
          {pool.length > 0 ? (
            <>
              <label className="rec-pool-search">
                <Search />
                <input
                  aria-label="搜索小盘商品"
                  placeholder="搜索商品或店铺"
                  value={poolSearch}
                  onChange={(event) => setPoolSearch(event.target.value)}
                />
              </label>
              <details className="rec-pool-refine">
                <summary>
                  细筛条件 <SlidersHorizontal />
                </summary>
                <div>
                  <label>
                    销量下限
                    <input
                      type="number"
                      min="0"
                      aria-label="小盘销量下限"
                      placeholder="不限"
                      value={poolQty}
                      onChange={(event) => setPoolQty(event.target.value)}
                    />
                  </label>
                  <label>
                    GMV 下限
                    <input
                      type="number"
                      min="0"
                      aria-label="小盘GMV下限"
                      placeholder="不限"
                      value={poolGmv}
                      onChange={(event) => setPoolGmv(event.target.value)}
                    />
                  </label>
                </div>
                <p>按各商品参考时的窗口与区间下限筛选，缺数不算达标。</p>
              </details>
              <div className="rec-pool-list">
                {visiblePool.map((entry) => (
                  <div
                    className={`rec-pool-item ${!entry.included || isBlocked(entry) ? 'is-muted' : ''}`}
                    key={entry.key}
                  >
                    <label className="rec-pool-check">
                      <input
                        type="checkbox"
                        aria-label={`报告纳入 ${entry.item.row.name}`}
                        checked={entry.included && !isBlocked(entry)}
                        disabled={isBlocked(entry)}
                        onChange={(event) =>
                          updatePool(entry.key, {
                            included: event.target.checked,
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="rec-pool-product"
                      onClick={() =>
                        setFocus({
                          item: entry.item,
                          conditions: entry.conditions,
                          criterion: entry.criterion,
                        })
                      }
                    >
                      <b>{entry.item.row.name}</b>
                      <span>
                        {formatMetric(
                          metricValue(
                            entry.item.row,
                            'price',
                            entry.conditions.window,
                            entry.conditions.priceBasis,
                            true,
                          ),
                          'price',
                        )}{' '}
                        · {criterionLabel(entry.criterion)}
                      </span>
                      <small>
                        {isBlocked(entry)
                          ? '已确认禁入 · 不纳入报告'
                          : windowLabel(entry.conditions.window)}
                      </small>
                      {entry.note && (
                        <small className="rec-pool-note">{entry.note}</small>
                      )}
                    </button>
                    <button
                      type="button"
                      className="rec-icon-button"
                      aria-label={`移出小盘 ${entry.item.row.name}`}
                      onClick={() =>
                        persisted(pool.filter((item) => item.key !== entry.key))
                      }
                    >
                      <X />
                    </button>
                  </div>
                ))}
              </div>
              {!visiblePool.length && (
                <p className="rec-pool-description">
                  {invalidPoolFilter
                    ? '请填写有效的非负销量或 GMV 下限。'
                    : '没有符合细筛条件的商品，可调整搜索或下限。'}
                </p>
              )}
            </>
          ) : (
            <div className="rec-pool-empty">
              <Layers3 />
              <h3>小盘暂无商品</h3>
              <p>点击大盘“参考本批，加入小盘”添加商品。</p>
            </div>
          )}
          <div className="rec-pool-bottom">
            <p>
              <b>{reportEntries.length}</b> 款纳入报告
              {pool.length !== visiblePool.length
                ? ` · 另 ${pool.length - visiblePool.length} 款被细筛隐藏`
                : ''}
            </p>
            <button
              type="button"
              className="rec-primary"
              disabled={!reportEntries.length}
              onClick={createReport}
            >
              <FileText />
              生成详细选品报告
              <ArrowRight />
            </button>
          </div>
        </aside>
      </div>
      <dialog
        ref={detailDialog}
        className="rec-detail-dialog"
        aria-labelledby="rec-detail-title"
        onClose={() => setFocus(null)}
      >
        {focus && focusDisplay && (
          <>
            <header className="rec-dialog-header">
              <div>
                <h2 id="rec-detail-title">{focus.item.row.name}</h2>
              </div>
              <button
                type="button"
                className="rec-icon-button"
                aria-label="关闭单品详情"
                onClick={() => detailDialog.current?.close()}
              >
                <X />
              </button>
            </header>
            <div className="rec-detail-body">
              <div className="rec-detail-overview">
                <div className="rec-detail-image">
                  <RankProductThumb
                    display={focusDisplay}
                    alt={focus.item.row.name}
                  />
                </div>
                <div>
                  <p>
                    {focus.item.row.category || '类目待核'} ·{' '}
                    {focusDisplay.shopName || '店铺待核'}
                  </p>
                  <RankPriceBand display={focusDisplay} />
                  <RankProductId display={focusDisplay} />
                </div>
              </div>
              <section>
                <h3>为什么进入这一批</h3>
                <p>{facts(focus.item, focus.conditions, focus.criterion)}</p>
              </section>
              <RankProductDetailPanel display={focusDisplay} />
              <section>
                <h3>已有证据与待核项</h3>
                {(focus.item.v03Clues?.signals ?? []).map((line: string) => (
                  <p key={line}>{line}</p>
                ))}
                {(focus.item.v03Clues?.risks ?? []).map((line: string) => (
                  <p className="rec-risk" key={line}>
                    {line}
                  </p>
                ))}
                <p className="rec-risk">
                  {focus.item.v03Rule?.missingFields?.length
                    ? `缺少：${focus.item.v03Rule.missingFields.join('、')}。`
                    : '请复核统计日期、同款情况与增长依据。'}
                  {focus.item.flagship == null ? '旗舰店状态待核。' : ''}
                </p>
                <p>
                  首次上榜日期、在售达人数、佣金等未提供字段，不据此推断通过。
                </p>
              </section>
              <section>
                <h3>近7天逐日数据</h3>
                <p>
                  单品补采的自然日值，独立于当前排行窗口；缺值留空，不推算增速。
                </p>
                {observedWeekTrend(focus.item.row).length ? (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="rec-daily-table">
                      <thead>
                        <tr>
                          <th>日期</th>
                          <th>GMV</th>
                          <th>销量</th>
                          <th>带货视频</th>
                        </tr>
                      </thead>
                      <tbody>
                        {observedWeekTrend(focus.item.row).map((point) => (
                          <tr key={point.date}>
                            <td>{point.date}</td>
                            <td>{formatMetric(point.gmv, 'gmv')}</td>
                            <td>{formatMetric(point.qty, 'qty')}</td>
                            <td>{formatMetric(point.videos, 'videos')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="rec-risk">
                    未采到有效的逐日数据，增长趋势待核。可补采单品详情，或记录有来源的人工证据。
                  </p>
                )}
              </section>
              {focusPool && (
                <label className="rec-note-field">
                  细筛意见 / 下一步
                  <textarea
                    rows={3}
                    maxLength={1200}
                    placeholder="记录值得继续或需要补证据的原因，随报告保存。"
                    value={focusPool.note}
                    onChange={(event) =>
                      updatePool(focusPool.key, { note: event.target.value })
                    }
                  />
                </label>
              )}
              <div className="rec-detail-actions">
                <button
                  type="button"
                  className="rec-primary"
                  disabled={!focusedCurrent}
                  onClick={() => openLegacy('evidence', focusedCurrent!)}
                >
                  核实同款与选品证据
                </button>
                <button
                  type="button"
                  className="rec-secondary"
                  disabled={!focusedCurrent}
                  onClick={() => openLegacy('review', focusedCurrent!)}
                >
                  商品自检
                </button>
              </div>
              {!focusedCurrent && (
                <p className="rec-risk">
                  当前查看已选快照。载入对应商品数据后可修改证据和报价。
                </p>
              )}
            </div>
          </>
        )}
      </dialog>
      <dialog
        ref={reportDialog}
        className={`rec-report-dialog ${isServiceReport(report?.serviceReport) ? 'rec-report-dialog-v2' : ''}`}
        aria-labelledby="rec-report-title"
        onClose={() => {
          setReport(null);
          setReportHistory(false);
        }}
      >
        <header className="rec-dialog-header">
          <div>
            <h2 id="rec-report-title">
              {reportHistory ? '已保存的选品报告' : report?.title}
            </h2>
          </div>
          <button
            type="button"
            className="rec-icon-button"
            aria-label="关闭报告"
            onClick={() => reportDialog.current?.close()}
          >
            <X />
          </button>
        </header>
        {reportHistory ? (
          <div className="rec-report-history">
            {reports.length ? (
              reports.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    setReport(entry);
                    setReportHistory(false);
                  }}
                >
                  <FileText />
                  <span>
                    <b>{entry.title}</b>
                    <small>{dateLabel(entry.createdAt)}</small>
                  </span>
                  <ChevronRight />
                </button>
              ))
            ) : (
              <p>暂无已保存的报告。生成报告后点击“保存报告”即可保留。</p>
            )}
          </div>
        ) : (
          report && (
            <>
              <div className="rec-report-actions">
                <button
                  type="button"
                  className="rec-primary"
                  onClick={saveReport}
                >
                  <Check />
                  {reports.some((entry) => entry.id === report.id)
                    ? '更新已保存报告'
                    : '保存报告'}
                </button>
                <button
                  type="button"
                  className="rec-secondary"
                  onClick={() =>
                    download(
                      report.markdown,
                      `选品报告_${report.createdAt.slice(0, 10)}.md`,
                    )
                  }
                >
                  <Download />
                  下载报告
                </button>
                <span role="status" className="rec-report-status">
                  {notice}
                </span>
              </div>
              {isServiceReport(report.serviceReport) ? (
                <ServiceReportView
                  report={report.serviceReport}
                  onDownloadDetails={() => {
                    if (!isServiceReport(report.serviceReport)) return;
                    download(
                      serviceReportCsv(report.serviceReport),
                      `选品商品明细_${report.createdAt.slice(0, 10)}.csv`,
                      'text/csv;charset=utf-8',
                    );
                  }}
                />
              ) : (
                <article className="rec-report-content">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {report.markdown}
                  </ReactMarkdown>
                </article>
              )}
              <section className="rec-report-followup">
                <h3>客户报价与上线决定</h3>
                {(report.entries ?? []).map((entry) => (
                  <div key={entry.key}>
                    <span>{entry.item.row.name}</span>
                    <button
                      type="button"
                      onClick={() => openLegacy('quote', entry.item)}
                    >
                      客户报价
                    </button>
                    <button
                      type="button"
                      onClick={() => openLegacy('decision', entry.item)}
                    >
                      保存决定
                    </button>
                  </div>
                ))}
              </section>
            </>
          )
        )}
      </dialog>
      </div>
      {showRank && (
        <CompassRankWorkspace
          key={`compass-rank-${snapshot.dataImportRevision}`}
          rows={compassRows}
          onClose={() => setShowRank(false)}
          onOpenData={(mode) => recommendationBridge.openData(mode)}
        />
      )}
    </main>
  );
}
