import { open, readFile, unlink, mkdir } from 'node:fs/promises';
import { collect, CollectionError } from './collector.mjs';
const path = new URL('./.local/collection.lock', import.meta.url);
export async function collectWithLease(args) {
  await mkdir(new URL('./', path), { recursive: true, mode: 0o700 });
  let file;
  try { file = await open(path, 'wx', 0o600); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid = Number(await readFile(path, 'utf8').catch(() => ''));
    let alive = true;
    if (Number.isInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') alive = false; }
    }
    if (alive) throw new CollectionError('BUSY', '另一个本机采集进程正在运行，请完成或取消后重试。');
    throw new CollectionError('STALE_LOCK', '上次采集进程已退出，但留下 .local/collection.lock。移走这个锁文件后重试。');
  }
  try { await file.writeFile(String(process.pid)); return await collect(args); }
  finally { await file.close(); await unlink(path).catch(() => {}); }
}
