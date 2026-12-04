import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PREFLIGHT_TIMEOUT_MS,
  classifyProbeResponse,
  classifyStatusResponse,
  diagnoseProbeNetwork,
  formatDiagnosisLine,
  policyFromSource,
} from '../../client/src/pages/selection-workbench/collector/connection-diagnostics.ts';

const ORIGIN = 'http://127.0.0.1:8766';

test('5 秒上限与无凭据检查合同保持在可见常量里', () => {
  assert.equal(PREFLIGHT_TIMEOUT_MS, 5000);
});

test('401 仅 PAIRING_REQUIRED 视为待授权的兼容服务', () => {
  assert.deepEqual(
    classifyProbeResponse(401, { error: { code: 'PAIRING_REQUIRED', message: '口令无效' } }, 'mac'),
    { kind: 'pairing-required' },
  );

  const plain = classifyProbeResponse(401, { error: { code: 'BAD_TOKEN' } }, 'mac');
  assert.equal(plain.kind, 'failure');
  if (plain.kind === 'failure') {
    assert.match(plain.diagnosis.message, /PAIRING_REQUIRED/);
    assert.equal(plain.diagnosis.kind, 'unauthorized');
  }

  const noCode = classifyProbeResponse(401, null, 'mac');
  assert.equal(noCode.kind, 'failure');
});

test('200 必须核对版本、系统与店铺，非 JSON 不能假成功', () => {
  const ok = classifyProbeResponse(
    200,
    { version: 1, platform: 'mac', accounts: [{ id: 'a', name: '店', ready: true }] },
    'mac',
  );
  assert.equal(ok.kind, 'health');
  if (ok.kind === 'health') assert.equal(ok.health.accounts.length, 1);

  const notJson = classifyProbeResponse(200, null, 'mac');
  assert.equal(notJson.kind, 'failure');
  if (notJson.kind === 'failure') assert.equal(notJson.diagnosis.kind, 'not-json');

  const mismatch = classifyProbeResponse(200, { version: 1, platform: 'windows', accounts: [] }, 'mac');
  assert.equal(mismatch.kind, 'failure');
  if (mismatch.kind === 'failure') {
    assert.equal(mismatch.diagnosis.kind, 'platform-mismatch');
    assert.match(mismatch.diagnosis.message, /windows/);
    assert.match(mismatch.diagnosis.message, /Mac/);
  }

  const badVersion = classifyProbeResponse(200, { version: 2, platform: 'mac', accounts: [] }, 'mac');
  assert.equal(badVersion.kind, 'failure');

  const noAccounts = classifyProbeResponse(200, { version: 1, platform: 'mac' }, 'mac');
  assert.equal(noAccounts.kind, 'failure');
  if (noAccounts.kind === 'failure') assert.equal(noAccounts.diagnosis.kind, 'invalid-accounts');
});

test('403 只按可读错误码给对症提示，无可读码时不硬判来源拒绝', () => {
  const denied = classifyProbeResponse(
    403,
    { error: { code: 'ORIGIN_DENIED', message: '此页面来源未在服务端允许列表中。' } },
    'mac',
  );
  assert.equal(denied.kind, 'failure');
  if (denied.kind === 'failure') {
    assert.equal(denied.diagnosis.kind, 'origin-denied');
    assert.match(denied.diagnosis.message, /ORIGIN_DENIED/);
    assert.ok(denied.diagnosis.steps.some((step) => step.includes('allowedOrigins')));
  }

  const hostInvalid = classifyProbeResponse(403, { error: { code: 'HOST_INVALID' } }, 'mac');
  assert.equal(hostInvalid.kind, 'failure');
  if (hostInvalid.kind === 'failure') assert.equal(hostInvalid.diagnosis.kind, 'host-invalid');

  const pairingDenied = classifyProbeResponse(403, { error: { code: 'PAIRING_DENIED' } }, 'mac');
  assert.equal(pairingDenied.kind, 'failure');
  if (pairingDenied.kind === 'failure') assert.equal(pairingDenied.diagnosis.kind, 'pairing-denied');

  const unreadable = classifyProbeResponse(403, null, 'mac');
  assert.equal(unreadable.kind, 'failure');
  if (unreadable.kind === 'failure') {
    assert.equal(unreadable.diagnosis.kind, 'forbidden');
    assert.match(unreadable.diagnosis.message, /不能判定/);
    assert.doesNotMatch(unreadable.diagnosis.message, /就是来源白名单/);
  }
});

test('404 提示地址可能指向其他服务或版本过旧，并说明需升级/核对端口', () => {
  const found = classifyProbeResponse(404, null, 'mac');
  assert.equal(found.kind, 'failure');
  if (found.kind === 'failure') {
    assert.equal(found.diagnosis.kind, 'not-found');
    assert.match(found.diagnosis.message, /404/);
    assert.ok(found.diagnosis.steps.some((step) => step.includes('升级')));
    assert.ok(found.diagnosis.steps.some((step) => step.includes('端口')));
  }
});

