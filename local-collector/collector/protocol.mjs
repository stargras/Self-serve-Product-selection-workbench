// Recovered from compass_collect / enrich_runner / trend_collect in the supplied installer.
export const ORIGIN = 'https://compass.jinritemai.com';
export const ENDPOINTS = Object.freeze({
  rank: '/compass_api/shop/product/product_rank/video_bring_good',
  basic: '/compass_api/shop/product/compete_product_detail/basic_info',
  trend: '/compass_api/shop/product/compete_product_detail/index_trend',
});
export const REFERER = ORIGIN + '/shop/chance/product-rank?from_page=%2Fshop%2Fcommodity%2Fproduct-list';
export const WINDOWS = Object.freeze({
  realtime: { label: '今日实时', dateType: 1, days: 1, endOffset: 0 },
  day: { label: '昨日', dateType: 20, days: 1, endOffset: -1 },
  week: { label: '近7天', dateType: 21, days: 7, endOffset: -1 },
  month: { label: '近30天', dateType: 23, days: 30, endOffset: -1 },
});
export function chinaDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function shiftDate(date, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date + 'T00:00:00Z')) ||
      new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new Error('无效日期');
  return new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}
export const apiDate = date => date.replaceAll('-', '/') + ' 00:00:00';
export function windowRange(key, date = chinaDate()) {
  const definition = WINDOWS[key];
  if (!definition) throw new Error('未知统计窗口');
  const end = shiftDate(date, definition.endOffset), begin = shiftDate(end, 1 - definition.days);
  return { key, ...definition, begin, end, timezone: 'Asia/Shanghai' };
}
// Python quote_plus leaves ~ unescaped; JS URLSearchParams does not.
export const quotePlus = value => encodeURIComponent(String(value)).replace(/[!'()*]/g, c =>
  '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '+');
export const queryString = pairs => pairs.map(([k, v]) => `${k}=${quotePlus(v)}`).join('&');
const authPairs = cfg => [['_lid', cfg._lid ?? ''], ['verifyFp', cfg.verifyFp ?? ''],
  ['fp', cfg.verifyFp ?? ''], ['msToken', cfg.msToken ?? '']];
export function rankQuery({ page, categoryId, industryId, window, keyword = '' }, cfg) {
  return queryString([
    ['page_no', page], ['page_size', 10], ['industry_id', industryId], ['category_id', categoryId],
    ['brand_type', -1], ['price_bin', '不限'], ['search_info', keyword], ['rank_data_type', 1],
    ['begin_date', apiDate(window.begin)], ['end_date', apiDate(window.end)], ['date_type', window.dateType],
    ['activity_id', ''], ...authPairs(cfg),
  ]);
}
export function basicQuery(productId, cfg) {
  return queryString([['product_id', productId], ...authPairs(cfg)]);
}
export function trendQuery(productId, index, window, cfg) {
  return queryString([
    ['product_id', productId], ['end_date', apiDate(window.end)], ['begin_date', apiDate(window.begin)],
    ['sale_type', 0], ['content_type', 2], ['activity_id', ''], ['date_type', window.dateType],
    ['index_list', index], ...authPairs(cfg),
  ]);
}
export function number(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
export function band(valueRange, divisor = 1) {
  if (!Array.isArray(valueRange) || !valueRange.length) return null;
  const values = valueRange.map(entry => number(
    entry && typeof entry === 'object' && !Array.isArray(entry) ? entry.value : entry));
  if (values.some(v => v === null || v < 0)) return null;
  const lo = Math.min(...values) / divisor, hi = Math.max(...values) / divisor;
  return { lo, hi, mid: (lo + hi) / 2, estimated: lo !== hi };
}
export function metricsOf(item) {
  const p = item.product_info ?? {};
  const changeText = p.rank_change_text ?? p.rank_change;
  return {
    rank: number(p.rank), rankChange: number(p.rank_change),
    rankChangeText: typeof changeText === 'string' && /[持平升降上下↑↓新]/u.test(changeText) ? changeText.trim() : '',
    newOnRank: [true, 1, '1', 'true'].includes(p.newly_on_ranking) ? true
      : [false, 0, '0', 'false'].includes(p.newly_on_ranking) ? false : null,
    qty: band(item.pay_combo_cnt?.value_range), gmv: band(item.pay_amt?.value_range, 100),
    clicks: band(item.product_click_cnt?.value_range), videos: band(item.video_cnt?.value_range),
    rawRanges: { payFen: item.pay_amt?.value_range ?? null, qty: item.pay_combo_cnt?.value_range ?? null,
      clicks: item.product_click_cnt?.value_range ?? null, videos: item.video_cnt?.value_range ?? null },
    units: { gmv: 'CNY', qty: '件', clicks: '次', videos: '条', rawPay: '分' },
  };
}
export function estimatedPrice(metrics) {
  const { qty, gmv } = metrics ?? {};
  if (!qty || !gmv || qty.mid <= 0) return null;
  return {
    value: gmv.mid / qty.mid,
    lo: qty.hi > 0 ? gmv.lo / qty.hi : null,
    hi: qty.lo > 0 ? gmv.hi / qty.lo : null,
    estimated: true, method: '销售额区间中值 ÷ 成交件数区间中值', unit: '元/件',
  };
}
export function baseInfo(item) {
  const p = item.product_info ?? {}, shops = Array.isArray(p.shop_list) ? p.shop_list : [];
  // IDs above Number.MAX_SAFE_INTEGER must arrive as strings. Never silently round a product ID.
  const productId = p.id;
  if (!(typeof productId === 'string' && /^\d+$/.test(productId)) &&
      !(typeof productId === 'number' && Number.isSafeInteger(productId) && productId > 0)) return null;
  return { productId: String(productId), name: String(p.name ?? '').trim(),
    priceBin: p.price_bin ?? '', leafCategoryId: String(p.leaf_category_id ?? ''),
    shopId: String(shops[0]?.shop_id ?? ''), shopName: String(shops[0]?.shop_name ?? ''),
    shops, detailUrl: String(p.product_detail_h5_url ?? ''), imageUrl: String(p.image_url ?? ''),
    topVideos: Array.isArray(item.video_list) ? item.video_list.map(video =>
      video && typeof video.video_img === 'string' && video.video_img && !video.cover_url
        ? { ...video, cover_url: video.video_img } : video) : [] };
}
export function flattenCategories(tree) {
  const entries = [];
  function visit(node, industry, ids, names) {
    if (!node || String(node.cate_id) === '0') return;
    const path = [...ids, String(node.cate_id)], labels = [...names, String(node.cate_name)];
    entries.push({ key: `${industry.cate_id}/${path.join('/')}`, name: labels.at(-1),
      label: [industry.cate_name, ...labels].join(' / '), industryId: String(industry.cate_id),
      categoryId: [...path, '0'].join(','), path: labels });
    for (const child of node.children ?? []) visit(child, industry, path, labels);
  }
  for (const root of tree) {
    entries.push({ key: String(root.cate_id), name: String(root.cate_name), label: String(root.cate_name) + ' / 全部',
      industryId: String(root.cate_id), categoryId: '0', path: [String(root.cate_name)] });
    for (const child of root.children ?? []) visit(child, root, [], []);
  }
  return entries;
}
function trendValues(resp) {
  const trend = resp.trend ?? resp.data?.trend;
  if (!trend || !Array.isArray(trend.value)) throw new Error('罗盘趋势响应缺少 trend.value，协议可能已变化');
  return trend.value;
}
export function parseRealtime(resp, index) {
  const values = trendValues(resp), divisor = index === 'pay_amt' ? 100 : 1, out = {};
  for (const key of ['today', 'yesterday']) {
    let previous = null;
    out[key] = [];
    for (const node of values) {
      const side = node?.y?.[key], cumul = number(side?.value);
      if (cumul === null) continue;
      const lower = number(side.lower), upper = number(side.upper);
      out[key].push({ hour: String(node.x ?? ''), cumul, incr: previous === null ? null : cumul - previous,
        lower: lower === null ? null : lower / divisor, upper: upper === null ? null : upper / divisor });
      previous = cumul;
    }
  }
  return { ...out, index, unit: index === 'pay_amt' ? '元' : '件',
    valueKind: '累计值', incrementKind: '累计估计值之差', boundsUnitConverted: index === 'pay_amt' };
}
export function parseWeek(resp) {
  const points = trendValues(resp).map(node => ({
    date: String(node?.x ?? ''), gmv: number(node?.y?.pay_amt?.value),
    qty: number(node?.y?.pay_combo_cnt?.value), videos: number(node?.y?.video_cnt?.value),
  })).filter(p => p.gmv !== null || p.qty !== null || p.videos !== null);
  return { points, valueKind: '自然日值', units: { gmv: '元', qty: '件', videos: '条' } };
}
export function parseBasic(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('罗盘详情响应缺少 data');
  const match = String(data.first_on_shelf_time ?? '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  let listingDate = match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : '';
  if (listingDate) { try { shiftDate(listingDate, 0); } catch { listingDate = ''; } }
  const raw = number(data.bad_comment_rate?.value?.value);
  return { listingDate, badCommentRate: raw !== null && raw >= 0 && raw <= 1 ? raw : null };
}
export function compareFourHours(series) {
  const hours = series.today.map(p => /^(\d{2}):00$/.exec(p.hour)).filter(Boolean).map(m => Number(m[1]));
  if (!hours.length) return null;
  const hour = Math.max(...hours);
  const at = (key, h) => h < 0 ? 0 : series[key].find(p => p.hour === `${String(h).padStart(2, '0')}:00`)?.cumul ?? null;
  const cur = at('today', hour), base = at('today', hour - 4), yCur = at('yesterday', hour), yBase = at('yesterday', hour - 4);
  const incr = cur !== null && base !== null ? cur - base : null;
  const yIncr = yCur !== null && yBase !== null ? yCur - yBase : null;
  const delta = incr !== null && yIncr !== null ? incr - yIncr : null;
  return { hour, fromHour: Math.max(0, hour - 4), durationHours: Math.min(hour, 4), cur, base4: base,
    incr4: incr, yIncr4: yIncr, vsYesterday4: delta,
    incr4Pct: incr !== null && base > 0 ? incr / base * 100 : null,
    vsYesterday4Pct: delta !== null && yIncr > 0 ? delta / yIncr * 100 : null,
    estimated: true, unit: series.unit };
}
export const CSV_HEADERS = ['产品名称', '产品所属类目', '客单价', '上架日期', '选品日期', '店铺名称', '选品来源',
  '近7天视频销量（区间）', '近7天视频销售额（区间）', '选品理由', '产品链接', '快照日期', '统计截止时间',
  '商品ID', '估计成交均价', '罗盘窗口数据', '罗盘详情数据', '商品主图', '商品价格带',
  '榜单', '统计窗口', '行业类目', '排名', '排名变化', '排名变化原值', '短视频用户支付金额', '短视频点击次数',
  '短视频成交件数', '带货视频数', '带货短视频（已展示封面）', '视频叠层标记'];
const displayBand = value => value ? value.lo === value.hi ? String(value.lo) : `${value.lo}-${value.hi}` : '';
// Prefix spreadsheet formula characters in text cells; JSON stays intact.
const csvCell = value => {
  const s = String(value ?? '');
  return '"' + (/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replaceAll('"', '""') + '"';
};
export function productsToCsv(products, date) {
  const rows = products.map(p => {
    const week = p.windows.week, estimate = p.estimatedPrice;
    const windows = Object.values(p.windows);
    // One product per legacy CSV row. Multi-window values stay scoped in 罗盘窗口数据.
    const single = windows.length === 1 ? windows[0] : null;
    const source = single?.rankProduct;
    const priceBand = source?.priceBand ?? p.priceBin;
    const period = single?.window ?? week?.window;
    const description = period ? `【${period.label}·罗盘短视频】${period.begin} 至 ${period.end}`
      : '【罗盘短视频】各统计窗口见罗盘窗口数据';
    return [p.name, p.categoryName, '', p.details?.basic?.data?.listingDate ?? '', '', source?.shopName ?? p.shopName, '抖音电商罗盘',
      displayBand(week?.qty), displayBand(week?.gmv),
      `${description}；${estimate ? '成交均价为区间推算，仅供复核，不参与精确客单价筛选。' : '未提供精确客单价。'}`,
      source?.detailUrl ?? p.detailUrl, date, period?.end ?? '', p.productId, estimate?.value ?? '',
      JSON.stringify(p.windows), JSON.stringify(p.details ?? {}), source?.imageUrl ?? p.imageUrl,
      priceBand != null && typeof priceBand === 'object' ? JSON.stringify(priceBand) : priceBand,
      '抖音商品 TOP200 · 短视频榜', single?.window?.label, single?.rankCategory,
      single?.rank, single?.rankChangeText, single?.rankChange, displayBand(single?.gmv),
      displayBand(single?.clicks), displayBand(single?.qty), displayBand(single?.videos),
      single ? JSON.stringify(source?.topVideos ?? p.topVideos ?? []) : '', single?.videoOverlay];
  });
  return '\uFEFF' + [CSV_HEADERS, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
