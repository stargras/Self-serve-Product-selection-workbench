import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createSigner } from './signer.mjs';
import { ORIGIN, ENDPOINTS, REFERER, WINDOWS, chinaDate, windowRange, quotePlus, rankQuery, basicQuery,
  trendQuery, metricsOf, baseInfo, estimatedPrice, parseBasic, parseWeek, parseRealtime, compareFourHours,
  productsToCsv, number } from './protocol.mjs';

export class CollectionError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'CollectionError'; this.code = code; this.details = details; }
}
// 罗盘短视频榜单可采范围固定为第 1–20 页；第 3–20 页用于挖掘潜力股。
export const MIN_PAGE = 1;
export const MAX_PAGE = 20;
// 旧合同 maxPages 历史上限，仅用于兼容只传 maxPages 的旧客户端；新起止页合同严格 1–20。
export const LEGACY_MAX_PAGES = 100;
// 解析页码范围：新合同（startPage/endPage）严格 1–20 且起始≤结束；旧合同（仅 maxPages）从第 1 页起。
export function resolvePageRange(input) {
  const hasStart = input.startPage !== undefined;
  const hasEnd = input.endPage !== undefined;
  if (hasStart || hasEnd) {
    const startPage = input.startPage ?? MIN_PAGE;
    const endPage = input.endPage ?? startPage;
    if (!Number.isInteger(startPage) || !Number.isInteger(endPage))
      throw new CollectionError('INVALID_OPTIONS', '起始页与结束页需为整数。');
    if (startPage < MIN_PAGE || endPage > MAX_PAGE)
      throw new CollectionError('INVALID_OPTIONS', `榜单可采范围为第 ${MIN_PAGE}–${MAX_PAGE} 页。`);
    if (startPage > endPage)
      throw new CollectionError('INVALID_OPTIONS', '起始页不能大于结束页。');
    return { startPage, endPage, legacy: false };
  }
  const maxPages = input.maxPages ?? 3;
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > LEGACY_MAX_PAGES)
    throw new CollectionError('INVALID_OPTIONS', '每窗口页数应为 1–100，详情数量应为 0–200。');
  return { startPage: MIN_PAGE, endPage: maxPages, legacy: true };
}
export function validateAccount(account) {
  const missing = ['cookie', 'ua', 'msToken', 'verifyFp', '_lid'].filter(key =>
    typeof account?.[key] !== 'string' || !account[key].trim());
  if (missing.length) throw new CollectionError('CREDENTIALS_MISSING', `授权店铺配置缺少：${missing.join('、')}。请在本机配置后重试。`);
  if (/[\r\n]/.test(account.cookie) || /[\r\n]/.test(account.ua)) throw new CollectionError('CONFIG_INVALID', 'Cookie 和 User-Agent 不得包含换行。');
}
export function responseError(resp, httpStatus = 200) {
  const code = number(resp?.st), msg = String(resp?.msg ?? '').slice(0, 240);
  if (httpStatus === 401) return new CollectionError('LOGIN_REQUIRED', '罗盘登录已失效，请在浏览器重新登录并更新本机配置。', { httpStatus });
  if (httpStatus === 429 || code === 11001 || /环境存在风险|频繁|操作太快|验证码|限制访问/.test(msg))
    return new CollectionError('RISK_CONTROL', '罗盘要求暂停采集或完成验证，本轮已停止。请到罗盘页面处理后再运行。', { upstreamCode: code, httpStatus });
  if (httpStatus === 403 || code === 600002) return new CollectionError('PERMISSION_DENIED', '当前授权店铺没有该数据接口的访问权限。', { upstreamCode: code, httpStatus });
  if (/登录|login|cookie.*(?:失效|过期)/i.test(msg)) return new CollectionError('LOGIN_REQUIRED', '罗盘登录已失效，请重新登录并更新本机配置。', { upstreamCode: code });
  if (code === 621000704 || code === 621000601) return new CollectionError('UPSTREAM_PARAMETERS', '罗盘拒绝统计窗口或请求参数，请检查平台协议是否已变化。', { upstreamCode: code });
  if (httpStatus < 200 || httpStatus >= 300) return new CollectionError('UPSTREAM_HTTP', `罗盘返回 HTTP ${httpStatus}，本轮停止。`, { httpStatus });
  if (code !== 0) return new CollectionError('UPSTREAM_ERROR', `罗盘返回错误${code === null ? '（缺少 st）' : `（${code}）`}，未将失败当作空数据。`, { upstreamCode: code });
  return null;
}
export class DetailCache {
  constructor(path = null) { this.path = path; this.items = {}; this.loaded = false; }
  async load() {
    if (this.loaded) return;
    if (this.path) {
      try {
        const data = JSON.parse(await readFile(this.path, 'utf8'));
        if (data.version !== 1 || !data.items || typeof data.items !== 'object') throw new Error('schema');
        this.items = data.items;
      } catch (error) {
        if (error.code !== 'ENOENT') throw new CollectionError('CACHE_INVALID', '本机详情缓存无法读取，请移走损坏的缓存文件后重试。');
      }
    }
    this.loaded = true;
  }
  get(key, date, hour = null, now = Date.now()) {
    const item = this.items[key];
    if (!item) return null;
    if (item.status === 'permission_denied') return now - item.savedAt < 86400000 ? item : null;
    return item.date === date && (hour === null || item.hour === hour) ? item : null;
  }
  async put(key, item) {
    this.items[key] = { ...item, savedAt: Date.now() };
    if (!this.path) return;
    await mkdir(new URL('./', this.path), { recursive: true, mode: 0o700 });
    const temporary = new URL(`./cache-${randomUUID()}.tmp`, this.path);
    await writeFile(temporary, JSON.stringify({ version: 1, items: this.items }), { mode: 0o600 });
    await rename(temporary, this.path);
  }
}
export class CompassClient {
  constructor(account, { fetchImpl = fetch, sign = createSigner(account.ua), minGapMs = 1050,
    timeoutMs = 25000, now = () => Date.now() } = {}) {
    this.account = account; this.fetch = fetchImpl; this.sign = sign; this.gap = minGapMs;
    this.timeout = timeoutMs; this.nextAt = 0; this.now = now; this.requests = 0;
  }
  async get(endpoint, query, signal) {
    signal?.throwIfAborted();
    await delay(Math.max(0, this.nextAt - this.now()), undefined, { signal });
    signal?.throwIfAborted();
    this.nextAt = this.now() + this.gap;
    const timeout = AbortSignal.timeout(this.timeout);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response;
    try {
      this.requests++;
      response = await this.fetch(`${ORIGIN}${ENDPOINTS[endpoint]}?${query}&a_bogus=${quotePlus(this.sign(query))}`, {
        headers: { cookie: this.account.cookie, 'user-agent': this.account.ua, referer: REFERER,
          accept: 'application/json, text/plain, */*', 'accept-language': 'zh-CN,zh;q=0.9' },
        signal: combined, redirect: 'manual',
      });
    } catch (error) {
      signal?.throwIfAborted();
      throw new CollectionError(timeout.aborted ? 'UPSTREAM_TIMEOUT' : 'NETWORK_ERROR',
        timeout.aborted ? '罗盘请求超时，本轮停止。' : '罗盘网络请求失败，请检查本机网络后重试。');
    }
    // Header failures must be classified before reading a possibly non-JSON challenge page.
    if ([401, 403, 429].includes(response.status)) throw responseError(null, response.status);
    if (response.status >= 300 && response.status < 400)
      throw new CollectionError('LOGIN_REQUIRED', '罗盘返回跳转，可能需要重新登录或验证，请在浏览器处理。');
    let json;
    try { json = await response.json(); }
    catch {
      signal?.throwIfAborted();
      throw new CollectionError(timeout.aborted ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_NOT_JSON',
        timeout.aborted ? '罗盘响应读取超时。' : '罗盘返回了非 JSON 页面，请检查登录或验证状态。');
    }
    const error = responseError(json, response.status);
    if (error) throw error;
    return json;
  }
}
export function validateOptions(input, categories) {
  if (!input || typeof input !== 'object') throw new CollectionError('INVALID_OPTIONS', '请提供采集范围。');
  const categoryKeys = input.categoryKeys ?? [];
  if (!Array.isArray(categoryKeys) || !categoryKeys.length || categoryKeys.length > 10 || new Set(categoryKeys).size !== categoryKeys.length)
    throw new CollectionError('INVALID_OPTIONS', '每次请选择 1–10 个不重复的类目。');
  const selected = categoryKeys.map(key => categories.find(c => c.key === key));
  if (selected.some(c => !c)) throw new CollectionError('INVALID_OPTIONS', '类目不在安装包的类目快照中。');
  const windows = input.windows ?? Object.keys(WINDOWS);
  if (!Array.isArray(windows) || !windows.length || windows.some(w => !Object.hasOwn(WINDOWS, w)) || new Set(windows).size !== windows.length)
    throw new CollectionError('INVALID_OPTIONS', '请至少选择一个有效统计窗口。');
  const maxPages = input.maxPages ?? 3, detailLimit = input.detailLimit ?? 20;
  if (input.detailLimit !== undefined && (!Number.isInteger(detailLimit) || detailLimit < 0 || detailLimit > 200))
    throw new CollectionError('INVALID_OPTIONS', '详情数量应为 0–200。');
  const { startPage, endPage, legacy } = resolvePageRange(input);
  for (const key of ['enrich', 'compare']) if (input[key] !== undefined && typeof input[key] !== 'boolean')
    throw new CollectionError('INVALID_OPTIONS', '详情开关必须是布尔值。');
  if (input.keyword !== undefined && (typeof input.keyword !== 'string' || input.keyword.length > 100))
    throw new CollectionError('INVALID_OPTIONS', '商品关键词不能超过 100 字。');
  return { categories: selected, windows, startPage, endPage, maxPages: endPage - startPage + 1, legacy,
    detailLimit, enrich: !!input.enrich, compare: !!input.compare, keyword: input.keyword ?? '' };
}
export async function collect({ account, options, categories, signal, onProgress = () => {},
  client = new CompassClient(account), cache = new DetailCache(), now = () => new Date() }) {
  validateAccount(account);
  const scope = validateOptions(options, categories), started = now(), date = chinaDate(started);
  const products = new Map(), reports = [], warnings = [];
  let lastProgress = {};
  const progress = event => { lastProgress = { ...lastProgress, ...event, products: products.size, requests: client.requests }; onProgress(lastProgress); };
  const result = complete => {
    const items = [...products.values()].sort((a, b) =>
      (a.windows.week?.rank ?? a.windows.realtime?.rank ?? Infinity) - (b.windows.week?.rank ?? b.windows.realtime?.rank ?? Infinity));
    for (const p of items) {
      const source = ['week', 'day', 'month', 'realtime'].find(key => estimatedPrice(p.windows[key]));
      p.estimatedPrice = source ? { ...estimatedPrice(p.windows[source]), window: source } : null;
    }
    return { version: 1, name: `罗盘采集 ${date} · ${account.name || account.id}`, csv: productsToCsv(items, date),
      products: items, metadata: { date, timezone: 'Asia/Shanghai', startedAt: started.toISOString(),
        finishedAt: now().toISOString(), complete, bounded: reports.some(r => r.truncated), reports, warnings,
        requests: client.requests, collected: items.length, accountId: account.id,
        pageRange: { minPage: MIN_PAGE, maxPage: MAX_PAGE, startPage: scope.startPage, endPage: scope.endPage,
          // guard：无 report 或任务未成功（取消/失败 partialResult）时不得显示范围完成或全榜覆盖。
          rangeComplete: complete && reports.length > 0 && reports.every(r => r.rangeComplete),
          fullRankCovered: complete && reports.length > 0 && reports.every(r => r.fullRankCovered),
          omittedPages: scope.startPage > MIN_PAGE ? { from: MIN_PAGE, to: scope.startPage - 1 } : null },
        categorySnapshot: '安装包静态类目快照，平台变更时需更新', estimatedPriceUsedForFiltering: false } };
  };
  try {
    for (const category of scope.categories) for (const key of scope.windows) {
      const window = windowRange(key, date), seen = new Set();
      const report = { categoryKey: category.key, categoryName: category.label, window: key, begin: window.begin,
        end: window.end, startPage: scope.startPage, endPage: scope.endPage, requestedPages: scope.endPage - scope.startPage + 1,
        pageSequence: [], pages: 0, total: null, collected: 0, truncated: false, stoppedEarly: false, stopReason: '',
        rangeComplete: false, fullRankCovered: false, skipped: 0 };
      reports.push(report);
      // 真正从 startPage 开始请求 page_no；不是先取 1–N 再丢弃前几页。
      for (let page = scope.startPage; page <= scope.endPage; page++) {
        signal?.throwIfAborted();
        progress({ phase: 'rank', category: category.label, window: window.label, page });
        const resp = await client.get('rank', rankQuery({ page, categoryId: category.categoryId,
          industryId: category.industryId, window, keyword: scope.keyword }, account), signal);
        if (!resp.data || !Array.isArray(resp.data.data_result)) throw new CollectionError('PROTOCOL_CHANGED', '罗盘榜单响应缺少 data.data_result，未将协议变化当作空榜单。');
        report.pageSequence.push(page);
        const rows = resp.data.data_result, total = number(resp.data.page_result?.total);
        report.pages = page - scope.startPage + 1; report.total = total; let added = 0;
        for (const item of rows) {
          if (!item || typeof item !== 'object') { report.skipped++; continue; }
          const base = baseInfo(item);
          if (!base || !base.name) { report.skipped++; continue; }
          const id = base.productId;
          if (seen.has(id)) continue;
          seen.add(id); added++;
          if (!products.has(id)) products.set(id, { ...base, categoryName: category.name,
            categoryPaths: [], windows: {}, details: {}, sourcePages: [] });
          const product = products.get(id);
          if (!product.categoryPaths.includes(category.label)) product.categoryPaths.push(category.label);
          // 记录每件商品首次出现的来源页，保证来源页可追溯。
          if (!product.sourcePages.some(entry => entry.window === key)) product.sourcePages.push({ window: key, page, categoryKey: category.key });
          // A duplicate category must not overwrite a window from the first category.
          product.windows[key] ??= { ...metricsOf(item), window, rankCategory: category.label, sourcePage: page };
        }
        report.collected = seen.size;
        if (rows.length && !added) {
          report.truncated = true; report.stoppedEarly = true; report.stopReason = 'duplicate_or_empty';
          warnings.push(`${category.label} / ${window.label} 第 ${page} 页分页重复或无有效商品，已停止。`); break;
        }
        if (!rows.length) {
          report.stoppedEarly = true; report.stopReason = 'empty_page'; break;
        }
        if (total !== null && page * 10 >= total) {
          report.stoppedEarly = true; report.stopReason = 'rank_exhausted'; break;
        }
        // 到达请求范围末页但榜单还有更多：标记范围截断，不能把请求完成当作全榜完成。
        if (page === scope.endPage) { report.truncated = true; report.stopReason = report.stopReason || 'range_end'; }
      }
      progress({ phase: 'rank', collectedInWindow: report.collected });
      // 指定范围实际走完：实际请求到 endPage（range_end），或已知 total 自然穷尽（rank_exhausted）。
      // 重复/异常空页提前中止（duplicate_or_empty/empty_page）不算范围完整。
      report.rangeComplete = report.stopReason === 'range_end' || report.stopReason === 'rank_exhausted';
      // 仅从第 1 页起且榜单自然穷尽才算全榜覆盖；startPage>1 省略了前几页，永远为 false。
      report.fullRankCovered = scope.startPage === MIN_PAGE && report.stopReason === 'rank_exhausted';
    }
    await cache.load();
    const fingerprint = `${account.id}:${createHash('sha256').update(account.cookie).digest('hex').slice(0, 16)}`;
    const detailProducts = [...products.values()].slice(0, scope.detailLimit);
    if ((scope.enrich || scope.compare) && detailProducts.length < products.size)
      warnings.push(`详情仅补充前 ${detailProducts.length} 个商品，其余商品保留榜单数据。`);
    for (const [i, product] of detailProducts.entries()) {
      const specs = [];
      if (scope.enrich) specs.push(['basic', 'basic', basicQuery(product.productId, account), resp => parseBasic(resp.data), null],
        ['weekTrend', 'trend', trendQuery(product.productId, 'pay_amt,pay_combo_cnt,video_cnt', windowRange('week', date), account), parseWeek, null]);
      if (scope.compare) for (const [key, index] of [['realtimeQty', 'pay_combo_cnt'], ['realtimeGmv', 'pay_amt']])
        specs.push([key, 'trend', trendQuery(product.productId, index, windowRange('realtime', date), account),
          resp => { const series = parseRealtime(resp, index); return { ...series, comparison: compareFourHours(series) }; },
          new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hourCycle: 'h23' }).format(now())]);
      for (const [key, endpoint, query, parse, hour] of specs) {
        signal?.throwIfAborted();
        progress({ phase: 'details', detail: key, name: product.name, detailIndex: i + 1, detailTotal: detailProducts.length });
        const cacheKey = `${fingerprint}/${product.productId}/${key}`;
        const cached = cache.get(cacheKey, date, hour);
        if (cached) { product.details[key] = { ...cached, cached: true }; continue; }
        try {
          const resp = await client.get(endpoint, query, signal);
          const data = parse(resp);
          const entry = { status: 'ready', data, date, hour, source: ENDPOINTS[endpoint] };
          await cache.put(cacheKey, entry);
          product.details[key] = entry;
        } catch (error) {
          signal?.throwIfAborted();
          if (['RISK_CONTROL', 'LOGIN_REQUIRED', 'NETWORK_ERROR', 'UPSTREAM_TIMEOUT'].includes(error.code)) throw error;
          const status = error.code === 'PERMISSION_DENIED' ? 'permission_denied' : 'failed';
          const entry = { status, error: { code: error.code ?? 'PROTOCOL_CHANGED', message: error.message }, date };
          product.details[key] = entry;
          if (status === 'permission_denied') await cache.put(cacheKey, entry);
          warnings.push(`${product.name} / ${key}：${error.message}`);
        }
      }
    }
    progress({ phase: 'done' });
    return result(true);
  } catch (error) {
    error.partialResult = result(false);
    throw error;
  }
}
