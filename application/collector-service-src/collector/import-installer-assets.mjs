// One-time source asset import. Does not run any Windows or Python executable.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const payload = process.argv[2];
if (!payload) throw new Error('Usage: node import-installer-assets.mjs <extracted-payload-directory>');
const source = await readFile(join(payload, 'ab.js'), 'utf8');
const marker = '\nurl = ';
const position = source.lastIndexOf(marker);
if (position < 0 || !source.slice(position).includes('console.log(getABogus(')) throw new Error('Signer sample boundary changed');
await mkdir(new URL('./vendor/', import.meta.url), { recursive: true });
await mkdir(new URL('./data/', import.meta.url), { recursive: true });
await writeFile(new URL('./vendor/ab.js', import.meta.url),
  '// Imported signing functions; trailing example URL, tokens and invocation removed.\n' + source.slice(0, position) + '\n');
const categories = await readFile(join(payload, 'categories.json'));
const parsed = JSON.parse(categories);
if (!Array.isArray(parsed.data?.cate_list)) throw new Error('Category schema changed');
await writeFile(new URL('./data/categories.json', import.meta.url), categories);
await writeFile(new URL('./data/provenance.json', import.meta.url), JSON.stringify({
  source: '用户提供的选品工作台 Setup v1.0.0 安装包静态载荷',
  importedAt: new Date().toISOString(), signingSourceSha256: createHash('sha256').update(source).digest('hex'),
  categoriesSha256: createHash('sha256').update(categories).digest('hex'),
  signerModification: '移除尾部样例 URL、令牌、UA 和 console.log 调用；函数保持原样',
}, null, 2) + '\n');
console.log('Imported signer functions and category snapshot.');
