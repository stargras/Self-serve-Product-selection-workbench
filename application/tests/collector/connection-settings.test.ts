import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONNECTION_SETTINGS_KEY,
  readConnectionSettings,
  writeConnectionSettings,
  type SettingsStorage,
} from '../../client/src/pages/selection-workbench/collector/connection-settings.ts';

function memoryStorage(seed: Record<string, string> = {}): {
  storage: SettingsStorage;
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(seed));
  return {
    data,
    storage: {
      getItem(key: string): string | null {
        return data.get(key) ?? null;
      },
      setItem(key: string, value: string): void {
        data.set(key, value);
      },
    },
  };
}

test('只写入校验通过的 origin 与平台，凭据不落盘', () => {
  const { storage, data } = memoryStorage();
  assert.equal(
    writeConnectionSettings({ endpoint: 'http://127.0.0.1:9123/', platform: 'windows' }, storage),
    true,
  );
  const raw = data.get(CONNECTION_SETTINGS_KEY) ?? '';
  assert.equal(raw, JSON.stringify({ endpoint: 'http://127.0.0.1:9123', platform: 'windows' }));
  assert.deepEqual(Object.keys(JSON.parse(raw) as Record<string, unknown>).sort(), [
    'endpoint',
    'platform',
  ]);
  assert.doesNotMatch(raw, /token|state|nonce/i);
});

test('无效地址、带路径/查询/账号或未知平台一律不写入，也不覆盖已有配置', () => {
  const { storage, data } = memoryStorage();
  writeConnectionSettings({ endpoint: 'http://127.0.0.1:8766', platform: 'mac' }, storage);
  const kept = data.get(CONNECTION_SETTINGS_KEY);

  const credentialUrl = new URL('http://127.0.0.1:8766');
  credentialUrl.username = 'fixture';
  credentialUrl.password = credentialUrl.username;
  for (const endpoint of [
    'http://127.0.0.1:8766/api',
    'http://127.0.0.1:8766/?x=1',
    credentialUrl.href,
    'ftp://127.0.0.1:8766',
    'not-a-url',
    '',
  ]) {
    assert.equal(writeConnectionSettings({ endpoint, platform: 'mac' }, storage), false, endpoint);
  }
  assert.equal(
    writeConnectionSettings({ endpoint: 'http://127.0.0.1:8766', platform: 'linux' as never }, storage),
    false,
  );
  assert.equal(data.get(CONNECTION_SETTINGS_KEY), kept, '无效输入不得改写已保存的配置');
});

test('读取时同样校验：损坏或越权的记录直接丢弃，合法记录归一到 origin', () => {
  const broken = memoryStorage({ [CONNECTION_SETTINGS_KEY]: '{not-json' });
  assert.equal(readConnectionSettings(broken.storage), null);

  const wrongShape = memoryStorage({ [CONNECTION_SETTINGS_KEY]: JSON.stringify(['x']) });
  assert.equal(readConnectionSettings(wrongShape.storage), null);

  const badEndpoint = memoryStorage({
    [CONNECTION_SETTINGS_KEY]: JSON.stringify({ endpoint: 'http://127.0.0.1:8766/api', platform: 'mac' }),
  });
  assert.equal(readConnectionSettings(badEndpoint.storage), null);

  const badPlatform = memoryStorage({
    [CONNECTION_SETTINGS_KEY]: JSON.stringify({ endpoint: 'http://127.0.0.1:8766', platform: 'linux' }),
  });
  assert.equal(readConnectionSettings(badPlatform.storage), null);

  const good = memoryStorage({
    [CONNECTION_SETTINGS_KEY]: JSON.stringify({
      endpoint: 'http://127.0.0.1:9123/',
      platform: 'windows',
      token: 'LEAKED',
      state: 'LEAKED',
    }),
  });
  assert.deepEqual(readConnectionSettings(good.storage), {
    endpoint: 'http://127.0.0.1:9123',
    platform: 'windows',
  });
});

test('平台切换只更新平台、保留地址；存储不可用时静默降级', () => {
  const { storage, data } = memoryStorage();
  writeConnectionSettings({ endpoint: 'http://127.0.0.1:9123', platform: 'mac' }, storage);
  writeConnectionSettings({ endpoint: 'http://127.0.0.1:9123', platform: 'windows' }, storage);
  assert.deepEqual(JSON.parse(data.get(CONNECTION_SETTINGS_KEY) ?? '{}'), {
    endpoint: 'http://127.0.0.1:9123',
    platform: 'windows',
  });

  assert.equal(readConnectionSettings(null), null);
  assert.equal(writeConnectionSettings({ endpoint: 'http://127.0.0.1:8766', platform: 'mac' }, null), false);
});
