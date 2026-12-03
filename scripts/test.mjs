import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const selected = process.argv[2];
if (selected && !['application', 'collector', 'deployment'].includes(selected)) {
  console.error('Usage: node scripts/test.mjs [application|collector|deployment]');
  process.exit(2);
}
const suites = {
  application: {
    cwd: path.join(root, 'application'),
    args: ['--import', './tests/collector/register.mjs'],
    dirs: ['tests/collector', 'tests/selection-rules'],
  },
  collector: {
    cwd: path.join(root, 'local-collector/collector'),
    args: [],
    dirs: ['test'],
  },
  deployment: {
    cwd: path.join(root, 'scripts/miaoda-deploy'),
    args: [],
    dirs: ['.'],
  },
};
let failed = false;
for (const [name, suite] of Object.entries(suites)) {
  if (selected && name !== selected) continue;
  const files = suite.dirs.flatMap(dir => readdirSync(path.join(suite.cwd, dir))
    .filter(file => /\.test\.(mjs|ts|cjs)$/.test(file))
    .sort().map(file => `${dir}/${file}`));
  if (!files.length) throw new Error(`No tests discovered for ${name}`);
  console.log(`Running ${name}: ${files.length} test files`);
  const result = spawnSync(process.execPath, [...suite.args, '--test', ...files], {
    cwd: suite.cwd, stdio: 'inherit',
  });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
