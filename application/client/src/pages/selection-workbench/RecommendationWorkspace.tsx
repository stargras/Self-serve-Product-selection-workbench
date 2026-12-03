import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ArrowDownUp,
  ArrowRight,
  Check,
  ChevronRight,
  Database,
  Download,
  FileText,
  FolderCheck,
  History,
  Layers3,
  Package,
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
  reportMarkdown,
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
function safeUrl(value: unknown) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : '';
  } catch {
    return '';
  }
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
function download(text: string, name: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: 'text/markdown;charset=utf-8' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Price({
  item,
  conditions,
}: {
  item: Candidate;
  conditions: Conditions;
}) {
  const exact = metricValue(
    item.row,
    'price',
    conditions.window,
    conditions.priceBasis,
    true,
  );
  return (
    <span>
      {formatMetric(exact, 'price')}
      <small>
        {conditions.priceBasis === 'estimated'
          ? '估计成交均价 · 待核'
          : exact && exact.lo !== exact.hi
            ? '价格区间 · 待核'
            : '客单价'}
      </small>
    </span>
  );
}
function ProductImage({ row }: { row: any }) {
  const src = safeUrl(row.image);
  const [failed, setFailed] = useState(false);
  return src && !failed ? (
    <img
      src={src}
      alt={row.name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  ) : (
    <div className="rec-image-placeholder">
      <Package aria-hidden="true" />
      <span>暂无商品图</span>
    </div>
  );
}
function facts(item: Candidate, conditions: Conditions, criterion: Criterion) {
  const value = metricValue(
    item.row,
    criterion,
    conditions.window,
    conditions.priceBasis,
    conditions.includeBand,
  );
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
      setNotice('请填写有效的非负客单价。');
      return;
    }
    if (
      selectedConditions.min !== '' &&
      selectedConditions.max !== '' &&
      Number(selectedConditions.min) > Number(selectedConditions.max)
    ) {
      setNotice('最低客单价不能高于最高客单价。');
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
    const built = buildReport({
      generatedAt,
      conditions: run?.conditions ?? conditions,
      entries: reportEntries.map((entry) => {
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
      }),
      datasetName: run?.datasetName ?? '小盘已选快照',
      datasetMode: run?.datasetMode ?? 'snapshot',
      scopeNote: `小盘共 ${pool.length} 款；按搜索、销量和 GMV 下限细筛后，选中 ${reportEntries.length} 款。小盘记录为参考时保存的快照，逐品标明原筛选条件。`,
    });
    const next = {
      id: generatedAt,
      title: `选品报告 · ${reportEntries.length} 款`,
      createdAt: generatedAt,
      markdown: reportMarkdown(built),
      entries: structuredClone(reportEntries),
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
    <main className="rec-workspace">
      <header className="rec-topbar">
        <a className="rec-brand" href="#recommendation-market">
          <span>
            <Layers3 />
          </span>
          <b>
            选品工作台<small>发现机会，逐品判断</small>
          </b>
        </a>
        <nav aria-label="工作台工具">
          <button type="button" onClick={() => recommendationBridge.openData()}>
            <Database />
            数据与采集
          </button>
          <button
            type="button"
            onClick={() => {
              setReportHistory(true);
              setReport(null);
            }}
          >
            <FileText />
            报告记录{reports.length > 0 && <em>{reports.length}</em>}
          </button>
          <button
            type="button"
            onClick={() => recommendationBridge.openHistory()}
          >
            <History />
            选品记录
          </button>
        </nav>
      </header>
      <section className="rec-heading">
        <div>
          <p className="rec-eyebrow">DAILY SELECTION</p>
          <h1>今天，发现值得做的商品。</h1>
          <p>按类目与价格找到候选，留下值得参考的一批，再核实每一个选择。</p>
        </div>
        <div className="rec-date">
          <span>
            {new Date().toLocaleDateString('zh-CN', {
              timeZone: 'Asia/Shanghai',
              month: 'long',
              day: 'numeric',
            })}
          </span>
          <small>今日生成 · 数据口径单独标注</small>
        </div>
      </section>
      <form
        className="rec-filter"
        onSubmit={(event) => {
          event.preventDefault();
          generate();
        }}
      >
        <label className="rec-category">
          <span>商品类目</span>
          <select
            aria-label="商品类目"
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
          <legend>客单价范围</legend>
          <div>
            <span>¥</span>
            <input
              aria-label="最低客单价"
              type="number"
              min="0"
              step="any"
              placeholder="最低"
              value={conditions.min}
              onChange={(event) =>
                updateConditions({ min: event.target.value })
              }
            />
            <i>—</i>
            <input
              aria-label="最高客单价"
              type="number"
              min="0"
              step="any"
              placeholder="最高"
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
            <label>
              价格口径
              <select
                aria-label="价格口径"
                value={conditions.priceBasis}
                onChange={(event) =>
                  updateConditions({
                    priceBasis: event.target.value as Conditions['priceBasis'],
                  })
                }
              >
                <option value="exact">精确客单价</option>
                <option value="estimated">估计成交均价（待核）</option>
              </select>
            </label>
            <label className="rec-check">
              <input
                type="checkbox"
                checked={conditions.includeBand}
                disabled={conditions.priceBasis === 'estimated'}
                onChange={(event) =>
                  updateConditions({ includeBand: event.target.checked })
                }
              />
              纳入完整落在价格范围内的区间价
            </label>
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
              只排除已识别的旗舰店；状态未知保留待核。估计成交均价用于初筛，不作为真实售价或利润核算依据。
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
          aria-label="推荐大盘"
        >
          <div className="rec-section-heading">
            <div>
              <p className="rec-eyebrow">01 / 发现候选</p>
              <h2>
                今日推荐大盘 <span>{run ? filtered.items.length : '—'}</span>
              </h2>
            </div>
            {run && <small>{dateLabel(run.generatedAt)} 生成</small>}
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
            <div className="rec-scope">
              <span>
                {displayConditions.category || '全部类目'} · ¥
                {displayConditions.min || '0'}—{displayConditions.max || '不限'}{' '}
                ·{' '}
                {displayConditions.priceBasis === 'estimated'
                  ? '估计均价'
                  : displayConditions.includeBand
                    ? '客单价（含平台价格区间，待核）'
                    : '精确客单价'}
              </span>
              <span>
                {windowDates.length
                  ? `已提供的统计范围：${windowDates.join('；')}`
                  : '统计起止日期未提供，需核实数据新鲜度'}
              </span>
              <span>
                当前数据中的候选范围，非罗盘全量大盘。
                {filtered.diagnostics.missingPrice > 0 &&
                  ` ${filtered.diagnostics.missingPrice} 款缺少所选价格字段；`}
                {filtered.diagnostics.uncertainPrice > 0 &&
                  ` ${filtered.diagnostics.uncertainPrice} 款价格区间无法确认匹配；`}
                {filtered.diagnostics.excludedFlagship > 0 &&
                  ` 已排除 ${filtered.diagnostics.excludedFlagship} 款旗舰店；`}
                {filtered.diagnostics.unknownFlagship > 0 &&
                  ` ${filtered.diagnostics.unknownFlagship} 款旗舰店状态待核。`}
                {filtered.items.some((item) => {
                  const w =
                    item.row.compassWindows?.[displayConditions.window]?.window;
                  return !w?.begin || !w?.end;
                }) && ' 部分商品缺少统计起止日期。'}
                {windowDates.length > 1 &&
                  ' 含不同统计日期，逐品核对后再比较。'}
              </span>
            </div>
          )}
          {!run ? (
            <div className="rec-empty">
              <span className="rec-empty-icon">
                <Search />
              </span>
              <h3>
                {snapshot.data
                  ? '数据已就绪，开始今天的选品'
                  : '从你的类目和价格带开始'}
              </h3>
              <p>
                生成后按不同排行看一批候选。值得参考的进入小盘，不合适的换下一批。
              </p>
              <div className="rec-empty-flow">
                <span>选择条件</span>
                <ArrowRight />
                <span>参考一批</span>
                <ArrowRight />
                <span>逐品细筛</span>
              </div>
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
                        ? `${filtered.diagnostics.missingPrice} 款缺少所选价格，无法确认是否符合价格范围。` : '',
                      filtered.diagnostics.uncertainPrice > 0
                        ? `${filtered.diagnostics.uncertainPrice} 款价格区间跨越筛选边界。` : '',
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
                {batch.map((item, index) => (
                  <article className="rec-product" key={productKey(item.row)}>
                    <div className="rec-product-head">
                      <div className="rec-thumb">
                        <ProductImage row={item.row} />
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
                          {item.row.store || '店铺未提供'}
                        </p>
                      </div>
                    </div>
                    <div className="rec-product-metrics">
                      <Price item={item} conditions={displayConditions} />
                      <span>
                        {formatMetric(
                          metricValue(
                            item.row,
                            'gmv',
                            displayConditions.window,
                          ),
                          'gmv',
                        )}
                        <small>
                          GMV · {windowLabel(displayConditions.window)}
                        </small>
                      </span>
                      <span>
                        {formatMetric(
                          metricValue(
                            item.row,
                            'qty',
                            displayConditions.window,
                          ),
                          'qty',
                        )}
                        <small>
                          销量 · {windowLabel(displayConditions.window)}
                        </small>
                      </span>
                    </div>
                    <p className="rec-reason">
                      <span>参考依据</span>
                      {facts(item, displayConditions, criterion)}
                    </p>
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
                ))}
              </div>
              <div className="rec-batch-actions">
                <div>
                  <b>这一批值得参考吗？</b>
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
        <aside className="rec-pool" aria-label="小盘细筛">
          <div className="rec-section-heading">
            <div>
              <p className="rec-eyebrow">02 / 逐品判断</p>
              <h2>
                我的小盘 <span>{pool.length}</span>
              </h2>
            </div>
            <FolderCheck />
          </div>
          <p className="rec-pool-description">
            保留值得继续的商品，报告只收录细筛后勾选的项。
          </p>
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
                          : `${windowLabel(entry.conditions.window)} · 已选时快照`}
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
              <h3>把第一批候选留在这里</h3>
              <p>点击“参考本批”后，逐品查看证据、取消不合适的商品。</p>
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
            <small>
              报告后进入客户报价与上线决策。小盘与记录保存在当前浏览器。
            </small>
          </div>
        </aside>
      </div>
      <footer className="rec-footer">
        <span>候选的价值来自证据，缺数会明确标记。</span>
        <span>发现 → 参考 → 细筛 → 报告 → 报价与决定</span>
      </footer>
      <dialog
        ref={detailDialog}
        className="rec-detail-dialog"
        aria-labelledby="rec-detail-title"
        onClose={() => setFocus(null)}
      >
        {focus && (
          <>
            <header className="rec-dialog-header">
              <div>
                <p className="rec-eyebrow">单品判断</p>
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
                  <ProductImage row={focus.item.row} />
                </div>
                <div>
                  <p>
                    {focus.item.row.category || '类目待核'} ·{' '}
                    {focus.item.row.store || '店铺待核'}
                  </p>
                  <div className="rec-detail-price">
                    <Price item={focus.item} conditions={focus.conditions} />
                  </div>
                  {safeUrl(focus.item.row.url) && (
                    <a
                      href={safeUrl(focus.item.row.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      打开商品来源 ↗
                    </a>
                  )}
                </div>
              </div>
              <section>
                <h3>为什么进入这一批</h3>
                <p>{facts(focus.item, focus.conditions, focus.criterion)}</p>
                <p>
                  这是候选线索，是否值得跟做仍需核对同款、资质、竞争和客户报价。
                </p>
              </section>
              <dl className="rec-detail-facts">
                {RANK_OPTIONS.filter((option) => option.value !== 'price').map(
                  (option) => (
                    <div key={option.value}>
                      <dt>{option.label}</dt>
                      <dd>
                        {formatMetric(
                          metricValue(
                            focus.item.row,
                            option.value,
                            focus.conditions.window,
                          ),
                          option.value,
                        )}
                      </dd>
                    </div>
                  ),
                )}
              </dl>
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
        className="rec-report-dialog"
        aria-labelledby="rec-report-title"
        onClose={() => {
          setReport(null);
          setReportHistory(false);
        }}
      >
        <header className="rec-dialog-header">
          <div>
            <p className="rec-eyebrow">03 / 形成判断</p>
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
              <article className="rec-report-content">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {report.markdown}
                </ReactMarkdown>
              </article>
              <section className="rec-report-followup">
                <h3>下一步：客户报价与上线决定</h3>
                <p>
                  报告只汇总选品依据。获得报价并完成自检后，再核算 ROI
                  和记录上线决定。
                </p>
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
    </main>
  );
}
