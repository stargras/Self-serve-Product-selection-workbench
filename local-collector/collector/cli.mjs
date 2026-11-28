import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DetailCache, CollectionError } from './collector.mjs';
import { collectWithLease } from './lease.mjs';
import { flattenCategories } from './protocol.mjs';
import { initConfig, readConfig } from './config.mjs';
const args = process.argv.slice(2), value = key => args.includes(key) ? args[args.indexOf(key) + 1] : undefined;
if (args.includes('--help') || !args.length) {
  console.log('用法：node cli.mjs --account my-shop --category 7/1000005069/1000005074 --pages 3 [--enrich] [--compare] [--output exports]\n类目：node cli.mjs --list-categories 收纳\n配置：.local/config.json，Mac/Windows 共用；COLLECTOR_CONFIG 可指定配置路径。');
} else {
  try {
    const categories = flattenCategories(JSON.parse(await readFile(new URL('./data/categories.json', import.meta.url), 'utf8')).data.cate_list);
    if (args.includes('--list-categories')) {
      const text = value('--list-categories') ?? '';
      console.log(categories.filter(c => c.label.includes(text)).map(c => `${c.key}\t${c.label}`).join('\n'));
    } else {
      await initConfig(); const config = await readConfig();
      const account = config.accounts.find(a => a.id === value('--account'));
      if (!account) throw new CollectionError('ACCOUNT_MISSING', '未找到指定授权店铺。');
      const controller = new AbortController();
      process.once('SIGINT', () => controller.abort());
      const result = await collectWithLease({ account, categories, signal: controller.signal,
        cache: new DetailCache(new URL('./.local/detail-cache.json', import.meta.url)),
        options: { categoryKeys: (value('--category') ?? '').split(','),
          windows: value('--windows')?.split(','), maxPages: Number(value('--pages') ?? 3),
          detailLimit: Number(value('--detail-limit') ?? 20), enrich: args.includes('--enrich'), compare: args.includes('--compare'),
          keyword: value('--keyword') ?? '' },
        onProgress: p => process.stderr.write(`${p.phase} · ${p.category ?? ''} · ${p.window ?? ''} · 已采 ${p.products} 款\n`) });
      const out = resolve(value('--output') ?? fileURLToPath(new URL('./exports/', import.meta.url)));
      await mkdir(out, { recursive: true, mode: 0o700 });
      const stem = `compass-${result.metadata.date}-${Date.now()}`;
      await writeFile(resolve(out, `${stem}.json`), JSON.stringify(result, null, 2), { mode: 0o600 });
      await writeFile(resolve(out, `${stem}.csv`), result.csv, { mode: 0o600 });
      console.log(`采集 ${result.products.length} 款；${result.metadata.bounded ? '达到页数上限，仅含设定范围' : '本轮设定窗口采集结束'}。输出：${out}/${stem}.{json,csv}`);
    }
  } catch (error) {
    console.error(error.name === 'AbortError' ? '已取消采集。' : error instanceof CollectionError ? error.message : '采集失败，请检查配置和协议。');
    process.exitCode = 1;
  }
}
