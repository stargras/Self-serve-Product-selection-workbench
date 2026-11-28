export const account = { id: 'test-shop', name: '测试授权（虚构）', cookie: 'test-cookie=synthetic',
  ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Test/1.0', msToken: 'synthetic-ms',
  verifyFp: 'synthetic-fp', _lid: 'synthetic-lid' };
export const categories = [{ key: '7/1000005069/1000005074', label: '智能家居 / 居家日用 / 收纳整理工具',
  name: '收纳整理工具', categoryId: '1000005069,1000005074,0', industryId: '7' }];
export function item(id = '1234567890123456789', name = '虚构测试收纳盒') {
  return { product_info: { id, name, rank: 1, price_bin: '30-60', leaf_category_id: '1000005145',
    shop_list: [{ shop_id: '100', shop_name: '虚构测试店铺' }] }, pay_amt: { value_range: [100123, 200456] },
    pay_combo_cnt: { value_range: [100, 200] }, video_cnt: { value_range: ['2', '4'] }, product_click_cnt: null };
}
export const rank = rows => ({ st: 0, data: { data_result: rows, page_result: { total: rows.length } } });
export const reply = json => new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
export const fixedNow = () => new Date('2026-11-24T17:00:00Z');
export const options = { categoryKeys: [categories[0].key], maxPages: 3 };
