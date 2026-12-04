import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { validateAccount, validateOptions, CollectionError, DetailCache, MIN_PAGE, MAX_PAGE } from './collector.mjs';
import { collectWithLease } from './lease.mjs';
import { flattenCategories } from './protocol.mjs';
import { initConfig, readConfig, configPath } from './config.mjs';

export const runtimePlatform = () => ({ darwin: 'mac', win32: 'windows', linux: 'linux' })[process.platform] ?? process.platform;

// 与安装前 /pair 原文正则、allowedOrigins 白名单判断等价，抽成纯函数以便单测，不改变路由行为。
export const PAIR_STATE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
export function isValidPairState(state) {
  return typeof state === 'string' && PAIR_STATE_PATTERN.test(state);
}
export function isAllowedPairOrigin(origin, allowedOrigins) {
  return typeof origin === 'string' && Array.isArray(allowedOrigins) && allowedOrigins.includes(origin);
}
function tokenEqual(actual, expected) {
  const a = Buffer.from(actual ?? ''), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
const safeError = error => ({ code: error.code ?? 'INTERNAL_ERROR',
  message: error instanceof CollectionError ? error.message : '本机采集服务发生错误，请检查配置或服务终端。', ...error.details });
const sendJson = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
};
async function bodyJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
    throw new CollectionError('INVALID_REQUEST', '请求必须使用 application/json。');
  let bytes = 0, chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 10000) throw new CollectionError('INVALID_REQUEST', '请求内容过大。');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new CollectionError('INVALID_REQUEST', '请求 JSON 无效。'); }
}
export async function createCollectorServer({ config, loadConfig = async () => config,
  collector = collectWithLease, cache = new DetailCache(new URL('./.local/detail-cache.json', import.meta.url)),
  categories = null, pagePath = new URL('../index.html', import.meta.url) } = {}) {
  if (!categories) categories = flattenCategories(JSON.parse(await readFile(new URL('./data/categories.json', import.meta.url), 'utf8')).data.cate_list);
  const token = config.accessToken || randomBytes(32).toString('base64url');
  const jobs = new Map(); let activeJob = null;
  const ownHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
  for (const interfaces of Object.values(networkInterfaces())) for (const address of interfaces ?? [])
    ownHosts.add(address.family === 'IPv6' ? `[${address.address}]` : address.address);
  function publicJob(job) {
    return { id: job.id, state: job.state, platform: runtimePlatform(), progress: job.progress,
      startedAt: job.startedAt, finishedAt: job.finishedAt, error: job.error ?? null,
      collected: job.result?.products.length ?? job.progress?.products ?? 0,
      metadata: job.result?.metadata ?? null };
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const authority = req.headers.host ?? '';
    let url;
    try { url = new URL(req.url, `http://${authority}`); } catch { return sendJson(res, 400, { error: { code: 'HOST_INVALID', message: '请求地址无效。' } }); }
    if (!ownHosts.has(url.hostname) || String(url.port) !== String(server.address()?.port))
      return sendJson(res, 403, { error: { code: 'HOST_INVALID', message: '不允许的服务地址。' } });
    const origin = req.headers.origin;
    const ownOrigin = `http://${authority}`;
    if (origin && origin !== ownOrigin && !config.allowedOrigins.includes(origin))
      return sendJson(res, 403, { error: { code: 'ORIGIN_DENIED', message: '此页面来源未在服务端允许列表中。' } });
    if (origin && config.allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if (origin && config.allowedOrigins.includes(origin) && req.headers['access-control-request-private-network'] === 'true')
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Workbench-Client',
        'Access-Control-Max-Age': '600' }); return res.end();
  }
    try {
      if (req.method === 'GET' && url.pathname === '/pair') {
        const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
        const target = url.searchParams.get('origin'), state = url.searchParams.get('state') ?? '';
        if (!local || !config.allowedOrigins.includes(target) || !/^[A-Za-z0-9_-]{16,128}$/.test(state))
          return sendJson(res, 403, { error: { code: 'PAIRING_DENIED', message: '此工作台未获本机服务允许，无法配对。' } });
        const nonce = randomBytes(16).toString('base64url');
        const targetLabel = target.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
        const message = { type: 'workbench-collector-pair', version: 1, endpoint: ownOrigin,
          platform: runtimePlatform(), token, state };
        const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
          <title>连接罗盘采集服务</title><style>body{font:16px/1.7 "PingFang SC",sans-serif;color:#163a31;background:#f5f3ed;padding:32px;max-width:580px;margin:32px auto}h1{font-size:25px}p{overflow-wrap:anywhere}button{font:inherit;padding:10px 18px;border-radius:9px;border:1px solid #b5c9bd;background:#fffefa;cursor:pointer;margin-right:10px}.primary{background:#163a31;color:white}</style>
          <h1>连接罗盘采集服务</h1><p>允许以下工作台使用你已配置的本机采集服务：</p><p>${targetLabel}</p>
          <p>连接后可在该工作台选择店铺、类目和统计窗口。罗盘登录凭据保留在本机。</p>
          <button id="approve" class="primary">连接此工作台</button><button id="cancel">取消</button><p id="status" role="status"></p>
          <script nonce="${nonce}">document.getElementById('approve').addEventListener('click',()=>{if(!window.opener){document.getElementById('status').textContent='请从工作台的连接按钮打开此页面。';return;}window.opener.postMessage(${JSON.stringify(message)},${JSON.stringify(target)});document.getElementById('status').textContent='已连接，可以返回工作台。';setTimeout(()=>window.close(),350);});document.getElementById('cancel').addEventListener('click',()=>window.close());</script></html>`;
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
          'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-ancestors 'none'` });
        return res.end(html);
      }
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
        if (!local) return sendJson(res, 403, { error: { code: 'LOCAL_PAGE_ONLY', message: '本机工作台请在采集电脑上打开；外部工作台通过配对后的数据接口连接。' } });
        // Pairing token is only embedded for a loopback user opening this service's own page.
        const meta = `<meta name="collector-token" content="${token}">`;
        const html = (await readFile(pagePath, 'utf8')).replace('</head>', meta + '</head>');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
          'Content-Security-Policy': "frame-ancestors 'none'" }); return res.end(html);
      }
      if (req.method === 'GET' && url.pathname === '/collector-client.js') {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(await readFile(new URL('../collector-client.js', import.meta.url)));
      }
      if (!url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: '接口不存在。' } });
      if (!tokenEqual(req.headers.authorization?.replace(/^Bearer /, ''), token))
        return sendJson(res, 401, { error: { code: 'PAIRING_REQUIRED', message: '采集服务连接口令无效，请从本机服务入口打开工作台，或输入目标服务口令。' } });
      if (req.headers['x-workbench-client'] !== '1')
        return sendJson(res, 400, { error: { code: 'INVALID_CLIENT', message: '缺少客户端标识。' } });
      if (url.pathname === '/api/health' && req.method === 'GET') {
        const latest = await loadConfig();
        return sendJson(res, 200, { version: 1, platform: runtimePlatform(), runtime: process.platform,
          // 可选能力声明：旧服务不返回 capabilities，前端据此拦截起始页>1 并提示升级。不含任何凭据。
          capabilities: { pageRange: { supported: true, minPage: MIN_PAGE, maxPage: MAX_PAGE } },
          accounts: latest.accounts.map(account => {
            let missing = [];
            try { validateAccount(account); } catch (error) { missing = [error.message]; }
            return { id: account.id, name: account.name || account.id, ready: !missing.length, notices: missing };
          }), activeJobId: activeJob?.id ?? null });
      }
      if (url.pathname === '/api/categories' && req.method === 'GET')
        return sendJson(res, 200, { version: 1, categories, snapshot: true });
      if (url.pathname === '/api/jobs' && req.method === 'POST') {
        if (activeJob) return sendJson(res, 409, { error: { code: 'BUSY', message: '已有采集任务在运行，请完成或取消后再启动。' }, job: publicJob(activeJob) });
        const options = await bodyJson(req), latest = await loadConfig();
        const account = latest.accounts.find(a => a.id === options.accountId);
        if (!account) throw new CollectionError('ACCOUNT_MISSING', '未找到授权店铺，请在本机配置 accounts。');
        validateAccount(account); validateOptions(options, categories);
        // Reading the request/config yields to other requests; claim the task only after that work.
        if (activeJob) return sendJson(res, 409, { error: { code: 'BUSY', message: '已有采集任务在运行，请完成或取消后再启动。' }, job: publicJob(activeJob) });
        const job = { id: randomUUID(), state: 'running', startedAt: new Date().toISOString(), progress: {},
          controller: new AbortController(), result: null };
        while (jobs.size >= 20) jobs.delete(jobs.keys().next().value);
        jobs.set(job.id, job); activeJob = job;
        sendJson(res, 202, publicJob(job));
        void (async () => {
          try {
            job.result = await collector({ account, options, categories, cache, signal: job.controller.signal,
              onProgress: event => { job.progress = event; } });
            job.state = job.controller.signal.aborted ? 'cancelled' : 'completed';
          } catch (error) {
            job.state = job.controller.signal.aborted ? 'cancelled' : 'failed';
            job.error = job.state === 'cancelled' ? { code: 'CANCELLED', message: '已取消采集。' } : safeError(error);
            job.result = error.partialResult ?? null;
          } finally { job.finishedAt = new Date().toISOString(); activeJob = null; }
        })();
        return;
      }
      const match = url.pathname.match(/^\/api\/jobs\/([0-9a-f-]{36})(\/result)?$/);
      if (match) {
        const job = jobs.get(match[1]);
        if (!job) return sendJson(res, 404, { error: { code: 'JOB_MISSING', message: '任务已过期或服务已重启。' } });
        if (req.method === 'DELETE' && !match[2]) { job.controller.abort(); return sendJson(res, 200, { id: job.id, state: 'cancelling' }); }
        if (req.method === 'GET' && !match[2]) return sendJson(res, 200, publicJob(job));
        if (req.method === 'GET' && match[2]) {
          if (!job.result || job.state === 'running') return sendJson(res, 409, { error: { code: 'RESULT_NOT_READY', message: '采集结果尚未生成。' } });
          return sendJson(res, 200, job.result);
        }
      }
      return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: '接口不存在。' } });
    } catch (error) {
      sendJson(res, error instanceof CollectionError ? 400 : 500, { error: safeError(error) });
    }
  });
  return { server, token, stop: () => activeJob?.controller.abort() };
}
export async function main() {
  await initConfig();
  const config = await readConfig(), { server, stop } = await createCollectorServer({ config, loadConfig: readConfig });
  server.on('error', error => console.error(error.code === 'EADDRINUSE' ? '采集服务端口被占用，请修改配置中的 port。' : '采集服务启动失败。'));
  server.listen(config.port, config.host, () => {
    const host = config.host === '::1' ? '[::1]' : config.host === 'localhost' ? 'localhost' : '127.0.0.1';
    const url = `http://${host}:${config.port}`;
    console.log(`选品采集服务已启动（${runtimePlatform()}）：${url}`);
    console.log(`授权店铺配置：${fileURLToPath(configPath())}；修改后无需重启账号配置。`);
    if (process.argv.includes('--open')) {
      const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
      const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
      const child = spawn(command, args, { stdio: 'ignore' }); child.on('error', () => {});
    }
  });
  for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => { stop(); server.close(); });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(error => { console.error(safeError(error).message); process.exitCode = 1; });
