// Isolated browser acceptance harness. ALL upstream responses and account fields are fictional.
// Never used by server.mjs or cli.mjs.
import { createCollectorServer } from '../server.mjs';
import { collect, CompassClient, DetailCache } from '../collector.mjs';
import { account, categories, item, rank, reply } from './helpers.mjs';
const fixtureCollector = async args => collect({ ...args, cache: new DetailCache(),
  client: new CompassClient(account, { sign: () => 'synthetic', minGapMs: 20,
    fetchImpl: async (url, { signal }) => {
      const parsed = new URL(url);
      if (parsed.searchParams.get('search_info') === '取消测试')
        return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      if (parsed.pathname.endsWith('basic_info')) return reply({ st: 0, data: {
        first_on_shelf_time: '2026-11-01', bad_comment_rate: { value: { value: 0.0014 } } } });
      if (parsed.pathname.endsWith('index_trend')) {
        if (parsed.searchParams.get('date_type') === '21') return reply({ st: 0, trend: { value: [
          { x: '11/24', y: { pay_amt: { value: 1001.23 }, pay_combo_cnt: { value: 100 }, video_cnt: { value: 4 } } },
        ] } });
        return reply({ st: 0, trend: { value: Array.from({ length: 9 }, (_, hour) => ({
          x: `${String(hour).padStart(2, '0')}:00`, y: {
            today: { value: hour * 10, lower: hour * 900, upper: hour * 1100 },
            yesterday: { value: hour * 8, lower: hour * 700, upper: hour * 900 },
          },
        })) } });
      }
      return reply(rank([item(), item('200', '虚构测试收纳架')]));
    } }) });
const { server } = await createCollectorServer({ config: { accounts: [{ ...account, name: '联调虚构账户' }], allowedOrigins: [], accessToken: '' },
  categories, collector: fixtureCollector });
server.listen(8767, '127.0.0.1', () => console.log('虚构数据页面验收服务：http://127.0.0.1:8767；无任何真实罗盘请求。'));
