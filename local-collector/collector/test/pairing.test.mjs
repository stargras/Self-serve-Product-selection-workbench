import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createCollectorServer, isValidPairState, isAllowedPairOrigin } from '../server.mjs';
import { account, categories } from './helpers.mjs';

const APPROVED = 'https://approved.example';
const VALID_STATE = 'abcDEF1234567890_-';

async function startServer(allowedOrigins = [APPROVED], extras = {}) {
  const { server, token } = await createCollectorServer({
    config: { accessToken: '', accounts: [account], allowedOrigins },
    categories,
    collector: async () => ({ version: 1, products: [], csv: '', metadata: { reports: [] } }),
    ...extras,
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

test('合法 /pair 返回带 nonce CSP 的配对页，批准前不嵌入口令，且无需鉴权头', async (t) => {
  const { base, token, stop } = await startServer();
  t.after(stop);
  const url = `${base}/pair?origin=${encodeURIComponent(APPROVED)}&state=${VALID_STATE}`;
  const response = await fetch(url);
  assert.equal(response.status, 200);
  const html = await response.text();
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /script-src 'nonce-/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(html, /workbench-collector-pair/);
  assert.match(html, /window\.opener\.postMessage\(result, target\)/);
  assert.match(html, new RegExp(APPROVED.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  // 配对口令仅在用户批准之后返回，不再预先嵌入授权页。
  assert.ok(!html.includes(token));
  assert.ok(!html.includes('synthetic'));
  assert.ok(!/cookie|msToken|verifyFp/i.test(html));
});

async function openPair(base, state = VALID_STATE, target = APPROVED) {
  const response = await fetch(`${base}/pair?origin=${encodeURIComponent(target)}&state=${state}`);
  assert.equal(response.status, 200);
  const html = await response.text();
  const match = html.match(/const authorization = (\{[^\n]+\});/);
  assert.ok(match, '授权页有独立的批准 key');
  return JSON.parse(match[1]);
}
const poll = (base, state = VALID_STATE, target = APPROVED, headers = {}) =>
  fetch(`${base}/pair/status?origin=${encodeURIComponent(target)}&state=${state}`, {
    headers: { Origin: target, 'X-Workbench-Client': '1', ...headers },
  });
const authorize = (base, action, body, origin = base) =>
  fetch(`${base}/pair/${action}`, { method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('无 opener 配对：waiting → pending → 明确批准 → 一次领取，沿原口令可加载健康检查', async t => {
  const { base, token, stop } = await startServer();
  t.after(stop);
  const waiting = await (await poll(base)).json();
  assert.deepEqual(waiting, { status: 'waiting' });
  const authorization = await openPair(base);
  assert.deepEqual(await (await poll(base)).json(), { status: 'pending' });
  assert.deepEqual(await openPair(base), authorization, '刷新授权页不更换 key 或重新开始会话');
  const approved = await authorize(base, 'approve', authorization);
  assert.equal(approved.status, 200);
  const legacyMessage = await approved.json();
  assert.equal(legacyMessage.type, 'workbench-collector-pair');
  assert.equal(legacyMessage.token, token);
  const received = await (await poll(base)).json();
  assert.equal(received.status, 'approved');
  assert.equal(received.state, VALID_STATE);
  assert.equal(received.endpoint, base);
  assert.equal(received.token, token);
  assert.ok(!/synthetic|cookie|msToken|verifyFp/i.test(JSON.stringify(received)));
  assert.deepEqual(await (await poll(base)).json(), { status: 'consumed' });
  assert.equal((await authorize(base, 'approve', authorization)).status, 409);
  assert.equal((await fetch(`${base}/pair?origin=${encodeURIComponent(APPROVED)}&state=${VALID_STATE}`)).status, 409);
  const health = await fetch(`${base}/api/health`, {
    headers: { Origin: APPROVED, Authorization: `Bearer ${received.token}`, 'X-Workbench-Client': '1' },
  });
  assert.equal(health.status, 200);
  assert.equal((await health.json()).accounts[0].ready, true);
});

test('批准要求本机页同源和正确 key，白名单远端页面也不能直接批准或取消', async t => {
  const { base, token, stop } = await startServer();
  t.after(stop);
  const authorization = await openPair(base);
  for (const action of ['approve', 'cancel']) {
    for (const [body, origin] of [
      [authorization, APPROVED], [authorization, undefined],
      [{ ...authorization, approvalKey: 'wrong-key' }, base],
      [{ ...authorization, state: 'differentState123456' }, base], [null, base],
    ]) {
      const response = origin === undefined
        ? await fetch(`${base}/pair/${action}`, { method: 'POST',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        : await authorize(base, action, body, origin);
      assert.equal(response.status, 403);
      assert.ok(!(await response.text()).includes(token));
    }
  }
  assert.deepEqual(await (await poll(base)).json(), { status: 'pending' });
});

test('轮询绑定 Origin、state 和客户端标识，其他允许来源也不能领取口令', async t => {
  const SECOND = 'https://second.example';
  const { base, token, stop } = await startServer([APPROVED, SECOND]);
  t.after(stop);
  const authorization = await openPair(base);
  await authorize(base, 'approve', authorization);
  const denied = [
    await poll(base, VALID_STATE, APPROVED, { Origin: SECOND }),
    await poll(base, VALID_STATE, SECOND),
    await fetch(`${base}/pair/status?origin=${encodeURIComponent(APPROVED)}&state=${VALID_STATE}`, {
      headers: { 'X-Workbench-Client': '1' },
    }),
    await poll(base, 'short'),
  ];
  for (const response of denied) {
    assert.equal(response.status, 403);
    assert.ok(!(await response.text()).includes(token));
  }
  assert.equal((await poll(base, VALID_STATE, APPROVED, { 'X-Workbench-Client': '' })).status, 400);
  assert.deepEqual(await (await poll(base, 'unrelatedState123456')).json(), { status: 'waiting' });
  assert.equal((await (await poll(base)).json()).token, token, '拒绝的请求不能消费正确工作台的授权');
});

test('取消为终态且不返回口令，新 state 可以重新连接', async t => {
  const { base, token, stop } = await startServer();
  t.after(stop);
  const authorization = await openPair(base);
  const cancel = await authorize(base, 'cancel', authorization);
  assert.deepEqual(await cancel.json(), { status: 'cancelled' });
  const terminal = await (await poll(base)).json();
  assert.deepEqual(terminal, { status: 'cancelled' });
  assert.ok(!JSON.stringify(terminal).includes(token));
  assert.equal((await authorize(base, 'approve', authorization)).status, 409);
  const fresh = await openPair(base, 'newPairState12345678');
  assert.equal((await authorize(base, 'approve', fresh)).status, 200);
  assert.equal((await (await poll(base, fresh.state)).json()).status, 'approved');
});

test('待批准和已批准未领取会话到期均不返回口令，重开旧页面不延长 TTL', async t => {
  let now = 1000;
  const { base, token, stop } = await startServer([APPROVED], { pairNow: () => now, pairTtlMs: 100 });
  t.after(stop);
  const pending = await openPair(base);
  const approved = await openPair(base, 'approvedState1234567');
  await authorize(base, 'approve', approved);
  now = 1099;
  await openPair(base);
  now = 1100;
  for (const state of [pending.state, approved.state]) {
    const result = await (await poll(base, state)).json();
    assert.deepEqual(result, { status: 'expired' });
    assert.ok(!JSON.stringify(result).includes(token));
  }
  assert.equal((await authorize(base, 'approve', pending)).status, 409);
  assert.equal((await fetch(`${base}/pair?origin=${encodeURIComponent(APPROVED)}&state=${VALID_STATE}`)).status, 409);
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
