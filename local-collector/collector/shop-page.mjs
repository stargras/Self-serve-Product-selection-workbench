// Runs only inside the shop's visible, first-party ranking page.
export function readShopPage(includeRows = false) {
  const blank = { shopName: '', category: '', windowKey: '', page: null, board: false, rows: [], hasNext: false, empty: false, busy: false };
  if (location.origin !== 'https://compass.jinritemai.com') return blank;
  const visible = el => el && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const shown = selector => [...document.querySelectorAll(selector)].filter(visible);
  const txt = el => el?.innerText?.trim() || '';
  const shopName = txt(shown('[class*="userDropDown-"] [class^="userName-"]')[0]);
  const blocked = shown('[role="dialog"],.aurora-modal,.ecom-modal').some(el =>
    /请完成.{0,8}验证|访问.{0,4}受限|暂无.{0,5}权限|重新登录/.test(txt(el)));
  if (blocked) return blank;
  const selected = shown('[role="tab"][aria-selected="true"]').map(txt);
  const keys = { '实时': 'realtime', '近1天': 'day', '近7天': 'week', '近30天': 'month', '昨日': 'day' };
  const category = txt(shown('.aurora-cascader')[0]);
  const pageNo = Number(txt(shown('.aurora-pagination-item-active')[0])) || null;
  const board = location.pathname === '/shop/chance/product-rank' && selected.includes('短视频榜');
  const status = { ...blank, shopName, category, page: pageNo, board, windowKey: keys[selected.find(s => keys[s])] || '' };
  if (!board || !includeRows) return status;
  const heading = shown('th').filter(th => th.closest('thead'));
  const columns = heading.map(txt);
  const payIndex = columns.indexOf('短视频用户支付金额');
  if (payIndex < 0 || !columns.includes('短视频点击次数')) return status;
  const cell = (tr, name) => tr.cells[columns.indexOf(name)];
  const media = raw => { try { const u = new URL(raw); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };
  for (const tr of shown('tr.aurora-table-row')) {
    const product = cell(tr,'商品'), ranked = cell(tr,'排名'), video = cell(tr,'带货短视频');
    const lines = txt(product).split(/\n+/);
    const key = /^(\d+)_(\d+)$/.exec(tr.getAttribute('data-row-key') || '');
    if (!product || !ranked || !lines[0]) continue;
    const change = txt(ranked.querySelector('[class*="changeRatioWrap-"],[class*="tagItem-"]'));
    const prefix = ranked.querySelector('[class*="upIdentify-"]') ? '上升' : ranked.querySelector('[class*="downIdentify-"]') ? '下降' : '';
    const rankText = txt(ranked.querySelector('[class^="rank-"]'));
    const covers = [...(video?.querySelectorAll('img') || [])].filter(i => !i.className.includes('playIcon') && media(i.currentSrc || i.src))
      .map(i => ({cover_url:media(i.currentSrc || i.src)}));
    const href = product.querySelector('a[href]')?.href || cell(tr,'操作')?.querySelector('a[href]')?.href;
    status.rows.push({ productId:key?.[1] || '', rank:Number(rankText || key?.[2]) || null,
      name:lines[0], priceBand:(lines.find(x => x.includes('价格带')) || '').replace(/^价格带\s*/, ''),
      imageUrl:media(product.querySelector('img')?.src), shopName:txt(cell(tr,'店铺名称')), detailUrl:media(href),
      change:/^\d+$/.test(change) ? prefix+change : change, covers, overlay:txt(video).match(/\+\d+/)?.[0] || '',
      pay:txt(cell(tr,'短视频用户支付金额')).replace(/\s/g,''), clicks:txt(cell(tr,'短视频点击次数')).replace(/\s/g,''),
      qty:txt(cell(tr,'短视频成交件数')).replace(/\s/g,''), videos:txt(cell(tr,'带货视频数')).replace(/\s/g,'') });
  }
  const next = shown('.aurora-pagination-next')[0];
  status.hasNext = !!next && !next.classList.contains('aurora-pagination-disabled') && next.getAttribute('aria-disabled') !== 'true';
  status.empty = shown('.aurora-empty-description').some(e=>/暂无|无数据/.test(txt(e)));
  status.busy = shown('.aurora-spin-spinning,[aria-busy="true"]').length > 0;
  return status;
}
