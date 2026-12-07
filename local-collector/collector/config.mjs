import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { CollectionError } from './service-contract.mjs';
export const DEFAULT_CONFIG = new URL('./.local/config.json', import.meta.url);
export function configPath() { return process.env.COLLECTOR_CONFIG ? pathToFileURL(resolve(process.env.COLLECTOR_CONFIG)) : DEFAULT_CONFIG; }
export async function initConfig(path = configPath()) {
  try { await readFile(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await mkdir(new URL('./', path), { recursive: true, mode: 0o700 });
    await writeFile(path, await readFile(new URL('./config.example.json', import.meta.url)), { mode: 0o600, flag: 'wx' });
  }
  if (process.platform !== 'win32') await chmod(path, 0o600);
}
export async function readConfig(path = configPath()) {
  let config;
  try { config = JSON.parse(await readFile(path, 'utf8')); }
  catch { throw new CollectionError('CONFIG_INVALID', '本机配置文件无法读取或 JSON 格式不正确。'); }
  if (!Array.isArray(config.accounts) || config.accounts.some(a => !a || typeof a.id !== 'string' || !/^[\w-]{1,60}$/.test(a.id)) ||
      new Set(config.accounts.map(a => a.id)).size !== config.accounts.length)
    throw new CollectionError('CONFIG_INVALID', '授权店铺必须配置不重复的 id。');
  if (config.allowedOrigins !== undefined && (!Array.isArray(config.allowedOrigins) ||
      config.allowedOrigins.some(v => typeof v !== 'string' || (v !== 'null' && !/^https?:\/\/[^/]+$/.test(v)))))
    throw new CollectionError('CONFIG_INVALID', 'allowedOrigins 必须是明确的 HTTP(S) 来源列表。');
  const port = config.port ?? 8766, host = config.host ?? '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !['127.0.0.1', 'localhost', '0.0.0.0', '::1', '::'].includes(host))
    throw new CollectionError('CONFIG_INVALID', 'host 或 port 配置无效。');
  const token = config.accessToken ?? '';
  if (typeof token !== 'string' || (token && !/^[A-Za-z0-9_-]{24,200}$/.test(token)))
    throw new CollectionError('CONFIG_INVALID', 'accessToken 请使用至少 24 位字母、数字、下划线或连字符。');
  if (['0.0.0.0', '::'].includes(host) && !token)
    throw new CollectionError('CONFIG_INVALID', '开放到其他电脑时必须配置 accessToken。');
  return { ...config, host, port, allowedOrigins: config.allowedOrigins ?? [], accessToken: token };
}
