import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
const source = await readFile(new URL('../../collector-client.js', import.meta.url), 'utf8');

function setup(ready) {
  const nodes = new Map();
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) nodes.set(id, {
    value: '', disabled: false, dataset: {}, listeners: {}, textContent: '',
    setAttribute() {}, addEventListener(event, listener) { this.listeners[event] = listener; },
    replaceChildren(...children) { this.value = children[0]?.value || ''; },
  });
  nodes.get('collector-platform').value = 'mac';
  let registered = false;
  const context = {
    document: { getElementById: id => nodes.get(id) || null,
      querySelector: () => ({ content: 'test-token-only' }) },
    window: { WorkbenchData: { register() { registered = true; return () => {}; } } },
    location: { origin: 'http://127.0.0.1:8766' }, URL, AbortSignal,
    Option: function(text, value) { this.text = text; this.value = value; },
    fetch: async url => ({ ok: true, json: async () => url.endsWith('/api/health')
      ? { version: 1, platform: 'mac', accounts: [{id:'my-shop',name:'测试店铺',ready,notices:ready?[]:['授权待配置']}] }
      : { categories: [{key:'tools',label:'五金工具'}] } }),
  };
  vm.runInNewContext(source, context);
  return {nodes, registered: () => registered};
}

test('actual HTML supports automatic connection and category search', async () => {
  const h = setup(true);
  await new Promise(setImmediate);
  assert.match(h.nodes.get('collector-connection').textContent, /已连接 Mac/);
  assert.equal(h.registered(), true);
  assert.equal(h.nodes.get('collector-start').disabled, false);
  h.nodes.get('collector-search').value = '不存在的类目';
  h.nodes.get('collector-search').listeners.input();
  assert.match(h.nodes.get('collector-search-help').textContent, /未找到匹配类目/);
});

test('missing account authorization keeps collection disabled after connection', async () => {
  const h = setup(false);
  await new Promise(setImmediate);
  assert.match(h.nodes.get('collector-connection').textContent, /已连接 Mac.*授权待配置/);
  assert.equal(h.nodes.get('collector-start').disabled, true);
  assert.equal(h.nodes.get('collector-progress').textContent, '授权待配置');
});
