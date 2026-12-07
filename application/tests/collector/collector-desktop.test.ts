import test from 'node:test';
import assert from 'node:assert/strict';
import { COLLECTOR_DESKTOP_DOWNLOADS, initialCollectorPlatform } from '../../client/src/pages/selection-workbench/collector/collector-desktop.ts';

test('上次选择优先于电脑识别', () => {
  assert.equal(initialCollectorPlatform('mac', { platform: 'Win32', userAgent: 'Windows' }), 'mac');
  assert.equal(initialCollectorPlatform('windows', { platform: 'MacIntel', userAgent: 'Macintosh' }), 'windows');
});

test('无上次选择时识别Windows和Mac', () => {
  assert.equal(initialCollectorPlatform(undefined, { platform: 'Win32', userAgent: '' }), 'windows');
  assert.equal(initialCollectorPlatform(undefined, { platform: '', userAgent: 'Mozilla Windows NT 10.0' }), 'windows');
  assert.equal(initialCollectorPlatform(undefined, { platform: 'MacIntel', userAgent: 'Macintosh' }), 'mac');
});

test('下载使用指定的固定发布路径', () => {
  const release: string = 'https://github.com/zweixin798/Self-serve-Product-selection-workbench/releases/download/collector-desktop-v1.1.0/';
  assert.equal(COLLECTOR_DESKTOP_DOWNLOADS.windows, `${release}selection-collector-windows.zip`);
  assert.equal(COLLECTOR_DESKTOP_DOWNLOADS.mac, `${release}selection-collector-macos.zip`);
});
