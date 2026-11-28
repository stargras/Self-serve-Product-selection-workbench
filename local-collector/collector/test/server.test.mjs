import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { createCollectorServer, runtimePlatform } from '../server.mjs';
import { account, categories, options } from './helpers.mjs';
test('HTTP接口认证、来源控制、真实平台标识、任务取消和并发限制', async t => {
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  const { server, token } = await createCollectorServer({ config: {
    accessToken: '', accounts: [account], allowedOrigins: ['https://approved.example'] }, categories,
    collector: async ({ signal, onProgress }) => {
      onProgress({ phase: 'rank', products: 1, requests: 1 }); started();
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: `Bearer ${token}`, 'X-Workbench-Client': '1' };
  const api = (path, extras = {}) => fetch(base + path, { headers, ...extras });
  assert.equal((await fetch(base + '/api/health')).status, 401);
  assert.equal((await api('/api/health', { headers: { ...headers, Origin: 'https://unapproved.example' } })).status, 403);
  const allowed = await api('/api/health', { headers: { ...headers, Origin: 'https://approved.example' } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://approved.example');
  const health = await allowed.json();
  assert.equal(health.platform, runtimePlatform()); assert.equal(health.accounts[0].ready, true);
  assert.ok(!JSON.stringify(health).includes('synthetic'));
  assert.equal((await api('/.local/config.json')).status, 404);
  const hostStatus = await new Promise((resolve, reject) => {
    http.get(base + '/', { headers: { Host: `evil.example:${server.address().port}` } },
      response => { response.resume(); resolve(response.statusCode); }).on('error', reject);
  });
  assert.equal(hostStatus, 403);
  const create = () => api('/api/jobs', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ ...options, accountId: account.id }) });
  const concurrent = await Promise.all([create(), create()]);
  assert.deepEqual(concurrent.map(r => r.status).sort(), [202, 409]);
  const first = concurrent.find(r => r.status === 202);
  const job = await first.json(); await entered;
  assert.equal((await create()).status, 409);
  const before = await (await api(`/api/jobs/${job.id}`)).json(); assert.equal(before.state, 'running');
  assert.equal((await api(`/api/jobs/${job.id}/result`)).status, 409);
  await api(`/api/jobs/${job.id}`, { method: 'DELETE' });
  const cancelled = await (await api(`/api/jobs/${job.id}`)).json(); assert.equal(cancelled.state, 'cancelled');
});
