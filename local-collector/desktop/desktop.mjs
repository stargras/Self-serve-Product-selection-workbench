import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, closeSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const here = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(here), '../..');
const port = Number(process.env.COLLECTOR_DESKTOP_PORT || 8766);
const workbench = 'https://bytedance.doubaoapps.com/app/app_17jrh3sqy5f';
const preview = 'https://bytedance-app_17jrh3sqy5f-1882746854227066.aiforce.run';
const data = path.join(root, 'data');
const logPath = path.join(root, 'startup.log');

async function state() {
  let response;
  try {
    response = await fetch('http://127.0.0.1:' + port + '/api/status', {
      signal: AbortSignal.timeout(1200), redirect: 'error',
    });
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return 'offline';
    return 'occupied';
  }
  const body = await response.json().catch(() => null);
  return response.ok && body?.service === 'selection-compass-collector' && body.version === 1 ? 'ready' : 'occupied';
}

async function serve() {
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const legacy = path.join(homedir(), 'Downloads/compass-miaoda/collector/.local/shop-browser-profile');
  const profile = path.join(data, 'shop-browser-profile');
  process.env.COLLECTOR_PROFILE_DIR = existsSync(profile) || !existsSync(legacy) ? profile : legacy;
  const { createCollectorServer } = await import('./collector/server.mjs');
  const config = { host: '127.0.0.1', port, accounts: [], allowedOrigins: [new URL(workbench).origin, preview] };
  const { server, stop } = await createCollectorServer({ config, categories: [], browserOnly: true });
  server.on('error', error => { console.error('服务启动失败：' + error.code); process.exitCode = 1; });
  server.listen(port, config.host, () => {
    writeFileSync(path.join(root, 'service.pid'), String(process.pid), { mode: 0o600 });
  });
  for (const event of ['SIGINT', 'SIGTERM']) {
    process.once(event, () => { void stop(); server.close(); });
  }
}

function openTarget(target) {
  if (process.env.COLLECTOR_DESKTOP_NO_OPEN === '1') return;
  const child = process.platform === 'win32'
    ? spawn('rundll32.exe', ['url.dll,FileProtocolHandler', target], { windowsHide: true, stdio: 'ignore', detached: true })
    : spawn('/usr/bin/open', [target], { stdio: 'ignore', detached: true });
  child.on('error', error => console.error('无法打开工作台：' + error.message));
  child.unref();
}

async function launch() {
  let current = await state();
  if (current === 'offline') {
    const log = openSync(logPath, 'a', 0o600);
    try {
      const child = spawn(process.execPath, [here, '--serve'], {
        stdio: ['ignore', log, log], windowsHide: true, detached: true,
      });
      child.on('error', error => console.error('服务启动失败：' + error.message));
      child.unref();
    } finally { closeSync(log); }
    for (let i = 0; i < 60 && current === 'offline'; i++) {
      await sleep(150);
      current = await state();
    }
  }
  if (current !== 'ready') throw new Error(current === 'occupied'
    ? '本机服务端口已被其他程序占用。请关闭占用程序后重新打开选品工作台。'
    : '采集服务启动失败。请查看安装目录中的 startup.log。');
  if (!process.argv.includes('--service-only')) openTarget(workbench);
}

try {
  if (process.argv.includes('--serve')) await serve();
  else await launch();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
  if (!process.argv.includes('--serve')) {
    const file = path.join(root, '启动提示.txt');
    writeFileSync(file, error.message + '\n', { mode: 0o600 });
    if (!process.argv.includes('--service-only')) openTarget(pathToFileURL(file).href);
  }
}