test('网络错误给出端口/地址、白名单、Chrome 局域网权限与 iframe 步骤，不伪造被拒绝', () => {
  const diagnosis = diagnoseProbeNetwork(ORIGIN, { embedded: true, policy: 'unknown' }, false);
  assert.equal(diagnosis.kind, 'network');
  assert.match(diagnosis.message, /没有返回可读响应/);
  assert.doesNotMatch(diagnosis.message, /ERR_CONNECTION_REFUSED|来源拒绝/);
  const joined = diagnosis.steps.join(' ');
  assert.match(joined, /端口/);
  assert.match(joined, /allowedOrigins|白名单/);
  assert.match(joined, /本地网络访问/);
  assert.match(joined, /iframe/);

  const timedOut = diagnoseProbeNetwork(ORIGIN, { embedded: false, policy: 'unknown' }, true);
  assert.equal(timedOut.kind, 'timeout');
  assert.match(timedOut.message, /5 秒/);
  assert.match(timedOut.message, /\/api\/status/, '诊断应指向实际尝试的接口');
});

test('无凭据 /api/status 只认服务标识与合同版本，200 不要求店铺/系统字段', () => {
  const ready = classifyStatusResponse(200, {
    service: 'selection-compass-collector',
    version: 1,
  });
  assert.equal(ready.kind, 'ready');

  const wrongService = classifyStatusResponse(200, { service: 'other-app', version: 1 });
  assert.equal(wrongService.kind, 'failure');
  if (wrongService.kind === 'failure') {
    assert.equal(wrongService.diagnosis.kind, 'invalid-service');
    assert.match(wrongService.diagnosis.message, /不是选品/);
  }

  const badVersion = classifyStatusResponse(200, {
    service: 'selection-compass-collector',
    version: 2,
  });
  assert.equal(badVersion.kind, 'failure');
  if (badVersion.kind === 'failure') {
    assert.equal(badVersion.diagnosis.kind, 'invalid-version');
    assert.match(badVersion.diagnosis.message, /合同版本/);
  }

  const notJson = classifyStatusResponse(200, null);
  assert.equal(notJson.kind, 'failure');
  if (notJson.kind === 'failure') assert.equal(notJson.diagnosis.kind, 'not-json');

  // 旧版服务只以 404 表达缺少 /api/status，只有它允许回退 /api/health。
  assert.deepEqual(classifyStatusResponse(404, null), { kind: 'legacy' });
  const denied = classifyStatusResponse(403, {
    error: { code: 'ORIGIN_DENIED', message: '来源不在允许列表' },
  });
  assert.equal(denied.kind, 'failure');
  if (denied.kind === 'failure') assert.equal(denied.diagnosis.kind, 'origin-denied');
  for (const status of [401, 500]) {
    const result = classifyStatusResponse(status, null);
    assert.equal(result.kind, 'failure', `${status} 不得回退旧版检查`);
  }
});

test('只有策略源 features() 确认支持的名称才算数，未识别一律 unknown', () => {
  assert.equal(policyFromSource(undefined), 'unknown');
  assert.equal(policyFromSource({ allowsFeature: () => false }), 'unknown');
  assert.equal(
    policyFromSource({ features: () => [], allowsFeature: () => false }),
    'unknown',
    '无法枚举支持项时不得据 false 判定被禁',
  );
  assert.equal(
    policyFromSource({
      features: () => ['local-network-access'],
      allowsFeature: () => true,
    }),
    'allowed',
  );
  assert.equal(
    policyFromSource({
      features: () => ['local-network-access'],
      allowsFeature: (feature: string) => feature === 'local-network-access',
    }),
    'allowed',
    '未在 features 中声明的别名不得否决已允许的支持项',
  );
  assert.equal(
    policyFromSource({
      features: () => ['local-network-access'],
      allowsFeature: () => false,
    }),
    'blocked',
  );
  assert.equal(
    policyFromSource({ features: () => ['camera'], allowsFeature: () => false }),
    'unknown',
    '策略源未声明本机网络特性时不下结论',
  );

  const blocked = diagnoseProbeNetwork(ORIGIN, { embedded: false, policy: 'blocked' }, false);
  assert.match(blocked.steps[0], /Permissions-Policy/);
  assert.match(blocked.steps[0], /local-network-access/);

  const unknown = diagnoseProbeNetwork(ORIGIN, { embedded: false, policy: 'unknown' }, false);
  assert.doesNotMatch(unknown.steps.join(' '), /Permissions-Policy/);

  const line = formatDiagnosisLine(blocked);
  assert.match(line, /1\./);
  assert.match(line, /排查/);
});
