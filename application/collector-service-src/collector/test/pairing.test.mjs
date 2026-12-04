import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createCollectorServer, isValidPairState, isAllowedPairOrigin } from '../server.mjs';
import { account, categories } from './helpers.mjs';

const APPROVED = 'https://approved.example';
const VALID_STATE = 'abcDEF1234567890_-';

async function startServer(allowedOrigins = [APPROVED]) {
  const { server, token } = await createCollectorServer({
    config: { accessToken: '', accounts: [account], allowedOrigins },
    categories,
    collector: async () => ({ version: 1, products: [], csv: '', metadata: { reports: [] } }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, token, stop: () => new Promise((resolve) => server.close(resolve)) };
}

test('配对校验纯函数：state 与 origin 白名单边界', () => {
  assert.equal(isValidPairState(VALID_STATE), true);
  assert.equal(isValidPairState('short'), false);
  assert.equal(isValidPairState('a'.repeat(15)), false);
  assert.equal(isValidPairState('a'.repeat(129)), false);
  assert.equal(isValidPairState('bad/state?x=1'), false);
  assert.equal(isValidPairState(123), false);
  assert.equal(isAllowedPairOrigin(APPROVED, [APPROVED]), true);
  assert.equal(isAllowedPairOrigin('https://evil.example', [APPROVED]), false);
  assert.equal(isAllowedPairOrigin(APPROVED, []), false);
});

test('合法 /pair 返回带 nonce CSP 的配对页，postMessage 指向白名单来源，且无需鉴权头', async (t) => {
  const { base, token, stop } = await startServer();
  t.after(stop);
  const url = `${base}/pair?origin=${encodeURIComponent(APPROVED)}&state=${VALID_STATE}`;
  const response = await fetch(url);
  assert.equal(response.status, 200);
  const html = await response.text();
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /script-src 'nonce-/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(html, /workbench-collector-pair/);
  assert.match(html, new RegExp(APPROVED.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  // 配对消息含本次连接口令，但绝不含 Cookie/msToken 等授权凭据。
  assert.ok(html.includes(token));
  assert.ok(!html.includes('synthetic'));
  assert.ok(!/cookie|msToken|verifyFp/i.test(html));
});

test('非法 origin 与非法 state 的 /pair 一律 403 PAIRING_DENIED', async (t) => {
  const { base, stop } = await startServer();
  t.after(stop);
  const evilOrigin = `${base}/pair?origin=${encodeURIComponent('https://evil.example')}&state=${VALID_STATE}`;
  const originDenied = await fetch(evilOrigin);
  assert.equal(originDenied.status, 403);
  assert.equal((await originDenied.json()).error.code, 'PAIRING_DENIED');

  const badState = `${base}/pair?origin=${encodeURIComponent(APPROVED)}&state=short`;
  const stateDenied = await fetch(badState);
  assert.equal(stateDenied.status, 403);
  assert.equal((await stateDenied.json()).error.code, 'PAIRING_DENIED');

  const missingState = `${base}/pair?origin=${encodeURIComponent(APPROVED)}`;
  assert.equal((await fetch(missingState)).status, 403);
});

test('PNA 头仅对允许来源且声明私有网络的预检返回', async (t) => {
  const { base, stop } = await startServer();
  t.after(stop);
  // 允许来源 + PNA 声明 → 返回私有网络许可。
  const allowed = await fetch(base, {
    method: 'OPTIONS',
    headers: { Origin: APPROVED, 'Access-Control-Request-Private-Network': 'true' },
  });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('access-control-allow-private-network'), 'true');
  assert.equal(allowed.headers.get('access-control-allow-origin'), APPROVED);

  // 允许来源但未声明 PNA → 不返回该头。
  const noPna = await fetch(base, { method: 'OPTIONS', headers: { Origin: APPROVED } });
  assert.equal(noPna.headers.get('access-control-allow-private-network'), null);

  // 非允许来源的预检直接 403，更不会下发 PNA 头。
  const denied = await fetch(base, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Private-Network': 'true' },
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-private-network'), null);
});

test('健康检查仍不泄露凭据且包含分页能力', async (t) => {
  const { base, token, stop } = await startServer();
  t.after(stop);
  const health = await (await fetch(`${base}/api/health`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Workbench-Client': '1' },
  })).json();
  assert.deepEqual(health.capabilities.pageRange, { supported: true, minPage: 1, maxPage: 20 });
  assert.ok(!JSON.stringify(health).includes('synthetic'));
});
